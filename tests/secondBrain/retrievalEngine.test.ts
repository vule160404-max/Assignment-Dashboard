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
