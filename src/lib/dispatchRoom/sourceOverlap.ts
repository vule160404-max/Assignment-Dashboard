import type { PaperAuditIssue } from '../aiWriterClient';

type Source = { name:string; textContent:string };
type Section = { id:string; title:string; content?:string };
// Preserve offsets in the raw text. Never join a table cell to the next one.
function* windows(text:string) {
  const words:RegExpMatchArray[]=[];
  for (const match of text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    words.push(match);
    if (words.length < 8) continue;
    const start=words[0].index!;
    yield { key:words.map(w=>w[0].normalize('NFC').toLowerCase()).join(' '),
      snippet:text.slice(start,match.index!+match[0].length) };
    words.shift();
  }
}

export function sourceOverlap(sections:readonly Section[], sources:readonly Source[]):PaperAuditIssue[] {
  const issues:PaperAuditIssue[]=[];
  if (!sources.length) return issues;
  const wanted=new Map<string,Map<string,{section:Section; snippet:string}>>();
  for(const section of sections) {
    for(const cell of (section.content||'').split(/[\r\n|]/)) {
      for(const {key,snippet} of windows(cell)) {
        const matches=wanted.get(key)??new Map();
        if(!matches.has(section.id)) matches.set(section.id,{section,snippet});
        wanted.set(key,matches);
      }
    }
  }
  if(!wanted.size)return issues;
  const seen=new Set<string>();
  for(const source of sources) {
    const lines=source.textContent.split(/\r\n?|\n/);
    for(const [i,line] of lines.entries()) for(const cell of line.split('|')) {
      for(const {key} of windows(cell)) {
        const matches=wanted.get(key);
        if(!matches)continue;
        for(const {section,snippet} of matches.values()) {
          if(seen.has(section.id)) continue;
          seen.add(section.id);
          issues.push({id:`source_overlap_${section.id}`,category:'doi_and_sources',severity:'info',
            sectionId:section.id,sectionTitle:section.title,autoFixable:false,matchSnippet:snippet,
            title:'Đọc lại cách dẫn học liệu',
            detail:`${source.name}, dòng ${i+1} của văn bản trích có cụm từ trùng. Kiểm tra ngữ cảnh, dấu trích dẫn và yêu cầu diễn đạt bằng lời riêng. Đây chỉ là gợi ý rà soát.`});
        }
      }
    }
  }
  return issues;
}
