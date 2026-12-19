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
