import { verifyDoiWithCrossref, analyzeInTextCitations, isReferencesSectionTitle } from '../aiWriterClient';
import type { DataAudit } from './dataAudit';
import type { EvidenceRecord, FactCitationAuditSummary } from './types';

export type { EvidenceRecord };

interface CitationMatch {
  sectionId: string;
  citation: string;
  recordId?: string;
}

interface NumericClaim {
  sectionId: string;
  sentence: string;
  values: string[];
}

export interface EvidenceAudit extends FactCitationAuditSummary {
  /** Verified here means bibliography alignment, not truth or peer review. */
  status: 'unknown' | 'verified' | 'unresolved';
  claimStatus: 'not_assessed' | 'excerpt_match' | 'unresolved';
  citations: CitationMatch[];
  supportedClaims: (NumericClaim & { recordId: string; excerpt: string })[];
  unresolvedClaims: NumericClaim[];
}

const canonical = (value: string) => value.normalize('NFC').toLowerCase()
  .replace(/[‐‑]/g, '-').replace(/’/g, "'").replace(/\s+/g, ' ').trim();

function matchesAuthor(raw: string, author: string): boolean {
  const name = canonical(author);
  const family = name.includes(',') ? name.split(',')[0].trim() : name.split(' ').at(-1);
  return raw === name || raw === family;
}

function matchRecord(citation: string, records: readonly EvidenceRecord[]) {
  const year = citation.match(/\b(?:19|20)\d{2}[a-z]?\b/i);
  if (!year) return;
  const raw = canonical(citation.slice(0, year.index).replace(/[()]/g, ' '))
    .replace(/[,\s]+$/, '');
  const abbreviated = /\set al\.?$/.test(raw);
  const names = raw.replace(/\set al\.?$/, '').split(/,?\s+(?:&|and|và)\s+|,\s*/);
  const matches = records.filter(record => {
    if (String(record.year).toLowerCase() !== year[0].toLowerCase()) return false;
    if (abbreviated ? record.authors.length <= names.length : record.authors.length !== names.length) return false;
    return names.every((name, i) => matchesAuthor(name, record.authors[i]));
  });
  // Multiple works with the same author and year require disambiguation.
  return matches.length === 1 ? matches[0] : undefined;
}

export function numericValues(sentence: string): string[] {
  const text = sentence
    .replace(/https?:\/\/\S+|\b10\.\d{4,9}\/\S+/gi, '')
    .replace(/\b(?:tables?|figures?|sections?|chapters?|appendix|bảng|hình|mục|chương|phần|pp?\.|tr\.)\s*\d+(?:[.–-]\d+)*(?:(?:,\s*|\s+(?:and|và)\s+)\d+(?:[.–-]\d+)*(?![\d%]))*/giu, '')
    .replace(/(?<![=<>$€£]\s*)\b(?:19|20)\d{2}[a-z]?\b(?!\s*(?:%|percent|participants|respondents|people|units|người|mẫu))/gi, '');
  return text.match(/(?<![\p{L}\d_])[+−-]?(?:\d+(?:[.,]\d+)*|\.\d+)(?:\s*(?:%|per\s*cent(?:age)?\b|phần trăm))?/giu) ?? [];
}

export function claimSentences(content: string) {
  return content
    .replace(/^[ \t]*(?:#{1,6}[ \t]+)?(?:\d+(?:\.\d+)*[.)]|\d+(?:\.\d+)+)[ \t]+(?=\p{Lu})/gmu, '')
    .replace(/^[ \t]*#{1,6}[ \t]+\d+[ \t]+(?=\p{Lu})/gmu, '')
    .split(/\r?\n|(?<!\b(?:al|pp?|tr|adj)\.)(?<=[.!?])\s+(?=[\p{Lu}\d])/iu)
    .map(line => line.trim()).filter(Boolean);
}

function statement(value: string) {
  return canonical(value).replace(/[.!?]+$/, '').trim();
}

/** Recompute from the supplied version, including after any rewrite. No state is
 * carried forward. The automated claim check is deliberately narrow: it can
 * trace a numeric sentence to a literal excerpt, not judge a paraphrase. */
export function auditEvidence(
  sections: readonly { id: string; title: string; content: string }[],
  records: readonly EvidenceRecord[] = [],
  dataAudit?: DataAudit,
): EvidenceAudit {
  const usable = records.filter(r => r.id?.trim() && r.title?.trim() && r.authors?.length &&
    r.authors.every(a => a.trim()) && /^(?:19|20)\d{2}[a-z]?$/i.test(String(r.year)));
  const citations: CitationMatch[] = [];
  const unresolvedClaims: NumericClaim[] = [];
  const supportedClaims: EvidenceAudit['supportedClaims'] = [];
  for (const section of sections) {
    if (isReferencesSectionTitle(section.title)) continue;
    for (const sentence of claimSentences(section.content)) {
      if (!/\d/.test(sentence)) continue;
      const local: EvidenceRecord[] = [];
      const { primaryCitations } = analyzeInTextCitations(sentence);
      for (const citation of primaryCitations) {
        const record = matchRecord(citation, usable);
        citations.push({ sectionId: section.id, citation, ...(record && { recordId: record.id }) });
        if (record) local.push(record);
      }
      const values = numericValues(sentence);
      if (!values.length) continue;
      const claim = { sectionId: section.id, sentence, values };
      if (dataAudit?.supportedClaims.some(c => c.sectionId === section.id && c.sentence === sentence)) continue;
      const assertion = statement(primaryCitations.reduce((text, cite) => text.replace(cite, ''), sentence));
      let matched = false;
      for (const record of local) {
        const excerpts = [...(record.evidenceExcerpts ?? []), record.abstractSnippet ?? ''];
        const excerpt = excerpts.find(part => /\p{L}/u.test(assertion) && statement(part) === assertion);
        if (!excerpt) continue;
        supportedClaims.push({ ...claim, recordId: record.id, excerpt });
        matched = true;
        break;
      }
      if (!matched) unresolvedClaims.push(claim);
    }
  }
  const missing = citations.filter(c => !c.recordId);
  const status = !citations.length || !usable.length ? 'unknown'
    : missing.length ? 'unresolved' : 'verified';
  return {
    status, citations, unresolvedClaims, supportedClaims,
    claimStatus: unresolvedClaims.length ? 'unresolved' : supportedClaims.length ? 'excerpt_match' : 'not_assessed',
    totalInTextCitations: citations.length,
    verifiedCitations: citations.length - missing.length,
    unverifiedCitations: [...new Set(missing.map(c => c.citation))],
    rewrittenSections: [],
    passed: status === 'verified' && !unresolvedClaims.length && (dataAudit?.passed ?? true),
  };
}

// Only DOI identifiers leave the browser. Never turn a model-written reference
// into evidence merely because its URL looks plausible.
export async function supplementReferenceRecords(
  sections: readonly { title: string; content: string }[],
  records: readonly EvidenceRecord[],
  lookup = verifyDoiWithCrossref,
): Promise<EvidenceRecord[]> {
  const normalized = (s: string) => canonical(s).replace(/<[^>]+>/g, '').replace(/[^\p{L}\d]+/gu, ' ').trim();
  const candidates = new Map<string, string>();
  for (const section of sections.filter(s => isReferencesSectionTitle(s.title))) {
    for (const line of section.content.split(/\r?\n/)) {
      const doi = line.match(/\b10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i)?.[0].replace(/[.,;]+$/, '').toLowerCase();
      if (doi && doi.length <= 200 && candidates.size < 12) candidates.set(doi, normalized(line));
    }
  }
  const out = [...records];
  const entries = [...candidates];
  for (let i = 0; i < entries.length; i += 3) {
    const batch = await Promise.allSettled(entries.slice(i, i + 3).map(async ([doi, line]) => {
      const meta = await lookup(doi);
      if (!meta.exists || meta.networkError || meta.doi?.toLowerCase() !== doi || !meta.title ||
          !meta.year || !meta.authors?.length || !normalized(meta.title) || !line.includes(normalized(meta.title)) ||
          !line.split(' ').includes(String(meta.year)) ||
          !meta.authors.every(a => normalized(a) && ` ${line} `.includes(` ${normalized(a)} `))) return;
      return { id: doi, authors: meta.authors, year: meta.year, title: meta.title };
    }));
    for (const result of batch) {
      if (result.status !== 'fulfilled' || !result.value) continue;
      const record = result.value;
      const index = out.findIndex(r => r.id.toLowerCase().replace(/^https?:\/\/doi.org\//, '') === record.id);
      if (index < 0) out.push(record);
      else out[index] = { ...out[index], ...record };
    }
  }
  return out;
}
