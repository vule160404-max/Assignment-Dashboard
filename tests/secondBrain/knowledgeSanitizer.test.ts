import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditAndSanitizeDistilledNote,
  isSkillOrientedSecondBrainNote,
} from '../../src/lib/secondBrain/knowledgeSanitizer.ts';
import { isIgnoredVaultPath } from '../../src/lib/secondBrain/markdownVaultParser.ts';

test('auditAndSanitizeDistilledNote flags case-specific residue, order codes, internal app tokens, and weak n.d. sources', () => {
  const polluted = `---
id: 2026-12-24-rmit-am-4092
title: Bài làm cho Nguyễn Minh Khôi (AM-4092)
category: framework
doc_types: [essay]
languages: [Vietnamese]
subjects: [Supply Chain]
keywords: [kraljic]
universities: [RMIT]
priority: 8
status: active
---
## 1. Phân tích ca VietFresh (AM-4092)
Khách hàng MSSV: s3928412. Dữ liệu từ AM_CALC {"mode":"npv","values":[-1000,550,605]}.
Trong bảng GOAL 1 và firstEvidence, giữ giới hạn 23 từ.
Nguồn tham khảo: LogisticsToday Blog (n.d.).`;

  const report = auditAndSanitizeDistilledNote(polluted);
  assert.equal(report.ok, false);
  assert.ok(report.errors.some((e) => e.includes('AM-4092') || e.includes('mã đơn')));
  assert.ok(report.errors.some((e) => e.includes('MSSV') || e.includes('s3928412')));
  assert.ok(report.errors.some((e) => e.includes('AM_CALC') || e.includes('firstEvidence') || e.includes('GOAL 1')));
  assert.ok(report.errors.some((e) => e.includes('n.d.')));
  assert.equal(report.sanitizedMarkdown.includes('AM-4092'), false);
  assert.equal(report.sanitizedMarkdown.includes('AM_CALC'), false);
});

test('auditAndSanitizeDistilledNote accepts clean skill-oriented academic notes and rejects raw single-assignment dumps', () => {
  const cleanSkillNote = `---
id: method-regression-interpretation
title: Kỹ năng Diễn giải Phương trình Hồi quy Tuyến tính Bội
aliases: [Regression Interpretation Skill]
category: method
doc_types: [vn_thesis, vn_research, essay]
languages: [Vietnamese, English, Bilingual]
subjects: [Phương pháp nghiên cứu, Kinh tế lượng]
keywords: [hồi quy, regression, VIF, hệ số beta, diễn giải kết quả]
universities: [ALL]
citation_keys:
  - "Hair, J. F., Black, W. C., Babin, B. J., & Anderson, R. E. (2019). Multivariate Data Analysis (8th ed.). Cengage Learning."
priority: 8
status: active
---
## 1. Quy trình diễn giải từng bước (How-To)
1. Viết phương trình hồi quy chuẩn hóa với ký hiệu biến tổng quát.
2. Kiểm tra điều kiện đa cộng tuyến VIF và giữ cố định các biến còn lại khi diễn giải hệ số tác động biên.
3. Nêu rõ giới hạn suy luận: dữ liệu quan sát chéo chứng minh mối liên hệ tương quan chứ chưa tự động khẳng định quan hệ nhân quả.`;

  const report = auditAndSanitizeDistilledNote(cleanSkillNote);
  assert.equal(report.ok, true);
  assert.equal(report.errors.length, 0);
  assert.equal(isSkillOrientedSecondBrainNote(cleanSkillNote), true);

  assert.equal(isIgnoredVaultPath('_archive/old-note.md'), true);
  assert.equal(isIgnoredVaultPath('07_AssignMart_Office/review-rows.md'), true);
});
