# Obsidian Second Brain ("Bộ Não Thứ 2") for AssignMart AI Writer Studio — Design Spec

**Date:** 2026-12-19
**Target App:** AssignMart (`https://assignmart.forum` — `AiWriterStudioView`)

## 1. Problem & Objective

Currently, `AiWriterStudioView` injects every enabled `SkillDocument` globally into `buildSkillsAndContextSystemPrompt` (capped at `7,500–9,000` chars per skill). As academic knowledge grows across disciplines (Marketing, SCM/Logistics, Finance, HRM, IT, English Studies, Law), document genres (`essay`, `vn_thesis`, `vn_research`, `vn_report`), research methodologies (SPSS, EFA, Regression, PLS-SEM, Qualitative), and university-specific rubrics (RMIT, Văn Lang, UEH, NEU, UK/Aus), a flat global skill list either overflows context limits or pollutes prompts with unrelated frameworks.

**Objective:** Connect an **Obsidian Vault ("Bộ não thứ 2")** directly to AssignMart Web so that:
1. Knowledge for theses, scientific research (`NCKH`), essays, frameworks, methodologies, university rubrics, and verified bibliographies is authored and linked naturally inside Obsidian (`.md` + YAML frontmatter + `#tags` + `[[wikilinks]]`).
2. When writing any topic in AI Writer Studio, the web app dynamically retrieves **only the relevant atomic notes & H2 sections** for:
   - **Phase A (Outline Design):** Genre playbooks, university rubric rules, and matching theoretical/methodological frameworks.
   - **Phase B (Per-Section Drafting):** Section-specific knowledge (e.g., Literature Review pulls seminal framework theories & citations; Methodology pulls SPSS/sampling protocols; Recommendations pulls action-plan/KPI table blueprints).
3. Two-way flow: completed papers or new findings on the web can be distilled into clean atomic Markdown notes and written directly back into the local Obsidian Vault.

---

## 2. System Architecture

```mermaid
flowchart LR
  subgraph LocalPC["Máy cá nhân (Obsidian Desktop)"]
    Vault["Obsidian Vault (.md + YAML + [[wikilinks]])"]
  end

  subgraph Browser["AssignMart Web (Chrome / Edge - IndexedDB)"]
    FSA["File System Access API (readwrite handle) + ZIP/Folder Fallback"]
    Parser["Markdown + YAML + H2 Chunker (SHA-256 diff)"]
    Engine["Hybrid Academic Retriever (BM25F + VN/EN Synonyms + 1-Hop [[Wikilink]])"]
    UI["WriterSecondBrainModal + Brief Match Inspector"]
    Studio["AiWriterStudioView (Outline & Per-Section Prompts)"]
  end

  subgraph Cloud["AssignMart Backend (Vercel + Cloudflare R2)"]
    API["/api/second-brain/index (Team Bearer Auth)"]
    R2["Cloudflare R2: second-brain/global-vault-index.json"]
  end

  Vault <-->|"Đọc .md / Ghi note đúc kết"| FSA
  FSA --> Parser
  Parser --> Engine
  Parser <-->|"Đồng bộ đa thiết bị"| API
  API <--> R2
  UI <--> Engine
  Engine -->|"Top-K Chunks theo Đề tài & Từng Mục"| Studio
```

### Why Dual-Transport (File System Access API + Cloud R2 Index Mirror)?
- **Zero Mixed-Content / Zero Plugin Setup on Desktop:** `https://assignmart.forum` runs over HTTPS. Browser `window.showDirectoryPicker({ mode: 'readwrite' })` reads and writes local Obsidian `.md` files directly from HTTPS pages in Chrome/Edge with persisted IndexedDB handles—no localhost SSL certificates or background daemons required.
- **Cross-Browser & Cross-Device Continuity:** `<input webkitdirectory>` / `.zip` import works on Safari/Firefox, while `GET/PUT /api/second-brain/index` mirrors the parsed index JSON onto Cloudflare R2 (`second-brain/global-vault-index.json`), avoiding Firestore's 1 MiB document ceiling and requiring zero changes to `firestore.rules`.

---

## 3. Obsidian Vault Folder Taxonomy & Frontmatter Schema

### Standard Folder Structure
- `00_MOCs/` — Maps of Content linking notes by major/discipline.
- `01_Writing_Playbooks/` — Structural & rhetorical playbooks (`vn_thesis`, `vn_research`, `vn_report`, `essay`, PEEL/MEAL, Literature Review, Discussion).
- `02_Theories_Frameworks/` — Academic models (TAM, UTAUT2, TPB, SERVQUAL, RBV, Porter's 5 Forces, PESTEL, SWOT/TOWS, 4Ps/7Ps, Kotter/Lewin...) with seminal citations and required tables.
- `03_Research_Methods/` — Quantitative & qualitative methods (Cronbach's Alpha, EFA, Pearson, Multiple Regression, PLS-SEM, Case Study, Interview coding).
- `04_University_Rubrics/` — School-specific formatting, citation, and grading traps (RMIT, Văn Lang, UEH, NEU, FTU, BUV, UK/Aus HD rubrics).
- `05_Verified_Sources/` — Curated authentic bibliographic packs (verified DOIs, textbooks, GSO/World Bank reports) grouped by subject.
- `06_Distilled_Exemplars/` — Distilled argumentation blueprints & table templates extracted from completed A+/HD papers (zero verbatim student paragraphs).
- `_templates/` — Obsidian note templates (excluded from retrieval indexing).

### Note YAML Frontmatter Contract
```yaml
---
id: fw-servqual
title: Mô hình chất lượng dịch vụ SERVQUAL (Parasuraman et al., 1988)
aliases: [SERVQUAL, Service Quality 5 Gaps, RATER]
category: framework # playbook | framework | method | university | source_pack | exemplar
doc_types: [vn_thesis, vn_research, essay, vn_report]
languages: [Vietnamese, English, Bilingual]
subjects: [Marketing, Quản trị dịch vụ, Quản trị kinh doanh, Hospitality]
keywords: [chất lượng dịch vụ, sự hài lòng khách hàng, 5 khoảng cách, RATER, độ tin cậy]
universities: [ALL]
citation_keys:
  - "Parasuraman, A., Zeithaml, V. A., & Berry, L. L. (1988). SERVQUAL: A multiple-item scale for measuring consumer perceptions of service quality. Journal of Retailing, 64(1), 12-40."
priority: 7 # 1..10 (10 = always pinned when doc_type/language matches)
status: active # active | draft | archived
---
```
*Graceful Fallback:* Notes without YAML frontmatter are still indexed: `title` defaults to H1 or filename, `category` is inferred from parent folder name (`02_Theories_Frameworks` → `framework`), `status` defaults to `active`, and `#tags` / `[[wikilinks]]` are extracted from body text.

---

## 4. Contextual Retrieval & Prompt Injection Rules

1. **Exclusion & Safety Rules:**
   - Ignore `.obsidian/`, `.trash/`, `.git/`, `_templates/`, and notes with `status: draft | archived`.
   - Strip Obsidian comments (`%%...%%`) and Dataview/Templater code blocks (` ```dataview `, `<%* ... %>`) before indexing or prompt injection.
   - **Zero Internal Filename Citation Leakage:** System prompt explicitly forbids citing Obsidian note IDs, filenames, or playbook titles in in-text citations or `References`. Only verified academic entries inside `citation_keys` / `source_pack` (`[OB1]..[OBN]`) may be cited as scholarly sources.
2. **Scoring Pipeline (`retrieveSecondBrainContext`):**
   - **Hard/Soft Filters:** `mutedNoteIds` excluded; `pinnedNoteIds` forced to top; `priority === 10` core notes auto-included if `doc_types` & `languages` match.
   - **Field-Weighted BM25F + Bilingual Academic Expansion:** Tokenizes Vietnamese (diacritic-folded + exact) and English terms, expands across a curated VN↔EN academic synonym map, and scores chunks (`title/aliases × 4.0`, `keywords/tags × 3.5`, `subjects/universities × 3.0`, `heading × 2.5`, `body × 1.0`).
   - **University Exact-Match Boost:** `+6.0` boost when a `university` note matches the school detected in `session.instructions`, `session.rubricNotes`, or `session.format.coverPage.universityName`.
   - **1-Hop `[[Wikilink]]` Graph Boost:** Linked neighbor notes of top-scoring hits receive `+0.35 × parentScore` so coupled framework + methodology + source notes are retrieved together.
   - **Section-Role Routing (`mode === 'section'`):** Classifies target outline section (`intro`, `lit_review`, `methodology`, `analysis`, `recommendations`, `conclusion`) and applies a `1.4×` multiplier to matching categories while capping injected output to `maxCharsBudget` (`9,000` chars for `outline`, `7,500` chars for `section`).
