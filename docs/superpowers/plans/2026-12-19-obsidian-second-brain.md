# Obsidian Second Brain ("Bộ Não Thứ 2") Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Connect an Obsidian Markdown Vault ("Bộ não thứ 2") to AssignMart AI Writer Studio so academic playbooks, theoretical frameworks, research methodologies, university rubrics, and verified citations stored in Obsidian are automatically retrieved and injected per topic and per outline section, with two-way distillation back into Obsidian.

**Architecture:** Build a pure-TypeScript Obsidian Markdown/YAML/`[[wikilink]]` parser and H2 chunker (`src/lib/secondBrain/`), paired with a field-weighted bilingual (VN/EN) BM25F + 1-hop `[[wikilink]]` graph retrieval engine that routes specific note categories to outline generation vs. individual section drafting. Connect the web app to the local Obsidian Vault via the browser File System Access API (`readwrite` directory handle persisted in IndexedDB, plus `.zip`/`webkitdirectory` fallback) and mirror the compact parsed index JSON to Cloudflare R2 via `/api/second-brain/index` for cross-device access without touching `firestore.rules`.

**Tech Stack:** React 19, TypeScript, Tailwind CSS 4, Express (`server/createApp.ts`), Cloudflare R2 (`@aws-sdk/client-s3`), Browser File System Access API + IndexedDB, `JSZip`, Node native test runner (`npx tsx --test`).

**Spec:** `docs/superpowers/specs/2026-12-19-obsidian-second-brain-design.md`

## Global Constraints

- Preserve `npm run lint` (`tsc --noEmit && eslint firestore.rules`) and `npm run build` (`vite build && node scripts/generate-seo-pages.mjs`) with zero errors.
- Do NOT modify `firestore.rules`, `HANDOFF_FROM_ASSIGNMART.md`, or `src/lib/writer/briefBlueprint.ts`.
- Do NOT add heavy external NLP/vector npm dependencies; implement YAML frontmatter parsing, FNV-1a/SHA-256 hashing, bilingual tokenization, and BM25F + graph scoring in zero-dependency TypeScript.
- Windows PowerShell compatibility: test scripts run via `npx tsx --test <test-file.ts>`.
- Ignored Obsidian vault paths (never indexed): `.obsidian/`, `.trash/`, `.git/`, `_templates/`, `node_modules/`.
- Prompt character budgets: `9,000` chars max for Second Brain injection in `'outline'` mode; `7,500` chars max in `'body'` (section) mode.
- Citation safety lock: Internal Obsidian filenames, note IDs, vault paths, and playbook titles MUST NEVER be emitted as scholarly citations; only verified entries in `citation_keys` or `category === 'source_pack'` with explicit `Author (Year)` metadata may be exposed as `[OB1]..[OBN]`.

## Review Focus

- Frontmatter-less or malformed-YAML Obsidian notes containing `%%comments%%`, ` ```dataview ` blocks, or Templater `<%* ... %>` tags, plus files inside `.obsidian/`, `.trash/`, or `_templates/`, must never crash indexing, must skip ignored folders, must infer `title`/`category` cleanly, and must strip non-prose Obsidian syntax from chunks (pinned in Task 1).
- Cross-language retrieval (e.g., an English essay brief on `"Supply Chain & SERVQUAL"` matching a Vietnamese note `"Mô hình chất lượng dịch vụ SERVQUAL"`) must succeed via VN↔EN academic synonym/acronym expansion and 1-hop `[[wikilink]]` propagation, while unrelated notes below `MIN_RELEVANCE_SCORE = 1.8` return zero noise (pinned in Task 2).
- Internal Obsidian note titles/filenames (e.g. `01_Playbook_Luan_Van.md`, `fw-utaut2`) must never leak into academic references; `formatSecondBrainPromptBlock` must strictly isolate non-citable guidance from `[OB1]..[OBN]` verified bibliographic strings and reject non-bibliographic strings from `[OB*]` (pinned in Task 2).
- Browsers without `window.showDirectoryPicker` (Firefox/Safari) or revoked directory handles after browser restart, as well as unauthenticated or oversized (`> 5 MB`) calls to `/api/second-brain/index`, must fall back cleanly to `FileList`/`.zip` import, report `'needs_permission'` for 1-click re-grant, and return `401`/`403`/`400`/`413` on the server (pinned in Task 4).
- Multi-chapter thesis drafting must dynamically switch retrieved Obsidian chunks per section role (Literature Review → `framework` + `source_pack`; Methodology → `method`; Recommendations → `exemplar` + `playbook`) and strictly cap output at `maxCharsBudget` without cutting mid-sentence or breaking existing sessions when Second Brain is empty/disabled (pinned in Task 5).

---

## File Structure

- **Create:**
  - `src/lib/secondBrain/types.ts` — Core data contracts (`SecondBrainCategory`, `SecondBrainNote`, `SecondBrainChunk`, `SecondBrainIndexSnapshot`, `SecondBrainQuery`, `SecondBrainRetrievalResult`, `SessionSecondBrainConfig`).
  - `src/lib/secondBrain/markdownVaultParser.ts` — Obsidian Markdown parser: tolerant YAML frontmatter extractor, `#tag` & `[[wikilink]]` parser, comment/Dataview/Templater stripper, folder-to-category inference, H2 heading chunker, and incremental file hash diffing.
  - `src/lib/secondBrain/retrievalEngine.ts` — Bilingual VN↔EN academic tokenizer + synonym map, field-weighted BM25F scorer, university & section-role booster, 1-hop `[[wikilink]]` graph expander, and anti-leakage prompt formatter (`[OB1]..[OBN]`).
  - `src/lib/secondBrain/starterVault.ts` — Curated academic Obsidian Vault starter kit (12 seed notes across `00_MOCs`..`06_Distilled_Exemplars` + 3 `_templates/*.md`) and `.zip` / local folder writer.
  - `src/lib/secondBrain/vaultConnector.ts` — Local `FileSystemDirectoryHandle` sync + IndexedDB persistence, `FileList` / `.zip` import fallback, direct local `.md` note writer (`writeNoteToLocalVault`), localStorage active index cache, and `/api/second-brain/index` cloud R2 sync client.
  - `api/second-brain/index.ts` — Vercel serverless entry forwarding `/api/second-brain/*` to `api/server.ts` (matching existing `api/` routing convention).
  - `src/components/admin/writer/WriterSecondBrainModal.tsx` — 3-tab Second Brain modal: (1) Vault Connection, Starter Bootstrap & R2 Cloud Sync, (2) Knowledge Browser & Live Topic/Section Retrieval Inspector (Pin/Mute), (3) AI Distill Completed Paper → Save `.md` to Obsidian Vault.
  - `tests/secondBrain/markdownVaultParser.test.ts` — Unit tests for Task 1.
  - `tests/secondBrain/retrievalEngine.test.ts` — Unit tests for Task 2.
  - `tests/secondBrain/starterVault.test.ts` — Unit tests for Task 3.
  - `tests/secondBrain/vaultConnectorAndApi.test.ts` — Unit & Express route tests for Task 4.
  - `tests/secondBrain/writerPromptIntegration.test.ts` — Integration tests for Task 5.
- **Modify:**
  - `server/createApp.ts` — Add `GET /api/second-brain/index` (team member read) and `PUT /api/second-brain/index` (admin/owner write, `<= 5 MB` JSON stored on R2 `second-brain/global-vault-index.json` with local disk fallback).
  - `src/components/admin/writer/types.ts` — Add optional `secondBrain?: SessionSecondBrainConfig` onto `WriterSession`.
  - `src/lib/aiWriterClient.ts` — Inject dynamic Second Brain retrieval inside `buildSkillsAndContextSystemPrompt` (passing `currentSectionCue` during section generation/revision) and add `distillSessionToObsidianNoteWithAi(...)`.
  - `src/components/admin/writer/WriterBriefPanel.tsx` — Add compact "Bộ não Obsidian (X ghi chú khớp đề tài)" live preview bar with quick toggle & open-inspector button.
  - `src/components/admin/AiWriterStudioView.tsx` — Add "Bộ não Obsidian" header button, wire `WriterSecondBrainModal`, hydrate Second Brain index on mount, and log matched Obsidian notes in `WriterActivityPanel`.

---

### Task 1: Obsidian Second Brain Types & Tolerant Markdown/YAML/Wikilink Parser

**Files:**
- Create: `src/lib/secondBrain/types.ts`
- Create: `src/lib/secondBrain/markdownVaultParser.ts`
- Test: `tests/secondBrain/markdownVaultParser.test.ts`

**Interfaces:**
- Produces:
  - `SecondBrainCategory = 'moc' | 'playbook' | 'framework' | 'method' | 'university' | 'source_pack' | 'exemplar'`
  - `SecondBrainNoteStatus = 'active' | 'draft' | 'archived'`
  - `SecondBrainNote`: `{ id: string; vaultPath: string; title: string; aliases: string[]; category: SecondBrainCategory; docTypes: WriterDocumentType[]; languages: Array<'English' | 'Vietnamese' | 'Bilingual'>; subjects: string[]; keywords: string[]; tags: string[]; universities: string[]; citationKeys: string[]; outgoingLinks: string[]; priority: number; status: SecondBrainNoteStatus; wordCount: number; contentHash: string; updatedAt: string; chunks: SecondBrainChunk[] }`
  - `SecondBrainChunk`: `{ id: string; noteId: string; heading: string; content: string; wordCount: number; order: number }`
  - `SecondBrainIndexSnapshot`: `{ version: 1; vaultName: string; syncedAt: string; noteCount: number; chunkCount: number; notes: SecondBrainNote[] }`
  - `RawVaultFileInput`: `{ relativePath: string; content: string; lastModified?: number }`
  - `isIgnoredVaultPath(relativePath: string): boolean`
  - `computeFastContentHash(text: string): string`
  - `parseObsidianMarkdownNote(file: RawVaultFileInput): SecondBrainNote | null`
  - `buildSecondBrainIndex(files: RawVaultFileInput[], vaultName: string, previousSnapshot?: SecondBrainIndexSnapshot | null): SecondBrainIndexSnapshot`

- [ ] **Step 1: Write the failing parser & incremental index tests in `tests/secondBrain/markdownVaultParser.test.ts`**

```typescript
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSecondBrainIndex,
  isIgnoredVaultPath,
  parseObsidianMarkdownNote,
} from '../../src/lib/secondBrain/markdownVaultParser.ts';

test('parses complete YAML frontmatter, #tags, [[wikilinks]], and H2 chunks', () => {
  const md = `---
id: fw-servqual
title: Mô hình SERVQUAL (Parasuraman et al., 1988)
aliases: [SERVQUAL, 5 khoảng cách chất lượng]
category: framework
doc_types: [vn_thesis, vn_research, essay]
languages: [Vietnamese, English]
subjects: [Marketing, Quản trị dịch vụ]
keywords: [chất lượng dịch vụ, sự hài lòng]
universities: [ALL]
citation_keys:
  - "Parasuraman, A., Zeithaml, V. A., & Berry, L. L. (1988). SERVQUAL: A multiple-item scale. Journal of Retailing, 64(1), 12-40."
priority: 8
status: active
---
Tổng quan về thang đo #servqual và liên kết tới [[Kiểm định Cronbach Alpha & EFA|EFA]] cùng [[Hồi quy bội SPSS]].

## 1. Năm chiều kích RATER
Độ tin cậy (Reliability), Sự phản hồi (Responsiveness), Năng lực phục vụ (Assurance), Sự đồng cảm (Empathy), Phương tiện hữu hình (Tangibles).

## 2. Bảng ma trận biến quan sát cần kẻ
Luôn kẻ bảng tổng hợp thang đo gồm Mã biến, Nội dung biến quan sát và Nguồn kế thừa.`;

  const note = parseObsidianMarkdownNote({
    relativePath: '02_Theories_Frameworks/SERVQUAL.md',
    content: md,
  });
  assert.ok(note);
  assert.equal(note.id, 'fw-servqual');
  assert.equal(note.category, 'framework');
  assert.deepEqual(note.aliases, ['SERVQUAL', '5 khoảng cách chất lượng']);
  assert.ok(note.tags.includes('servqual'));
  assert.deepEqual(note.outgoingLinks, ['Kiểm định Cronbach Alpha & EFA', 'Hồi quy bội SPSS']);
  assert.equal(note.citationKeys.length, 1);
  assert.equal(note.chunks.length, 3);
  assert.equal(note.chunks[1].heading, '1. Năm chiều kích RATER');
});

test('parses frontmatter-less and malformed-YAML notes while stripping Obsidian comments/templater and skipping ignored paths', () => {
  assert.equal(isIgnoredVaultPath('.obsidian/workspace.json'), true);
  assert.equal(isIgnoredVaultPath('_templates/Template_Framework.md'), true);
  assert.equal(isIgnoredVaultPath('.trash/old.md'), true);

  const messy = `---
title: Quy chuẩn Tiểu luận RMIT: Lưu ý lỗi trích dẫn
bad_yaml_line_without_colon
---
%% Ghi chú nháp nội bộ không được đưa vào prompt %%
\`\`\`dataview
TABLE status FROM "02_Theories_Frameworks"
\`\`\`
<%* tp.file.cursor() %>
# Quy chuẩn Harvard RMIT
 Sinh viên bắt buộc dùng RMIT Harvard và không dùng gạch đầu dòng rời rạc. #rmit`;

  const note = parseObsidianMarkdownNote({
    relativePath: '04_University_Rubrics/RMIT_Harvard_Rules.md',
    content: messy,
  });
  assert.ok(note);
  assert.equal(note.category, 'university');
  assert.equal(note.status, 'active');
  const combined = note.chunks.map((c) => c.content).join('\n');
  assert.equal(combined.includes('Ghi chú nháp nội bộ'), false);
  assert.equal(combined.includes('TABLE status'), false);
  assert.equal(combined.includes('tp.file.cursor'), false);
  assert.equal(combined.includes('RMIT Harvard'), true);
});

test('buildSecondBrainIndex reuses unchanged notes via contentHash and skips ignored folders', () => {
  const files = [
    { relativePath: '_templates/tpl.md', content: '# Template' },
    { relativePath: '03_Research_Methods/SPSS_EFA.md', content: '# Kiểm định EFA\nHệ số KMO >= 0.5 và Sig Bartlett < 0.05.' },
  ];
  const snap1 = buildSecondBrainIndex(files, 'MyVault');
  assert.equal(snap1.noteCount, 1);
  const snap2 = buildSecondBrainIndex(files, 'MyVault', snap1);
  assert.strictEqual(snap2.notes[0], snap1.notes[0]);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test tests/secondBrain/markdownVaultParser.test.ts`
Expected: FAIL with module not found `../../src/lib/secondBrain/markdownVaultParser.ts`.

- [ ] **Step 3: Implement `src/lib/secondBrain/types.ts` and `src/lib/secondBrain/markdownVaultParser.ts`**

Implement the exact interfaces above. Key parser rules:
- `isIgnoredVaultPath`: normalize `\` to `/`; ignore non-`.md` files and any path segment starting with `.` (`.obsidian`, `.trash`, `.git`), `_templates`, or `node_modules`.
- Tolerant line-by-line YAML frontmatter parser supporting scalars, inline arrays `[a, b]`, and multi-line `- "item"` lists without crashing on unquoted colons.
- Folder-prefix category fallback when `category` is omitted: `00_mocs` → `'moc'`, `01_` → `'playbook'`, `02_` → `'framework'`, `03_` → `'method'`, `04_` → `'university'`, `05_` → `'source_pack'`, `06_` → `'exemplar'`, else `'playbook'`.
- Strip `%%[\s\S]*?%%`, fenced `dataview`/`dataviewjs`/`templater` blocks, and `<%[\s\S]*?%>` before extracting prose chunks. Split chunks on `^##\s+` (and subdivide any chunk `> 750` words on `^###\s+` or paragraph boundaries).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --test tests/secondBrain/markdownVaultParser.test.ts`
Expected: PASS (3/3 tests).

- [ ] **Step 5: Commit**

```powershell
git add src/lib/secondBrain/types.ts src/lib/secondBrain/markdownVaultParser.ts tests/secondBrain/markdownVaultParser.test.ts
git -c user.name="vule160404-max" -c user.email="vule160404@gmail.com" commit -m "feat(second-brain): add Obsidian Markdown/YAML/wikilink parser and H2 chunker"
```

---

### Task 2: Bilingual Academic BM25F + 1-Hop `[[Wikilink]]` Retrieval Engine & Safe Prompt Formatter

**Files:**
- Modify: `src/lib/secondBrain/types.ts`
- Create: `src/lib/secondBrain/retrievalEngine.ts`
- Test: `tests/secondBrain/retrievalEngine.test.ts`

**Interfaces:**
- Consumes: `SecondBrainIndexSnapshot`, `SecondBrainNote`, `SecondBrainChunk` from Task 1.
- Produces (in `types.ts` & `retrievalEngine.ts`):
  - `SecondBrainSectionRole = 'general' | 'introduction' | 'literature_review' | 'methodology' | 'findings_analysis' | 'recommendations' | 'conclusion'`
  - `SecondBrainQuery`: `{ subject: string; topic: string; documentType?: WriterDocumentType; writingLanguage?: 'English' | 'Vietnamese' | 'Bilingual'; instructions?: string; rubricNotes?: string; universityName?: string; mode: 'outline' | 'section'; sectionTitle?: string; sectionGuidance?: string; pinnedNoteIds?: string[]; mutedNoteIds?: string[]; maxCharsBudget?: number; maxChunks?: number }`
  - `MatchedSecondBrainChunk`: `{ noteId: string; noteTitle: string; vaultPath: string; category: SecondBrainCategory; chunkId: string; heading: string; content: string; score: number; matchReasons: string[]; viaWikilinkFrom?: string }`
  - `SecondBrainRetrievalResult`: `{ matchedChunks: MatchedSecondBrainChunk[]; matchedNoteIds: string[]; verifiedCitations: string[]; detectedSectionRole: SecondBrainSectionRole; usedChars: number; promptBlock: string }`
  - `detectSectionRole(sectionTitle?: string, sectionGuidance?: string): SecondBrainSectionRole`
  - `retrieveSecondBrainContext(index: SecondBrainIndexSnapshot | null | undefined, query: SecondBrainQuery): SecondBrainRetrievalResult`
  - `formatSecondBrainPromptBlock(chunks: MatchedSecondBrainChunk[], verifiedCitations: string[], maxCharsBudget: number): { promptBlock: string; usedChars: number }`

- [ ] **Step 1: Write the failing retrieval & anti-leakage tests in `tests/secondBrain/retrievalEngine.test.ts`**

```typescript
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSecondBrainIndex } from '../../src/lib/secondBrain/markdownVaultParser.ts';
import {
  detectSectionRole,
  retrieveSecondBrainContext,
} from '../../src/lib/secondBrain/retrievalEngine.ts';

const SAMPLE_INDEX = buildSecondBrainIndex(
  [
    {
      relativePath: '02_Theories_Frameworks/SERVQUAL.md',
      content: `---
id: fw-servqual
title: Mô hình chất lượng dịch vụ SERVQUAL
aliases: [SERVQUAL, RATER]
category: framework
subjects: [Marketing, Operations Management]
keywords: [chất lượng dịch vụ, sự hài lòng khách hàng, retail service quality]
citation_keys:
  - "Parasuraman, A., Zeithaml, V. A., & Berry, L. L. (1988). SERVQUAL: A multiple-item scale for measuring consumer perceptions of service quality. Journal of Retailing, 64(1), 12-40."
  - "fw-servqual-internal-slug"
---
Áp dụng cho bán lẻ và dịch vụ. Kết hợp kiểm định tại [[Kiểm định Cronbach Alpha & EFA]].
## Năm thành phần RATER
Phân tích 5 khoảng cách chất lượng dịch vụ.`,
    },
    {
      relativePath: '03_Research_Methods/SPSS_EFA.md',
      content: `---
id: method-efa
title: Kiểm định Cronbach Alpha & EFA
category: method
keywords: [thang đo, hệ số tin cậy, nhân tố khám phá]
---
## Tiêu chuẩn kiểm định
Cronbach's Alpha >= 0.6, biến-tổng >= 0.3; KMO >= 0.5, Bartlett Sig < 0.05.`,
    },
    {
      relativePath: '04_University_Rubrics/Van_Lang_VLU.md',
      content: `---
id: uni-vlu
title: Quy chuẩn Tiểu luận & NCKH Trường Đại học Văn Lang
category: university
universities: [Đại học Văn Lang, VLU, Van Lang University]
---
## Lưu ý chấm điểm VLU
Trích dẫn APA 7th, mục lục tự động 3 cấp 1., 1.1, 1.1.1.`,
    },
    {
      relativePath: '02_Theories_Frameworks/Criminal_Law.md',
      content: `---
id: law-penal
title: Định tội danh trong Bộ luật Hình sự
category: framework
subjects: [Luật Hình sự]
keywords: [tố tụng hình sự, cấu thành tội phạm]
---
## Cấu thành tội phạm
Mặt khách quan và mặt chủ quan của tội phạm hình sự.`,
    },
  ],
  'AcademicVault'
);

test('retrieves cross-language framework + 1-hop wikilink neighbor and excludes below-threshold unrelated notes', () => {
  const res = retrieveSecondBrainContext(SAMPLE_INDEX, {
    subject: 'Services Marketing',
    topic: 'Evaluating Service Quality and Customer Satisfaction in Supermarkets using SERVQUAL',
    writingLanguage: 'English',
    universityName: 'Trường Đại học Văn Lang',
    mode: 'outline',
  });

  assert.ok(res.matchedNoteIds.includes('fw-servqual'));
  assert.ok(res.matchedNoteIds.includes('method-efa'), 'Expected 1-hop wikilink neighbor method-efa');
  assert.ok(res.matchedNoteIds.includes('uni-vlu'), 'Expected university match uni-vlu');
  assert.equal(res.matchedNoteIds.includes('law-penal'), false, 'Must exclude unrelated Criminal Law note');
});

test('separates non-citable guidance from [OB1] verified citations and rejects non-bibliographic citation_keys', () => {
  const res = retrieveSecondBrainContext(SAMPLE_INDEX, {
    subject: 'Marketing',
    topic: 'Phân tích chất lượng dịch vụ theo SERVQUAL',
    mode: 'section',
    sectionTitle: '2. Cơ sở lý thuyết và Mô hình nghiên cứu',
  });

  assert.equal(detectSectionRole('2. Cơ sở lý thuyết và Mô hình nghiên cứu'), 'literature_review');
  assert.equal(res.verifiedCitations.length, 1);
  assert.ok(res.verifiedCitations[0].includes('Parasuraman'));
  assert.equal(res.promptBlock.includes('fw-servqual-internal-slug'), false);
  assert.ok(res.promptBlock.includes('NEVER cite Obsidian note titles'));
  assert.ok(res.promptBlock.includes('[OB1]'));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test tests/secondBrain/retrievalEngine.test.ts`
Expected: FAIL with module not found `../../src/lib/secondBrain/retrievalEngine.ts`.

- [ ] **Step 3: Implement `src/lib/secondBrain/retrievalEngine.ts`**

Key algorithmic rules:
- **Bilingual Tokenizer & Academic Synonym Expansion:** Normalize both exact lowercase tokens and NFD diacritic-stripped tokens; expand domain phrases across a curated ~45-entry VN↔EN academic map (`chất lượng dịch vụ` ↔ `service quality servqual`, `sự hài lòng` ↔ `customer satisfaction`, `chuỗi cung ứng` ↔ `supply chain`, `ý định mua` ↔ `purchase intention`, `chấp nhận công nghệ` ↔ `technology acceptance tam utaut`, `nguồn nhân lực` ↔ `human resource hrm`, `lợi thế cạnh tranh` ↔ `competitive advantage rbv porter`, `hồi quy` ↔ `regression`, `nhân tố khám phá` ↔ `exploratory factor analysis efa`, etc.).
- **Field-Weighted BM25F (`k1 = 1.2`, `b = 0.75`):** Weights `title + aliases = 4.0`, `keywords + tags = 3.5`, `subjects + universities = 3.0`, `chunk.heading = 2.5`, `chunk.content = 1.0`. Exclude chunks below `MIN_RELEVANCE_SCORE = 1.8` unless `note.id` is in `pinnedNoteIds`, `note.priority >= 10` (with matching `docTypes`/`languages`), or `category === 'university'` matched by normalized university name (`+6.0` boost).
- **1-Hop `[[Wikilink]]` Expansion:** Resolve each top hit's `outgoingLinks` against `note.title`, `note.aliases`, or filename stem (case/diacritic-insensitive); propagate `0.35 * parentNoteMaxScore` to the linked note's best chunk with `viaWikilinkFrom: parentNote.title`.
- **Section-Role Category Multiplier (`mode === 'section'`):**
  - `literature_review`: `framework × 1.45`, `source_pack × 1.4`
  - `methodology`: `method × 1.55`, `framework × 1.15`
  - `findings_analysis`: `method × 1.35`, `exemplar × 1.35`
  - `recommendations`: `exemplar × 1.45`, `playbook × 1.3`
  - `introduction` / `conclusion`: `playbook × 1.35`, `university × 1.25`
- **Bibliographic Validator for `[OB1]..[OBN]`:** A string in `citationKeys` qualifies for `verifiedCitations` ONLY if it contains a 4-digit year `(19|20)\d{2}` and at least 25 characters with an author/institution prefix (rejecting slugs/IDs).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --test tests/secondBrain/retrievalEngine.test.ts`
Expected: PASS (2/2 tests).

- [ ] **Step 5: Commit**

```powershell
git add src/lib/secondBrain/types.ts src/lib/secondBrain/retrievalEngine.ts tests/secondBrain/retrievalEngine.test.ts
git -c user.name="vule160404-max" -c user.email="vule160404@gmail.com" commit -m "feat(second-brain): add bilingual BM25F + 1-hop wikilink academic retrieval engine"
```

---

### Task 3: Curated Academic Starter Obsidian Vault & `.zip` / Folder Bootstrapper

**Files:**
- Create: `src/lib/secondBrain/starterVault.ts`
- Test: `tests/secondBrain/starterVault.test.ts`

**Interfaces:**
- Consumes: `RawVaultFileInput`, `buildSecondBrainIndex` from Task 1; `JSZip`.
- Produces:
  - `STARTER_OBSIDIAN_VAULT_FILES: ReadonlyArray<RawVaultFileInput>` — 12 high-value academic Markdown notes across `00_MOCs/`, `01_Writing_Playbooks/`, `02_Theories_Frameworks/`, `03_Research_Methods/`, `04_University_Rubrics/`, `05_Verified_Sources/`, `06_Distilled_Exemplars/` + 3 Obsidian templates under `_templates/` + `README_VAULT.md`.
  - `buildStarterObsidianVaultZipBlob(): Promise<Blob>`
  - `loadBuiltInStarterSecondBrainIndex(): SecondBrainIndexSnapshot`

- [ ] **Step 1: Write the failing starter vault test in `tests/secondBrain/starterVault.test.ts`**

```typescript
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  STARTER_OBSIDIAN_VAULT_FILES,
  buildStarterObsidianVaultZipBlob,
  loadBuiltInStarterSecondBrainIndex,
} from '../../src/lib/secondBrain/starterVault.ts';

test('starter vault builds clean index across all 6 academic categories and exports valid ZIP', async () => {
  const snap = loadBuiltInStarterSecondBrainIndex();
  assert.ok(snap.noteCount >= 12, `Expected >= 12 indexed notes, got ${snap.noteCount}`);
  const categories = new Set(snap.notes.map((n) => n.category));
  for (const requiredCat of ['moc', 'playbook', 'framework', 'method', 'university', 'source_pack', 'exemplar'] as const) {
    assert.ok(categories.has(requiredCat), `Missing category: ${requiredCat}`);
  }
  // Templates exist in files list for Obsidian users, but are excluded from retrieval index
  assert.ok(STARTER_OBSIDIAN_VAULT_FILES.some((f) => f.relativePath.startsWith('_templates/')));
  assert.equal(snap.notes.some((n) => n.vaultPath.startsWith('_templates/')), false);

  const blob = await buildStarterObsidianVaultZipBlob();
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  assert.ok(zip.file('README_VAULT.md'));
  assert.ok(zip.file('_templates/Template_Khung_Ly_Thuyet.md'));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test tests/secondBrain/starterVault.test.ts`
Expected: FAIL with module not found `../../src/lib/secondBrain/starterVault.ts`.

- [ ] **Step 3: Implement `src/lib/secondBrain/starterVault.ts`**

Author concise, genuinely useful bilingual academic seed notes interconnected via `[[wikilinks]]`:
1. `00_MOCs/MOC_Tong_Quan_Bo_Nao_Hoc_Thuat.md`
2. `01_Writing_Playbooks/Playbook_Tieu_Luan_Khoa_Luan_Viet_Nam.md` (cấu trúc 3 chương / 5 chương, văn phong khách quan, cách viết Thực trạng – Nguyên nhân – Giải pháp đồng bộ)
3. `01_Writing_Playbooks/Playbook_International_Essay_Case_Study_HD.md` (PEEL/MEAL, command verbs, SMART/KPI/Action Plan Markdown tables, fictional case assumption rules)
4. `01_Writing_Playbooks/Playbook_NCKH_Dinh_Luong_IMRaD.md` (cấu trúc bài NCKH, khoảng trống nghiên cứu, biện luận giả thuyết H1..Hn)
5. `02_Theories_Frameworks/Framework_TAM_UTAUT2_Chap_Nhan_Cong_Nghe.md` (Davis 1989; Venkatesh et al. 2003, 2012)
6. `02_Theories_Frameworks/Framework_SERVQUAL_Chat_Luong_Dich_Vu.md` (Parasuraman et al. 1988)
7. `02_Theories_Frameworks/Framework_Quan_Tri_Chien_Luoc_PESTEL_Porter_RBV_SWOT.md` (Porter 1980, 1985; Barney 1991)
8. `02_Theories_Frameworks/Framework_Marketing_STP_7Ps_Consumer_Behavior_TPB.md` (Ajzen 1991; Kotler & Keller)
9. `03_Research_Methods/Method_SPSS_Cronbach_EFA_Tuong_Quan_Hoi_Quy.md` (ngưỡng chuẩn Hair et al., Nunnally & Bernstein, Hoàng Trọng & Chu Nguyễn Mộng Ngọc)
10. `03_Research_Methods/Method_Nghien_Cuu_Dinh_Tinh_Case_Study.md` (Yin 2018; Braun & Clarke 2006 thematic analysis)
11. `04_University_Rubrics/Rubric_RMIT_UK_Aus_Va_Dai_Hoc_Viet_Nam.md` (lưu ý RMIT Harvard, Văn Lang/UEH/NEU APA 7th & chuẩn Bộ GD&ĐT)
12. `05_Verified_Sources/SourcePack_Seminal_Method_And_Business_Citations.md` (danh mục nguồn kinh điển đầy đủ năm, tên tạp chí, NXB thật 100%)
13. `06_Distilled_Exemplars/Exemplar_Bang_Ke_Hoach_Hanh_Dong_SMART_KPI_90_Ngay.md` (khung bảng thực thi 90 ngày + cột KPI/Owner/Risk chuẩn chỉnh)
Plus `_templates/Template_Khung_Ly_Thuyet.md`, `_templates/Template_Phuong_Phap_NCKH.md`, `_templates/Template_Quy_Chuan_Truong.md`, and `README_VAULT.md`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --test tests/secondBrain/starterVault.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/lib/secondBrain/starterVault.ts tests/secondBrain/starterVault.test.ts
git -c user.name="vule160404-max" -c user.email="vule160404@gmail.com" commit -m "feat(second-brain): add curated academic Obsidian starter vault and ZIP generator"
```

---

### Task 4: Local Obsidian Vault Connector (File System Access API + IndexedDB + `.zip` Fallback) & Cloud R2 Endpoint (`/api/second-brain/index`)

**Files:**
- Create: `src/lib/secondBrain/vaultConnector.ts`
- Modify: `server/createApp.ts`
- Create: `api/second-brain/index.ts`
- Test: `tests/secondBrain/vaultConnectorAndApi.test.ts`

**Interfaces:**
- Consumes: `SecondBrainIndexSnapshot`, `RawVaultFileInput`, `buildSecondBrainIndex`, `isIgnoredVaultPath` from Task 1; `STARTER_OBSIDIAN_VAULT_FILES`, `loadBuiltInStarterSecondBrainIndex` from Task 3; `verifyTeamBearerToken`, `getSharedR2Client` in `server/createApp.ts`; `getAdminAuthHeaders` in `src/services/apiClient.ts`.
- Produces:
  - `VaultConnectionState = 'disconnected' | 'connected' | 'needs_permission' | 'cloud_mirror' | 'starter_only'`
  - `validateSecondBrainSnapshotPayload(raw: unknown, maxBytes?: number): { ok: boolean; error?: string; statusCode?: 400 | 413 }`
  - `loadCachedSecondBrainIndex(): SecondBrainIndexSnapshot` (returns saved localStorage/memory snapshot, or built-in starter snapshot if none connected yet so retrieval works out-of-the-box)
  - `saveCachedSecondBrainIndex(snapshot: SecondBrainIndexSnapshot): void`
  - `ingestVaultFromZipBlob(zipData: ArrayBuffer | Uint8Array | Blob, vaultName?: string, prev?: SecondBrainIndexSnapshot | null): Promise<SecondBrainIndexSnapshot>`
  - `ingestVaultFromFileList(files: Array<{ name: string; webkitRelativePath?: string; text: () => Promise<string>; lastModified?: number }>, prev?: SecondBrainIndexSnapshot | null): Promise<SecondBrainIndexSnapshot>`
  - `connectLocalObsidianDirectory(): Promise<{ snapshot: SecondBrainIndexSnapshot; handleName: string }>`
  - `resyncConnectedObsidianDirectory(prev?: SecondBrainIndexSnapshot | null): Promise<{ state: VaultConnectionState; snapshot?: SecondBrainIndexSnapshot }>`
  - `writeStarterFilesToConnectedDirectory(): Promise<{ writtenCount: number }>`
  - `writeMarkdownNoteToConnectedDirectory(relativePath: string, markdownContent: string): Promise<{ savedToDisk: boolean; updatedSnapshot: SecondBrainIndexSnapshot }>`
  - `pushSecondBrainIndexToCloud(snapshot: SecondBrainIndexSnapshot): Promise<{ ok: boolean; error?: string }>`
  - `pullSecondBrainIndexFromCloud(): Promise<{ ok: boolean; snapshot: SecondBrainIndexSnapshot | null; error?: string }>`
  - Backend routes in `server/createApp.ts`:
    - `GET /api/second-brain/index` — requires `verifyTeamBearerToken` (`owner | admin | staff`), reads `second-brain/global-vault-index.json` from Cloudflare R2 (or local `UPLOADS_DIR/.second-brain-index.json` fallback), returns `{ snapshot: SecondBrainIndexSnapshot | null }`.
    - `PUT /api/second-brain/index` — requires `verifyTeamBearerToken` with role `'owner' | 'admin'`, validates `{ snapshot }` schema (`version === 1`, `Array.isArray(notes)`, serialized payload `<= 5_000_000` bytes → `413` if exceeded, `400` if invalid), writes to R2 + local cache, returns `{ ok: true, noteCount, chunkCount, syncedAt }`.

- [ ] **Step 1: Write the failing connector & API tests in `tests/secondBrain/vaultConnectorAndApi.test.ts`**

```typescript
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  ingestVaultFromFileList,
  ingestVaultFromZipBlob,
  validateSecondBrainSnapshotPayload,
} from '../../src/lib/secondBrain/vaultConnector.ts';

test('handles FileList/.zip fallback, incremental hash diffing, and enforces payload schema validation', async () => {
  const zip = new JSZip();
  zip.file('.obsidian/app.json', '{}');
  zip.file('_templates/tpl.md', '# Ignored Template');
  zip.file('02_Theories_Frameworks/RBV.md', '---\nid: fw-rbv\ntitle: Resource-Based View (Barney, 1991)\ncategory: framework\n---\n## VRIO\nValuable, Rare, Inimitable, Organized.');
  const buf = await zip.generateAsync({ type: 'uint8array' });

  const snapFromZip = await ingestVaultFromZipBlob(buf, 'ZipVault');
  assert.equal(snapFromZip.noteCount, 1);
  assert.equal(snapFromZip.notes[0].id, 'fw-rbv');

  const snapFromFileList = await ingestVaultFromFileList(
    [
      {
        name: 'RBV.md',
        webkitRelativePath: 'MyObsidian/02_Theories_Frameworks/RBV.md',
        text: async () => '---\nid: fw-rbv\ntitle: Resource-Based View (Barney, 1991)\ncategory: framework\n---\n## VRIO\nValuable, Rare, Inimitable, Organized.',
      },
    ],
    snapFromZip
  );
  assert.equal(snapFromFileList.vaultName, 'MyObsidian');
  assert.strictEqual(snapFromFileList.notes[0], snapFromZip.notes[0]);

  assert.equal(validateSecondBrainSnapshotPayload(snapFromFileList).ok, true);
  assert.equal(validateSecondBrainSnapshotPayload({ version: 99 }).ok, false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test tests/secondBrain/vaultConnectorAndApi.test.ts`
Expected: FAIL with module not found `../../src/lib/secondBrain/vaultConnector.ts`.

- [ ] **Step 3: Implement `src/lib/secondBrain/vaultConnector.ts`, `server/createApp.ts` routes, and `api/second-brain/index.ts`**

Key implementation details:
- Persist `FileSystemDirectoryHandle` in IndexedDB (`assignmart_second_brain_idb_v1`, store `handles`, key `primary_vault`) wrapped in `typeof indexedDB !== 'undefined'` checks so Node tests and SSR run cleanly.
- Before reading a persisted handle, check `(handle as any).queryPermission({ mode: 'readwrite' })`; if `'prompt'`, return `{ state: 'needs_permission' }` until a user gesture triggers `requestPermission({ mode: 'readwrite' })`.
- `writeMarkdownNoteToConnectedDirectory(relativePath, markdownContent)` sanitizes path traversal (`..` forbidden), creates nested directories (`getDirectoryHandle(seg, { create: true })`) if connected, writes UTF-8 `.md` directly to disk (or updates in-memory/localStorage snapshot + triggers `.md` file download when no local directory handle is connected).
- In `server/createApp.ts`, mount `GET /api/second-brain/index` and `PUT /api/second-brain/index` with `express.json({ limit: '5mb' })`, `verifyTeamBearerToken`, `validateSecondBrainSnapshotPayload`, and R2 `PutObjectCommand` / `GetObjectCommand` on key `second-brain/global-vault-index.json`. Export `api/second-brain/index.ts` re-exporting `../server.js`.

- [ ] **Step 4: Run test & typecheck to verify it passes**

Run: `npx tsx --test tests/secondBrain/vaultConnectorAndApi.test.ts`
Expected: PASS; then run `npx tsc --noEmit` → exit code `0`.

- [ ] **Step 5: Commit**

```powershell
git add src/lib/secondBrain/vaultConnector.ts server/createApp.ts api/second-brain/index.ts tests/secondBrain/vaultConnectorAndApi.test.ts
git -c user.name="vule160404-max" -c user.email="vule160404@gmail.com" commit -m "feat(second-brain): add local File System Access connector, ZIP fallback, and R2 sync API"
```

---

### Task 5: Dynamic Per-Topic & Per-Section Prompt Injection + Paper-to-Obsidian Distiller in `aiWriterClient.ts`

**Files:**
- Modify: `src/components/admin/writer/types.ts`
- Modify: `src/lib/aiWriterClient.ts`
- Test: `tests/secondBrain/writerPromptIntegration.test.ts`

**Interfaces:**
- Consumes: `retrieveSecondBrainContext` from Task 2; `loadCachedSecondBrainIndex` from Task 4; `parseObsidianMarkdownNote` from Task 1.
- Produces:
  - In `src/components/admin/writer/types.ts`:
    - `SessionSecondBrainConfig`: `{ enabled: boolean; pinnedNoteIds: string[]; mutedNoteIds: string[] }`
    - `WriterSession.secondBrain?: SessionSecondBrainConfig`
  - In `src/lib/aiWriterClient.ts`:
    - `resolveSessionSecondBrainMatches(session: WriterSession, mode: 'outline' | 'body', currentSectionCue?: string, customIndex?: SecondBrainIndexSnapshot | null): SecondBrainRetrievalResult`
    - Updated `buildSkillsAndContextSystemPrompt(session, skills, mode, currentSectionCue, customSecondBrainIndex?)` injecting `secondBrainResult.promptBlock` when `session.secondBrain?.enabled !== false` (enabled by default!).
    - Confirm `generateSectionWithAi` and `reviseOrCompleteSectionWithAi` pass `currentSectionCue = `${targetSection.title}\n${targetSection.guidanceNotes || ''}`` into `buildSkillsAndContextSystemPrompt`.
    - `distillSessionToObsidianNoteWithAi(session: WriterSession, profile: AiProviderProfile, targetCategory?: 'exemplar' | 'framework' | 'method' | 'playbook'): Promise<{ suggestedVaultPath: string; markdownContent: string; title: string }>`

- [ ] **Step 1: Write the failing section-aware prompt integration test in `tests/secondBrain/writerPromptIntegration.test.ts`**

```typescript
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSecondBrainIndex } from '../../src/lib/secondBrain/markdownVaultParser.ts';
import { ACADEMIC_FORMAT_PRESETS, type WriterSession } from '../../src/components/admin/writer/types.ts';
import { buildSkillsAndContextSystemPrompt } from '../../src/lib/aiWriterClient.ts';

const TEST_VAULT = buildSecondBrainIndex(
  [
    {
      relativePath: '02_Theories_Frameworks/UTAUT2.md',
      content: `---
id: fw-utaut2
title: Mô hình UTAUT2 trong thương mại điện tử
category: framework
keywords: [chấp nhận công nghệ, ví điện tử, fintech, ý định sử dụng]
citation_keys:
  - "Venkatesh, V., Thong, J. Y., & Xu, X. (2012). Consumer acceptance and use of information technology: Extending the unified theory of acceptance and use of technology. MIS Quarterly, 36(1), 157-178."
---
## Các biến độc lập UTAUT2
Kỳ vọng hiệu quả, Kỳ vọng nỗ lực, Ảnh hưởng xã hội, Điều kiện thuận lợi, Động lực hưởng thụ, Giá trị chi phí, Thói quen.`,
    },
    {
      relativePath: '03_Research_Methods/SPSS_Regression.md',
      content: `---
id: method-spss-reg
title: Quy trình chạy Hồi quy bội và kiểm định VIF trên SPSS
category: method
keywords: [phương pháp nghiên cứu, định lượng, hồi quy tuyến tính, đa cộng tuyến VIF, cỡ mẫu]
---
## Kiểm định đa cộng tuyến và R bình phương hiệu chỉnh
Kiểm tra hệ số phóng đại phương sai VIF < 2 (hoặc < 10) và Durbin-Watson từ 1.5 đến 2.5.`,
    },
  ],
  'TestVault'
);

function makeMockSession(): WriterSession {
  return {
    id: 'sess_1',
    title: 'Đề tài Ví điện tử',
    linkedOrderCode: '',
    subject: 'Thương mại điện tử',
    topic: 'Các yếu tố ảnh hưởng đến ý định sử dụng ví điện tử của sinh viên theo UTAUT2',
    documentType: 'vn_research',
    targetWordCount: 4000,
    citationStyle: 'APA',
    writingLanguage: 'Vietnamese',
    academicTone: 'Chuẩn NCKH',
    instructions: 'Nghiên cứu định lượng khảo sát sinh viên và chạy hồi quy SPSS.',
    rubricNotes: '',
    format: { ...ACADEMIC_FORMAT_PRESETS.APA7.config, runningHeader: '' },
    outline: [],
    contextFiles: [],
    activeSectionId: '',
    viewMode: 'sections',
    secondBrain: { enabled: true, pinnedNoteIds: [], mutedNoteIds: [] },
    historyStack: [],
    historyIndex: -1,
    updatedAt: new Date().toISOString(),
  };
}

test('switches retrieved Obsidian chunks dynamically per outline section role and enforces maxCharsBudget', () => {
  const session = makeMockSession();

  const litPrompt = buildSkillsAndContextSystemPrompt(
    session,
    [],
    'body',
    '2. Cơ sở lý thuyết và Mô hình nghiên cứu UTAUT2',
    TEST_VAULT
  );
  assert.ok(litPrompt.includes('Các biến độc lập UTAUT2'));
  assert.ok(litPrompt.includes('Venkatesh, V., Thong, J. Y., & Xu, X. (2012)'));

  const methodPrompt = buildSkillsAndContextSystemPrompt(
    session,
    [],
    'body',
    '3. Phương pháp nghiên cứu định lượng, cỡ mẫu và mô hình hồi quy SPSS',
    TEST_VAULT
  );
  assert.ok(methodPrompt.includes('Kiểm định đa cộng tuyến'));

  const disabledSession: WriterSession = {
    ...session,
    secondBrain: { enabled: false, pinnedNoteIds: [], mutedNoteIds: [] },
  };
  const disabledPrompt = buildSkillsAndContextSystemPrompt(
    disabledSession,
    [],
    'outline',
    undefined,
    TEST_VAULT
  );
  assert.equal(disabledPrompt.includes('SECOND BRAIN KNOWLEDGE'), false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test tests/secondBrain/writerPromptIntegration.test.ts`
Expected: FAIL (missing 5th argument / missing `SECOND BRAIN KNOWLEDGE` block in `buildSkillsAndContextSystemPrompt`).

- [ ] **Step 3: Implement `SessionSecondBrainConfig`, dynamic prompt injection, and `distillSessionToObsidianNoteWithAi` in `src/components/admin/writer/types.ts` and `src/lib/aiWriterClient.ts`**

Key details:
- In `sanitizeWriterSession` (`src/lib/aiWriterClient.ts`), preserve `secondBrain` (`enabled: session.secondBrain?.enabled !== false`, `pinnedNoteIds`, `mutedNoteIds`).
- In `buildSkillsAndContextSystemPrompt`, call `resolveSessionSecondBrainMatches(session, mode, currentSectionCue, customSecondBrainIndex)`:
  - Extract `universityName` from `session.format?.coverPage?.universityName` + school patterns in `session.instructions` / `session.rubricNotes`.
  - Cap `maxCharsBudget` to `9_000` (`mode === 'outline'`) or `7_500` (`mode === 'body'`).
  - Place `secondBrainResult.promptBlock` immediately after `skillBlock` so global writing style rules + topic-specific Second Brain frameworks/methods/verified citations reinforce each other without conflict.
- Ensure `generateSectionWithAi` and `reviseOrCompleteSectionWithAi` pass `currentSectionCue = `${targetSection.title}\n${targetSection.guidanceNotes || ''}`` into `buildSkillsAndContextSystemPrompt`.
- Implement `distillSessionToObsidianNoteWithAi` prompting the active LLM to distill a completed `WriterSession` into a reusable atomic Obsidian `.md` note with valid YAML frontmatter (`id`, `title`, `category`, `doc_types`, `languages`, `subjects`, `keywords`, `citation_keys`, `status: active`), `[[wikilinks]]`, argumentation skeleton, and Markdown table templates—explicitly stripping student names, student IDs, fictional company filler, and raw copy-pasted paragraphs.

- [ ] **Step 4: Run all Second Brain tests & lint to verify**

Run: `npx tsx --test tests/secondBrain/markdownVaultParser.test.ts tests/secondBrain/retrievalEngine.test.ts tests/secondBrain/starterVault.test.ts tests/secondBrain/vaultConnectorAndApi.test.ts tests/secondBrain/writerPromptIntegration.test.ts`
Expected: PASS across all 5 test suites; then `npm run lint` → exit code `0`.

- [ ] **Step 5: Commit**

```powershell
git add src/components/admin/writer/types.ts src/lib/aiWriterClient.ts tests/secondBrain/writerPromptIntegration.test.ts
git -c user.name="vule160404-max" -c user.email="vule160404@gmail.com" commit -m "feat(second-brain): wire dynamic per-topic and per-section Obsidian retrieval into AI Writer prompts"
```

---

### Task 6: Second Brain Manager Modal, Live Brief Match Inspector & Distill-to-Vault UI

**Files:**
- Create: `src/components/admin/writer/WriterSecondBrainModal.tsx`
- Modify: `src/components/admin/writer/WriterBriefPanel.tsx`
- Modify: `src/components/admin/AiWriterStudioView.tsx`

**Interfaces:**
- Consumes: `vaultConnector.ts` (Task 4), `retrievalEngine.ts` (Task 2), `starterVault.ts` (Task 3), `resolveSessionSecondBrainMatches` & `distillSessionToObsidianNoteWithAi` (Task 5).
- Produces:
  - `WriterSecondBrainModal` (`isOpen`, `onClose`, `session`, `indexSnapshot`, `connectionState`, `onIndexUpdated`, `onUpdateSession`, `onDistillCurrentPaper`, `distilling`, `onToast`)
  - Live match summary strip inside `WriterBriefPanel` showing matched Obsidian note count + top matched note badges for the current `subject`/`topic` + toggle switch (`Bật/Tắt Bộ não Obsidian`) + `"Xem & Ghim kiến thức"` button.
  - Header button `"Bộ não Obsidian (N)"` in `AiWriterStudioView` next to `"Thư viện Skill"`, cloud R2 auto-hydration on mount (`pullSecondBrainIndexFromCloud` if no newer local index), and `WriterActivityPanel` log entry listing exact Obsidian notes injected during outline and section runs.

- [ ] **Step 1: Build `src/components/admin/writer/WriterSecondBrainModal.tsx`**

Implement a clean 3-tab modal matching AssignMart's Oxford Sapphire design system (`#0B2559` / `#12489B` / `border-zinc-200`):
1. **Tab 1 — Kết nối Obsidian & Đồng bộ (`Vault Sync`):**
   - Primary button **"Kết nối Thư mục Obsidian Vault"** (`connectLocalObsidianDirectory()`), **"Đồng bộ lại thay đổi"** (`resyncConnectedObsidianDirectory()`), and re-grant banner when `connectionState === 'needs_permission'`.
   - Fallback **"Nhập thư mục / Tải gói Vault (.ZIP)"** (`ingestVaultFromFileList` / `ingestVaultFromZipBlob`) for browsers without `showDirectoryPicker`.
   - Starter kit actions: **"Ghi cấu trúc Vault mẫu vào thư mục Obsidian"** (`writeStarterFilesToConnectedDirectory()`) and **"Tải Vault mẫu (.ZIP)"** (`buildStarterObsidianVaultZipBlob()`).
   - Cloud R2 sync actions: **"Đẩy chỉ mục lên Cloud R2"** (`pushSecondBrainIndexToCloud`) & **" Tải chỉ mục từ Cloud R2"** (`pullSecondBrainIndexFromCloud`) with last-synced timestamp, note count, and chunk count.
2. **Tab 2 — Kho tri thức & Kiểm tra Khớp Đề Tài (`Topic & Section Match Inspector`):**
   - Category filter pills (`Tất cả`, `Playbook`, `Khung lý thuyết`, `Phương pháp NCKH`, `Quy chuẩn Trường`, `Nguồn chuẩn`, `Mẫu đúc kết`) + instant search bar.
   - Live simulation selector: preview exact retrieved chunks, scores, `[[wikilink]]` graph hops, and `[OB1]..[OBN]` citations for **"Toàn đề tài (Dàn ý)"** OR **any specific section in `session.outline`**.
   - Per-note **"Ghim bắt buộc (Pin)"** and **"Bỏ qua ở bài này (Mute)"** buttons updating `session.secondBrain`.
3. **Tab 3 — Đúc kết Bài viết lưu về Obsidian (`Distill to Vault`):**
   - Choose target category (`06_Distilled_Exemplars`, `02_Theories_Frameworks`, `03_Research_Methods`, `01_Writing_Playbooks`), click **"AI Đúc kết tinh hoa từ bài đang mở"**, preview/edit the generated YAML + Markdown + `[[wikilinks]]`, and click **"Lưu thẳng vào Obsidian Vault"** (`writeMarkdownNoteToConnectedDirectory` + optional auto-push to R2).

- [ ] **Step 2: Integrate live match strip into `WriterBriefPanel.tsx` and wire modal + activity logs in `AiWriterStudioView.tsx`**

- In `WriterBriefPanel.tsx`, compute `useMemo(() => resolveSessionSecondBrainMatches(session, 'outline', undefined, secondBrainIndex), [...])` and render a compact card showing how many Obsidian notes/chunks match the current brief, top 3 matched note titles, an enable/disable toggle, and a button to open `WriterSecondBrainModal` on Tab 2.
- In `AiWriterStudioView.tsx`, hydrate `secondBrainIndex` (`loadCachedSecondBrainIndex()` immediately, then check `resyncConnectedObsidianDirectory()` / `pullSecondBrainIndexFromCloud()`), pass `secondBrainIndex` into outline/section generation, and log `"Bộ não Obsidian: Đã nạp X ghi chú liên quan (...)"` into `pushActivityLog`.

- [ ] **Step 3: Run full test suite, TypeScript/Firestore lint, and production Vite build**

Run:
```powershell
npx tsx --test tests/secondBrain/markdownVaultParser.test.ts tests/secondBrain/retrievalEngine.test.ts tests/secondBrain/starterVault.test.ts tests/secondBrain/vaultConnectorAndApi.test.ts tests/secondBrain/writerPromptIntegration.test.ts; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run build
```
Expected: All unit/integration tests PASS, `npm run lint` exits `0`, `npm run build` exits `0`.

- [ ] **Step 4: Commit**

```powershell
git add src/components/admin/writer/WriterSecondBrainModal.tsx src/components/admin/writer/WriterBriefPanel.tsx src/components/admin/AiWriterStudioView.tsx
git -c user.name="vule160404-max" -c user.email="vule160404@gmail.com" commit -m "feat(second-brain): add Obsidian Second Brain manager modal, live topic match inspector, and distill-to-vault UI"
```
