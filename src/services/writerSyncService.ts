import { onAuthStateChanged } from 'firebase/auth';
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
    fallbackProvider:
      parsed.fallbackProvider && PROVIDER_KEYS.includes(parsed.fallbackProvider)
        ? parsed.fallbackProvider
        : DEFAULT_AI_SETTINGS.fallbackProvider,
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
      localSkill.description !== cloudSkill.description;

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
  // Embed hybridPipeline & fallbackProvider inside profilesJson to stay strictly within Firestore rules allowlist
  const profilesEnvelope = {
    ...scrubbed.profiles,
    __hybridPipeline: scrubbed.hybridPipeline,
    ...(scrubbed.fallbackProvider
      ? { __fallbackProvider: scrubbed.fallbackProvider }
      : {}),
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
        const fallbackProvider =
          rawEnvelope && typeof rawEnvelope === 'object'
            ? rawEnvelope.__fallbackProvider
            : undefined;
        const hadCloudPlaintextKeys = queueLegacyAiKeysForServerMigration(rawEnvelope);
        const normalized = normalizeAiSettings({
          activeProvider: data.activeProvider,
          fallbackProvider,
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

function sanitizeSessionForCloud(session: WriterSession): WriterSession {
  // Strip volatile generating states & cap undo stack so documents stay lean (< 800KB)
  return {
    ...session,
    batchStatus:
      session.batchStatus === 'outlining' ||
      session.batchStatus === 'writing_sections' ||
      session.batchStatus === 'queued'
        ? 'idle'
        : session.batchStatus,
    outline: session.outline.map((sec) => ({
      ...sec,
      status: sec.status === 'generating' ? 'idle' : sec.status,
    })),
    historyStack: (session.historyStack || []).slice(-5),
    historyIndex: Math.min(
      session.historyIndex,
      Math.max(-1, Math.min(5, (session.historyStack || []).length) - 1)
    ),
  };
}

export interface SaveWriterSessionResult {
  ok: boolean;
  permissionDenied?: boolean;
  oversize?: boolean;
  payloadChars?: number;
}

const EMERGENCY_IDB_NAME = 'assigntrack_writer_emergency_vault_v1';
const EMERGENCY_IDB_STORE = 'unsynced_sessions';

interface EmergencyIdbRecord {
  id: string;
  uid: string;
  reason: 'offline' | 'oversize' | 'error';
  savedAt: string;
  session: WriterSession;
}

function openEmergencyWriterIdb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(EMERGENCY_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const dbInst = req.result;
        if (!dbInst.objectStoreNames.contains(EMERGENCY_IDB_STORE)) {
          dbInst.createObjectStore(EMERGENCY_IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveEmergencySessionToIdb(
  session: WriterSession,
  reason: 'offline' | 'oversize' | 'error' = 'error'
): Promise<boolean> {
  const uid = auth.currentUser?.uid || '';
  if (!uid || !session?.id) return false;
  const dbInst = await openEmergencyWriterIdb();
  if (!dbInst) return false;

  const clean = sanitizeSessionForCloud(session);
  return new Promise((resolve) => {
    try {
      const tx = dbInst.transaction(EMERGENCY_IDB_STORE, 'readwrite');
      const store = tx.objectStore(EMERGENCY_IDB_STORE);
      const record: EmergencyIdbRecord = {
        id: clean.id,
        uid,
        reason,
        savedAt: new Date().toISOString(),
        session: clean,
      };
      store.put(record);
      tx.oncomplete = () => {
        dbInst.close();
        resolve(true);
      };
      tx.onerror = () => {
        dbInst.close();
        resolve(false);
      };
    } catch {
      dbInst.close();
      resolve(false);
    }
  });
}

export async function removeEmergencySessionFromIdb(
  sessionId: string
): Promise<void> {
  if (!sessionId) return;
  const dbInst = await openEmergencyWriterIdb();
  if (!dbInst) return;
  return new Promise((resolve) => {
    try {
      const tx = dbInst.transaction(EMERGENCY_IDB_STORE, 'readwrite');
      tx.objectStore(EMERGENCY_IDB_STORE).delete(sessionId);
      tx.oncomplete = () => {
        dbInst.close();
        resolve();
      };
      tx.onerror = () => {
        dbInst.close();
        resolve();
      };
    } catch {
      dbInst.close();
      resolve();
    }
  });
}

export async function loadEmergencySessionsFromIdb(
  uid?: string
): Promise<Array<{ session: WriterSession; reason: 'offline' | 'oversize' | 'error' }>> {
  const activeUid = uid || auth.currentUser?.uid || '';
  if (!activeUid) return [];
  const dbInst = await openEmergencyWriterIdb();
  if (!dbInst) return [];

  return new Promise((resolve) => {
    try {
      const tx = dbInst.transaction(EMERGENCY_IDB_STORE, 'readwrite');
      const store = tx.objectStore(EMERGENCY_IDB_STORE);
      const getAllReq = store.getAll();
      const valid: Array<{
        session: WriterSession;
        reason: 'offline' | 'oversize' | 'error';
      }> = [];

      getAllReq.onsuccess = () => {
        const records = (getAllReq.result || []) as EmergencyIdbRecord[];
        for (const rec of records) {
          if (!rec || rec.uid !== activeUid || !rec.session?.id) {
            if (rec?.id) store.delete(rec.id);
            continue;
          }
          valid.push({
            session: sanitizeWriterSession(rec.session),
            reason: rec.reason || 'error',
          });
        }
      };
      tx.oncomplete = () => {
        dbInst.close();
        resolve(valid);
      };
      tx.onerror = () => {
        dbInst.close();
        resolve([]);
      };
    } catch {
      dbInst.close();
      resolve([]);
    }
  });
}

export async function clearAllEmergencySessionsFromIdb(): Promise<void> {
  const dbInst = await openEmergencyWriterIdb();
  if (!dbInst) return;
  return new Promise((resolve) => {
    try {
      const tx = dbInst.transaction(EMERGENCY_IDB_STORE, 'readwrite');
      tx.objectStore(EMERGENCY_IDB_STORE).clear();
      tx.oncomplete = () => {
        dbInst.close();
        resolve();
      };
      tx.onerror = () => {
        dbInst.close();
        resolve();
      };
    } catch {
      dbInst.close();
      resolve();
    }
  });
}

// Auto-purge emergency IndexedDB draft backups immediately when user signs out
if (typeof window !== 'undefined') {
  try {
    onAuthStateChanged(auth, (u) => {
      if (!u) {
        void clearAllEmergencySessionsFromIdb();
      }
    });
  } catch {
    // ignore auth init issues in test environments
  }
}

export async function saveWriterSessionToCloud(
  session: WriterSession
): Promise<SaveWriterSessionResult> {
  if (!session.id || !/^[a-zA-Z0-9_-]{1,128}$/.test(session.id)) {
    return { ok: false };
  }
  const clean = sanitizeSessionForCloud(session);
  let finalJson = JSON.stringify(clean);
  if (finalJson.length > 790_000) {
    // Tier 1 compaction: strip undo historyStack
    clean.historyStack = [];
    clean.historyIndex = -1;
    finalJson = JSON.stringify(clean);
  }
  if (finalJson.length > 795_000 && clean.researchedSources && clean.researchedSources.length > 14_000) {
    // Tier 2 compaction: trim cached research dossier while keeping all written sections 100% intact
    clean.researchedSources = clean.researchedSources.slice(0, 14_000);
    finalJson = JSON.stringify(clean);
  }

  if (finalJson.length > 795_000) {
    return {
      ok: false,
      oversize: true,
      payloadChars: finalJson.length,
    };
  }

  const ref = doc(db, 'aiWriterSessions', session.id);
  const payload: Record<string, string> = {
    id: session.id,
    payloadJson: finalJson,
    updatedAt: session.updatedAt || new Date().toISOString(),
  };
  if (auth.currentUser?.uid) {
    payload.updatedByUid = auth.currentUser.uid;
  }

  try {
    await setDoc(ref, payload);
    return { ok: true, payloadChars: finalJson.length };
  } catch (error) {
    console.warn(`Could not sync writer session ${session.id}:`, error);
    return {
      ok: false,
      permissionDenied: isPermissionDeniedError(error),
      payloadChars: finalJson.length,
    };
  }
}

export async function deleteWriterSessionFromCloud(sessionId: string): Promise<void> {
  void removeEmergencySessionFromIdb(sessionId);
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
