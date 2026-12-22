import type { WriterSession } from '../../components/admin/writer/types';

export function isCourseReference(text: string) {
  return /^\s*[\p{L}\d .-]{2,70} Chapters? \d+(?: and \d+)?\s*\r?\n\s*Student concept reference\s*$/imu.test(
    text.slice(0, 200),
  );
}

/** Index definitions with an explicit title, chapter and a named term. Do not infer authors or dates. */
export function courseLocators(session: WriterSession) {
  const entries = new Map<string, string>();
  for (const file of session.contextFiles ?? []) {
    const lines = file.content
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!isCourseReference(file.content)) continue;
    let chapter = '';
    for (const line of lines) {
      if (/^Chapter \d+\b/.test(line)) chapter = line.match(/^Chapter \d+/)![0];
      const row = line.match(/^\|\s*([\p{L} -]{5,48}?)\s*\|\s*([^|]{16,320})\|/u);
      if (!chapter || !row || !/[.?!]/.test(row[2])) continue;
      const term = row[1].trim();
      if (
        /^(?:the |a |an |this |that |other |example|employees|activities|systems|communication$)/i.test(term)
      )
        continue;
      const locator = `Concept source: ${lines[0]}, ${chapter}, ${term}.`;
      const definition = row[2].trim().split(/(?<=[.?!])\s+/)[0];
      if (definition.split(/\s+/).length <= 20) entries.set(`${locator} Definition: ${definition}`, term);
    }
  }
  return entries;
}

export function courseNote(text: string, entries: Map<string, string>) {
  const words = ` ${text.toLowerCase().replace(/[^\p{L}-]+/gu, ' ')} `;
  return [...entries]
    .filter(([, term]) => words.includes(` ${term.toLowerCase()} `))
    .sort((a, b) => b[1].length - a[1].length)[0]?.[0];
}
