import type { WriterDocumentType } from '../../components/admin/writer/types';
import type {
  RawVaultFileInput,
  SecondBrainCategory,
  SecondBrainChunk,
  SecondBrainIndexSnapshot,
  SecondBrainLanguage,
  SecondBrainNote,
  SecondBrainNoteStatus,
} from './types';

const VALID_CATEGORIES = new Set<SecondBrainCategory>([
  'moc',
  'playbook',
  'framework',
  'method',
  'university',
  'source_pack',
  'exemplar',
]);

const VALID_DOC_TYPES = new Set<WriterDocumentType>([
  'essay',
  'vn_thesis',
  'vn_report',
  'vn_research',
]);

const VALID_LANGUAGES = new Set<SecondBrainLanguage>([
  'English',
  'Vietnamese',
  'Bilingual',
]);

const VALID_STATUSES = new Set<SecondBrainNoteStatus>([
  'active',
  'draft',
  'archived',
]);

const MAX_CHUNK_WORDS = 750;

export function normalizeVaultRelativePath(relativePath: string): string {
  return relativePath
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '')
    .trim();
}

export function isIgnoredVaultPath(relativePath: string): boolean {
  const norm = normalizeVaultRelativePath(relativePath);
  if (!norm || !norm.toLowerCase().endsWith('.md')) return true;

  const segments = norm.split('/').filter(Boolean);
  for (const seg of segments) {
    const lower = seg.toLowerCase();
    if (
      seg.startsWith('.') ||
      seg.startsWith('_') ||
      lower === '07_assignmart_office' ||
      lower === '08_personal' ||
      lower.startsWith('life-') ||
      lower === 'node_modules'
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Deterministic zero-dependency 64-bit FNV-1a-style hex hash (two 32-bit lanes)
 * for incremental change detection across browser and Node environments.
 */
export function computeFastContentHash(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0)
    .toString(16)
    .padStart(8, '0')}`;
}

function stripQuotes(raw: string): string {
  const s = raw.trim();
  if (
    (s.startsWith('"') && s.endsWith('"') && s.length >= 2) ||
    (s.startsWith("'") && s.endsWith("'") && s.length >= 2)
  ) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function stripInlineComment(raw: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(raw[i - 1])) {
        return raw.slice(0, i).trim();
      }
    }
  }
  return raw.trim();
}

function parseInlineArray(raw: string): string[] {
  const inner = raw.slice(1, -1).trim();
  if (!inner) return [];
  const items: string[] = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      current += ch;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      current += ch;
    } else if (ch === ',' && !inSingle && !inDouble) {
      const cleaned = stripQuotes(current);
      if (cleaned) items.push(cleaned);
      current = '';
    } else {
      current += ch;
    }
  }
  const last = stripQuotes(current);
  if (last) items.push(last);
  return items;
}

interface ParsedFrontmatter {
  fields: Record<string, string | string[]>;
  body: string;
}

function extractFrontmatter(rawContent: string): ParsedFrontmatter {
  const content = rawContent.replace(/^\uFEFF/, '');
  const match = content.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!match) {
    return { fields: {}, body: content };
  }

  const yamlBlock = match[1];
  const body = content.slice(match[0].length);
  const fields: Record<string, string | string[]> = {};

  const lines = yamlBlock.split(/\r?\n/);
  let currentListKey: string | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    // Multi-line YAML list item
    const listMatch = line.match(/^[ \t]*-\s+(.*)$/);
    if (listMatch && currentListKey) {
      const item = stripQuotes(stripInlineComment(listMatch[1]));
      if (item) {
        const existing = fields[currentListKey];
        if (Array.isArray(existing)) {
          existing.push(item);
        } else {
          fields[currentListKey] = [item];
        }
      }
      continue;
    }

    // Key: value (split on first colon only to tolerate unquoted colons in titles)
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) {
      // Malformed YAML line without colon — ignore gracefully
      continue;
    }

    const key = line.slice(0, colonIdx).trim().toLowerCase();
    if (!/^[a-z0-9_-]+$/.test(key)) {
      continue;
    }

    const rawVal = stripInlineComment(line.slice(colonIdx + 1));
    if (!rawVal) {
      fields[key] = [];
      currentListKey = key;
      continue;
    }

    currentListKey = null;
    if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      fields[key] = parseInlineArray(rawVal);
    } else {
      fields[key] = stripQuotes(rawVal);
    }
  }

  return { fields, body };
}

function toStringList(val: string | string[] | undefined): string[] {
  if (!val) return [];
  if (Array.isArray(val)) {
    return val.map((v) => v.trim()).filter(Boolean);
  }
  return val
    .split(',')
    .map((v) => stripQuotes(v))
    .filter(Boolean);
}

function toScalar(val: string | string[] | undefined): string {
  if (!val) return '';
  if (Array.isArray(val)) return val[0]?.trim() || '';
  return val.trim();
}

function inferCategoryFromPath(vaultPath: string): SecondBrainCategory {
  const lower = vaultPath.toLowerCase();
  const segments = lower.split('/');
  for (const seg of segments) {
    if (seg.startsWith('00_mocs') || seg.startsWith('00_')) return 'moc';
    if (seg.startsWith('01_')) return 'playbook';
    if (seg.startsWith('02_')) return 'framework';
    if (seg.startsWith('03_')) return 'method';
    if (seg.startsWith('04_')) return 'university';
    if (seg.startsWith('05_')) return 'source_pack';
    if (seg.startsWith('06_')) return 'exemplar';
  }
  return 'playbook';
}

function stripObsidianNonProseSyntax(body: string): string {
  return body
    // Obsidian comments %% ... %%
    .replace(/%%[\s\S]*?%%/g, '')
    // Fenced dataview / dataviewjs / templater code blocks
    .replace(/```(?:dataviewjs|dataview|templater)[^\n]*\r?\n[\s\S]*?```/gi, '')
    // Templater tags <% ... %>
    .replace(/<%[\s\S]*?%>/g, '')
    // Normalize excessive blank lines
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractInlineTags(text: string): string[] {
  const tags = new Set<string>();
  // Remove fenced code blocks so code comments/hex colors aren't treated as tags
  const withoutCode = text.replace(/```[\s\S]*?```/g, '');
  const regex = /(?:^|[\s(])#([a-zA-Z0-9_\-\/\u00C0-\u024F\u1E00-\u1EFF]+)/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(withoutCode)) !== null) {
    const candidate = m[1].toLowerCase();
    // Skip pure hex colors (e.g. #0b2559, #fff) or pure numbers
    if (/^[0-9]+$/.test(candidate)) continue;
    if (/^[0-9a-f]{3}$|^[0-9a-f]{6}$/i.test(candidate)) continue;
    tags.add(candidate);
  }
  return Array.from(tags);
}

function extractWikilinks(text: string): string[] {
  const links = new Set<string>();
  const regex = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const target = m[1].trim();
    if (target) links.add(target);
  }
  return Array.from(links);
}

function countWords(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

function slugifyId(vaultPath: string): string {
  return vaultPath
    .replace(/\.md$/i, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'note';
}

function filenameToTitle(vaultPath: string): string {
  const base = vaultPath.split('/').pop() || vaultPath;
  return base.replace(/\.md$/i, '').replace(/[_-]+/g, ' ').trim();
}

function subdivideLargeSection(
  noteId: string,
  heading: string,
  content: string,
  startOrder: number
): SecondBrainChunk[] {
  const words = countWords(content);
  if (words <= MAX_CHUNK_WORDS) {
    return [
      {
        id: `${noteId}#c${startOrder}`,
        noteId,
        heading,
        content,
        wordCount: words,
        order: startOrder,
      },
    ];
  }

  // First try splitting by ### subheadings
  const h3Parts = content.split(/(?=^###\s+)/m).map((p) => p.trim()).filter(Boolean);
  const segments: Array<{ heading: string; body: string }> = [];

  if (h3Parts.length > 1) {
    for (const part of h3Parts) {
      const h3Match = part.match(/^###\s+(.+?)(?:\r?\n|$)/);
      if (h3Match) {
        const subHeading = `${heading} — ${h3Match[1].trim()}`;
        const subBody = part.slice(h3Match[0].length).trim();
        if (subBody) segments.push({ heading: subHeading, body: subBody });
      } else if (part) {
        segments.push({ heading, body: part });
      }
    }
  } else {
    segments.push({ heading, body: content });
  }

  // Paragraph fallback for any segment still > MAX_CHUNK_WORDS
  const result: SecondBrainChunk[] = [];
  let order = startOrder;
  for (const seg of segments) {
    if (countWords(seg.body) <= MAX_CHUNK_WORDS) {
      result.push({
        id: `${noteId}#c${order}`,
        noteId,
        heading: seg.heading,
        content: seg.body,
        wordCount: countWords(seg.body),
        order,
      });
      order++;
      continue;
    }

    const paragraphs = seg.body.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    let buf: string[] = [];
    let bufWords = 0;
    let partIdx = 1;

    for (const para of paragraphs) {
      const pWords = countWords(para);
      if (buf.length > 0 && bufWords + pWords > MAX_CHUNK_WORDS) {
        const chunkText = buf.join('\n\n');
        result.push({
          id: `${noteId}#c${order}`,
          noteId,
          heading: `${seg.heading} (${partIdx})`,
          content: chunkText,
          wordCount: countWords(chunkText),
          order,
        });
        order++;
        partIdx++;
        buf = [para];
        bufWords = pWords;
      } else {
        buf.push(para);
        bufWords += pWords;
      }
    }
    if (buf.length > 0) {
      const chunkText = buf.join('\n\n');
      result.push({
        id: `${noteId}#c${order}`,
        noteId,
        heading: partIdx > 1 ? `${seg.heading} (${partIdx})` : seg.heading,
        content: chunkText,
        wordCount: countWords(chunkText),
        order,
      });
      order++;
    }
  }

  return result;
}

function buildChunksFromBody(
  noteId: string,
  noteTitle: string,
  cleanedBody: string
): SecondBrainChunk[] {
  if (!cleanedBody.trim()) return [];

  const chunks: SecondBrainChunk[] = [];
  const h2Regex = /^##\s+(.+)$/gm;
  const matches: Array<{ heading: string; index: number; endOfLine: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = h2Regex.exec(cleanedBody)) !== null) {
    matches.push({
      heading: m[1].trim(),
      index: m.index,
      endOfLine: m.index + m[0].length,
    });
  }

  if (matches.length === 0) {
    const h1Match = cleanedBody.match(/^#\s+(.+)$/m);
    const heading = h1Match ? h1Match[1].trim() : noteTitle;
    return subdivideLargeSection(noteId, heading, cleanedBody.trim(), 0);
  }

  let order = 0;
  const introText = cleanedBody.slice(0, matches[0].index).trim();
  if (introText) {
    const h1Match = introText.match(/^#\s+(.+)$/m);
    const introHeading = h1Match ? h1Match[1].trim() : 'Tổng quan';
    const sub = subdivideLargeSection(noteId, introHeading, introText, order);
    chunks.push(...sub);
    order += sub.length;
  }

  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].endOfLine;
    const end = i + 1 < matches.length ? matches[i + 1].index : cleanedBody.length;
    const sectionBody = cleanedBody.slice(start, end).trim();
    if (!sectionBody) continue;
    const sub = subdivideLargeSection(noteId, matches[i].heading, sectionBody, order);
    chunks.push(...sub);
    order += sub.length;
  }

  return chunks;
}

export function parseObsidianMarkdownNote(
  file: RawVaultFileInput
): SecondBrainNote | null {
  if (isIgnoredVaultPath(file.relativePath)) return null;

  const vaultPath = normalizeVaultRelativePath(file.relativePath);
  const { fields, body } = extractFrontmatter(file.content);
  const cleanedBody = stripObsidianNonProseSyntax(body);

  const rawCategory = toScalar(fields.category).toLowerCase() as SecondBrainCategory;
  const category: SecondBrainCategory = VALID_CATEGORIES.has(rawCategory)
    ? rawCategory
    : inferCategoryFromPath(vaultPath);

  const rawStatus = toScalar(fields.status).toLowerCase() as SecondBrainNoteStatus;
  const status: SecondBrainNoteStatus = VALID_STATUSES.has(rawStatus)
    ? rawStatus
    : 'active';

  const h1Match = cleanedBody.match(/^#\s+(.+)$/m);
  const title =
    toScalar(fields.title) ||
    (h1Match ? h1Match[1].trim() : '') ||
    filenameToTitle(vaultPath);

  const id = toScalar(fields.id) || slugifyId(vaultPath);
  const aliases = toStringList(fields.aliases);

  const rawDocTypes = toStringList(fields.doc_types);
  const docTypes = rawDocTypes.filter((dt): dt is WriterDocumentType =>
    VALID_DOC_TYPES.has(dt as WriterDocumentType)
  );

  const rawLanguages = toStringList(fields.languages);
  const languages = rawLanguages.filter((lang): lang is SecondBrainLanguage =>
    VALID_LANGUAGES.has(lang as SecondBrainLanguage)
  );

  const subjects = toStringList(fields.subjects);
  const keywords = toStringList(fields.keywords);
  const universities = toStringList(fields.universities);
  const citationKeys = toStringList(fields.citation_keys);

  const frontmatterTags = toStringList(fields.tags).map((t) =>
    t.replace(/^#/, '').toLowerCase()
  );
  const inlineTags = extractInlineTags(cleanedBody);
  const tags = Array.from(new Set([...frontmatterTags, ...inlineTags]));

  const outgoingLinks = extractWikilinks(cleanedBody);

  const parsedPriority = Number.parseInt(toScalar(fields.priority), 10);
  const priority =
    Number.isFinite(parsedPriority) && parsedPriority >= 1 && parsedPriority <= 10
      ? parsedPriority
      : 5;

  const chunks = buildChunksFromBody(id, title, cleanedBody);
  const wordCount = chunks.reduce((sum, c) => sum + c.wordCount, 0);
  const contentHash = computeFastContentHash(file.content);
  const updatedAt = file.lastModified
    ? new Date(file.lastModified).toISOString()
    : new Date().toISOString();

  return {
    id,
    vaultPath,
    title,
    aliases,
    category,
    docTypes,
    languages,
    subjects,
    keywords,
    tags,
    universities,
    citationKeys,
    outgoingLinks,
    priority,
    status,
    wordCount,
    contentHash,
    updatedAt,
    chunks,
  };
}

export function buildSecondBrainIndex(
  files: RawVaultFileInput[],
  vaultName: string,
  previousSnapshot?: SecondBrainIndexSnapshot | null
): SecondBrainIndexSnapshot {
  const prevByPath = new Map<string, SecondBrainNote>();
  if (previousSnapshot?.notes) {
    for (const note of previousSnapshot.notes) {
      prevByPath.set(normalizeVaultRelativePath(note.vaultPath), note);
    }
  }

  const notes: SecondBrainNote[] = [];
  for (const file of files) {
    if (isIgnoredVaultPath(file.relativePath)) continue;
    const normPath = normalizeVaultRelativePath(file.relativePath);
    const hash = computeFastContentHash(file.content);
    const prev = prevByPath.get(normPath);
    if (prev && prev.contentHash === hash) {
      if (prev.status === 'active') {
        notes.push(prev);
      }
      continue;
    }

    const parsed = parseObsidianMarkdownNote(file);
    if (parsed && parsed.status === 'active') {
      notes.push(parsed);
    }
  }

  const chunkCount = notes.reduce((sum, n) => sum + n.chunks.length, 0);
  return {
    version: 1,
    vaultName: vaultName.trim() || 'ObsidianVault',
    syncedAt: new Date().toISOString(),
    noteCount: notes.length,
    chunkCount,
    notes,
  };
}
