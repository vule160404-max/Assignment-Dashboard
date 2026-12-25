import JSZip from 'jszip';
import {
  buildSecondBrainIndex,
  isIgnoredVaultPath,
  normalizeVaultRelativePath,
  parseObsidianMarkdownNote,
} from './markdownVaultParser.js';
import {
  STARTER_OBSIDIAN_VAULT_FILES,
  loadBuiltInStarterSecondBrainIndex,
} from './starterVault.js';
import type {
  RawVaultFileInput,
  SecondBrainIndexSnapshot,
} from './types';

export type VaultConnectionState =
  | 'disconnected'
  | 'connected'
  | 'needs_permission'
  | 'cloud_mirror'
  | 'starter_only';

export const SECOND_BRAIN_MAX_PAYLOAD_BYTES = 5_000_000;
const LOCAL_STORAGE_INDEX_KEY = 'assignmart_second_brain_index_v1';
const IDB_NAME = 'assignmart_second_brain_idb_v1';
const IDB_STORE = 'handles';
const IDB_PRIMARY_KEY = 'primary_vault';

interface DirectoryHandleLike {
  name: string;
  kind: 'directory';
  entries?: () => AsyncIterable<[string, HandleLike]>;
  getDirectoryHandle: (
    name: string,
    opts?: { create?: boolean }
  ) => Promise<DirectoryHandleLike>;
  getFileHandle: (
    name: string,
    opts?: { create?: boolean }
  ) => Promise<FileHandleLike>;
  queryPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<string>;
  requestPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<string>;
}

interface FileHandleLike {
  name: string;
  kind: 'file';
  getFile: () => Promise<{ text: () => Promise<string>; lastModified: number }>;
  createWritable: () => Promise<{
    write: (data: string) => Promise<void>;
    close: () => Promise<void>;
  }>;
}

type HandleLike = DirectoryHandleLike | FileHandleLike;

let memoryCachedSnapshot: SecondBrainIndexSnapshot | null = null;
let memoryDirectoryHandle: DirectoryHandleLike | null = null;

export function isFileSystemAccessSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showDirectoryPicker?: unknown })
      .showDirectoryPicker === 'function'
  );
}

export function validateSecondBrainSnapshotPayload(
  raw: unknown,
  maxBytes: number = SECOND_BRAIN_MAX_PAYLOAD_BYTES
): { ok: boolean; error?: string; statusCode?: 400 | 413 } {
  if (!raw || typeof raw !== 'object') {
    return {
      ok: false,
      statusCode: 400,
      error: 'Payload chỉ mục Second Brain không hợp lệ (thiếu object).',
    };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Phiên bản chỉ mục không hợp lệ (yêu cầu version === 1).',
    };
  }
  if (typeof obj.vaultName !== 'string' || !obj.vaultName.trim()) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Thiếu trường vaultName hợp lệ.',
    };
  }
  if (typeof obj.syncedAt !== 'string' || !obj.syncedAt.trim()) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Thiếu trường syncedAt hợp lệ.',
    };
  }
  if (!Array.isArray(obj.notes)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Thiếu danh sách notes hợp lệ.',
    };
  }
  for (const item of obj.notes) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof (item as Record<string, unknown>).id !== 'string' ||
      typeof (item as Record<string, unknown>).vaultPath !== 'string' ||
      typeof (item as Record<string, unknown>).title !== 'string' ||
      !Array.isArray((item as Record<string, unknown>).chunks)
    ) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Cấu trúc một ghi chú trong snapshot không hợp lệ.',
      };
    }
  }

  const serialized = JSON.stringify(obj);
  const byteLength =
    typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(serialized).length
      : serialized.length;

  if (byteLength > maxBytes) {
    return {
      ok: false,
      statusCode: 413,
      error: `Kích thước chỉ mục vượt quá giới hạn ${(maxBytes / 1_000_000).toFixed(1)} MB.`,
    };
  }

  return { ok: true };
}

export function loadCachedSecondBrainIndex(): SecondBrainIndexSnapshot {
  if (memoryCachedSnapshot) return memoryCachedSnapshot;
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_INDEX_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (validateSecondBrainSnapshotPayload(parsed).ok) {
          memoryCachedSnapshot = parsed as SecondBrainIndexSnapshot;
          return memoryCachedSnapshot;
        }
      }
    } catch {
      // Fall through to built-in starter snapshot
    }
  }
  return loadBuiltInStarterSecondBrainIndex();
}

export function saveCachedSecondBrainIndex(
  snapshot: SecondBrainIndexSnapshot
): void {
  memoryCachedSnapshot = snapshot;
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(LOCAL_STORAGE_INDEX_KEY, JSON.stringify(snapshot));
    } catch {
      // Ignore storage quota errors; in-memory cache still holds snapshot
    }
  }
}

function openHandleIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function savePersistedDirectoryHandle(
  handle: DirectoryHandleLike
): Promise<void> {
  memoryDirectoryHandle = handle;
  const db = await openHandleIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(handle, IDB_PRIMARY_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function loadPersistedDirectoryHandle(): Promise<DirectoryHandleLike | null> {
  if (memoryDirectoryHandle) return memoryDirectoryHandle;
  const db = await openHandleIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_PRIMARY_KEY);
      req.onsuccess = () => {
        const h = (req.result as DirectoryHandleLike | undefined) || null;
        if (h) memoryDirectoryHandle = h;
        resolve(h);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function isIgnoredDirName(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    name.startsWith('.') || lower === '_templates' || lower === 'node_modules'
  );
}

async function collectMarkdownFilesFromDirectory(
  dirHandle: DirectoryHandleLike,
  prefix = ''
): Promise<RawVaultFileInput[]> {
  const results: RawVaultFileInput[] = [];
  if (!dirHandle.entries) return results;

  for await (const [name, handle] of dirHandle.entries()) {
    const relPath = prefix ? `${prefix}/${name}` : name;
    if (handle.kind === 'directory') {
      if (isIgnoredDirName(name)) continue;
      const nested = await collectMarkdownFilesFromDirectory(handle, relPath);
      results.push(...nested);
    } else if (handle.kind === 'file') {
      if (isIgnoredVaultPath(relPath)) continue;
      const file = await handle.getFile();
      const content = await file.text();
      results.push({
        relativePath: relPath,
        content,
        lastModified: file.lastModified,
      });
    }
  }
  return results;
}

export async function ingestVaultFromZipBlob(
  zipData: ArrayBuffer | Uint8Array | Blob,
  vaultName = 'ObsidianZipVault',
  prev?: SecondBrainIndexSnapshot | null
): Promise<SecondBrainIndexSnapshot> {
  const data =
    typeof Blob !== 'undefined' && zipData instanceof Blob
      ? await zipData.arrayBuffer()
      : zipData;
  const zip = await JSZip.loadAsync(data);
  const rawFiles: RawVaultFileInput[] = [];

  const entries = Object.values(zip.files);
  for (const entry of entries) {
    if (entry.dir) continue;
    const relPath = normalizeVaultRelativePath(entry.name);
    if (isIgnoredVaultPath(relPath)) continue;
    const content = await entry.async('string');
    rawFiles.push({
      relativePath: relPath,
      content,
      lastModified: entry.date ? entry.date.getTime() : Date.now(),
    });
  }

  const snapshot = buildSecondBrainIndex(rawFiles, vaultName, prev);
  saveCachedSecondBrainIndex(snapshot);
  return snapshot;
}

export async function ingestVaultFromFileList(
  files: Array<{
    name: string;
    webkitRelativePath?: string;
    text: () => Promise<string>;
    lastModified?: number;
  }>,
  prev?: SecondBrainIndexSnapshot | null,
  cache = true
): Promise<SecondBrainIndexSnapshot> {
  let detectedVaultName = 'ObsidianFolderVault';
  const rawFiles: RawVaultFileInput[] = [];

  for (const f of files) {
    const rawRel = normalizeVaultRelativePath(f.webkitRelativePath || f.name);
    const segments = rawRel.split('/').filter(Boolean);
    let relativePath = rawRel;
    if (segments.length > 1) {
      detectedVaultName = segments[0];
      relativePath = segments.slice(1).join('/');
    }
    if (isIgnoredVaultPath(relativePath)) continue;
    const content = await f.text();
    rawFiles.push({
      relativePath,
      content,
      lastModified: f.lastModified,
    });
  }

  const snapshot = buildSecondBrainIndex(rawFiles, detectedVaultName, prev);
  if (cache) saveCachedSecondBrainIndex(snapshot);
  return snapshot;
}

export async function connectLocalObsidianDirectory(
  prev?: SecondBrainIndexSnapshot | null
): Promise<{ snapshot: SecondBrainIndexSnapshot; handleName: string }> {
  if (!isFileSystemAccessSupported()) {
    throw new Error(
      'Trình duyệt hiện tại không hỗ trợ File System Access API. Hãy dùng Chrome/Edge hoặc nhập thư mục / file .ZIP.'
    );
  }
  const picker = (
    window as unknown as {
      showDirectoryPicker: (opts?: {
        mode?: 'read' | 'readwrite';
      }) => Promise<DirectoryHandleLike>;
    }
  ).showDirectoryPicker;
  const handle = await picker({ mode: 'readwrite' });
  await savePersistedDirectoryHandle(handle);

  const rawFiles = await collectMarkdownFilesFromDirectory(handle);
  const snapshot = buildSecondBrainIndex(
    rawFiles,
    handle.name || 'ObsidianVault',
    prev
  );
  saveCachedSecondBrainIndex(snapshot);
  return { snapshot, handleName: handle.name || 'ObsidianVault' };
}

export async function resyncConnectedObsidianDirectory(
  prev?: SecondBrainIndexSnapshot | null,
  options?: { requestPermission?: boolean }
): Promise<{ state: VaultConnectionState; snapshot?: SecondBrainIndexSnapshot }> {
  const handle = await loadPersistedDirectoryHandle();
  if (!handle) {
    return { state: 'disconnected' };
  }

  let perm = 'granted';
  if (typeof handle.queryPermission === 'function') {
    perm = await handle.queryPermission({ mode: 'readwrite' });
  }
  if (perm !== 'granted' && options?.requestPermission && typeof handle.requestPermission === 'function') {
    perm = await handle.requestPermission({ mode: 'readwrite' });
  }
  if (perm !== 'granted') {
    return { state: 'needs_permission' };
  }

  const rawFiles = await collectMarkdownFilesFromDirectory(handle);
  const snapshot = buildSecondBrainIndex(
    rawFiles,
    handle.name || 'ObsidianVault',
    prev
  );
  saveCachedSecondBrainIndex(snapshot);
  return { state: 'connected', snapshot };
}

function sanitizeSafeVaultWritePath(relativePath: string): string {
  const norm = normalizeVaultRelativePath(relativePath);
  if (!norm || norm.includes('..') || /^[a-zA-Z]:/.test(norm)) {
    throw new Error(`Đường dẫn ghi note không hợp lệ: ${relativePath}`);
  }
  return norm.toLowerCase().endsWith('.md') ? norm : `${norm}.md`;
}

async function writeFileToDirectoryHandle(
  rootHandle: DirectoryHandleLike,
  safeRelativePath: string,
  content: string
): Promise<void> {
  const parts = safeRelativePath.split('/').filter(Boolean);
  const fileName = parts.pop();
  if (!fileName) throw new Error('Thiếu tên file Markdown.');

  let currentDir = rootHandle;
  for (const dirName of parts) {
    currentDir = await currentDir.getDirectoryHandle(dirName, { create: true });
  }
  const fileHandle = await currentDir.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(content);
  await writable.close();
}

export async function writeStarterFilesToConnectedDirectory(): Promise<{
  writtenCount: number;
  snapshot?: SecondBrainIndexSnapshot;
}> {
  const handle = await loadPersistedDirectoryHandle();
  if (!handle) {
    throw new Error('Chưa kết nối thư mục Obsidian Vault cục bộ.');
  }
  if (typeof handle.queryPermission === 'function') {
    let perm = await handle.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted' && typeof handle.requestPermission === 'function') {
      perm = await handle.requestPermission({ mode: 'readwrite' });
    }
    if (perm !== 'granted') {
      throw new Error('Cần cấp quyền đọc/ghi cho thư mục Obsidian trước khi ghi Vault mẫu.');
    }
  }

  let writtenCount = 0;
  for (const file of STARTER_OBSIDIAN_VAULT_FILES) {
    const safePath = sanitizeSafeVaultWritePath(file.relativePath);
    await writeFileToDirectoryHandle(handle, safePath, file.content);
    writtenCount++;
  }

  const resync = await resyncConnectedObsidianDirectory(loadCachedSecondBrainIndex());
  return { writtenCount, snapshot: resync.snapshot };
}

export async function writeMarkdownNoteToConnectedDirectory(
  relativePath: string,
  markdownContent: string
): Promise<{ savedToDisk: boolean; updatedSnapshot: SecondBrainIndexSnapshot }> {
  const safePath = sanitizeSafeVaultWritePath(relativePath);
  let savedToDisk = false;

  const handle = await loadPersistedDirectoryHandle();
  if (handle) {
    let perm = 'granted';
    if (typeof handle.queryPermission === 'function') {
      perm = await handle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted' && typeof handle.requestPermission === 'function') {
        perm = await handle.requestPermission({ mode: 'readwrite' });
      }
    }
    if (perm === 'granted') {
      await writeFileToDirectoryHandle(handle, safePath, markdownContent);
      savedToDisk = true;
    }
  }

  if (!savedToDisk && typeof document !== 'undefined' && typeof URL !== 'undefined') {
    const blob = new Blob([markdownContent], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safePath.split('/').pop() || 'distilled-note.md';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  const current = loadCachedSecondBrainIndex();
  const parsedNote = parseObsidianMarkdownNote({
    relativePath: safePath,
    content: markdownContent,
    lastModified: Date.now(),
  });

  let updatedSnapshot = current;
  if (parsedNote && parsedNote.status === 'active') {
    const filtered = current.notes.filter(
      (n) =>
        normalizeVaultRelativePath(n.vaultPath) !==
        normalizeVaultRelativePath(parsedNote.vaultPath)
    );
    const nextNotes = [parsedNote, ...filtered];
    updatedSnapshot = {
      ...current,
      syncedAt: new Date().toISOString(),
      noteCount: nextNotes.length,
      chunkCount: nextNotes.reduce((s, n) => s + n.chunks.length, 0),
      notes: nextNotes,
    };
    saveCachedSecondBrainIndex(updatedSnapshot);
  }

  return { savedToDisk, updatedSnapshot };
}

export async function pushSecondBrainIndexToCloud(
  snapshot: SecondBrainIndexSnapshot
): Promise<{ ok: boolean; error?: string }> {
  const validation = validateSecondBrainSnapshotPayload(snapshot);
  if (!validation.ok) {
    return { ok: false, error: validation.error };
  }

  try {
    const { getAdminAuthHeaders } = await import('../../services/apiClient');
    const authHeaders = await getAdminAuthHeaders();
    const res = await fetch('/api/second-brain/index', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({ snapshot }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
    };
    if (!res.ok || data.ok === false) {
      return {
        ok: false,
        error: data.error || `Không thể đồng bộ lên Cloud R2 (HTTP ${res.status}).`,
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Lỗi kết nối Cloud R2.',
    };
  }
}

export async function pullSecondBrainIndexFromCloud(): Promise<{
  ok: boolean;
  snapshot: SecondBrainIndexSnapshot | null;
  error?: string;
}> {
  try {
    const { getAdminAuthHeaders } = await import('../../services/apiClient');
    const authHeaders = await getAdminAuthHeaders();
    const res = await fetch('/api/second-brain/index', {
      method: 'GET',
      headers: authHeaders,
    });
    const data = (await res.json().catch(() => ({}))) as {
      snapshot?: SecondBrainIndexSnapshot | null;
      error?: string;
    };
    if (!res.ok) {
      return {
        ok: false,
        snapshot: null,
        error: data.error || `Không thể tải chỉ mục từ Cloud R2 (HTTP ${res.status}).`,
      };
    }
    const snap = data.snapshot || null;
    if (snap && validateSecondBrainSnapshotPayload(snap).ok) {
      saveCachedSecondBrainIndex(snap);
      return { ok: true, snapshot: snap };
    }
    return { ok: true, snapshot: null };
  } catch (err) {
    return {
      ok: false,
      snapshot: null,
      error: err instanceof Error ? err.message : 'Lỗi tải chỉ mục từ Cloud R2.',
    };
  }
}
