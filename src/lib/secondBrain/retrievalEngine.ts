import type {
  MatchedSecondBrainChunk,
  SecondBrainCategory,
  SecondBrainChunk,
  SecondBrainIndexSnapshot,
  SecondBrainNote,
  SecondBrainQuery,
  SecondBrainRetrievalResult,
  SecondBrainSectionRole,
} from './types';

export const MIN_RELEVANCE_SCORE = 1.8;
const BM25_K1 = 1.2;
const BM25_B = 0.75;

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'about', 'using',
  'are', 'was', 'were', 'has', 'have', 'had', 'not', 'but', 'can', 'will',
  'cua', 'va', 'trong', 'cac', 'cho', 'voi', 'mot', 'nhung', 'tai', 'khi',
  'theo', 'nay', 'duoc', 'den', 'nhu', 'tren', 'duoi', 'qua', 'hon', 'nhat',
  've', 'la', 'tu', 'de', 'co', 'khong', 'bai', 'viet',
]);

/**
 * Curated bilingual VN <-> EN academic synonym & acronym expansion map.
 * All keys and values are pre-normalized (lowercase, diacritic-stripped).
 */
const BILINGUAL_ACADEMIC_SYNONYMS: ReadonlyArray<[string, string[]]> = [
  ['chat luong dich vu', ['service quality', 'servqual', 'rater', 'parasuraman']],
  ['service quality', ['chat luong dich vu', 'servqual', 'rater']],
  ['servqual', ['chat luong dich vu', 'service quality', 'rater', 'su hai long']],
  ['su hai long', ['customer satisfaction', 'satisfaction', 'trung thanh']],
  ['customer satisfaction', ['su hai long', 'hai long khach hang', 'servqual']],
  ['long trung thanh', ['customer loyalty', 'loyalty', 'retention']],
  ['customer loyalty', ['long trung thanh', 'trung thanh khach hang']],
  ['chuoi cung ung', ['supply chain', 'scm', 'logistics', 'hau can']],
  ['supply chain', ['chuoi cung ung', 'scm', 'logistics', 'quan tri chuoi']],
  ['logistics', ['hau can', 'chuoi cung ung', 'supply chain', 'van tai']],
  ['y dinh mua', ['purchase intention', 'buying intention', 'tpb', 'hanh vi mua']],
  ['purchase intention', ['y dinh mua', 'hanh vi mua', 'tpb']],
  ['hanh vi nguoi tieu dung', ['consumer behavior', 'buying behavior', 'tpb']],
  ['consumer behavior', ['hanh vi nguoi tieu dung', 'tpb', 'y dinh mua']],
  ['chap nhan cong nghe', ['technology acceptance', 'tam', 'utaut', 'utaut2']],
  ['technology acceptance', ['chap nhan cong nghe', 'tam', 'utaut', 'utaut2']],
  ['tam', ['technology acceptance', 'chap nhan cong nghe', 'davis', 'utaut']],
  ['utaut', ['utaut2', 'chap nhan cong nghe', 'technology acceptance', 'venkatesh']],
  ['utaut2', ['utaut', 'chap nhan cong nghe', 'technology acceptance', 'venkatesh']],
  ['vi dien tu', ['e-wallet', 'fintech', 'mobile payment', 'utaut2', 'tam']],
  ['thuong mai dien tu', ['e-commerce', 'ecommerce', 'online shopping', 'mua sam truc tuyen']],
  ['e-commerce', ['thuong mai dien tu', 'online shopping', 'mua sam truc tuyen']],
  ['nguon nhan luc', ['human resource', 'hrm', 'nhan su', 'tao dong luc']],
  ['human resource', ['nguon nhan luc', 'hrm', 'quan tri nhan luc']],
  ['loi the canh tranh', ['competitive advantage', 'rbv', 'vrio', 'porter']],
  ['competitive advantage', ['loi the canh tranh', 'rbv', 'vrio', 'porter']],
  ['chien luoc', ['strategy', 'strategic management', 'pestel', 'swot', 'porter']],
  ['strategy', ['chien luoc', 'quan tri chien luoc', 'pestel', 'swot', 'porter']],
  ['marketing', ['tiep thi', 'stp', '4ps', '7ps', 'thuong hieu']],
  ['thuong hieu', ['brand', 'brand equity', 'brand loyalty', 'marketing']],
  ['tai chinh', ['finance', 'financial', 'roa', 'roe', 'von']],
  ['ngan hang', ['banking', 'bank', 'fintech', 'tin dung']],
  ['dinh luong', ['quantitative', 'spss', 'efa', 'cronbach', 'regression', 'pls-sem']],
  ['quantitative', ['dinh luong', 'spss', 'efa', 'cronbach', 'hoi quy']],
  ['dinh tinh', ['qualitative', 'case study', 'phong van', 'thematic']],
  ['qualitative', ['dinh tinh', 'case study', 'phong van', 'thematic']],
  ['hoi quy', ['regression', 'multiple regression', 'vif', 'spss']],
  ['regression', ['hoi quy', 'hoi quy boi', 'vif', 'spss']],
  ['nhan to kham pha', ['exploratory factor analysis', 'efa', 'kmo', 'bartlett']],
  ['efa', ['nhan to kham pha', 'exploratory factor analysis', 'kmo', 'cronbach']],
  ['do tin cay', ['reliability', 'cronbach', 'cronbachs alpha', 'thang do']],
  ['cronbach', ['do tin cay', 'reliability', 'thang do', 'efa', 'spss']],
  ['co so ly thuyet', ['literature review', 'theoretical framework', 'mo hinh nghien cuu']],
  ['phuong phap nghien cuu', ['methodology', 'research design', 'sampling', 'co mau']],
  ['thuc trang', ['current situation', 'findings', 'analysis', 'phan tich']],
  ['giai phap', ['recommendations', 'action plan', 'smart', 'kpi', 'de xuat']],
  ['ke hoach hanh dong', ['action plan', 'smart', 'kpi', 'implementation']],
  ['luan van', ['thesis', 'dissertation', 'khoa luan', 'vn_thesis']],
  ['tieu luan', ['essay', 'assignment', 'case study']],
  ['nghien cuu khoa hoc', ['nckh', 'research paper', 'imrad', 'vn_research']],
];

const SECTION_ROLE_MULTIPLIERS: Record<
  SecondBrainSectionRole,
  Partial<Record<SecondBrainCategory, number>>
> = {
  general: {},
  introduction: { playbook: 1.35, university: 1.25 },
  literature_review: { framework: 1.45, source_pack: 1.4 },
  methodology: { method: 1.55, framework: 1.15 },
  findings_analysis: { method: 1.35, exemplar: 1.35 },
  recommendations: { exemplar: 1.45, playbook: 1.3 },
  conclusion: { playbook: 1.35, university: 1.25 },
};

export function normalizeAcademicText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeAcademicText(text: string): string[] {
  const norm = normalizeAcademicText(text);
  if (!norm) return [];
  const rawTokens = norm.split(/[\s-]+/).filter(Boolean);
  const tokens: string[] = [];
  for (const tok of rawTokens) {
    if (tok.length < 2) continue;
    if (STOPWORDS.has(tok)) continue;
    tokens.push(tok);
  }
  return tokens;
}

function expandQueryTokens(rawQueryText: string): string[] {
  const normQuery = normalizeAcademicText(rawQueryText);
  const baseTokens = tokenizeAcademicText(rawQueryText);
  const expanded = new Set<string>(baseTokens);

  for (const [phrase, synonyms] of BILINGUAL_ACADEMIC_SYNONYMS) {
    if (normQuery.includes(phrase)) {
      for (const syn of synonyms) {
        for (const tok of tokenizeAcademicText(syn)) {
          expanded.add(tok);
        }
      }
    }
  }

  return Array.from(expanded);
}

export function detectSectionRole(
  sectionTitle?: string,
  sectionGuidance?: string
): SecondBrainSectionRole {
  const combined = normalizeAcademicText(
    `${sectionTitle || ''} ${sectionGuidance || ''}`
  );
  if (!combined) return 'general';

  if (
    /(co so ly thuyet|tong quan nghien cuu|tong quan tai lieu|mo hinh nghien cuu|khung ly thuyet|gia thuyet|literature review|theoretical framework|conceptual framework|hypothes)/.test(
      combined
    )
  ) {
    return 'literature_review';
  }
  if (
    /(phuong phap nghien cuu|thiet ke nghien cuu|thu thap du lieu|thang do|co mau|spss|pls sem|methodology|research design|research method|data collection|sampling|measurement)/.test(
      combined
    )
  ) {
    return 'methodology';
  }
  if (
    /(giai phap|kien nghi|de xuat|ham y quan tri|ke hoach hanh dong|recommendation|action plan|managerial implication|implementation|strategic proposal)/.test(
      combined
    )
  ) {
    return 'recommendations';
  }
  if (
    /(thuc trang|ket qua nghien cuu|phan tich du lieu|kiem dinh|thao luan|findings|results|data analysis|discussion|empirical|evaluation)/.test(
      combined
    )
  ) {
    return 'findings_analysis';
  }
  if (
    /(ket luan|tong ket|han che|conclusion|limitations|future research)/.test(
      combined
    )
  ) {
    return 'conclusion';
  }
  if (
    /(mo dau|gioi thieu|dat van de|ly do chon de tai|introduction|background|executive summary|abstract)/.test(
      combined
    )
  ) {
    return 'introduction';
  }
  return 'general';
}

export function isVerifiedBibliographicCitation(entry: string): boolean {
  const trimmed = entry.trim();
  if (trimmed.length < 25) return false;
  if (!/(19|20)\d{2}/.test(trimmed)) return false;
  // Must have at least 4 space-separated words (reject slugs / note IDs)
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length < 4) return false;
  // Must start with an uppercase/letter author or organization name (not a path or slug)
  if (!/^[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]/.test(trimmed)) return false;
  if (/^[a-z0-9_-]+$/i.test(trimmed)) return false;
  return true;
}

interface IndexedChunkDoc {
  note: SecondBrainNote;
  chunk: SecondBrainChunk;
  titleTokens: string[];
  keywordTokens: string[];
  subjectTokens: string[];
  headingTokens: string[];
  bodyTokens: string[];
  uniqueTerms: Set<string>;
}

function countTermFreq(tokens: string[], term: string): number {
  let c = 0;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] === term) c++;
  }
  return c;
}

function matchesUniversity(note: SecondBrainNote, haystackNorm: string): boolean {
  if (note.category !== 'university' || !haystackNorm) return false;
  for (const uni of note.universities) {
    const uNorm = normalizeAcademicText(uni);
    if (!uNorm || uNorm === 'all' || uNorm.length < 3) continue;
    if (haystackNorm.includes(uNorm)) return true;
  }
  return false;
}

function matchesNoteConstraints(
  note: SecondBrainNote,
  query: SecondBrainQuery
): boolean {
  if (
    query.documentType &&
    note.docTypes.length > 0 &&
    !note.docTypes.includes(query.documentType)
  ) {
    return false;
  }
  if (
    query.writingLanguage &&
    note.languages.length > 0 &&
    !note.languages.includes(query.writingLanguage) &&
    !note.languages.includes('Bilingual')
  ) {
    return false;
  }
  return true;
}

function truncateAtSentenceBoundary(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 24) return text.slice(0, Math.max(0, maxChars)).trim();

  const slice = text.slice(0, maxChars);
  const lastPeriod = Math.max(
    slice.lastIndexOf('. '),
    slice.lastIndexOf('.\n'),
    slice.lastIndexOf('! '),
    slice.lastIndexOf('? '),
    slice.lastIndexOf('\n')
  );
  if (lastPeriod >= Math.floor(maxChars * 0.45)) {
    return slice.slice(0, lastPeriod + 1).trim();
  }
  const lastSpace = slice.lastIndexOf(' ');
  if (lastSpace >= Math.floor(maxChars * 0.6)) {
    return slice.slice(0, lastSpace).trim();
  }
  return slice.trim();
}

export function formatSecondBrainPromptBlock(
  chunks: MatchedSecondBrainChunk[],
  verifiedCitations: string[],
  maxCharsBudget: number
): { promptBlock: string; usedChars: number } {
  if (chunks.length === 0 && verifiedCitations.length === 0) {
    return { promptBlock: '', usedChars: 0 };
  }

  const header = [
    '=== SECOND BRAIN KNOWLEDGE (OBSIDIAN VAULT — INTERNAL GUIDANCE ONLY) ===',
    'CRITICAL CITATION RULE: NEVER cite Obsidian note titles, internal note IDs, vault file paths, or playbook names as academic references or in-text citations. Apply the guidance chunks below strictly as structural, theoretical, or methodological instructions. Only entries explicitly listed under VERIFIED SCHOLARLY CITATIONS ([OB1]..[OBN]) below may be cited as scholarly sources.',
    '',
  ].join('\n');

  const citationsSection =
    verifiedCitations.length > 0
      ? [
          '',
          'VERIFIED SCHOLARLY CITATIONS (citable as [OB*] sources):',
          ...verifiedCitations.map((c, idx) => `[OB${idx + 1}] ${c}`),
        ].join('\n')
      : '';

  const footer = '\n=== END SECOND BRAIN KNOWLEDGE ===';
  const reservedChars = header.length + citationsSection.length + footer.length;
  let remaining = Math.max(0, maxCharsBudget - reservedChars);

  const renderedChunks: string[] = [];
  for (const chunk of chunks) {
    if (remaining < 120) break;
    const prefix = `[${chunk.category.toUpperCase()}] ${chunk.heading}\n`;
    const availableForBody = remaining - prefix.length - 2;
    if (availableForBody < 60) break;

    const bodyText = truncateAtSentenceBoundary(chunk.content, availableForBody);
    if (!bodyText) continue;

    const entry = `${prefix}${bodyText}`;
    renderedChunks.push(entry);
    remaining -= entry.length + 2;
  }

  if (renderedChunks.length === 0 && verifiedCitations.length === 0) {
    return { promptBlock: '', usedChars: 0 };
  }

  const promptBlock = `${header}${renderedChunks.join('\n\n')}${citationsSection}${footer}`;
  return { promptBlock, usedChars: promptBlock.length };
}

export function retrieveSecondBrainContext(
  index: SecondBrainIndexSnapshot | null | undefined,
  query: SecondBrainQuery
): SecondBrainRetrievalResult {
  const detectedSectionRole =
    query.mode === 'section'
      ? detectSectionRole(query.sectionTitle, query.sectionGuidance)
      : 'general';

  if (!index || !Array.isArray(index.notes) || index.notes.length === 0) {
    return {
      matchedChunks: [],
      matchedNoteIds: [],
      verifiedCitations: [],
      detectedSectionRole,
      usedChars: 0,
      promptBlock: '',
    };
  }

  const mutedSet = new Set(query.mutedNoteIds || []);
  const pinnedSet = new Set(query.pinnedNoteIds || []);
  const activeNotes = index.notes.filter(
    (n) => !n.vaultPath.startsWith('07_AssignMart_Office/') && n.status === 'active' && !mutedSet.has(n.id) && n.chunks.length > 0
  );

  if (activeNotes.length === 0) {
    return {
      matchedChunks: [],
      matchedNoteIds: [],
      verifiedCitations: [],
      detectedSectionRole,
      usedChars: 0,
      promptBlock: '',
    };
  }

  // Build tokenized corpus
  const docs: IndexedChunkDoc[] = [];
  for (const note of activeNotes) {
    const titleTokens = tokenizeAcademicText(
      `${note.title} ${note.aliases.join(' ')}`
    );
    const keywordTokens = tokenizeAcademicText(
      `${note.keywords.join(' ')} ${note.tags.join(' ')}`
    );
    const subjectTokens = tokenizeAcademicText(
      `${note.subjects.join(' ')} ${note.universities.join(' ')}`
    );

    for (const chunk of note.chunks) {
      const headingTokens = tokenizeAcademicText(chunk.heading);
      const bodyTokens = tokenizeAcademicText(chunk.content);
      const uniqueTerms = new Set<string>([
        ...titleTokens,
        ...keywordTokens,
        ...subjectTokens,
        ...headingTokens,
        ...bodyTokens,
      ]);
      docs.push({
        note,
        chunk,
        titleTokens,
        keywordTokens,
        subjectTokens,
        headingTokens,
        bodyTokens,
        uniqueTerms,
      });
    }
  }

  const N = docs.length;
  const avgLen = (getter: (d: IndexedChunkDoc) => number) => {
    const total = docs.reduce((s, d) => s + getter(d), 0);
    return Math.max(1, total / Math.max(1, N));
  };
  const avgTitleLen = avgLen((d) => d.titleTokens.length);
  const avgKeywordLen = avgLen((d) => d.keywordTokens.length);
  const avgSubjectLen = avgLen((d) => d.subjectTokens.length);
  const avgHeadingLen = avgLen((d) => d.headingTokens.length);
  const avgBodyLen = avgLen((d) => d.bodyTokens.length);

  const rawQueryParts = [
    query.subject,
    query.topic,
    query.instructions || '',
    query.rubricNotes || '',
    query.universityName || '',
    query.mode === 'section' ? query.sectionTitle || '' : '',
    query.mode === 'section' ? query.sectionGuidance || '' : '',
  ].filter(Boolean);
  const queryTerms = expandQueryTokens(rawQueryParts.join(' '));

  // Document frequency map for query terms
  const dfMap = new Map<string, number>();
  for (const term of queryTerms) {
    let df = 0;
    for (const doc of docs) {
      if (doc.uniqueTerms.has(term)) df++;
    }
    dfMap.set(term, df);
  }

  const universityHaystackNorm = normalizeAcademicText(
    [query.universityName, query.instructions, query.rubricNotes, query.topic]
      .filter(Boolean)
      .join(' ')
  );

  // Score each chunk
  const scoredByChunkId = new Map<string, MatchedSecondBrainChunk>();
  const bestScoreByNoteId = new Map<string, number>();

  for (const doc of docs) {
    let bm25Score = 0;
    const matchedTerms: string[] = [];

    for (const term of queryTerms) {
      const df = dfMap.get(term) || 0;
      if (df === 0) continue;

      const tfTitle = countTermFreq(doc.titleTokens, term);
      const tfKeyword = countTermFreq(doc.keywordTokens, term);
      const tfSubject = countTermFreq(doc.subjectTokens, term);
      const tfHeading = countTermFreq(doc.headingTokens, term);
      const tfBody = countTermFreq(doc.bodyTokens, term);

      if (tfTitle + tfKeyword + tfSubject + tfHeading + tfBody === 0) continue;

      const normField = (tf: number, len: number, avg: number, weight: number) =>
        tf === 0 ? 0 : (weight * tf) / (1 - BM25_B + BM25_B * (len / avg));

      const weightedTf =
        normField(tfTitle, doc.titleTokens.length, avgTitleLen, 4.0) +
        normField(tfKeyword, doc.keywordTokens.length, avgKeywordLen, 3.5) +
        normField(tfSubject, doc.subjectTokens.length, avgSubjectLen, 3.0) +
        normField(tfHeading, doc.headingTokens.length, avgHeadingLen, 2.5) +
        normField(tfBody, doc.bodyTokens.length, avgBodyLen, 1.0);

      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      bm25Score += idf * ((weightedTf * (BM25_K1 + 1)) / (weightedTf + BM25_K1));
      if (matchedTerms.length < 5) matchedTerms.push(term);
    }

    let finalScore = bm25Score;
    const reasons: string[] = [];

    if (matchedTerms.length > 0) {
      reasons.push(`Khớp từ khóa: ${matchedTerms.join(', ')}`);
    }

    const isPinned = pinnedSet.has(doc.note.id);
    const isUniversityMatch = matchesUniversity(doc.note, universityHaystackNorm);
    const isCorePriority =
      doc.note.priority >= 10 && matchesNoteConstraints(doc.note, query);

    if (isUniversityMatch) {
      finalScore += 6.0;
      reasons.push(`Khớp quy chuẩn trường: ${doc.note.universities.join(', ')}`);
    }
    if (isPinned) {
      finalScore += 12.0;
      reasons.push('Ghim bắt buộc (Pinned)');
    }
    if (isCorePriority) {
      finalScore += 4.0;
      reasons.push('Ghi chú lõi (Priority 10)');
    }

    // Apply section-role multiplier in section mode
    if (query.mode === 'section' && finalScore > 0) {
      const mult =
        SECTION_ROLE_MULTIPLIERS[detectedSectionRole]?.[doc.note.category] ?? 1.0;
      if (mult !== 1.0) {
        finalScore *= mult;
        reasons.push(`Ưu tiên mục ${detectedSectionRole} (×${mult})`);
      }
    }

    // Mild priority nudge (priority 1..9 adds up to +0.4)
    if (finalScore > 0 && doc.note.priority > 5 && doc.note.priority < 10) {
      finalScore += (doc.note.priority - 5) * 0.1;
    }

    const passesGate =
      isPinned ||
      isUniversityMatch ||
      isCorePriority ||
      finalScore >= MIN_RELEVANCE_SCORE;

    if (passesGate) {
      scoredByChunkId.set(doc.chunk.id, {
        noteId: doc.note.id,
        noteTitle: doc.note.title,
        vaultPath: doc.note.vaultPath,
        category: doc.note.category,
        chunkId: doc.chunk.id,
        heading: doc.chunk.heading,
        content: doc.chunk.content,
        score: Number(finalScore.toFixed(3)),
        matchReasons: reasons,
      });

      const prevBest = bestScoreByNoteId.get(doc.note.id) || 0;
      if (finalScore > prevBest) {
        bestScoreByNoteId.set(doc.note.id, finalScore);
      }
    }
  }

  // 1-Hop [[Wikilink]] Graph Expansion
  const noteLookup = new Map<string, SecondBrainNote>();
  for (const note of activeNotes) {
    noteLookup.set(normalizeAcademicText(note.title), note);
    noteLookup.set(normalizeAcademicText(note.id), note);
    const stem = (note.vaultPath.split('/').pop() || '').replace(/\.md$/i, '');
    if (stem) noteLookup.set(normalizeAcademicText(stem), note);
    for (const alias of note.aliases) {
      const normAlias = normalizeAcademicText(alias);
      if (normAlias) noteLookup.set(normAlias, note);
    }
  }

  const directHitNotes = activeNotes
    .filter((n) => (bestScoreByNoteId.get(n.id) || 0) >= MIN_RELEVANCE_SCORE)
    .sort((a, b) => (bestScoreByNoteId.get(b.id) || 0) - (bestScoreByNoteId.get(a.id) || 0))
    .slice(0, 6);

  for (const parentNote of directHitNotes) {
    const parentScore = bestScoreByNoteId.get(parentNote.id) || 0;
    const propagatedScore = Number((parentScore * 0.35).toFixed(3));
    if (propagatedScore < 0.8) continue;

    for (const linkTarget of parentNote.outgoingLinks) {
      const targetNote = noteLookup.get(normalizeAcademicText(linkTarget));
      if (!targetNote || targetNote.id === parentNote.id) continue;
      if (mutedSet.has(targetNote.id)) continue;

      const bestTargetChunk = targetNote.chunks[0];
      if (!bestTargetChunk) continue;

      const existing = scoredByChunkId.get(bestTargetChunk.id);
      if (!existing) {
        scoredByChunkId.set(bestTargetChunk.id, {
          noteId: targetNote.id,
          noteTitle: targetNote.title,
          vaultPath: targetNote.vaultPath,
          category: targetNote.category,
          chunkId: bestTargetChunk.id,
          heading: bestTargetChunk.heading,
          content: bestTargetChunk.content,
          score: propagatedScore,
          matchReasons: [`Liên kết 1-hop [[wikilink]] từ "${parentNote.title}"`],
          viaWikilinkFrom: parentNote.title,
        });
      } else if (propagatedScore > existing.score) {
        existing.score = propagatedScore;
        existing.viaWikilinkFrom = parentNote.title;
        existing.matchReasons.push(
          `Liên kết 1-hop [[wikilink]] từ "${parentNote.title}"`
        );
      }
    }
  }

  // Rank and cap chunks (at most 2 chunks per note unless pinned, to keep diversity)
  const maxChunks = query.maxChunks ?? (query.mode === 'outline' ? 8 : 6);
  const allCandidates = Array.from(scoredByChunkId.values()).sort(
    (a, b) => b.score - a.score
  );

  const selectedChunks: MatchedSecondBrainChunk[] = [];
  const countPerNote = new Map<string, number>();
  for (const cand of allCandidates) {
    if (selectedChunks.length >= maxChunks) break;
    const maxForNote = pinnedSet.has(cand.noteId) ? 3 : 2;
    const used = countPerNote.get(cand.noteId) || 0;
    if (used >= maxForNote) continue;
    selectedChunks.push(cand);
    countPerNote.set(cand.noteId, used + 1);
  }

  const matchedNoteIds = Array.from(new Set(selectedChunks.map((c) => c.noteId)));
  const noteById = new Map(activeNotes.map((n) => [n.id, n]));

  // Collect strictly verified bibliographic citations
  const verifiedCitationsSet = new Set<string>();
  for (const noteId of matchedNoteIds) {
    const note = noteById.get(noteId);
    if (!note) continue;
    for (const rawCit of note.citationKeys) {
      if (isVerifiedBibliographicCitation(rawCit)) {
        verifiedCitationsSet.add(rawCit.trim());
      }
    }
  }
  const verifiedCitations = Array.from(verifiedCitationsSet);

  const maxCharsBudget =
    query.maxCharsBudget ?? (query.mode === 'outline' ? 9_000 : 7_500);
  const { promptBlock, usedChars } = formatSecondBrainPromptBlock(
    selectedChunks,
    verifiedCitations,
    maxCharsBudget
  );

  return {
    matchedChunks: selectedChunks,
    matchedNoteIds,
    verifiedCitations,
    detectedSectionRole,
    usedChars,
    promptBlock,
  };
}
