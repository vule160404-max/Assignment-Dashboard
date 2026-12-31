// Server-only Firestore REST reads. Do not import this module from client code.
import { GoogleAuth } from 'google-auth-library';

export interface FirestoreDocumentRead {
  projectId: string;
  databaseId: string;
  documentPath: readonly string[];
  /** Opt-in rule-authorized read; never falls back to ADC or anonymous access. */
  firebaseIdToken?: string;
}

export type FirestoreDocumentReader = (
  document: FirestoreDocumentRead
) => Promise<Response>;

interface FirestoreReadDependencies {
  authMode?: string;
  fetch?: typeof globalThis.fetch;
  getAccessToken?: () => Promise<string | null | undefined>;
  timeoutMs?: number;
}

let googleAuth: GoogleAuth | undefined;
async function getAdcAccessToken(): Promise<string | null> {
  googleAuth ??= new GoogleAuth({
    scopes: ['https://www.googleapis.com/auth/datastore'],
  });
  return (await googleAuth.getAccessToken()) ?? null;
}

function encodeSegment(segment: string): string {
  // URL parsers normalize dot segments even when percent encoded.
  if (!segment || segment === '.' || segment === '..') {
    throw new Error('Invalid Firestore document path.');
  }
  return encodeURIComponent(segment);
}

async function tokenBeforeTimeout(
  getAccessToken: () => Promise<string | null | undefined>,
  signal: AbortSignal
): Promise<string | null | undefined> {
  signal.throwIfAborted();
  let onAbort: () => void;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(new Error('Firestore authentication timed out.'));
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([getAccessToken(), aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort!);
  }
}

export function createFirestoreDocumentReader(
  dependencies: FirestoreReadDependencies = {}
): FirestoreDocumentReader {
  return async ({ projectId, databaseId, documentPath, firebaseIdToken }) => {
    try {
      const mode = (dependencies.authMode ?? process.env.FIRESTORE_SERVER_AUTH ?? '')
        .trim().toLowerCase();
      if (mode && mode !== 'legacy' && mode !== 'adc') {
        throw new Error('Invalid Firestore server authentication mode.');
      }
      if (!documentPath.length || documentPath.length % 2 !== 0) {
        throw new Error('Invalid Firestore document path.');
      }
      const url = `https://firestore.googleapis.com/v1/projects/${encodeSegment(projectId)}` +
        `/databases/${encodeSegment(databaseId)}/documents/` +
        documentPath.map(encodeSegment).join('/');
      const signal = AbortSignal.timeout(dependencies.timeoutMs ?? 5000);
      const headers = new Headers();
      if (firebaseIdToken !== undefined) {
        if (!firebaseIdToken.trim()) throw new Error('Missing Firebase ID token.');
        headers.set('Authorization', `Bearer ${firebaseIdToken}`);
      } else if (mode === 'adc') {
        const token = await tokenBeforeTimeout(
          dependencies.getAccessToken ?? getAdcAccessToken, signal
        );
        if (!token || !token.trim()) {
          throw new Error('Firestore server authentication unavailable.');
        }
        headers.set('Authorization', `Bearer ${token}`);
      }
      signal.throwIfAborted();
      return await (dependencies.fetch ?? globalThis.fetch)(url, {
        method: 'GET', headers, signal, redirect: 'error',
      });
    } catch {
      // ADC/library/network errors may embed credentials, headers, or URLs.
      // Never propagate their messages/causes or retry as an anonymous caller.
      throw new Error('Firestore server document read failed.');
    }
  };
}

export const readFirestoreDocument = createFirestoreDocumentReader();
