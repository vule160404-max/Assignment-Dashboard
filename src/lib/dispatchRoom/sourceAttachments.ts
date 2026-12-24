import type { EvidenceRecord } from './types';

type Attachment = { id: string; name: string; textContent: string };

/** User-supplied metadata identifies local text only. It does not confirm publication. */
export function supplementUploadedSourceRecords(files: Attachment[], records: EvidenceRecord[]) {
  const out = [...records];
  for (const file of files) {
    if (/\b(?:brief|assignment|solution|draft|answer|references)\b/i.test(file.name.replace(/_/g, ' ')))
      continue;
    const header = file.textContent
      .trim()
      .match(
        /^Title:[ \t]*([^\r\n]{3,250})\r?\nAuthors?:[ \t]*([^\r\n]{2,300})\r?\nYear:[ \t]*((?:19|20)\d{2})[ \t]*\r?\n+/i,
      );
    if (!header) continue;
    const fullText = file.textContent
      .trim()
      .slice(header[0].length)
      .split(/^\s*(?:references|bibliography|tài liệu tham khảo)\s*$/im)[0]
      .trim();
    const title = header[1].trim();
    const authors = header[2]
      .split(/;|\s+&\s+/)
      .map((a) => a.trim())
      .filter(Boolean);
    const year = Number(header[3]);
    const id = `attachment:${file.id}`;
    if (title.length < 3 || !authors.length || fullText.length < 20 || /^assignment brief/im.test(fullText))
      continue;
    if (
      out.some(
        (r) =>
          r.id === id || (r.title === title && r.year === year && r.authors.join(';') === authors.join(';')),
      )
    )
      continue;
    out.push({ id, title, authors, year, fullText });
  }
  return out;
}
