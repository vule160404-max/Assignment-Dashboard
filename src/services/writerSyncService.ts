import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import {
  AiChatbotSettingsStore,
  AiProviderType,
  DEFAULT_AI_SETTINGS,
  DEFAULT_BUILTIN_SKILLS,
  SkillDocument,
  WriterSession,
} from '../components/admin/writer/types';
import {
  normalizeHybridPipeline,
  queueLegacyAiKeysForServerMigration,
  sanitizeWriterSession,
  stripSecretsFromAiSettings,
  syncServerAiKeysStatus,
} from '../lib/aiWriterClient';

export type CloudSyncState = 'connecting' | 'synced' | 'permission_denied' | 'error';

const PROVIDER_KEYS: readonly AiProviderType[] = [
  'perplexity',
  'gemini',
  'openai',
  'anthropic',
  'custom_openai',
];

function isPermissionDeniedError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: string }).code || '';
  const msg = (error as { message?: string }).message || '';
  return (
    code === 'permission-denied' ||
    msg.toLowerCase().includes('missing or insufficient permissions')
  );
}

export function normalizeAiSettings(
  parsed: Partial<AiChatbotSettingsStore> | null | undefined
): AiChatbotSettingsStore {
  if (!parsed || typeof parsed !== 'object') {
    return stripSecretsFromAiSettings(DEFAULT_AI_SETTINGS);
  }
  queueLegacyAiKeysForServerMigration(parsed.profiles);
  return stripSecretsFromAiSettings({
    activeProvider:
      parsed.activeProvider && PROVIDER_KEYS.includes(parsed.activeProvider)
        ? parsed.activeProvider
        : DEFAULT_AI_SETTINGS.activeProvider,
    hybridPipeline: normalizeHybridPipeline(parsed.hybridPipeline),
    profiles: {
      perplexity: {
        ...DEFAULT_AI_SETTINGS.profiles.perplexity,
        ...(parsed.profiles?.perplexity || {}),
        apiKey: '',
      },
      gemini: {
        ...DEFAULT_AI_SETTINGS.profiles.gemini,
        ...(parsed.profiles?.gemini || {}),
        apiKey: '',
      },
      openai: {
        ...DEFAULT_AI_SETTINGS.profiles.openai,
        ...(parsed.profiles?.openai || {}),
        apiKey: '',
      },
      anthropic: {
        ...DEFAULT_AI_SETTINGS.profiles.anthropic,
        ...(parsed.profiles?.anthropic || {}),
        apiKey: '',
      },
      custom_openai: {
        ...DEFAULT_AI_SETTINGS.profiles.custom_openai,
        ...(parsed.profiles?.custom_openai || {}),
        apiKey: '',
      },
    },
  });
}

export function mergeAiSettingsInitial(
  local: AiChatbotSettingsStore,
  cloud: AiChatbotSettingsStore
): { merged: AiChatbotSettingsStore; shouldPushBack: boolean } {
  queueLegacyAiKeysForServerMigration(local.profiles);
  queueLegacyAiKeysForServerMigration(cloud.profiles);
  return {
    merged: stripSecretsFromAiSettings(cloud),
    shouldPushBack: false,
  };
}

export function normalizeSkillList(parsed: unknown): SkillDocument[] {
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return DEFAULT_BUILTIN_SKILLS;
  }
  const sanitized: SkillDocument[] = parsed
    .filter((item): item is SkillDocument => Boolean(item && typeof item === 'object'))
    .map((item, idx) => ({
      id: typeof item.id === 'string' && item.id ? item.id : `skill_restored_${idx}`,
      name: typeof item.name === 'string' ? item.name : 'Untitled Skill',
      fileName: typeof item.fileName === 'string' ? item.fileName : 'skill.md',
      description: typeof item.description === 'string' ? item.description : '',
      content: typeof item.content === 'string' ? item.content : '',
      enabled: typeof item.enabled === 'boolean' ? item.enabled : true,
      isBuiltIn: Boolean(item.isBuiltIn),
      updatedAt:
        typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString(),
    }));

  if (sanitized.length === 0) return DEFAULT_BUILTIN_SKILLS;
  const existingIds = new Set(sanitized.map((s) => s.id));
  const missingBuiltIns = DEFAULT_BUILTIN_SKILLS.filter((b) => !existingIds.has(b.id));
  return [...sanitized, ...missingBuiltIns];
}

/**
 * First-time merge for skills:
 * Combines custom skills from local browser (e.g., created on Edge) with cloud skills,
 * picking the newer `updatedAt` when the same skill id exists on both sides.
 */
export function mergeSkillLibrariesInitial(
  local: SkillDocument[],
  cloud: SkillDocument[]
): { merged: SkillDocument[]; shouldPushBack: boolean } {
  const byId = new Map<string, SkillDocument>();
  for (const s of cloud) {
    byId.set(s.id, s);
  }

  let shouldPushBack = false;
  for (const localSkill of local) {
    const cloudSkill = byId.get(localSkill.id);
    if (!cloudSkill) {
      // Custom skill created locally on this browser
      if (!localSkill.isBuiltIn) {
        byId.set(localSkill.id, localSkill);
        shouldPushBack = true;
      }
      continue;
    }

    const localTime = Date.parse(localSkill.updatedAt || '') || 0;
    const cloudTime = Date.parse(cloudSkill.updatedAt || '') || 0;
    const isContentDifferent =
      localSkill.content !== cloudSkill.content ||
      localSkill.name !== cloudSkill.name ||
      localSkill.description !== cloudSkill.description ||
      localSkill.enabled !== cloudSkill.enabled;

    if (isContentDifferent && localTime > cloudTime) {
      byId.set(localSkill.id, localSkill);
      shouldPushBack = true;
    }
  }

  return {
    merged: normalizeSkillList(Array.from(byId.values())),
    shouldPushBack,
  };
}

export async function saveAiWriterSettingsToCloud(
  store: AiChatbotSettingsStore
): Promise<{ ok: boolean; permissionDenied?: boolean }> {
  queueLegacyAiKeysForServerMigration(store.profiles);
  const scrubbed = stripSecretsFromAiSettings(store);
  const ref = doc(db, 'settings', 'aiWriterSettings');
  // Embed hybridPipeline inside profilesJson to stay strictly within Firestore rules allowlist
  const profilesEnvelope = {
    ...scrubbed.profiles,
    __hybridPipeline: scrubbed.hybridPipeline,
  };
  const payload: Record<string, string> = {
    activeProvider: scrubbed.activeProvider,
    profilesJson: JSON.stringify(profilesEnvelope),
    updatedAt: new Date().toISOString(),
  };
  if (auth.currentUser?.uid) {
    payload.updatedByUid = auth.currentUser.uid;
  }

  try {
    await setDoc(ref, payload);
    return { ok: true };
  } catch (error) {
    return { ok: false, permissionDenied: isPermissionDeniedError(error) };
  }
}

export function subscribeAiWriterSettings(
  onData: (settings: AiChatbotSettingsStore | null) => void,
  onSyncState?: (state: CloudSyncState) => void
): () => void {
  const ref = doc(db, 'settings', 'aiWriterSettings');
  return onSnapshot(
    ref,
    (snap) => {
      onSyncState?.('synced');
      if (!snap.exists()) {
        onData(null);
        return;
      }
      try {
        const data = snap.data() as {
          activeProvider?: AiProviderType;
          profilesJson?: string;
        };
        const rawEnvelope = data.profilesJson ? JSON.parse(data.profilesJson) : {};
        const hybridPipeline =
          rawEnvelope && typeof rawEnvelope === 'object'
            ? rawEnvelope.__hybridPipeline
            : undefined;
        const hadCloudPlaintextKeys = queueLegacyAiKeysForServerMigration(rawEnvelope);
        const normalized = normalizeAiSettings({
          activeProvider: data.activeProvider,
          profiles: rawEnvelope,
          hybridPipeline,
        });
        if (hadCloudPlaintextKeys) {
          // Migrate any legacy plaintext keys to server vault and scrub from Firestore document
          void syncServerAiKeysStatus().then(() => {
            void saveAiWriterSettingsToCloud(normalized);
          });
        }
        onData(normalized);
      } catch {
        onData(null);
      }
    },
    (error) => {
      onSyncState?.(isPermissionDeniedError(error) ? 'permission_denied' : 'error');
    }
  );
}

export async function saveAiWriterSkillsToCloud(
  skills: SkillDocument[]
): Promise<{ ok: boolean; permissionDenied?: boolean }> {
  const ref = doc(db, 'settings', 'aiWriterSkills');
  const payload: Record<string, string> = {
    skillsJson: JSON.stringify(skills),
    updatedAt: new Date().toISOString(),
  };
  if (auth.currentUser?.uid) {
    payload.updatedByUid = auth.currentUser.uid;
  }

  try {
    await setDoc(ref, payload);
    return { ok: true };
  } catch (error) {
    console.warn('Could not sync AI skills to cloud:', error);
    return { ok: false, permissionDenied: isPermissionDeniedError(error) };
  }
}

export function subscribeAiWriterSkills(
  onData: (skills: SkillDocument[] | null) => void,
  onSyncState?: (state: CloudSyncState) => void
): () => void {
  const ref = doc(db, 'settings', 'aiWriterSkills');
  return onSnapshot(
    ref,
    (snap) => {
      onSyncState?.('synced');
      if (!snap.exists()) {
        onData(null);
        return;
      }
      try {
        const data = snap.data() as { skillsJson?: string };
        const parsed = data.skillsJson ? JSON.parse(data.skillsJson) : null;
        onData(normalizeSkillList(parsed));
      } catch {
        onData(null);
      }
    },
    (error) => {
      console.warn('AI skills cloud subscription error:', error);
      onSyncState?.(isPermissionDeniedError(error) ? 'permission_denied' : 'error');
    }
  );
}

const CLOUD_MAX_CONTEXT_CHARS = 60_000;
const CLOUD_COMBINED_CONTEXT_BYTES = 450_000;
const CLOUD_SOFT_BYTE_LIMIT = 750_000;
const CLOUD_HARD_BYTE_LIMIT = 795_000;

function getUtf8ByteSize(text: string): number {
  if (!text) return 0;
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  return unescape(encodeURIComponent(text)).length;
}

function sliceToMaxUtf8Bytes(text: string, maxBytes: number): string {
  if (!text || maxBytes <= 0) return '';
  if (getUtf8ByteSize(text) <= maxBytes) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (getUtf8ByteSize(text.slice(0, mid)) <= maxBytes) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  let sliced = text.slice(0, lo);
  // Avoid cutting in the middle of a UTF-16 surrogate pair
  if (sliced.length > 0) {
    const lastCode = sliced.charCodeAt(sliced.length - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      sliced = sliced.slice(0, -1);
    }
  }
  return sliced;
}

/**
 * Downscales & JPEG-compresses oversized base64 image data URLs (e.g. Data Lab 2x PNG charts)
 * so attached images stay crisp while fitting cleanly under Firestore document quotas.
 */
export async function compressDataUrlForCloud(
  dataUrl: string,
  maxWidth = 1000,
  quality = 0.8
): Promise<string> {
  if (
    typeof dataUrl !== 'string' ||
    !dataUrl.startsWith('data:image/') ||
    typeof document === 'undefined'
  ) {
    return dataUrl;
  }

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const natW = img.naturalWidth || 0;
        const natH = img.naturalHeight || 0;
        if (natW <= 0 || natH <= 0) {
          resolve(dataUrl);
          return;
        }
        const scale = natW > maxWidth ? maxWidth / natW : 1;
        const targetW = Math.max(1, Math.round(natW * scale));
        const targetH = Math.max(1, Math.round(natH * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const compressed = canvas.toDataURL('image/jpeg', quality);
        if (!compressed || !compressed.startsWith('data:image/')) {
          resolve(dataUrl);
          return;
        }
        if (scale === 1 && compressed.length >= dataUrl.length) {
          resolve(dataUrl);
          return;
        }
        resolve(compressed);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function measureContextFileBytes(f: WriterSession['contextFiles'][number]): number {
  const contentBytes = typeof f.content === 'string' ? getUtf8ByteSize(f.content) : 0;
  const extraExtracted = (f as unknown as { extractedText?: unknown }).extractedText;
  const extraBytes =
    typeof extraExtracted === 'string' ? getUtf8ByteSize(extraExtracted) : 0;
  return contentBytes + extraBytes;
}

function capContextFilesForCloud(
  files: WriterSession['contextFiles'],
  maxTotalBytes = CLOUD_COMBINED_CONTEXT_BYTES
): WriterSession['contextFiles'] {
  const safeFiles = Array.isArray(files) ? files : [];
  if (safeFiles.length === 0) return [];

  const perFileCapped = safeFiles.map((f) => {
    const cappedContent =
      typeof f.content === 'string' && f.content.length > CLOUD_MAX_CONTEXT_CHARS
        ? f.content.slice(0, CLOUD_MAX_CONTEXT_CHARS)
        : f.content;
    const extraExtracted = (f as unknown as { extractedText?: unknown }).extractedText;
    if (
      typeof extraExtracted === 'string' &&
      extraExtracted.length > CLOUD_MAX_CONTEXT_CHARS
    ) {
      return {
        ...f,
        content: cappedContent,
        extractedText: extraExtracted.slice(0, CLOUD_MAX_CONTEXT_CHARS),
      } as typeof f;
    }
    return cappedContent !== f.content ? { ...f, content: cappedContent } : f;
  });

  if (maxTotalBytes <= 0) {
    return perFileCapped.map((f) => {
      const extraExtracted = (f as unknown as { extractedText?: unknown }).extractedText;
      return typeof extraExtracted === 'string'
        ? ({ ...f, content: '', extractedText: '' } as typeof f)
        : { ...f, content: '' };
    });
  }

  const totalBytes = perFileCapped.reduce(
    (sum, f) => sum + measureContextFileBytes(f),
    0
  );
  if (totalBytes <= maxTotalBytes) {
    return perFileCapped;
  }

  // Water-filling allocation: smaller files keep 100%, oversized files split remaining global byte budget fairly
  const indexed = perFileCapped
    .map((f, idx) => ({ idx, bytes: measureContextFileBytes(f) }))
    .sort((a, b) => a.bytes - b.bytes);

  const budgets = new Array<number>(perFileCapped.length).fill(0);
  let remainingBudget = maxTotalBytes;
  for (let i = 0; i < indexed.length; i++) {
    const remainingCount = indexed.length - i;
    const fairShare = Math.floor(remainingBudget / remainingCount);
    const alloc = Math.min(indexed[i].bytes, fairShare);
    budgets[indexed[i].idx] = alloc;
    remainingBudget -= alloc;
  }

  return perFileCapped.map((f, idx) => {
    const allowed = budgets[idx];
    if (measureContextFileBytes(f) <= allowed) return f;
    const contentStr = typeof f.content === 'string' ? f.content : '';
    const extraExtracted = (f as unknown as { extractedText?: unknown }).extractedText;
    if (typeof extraExtracted === 'string') {
      const contentBudget = Math.floor(allowed * 0.65);
      const nextContent = sliceToMaxUtf8Bytes(contentStr, contentBudget);
      const nextExtra = sliceToMaxUtf8Bytes(
        extraExtracted,
        Math.max(0, allowed - getUtf8ByteSize(nextContent))
      );
      return {
        ...f,
        content: nextContent,
        extractedText: nextExtra,
      } as typeof f;
    }
    return {
      ...f,
      content: sliceToMaxUtf8Bytes(contentStr, allowed),
    };
  });
}

function capContextAndSourcesForCloud(
  files: WriterSession['contextFiles'],
  researchedSources: string | undefined,
  combinedBudgetBytes: number
): {
  contextFiles: WriterSession['contextFiles'];
  researchedSources: string | undefined;
} {
  if (combinedBudgetBytes <= 0) {
    return {
      contextFiles: capContextFilesForCloud(files, 0),
      researchedSources: typeof researchedSources === 'string' ? '' : researchedSources,
    };
  }
  const hasFiles = Array.isArray(files) && files.length > 0;
  const rawSources = typeof researchedSources === 'string' ? researchedSources : '';
  const maxSourceCap = hasFiles
    ? Math.floor(combinedBudgetBytes * 0.4)
    : combinedBudgetBytes;
  const cappedSourcesStr = rawSources
    ? sliceToMaxUtf8Bytes(rawSources, maxSourceCap)
    : rawSources;
  const sourcesBytes = cappedSourcesStr ? getUtf8ByteSize(cappedSourcesStr) : 0;
  const filesBudget = Math.max(0, combinedBudgetBytes - sourcesBytes);
  const cappedFiles = capContextFilesForCloud(files, filesBudget);

  return {
    contextFiles: cappedFiles,
    researchedSources:
      typeof researchedSources === 'string' ? cappedSourcesStr : researchedSources,
  };
}

function sanitizeSessionForCloud(session: WriterSession): WriterSession {
  // Strip volatile generating states, sanitize numeric fields, preserve accurate undo index after slicing,
  // and enforce global byte budget across contextFiles + researchedSources so documents stay lean (< 800KB)
  const safeOutline = Array.isArray(session.outline) ? session.outline : [];
  const safeTargetWordCount =
    Number.isFinite(session.targetWordCount) && session.targetWordCount > 0
      ? Math.round(session.targetWordCount)
      : 2000;

  const rawStack = Array.isArray(session.historyStack)
    ? session.historyStack.filter((item): item is string => typeof item === 'string')
    : [];
  const dropped = Math.max(0, rawStack.length - 5);
  const keptStack = rawStack.slice(-5);
  const rawIndex = Number.isFinite(session.historyIndex)
    ? Math.trunc(session.historyIndex)
    : -1;
  const adjustedHistoryIndex =
    keptStack.length === 0
      ? -1
      : Math.max(-1, Math.min(keptStack.length - 1, rawIndex - dropped));

  const { contextFiles, researchedSources } = capContextAndSourcesForCloud(
    session.contextFiles,
    session.researchedSources,
    CLOUD_COMBINED_CONTEXT_BYTES
  );

  return {
    ...session,
    targetWordCount: safeTargetWordCount,
    batchStatus:
      session.batchStatus === 'outlining' ||
      session.batchStatus === 'writing_sections' ||
      session.batchStatus === 'queued'
        ? 'idle'
        : session.batchStatus,
    outline: safeOutline.map((sec) => ({
      ...sec,
      status: sec.status === 'generating' ? 'idle' : sec.status,
    })),
    contextFiles,
    ...(researchedSources !== undefined ? { researchedSources } : {}),
    historyStack: keptStack,
    historyIndex: adjustedHistoryIndex,
  };
}

function buildSlimmedCloudCopy(
  session: WriterSession,
  maxCombinedContextBytes = 180_000
): WriterSession {
  // Strip undo history, redundant base64 dataUrl payloads, and trim context/sources budget cleanly
  const { contextFiles, researchedSources } = capContextAndSourcesForCloud(
    session.contextFiles,
    session.researchedSources,
    maxCombinedContextBytes
  );
  return {
    ...session,
    historyStack: [],
    historyIndex: -1,
    contextFiles,
    ...(researchedSources !== undefined ? { researchedSources } : {}),
    contextImages: (session.contextImages || []).map((img) => ({
      ...img,
      dataUrl: '',
    })),
  };
}

export async function saveWriterSessionToCloud(
  session: WriterSession
): Promise<{
  ok: boolean;
  slimmed?: boolean;
  permissionDenied?: boolean;
  error?: string;
}> {
  if (!session.id || !/^[a-zA-Z0-9_-]{1,128}$/.test(session.id)) {
    return { ok: false, error: 'ID phiên viết bài không hợp lệ.' };
  }
  const clean = sanitizeSessionForCloud(session);
  let working = clean;
  let slimmed = false;

  let workingJson = JSON.stringify(working);
  if (getUtf8ByteSize(workingJson) > CLOUD_SOFT_BYTE_LIMIT) {
    // Step 1: drop volatile undo snapshots first
    working = {
      ...working,
      historyStack: [],
      historyIndex: -1,
    };
    workingJson = JSON.stringify(working);
  }

  if (getUtf8ByteSize(workingJson) > CLOUD_SOFT_BYTE_LIMIT) {
    // Step 2: strip redundant base64 dataUrls & trim combined contextFiles + researchedSources progressively
    for (const budget of [180_000, 64_000, 16_000, 0]) {
      working = buildSlimmedCloudCopy(working, budget);
      slimmed = true;
      workingJson = JSON.stringify(working);
      if (getUtf8ByteSize(workingJson) <= CLOUD_SOFT_BYTE_LIMIT) {
        break;
      }
    }
  }

  if (getUtf8ByteSize(workingJson) > CLOUD_HARD_BYTE_LIMIT) {
    return {
      ok: false,
      slimmed,
      error: 'Phiên vượt giới hạn 795KB của Firestore',
    };
  }

  const ref = doc(db, 'aiWriterSessions', session.id);
  const buildPayload = (jsonStr: string): Record<string, string> => {
    const p: Record<string, string> = {
      id: session.id,
      payloadJson: jsonStr,
      updatedAt: session.updatedAt || new Date().toISOString(),
    };
    if (auth.currentUser?.uid) {
      p.updatedByUid = auth.currentUser.uid;
    }
    return p;
  };

  try {
    await setDoc(ref, buildPayload(workingJson));
    return slimmed ? { ok: true, slimmed: true } : { ok: true };
  } catch (error) {
    // Firestore rule rejects payloadJson.size() > 800_000 with permission-denied, so retry slimmed copy once even on permission-denied if not yet slimmed
    if (!slimmed) {
      const retrySlim = buildSlimmedCloudCopy(working, 48_000);
      const retryJson = JSON.stringify(retrySlim);
      if (getUtf8ByteSize(retryJson) > CLOUD_HARD_BYTE_LIMIT) {
        return {
          ok: false,
          slimmed: true,
          error: 'Phiên vượt giới hạn 795KB của Firestore',
        };
      }
      try {
        await setDoc(ref, buildPayload(retryJson));
        return { ok: true, slimmed: true };
      } catch (retryErr) {
        console.warn(`Could not sync slimmed writer session ${session.id}:`, retryErr);
        return {
          ok: false,
          slimmed: true,
          permissionDenied: isPermissionDeniedError(retryErr),
          error:
            retryErr instanceof Error
              ? retryErr.message
              : 'Lỗi đồng bộ phiên lên Cloud Firestore.',
        };
      }
    }
    console.warn(`Could not sync writer session ${session.id}:`, error);
    return {
      ok: false,
      ...(slimmed ? { slimmed: true } : {}),
      permissionDenied: isPermissionDeniedError(error),
      error:
        error instanceof Error
          ? error.message
          : 'Lỗi đồng bộ phiên lên Cloud Firestore.',
    };
  }
}

export async function deleteWriterSessionFromCloud(sessionId: string): Promise<void> {
  if (!sessionId || !/^[a-zA-Z0-9_-]{1,128}$/.test(sessionId)) return;
  try {
    await deleteDoc(doc(db, 'aiWriterSessions', sessionId));
  } catch (error) {
    console.warn(`Could not delete writer session ${sessionId} from cloud:`, error);
  }
}

export function subscribeWriterSessions(
  onData: (sessions: WriterSession[]) => void,
  onSyncState?: (state: CloudSyncState) => void,
  options?: { isStaffMode?: boolean; uid?: string }
): () => void {
  const colRef = collection(db, 'aiWriterSessions');
  const activeUid = options?.uid || auth.currentUser?.uid || '';
  const targetQuery =
    options?.isStaffMode && activeUid
      ? query(colRef, where('updatedByUid', '==', activeUid))
      : colRef;

  return onSnapshot(
    targetQuery,
    (snap) => {
      onSyncState?.('synced');
      const list: WriterSession[] = [];
      for (const docSnap of snap.docs) {
        try {
          const data = docSnap.data() as {
            payloadJson?: string;
            updatedByUid?: string;
          };
          // Keep Admin's workspace separate from CTVs' sessions too
          if (
            activeUid &&
            data.updatedByUid &&
            data.updatedByUid !== activeUid
          ) {
            continue;
          }
          if (!data.payloadJson) continue;
          const parsed = JSON.parse(data.payloadJson) as WriterSession;
          if (parsed && typeof parsed === 'object' && parsed.id) {
            list.push(sanitizeWriterSession(parsed));
          }
        } catch {
          // ignore malformed doc
        }
      }
      list.sort(
        (a, b) =>
          (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0)
      );
      onData(list);
    },
    (error) => {
      console.warn('Writer sessions cloud subscription error:', error);
      onSyncState?.(isPermissionDeniedError(error) ? 'permission_denied' : 'error');
    }
  );
}
