import type { WriterSession } from '../../components/admin/writer/types';
import { isCourseReference } from './courseLocators';

export interface CourseSource {
  sectionId: string;
  title: string;
  chapter: number;
  term: string;
  file?: string;
  line?: number;
  definition?: string;
  status: 'located' | 'missing' | 'ambiguous' | 'mismatch';
}

// Exact locations in supplied handouts are distinct from bibliographic verification.
export function courseSources(session: WriterSession): CourseSource[] {
  const result: CourseSource[] = [];
  const catalog: Omit<CourseSource, 'status' | 'sectionId'>[] = [];
  for (const file of session.contextFiles ?? []) {
    if (!isCourseReference(file.content)) continue;
    const lines = file.content.split(/\r?\n/).map(s=>s.trim());
    const title = lines.find(Boolean)!;
    let chapter = 0;
    for (const [i,line] of lines.entries()) {
      const heading = line.match(/^Chapter (\d+)\b/);
      if (heading) chapter = Number(heading[1]);
      const row = line.match(/^\|\s*([^|]{1,100}?)\s*\|\s*([^|]+?)\s*\|/);
      if (chapter && row && /[\p{L}]/u.test(row[2]) && !/^(concept or person|term|concept)$/i.test(row[1]))
        catalog.push({title,chapter,term:row[1],definition:row[2],file:file.name,line:i+1});
    }
  }
  const terms = [...new Set(catalog.map(e=>e.term))].sort((a,b)=>b.length-a.length);
  const titles = [...new Set(catalog.map(e=>e.title))];
  for (const section of session.outline) {
    if (/^(?:references|bibliography|tài liệu tham khảo)\b/i.test(section.title)) continue;
    for (const line of section.content.split(/\r?\n/)) {
      const mentioned = new Set(titles);
      // Detect explicit locator syntax independently of the uploaded catalogue.
      // An absent or unsupported handout must remain a missing source.
      for (const match of line.matchAll(/[\p{L}\d][\p{L}\d .-]{1,70} Chapters? \d+(?: and \d+)?(?=,\s*Chapter \d+,)/gu)) {
        const candidate = match[0];
        const known = titles.some(title => candidate.endsWith(title) &&
          (candidate === title || !/[\p{L}\p{N}-]/u.test(candidate[candidate.length-title.length-1])));
        if (!known) mentioned.add(candidate);
      }
      for (const title of titles) {
        const prefix = title.replace(/\d+(?: and \d+)?$/, '');
        for (const part of line.split(prefix).slice(1)) {
          const suffix = part.match(/^\d+(?: and \d+)?(?=,\s*Chapter \d+,)/);
          if (suffix) mentioned.add(prefix + suffix[0]);
        }
      }
      for (const title of mentioned) {
        let cursor = 0;
        while ((cursor = line.indexOf(title,cursor)) >= 0) {
          const boundary = cursor === 0 || !/[\p{L}\p{N}-]/u.test(line[cursor-1]);
          cursor += title.length;
          if (!boundary) continue;
          const ref = line.slice(cursor).match(/^,\s*Chapter (\d+),\s*(.+)/);
          if (!ref) continue;
          const chapter = Number(ref[1]);
          let tail = ref[2];
          const sectionId = section.id;
          // The term can precede the handout. Verify the adjacent definition as well.
          const preceding = line.slice(0,cursor-title.length).match(/\bconcept of [“"]([^”"\n]{1,100})[”"] (?:from|in) $/i);
          const definition = tail.match(/^which defines ([^.!?\n]+[.!?])(?:\s|$)/i);
          if (preceding && definition) {
            const term = preceding[1];
            const matches = catalog.filter(e => e.title === title && e.chapter === chapter && e.term === term);
            const canonical = (value = '') => value.trim().replace(/^./, c=>c.toLowerCase());
            const status = !matches.length ? 'missing' : new Set(matches.map(m=>m.definition)).size > 1 ? 'ambiguous' :
              canonical(matches[0].definition) === canonical(definition[1]) ? 'located' : 'mismatch';
            result.push({...(matches[0] ?? {title,chapter,term}),sectionId,status});
            continue;
          }
          for (;;) {
            const term = terms.find(t => tail.startsWith(t) && !/[\p{L}\p{N}-]/u.test(tail[t.length] ?? ''));
            if (!term) {
              result.push({title,chapter,term:tail.split(/[.,;:]/)[0].slice(0,70),sectionId,status:'missing'});
              break;
            }
            const matches = catalog.filter(e => e.title === title && e.chapter === chapter && e.term === term);
            tail = tail.slice(term.length);
            const quoted = tail.match(/^\.\s*Definition:\s*(.*)$/i)
              ?? tail.match(/^\s+states\s+[“"]([^”"]*)[”"]/i);
            const ambiguous = new Set(matches.map(m=>m.definition)).size > 1;
            const status = !matches.length ? 'missing' : ambiguous ? 'ambiguous' :
              quoted && quoted[1].trim() !== matches[0].definition ? 'mismatch' : 'located';
            result.push({...(matches[0] ?? {title,chapter,term}),sectionId,status});
            const next = tail.match(/^(?:,\s+(?:and )?| and )([\p{Lu}].*)/u)
              ?? tail.match(/^[^.!?;]{1,140}?, (?:while|whereas) ([\p{Lu}].*)/u);
            if (!next || (!terms.some(t=>next[1].startsWith(t)) && !/^,? and /.test(tail))) break;
            // A second explicit citation has its own title and chapter, not a shared term.
            if (/^[\p{L}\d .-]{2,71} Chapters? \d+(?: and \d+)?,\s*Chapter \d+,/u.test(next[1])) break;
            tail = next[1];
          }
        }
      }
    }
  }
  return result;
}
