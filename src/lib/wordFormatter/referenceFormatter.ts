import type { ReferenceStandard } from './typesAndPresets';
import { XmlElement, el, escXml, txt } from './xmlAst';

export interface ParsedReference {
  id: string; raw: string; cleaned: string; authors: string;
  sortKeyVn: string; sortKeyIntl: string; year: string;
  title: string; venue: string; urlOrDoi: string;
  isVietnamese: boolean; origIndex: number;
}

const VN_DIACRITIC_RE = /[À-ỹĐđ]/;
const VN_KEYWORD_RE = /\b(?:NXB|Nhà xuất bản|Tạp chí|Luận văn|Luận án|Đại học|Bộ Giáo dục|Hà Nội|TP\.?\s*HCM|và|trang)\b/i;
const LEADING_PREFIX_RE = /^(?:\[\d+\]|\d+[.)]|[•\-*–])\s*/;
const URL_DOI_RE = /(https?:\/\/\S+|doi:\s*\S+|10\.\d{4,9}\/[-._;()/:A-Z0-9]+)/i;
const YEAR_RE = /\b(19\d{2}|20\d{2})\b/;

function extractFirstAuthorKeys(authors: string): { vn: string; intl: string } {
  const firstRaw = authors.split(/\s*(?:;|&|\bvà\b|\band\b)\s*/i)[0] ?? '';
  const hasComma = /,/.test(firstRaw);
  const first = firstRaw.split(',')[0]?.trim() || authors.trim();
  const tokens = first.replace(/[.,()]/g, ' ').trim().split(/\s+/).filter(Boolean);
  const lastWord = tokens[tokens.length - 1] ?? '';
  const firstWord = tokens[0] ?? '';
  return {
    vn: `${lastWord} ${authors}`.trim().toLowerCase(),
    intl: `${hasComma ? firstWord : lastWord} ${authors}`.trim().toLowerCase(),
  };
}

export function parseReferenceLines(lines: string[]): ParsedReference[] {
  const out: ParsedReference[] = [];
  for (const line of lines) {
    const raw = line.trim();
    if (!raw) continue;
    const cleaned = raw.replace(LEADING_PREFIX_RE, '').replace(/\s+/g, ' ').trim();
    const urlM = cleaned.match(URL_DOI_RE);
    const urlOrDoi = urlM ? urlM[1].replace(/[.,;)]$/, '') : '';
    const withoutUrl = urlOrDoi ? cleaned.replace(urlM![0], '').trim() : cleaned;
    const yearM = withoutUrl.match(/\(\s*(19\d{2}|20\d{2}|n\.d\.|k\.n\.)\s*\)/i) ?? withoutUrl.match(YEAR_RE);
    const year = yearM ? yearM[1] : '';

    let authors = '', rest = withoutUrl;
    if (yearM && yearM.index !== undefined && yearM.index > 2) {
      authors = withoutUrl.slice(0, yearM.index).replace(/[.,(\s]+$/, '').trim();
      rest = withoutUrl.slice(yearM.index + yearM[0].length).replace(/^[).,\s]+/, '').trim();
    } else {
      const dotIdx = withoutUrl.indexOf('.');
      authors = dotIdx > 0 ? withoutUrl.slice(0, dotIdx).trim() : withoutUrl;
      rest = dotIdx > 0 ? withoutUrl.slice(dotIdx + 1).trim() : '';
    }
    const segs = rest.split(/\.\s+/).map((s) => s.replace(/\.$/, '').trim()).filter(Boolean);
    const title = segs[0] ?? '', venue = segs.slice(1).join('. ');
    const isVietnamese = VN_DIACRITIC_RE.test(cleaned) || VN_KEYWORD_RE.test(cleaned);
    const keys = extractFirstAuthorKeys(authors);
    out.push({
      id: `ref_${out.length + 1}`, raw, cleaned, authors,
      sortKeyVn: keys.vn, sortKeyIntl: keys.intl, year, title, venue, urlOrDoi,
      isVietnamese, origIndex: out.length,
    });
  }
  return out;
}

function buildCitationText(r: ParsedReference, style: Exclude<ReferenceStandard, 'keep'>): string {
  const yr = r.year ? ` (${r.year})` : '';
  const ti = r.title ? `${r.title}.` : '';
  const vn = r.venue ? ` ${r.venue}.` : '';
  const ur = r.urlOrDoi ? ` ${r.urlOrDoi}` : '';
  if (style === 'ieee') {
    const t = r.title ? `"${r.title}," ` : '';
    const v = r.venue ? `${r.venue}, ` : '';
    const y = r.year ? `${r.year}.` : '';
    return `${r.authors}, ${t}${v}${y}${ur}`.replace(/\s+/g, ' ').trim();
  }
  return `${r.authors}${yr}. ${ti}${vn}${ur}`.replace(/\s+/g, ' ').trim();
}

export function formatAndSortReferences(
  refs: ParsedReference[],
  standard: ReferenceStandard,
): { formatted: Array<{ ref: ParsedReference; displayText: string; italicSegment?: string; hangingTwips: number }> } {
  if (standard === 'keep') {
    return {
      formatted: refs.map((ref) => ({ ref, displayText: ref.raw, italicSegment: ref.venue || undefined, hangingTwips: 540 })),
    };
  }
  const viCol = new Intl.Collator('vi', { sensitivity: 'base' });
  const enCol = new Intl.Collator('en', { sensitivity: 'base' });
  const ordered = [...refs];

  if (standard === 'moet_vn') {
    ordered.sort((a, b) => {
      if (a.isVietnamese !== b.isVietnamese) return a.isVietnamese ? -1 : 1;
      return a.isVietnamese ? viCol.compare(a.sortKeyVn, b.sortKeyVn) : enCol.compare(a.sortKeyIntl, b.sortKeyIntl);
    });
    return {
      formatted: ordered.map((ref, idx) => ({
        ref, displayText: `[${idx + 1}] ${buildCitationText(ref, 'moet_vn')}`,
        italicSegment: ref.venue || ref.title || undefined, hangingTwips: 540,
      })),
    };
  }
  if (standard === 'ieee') {
    ordered.sort((a, b) => a.origIndex - b.origIndex);
    return {
      formatted: ordered.map((ref, idx) => ({
        ref, displayText: `[${idx + 1}] ${buildCitationText(ref, 'ieee')}`,
        italicSegment: ref.venue || undefined, hangingTwips: 540,
      })),
    };
  }
  ordered.sort((a, b) => enCol.compare(a.sortKeyIntl, b.sortKeyIntl));
  return {
    formatted: ordered.map((ref) => ({
      ref, displayText: buildCitationText(ref, standard), italicSegment: ref.venue || undefined, hangingTwips: 720,
    })),
  };
}

export function exportReferencesToRis(refs: ParsedReference[]): string {
  return refs.map((r) => [
    `TY  - ${r.venue ? 'JOUR' : 'GEN'}`, `AU  - ${r.authors}`,
    r.year ? `PY  - ${r.year}` : '', r.title ? `TI  - ${r.title}` : '',
    r.venue ? `JO  - ${r.venue}` : '', r.urlOrDoi ? `UR  - ${r.urlOrDoi}` : '', 'ER  - ',
  ].filter(Boolean).join('\n')).join('\n\n');
}

export function exportReferencesToBibtex(refs: ParsedReference[]): string {
  return refs.map((r, i) => {
    const slug = (r.authors.split(/\W+/)[0] || 'ref').toLowerCase();
    const fields = [
      `  author = {${r.authors}}`, r.title ? `  title = {${r.title}}` : '',
      r.venue ? `  journal = {${r.venue}}` : '', r.year ? `  year = {${r.year}}` : '',
      r.urlOrDoi ? `  url = {${r.urlOrDoi}}` : '',
    ].filter(Boolean);
    return `@article{${slug}${r.year || i + 1}_${i + 1},\n${fields.join(',\n')}\n}`;
  }).join('\n\n');
}

export function buildWordSourcesCustomXml(refs: ParsedReference[]): string {
  const ns = 'http://schemas.openxmlformats.org/officeDocument/2006/bibliography';
  const items = refs.map((r, i) => {
    const tag = escXml(`Ref${i + 1}_${r.year || 'ND'}`);
    const firstAuthor = (r.authors.split(/;|(?:\s+and\s+)|(?:\s+&\s+)/i)[0] || r.authors).trim();
    const commaParts = firstAuthor.split(',').map((s) => s.trim()).filter(Boolean);
    const spaceParts = firstAuthor.split(/\s+/).filter(Boolean);
    const lastRaw = commaParts.length >= 2 ? commaParts[0] : (spaceParts[spaceParts.length - 1] || firstAuthor);
    const firstRaw = commaParts.length >= 2 ? commaParts.slice(1).join(' ') : spaceParts.slice(0, -1).join(' ');
    const last = escXml(lastRaw);
    const first = escXml(firstRaw);
    return `<b:Source><b:Tag>${tag}</b:Tag><b:SourceType>JournalArticle</b:SourceType>` +
      `<b:Guid>{00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}}</b:Guid>` +
      `<b:Title>${escXml(r.title || r.cleaned)}</b:Title>` +
      (r.year ? `<b:Year>${escXml(r.year)}</b:Year>` : '') +
      (r.venue ? `<b:JournalName>${escXml(r.venue)}</b:JournalName>` : '') +
      (r.urlOrDoi ? `<b:URL>${escXml(r.urlOrDoi)}</b:URL>` : '') +
      `<b:Author><b:Author><b:NameList><b:Person><b:Last>${last}</b:Last>` +
      (first ? `<b:First>${first}</b:First>` : '') +
      `</b:Person></b:NameList></b:Author></b:Author></b:Source>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<b:Sources SelectedStyle="\\APA.XSL" xmlns:b="${ns}" xmlns="${ns}">${items}</b:Sources>`;
}

export function buildZoteroBiblWrapperNodes(pNodes: XmlElement[]): XmlElement[] {
  const instr = ' ADDIN ZOTERO_BIBL {"uncited":[],"omitted":[],"custom":[]} CSL_BIBLIOGRAPHY ';
  const startP = el('w:p', {}, [
    el('w:r', {}, [el('w:fldChar', { 'w:fldCharType': 'begin' })]),
    el('w:r', {}, [el('w:instrText', { 'xml:space': 'preserve' }, [txt(instr)])]),
    el('w:r', {}, [el('w:fldChar', { 'w:fldCharType': 'separate' })]),
  ]);
  const endP = el('w:p', {}, [el('w:r', {}, [el('w:fldChar', { 'w:fldCharType': 'end' })])]);
  return [startP, ...pNodes, endP];
}
