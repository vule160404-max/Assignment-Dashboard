import type { WriterSession } from '../../components/admin/writer/types';

function fnv1a(text: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function hashText(text: string): string {
  return `${fnv1a(text, 0x811c9dc5)}${fnv1a(text, 0x9e3779b9)}`;
}

export function fingerprintSession(session: Pick<WriterSession, 'outline'>): string {
  const canonical = session.outline
    .map((section) => `${section.id}\u001f${section.title}\u001f${section.content}`)
    .join('\u001e');
  return hashText(canonical);
}

/** The review card and export gate must use the same excerpt lengths. */
export function excerptPreview(excerpts: readonly string[]): string {
  const limit = excerpts.length === 1 ? 280 : 135;
  return excerpts.map(text => text.length > limit ? `${text.slice(0,limit-1)}…` : text).join(' / ');
}
