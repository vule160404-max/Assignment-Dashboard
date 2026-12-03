export interface SubjectSourceEntry {
  key: string;
  subjectLabel: string;
  citationStyle: string;
  dossier: string;
  sourceCount: number;
  updatedAt: string;
}

const SUBJECT_BANK_STORAGE_KEY = 'assigntrack_subject_source_bank_v1';
const MAX_SUBJECT_BANK_ENTRIES = 30;

export function normalizeSubjectKey(subject: string): string {
  return subject
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function estimateSourceCount(dossier: string): number {
  const doiMatches = dossier.match(/10\.\d{4,9}\/[^\s)]+/gi) || [];
  const urlMatches = dossier.match(/https?:\/\/[^\s)]+/gi) || [];
  return Math.max(doiMatches.length, urlMatches.length, dossier.trim() ? 1 : 0);
}

export function loadSubjectSourceBank(): SubjectSourceEntry[] {
  try {
    const raw = localStorage.getItem(SUBJECT_BANK_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SubjectSourceEntry =>
        Boolean(item && typeof item.key === 'string' && typeof item.dossier === 'string')
    );
  } catch {
    return [];
  }
}

function persistSubjectSourceBank(entries: SubjectSourceEntry[]) {
  try {
    localStorage.setItem(
      SUBJECT_BANK_STORAGE_KEY,
      JSON.stringify(entries.slice(0, MAX_SUBJECT_BANK_ENTRIES))
    );
  } catch {
    // ignore quota errors
  }
}

export function findSubjectSourceEntry(subject: string): SubjectSourceEntry | null {
  const key = normalizeSubjectKey(subject);
  if (!key || key.length < 2) return null;
  const bank = loadSubjectSourceBank();
  const exact = bank.find((e) => e.key === key);
  if (exact) return exact;
  return (
    bank.find(
      (e) =>
        e.key.length >= 4 &&
        (key.includes(e.key) || e.key.includes(key))
    ) || null
  );
}

export function saveSubjectSourceToBank(
  subject: string,
  citationStyle: string,
  dossier: string
): SubjectSourceEntry | null {
  const cleanSubject = subject.trim();
  const key = normalizeSubjectKey(cleanSubject);
  const cleanDossier = dossier.trim();
  if (!key || key.length < 2 || cleanDossier.length < 120) return null;

  const entry: SubjectSourceEntry = {
    key,
    subjectLabel: cleanSubject,
    citationStyle,
    dossier: cleanDossier,
    sourceCount: estimateSourceCount(cleanDossier),
    updatedAt: new Date().toISOString(),
  };

  const bank = loadSubjectSourceBank().filter((e) => e.key !== key);
  const next = [entry, ...bank].slice(0, MAX_SUBJECT_BANK_ENTRIES);
  persistSubjectSourceBank(next);
  return entry;
}

export function deleteSubjectSourceEntry(key: string): SubjectSourceEntry[] {
  const next = loadSubjectSourceBank().filter((e) => e.key !== key);
  persistSubjectSourceBank(next);
  return next;
}
