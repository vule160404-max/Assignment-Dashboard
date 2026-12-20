import { auth } from '../firebase';
import type { DispatchMission } from './types';

export const DISPATCH_MISSIONS_STORAGE_KEY = 'assigntrack_dispatch_missions_v1';
const MAX_SAVED_MISSIONS = 15;
const MAX_DATA_URL_PERSIST_CHARS = 180_000;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function sanitizeMissionForPersistence(
  mission: DispatchMission
): DispatchMission {
  return {
    ...mission,
    activeHandoffs: [],
    blackboard: {
      ...mission.blackboard,
      uploadedFiles: mission.blackboard.uploadedFiles.map((f) => ({
        ...f,
        rawBase64: undefined,
        textContent: f.textContent.slice(0, 12000),
      })),
      dataBundle: mission.blackboard.dataBundle
        ? {
            ...mission.blackboard.dataBundle,
            zipBase64DataUrl: undefined,
            croppedAssets: mission.blackboard.dataBundle.croppedAssets.map((a) => ({
              ...a,
              dataUrl:
                a.dataUrl.length <= MAX_DATA_URL_PERSIST_CHARS ? a.dataUrl : '',
            })),
            contextImages: mission.blackboard.dataBundle.contextImages.map((img) => ({
              ...img,
              dataUrl:
                img.dataUrl.length <= MAX_DATA_URL_PERSIST_CHARS ? img.dataUrl : '',
            })),
          }
        : undefined,
      exports: mission.blackboard.exports.map((exp) => ({
        ...exp,
        dataUrl:
          exp.dataUrl.length <= MAX_DATA_URL_PERSIST_CHARS ? exp.dataUrl : '',
      })),
    },
  };
}

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage;
}

export function loadLocalMissions(storage?: StorageLike | null): DispatchMission[] {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return [];
  try {
    const raw = store.getItem(DISPATCH_MISSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as DispatchMission[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalMissions(
  missions: DispatchMission[],
  storage?: StorageLike | null
): void {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return;
  const trimmed = missions
    .slice(0, MAX_SAVED_MISSIONS)
    .map(sanitizeMissionForPersistence);
  try {
    store.setItem(DISPATCH_MISSIONS_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Strip all dataUrls on quota pressure so mission metadata still persists
    try {
      const ultraLight = trimmed.map((m) => ({
        ...m,
        blackboard: {
          ...m.blackboard,
          dataBundle: m.blackboard.dataBundle
            ? {
                ...m.blackboard.dataBundle,
                croppedAssets: [],
                contextImages: [],
                csvContent: m.blackboard.dataBundle.csvContent.slice(0, 8000),
              }
            : undefined,
          exports: m.blackboard.exports.map((e) => ({ ...e, dataUrl: '' })),
        },
      }));
      store.setItem(DISPATCH_MISSIONS_STORAGE_KEY, JSON.stringify(ultraLight));
    } catch {
      // ignore
    }
  }
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  const user = auth?.currentUser;
  if (!user) return headers;
  try {
    const token = await user.getIdToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  } catch {
    // ignore
  }
  return headers;
}

export async function pullMissionsFromCloud(): Promise<DispatchMission[] | null> {
  try {
    const headers = await getAuthHeaders();
    const resp = await fetch('/api/dispatch-room/missions', {
      method: 'GET',
      credentials: 'same-origin',
      headers,
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { missions?: unknown };
    return Array.isArray(data?.missions) ? (data.missions as DispatchMission[]) : null;
  } catch {
    return null;
  }
}

export async function pushMissionsToCloud(
  missions: DispatchMission[]
): Promise<boolean> {
  try {
    const headers = await getAuthHeaders();
    const sanitized = missions
      .slice(0, MAX_SAVED_MISSIONS)
      .map(sanitizeMissionForPersistence);
    const resp = await fetch('/api/dispatch-room/missions', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ missions: sanitized }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}
