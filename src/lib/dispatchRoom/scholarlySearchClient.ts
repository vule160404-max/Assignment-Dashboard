import type { CitationStyle } from '../../types/domain';

export interface VerifiedScholarlyPaper {
  id: string;
  authors: string[];
  year: number;
  title: string;
  journal: string;
  volume?: string;
  issue?: string;
  pages?: string;
  doi: string;
  abstractSnippet?: string;
  citedByCount?: number;
  sourceEngine: 'crossref' | 'openalex';
}

const SCHOLARLY_REQUEST_TIMEOUT_MS = 10_000;

async function withSearchTimeout<T>(
  parentSignal: AbortSignal | undefined,
  task: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const controller = new AbortController();
  const abortFromParent = () => controller.abort(parentSignal?.reason);
  if (parentSignal?.aborted) abortFromParent();
  else parentSignal?.addEventListener('abort', abortFromParent, { once: true });
  const timer = setTimeout(() => controller.abort(new Error('Scholarly request timed out.')), SCHOLARLY_REQUEST_TIMEOUT_MS);
  try {
    return await task(controller.signal);
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', abortFromParent);
  }
}

function reconstructOpenAlexAbstract(
  invertedIndex?: Record<string, number[]> | null
): string {
  if (!invertedIndex || typeof invertedIndex !== 'object') return '';
  const words: Array<[number, string]> = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      words.push([pos, word]);
    }
  }
  words.sort((a, b) => a[0] - b[0]);
  return words
    .map(([, w]) => w)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 360);
}

function formatAuthorApa(rawName: string): string {
  const clean = rawName.trim().replace(/\s+/g, ' ');
  if (!clean) return '';
  if (clean.includes(',')) return clean;
  const parts = clean.split(' ');
  if (parts.length === 1) return parts[0];
  const last = parts[parts.length - 1];
  const initials = parts
    .slice(0, -1)
    .map((p) => (p[0] ? `${p[0].toUpperCase()}.` : ''))
    .filter(Boolean)
    .join(' ');
  return `${last}, ${initials}`;
}

export function formatVerifiedPaperReference(
  paper: VerifiedScholarlyPaper,
  style: CitationStyle = 'APA'
): string {
  const formattedAuthors = paper.authors
    .slice(0, 6)
    .map(formatAuthorApa)
    .filter(Boolean);
  let authorStr = 'Unknown Author';
  if (formattedAuthors.length === 1) {
    authorStr = formattedAuthors[0];
  } else if (formattedAuthors.length === 2) {
    authorStr = `${formattedAuthors[0]}, & ${formattedAuthors[1]}`;
  } else if (formattedAuthors.length > 2) {
    authorStr = `${formattedAuthors.slice(0, -1).join(', ')}, & ${
      formattedAuthors[formattedAuthors.length - 1]
    }`;
  }

  const volIssue = paper.volume
    ? paper.issue
      ? `${paper.volume}(${paper.issue})`
      : paper.volume
    : '';
  const pagePart = paper.pages ? `, ${paper.pages}` : '';
  const doiUrl = paper.doi.startsWith('http')
    ? paper.doi
    : `https://doi.org/${paper.doi}`;

  if (style === 'Harvard') {
    return `${authorStr} (${paper.year}) '${paper.title}', ${paper.journal}${volIssue ? `, ${volIssue}` : ''}${pagePart}. Available at: ${doiUrl}`;
  }
  if (style === 'IEEE') {
    return `${authorStr}, "${paper.title}," ${paper.journal}${volIssue ? `, vol. ${volIssue}` : ''}${pagePart}, ${paper.year}. doi: ${paper.doi}`;
  }
  return `${authorStr} (${paper.year}). ${paper.title}. ${paper.journal}${volIssue ? `, ${volIssue}` : ''}${pagePart}. ${doiUrl}`;
}

function buildInTextCiteHint(paper: VerifiedScholarlyPaper): string {
  const firstRaw = (paper.authors[0] || '').trim();
  const surname = firstRaw.includes(',')
    ? firstRaw.split(',')[0].trim()
    : firstRaw.split(/\s+/).pop() || firstRaw;
  if (paper.authors.length === 1) return `(${surname}, ${paper.year})`;
  if (paper.authors.length === 2) {
    const secondRaw = (paper.authors[1] || '').trim();
    const s2 = secondRaw.includes(',')
      ? secondRaw.split(',')[0].trim()
      : secondRaw.split(/\s+/).pop() || secondRaw;
    return `(${surname} & ${s2}, ${paper.year})`;
  }
  return `(${surname} et al., ${paper.year})`;
}

async function queryOpenAlex(
  query: string,
  perPage = 8,
  signal?: AbortSignal
): Promise<VerifiedScholarlyPaper[]> {
  const params = new URLSearchParams({
    search: query,
    filter: 'type:article,from_publication_date:2016-01-01,has_doi:true',
    'per-page': String(perPage),
    sort: 'cited_by_count:desc',
  });
  const resp = await fetch(`https://api.openalex.org/works?${params.toString()}`, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'AssignMartAcademicOffice/1.0 (mailto:support@assignmart.forum)',
    },
    signal,
  });
  if (!resp.ok) return [];
  const data = (await resp.json()) as {
    results?: Array<{
      id?: string;
      doi?: string;
      title?: string;
      publication_year?: number;
      cited_by_count?: number;
      authorships?: Array<{ author?: { display_name?: string } }>;
      primary_location?: {
        source?: { display_name?: string };
      };
      biblio?: {
        volume?: string;
        issue?: string;
        first_page?: string;
        last_page?: string;
      };
      abstract_inverted_index?: Record<string, number[]> | null;
    }>;
  };

  const out: VerifiedScholarlyPaper[] = [];
  for (const item of data.results || []) {
    const title = (item.title || '').replace(/\s+/g, ' ').trim();
    const rawDoi = (item.doi || '').replace(/^https?:\/\/doi\.org\//i, '').trim();
    const journal = (item.primary_location?.source?.display_name || '').trim();
    const year = Number(item.publication_year) || 0;
    const authors = (item.authorships || [])
      .map((a) => (a.author?.display_name || '').trim())
      .filter(Boolean);

    if (!title || title.length < 15 || !rawDoi || !journal || year < 2000 || authors.length === 0) {
      continue;
    }
    const pages =
      item.biblio?.first_page && item.biblio?.last_page
        ? `${item.biblio.first_page}-${item.biblio.last_page}`
        : item.biblio?.first_page || undefined;

    out.push({
      id: `oa_${rawDoi.toLowerCase()}`,
      authors,
      year,
      title,
      journal,
      volume: item.biblio?.volume || undefined,
      issue: item.biblio?.issue || undefined,
      pages,
      doi: rawDoi,
      abstractSnippet: reconstructOpenAlexAbstract(item.abstract_inverted_index),
      citedByCount: item.cited_by_count || 0,
      sourceEngine: 'openalex',
    });
  }
  return out;
}

async function queryCrossref(
  query: string,
  rows = 8,
  signal?: AbortSignal
): Promise<VerifiedScholarlyPaper[]> {
  const params = new URLSearchParams({
    'query.bibliographic': query,
    filter: 'type:journal-article,from-pub-date:2016',
    rows: String(rows),
    sort: 'relevance',
    select: 'DOI,title,author,issued,published,container-title,volume,issue,page,is-referenced-by-count',
  });
  const resp = await fetch(`https://api.crossref.org/works?${params.toString()}`, {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!resp.ok) return [];
  const data = (await resp.json()) as {
    message?: {
      items?: Array<{
        DOI?: string;
        title?: string[];
        author?: Array<{ family?: string; given?: string; name?: string }>;
        issued?: { 'date-parts'?: number[][] };
        published?: { 'date-parts'?: number[][] };
        'container-title'?: string[];
        volume?: string;
        issue?: string;
        page?: string;
        'is-referenced-by-count'?: number;
      }>;
    };
  };

  const out: VerifiedScholarlyPaper[] = [];
  for (const it of data.message?.items || []) {
    const title = (it.title?.[0] || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const doi = (it.DOI || '').trim();
    const journal = (it['container-title']?.[0] || '').trim();
    const year =
      it.issued?.['date-parts']?.[0]?.[0] ||
      it.published?.['date-parts']?.[0]?.[0] ||
      0;
    const authors = (it.author || [])
      .map((a) => {
        if (a.family && a.given) return `${a.given} ${a.family}`;
        return (a.family || a.name || '').trim();
      })
      .filter(Boolean);

    if (!title || title.length < 15 || !doi || !journal || year < 2000 || authors.length === 0) {
      continue;
    }

    out.push({
      id: `cr_${doi.toLowerCase()}`,
      authors,
      year,
      title,
      journal,
      volume: it.volume || undefined,
      issue: it.issue || undefined,
      pages: it.page || undefined,
      doi,
      citedByCount: it['is-referenced-by-count'] || 0,
      sourceEngine: 'crossref',
    });
  }
  return out;
}

/**
 * Queries FREE OpenAlex + Crossref scholarly APIs in parallel across multiple search
 * queries, deduplicates by DOI, ranks by citations & abstract richness, and formats
 * a clean verified dossier ready for Academic Writer & References.
 */
export async function searchFreeScholarlySources(params: {
  queries: string[];
  citationStyle?: CitationStyle;
  maxResults?: number;
  signal?: AbortSignal;
}): Promise<{ papers: VerifiedScholarlyPaper[]; formattedDossier: string }> {
  const cleanQueries = params.queries
    .map((q) => q.trim())
    .filter((q) => q.length >= 6)
    .slice(0, 3);
  if (cleanQueries.length === 0) {
    return { papers: [], formattedDossier: '' };
  }

  const tasks: Array<Promise<VerifiedScholarlyPaper[]>> = [];
  for (const q of cleanQueries) {
    tasks.push(withSearchTimeout(params.signal, (signal) => queryOpenAlex(q, 8, signal)).catch(() => []));
    tasks.push(withSearchTimeout(params.signal, (signal) => queryCrossref(q, 8, signal)).catch(() => []));
  }

  const batches = await Promise.all(tasks);
  const byDoi = new Map<string, VerifiedScholarlyPaper>();

  for (const batch of batches) {
    for (const p of batch) {
      const key = p.doi.toLowerCase();
      const existing = byDoi.get(key);
      if (!existing) {
        byDoi.set(key, p);
      } else if (!existing.abstractSnippet && p.abstractSnippet) {
        byDoi.set(key, { ...existing, abstractSnippet: p.abstractSnippet });
      }
    }
  }

  const ranked = Array.from(byDoi.values())
    .sort((a, b) => {
      const scoreA = (a.abstractSnippet ? 20 : 0) + Math.min(80, Math.log10((a.citedByCount || 1) + 1) * 25);
      const scoreB = (b.abstractSnippet ? 20 : 0) + Math.min(80, Math.log10((b.citedByCount || 1) + 1) * 25);
      return scoreB - scoreA;
    })
    .slice(0, params.maxResults ?? 14);

  const style = params.citationStyle || 'APA';
  const lines = ranked.map((paper, idx) => {
    const ref = formatVerifiedPaperReference(paper, style);
    const inText = buildInTextCiteHint(paper);
    const abs = paper.abstractSnippet
      ? `\n   Key Abstract Context: ${paper.abstractSnippet}`
      : '';
    return `[S${idx + 1}] In-text: ${inText}\n   Reference: ${ref}${abs}`;
  });

  return {
    papers: ranked,
    formattedDossier: lines.join('\n\n'),
  };
}
