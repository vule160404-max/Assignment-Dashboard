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
      const definition = row[2].trim();
      if (definition.split(/\s+/).length <= 55) entries.set(`${locator} Definition: ${definition}`, term);
    }
  }
  return entries;
}

/** Match the supplied handout title, chapter and term together in prose. */
export function hasInlineCourseLocator(text: string, entries: Map<string, string>) {
  const prose = text.split(/\r?\n/).filter(line => !/^\s*Concept source:/i.test(line)).join('\n');
  for (const key of entries.keys()) {
    const locator = key.split('. Definition: ')[0].replace(/^Concept source: /, '');
    const start = prose.indexOf(locator);
    if (start >= 0 && !/[\p{L}\p{N}-]/u.test(prose[start + locator.length] ?? '') &&
        (start === 0 || !/[\p{L}\p{N}-]/u.test(prose[start - 1]))) return true;
  }
  return false;
}

export function courseNote(text: string, entries: Map<string, string>) {
  if (hasInlineCourseLocator(text, entries)) return undefined;
  // Only credit a concept the writer defines or applies, never an incidental word or table header.
  const prose = text.split(/\r?\n/).filter(line => !/^\s*(?:\||Concept source:)/i.test(line)).join('\n');
  for (const [key,term] of entries) {
    if (!/^[\p{L} -]+$/u.test(term)) continue;
    const explained = new RegExp(`(?:^|[.!?]\\s+)${term} (?:means|is defined as|refers to|is the process of|sets|involves|compares|allocates|coordinates|guides|addresses|requires) `,'imu');
    if (!explained.test(prose)) continue;
    const [source,definition] = key.split('. Definition: ');
    if (!definition || /[“”]/.test(definition) || [...entries.values()].filter(t=>t===term).length !== 1) continue;
    return `${source.replace(/^Concept source: /, '')} states “${definition}”`;
  }
  return undefined;
}

export function shapeCourseParagraphs(text: string, entries: Map<string, string>, allowChoice = false): string {
  if (!entries.size) return text;
  return text.replace(/[^\r\n]+/g, line => {
    if (/^\s*(?:[|#>*`-]|\d)|[\d|“”"()[\]`]/.test(line)) return line;
    const sentences = line.split(/(?<=[.!?]) +(?=[A-Z])/);
    const seen = new Set<string>();
    const parts = sentences.filter(sentence => {
      if (sentence.split(/\s+/).length < 12 || !/[.!?]$/.test(sentence)) return true;
      if (seen.has(sentence)) return false;
      seen.add(sentence);
      return true;
    });
    const prose = parts.length === sentences.length ? line : parts.join(' ');
    const proposal = prose.match(/^(One leadership approach that could be applied to [^.!?]+ is )([a-z-]+ leadership)\. This approach emphasizes ([a-z -]+)\./i);
    if (!allowChoice || !proposal || /\b(?:compare|unlike|instead of|versus|contrast|according to)\b/i.test(prose)) return prose;
    const normalize = (value:string) => value.toLowerCase().replace(/\b(?:an?|the)\b/g,'').replace(/[.]/g,'').replace(/ +/g,' ').trim();
    const matches = [...entries].filter(([key,term])=>/^[a-z-]+ leadership$/i.test(term) && normalize(key.split('. Definition: ')[1] ?? '') === normalize(proposal[3]));
    if (matches.length !== 1 || matches[0][1].toLowerCase() === proposal[2].toLowerCase()) return prose;
    const locator = matches[0][0].split('. Definition: ')[0].replace(/^Concept source: /,'');
    return `${proposal[1]}${matches[0][1].toLowerCase()}. ${locator} emphasizes ${proposal[3]}.` + prose.slice(proposal[0].length);
  });
}
