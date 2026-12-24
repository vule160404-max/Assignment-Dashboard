import { deliveryStatus } from '../../src/lib/dispatchRoom/manuscriptReview';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWorkOrderFromPromptAndFiles } from '../../src/lib/dispatchRoom/chiefDispatcher';
import { createMissionFromInput, runMissionPipeline } from '../../src/lib/dispatchRoom/orchestrator';
import { createSessionFromWorkOrder } from '../../src/lib/dispatchRoom/specialistWorkers';
import { DEFAULT_AI_SETTINGS, type WriterOutlineSection, type WriterSession } from '../../src/components/admin/writer/types';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';
import type {
  DispatchBlackboard,
  DispatchWorkOrder,
  EvidenceRecord,
  MissionBlueprint,
  ReviewFinding,
} from '../../src/lib/dispatchRoom/types';
import {
  applyApprovedPendingRevision,
  applyFindingRevision,
  buildReviewMatrix,
  createManuscriptVersion,
  detectSignificantChanges,
  diffManuscriptVersions,
  fingerprintSession,
  runIndependentReview,
  runReviewRevisionLoop,
} from '../../src/lib/dispatchRoom/independentReview';

const NOW = '2026-12-21T10:00:00.000Z';
const FILLER =
  'Regional depots coordinated weekly handovers and recorded each step of the process clearly for the visiting committee.';

function filler(times = 3): string {
  return Array.from({ length: times }, () => FILLER).join(' ');
}

function makeApi(overrides: Partial<DispatchApi> = {}): DispatchApi {
  return {
    profile: DEFAULT_AI_SETTINGS.profiles.openai,
    researchProfile: DEFAULT_AI_SETTINGS.profiles.perplexity,
    skills: [],
    callAi: async () => '',
    researchSources: async () => '',
    generateOutline: async () => [],
    generateSection: async () => '',
    calibrateWordCount: async () => ({ adjusted: false, beforeBodyWords: 0, afterBodyWords: 0 }),
    auditPaper: async () => ({ issues: [] }),
    patchSection: async () => ({ applied: false, content: '', fixedCount: 0 }),
    analyzeIntegrity: async () => ({
      overallAiPercent: 0,
      overallSimilarityPercent: 0,
      totalWords: 0,
      sentences: [],
    }),
    buildDocx: async () => ({
      fileName: 'draft.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      dataUrl: 'data:application/octet-stream;base64,UEsDBBQ=',
      sizeBytes: 12,
    }),
    formatRawDocx: async () => ({ fileName: 'x.docx', mimeType: '', dataUrl: '', sizeBytes: 1, auditNotes: [] }),
    formatPlainTextToDocx: async () => ({ fileName: 'x.docx', mimeType: '', dataUrl: '', sizeBytes: 1, auditNotes: [] }),
    distillNote: async () => ({ title: '', suggestedVaultPath: '', markdownContent: '' }),
    ...overrides,
  };
}

function makeOrder(criteria: string[]): DispatchWorkOrder {
  const order = buildWorkOrderFromPromptAndFiles({
    prompt: 'Write a 60-word English academic report using Harvard citations.',
    uploadedFiles: [],
  });
  order.writingLanguage = 'English';
  order.targetWordCount = 60;
  order.blueprint = {
    ...(order.blueprint as MissionBlueprint | undefined),
    academicTitle: 'Organisational change report',
    narrowedTopic: 'Organisational change',
    researchQuestion: 'How does organisational change affect regional depots?',
    hypotheses: [],
    writingLanguage: 'English',
    targetWordCount: 60,
    citationStyle: 'Harvard',
    briefConstraints: {
      forbidStatisticalTableScreenshots: false,
      requireEditableMarkdownTables: false,
      requiredVisualizationsCount: 0,
      requireQuestionnaireAppendix: false,
      forbidUnsolicitedTemplates: false,
      requireReadableVariableNames: false,
      specialRules: [],
    },
    sectionsPrescribed: true,
    dataStrategy: 'none' as const,
    scholarlySearchQueries: [],
    delegatedTickets: {},
    analyzedByLlm: false,
    wordRange: { min: 10, max: 400 },
    wordPolicy: { kind: 'recommended', noOverLimitPenalty: true, exclusions: [] },
    rubricCriteria: criteria,
    rubricLocations: criteria.map((criterion, i) => ({
      criterion,
      fileName: 'brief.pdf',
      page: 2,
      line: 10 + i,
    })),
    exactSections: [
      {
        id: 'intro',
        title: '1. Introduction',
        headingLevel: 'h1',
        targetWords: 40,
        mandatoryElements: [],
        rubricCriteria: criteria.length ? [criteria[0]] : [],
      },
      { id: 'discussion', title: '2. Discussion', headingLevel: 'h1', targetWords: 40, mandatoryElements: [] },
    ],
    rationaleSummary: 'SECRET_RATIONALE_DO_NOT_SHOW_REVIEWER',
  };
  return order;
}

function makeSession(
  order: DispatchWorkOrder,
  sections: Array<{ id: string; title: string; content: string; guidanceNotes?: string }>
): WriterSession {
  const session = createSessionFromWorkOrder(order, {
    uploadedFiles: [],
    contextFiles: [],
    obsidianContextBlock: '',
    matchedNotes: [],
    exports: [],
  });
  session.outline = sections.map((section, index): WriterOutlineSection => ({
    id: section.id,
    order: index + 1,
    title: section.title,
    headingLevel: 'h1',
    targetWords: 40,
    guidanceNotes: section.guidanceNotes ?? '',
    content: section.content,
    status: 'completed',
  }));
  return session;
}

test('rubric matrix records every criterion verbatim with location, evidence, owner, closure condition and no automatic academic pass', async () => {
  const criteria = [
    'D1: Evaluate long-term impacts of organisational change. (20%)',
    'P1: Compare drivers for change.',
  ];
  const order = makeOrder(criteria);
  const session = makeSession(order, [
    {
      id: 'sec_intro',
      title: '1. Introduction',
      content:
        'First paragraph introduces the organisational change question for the report.\n\nSecond paragraph explains why the question matters for regional depots.',
    },
    { id: 'sec_discussion', title: '2. Discussion', content: filler(3) },
  ]);

  const matrix = buildReviewMatrix(order, session);
  assert.equal(matrix.length, 2);
  const [d1, p1] = matrix;
  assert.equal(d1.kind, 'official');
  assert.equal(d1.code, 'D1');
  assert.equal(d1.criterion, criteria[0]);
  assert.match(d1.weight ?? '', /20%/);
  assert.match(d1.origin ?? '', /brief\.pdf/);
  assert.match(d1.origin ?? '', /trang 2/);
  assert.equal(d1.sectionId, 'sec_intro');
  assert.match(d1.locationLabel, /1\. Introduction/);
  assert.match(d1.locationLabel, /đoạn 1/);
  assert.match(d1.evidence, /First paragraph introduces/);
  assert.ok(d1.gap.length > 0);
  assert.equal(d1.owner, 'author+ai');
  assert.ok(d1.closureCondition.length > 20);
  assert.equal(d1.hasSection, true);
  assert.equal(d1.academicallyMet, 'not_assessed');

  assert.equal(p1.hasSection, false);
  assert.match(p1.gap, /Chưa gán/);
  assert.equal(p1.status, 'missing_section');
  assert.equal(p1.academicallyMet, 'not_assessed');

  const review = await runIndependentReview({
    order,
    session,
    versionId: 'v1',
    round: 1,
    now: () => NOW,
  });
  assert.equal(review.reviewer, 'deterministic');
  assert.equal(review.hasOfficialRubric, true);
  assert.match(review.rubricNotice, /không quy thành điểm/i);
  assert.equal(review.criteriaMatrix.length, 2);
  const unassigned = review.findings.find((finding) => finding.rule === 'unassigned_criterion');
  assert.ok(unassigned, 'unassigned rubric criterion must become a correction slip');
  assert.equal(unassigned?.criterion, criteria[1]);
  for (const finding of review.findings) {
    assert.ok(finding.location.sectionTitle.trim().length > 0, `finding ${finding.id} needs a location`);
    assert.ok(finding.closureCondition.trim().length > 10, `finding ${finding.id} needs a closure condition`);
    assert.ok(finding.fixInstruction.trim().length > 0);
    assert.ok(finding.whyItLosesMarks.trim().length > 0);
    assert.equal(finding.status, 'open');
  }
});

test('without an official rubric the review shows internal critique questions, never invented criteria or scores', async () => {
  const order = makeOrder([]);
  const session = makeSession(order, [
    { id: 'sec_intro', title: '1. Introduction', content: filler(3) },
    { id: 'sec_discussion', title: '2. Discussion', content: filler(3) },
  ]);
  const review = await runIndependentReview({
    order,
    session,
    versionId: 'v1',
    round: 1,
    now: () => NOW,
  });
  assert.equal(review.hasOfficialRubric, false);
  assert.match(review.rubricNotice, /Chưa có rubric chính thức/);
  assert.match(review.rubricNotice, /không quy thành điểm/i);
  assert.ok(review.criteriaMatrix.length >= 5);
  assert.ok(
    review.criteriaMatrix.every(
      (row) => row.kind === 'internal_question' && row.weight === undefined && row.academicallyMet === 'not_assessed'
    )
  );
  assert.ok(review.criteriaMatrix.some((row) => /Câu hỏi và đóng góp/.test(row.criterion)));
});

test('independent reviewer output is validated: exact quote, known criterion and closure condition are mandatory', async () => {
  const criteria = ['D1: Evaluate long-term impacts of organisational change.'];
  const order = makeOrder(criteria);
  const p1 =
    'First paragraph explains that phased training reduced disruption across regional offices during the first quarter of the pilot programme.';
  const p2 =
    'Second paragraph states that staffing turnover limited the rollout and recommends a staged extension for the remaining regional offices.';
  const session = makeSession(order, [
    {
      id: 'sec_1',
      title: '2. Discussion',
      content: `${p1}\n\n${p2}`,
      guidanceNotes: `${criteria[0]}\nSECRET_WRITER_EXPECTATION_DO_NOT_SHOW_REVIEWER`,
    },
  ]);
  const valid = {
    criterion: criteria[0],
    severity: 'major',
    sectionId: 'sec_1',
    paragraphIndex: 2,
    quote: 'staffing turnover limited the rollout',
    problem: 'Đoạn 2 chưa nêu bằng chứng cho tuyên bố về đóng góp dài hạn.',
    whyItLosesMarks: 'Tiêu chí D1 yêu cầu đánh giá hệ quả dài hạn nhưng đoạn chỉ nêu hạn chế ngắn hạn.',
    fixInstruction: 'Bổ sung một câu đánh giá hệ quả dài hạn gắn với bằng chứng trong đoạn.',
    closureCondition: 'Đoạn 2 nêu rõ hệ quả dài hạn và nguồn tương ứng; người phản biện đọc lại xác nhận.',
    owner: 'author+ai',
    requiresAuthorApproval: false,
  };
  const badQuote = { ...valid, paragraphIndex: 1, quote: 'câu này không có trong đoạn văn' };
  const invented = { ...valid, criterion: 'D9: Invented criterion not in rubric' };
  const noClosure = { ...valid, quote: 'phased training reduced disruption', closureCondition: '   ' };
  let captured = '';
  const review = await runIndependentReview({
    order,
    session,
    versionId: 'v1',
    round: 1,
    now: () => NOW,
    callReviewer: async ({ systemPrompt, userPrompt }) => {
      captured = `${systemPrompt}\n${userPrompt}`;
      return JSON.stringify({ findings: [valid, badQuote, invented, noClosure], closureDecisions: [] });
    },
  });
  assert.equal(review.reviewer, 'ai_assisted');
  const independentFindings = review.findings.filter(
    (finding) => finding.verification === 'independent_rereview'
  );
  assert.equal(independentFindings.length, 1);
  const accepted = independentFindings[0];
  assert.ok(review.findings.some((finding) => finding.rule === 'missing_section'));
  assert.equal(accepted.criterion, criteria[0]);
  assert.equal(accepted.criterionCode, 'D1');
  assert.equal(accepted.location.paragraphIndex, 2);
  assert.equal(accepted.location.quote, 'staffing turnover limited the rollout');
  assert.equal(accepted.verification, 'independent_rereview');
  assert.equal(accepted.status, 'open');
  assert.match(review.notes.join(' '), /loại 3/i);
  assert.match(captured, /D1: Evaluate long-term impacts of organisational change\./);
  assert.match(captured, /staffing turnover limited the rollout/);
  assert.doesNotMatch(captured, /SECRET_WRITER_EXPECTATION_DO_NOT_SHOW_REVIEWER/);
  assert.doesNotMatch(captured, /SECRET_RATIONALE_DO_NOT_SHOW_REVIEWER/);
});

test('closure requires changed text plus fresh verification evidence; a model claim alone never closes a slip', async () => {
  const criteria = ['D1: Evaluate long-term impacts of organisational change.'];
  const order = makeOrder(criteria);
  const p1 =
    'First paragraph explains that phased training reduced disruption across regional offices during the first quarter of the pilot programme.';
  const p2 =
    'Second paragraph states that staffing turnover limited the rollout and recommends a staged extension for the remaining regional offices.';
  const session = makeSession(order, [
    { id: 'sec_1', title: '2. Discussion', content: `${p1}\n\n${p2}`, guidanceNotes: criteria[0] },
  ]);
  const initialFinding = {
    criterion: criteria[0],
    severity: 'major',
    sectionId: 'sec_1',
    paragraphIndex: 2,
    quote: 'staffing turnover limited the rollout',
    problem: 'Đoạn 2 chưa nêu bằng chứng cho tuyên bố về đóng góp dài hạn.',
    whyItLosesMarks: 'Tiêu chí D1 yêu cầu đánh giá hệ quả dài hạn.',
    fixInstruction: 'Bổ sung một câu đánh giá hệ quả dài hạn.',
    closureCondition: 'Đoạn 2 nêu rõ hệ quả dài hạn và được người phản biện đọc lại xác nhận.',
    owner: 'author+ai',
    requiresAuthorApproval: false,
  };
  const round1 = await runIndependentReview({
    order,
    session,
    versionId: 'v1',
    round: 1,
    now: () => NOW,
    callReviewer: async () => JSON.stringify({ findings: [initialFinding], closureDecisions: [] }),
  });
  const finding = round1.findings.find(
    (item) => item.verification === 'independent_rereview'
  )!;
  assert.ok(finding);
  assert.equal(finding.status, 'open');

  const claimOnly = await runIndependentReview({
    order,
    session,
    versionId: 'v2',
    round: 2,
    previousFindings: round1.findings,
    now: () => NOW,
    callReviewer: async () => 'Đã sửa xong theo góp ý.',
  });
  assert.equal(claimOnly.reviewer, 'deterministic');
  assert.equal(claimOnly.findings.find((item) => item.id === finding.id)?.status, 'open');
  assert.match(claimOnly.notes.join(' '), /không trả về JSON hợp lệ/i);

  const unchanged = await runIndependentReview({
    order,
    session,
    versionId: 'v3',
    round: 3,
    previousFindings: claimOnly.findings,
    now: () => NOW,
    callReviewer: async () =>
      JSON.stringify({
        findings: [],
        closureDecisions: [{ id: finding.id, closed: true, evidenceQuote: 'staffing turnover limited the rollout' }],
      }),
  });
  assert.equal(unchanged.findings.find((item) => item.id === finding.id)?.status, 'open');
  assert.match(unchanged.notes.join(' '), /chưa thay đổi/i);

  const revisedSession = makeSession(order, [
    {
      id: 'sec_1',
      title: '2. Discussion',
      content: `${p1}\n\n${p2} The revised paragraph evaluates long-term effects and explains how staffing turnover may slow expansion after the pilot.`,
      guidanceNotes: criteria[0],
    },
  ]);
  const closed = await runIndependentReview({
    order,
    session: revisedSession,
    versionId: 'v4',
    round: 4,
    previousFindings: unchanged.findings,
    now: () => NOW,
    callReviewer: async () =>
      JSON.stringify({
        findings: [],
        closureDecisions: [{ id: finding.id, closed: true, evidenceQuote: 'evaluates long-term effects' }],
      }),
  });
  const closedFinding = closed.findings.find((item) => item.id === finding.id);
  assert.equal(closedFinding?.status, 'closed');
  assert.equal(closedFinding?.closedInVersionId, 'v4');
  assert.match(closedFinding?.closedEvidence ?? '', /evaluates long-term effects/);
  assert.match(closed.notes.join(' '), /Đã đóng/i);
});

test('deterministic slips close only after the audited text actually fixes the finding', async () => {
  const order = makeOrder([]);
  const shortSession = makeSession(order, [{ id: 'sec_intro', title: '1. Introduction', content: filler(3) }]);
  const round1 = await runIndependentReview({
    order,
    session: shortSession,
    versionId: 'v1',
    round: 1,
    now: () => NOW,
  });
  const missing = round1.findings.find((item) => item.rule === 'missing_section');
  assert.ok(missing, 'missing required section must produce a correction slip');
  assert.match(missing?.closureCondition ?? '', /2\. Discussion/);
  assert.equal(missing?.location.sectionTitle, '2. Discussion');

  const stillMissing = await runIndependentReview({
    order,
    session: shortSession,
    versionId: 'v2',
    round: 2,
    previousFindings: round1.findings,
    now: () => NOW,
    callReviewer: async () =>
      JSON.stringify({
        findings: [],
        closureDecisions: [{ id: missing!.id, closed: true, evidenceQuote: 'đã bổ sung mục' }],
      }),
  });
  assert.equal(stillMissing.findings.find((item) => item.id === missing!.id)?.status, 'open');

  const completeSession = makeSession(order, [
    { id: 'sec_intro', title: '1. Introduction', content: filler(3) },
    { id: 'sec_discussion', title: '2. Discussion', content: filler(3) },
  ]);
  const fixed = await runIndependentReview({
    order,
    session: completeSession,
    versionId: 'v3',
    round: 3,
    previousFindings: stillMissing.findings,
    now: () => NOW,
  });
  const closed = fixed.findings.find((item) => item.id === missing!.id);
  assert.equal(closed?.status, 'closed');
  assert.equal(closed?.closedInVersionId, 'v3');
  assert.ok(fixed.openCritical + fixed.openMajor + fixed.openMinor === 0);

  const emptySectionSession = makeSession(order, [
    { id: 'sec_intro', title: '1. Introduction', content: filler(3) },
    { id: 'sec_discussion', title: '2. Discussion', content: '   ' },
  ]);
  const emptyRound = await runIndependentReview({
    order,
    session: emptySectionSession,
    versionId: 'v0',
    round: 1,
    now: () => NOW,
  });
  const emptySlip = emptyRound.findings.find((item) => item.rule === 'thin_section');
  assert.ok(emptySlip, 'a present heading with empty content must still get a correction slip');
  assert.match(emptySlip?.problem ?? '', /nội dung đang trống/);
});

test('significant changes (numbers, sources, hypotheses, certainty) are detected and blocked until the author approves', async () => {
  const numberChange = detectSignificantChanges(
    'Revenue increased by 12% after the training programme (Smith, 2020).',
    'Revenue increased by 15% after the training programme (Smith, 2020).'
  );
  assert.equal(numberChange.major, true);
  assert.ok(numberChange.kinds.includes('number'));
  assert.ok(
    detectSignificantChanges(
      'Training improved retention (Smith, 2020).',
      'Training improved retention (Jones, 2021).'
    ).kinds.includes('source')
  );
  assert.ok(
    detectSignificantChanges(
      'H1: Training reduces staff turnover.',
      'H1: Training increases staff turnover.'
    ).kinds.includes('hypothesis')
  );
  assert.ok(
    detectSignificantChanges(
      'The policy may improve retention across depots.',
      'The policy proves retention improvement across depots.'
    ).kinds.includes('certainty')
  );
  assert.equal(detectSignificantChanges('The same sentence.', '  The   same sentence. ').major, false);

  const criterion = 'D1: Evaluate long-term impacts of organisational change.';
  const order = makeOrder([criterion]);
  const before = 'Revenue increased by 12% after the training programme (Smith, 2020).';
  const replacement = 'Revenue increased by 15% after the training programme (Smith, 2020).';
  const session = makeSession(order, [
    { id: 'sec_1', title: '2. Discussion', content: `${before}\n\n${filler(2)}`, guidanceNotes: criterion },
  ]);
  const v1 = createManuscriptVersion(session, 'writer_draft', 1, NOW);
  const finding: ReviewFinding = {
    id: 'RF-1-1',
    criterion,
    criterionCode: 'D1',
    severity: 'major',
    location: { sectionId: 'sec_1', sectionTitle: '2. Discussion', paragraphIndex: 1, quote: before },
    problem: 'Câu mở đầu nêu con số nhưng chưa được đối chiếu.',
    whyItLosesMarks: 'Số liệu sai làm mất điểm bằng chứng.',
    fixInstruction: 'Sửa số liệu cho khớp bảng và giữ nguyên nguồn.',
    closureCondition: 'Số trong đoạn 1 khớp bảng và được tác giả duyệt.',
    owner: 'author+ai',
    requiresAuthorApproval: false,
    verification: 'independent_rereview',
    dedupeKey: 'ai:test:1',
    status: 'open',
    beforeText: before,
    createdAt: NOW,
  };

  const blocked = applyFindingRevision({
    order,
    session,
    finding,
    replacementText: replacement,
    versions: [v1],
    currentVersionId: v1.id,
    approval: null,
    now: () => NOW,
  });
  assert.equal(blocked.applied, false);
  assert.equal(blocked.reason, 'requires_author_approval');
  assert.ok(blocked.pendingRevision);
  assert.equal(blocked.pendingRevision?.baseVersionId, v1.id);
  assert.ok(blocked.significantChanges.includes('number'));
  assert.equal(blocked.session.outline[0].content, session.outline[0].content);
  assert.equal(blocked.diffEntry?.change, 'changed');
  assert.equal(blocked.diffEntry?.before, before);
  assert.equal(blocked.diffEntry?.after, replacement);

  const stale = applyFindingRevision({
    order,
    session,
    finding,
    replacementText: replacement,
    versions: [v1],
    currentVersionId: v1.id,
    approval: { approvedBy: 'author', versionId: 'old_version', findingId: finding.id, approvedAt: NOW },
    now: () => NOW,
  });
  assert.equal(stale.applied, false);
  assert.equal(stale.reason, 'stale_approval');

  for (const pending of [
    { ...blocked.pendingRevision!, baseVersionId: 'absent' },
    { ...blocked.pendingRevision!, findingId: 'another_ticket' },
  ]) {
    const refused = applyApprovedPendingRevision({order,session,versions:[v1],pending,finding});
    assert.equal(refused.reason,'stale_approval');
    assert.equal(refused.applied,false);
  }
  const applied = applyApprovedPendingRevision({
    order,
    session,
    versions: [v1],
    pending: blocked.pendingRevision!,
    finding,
    now: () => NOW,
  });
  assert.equal(applied.applied, true);
  assert.ok(applied.version);
  assert.notEqual(applied.version?.id, v1.id);
  assert.equal(applied.session.outline[0].content.split(/\n{2,}/)[0].trim(), replacement);
  assert.ok(applied.approval);
  assert.deepEqual(applied.approval?.kinds, applied.significantChanges);
  assert.equal(applied.approval?.versionId, v1.id);

  const driftedSession: WriterSession = {
    ...session,
    outline: session.outline.map((section) => ({
      ...section,
      content: `${section.content}\n\nMột đoạn mới được thêm sau khi tác giả duyệt.`,
    })),
  };
  const drifted = applyApprovedPendingRevision({
    order,
    session: driftedSession,
    versions: [v1],
    pending: blocked.pendingRevision!,
    finding,
    now: () => NOW,
  });
  assert.equal(drifted.applied, false);
  assert.equal(drifted.reason, 'stale_approval');

  const diff = diffManuscriptVersions(v1, applied.version!);
  assert.equal(diff.significant, true);
  assert.equal(diff.entries.length, 1);
  assert.equal(diff.entries[0].change, 'changed');
  assert.ok(diff.entries[0].significantChanges.includes('number'));
  assert.equal(diff.entries[0].before, before);
  assert.equal(diff.entries[0].after, replacement);
});

test('review revision loop stops at budget and keeps the best version instead of the worse latest attempt', async () => {
  const criterion = 'D1: Evaluate long-term impacts of organisational change.';
  const order = makeOrder([criterion]);
  const oldP1 =
    'The first paragraph describes the regional rollout and its early results for the visiting committee.';
  const p2 =
    'The second paragraph evaluates how staffing turnover limited the rollout across regional offices during the pilot programme.';
  const session = makeSession(order, [
    { id: 'sec_1', title: '2. Discussion', content: `${oldP1}\n\n${p2}`, guidanceNotes: criterion },
  ]);
  const v1 = createManuscriptVersion(session, 'writer_draft', 1, NOW);
  const newP1 =
    'The first paragraph now adds a limitation about staffing turnover for reviewers and keeps the regional rollout description.';
  const firstPayload = {
    criterion,
    severity: 'minor',
    sectionId: 'sec_1',
    paragraphIndex: 1,
    quote: 'describes the regional rollout',
    problem: 'Đoạn 1 chưa nêu giới hạn của phạm vi nghiên cứu.',
    whyItLosesMarks: 'Tiêu chí D1 đòi hỏi đánh giá hệ quả dài hạn nên đoạn mô tả đơn thuần chưa đủ.',
    fixInstruction: 'Bổ sung một câu nêu giới hạn của phạm vi nghiên cứu.',
    closureCondition: 'Đoạn 1 nêu rõ giới hạn của phạm vi nghiên cứu và được người phản biện đọc lại xác nhận.',
    owner: 'author+ai',
    requiresAuthorApproval: false,
  };
  let calls = 0;
  const callReviewer = async () => {
    calls += 1;
    if (calls === 1) return JSON.stringify({ findings: [firstPayload], closureDecisions: [] });
    if (calls === 2) {
      return JSON.stringify({
        findings: [
          {
            criterion,
            severity: 'critical',
            sectionId: 'sec_1',
            paragraphIndex: 2,
            quote: 'staffing turnover limited the rollout',
            problem: 'Đoạn 2 dùng số liệu chưa được kiểm chứng.',
            whyItLosesMarks: 'Lỗi nghiêm trọng làm mất điểm bằng chứng.',
            fixInstruction: 'Đối chiếu số liệu với bảng nguồn.',
            closureCondition: 'Đoạn 2 khớp bảng nguồn và được tác giả duyệt.',
            owner: 'author+ai',
            requiresAuthorApproval: true,
          },
        ],
        closureDecisions: [{ id: 'RF-1-1', closed: true, evidenceQuote: 'adds a limitation about staffing turnover' }],
      });
    }
    return JSON.stringify({
      findings: [],
      closureDecisions: [{ id: 'RF-1-1', closed: true, evidenceQuote: 'adds a limitation about staffing turnover' }],
    });
  };
  const proposeFix = async (finding: ReviewFinding) => {
    if (finding.location.paragraphIndex === 1 && finding.status === 'open') return newP1;
    return null;
  };

  const result = await runReviewRevisionLoop({
    order,
    session,
    versions: [v1],
    maxRounds: 1,
    callReviewer,
    proposeFix,
    approveMajorChange: async () => true,
    now: () => NOW,
  });
  assert.equal(result.stoppedReason, 'budget_exhausted');
  assert.equal(result.rounds.length, 2);
  assert.equal(result.rounds[1].budget.roundsUsed, 1);
  assert.equal(result.rounds[1].budget.exhausted, true);
  assert.equal(result.versions.length, 2);
  const firstFinding = result.rounds[1].findings.find((finding) => finding.id === 'RF-1-1');
  assert.equal(firstFinding?.status, 'closed');
  assert.equal(firstFinding?.closedInVersionId, result.versions[1].id);
  assert.match(firstFinding?.closedEvidence ?? '', /adds a limitation/);
  const critical = result.rounds[1].findings.find((finding) => finding.severity === 'critical');
  assert.equal(critical?.status, 'open');
  assert.equal(result.bestVersionId, v1.id);
  assert.equal(result.rolledBack, true);
  assert.equal(result.session.outline[0].content, session.outline[0].content);
  assert.equal(fingerprintSession(result.session), v1.fingerprint);
  assert.equal(calls, 2, 'budget must stop before asking the model for another round');
});

test('after two rounds without progress the loop stops, keeps the best version and hands back to the author', async () => {
  const criterion = 'D1: Evaluate long-term impacts of organisational change.';
  const order = makeOrder([criterion]);
  const oldP1 =
    'The first paragraph describes the regional rollout and its early results for the visiting committee.';
  const oldP2 =
    'The second paragraph evaluates how staffing turnover limited the rollout across regional offices during the pilot programme.';
  const session = makeSession(order, [
    { id: 'sec_1', title: '2. Discussion', content: `${oldP1}\n\n${oldP2}`, guidanceNotes: criterion },
  ]);
  const v1 = createManuscriptVersion(session, 'writer_draft', 1, NOW);
  const newP1 =
    'The first paragraph adds a limitation about staffing turnover for reviewers and keeps the regional rollout description.';
  const newP2 =
    'The second paragraph explains the staffing pattern across regional offices and adds context for the pilot programme.';
  const findingA = {
    criterion,
    severity: 'major',
    sectionId: 'sec_1',
    paragraphIndex: 1,
    quote: 'describes the regional rollout',
    problem: 'Vấn đề A chưa được giải quyết trong đoạn 1.',
    whyItLosesMarks: 'Tiêu chí D1 chưa được đáp ứng trọn vẹn.',
    fixInstruction: 'Bổ sung giới hạn phạm vi.',
    closureCondition: 'Đoạn 1 nêu rõ giới hạn phạm vi và được kiểm tra lại.',
    owner: 'author+ai',
    requiresAuthorApproval: false,
  };
  const findingB = {
    criterion,
    severity: 'major',
    sectionId: 'sec_1',
    paragraphIndex: 2,
    quote: 'staffing turnover limited the rollout',
    problem: 'Vấn đề B chưa được giải quyết trong đoạn 2.',
    whyItLosesMarks: 'Thiếu đối chiếu hệ quả dài hạn.',
    fixInstruction: 'Bổ sung đối chiếu hệ quả dài hạn.',
    closureCondition: 'Đoạn 2 đối chiếu hệ quả dài hạn và được kiểm tra lại.',
    owner: 'author+ai',
    requiresAuthorApproval: false,
  };
  let calls = 0;
  const callReviewer = async () => {
    calls += 1;
    if (calls === 1) return JSON.stringify({ findings: [findingA], closureDecisions: [] });
    if (calls === 2) return JSON.stringify({ findings: [findingB], closureDecisions: [] });
    return JSON.stringify({ findings: [], closureDecisions: [] });
  };
  const proposeFix = async (finding: ReviewFinding) => {
    if (finding.location.paragraphIndex === 1) return newP1;
    if (finding.location.paragraphIndex === 2) return newP2;
    return null;
  };
  const result = await runReviewRevisionLoop({
    order,
    session,
    versions: [v1],
    maxRounds: 3,
    callReviewer,
    proposeFix,
    approveMajorChange: async () => true,
    now: () => NOW,
  });
  assert.equal(result.stoppedReason, 'no_progress');
  assert.equal(result.rounds.length, 3);
  assert.equal(result.rounds[2].budget.roundsUsed, 2);
  assert.equal(result.rounds[2].budget.exhausted, false);
  assert.equal(result.bestVersionId, v1.id);
  assert.equal(result.rolledBack, true);
  assert.equal(result.session.outline[0].content, session.outline[0].content);
  assert.equal(calls, 3);
});

test('orchestrator snapshots versions and closes deterministic review slips only after the audited text changes', async () => {
  const records: EvidenceRecord[] = [
    {
      id: 'k',
      authors: ['John P. Kotter'],
      year: 2012,
      title: 'Leading Change',
      abstractSnippet:
        'Managers coordinate cross-functional workshops to align handover routines across regional depots.',
    },
  ];
  const fillerP =
    'Regional depots coordinated weekly handovers and recorded each step of the process clearly for the visiting committee.';
  const oldP2 =
    'Managers reported that retention improved substantially after the new training programme (Smith, 2020).';
  const newP2 =
    'Managers coordinated cross-functional workshops to align handover routines across regional depots (Kotter, 2012).';
  const mission = createMissionFromInput({
    prompt: 'Write a 60-word English report on organizational change using Harvard citations.',
    uploadedFiles: [],
  });
  mission.status = 'ready_to_dispatch';
  mission.readiness = { ...mission.readiness, ready: true, blockingReasons: [], questions: [] };
  mission.workOrder.writingLanguage = 'English';
  mission.workOrder.blueprint = {
    ...(mission.workOrder.blueprint as MissionBlueprint | undefined),
    academicTitle: 'Organisational change report',
    narrowedTopic: 'Organisational change',
    researchQuestion: 'How does organisational change affect regional depots?',
    hypotheses: [],
    writingLanguage: 'English',
    targetWordCount: 60,
    citationStyle: 'Harvard',
    briefConstraints: {
      forbidStatisticalTableScreenshots: false,
      requireEditableMarkdownTables: false,
      requiredVisualizationsCount: 0,
      requireQuestionnaireAppendix: false,
      forbidUnsolicitedTemplates: false,
      requireReadableVariableNames: false,
      specialRules: [],
    },
    wordRange: { min: 10, max: 400 },
    wordPolicy: { kind: 'recommended', noOverLimitPenalty: true, exclusions: [] },
    dataStrategy: 'none' as const,
    scholarlySearchQueries: [],
    delegatedTickets: {},
    analyzedByLlm: false,
    sectionsPrescribed: false,
    exactSections: [],
    rubricCriteria: [],
    rationaleSummary: '',
  };
  mission.workOrder.estimatedWaves = [['rubric_auditor']];
  const session = createSessionFromWorkOrder(mission.workOrder, {
    uploadedFiles: [],
    contextFiles: [],
    obsidianContextBlock: '',
    matchedNotes: [],
    exports: [],
  });
  session.outline = [
    {
      id: 'sec_1',
      order: 1,
      title: '1. Findings',
      headingLevel: 'h1',
      targetWords: 60,
      guidanceNotes: '',
      content: `${fillerP} ${fillerP} ${fillerP}\n\n${oldP2}`,
      status: 'completed',
    },
    {
      id: 'refs',
      order: 2,
      title: 'References',
      headingLevel: 'h1',
      targetWords: 0,
      guidanceNotes: '',
      content: 'Kotter, J. P. 2012. Leading Change. Boston: Harvard Business Review Press.',
      status: 'completed',
    },
  ];
  mission.blackboard = {
    uploadedFiles: [],
    contextFiles: [],
    obsidianContextBlock: '',
    matchedNotes: [],
    exports: [],
    writerSession: session,
    outlineSections: session.outline,
    sourceBundle: {
      formattedSourcesBlock: 'Kotter, J. P. (2012). Leading Change.',
      sourceCount: 1,
      verifiedUrlCount: 0,
      obsidianCitationsUsed: [],
      perplexityUsed: false,
      summaryHeadline: '1 record',
      records,
    },
  } as DispatchBlackboard;
  const api = makeApi({
    patchSection: async () => ({
      applied: true,
      fixedCount: 1,
      content: `${fillerP} ${fillerP} ${fillerP}\n\n${newP2}`,
    }),
  });
  const done = await runMissionPipeline(mission, { api });
  const review = done.blackboard.independentReview;
  assert.ok(review, 'pipeline must record an independent review');
  assert.equal(review.reviewer, 'deterministic');
  assert.ok(review.round >= 2);
  const claimSlip = review.findings.find((finding) => finding.rule === 'unresolved_claim');
  assert.ok(claimSlip, 'unresolved claim must be recorded as a correction slip');
  assert.equal(claimSlip?.status, 'closed');
  assert.equal(claimSlip?.closedInVersionId, done.blackboard.manuscriptVersions?.[1]?.id);
  const versions = done.blackboard.manuscriptVersions ?? [];
  assert.equal(versions.length, 2);
  assert.deepEqual(versions.map((version) => version.source), ['writer_draft', 'auditor_patch']);
  assert.notEqual(versions[0].fingerprint, versions[1].fingerprint);
  const diff = diffManuscriptVersions(versions[0], versions[1]);
  assert.equal(diff.entries.length, 1);
  assert.match(diff.entries[0].before, /Smith, 2020/);
  assert.match(diff.entries[0].after, /Kotter, 2012/);
  assert.ok(diff.entries[0].significantChanges.includes('source'));
  for (const finding of review.findings) {
    assert.ok(finding.location.sectionTitle.length > 0);
    assert.ok(finding.closureCondition.length > 10);
  }
});

test('delivery card renders the independent review matrix, correction slip, before/after and approval controls', async () => {
  const criteria = ['D1: Evaluate long-term impacts of organisational change.'];
  const order = makeOrder(criteria);
  const p1 =
    'The first paragraph describes the regional rollout and its early results for the visiting committee.';
  const p2 = filler(2);
  const session = makeSession(order, [
    { id: 'sec_1', title: '2. Discussion', content: `${p1}\n\n${p2}`, guidanceNotes: criteria[0] },
  ]);
  const v1 = createManuscriptVersion(session, 'writer_draft', 1, NOW);
  const review = await runIndependentReview({
    order,
    session,
    versionId: v1.id,
    round: 1,
    now: () => NOW,
    callReviewer: async () =>
      JSON.stringify({
        findings: [
          {
            criterion: criteria[0],
            severity: 'major',
            sectionId: 'sec_1',
            paragraphIndex: 1,
            quote: 'describes the regional rollout',
            problem: 'Đoạn 1 mới chỉ mô tả, chưa đánh giá hệ quả dài hạn.',
            whyItLosesMarks: 'Tiêu chí D1 yêu cầu đánh giá hệ quả dài hạn.',
            fixInstruction: 'Bổ sung một câu đánh giá hệ quả dài hạn kèm bằng chứng.',
            closureCondition: 'Đoạn 1 nêu rõ hệ quả dài hạn và được người phản biện đọc lại xác nhận.',
            owner: 'author+ai',
            requiresAuthorApproval: false,
          },
        ],
        closureDecisions: [],
      }),
  });
  const version2 = createManuscriptVersion(
    {
      ...session,
      outline: session.outline.map((section) => ({
        ...section,
        content: `${p1} The revised paragraph adds a long-term evaluation for the committee.\n\n${p2}`,
      })),
    },
    'ai_revision',
    2,
    NOW
  );
  const finding = review.findings[0];
  const mission = createMissionFromInput({
    prompt: 'Write a report on change management',
    uploadedFiles: [],
  });
  mission.workOrder.playbookId = 'full_research_dag';
  mission.blackboard.writerSession = session;
  mission.blackboard.manuscriptVersions = [v1, version2];
  mission.blackboard.independentReview = {
    ...review,
    bestVersionId: version2.id,
    bestVersionReason: 'Bản 2 được chọn để minh họa.',
  };
  mission.blackboard.pendingRevisions = [
    {
      findingId: finding.id,
      baseVersionId: version2.id,
      proposedText: `${p1} The revised paragraph adds a long-term evaluation for the committee.`,
      paragraphIndex: 1,
      sectionId: 'sec_1',
      significantChanges: ['certainty'],
      createdAt: NOW,
    },
  ];
  mission.blackboard.reviewApprovals = [];

  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { DeliveryDeskCard } = await import('../../src/components/admin/dispatchRoom/DispatchMessageCards');
  const html = renderToStaticMarkup(
    createElement(DeliveryDeskCard, {
      mission,
      onOpenAiWriter: () => {},
      onOpenDataLab: () => {},
      onRunReview: () => {},
      onRunAutoRevision: () => {},
      onApprovePending: () => {},
      onRejectPending: () => {},
    })
  );
  assert.match(html, /Phản biện độc lập/);
  assert.match(html, /Phiếu sửa/);
  assert.match(html, /D1: Evaluate long-term impacts of organisational change\./);
  assert.match(html, /Điều kiện đóng/);
  assert.match(html, /So sánh trước\/sau/);
  assert.match(html, /Duyệt &amp; áp dụng|Duyệt & áp dụng/);
  assert.match(html, /Chạy phản biện độc lập/);
  assert.match(html, /Chưa đánh giá|chưa đánh giá/);
  assert.match(html, /Đoạn 1 mới chỉ mô tả/);
  assert.match(html, /describes the regional rollout/);
  assert.doesNotMatch(html, /High Distinction|đạt HD/i);
});

test('audit a stable version once against the supplied rubric, require located evidence per criterion',async()=>{
 const criterion='T1.1: Explain regional change (4)';
 const order=makeOrder([criterion]);
 order.estimatedWaves=[['rubric_auditor']];
 const s=makeSession(order,[{id:'a',title:'1. Introduction',content:filler(2)},{id:'b',title:'2. Discussion',content:filler(2)}]);
 for (const mode of ['empty','wrong','valid','omitted','invalid']) {
  const mission=createMissionFromInput({prompt:order.rawPrompt});
  mission.status='ready_to_dispatch';mission.readiness={...mission.readiness,ready:true,questions:[],blockingReasons:[]};mission.workOrder=order;mission.blackboard.writerSession=s;
  let calls=0;
  const api=makeApi({callAi:async args=>{
    calls++;assert.equal(args.role,'rubric_auditor');
    assert.ok(args.userPrompt.includes(criterion));
    const coverage=mode==='omitted'?[]:[{criterion,sectionId:mode==='wrong'?'b':'a',paragraphIndex:1,quote:'Regional depots coordinated weekly handovers',reason:'The change and its impact are explained in the example.'}];
    return mode==='empty'?'{}':JSON.stringify({findings:mode==='invalid'?[{criterion,sectionId:'b'}]:[],closureDecisions:[],coverage});
  }});
  const done=await runMissionPipeline(mission,{api});
  assert.equal(calls,1);assert.equal(done.blackboard.manuscriptVersions?.length,1);
  const review=done.blackboard.independentReview!;
  assert.equal(review.criteriaMatrix[0].academicallyMet,'not_assessed');
  assert.equal(review.coverageComplete,mode==='valid',mode);
  if(mode!=='valid')assert.equal(deliveryStatus(done).state,'blocked');
  if(mode==='valid') assert.match(review.criteriaMatrix[0].evidence,/Regional depots/);
 }
});

test('large rubric is reviewed section by section with quotes bound to the real paragraphs',async()=>{
  const criteria=Array.from({length:6},(_,i)=>`T${i<3?1:2}.${i%3+1}: Effect ${i}`);
  const order=makeOrder(criteria);
  order.blueprint!.exactSections[0].rubricCriteria=criteria.slice(0,3);
  order.blueprint!.exactSections[1].rubricCriteria=criteria.slice(3);
  const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'Town office changes.\n\n'+filler(1)},{id:'b',title:'2. Discussion',content:'Depot inventory.\n\n'+filler(1)}]);
  const inputs:string[]=[];
  const review=await runIndependentReview({order,session,versionId:'v2',round:1,callReviewer:async({userPrompt})=>{
    inputs.push(userPrompt);
    const sectionId=userPrompt.includes('Town office')?'a':'b';
    return JSON.stringify({coverage:criteria.filter(c=>userPrompt.includes(c)).map(criterion=>({criterion,sectionId,paragraphIndex:1,quote:'Regional depots coordinated weekly handovers',reason:'A concrete example of coordinated handover.'})),findings:[],closureDecisions:[]});
  }});
  assert.equal(inputs.length,2);
  assert.ok(inputs.every(x=>!x.includes('Town office')||!x.includes('Depot inventory')));
  assert.equal(review.coverageComplete,true);
  assert.ok(review.criteriaMatrix.every(c=>c.locationLabel.endsWith('đoạn 2')));
  for(const row of review.criteriaMatrix) assert.match(row.closureCondition,/Đoạn 2\b/u);
});

test('short review codes must identify a unique rubric row and an exact excerpt in its own section', async () => {
  const criteria = Array.from({length:6}, (_,i) => `T${i<3?1:2}.${i%3+1}: Effect ${i} (4)`);
  const order = makeOrder(criteria);
  order.blueprint!.exactSections[0].rubricCriteria=criteria.slice(0,3);
  order.blueprint!.exactSections[1].rubricCriteria=criteria.slice(3);
  const session = makeSession(order,[{id:'a',title:'1. Introduction',content:filler(1)},{id:'b',title:'2. Discussion',content:filler(1)}]);
  for (const mode of ['valid','fabricated','missing','wrong-code','duplicate','partial']) {
    let calls=0;
    const r=await runIndependentReview({order,session,versionId:'v1',round:1,callReviewer:async()=>{
      const offset=3*calls++;
      const coverage=criteria.slice(offset,offset+3).map(c=>({criterion:c.split(':')[0],paragraphIndex:1,quote:'Regional depots coordinated weekly handovers',reason:'The handover is a specific example of coordination.'}));
      if(offset===0){
        if(mode==='fabricated') coverage[0].quote='A sentence that is absent.';
        if(mode==='missing') coverage.pop();
        if(mode==='wrong-code') coverage[0].criterion='T2.1';
        if(mode==='duplicate') coverage[0]=coverage[1];
        if(mode==='partial') return '{';
      }
      return JSON.stringify({coverage,findings:[],closureDecisions:[]});
    }});
    assert.equal(r.coverageComplete,mode==='valid',mode);
    assert.ok(r.criteriaMatrix.slice(3).every(row=>row.evidence.includes('Regional depots')));
  }
});

test('an unresolved gap reported only in coverage must block a clean review',async()=>{
 const criterion='T1.1: Explain the handover (4)';
 const order=makeOrder([criterion]);
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:filler(2)}]);
 const review=await runIndependentReview({order,session,versionId:'v',round:1,callReviewer:async()=>JSON.stringify({coverage:[{criterion,sectionId:'a',paragraphIndex:1,quote:'Regional depots coordinated weekly handovers',reason:'The specific impact is not clearly explained.',verdict:'gap'}],findings:[],closureDecisions:[]})});
 assert.ok(review.openMajor>0 || review.coverageComplete===false);
});

test('a compact review can select a numbered sentence and identify a gap without rewriting the evidence',async()=>{
 const criterion='T1.1: Explain the handover (4)';
 const order=makeOrder([criterion]);
 order.rawPrompt='Case study: Example\nOur depots have two teams that work different shifts.\nRole\nAnalyse the change.';
 order.blueprint!.exactSections[0].mandatoryElements=['Explain who signs after each shift.'];
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'Regional depots coordinated weekly handovers. No supervisor was named.'}]);
 let prompt='';
 const review=await runIndependentReview({order,session,versionId:'v',round:1,callReviewer:async args=>{prompt=args.userPrompt;return JSON.stringify({checks:{'T1.1':{ref:'1.2',verdict:'gap',reason:'There is no owner to sign off.',repair:'Name the supervisor who signs each shift.'}}})}});
 assert.match(prompt,/two teams/);assert.match(prompt,/who signs/);
 assert.equal(review.findings.filter(f=>f.severity==='major' && f.criterion===criterion).length,1);assert.equal(review.criteriaMatrix[0].evidence,'No supervisor was named.');assert.equal(review.findings.find(f=>f.severity==='major' && f.criterion===criterion)?.location.quote,'No supervisor was named.');
});

test('a review that cites only benefits cannot also certify risks without a discussion in that section',async()=>{
 const criterion='T1.1: Suitability, risks and benefits (4)';
 const order=makeOrder([criterion]);
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'The proposed schedule will help teams collaborate and coordinate. The benefits include faster deliveries and fewer lost items.'}]);
 const review=await runIndependentReview({order,session,versionId:'v',round:1,callReviewer:async()=>JSON.stringify({checks:{'T1.1':{ref:'1.2',verdict:'supported',reason:'Risks and benefits are identified.',repair:''}}})});
 assert.equal(review.coverageComplete,false);
});

test('a numbered goal is a single evidence line and the reviewer must justify every verdict',async()=>{
 const criterion='T1.1: State a goal (4)';
 const order=makeOrder([criterion]);
 const text='1. **Reduce waste by 20% within one year.**';
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:text}]);
 let prompt='';
 const review=await runIndependentReview({order,session,versionId:'v',round:1,callReviewer:async args=>{
   prompt=args.systemPrompt;
   return JSON.stringify({checks:{'T1.1':{ref:'1.1',verdict:'supported',reason:'The goal sets a defined waste reduction and deadline.'}}});
 }});
 assert.equal(review.criteriaMatrix[0].evidence,text);
 assert.match(prompt,/nonempty reason/i);
});

test('an absent case attribute is distinct from missing analysis in a verdict',async()=>{
 const criterion='T4.2: Evaluate position power and personal power (5)';
 const order=makeOrder([criterion]);
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'The use of position power is excessive, while personal power is missing.'}]);
 for(const [reason,valid] of [['The answer correctly identifies position power as overused and personal power as missing.',true],['The analysis is missing a specific application to the case.',false],['The answer identifies personal power as missing but evidence is missing.',false]] as const){
 const review=await runIndependentReview({order,session,versionId:'v',round:1,callReviewer:async()=>JSON.stringify({checks:{'T4.2':{ref:'1.1',verdict:'supported',reason}}})});
 assert.equal(review.coverageComplete,valid,reason);
 }
});

test('prose evidence keeps adjacent sentences for requirements spanning several responsibilities',async()=>{
 const criterion='T3.3: two practical methods with decision rights, task responsibility and follow-up (10)';
 const order=makeOrder([criterion]);
 const text='The first method is delegation. The manager approves purchases. Staff share receipts and Finance reviews the log weekly.';
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:text}]);
 const review=await runIndependentReview({order,session,versionId:'v',round:1,callReviewer:async()=>JSON.stringify({checks:{'T3.3':{ref:'1.1',verdict:'supported',reason:'Staff share receipts and Finance reviews the log weekly.'}}})});
 assert.equal(review.criteriaMatrix[0].evidence,text);
});

test('a supported description of unclear authority in the case is different from unclear analysis',async()=>{
  const criterion='T1.1: Identify two decision problems (5)';
  const order=makeOrder([criterion]);
  order.rawPrompt='Case study: Example\nSupervisors do not know who can approve orders. One voice dominates every meeting.\nRole\nAnalyse the case.';
  const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'Dominant speakers control discussions and unclear decision rights create bottlenecks.\n\n'+filler(2)}]);
  for (const [reason,expected] of [
    ['The case shows dominant speakers control discussions and unclear decision rights create bottlenecks.',true],
    ['The case highlights dominant speakers controlling discussions and unclear decision rights causing bottlenecks.',true],
    ['The case shows dominant speakers control discussions but the analysis is unclear.',false],
    ['The case shows unclear decision rights but a second problem is missing.',false],
    ['The answer leaves unclear decision rights and does not explain the impact.',false],
  ] as const) {
    const result=await runIndependentReview({order,session,versionId:'v',round:1,callReviewer:async()=>JSON.stringify({checks:{'T1.1':{ref:'1.1',verdict:'supported',reason,repair:''}}})});
    assert.equal(result.coverageComplete,expected,reason+' '+result.notes.join(' '));
  }
});

test('read numbered methods and complete action rows without losing the owner or outcome',async()=>{
 const order=makeOrder(['T1.1: methods, task responsibility and follow-up (5)']);
 const method='**Method 1: record decisions.** The director approves orders. Buyers execute orders. Finance reviews expenses monthly.';
 const row='| Director | Days 1-20 run weekly checks. Days 21-60 train staff. | Fewer customer complaints. |';
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:method+'\n\n| Owner | When | Outcome |\n|---|---|---|\n'+row}]);
 let prompt='';
 await runIndependentReview({order,session,versionId:'v',round:1,callReviewer:async args=>{prompt=args.userPrompt;return '{}'}});
 assert.ok(prompt.includes('[1.1] '+method),prompt);
 assert.ok(prompt.includes('[2.2] '+row),prompt);
});

test('explicit short heading instructions allow mapped task titles but never unrelated, missing or misnumbered tasks',async()=>{
 const criterion='T1.1: Identify primary causes (5)';
 const order=makeOrder([criterion]);
 order.rawPrompt='Use short headings that follow the five tasks.';
 order.blueprint!.exactSections[0].title='1. Analyse decisions and explain the causes of delays.';
 for (const [title,notes,expected] of [['1. Decisions',criterion,false],['3. Decisions',criterion,true],['1. Workload',criterion,true],['1. Decisions','',true],['',criterion,true]] as const) {
  const session=makeSession(order,[{id:'a',title,guidanceNotes:notes,content:filler(2)},{id:'b',title:'2. Discussion',content:filler(2)}]);
  const r=await runIndependentReview({order,session,versionId:'v',round:1});
  assert.equal(r.findings.some(f=>f.rule==='missing_section'),expected,title);
 }
});

test('reviewer cannot silently replace a gap with another verdict for the same criterion',async()=>{
 const order=makeOrder(['T1.1: Practical issues (5)']);
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:filler(2)}]);
 const raw='{"checks":{"T1.1":{"ref":"1.1","verdict":"gap","reason":"The depot has no clear ownership of tasks and follow-up.","repair":"Assign an owner"},"T1.1":{"ref":"1.1","verdict":"supported","reason":"The depot explicitly recorded weekly handovers and explained all steps.","repair":""}}}';
 const r=await runIndependentReview({order,session,versionId:'v',round:1,callReviewer:async()=>raw});
 assert.equal(r.coverageComplete,false);
});

test('check both written and numeric headcounts and accept undated course citations with matching references',async()=>{
 const {reviewManuscript}=await import('../../src/lib/dispatchRoom/manuscriptReview');
 const order=makeOrder([]);
 order.rawPrompt='Case study: Orchid\nOrchid expanded from 4 shops to 22 shops with 420 employees.\nPlease acknowledge sources.';
 order.blueprint!.exactSections[0].mandatoryElements=['Begin with a two-sentence introduction covering company facts.'];
 for (const [initial,author,wrongSize,uncited] of [['four','Chen',false,false],['five','Chen',true,false],['4','Smith',false,true],['fourteen','Smith',true,true]] as const) {
  const session=makeSession(order,[{id:'a',title:'1. Introduction',content:`Orchid expanded from ${initial} shops to 22 shops. It employs 420 employees. ${filler()} (Chen, n.d.-b, Chapter 4, Planning).`},{id:'b',title:'2. Discussion',content:filler()},{id:'ref',title:'References',content:`${author}, J. (n.d.-b). Management course. Chapter 4.`}]);
  const {blockers}=reviewManuscript(order,session);
  assert.equal(blockers.some(s=>s.includes('quy mô')),wrongSize,blockers.join(' '));
  assert.equal(blockers.some(s=>s.includes('ghi nguồn')),uncited,blockers.join(' '));
 }
});

test('inline bibliography counts for matching undated citations but never cites itself',async()=>{
 const {reviewManuscript}=await import('../../src/lib/dispatchRoom/manuscriptReview');
 const order=makeOrder([]);order.rawPrompt='Please acknowledge sources.';
 for (const [citation,needsCitation] of [['(Chen, n.d.-a, Chapter 3)',false],['(Chen, n.d.-b, Chapter 3)',true],['',true]] as const) {
  const session=makeSession(order,[{id:'a',title:'1. Introduction',content:filler(2)+citation},{id:'b',title:'2. Discussion',content:filler(2)+'\n\n## References\n\nChen, J. (n.d.-a). Theory (Chen, n.d.-a, Chapter 3).'}]);
  const {blockers}=reviewManuscript(order,session);
  assert.equal(blockers.some(s=>s.includes('ghi nguồn')),needsCitation,blockers.join(' '));
 }
});

test('a rubric recheck closes only the indicated finding on fresh, supported evidence',async()=>{
 const order=makeOrder(['T1.1: Assign a decision maker (4)']);
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'A department should evaluate the complaint each week.'}]);
 const first=await runIndependentReview({order,session,round:1,versionId:'v1',callReviewer:async()=>JSON.stringify({checks:{'T1.1':{ref:'1.1',verdict:'gap',reason:'The person who decides on remedies is not identified.',repair:'Assign one manager to approve a remedy.'}}})});
 const issue=first.findings.find(f=>f.verification==='independent_rereview')!;
 assert.ok(issue);
 const revised='The customer service manager approves an appropriate remedy each week.';
 for (const [text,resolves,reason,expected] of [
  [revised,issue.id,'The service manager explicitly approves remedies for incoming complaints each week.',true],
  [session.outline[0].content,issue.id,'The service manager explicitly approves remedies for incoming complaints each week.',false],
  [revised,'other','The service manager explicitly approves remedies for incoming complaints each week.',false],
  [revised,issue.id,'The manager is mentioned but the decision maker is missing.',false],
  [revised,'','The service manager explicitly approves remedies for incoming complaints each week.',false],
 ] as const){
  let prompt='';
  const review=await runIndependentReview({order,session:{...session,outline:[{...session.outline[0],content:text}]},round:2,versionId:'v2',previousFindings:first.findings,callReviewer:async args=>{prompt=args.userPrompt;return JSON.stringify({coverage:[{criterion:'T1.1',sectionId:'a',paragraphIndex:1,quote:text,reason,verdict:reason.includes('missing')?'gap':'supported'}],findings:[],closureDecisions:[{id:resolves,closed:true,evidenceQuote:text}]})}});
  assert.equal(review.findings.find(f=>f.id===issue.id)?.status,expected?'closed':'open',reason+' '+review.notes.join(' '));
  assert.ok(prompt.includes(issue.id) && prompt.includes(issue.closureCondition));
 }
});

test('a claim about two staff actions needs distinct textual evidence for both with their effects',async()=>{
 const criterion='T4.4: two justified actions addressing motivation, trust and retention (6)';
 const order=makeOrder([criterion]);
 const theory='Situational leadership can adapt to experience and to skill levels.';
 const one='Supervisors agree fair shifts with staff to build trust and reduce departures.';
 const two='Managers offer coaching to motivate staff and help them stay.';
 for(const [parts,refs,expected] of [
  [[theory],['1.1'],false],[[one,two],['1.1'],false],[[one,two],['1.1','1.1'],false],
  [[one,two],['1.1','9.9'],false],[[one,one],['1.1','2.1'],false],
  [[one,theory],['1.1','2.1'],false],[[one,two],['1.1','2.1'],true],
  [[`First, ${one} Second, ${two}`],['1.1','1.2'],true],
 ] as const){
  const session=makeSession(order,[{id:'a',title:'1. Introduction',content:parts.join('\n\n')}]);
  const r=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async()=>JSON.stringify({checks:{'T4.4':{ref:refs[0],actionRefs:refs,verdict:'supported',reason:'Managers offer two actions to motivate staff, increase trust and retain experienced employees.',repair:''}}})});
  assert.equal(r.coverageComplete,expected,JSON.stringify({parts,refs,notes:r.notes}));
  if(expected)assert.match(r.criteriaMatrix[0].evidence,/coaching/);
 }
});

test('two references inside one numbered action cannot substitute for the second action',async()=>{
 const order=makeOrder(['T4.4: two justified actions addressing motivation, trust and retention (6)']);
 const first='**Action 1: workload.** Supervisors review shifts with staff to build trust. HR checks fairness to reduce turnover.';
 const second='**Action 2: development.** Managers offer coaching to motivate staff and help them stay.';
 for (const [parts,actionRefs,expected] of [
  [[first],['1.1','1.2'],false],[[first,second],['1.1','1.2'],false],
  [[first,second],['1.1','2.1'],true],
  [['First, supervisors review shifts with staff to build trust. Second, managers provide coaching.'],['1.1','1.2'],false],
 ] as const){
  const session=makeSession(order,[{id:'a',title:'1. Introduction',content:parts.join('\n\n')}]);
  const r=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async()=>JSON.stringify({checks:{'T4.4':{ref:'1.1',actionRefs,verdict:'supported',reason:'Managers offer two actions to motivate staff, increase trust and retain experienced employees.',repair:''}}})});
  assert.equal(r.coverageComplete,expected,JSON.stringify({parts,actionRefs,notes:r.notes}));
 }
});

test('both review formats request two separate action sources and allow an evidenced second reading',async()=>{
 const criterion='T4.4: two justified actions addressing motivation, trust and retention (6)';
 const order=makeOrder([criterion]);
 const a='Supervisors hold workload reviews to rebuild trust.';
 const b='Managers offer skill coaching to motivate people to stay.';
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:a+'\n\n'+b}]);
 let initial='',retry='';
 const first=await runIndependentReview({order,session,round:1,versionId:'v1',callReviewer:async q=>{initial=q.systemPrompt;return JSON.stringify({checks:{'T4.4':{ref:'1.1',verdict:'gap',reason:'The second measure lacks an explicit link to retention.',repair:'Explain why employees would stay.'}}})}});
 const second=await runIndependentReview({order,session,round:2,versionId:'v2',previousFindings:first.findings,callReviewer:async q=>{retry=q.systemPrompt;return JSON.stringify({coverage:[{criterion,sectionId:'a',paragraphIndex:1,quote:a,reason:'The measures support retention through greater trust and skill development.',actions:[a,b]}],findings:[],closureDecisions:[]})}});
 assert.doesNotMatch(initial,/with four fields/i);
 assert.match(initial,/actionRefs/);
 assert.match(retry,/actions/);
 assert.equal(second.coverageComplete,true);
 assert.ok(second.findings.some(f=>f.status==='open'&&f.criterion===criterion));
});

test('the reviewer sees the source IDs for labelled actions even after unrelated paragraphs',async()=>{
 const order=makeOrder(['T4.4: two justified actions addressing motivation, trust and retention (6)']);
 const a='**Action 1: workload.** Supervisors hold workload reviews to rebuild trust.';
 const b='**Action 2: coaching.** Managers offer skills coaching to motivate people to stay.';
 for(const [parts,expected] of [[[filler(1),a,b],['2.1','3.1']],[[a,b],['1.1','2.1']],[[filler(1)],[]]] as const){
  const session=makeSession(order,[{id:'a',title:'1. Introduction',content:parts.join('\n\n')}]);
  let prompt='';
  await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async q=>{prompt=q.userPrompt;return '{}';}});
  if(expected.length)assert.ok(prompt.includes(`Labelled action candidates: ${JSON.stringify(expected)}`));
  else assert.doesNotMatch(prompt,/Labelled action candidates/);
 }
});

test('review requires a causal explanation and reconciles monitoring windows with KPI definitions',async()=>{
 const criterion='T5.2: four relevant and explained KPIs (8)';
 const order=makeOrder([criterion]);
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'Supervisors use a weekly complaint rate each day.'}]);
 let instruction='';
 await runIndependentReview({order,session,round:1,versionId:'v1',callReviewer:async q=>{instruction=q.systemPrompt;return JSON.stringify({checks:{'T5.2':{ref:'1.1',verdict:'gap',reason:'Daily control uses a weekly rate with no defined daily window.',repair:'Check pending reports daily.'}}})}});
 assert.match(instruction,/measurement window/i);
 assert.match(instruction,/causal mechanism/i);
});

test('distinguish organisational gaps from a critique of the report in a supported review', async()=>{
 const {reviewReportsGap}=await import('../../src/lib/dispatchRoom/independentReview');
 const quote='Habit suggests nonrational decisions. Choices lack consistent comparison of evidence and alternatives.';
 assert.equal(reviewReportsGap('supported','Purpose and values address unclear direction by evaluating tradeoffs.',quote),false);
 assert.equal(reviewReportsGap('supported','Habit and unused records support nonrational judgement through absent evidence and alternatives comparison.',quote),false);
 assert.equal(reviewReportsGap('supported','The proposal leaves unclear direction and absent evidence for the decision.',quote),true);
 assert.equal(reviewReportsGap('supported','The report contains absent evidence and alternatives comparison.',quote),true);
 assert.equal(reviewReportsGap('gap','Purpose and values address unclear direction but the strategy is missing.',quote),true);
});

test('a specific danger with a safeguard counts as risk analysis even without a risk label',async()=>{
 const criterion='T5.5: suitability, risks and future benefits justified (3)';
 const order=makeOrder([criterion]);
 for (const [body,expected] of [['To guard against complaint suppression, customer service should reconcile contacts with logged cases.',true],['The plan would help the company improve future service.',false]] as const){
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:body+'\n\n'+filler(2)}]);
 const review=await runIndependentReview({order,session,round:1,versionId:'v1',callReviewer:async()=>JSON.stringify({checks:{'T5.5':{ref:'1.1',verdict:'supported',reason:'Logging and reconciling contacts would guard against complaint suppression by teams under pressure.',repair:''}}})});
 assert.equal(review.coverageComplete,expected);
 }
});

test('an effect may be documented in a later sentence of the same intervention, with no cross-credit',async()=>{
 const order=makeOrder(['T4.4: two justified actions addressing motivation, trust and retention (6)']);
 const a='First, supervisors discuss rosters with staff. They publish agreed changes. This reduces a reason for leaving.';
 const b='Second, team leads organise voluntary coaching. Staff get a development opportunity. HR checks whether employees trust their supervisors.';
 for(const [parts,expected] of [[[a,b],true],[[a,b.split('.')[0]+'.'],false],[[a.split('.')[0]+'.',b],false]] as const){
  const session=makeSession(order,[{id:'a',title:'1. Introduction',content:parts.join('\n\n')}]);
  const r=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async()=>JSON.stringify({checks:{'T4.4':{ref:'1.1',actionRefs:['1.1','2.1'],verdict:'supported',reason:'Supervisors use roster reviews and coaching to reduce departures and restore employee trust.',repair:''}}})});
  assert.equal(r.coverageComplete,expected,JSON.stringify({parts,notes:r.notes}));
 }
});

test('review recognises an adverse reporting effect paired with a cross-check',async()=>{
 const order=makeOrder(['T5.5: suitability, risks and future benefits justified (3)']);
 for(const [body,expected] of [['Better logging could raise recorded complaints even if service improves. Compare original messages with logged cases.',true],['Better logging could raise recorded sales. More sales would help the company grow.',false]] as const){
  const session=makeSession(order,[{id:'a',title:'1. Introduction',content:body+'\n\n'+filler(2)}]);
  const review=await runIndependentReview({order,session,round:1,versionId:'v1',callReviewer:async()=>JSON.stringify({checks:{'T5.5':{ref:'1.1',verdict:'supported',reason:'Matching messages to logs helps distinguish reporting changes from service problems.',repair:''}}})});
  assert.equal(review.coverageComplete,expected);
 }
});

test('voice and follow-through explain a staff intervention only if there is an effect',async()=>{
 const order=makeOrder(['T4.4: two justified actions addressing motivation, trust and retention (6)']);
 const a='First, supervisors would hold a weekly workload review and record decisions.';
 const b='Second, supervisors offer paid coaching. Protected learning could strengthen reasons to stay.';
 for (const [effect,expected] of [[' Staff feel ignored.',false],[' HR records staff comments.',false],[' Demonstrating that staff evidence changes work would make the shared direction credible and address feeling ignored.',true]] as const){
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:a+effect+'\n\n'+b}]);
 const r=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async()=>JSON.stringify({checks:{'T4.4':{ref:'1.1',actionRefs:['1.1','2.1'],verdict:'supported',reason:'Workload decisions restore confidence and coaching encourages staff to stay.',repair:''}}})});
 assert.equal(r.coverageComplete,expected,r.notes.join(' '));
 }
});

test('a resource conflict requires a safeguard, and benefit alone cannot certify risk',async()=>{
 const order=makeOrder(['T5.5: suitability, risks and future benefits justified (3)']);
 const risk='Given reported overwork, paid coaching competes with delivery coverage.';
 for(const [body,expected] of [[risk,false],['Supervisors would replace duties to improve service.',false],[risk+' Supervisors would replace duties, not add unpaid hours. This protects learning time.',true]] as const){
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:body+'\n\n'+filler(2)}]);
 const r=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async()=>JSON.stringify({checks:{'T5.5':{ref:'1.1',verdict:'supported',reason:'Reallocating duties prevents the training programme from disrupting service coverage.',repair:''}}})});
 assert.equal(r.coverageComplete,expected,r.notes.join(' '));
 }
});

test('review prompt separates missing case data from missing analysis and scopes each verdict',async()=>{
 const order=makeOrder(['T1.1: definition in own words (4)','T1.2: consequences (4)']);
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'Managers coordinate resources. Poor coordination can delay orders.'}]);
 let prompt='';
 await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async req=>{prompt=req.systemPrompt;return '{}';}});
 for (const rule of [/separate requirements/i,/missing case facts/i,/strongest contrary evidence/i,/specific missing step/i])assert.match(prompt,rule);
});

test('invalid repeated criterion yields one corrective attempt without accepting the last duplicate',async()=>{
 const order=makeOrder(['T1.1: definition in own words (4)','T1.2: consequences (4)']);
 order.blueprint!.exactSections[0].rubricCriteria = order.blueprint!.rubricCriteria;
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'Managers coordinate resources across stores.\n\nPoor coordination can delay orders and undermine trust.'}]);
 const a=JSON.stringify({ref:'1.1',verdict:'supported',reason:'Managers coordinate resources across stores in pursuit of common goals.',repair:''});
 const b=JSON.stringify({ref:'2.1',verdict:'supported',reason:'Poor coordination can delay customer orders and undermine trust.',repair:''});
 const bad=`{"checks":{"T1.1":${a},"T1.2":${a},"T1.2":${b}}}`;
 for(const valid of [false,true]){
  const calls:string[]=[];
  const r=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async req=>{calls.push(req.systemPrompt);return calls.length===2 && valid ? `{"checks":{"T1.1":${a},"T1.2":${b}}}` : bad;}});
  assert.equal(calls.length,2);assert.match(calls[1],/duplicate/i);assert.equal(r.coverageComplete,valid,r.notes.join(' '));
 }
});

test('reviewer schema errors must not become instructions to the author', async () => {
  const order = makeOrder(['T4.4: two justified actions addressing motivation, trust and retention (6)']);
  const session = makeSession(order, [{ id: 'a', title: '1. Introduction', content:
    'First, supervisors would redistribute duties fairly to improve trust.\n\nSecond, supervisors would protect coaching time to improve retention.' }]);
  const invalid = { ref: '1.1', verdict: 'gap', reason: 'The actionRefs are missing, and the justification for the two actions is not clearly provided.', repair: 'Include two distinct actionRefs from the answer that justify the two leadership actions.' };
  const valid = { ref: '1.1', verdict: 'supported', reason: 'Fair workloads build trust and protected coaching encourages retention.', actionRefs: ['1.1', '2.1'], repair: '' };
  for (const recover of [true, false]) {
    const prompts: string[] = [];
    const review = await runIndependentReview({order, session, round: 1, versionId: 'local', callReviewer: async req => {
      prompts.push(req.systemPrompt);
      return JSON.stringify({checks:{'T4.4': prompts.length === 2 && recover ? valid : invalid}});
    }});
    assert.equal(review.findings.some(f => /actionRefs/i.test(f.problem + f.fixInstruction)), false);
    assert.match(prompts[1], /firstEvidence and secondEvidence/);
    assert.equal(prompts.length, 2);
    assert.equal(review.coverageComplete, recover, review.notes.join(' '));
  }
});

test('action review recovery uses two independent evidence slots and rejects repeated IDs', async () => {
  const order = makeOrder(['T4.4: two justified actions addressing motivation, trust and retention (6)']);
  const session = makeSession(order,[{id:'a',title:'1. Introduction',content:'First, supervisors would redistribute duties fairly to improve trust.\n\nSecond, supervisors would protect coaching time to improve retention.'}]);
  for(const other of ['1.1','2.1','9.9']) {
    const calls: string[] = [];
    const result = await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async req=>{
      calls.push(req.systemPrompt+'\n'+req.userPrompt);
      const bad = {ref:'1.1',verdict:'gap',reason:'The actionRefs are missing from the first action.',repair:'Include two actionRefs for these measures.'};
      const fresh = {ref:'1.1',verdict:'supported',reason:'Fair workloads build trust and protected coaching encourages retention.',firstEvidence:'1.1',secondEvidence:other,repair:''};
      return JSON.stringify({checks:{'T4.4':calls.length===1?bad:fresh}});
    }});
    assert.equal(calls.length,2);
    assert.doesNotMatch(calls[1], /actionRefs/);
    assert.match(calls[1],/firstEvidence/);
    const template = calls[1].split('\n').find(line=>line.startsWith('{"checks":'));
    assert.ok(template, 'retry must demonstrate one verdict for the whole criterion');
    const shape = JSON.parse(template).checks['T4.4'];
    assert.equal(Array.isArray(shape),false);
    assert.deepEqual(Object.keys(shape).sort(),['firstEvidence','reason','ref','repair','secondEvidence','verdict']);
    assert.equal(result.coverageComplete,other==='2.1');
  }
});

test('retry only a malformed action check when the other verdicts are valid', async () => {
 const order=makeOrder(['T4.1: leadership roles (4)','T4.4: two justified actions addressing motivation, trust and retention (6)']);
 order.blueprint!.exactSections[0].rubricCriteria = order.blueprint!.rubricCriteria;
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'Managers plan shifts while leaders inspire staff.\n\nFirst, supervisors would redistribute duties fairly to improve trust.\n\nSecond, supervisors would protect coaching time to improve retention.'}]);
 const calls:string[]=[];
 const result=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async req=>{
 calls.push(req.systemPrompt);
 const first = {'T4.1':{ref:'1.1',verdict:'supported',reason:'Managers plan shifts and leaders inspire staff to change.',repair:''},'T4.4':{ref:'2.1',verdict:'gap',reason:'The actionRefs are missing in this essay.',repair:'Add actionRefs for each of these actions.'}};
 const second = {'T4.4':{ref:'2.1',verdict:'supported',reason:'Fair workloads build trust and protected coaching encourages retention.',firstEvidence:'2.1',secondEvidence:'3.1',repair:''}};
 return JSON.stringify({checks:calls.length===1?first:second});}});
 assert.equal(calls.length,2);assert.equal(result.coverageComplete,true,result.notes.join(' '));assert.doesNotMatch(calls[1],/T4\.1/);
});

test('a critique requesting verbatim existing evidence is sent back for adjudication instead of reopening an identical edit',async()=>{
 const order=makeOrder(['T1.2: coordinating departments (4)']);
 const sentence='Organising would assign purchasing to confirm availability, operations to allocate dispatch capacity and customer service to communicate the promise.';
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:sentence}]);
 for(const outcome of ['confirmed','still-redundant','real-gap']) {
   const calls:string[]=[];
   const result=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async req=>{
    calls.push(req.systemPrompt+'\n'+req.userPrompt);
    const gap={ref:'1.1',verdict:'gap',reason:'Organising step does not assign staff to specific tasks for coordination',repair:'Assign purchasing to confirm availability, operations to allocate dispatch capacity, and customer service to communicate the promise'};
    const second=outcome==='confirmed'?{ref:'1.1',verdict:'supported',reason:'Purchasing checks availability, operations sets capacity and customer service handles promises.',repair:''}:outcome==='real-gap'?{...gap,reason:'No escalation owner handles a disagreement between purchasing and operations.',repair:'Name the escalation owner for disputed dispatch capacity.'}:gap;
    return JSON.stringify({checks:{'T1.2':calls.length===1?gap:second}});
   }});
   assert.equal(calls.length,2);assert.match(calls[1],/already present/i);
   assert.equal(result.coverageComplete,outcome!=='still-redundant');const flags = result.findings.filter(f => f.criterion.startsWith('T1.2:'));
   assert.equal(flags.length,outcome==='real-gap'?1:0, JSON.stringify(flags));
   if (flags.length) assert.match(flags[0].fixInstruction, /escalation owner/);
 }
});

test('a repeated verdict only invalidates its own criterion even when the follow-up fails', async () => {
  const order = makeOrder(['T4.1: leadership roles (4)', 'T4.4: two justified actions addressing motivation, trust and retention (6)']);
  order.blueprint!.exactSections[0].rubricCriteria = order.blueprint!.rubricCriteria;
  const session = makeSession(order, [{ id: 'a', title: '1. Introduction', content: 'Managers plan shifts while leaders inspire staff.\n\nFirst, supervisors would redistribute duties fairly to improve trust.\n\nSecond, supervisors would protect coaching time to improve retention.' }]);
  const good = JSON.stringify({ref:'1.1',verdict:'supported',reason:'Managers allocate shifts while leaders inspire teams to act.',repair:''});
  const bad = JSON.stringify({ref:'2.1',verdict:'gap',reason:'Training support is missing in the answer.',repair:'Give a specific example of protected coaching.'});
  const joint = JSON.stringify({ref:'2.1',verdict:'supported',reason:'Fair workloads build trust and protected coaching encourages retention.',firstEvidence:'2.1',secondEvidence:'3.1',repair:''});
  for (const mode of ['recover','throw','nested','invalid','missing','array','malformed']) {
    const calls:string[]=[];
    const review=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async req=>{
      calls.push(req.systemPrompt+'\n'+req.userPrompt);
      if (calls.length===1) {
        if(mode==='missing') return `{"checks":{"T4.1":${good}}}`;
        if(mode==='array') return `{"checks":{"T4.1":${good},"T4.4":[${joint}]}}`;
        if(mode==='malformed') return '{"checks":';
        return `{"checks":{"T4.1":${good},"T4.4":${bad},"T4.4":${joint}}}`;
      }
      if(mode==='throw')throw new Error('offline');
      if(mode==='invalid')return '{"checks":';
      if(mode==='nested')return `{"checks":{"T4.4":${joint.slice(0,-1)},"T4.1":${bad}}}}`;
      if(mode==='malformed')return `{"checks":{"T4.1":${good},"T4.4":${joint}}}`;
      return `{"checks":{"T4.4":${joint}}}`;
    }});
    assert.equal(calls.length,2,mode);
    if (mode!=='malformed') assert.doesNotMatch(calls[1],/T4\.1/,mode);
    const failed=['throw','invalid','nested'].includes(mode);
    assert.equal(review.coverageComplete,!failed,mode+' '+review.notes.join(' '));
    if(failed)assert.match(review.notes.join(' '),/1\/2/,mode);
    assert.equal(review.openMajor,0,mode);
  }
});

test('challenge a table heading, overlooked neighbouring evidence and requests to rewrite the source case',async()=>{
  const tasks=['T1.1: define coordination (5)','T1.2: cascade two goals (5)','T1.3: evaluate habit (5)'];
  const order=makeOrder(tasks); order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1); order.blueprint!.exactSections[0].rubricCriteria=tasks;
  const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'Coordination means aligning people, time, money and information toward a goal. I think of this as matching tasks to available means.\n\n| Goal | Department | Team |\n|---|---|---|\n| Reliability | Allocate stock | Check inventory before dispatch |\n| Quality | Review service | Log defects after deliveries |\n\nThe case does not establish that repeated orders caused shortages.'}]);
  const gap=(ref:string,reason:string,repair:string)=>({ref,verdict:'gap',reason,repair});
  const checks={'T1.1':gap('1.2','The answer lacks a definition that identifies resources and purpose.','Define coordination as aligning people time money and information toward a goal.'),'T1.2':gap('2.1','The two goals do not show what teams actually do.','Show the team decisions for each goal in turn.'),'T1.3':gap('3.1','It is unclear whether habits directly caused inventory shortages.','The case should clarify whether habit directly caused shortages.')};
  let attempt=0;
  const review=await runIndependentReview({order,session,round:1,versionId:'v',callReviewer:async args=>{
    attempt++;
    if(attempt===1)return JSON.stringify({checks});
    const ok=(ref:string,reason:string)=>({ref,verdict:'supported',reason,repair:''});
    return JSON.stringify({checks:{'T1.1':ok('1.1','Coordination explicitly links people and information to the common goal.'),'T1.2':ok('2.2','Inventory checks and defect logging are two distinct team decisions.'),'T1.3':gap('3.1','The answer mentions uncertainty but does not evaluate habitual reordering.','Explain why relying on habit may prevent adjusting stock.') }});
  }});
  assert.equal(attempt,2);
  assert.equal(review.coverageComplete,true,review.notes.join(' '));
  assert.deepEqual(review.findings.map(x=>x.criterion),[tasks[2]]);
});

test('a table heading is context only for either verdict and retries explain the actual fault', async () => {
  const criteria = ['T1.1: cascade two goals (5)'];
  const order = makeOrder(criteria);
  order.blueprint!.exactSections = order.blueprint!.exactSections.slice(0,1);
  order.blueprint!.exactSections[0].rubricCriteria = criteria;
  const session = makeSession(order,[{id:'a', title:'1. Introduction', content:'| Goal | Department | Team |\n|---|---|---|\n| Reliability | Allocate stock | Check inventory before dispatch |\n| Quality | Review service | Log defects after deliveries |'}]);
  for (const verdict of ['supported','gap']) for (const next of ['1.1','1.2']) {
    const calls: string[]=[];
    const result = await runIndependentReview({order, session, round:1, versionId:'v', callReviewer:async args=>{
      calls.push(args.systemPrompt);
      const ref = calls.length===1?'1.1':next;
      const check = verdict==='supported' ? {ref,verdict,reason:'Inventory checks and defect logging demonstrate two team decisions.',repair:''} : {ref,verdict,reason:'The team lacks a time limit to confirm available inventory.',repair:'Specify a deadline for stock checks before handing off orders.'};
      return JSON.stringify({checks:{'T1.1':check}});
    }});
    assert.equal(calls.length,2,verdict);
    assert.match(calls[1],/table (?:heading|header)/i);
    assert.doesNotMatch(calls[1],/already present|duplicate key/i);
    assert.equal(result.coverageComplete, next==='1.2', verdict);
    assert.equal(result.findings.length, Number(next==='1.2' && verdict==='gap'));
  }
});

test('show table labels as context without offering a header ID to the reviewer', async () => {
  const criteria=['T1.1: set goals (5)'];
  const order=makeOrder(criteria);
  order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);
  order.blueprint!.exactSections[0].rubricCriteria=criteria;
  const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'| Goal | Owner |\n|---|---|\n| Improve dispatch | Logistics manager |'}]);
  const questions:string[]=[];
  const review=await runIndependentReview({order,session,round:1,versionId:'v',callReviewer:async args=>{
    questions.push(args.userPrompt);
    return JSON.stringify({checks:{'T1.1':{ref:questions.length===1?'1.1':'1.2',verdict:'supported',reason:'Logistics takes responsibility for improving dispatch performance.',repair:''}}});
  }});
  assert.equal(questions.length,2);
  for(const prompt of questions){
    assert.match(prompt,/Goal \| Owner/);
    assert.doesNotMatch(prompt,/\[1\.1\]/);
    assert.match(prompt,/\[1\.2\] \| Improve dispatch/);
  }
  assert.equal(review.coverageComplete,true);
});

test('challenge requests for values already in the cited row, without borrowing from other rows', async () => {
  const criteria=['T1.1: list the owner, timing, KPI and expected outcome of each action (6)'];
  const order=makeOrder(criteria);
  order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);
  order.blueprint!.exactSections[0].rubricCriteria=criteria;
  const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'| Action | Owner | Timing | KPI | Expected Outcome |\n|---|---|---|---|---|\n| Review orders | Service lead | Week 3 | Delayed orders | Improve service |\n| Confirm stock | Shift lead | Week 4 | Stock checks | Fewer shortages |'}]);
  for (const mode of ['valid','repeated','corrected','different-row','different-metric']) {
    const calls:string[]=[];
    const review=await runIndependentReview({order,session,round:1,versionId:'v',callReviewer:async args=>{
      calls.push(args.systemPrompt);
      const target=mode==='different-row'?'Shift lead':'Service lead';
      const kpi=mode==='different-metric'?'Delayed orders per week':'Delayed orders';
      const check=mode==='valid'||(calls.length===2 && mode==='corrected')?
        {ref:'1.2',verdict:'gap',reason:'The expected result lacks a numerical threshold for taking action.',repair:'Define a threshold for delayed orders before supervisors intervene.'}:
        {ref:'1.2',verdict:'gap',reason:'The action lacks a specific owner, timing, and measurable KPI.',repair:`Specify the owner as ${target}, set timing as Week 3, and define the KPI as ${kpi}.`};
      return JSON.stringify({checks:{'T1.1':check}});
    }});
    assert.equal(calls.length,mode==='repeated'||mode==='corrected'?2:1,mode);
    assert.equal(review.coverageComplete,mode!=='repeated',mode);
    assert.equal(review.openMajor,mode==='repeated'?0:1,mode);
    if(mode==='corrected')assert.match(review.findings[0].problem,/threshold/);
  }
});

test('contradictory supported evidence gets one targeted verification and preserves valid siblings', async () => {
  const criteria = ['T4.1: leadership roles (4)', 'T4.2: power evaluation (4)'];
  const order = makeOrder(criteria);
  order.blueprint!.exactSections[0].rubricCriteria = criteria;
  const session = makeSession(order, [{id:'a',title:'1. Introduction',content:'Managers plan shifts while leaders inspire staff.\n\nPosition power is overused while personal power is missing in the case.'}]);
  const good = {ref:'1.1',verdict:'supported',reason:'Managers allocate shifts while leaders inspire teams to act.',repair:''};
  const contradiction = {ref:'2.1',verdict:'supported',reason:'Position power is identified as overused and personal power as missing in the case.',repair:''};
  for (const outcome of ['supported','gap','repeated','throw','malformed']) {
    const calls:string[]=[];
    const review = await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async args=>{
      calls.push(args.systemPrompt);
      if(calls.length===1)return JSON.stringify({checks:{'T4.1':good,'T4.2':contradiction}});
      if(outcome==='throw')throw new Error('offline');
      if(outcome==='malformed')return '{}';
      const fresh=outcome==='supported'?{ref:'2.1',verdict:'supported',reason:'The answer contrasts overused formal authority with underused personal influence.',repair:''}:outcome==='gap'?{ref:'2.1',verdict:'gap',reason:'The answer does not explain how personal influence affects staff trust.',repair:'Explain how personal influence affects staff trust in this organisation.'}:contradiction;
      return JSON.stringify({checks:{'T4.2':fresh}});
    }});
    assert.equal(calls.length,2,outcome);
    assert.match(calls[1],/contradict/i);
    assert.doesNotMatch(calls[1],/T4\.1/);
    assert.equal(review.coverageComplete,['supported','gap'].includes(outcome),outcome+' '+review.notes.join(' '));
    if(!review.coverageComplete)assert.match(review.notes.join(' '),/1\/2/);
    assert.equal(review.findings.filter(f=>f.criterion===criteria[1]).length,outcome==='gap'?1:0);
    assert.ok(review.criteriaMatrix.every(row=>row.academicallyMet==='not_assessed'));
  }
});

test('recheck literal missing phrases against the cited sentence only, without suppressing real gaps',async()=>{
  const criteria=['T1.1: Define the objective of a depot (4)'];
  const order=makeOrder(criteria);
  order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);
  order.blueprint!.exactSections[0].rubricCriteria=criteria;
  const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'A depot coordinates resources to meet regional demand. Delivery teams also reduce operating costs.'}]);
  for(const mode of ['repeated','corrected','other-sentence','explanation','longer']){
    let calls=0;
    const review=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async()=>{
      calls++;
      const phrase=mode==='other-sentence'?'reduce operating costs':mode==='longer'?'meet regional demand reliably':'meet regional demand';
      const check=mode==='corrected' && calls===2 ? {ref:'1.1',verdict:'supported',reason:'The sentence defines the depot purpose in terms of demand.',repair:''}:
      {ref:'1.1',verdict:'gap',reason:mode==='explanation'?`The definition is missing the explanation of '${phrase}'.`:`The definition is missing the '${phrase}' part`,repair:`Add '${phrase}' to complete the definition.`};
      return JSON.stringify({checks:{'T1.1':check}});
    }});
    const challenge=['repeated','corrected'].includes(mode);
    assert.equal(calls,challenge?2:1,mode);
    assert.equal(review.coverageComplete,mode!=='repeated',mode);
    assert.equal(review.findings.filter(f=>f.verification==='independent_rereview').length,challenge?0:1,mode+' '+JSON.stringify(review.findings));
  }
});

test('challenge an unquoted absence contradicted by a quoted insertion in the definition', async()=>{
 const criteria=['T1.1: Define management (4)'];
 const order=makeOrder(criteria);
 order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);
 order.blueprint!.exactSections[0].rubricCriteria=criteria;
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'Management involves balancing resources to achieve organizational goals.'}]);
 for(const detail of ['',' while using resources efficiently']){
  let calls=0;
  const review=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async()=>{
   calls++;
   return JSON.stringify({checks:{'T1.1':{ref:'1.1',verdict:'gap',reason:`Definition of management is missing the key element of achieving organizational goals${detail}`,repair:`Include 'to achieve organizational goals${detail}' in the definition of management`}}});
  }});
  assert.equal(calls,detail?1:2);
  assert.equal(review.coverageComplete,Boolean(detail));
 }
});

test('challenge a blanket action table omission only when all three rows contain evidence',async()=>{
 const criteria=['T5.4: Three actions with owners, timing, measures and expected outcomes (6)'];
 const order=makeOrder(criteria);
 order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);
 order.blueprint!.exactSections[0].rubricCriteria=criteria;
 const table=['| Action | Responsibility | Owner | Timing | KPI | Expected outcome |','| --- | --- | --- | --- | --- | --- |','| Check invoices | Fiscal | Treasurer | Weekly | Budget variance | Stop spending above cap |','| Change rota | Staffing | Supervisor | Day 5 | Overtime | Reduce overtime |','| Decide expansion | Directional | Board | Day 90 | Returns | Halt if returns rise |'].join('\n');
 for(const mode of ['complete','empty','placeholder','specific','missing-row','retry-fails','singular','singular-blank','one-row','wrong-ref','other-table','wrong-blank']){
  let calls=0;
  const preface='Management would track the two outcomes over a common period.';
  const content=mode==='wrong-ref'?preface+'\n\n'+table:mode==='wrong-blank'?preface+'\n\n'+table.replace('Board',''):mode==='other-table'?preface+'\n\n'+table+'\n\n'+table:mode==='empty'||mode==='singular-blank'?table.replace('Board',''):mode==='placeholder'?table.replace('Board','TBD'):mode==='missing-row'?table.slice(0,table.lastIndexOf('\n')):table;
  const session=makeSession(order,[{id:'a',title:'1. Introduction',content}]);
  const review=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async(input)=>{
   calls++;
   if(calls===2)assert.match(JSON.stringify(input),/identify the row and column/i);
   if(calls===2&&mode==='wrong-ref'){assert.match(input.userPrompt,/\[2\.2\].*Treasurer/);assert.ok(!input.userPrompt.includes(preface));}
   const reason=mode.startsWith('singular')?'The proposed action lacks a specific owner, timing, measure, and expected outcome for each of the three actions.':mode==='one-row'?'The second of the three actions lacks an owner, timing, measure and expected outcome.':mode==='specific'?'The fiscal action lacks a precise budget variance threshold.':'The three actions are not clearly defined with owners, timing, measures, and expected outcomes.';
   return JSON.stringify({checks:{'T5.4':calls===2&&['complete','singular','wrong-ref'].includes(mode)?{ref:mode==='wrong-ref'?'2.2':'1.2',verdict:'supported',reason:'Treasurer, supervisor and board each have deadlines, outcomes and measures.',repair:''}:{ref:mode.startsWith('wrong')||mode==='other-table'?'1.1':'1.2',verdict:'gap',reason,repair:'Define the three actions with owners, timing, measures and expected outcomes.'}}});
  }});
  const challenge=['complete','retry-fails','singular','wrong-ref'].includes(mode);assert.equal(calls,challenge?2:1,mode);assert.equal(review.coverageComplete,mode!=='retry-fails',mode);
  if(!challenge)assert.ok(review.findings.some(f=>f.problem.includes('fiscal action')||f.problem.includes('three actions')),mode);
 }
});

test('compact review prompts ignore session timestamps but findings retain their real section',async()=>{
 const criteria=['T5.4: Three actions with owners, timing, measures and expected outcomes (6)'];
 const prompts:string[]=[];
 for(const id of ['sec_1798043268333_4','sec_1798043279999_4']){
  const order=makeOrder(criteria);
  order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);
  order.blueprint!.exactSections[0].rubricCriteria=criteria;
  const session=makeSession(order,[{id,title:'1. Introduction',content:'The board will check returns on day ninety before deciding on expansion.'}]);
  const review=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async input=>{
   prompts.push(input.systemPrompt+'\n'+input.userPrompt);
   return JSON.stringify({checks:{'T5.4':{ref:'1.1',verdict:'gap',reason:'Only one action lists its owner and a specific deadline.',repair:'Specify the other two actions and their owners.'}}});
  }});
  assert.ok(review.findings.some(f=>f.location.sectionId===id),JSON.stringify([prompts.length,review.findings]).slice(0,800));
 }
 assert.equal(prompts.length,2);assert.equal(prompts[0],prompts[1]);
});

test('recheck blanket SMART cascade omissions against both rows without dismissing precise defects',async()=>{
 const criteria=['T2.4: two SMART goals and their cascade (8).'];
 const order=makeOrder(criteria);order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);order.blueprint!.exactSections[0].rubricCriteria=criteria;
 const table=['| SMART goal | Proposed target | Top management decision | Department action | Team action |','| --- | --- | --- | --- | --- |','| Cut refunds | Proposed five percent reduction against the previous period, conditional on pilot results and sufficient staffing | Approve one hour | Finance department: Audit each refund | Team: File receipts daily |','| Cut defects | Three percent | Approve fixtures | Quality department: Inspect samples | Team: Test every batch |'].join('\n');
 for(const mode of ['full','empty','specific','placeholder','unresolved','single-goal','initial-only']){
  const content=mode==='empty'?table.replace('Team: Test every batch',''):mode==='placeholder'?table.replace('Team: Test every batch','Team: TBD'):table;
  const session=makeSession(order,[{id:'a',title:'1. Introduction',content}]);let calls=0;
  const review=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async input=>{
   calls++;if(calls===2){assert.match(input.systemPrompt,/both goals/i);assert.match(input.userPrompt,/Test every batch/);
    assert.match(input.systemPrompt,/one joint verdict for both rows/i);
    assert.match(input.userPrompt,/BEGIN GOAL 1 \[1\.2\][\s\S]+END GOAL 1\s+BEGIN GOAL 2 \[1\.3\][\s\S]+END GOAL 2/);
    const sections=input.userPrompt.split('BEGIN GOAL ');
    assert.doesNotMatch(sections[1],/Inspect samples/);
    assert.doesNotMatch(sections[2],/Audit each refund/);
    assert.match(input.systemPrompt,/first row action.*second row action/i);
    assert.match(input.systemPrompt,/"checks":\{"T2\.4":\{"ref":/);
    assert.match(input.userPrompt,/\[1\.2\] SMART goal: Cut refunds\nTop management decision: Approve one hour\nDepartment action: Finance department: Audit each refund\nTeam action: Team: File receipts daily/);
    assert.match(input.userPrompt,/\[1\.3\] SMART goal: Cut defects[\s\S]*Team action: Team: Test every batch\nProposed target: Three percent/);}
   return JSON.stringify({checks:{'T2.4':(mode==='initial-only'||(calls===2&&mode==='single-goal'))?{ref:'1.2',verdict:'supported',reason:'The SMART goal is specific and measurable. Finance audits refunds and teams file receipts daily.',repair:''}:calls===2&&mode==='full'?{ref:'1.2',verdict:'supported',reason:'Finance audits refunds and Quality inspects samples while teams file receipts and test every batch.',repair:''}:{ref:'1.2',verdict:'gap',reason:mode==='unresolved'&&calls===2?'The SMART goal lacks a specific strategy for cascading to departments and teams.':mode==='specific'?'The second team action lacks a precise sampling threshold.':'The SMART goal cascade lacks clear department and team actions.',repair:'Give concrete department and team actions for both goals.'}}});
  }});
  assert.equal(calls,['full','unresolved','single-goal','initial-only'].includes(mode)?2:1,mode);assert.equal(review.coverageComplete,!['unresolved','single-goal','initial-only'].includes(mode),mode);
  if(mode==='unresolved'){
   const row=review.criteriaMatrix[0];
   assert.equal(row.academicallyMet,'not_assessed');
   for(const action of ['Audit each refund','File receipts daily','Inspect samples','Test every batch'])assert.ok(row.evidence.includes(action),row.evidence);
  }
  if(mode==='specific'||mode==='empty'||mode==='placeholder')assert.ok(review.findings.length>0);
 }
});

test('recheck claimed omissions across the section without accepting headings or dismissing real gaps',async()=>{
 const criteria=['T5.3: strategic, tactical and operational control examples (4)'];
 const order=makeOrder(criteria);order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);order.blueprint!.exactSections[0].rubricCriteria=criteria;
 for(const mode of ['full','separate','absent','specific','unresolved','heading']){
  const content=['Operational control should have supervisors review delayed shipments every day.', 'Tactical control should require managers to reassign shifts after reviewing costs.',mode==='absent'?'':mode==='heading'?'Strategic control':'Strategic control should require directors to defer expansion if costs exceed budget.'].join(mode==='separate'?'\n\n':' ');
  const session=makeSession(order,[{id:'a',title:'1. Introduction',content}]);let calls=0;
  const review=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async input=>{
   calls++;if(calls===2)assert.match(input.userPrompt,/defer expansion/);
   return JSON.stringify({checks:{'T5.3':calls===2&&mode!=='unresolved'?{ref:'1.1',verdict:'supported',reason:'Supervisors review shipments, managers reassign shifts and directors defer expansion.',repair:''}:{ref:'1.1',verdict:'gap',reason:mode==='unresolved'&&calls===2?"The CEO's goal is strategic but no tactical or operational control examples are provided.":mode==='specific'?'Tactical and strategic examples lack precise budget thresholds.':'Operational control example is provided but tactical and strategic examples are missing.',repair:'Include strategic and tactical control examples in the answer.'}}});
  }});
  const check=['full','separate','unresolved'].includes(mode);
  assert.equal(calls,check?2:1,mode);assert.equal(review.coverageComplete,mode!=='unresolved',mode);
  assert.equal(review.findings.some(f=>f.verification==='independent_rereview'),!check,mode);
 }
});

test('challenge a blanket denial of two labelled interventions without granting credit automatically',async()=>{
 const criteria=['T4.4: two justified actions addressing motivation, trust and retention (6)'];
 const order=makeOrder(criteria);order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);order.blueprint!.exactSections[0].rubricCriteria=criteria;
 const first='My first action is to redistribute duties fairly to improve trust.';
 const second='My second action is to protect coaching time to improve motivation and retention.';
 for(const mode of ['both','one','repeat','specific','context','split','unrelated','resolved']){
  const content=mode==='split'||mode==='unrelated'?'A weekly meeting could be introduced where supervisors reallocate duties.'+(mode==='split'?' ':'\n\n')+'This improves trust.\n\nMy second action is to protect coaching time. This helps retention.':mode==='context'?'Trust could be weak when shifts are overloaded.\n\nStaff turnover could be increasing when contracts end.':first+'\n\n'+(mode==='one'?'':mode==='repeat'?first.replace('first','second'):second);
  const session=makeSession(order,[{id:'a',title:'1. Introduction',content}]);let calls=0;
  const review=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async input=>{
   calls++;if(calls===2){assert.match(input.userPrompt,/redistribute duties|reallocate duties/);assert.match(input.userPrompt,/protect coaching/);}
   return JSON.stringify({checks:{'T4.4':calls===2&&mode==='resolved'?{ref:'1.1',verdict:'supported',reason:'Fair workloads build trust and protected coaching encourages retention.',firstEvidence:'1.1',secondEvidence:'2.1',repair:''}:{ref:'1.1',verdict:'gap',reason:mode==='specific'?'The second action lacks a credible explanation for lower turnover.':'The answer does not provide two distinct leadership actions that directly address motivation, trust, and retention.',repair:'Provide two justified actions.'}}});
  }});
  const check=['both','split','resolved'].includes(mode);
  assert.equal(calls,check?2:1,mode);assert.equal(review.coverageComplete,!['both','split'].includes(mode),mode);
  assert.equal(review.findings.some(f=>f.verification==='independent_rereview'),!check,mode);
 }
});

test('locate the criticised intervention from its evidence instead of an unrelated opening reference',async()=>{
 const criteria=['T4.4: two justified actions addressing motivation, trust and retention (6)'];
 const order=makeOrder(criteria);order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);order.blueprint!.exactSections[0].rubricCriteria=criteria;
 const paragraphs=['Managers assign work and leaders build trust through example.', 'Weekly meetings allow staff to redistribute duties fairly. This can build trust.', 'Paid coaching helps staff earn more responsibility. This can improve retention.'];
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:paragraphs.join('\n\n')}]);
 for(const level of ['first','second']){
  const review=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async()=>JSON.stringify({checks:{'T4.4':{ref:'1.1',verdict:'gap',reason:`The answer lacks specific evidence for the ${level} intervention addressing motivation, trust, and retention`,repair:'Explain the effect on staff.',firstEvidence:'2.1',secondEvidence:'3.1'}}})});
  const ticket=review.findings.find(f=>f.criterionCode==='T4.4');assert.ok(ticket);assert.equal(ticket.beforeText,paragraphs[level==='first'?1:2]);
 }
});

test('contradictory action instructions cannot redirect a repair to an unrelated introduction',async()=>{
 const criteria=['T4.4: two justified actions addressing motivation, trust and retention (6)'];
 const order=makeOrder(criteria);order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);order.blueprint!.exactSections[0].rubricCriteria=criteria;
 const content='Managers assign work and leaders influence others.\n\nRedistributing duties can restore trust.\n\nPaid coaching can improve retention.';
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content}]);
 const review=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async()=>JSON.stringify({checks:{'T4.4':{ref:'1.1',verdict:'gap',reason:'The first intervention lacks an example.',repair:'Add realistic evidence for the second action.',firstEvidence:'2.1',secondEvidence:'3.1'}}})});
 assert.equal(review.coverageComplete,false);assert.ok(!review.findings.some(f=>f.verification==='independent_rereview'));
});

test('review challenges a case intervention offered as a correction to an evidenced judgement',async()=>{
 const order=makeOrder(['T1.1: Rational/nonrational decision-making judgement (5)']);
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'I judge the reported decisions predominantly nonrational because habit and the loudest voice often guide the choice. '+filler(2)}]);
 const misplaced={ref:'1.1',verdict:'gap',reason:'The decision-making process is nonrational as managers rely on habit and the loudest voice, not evidence.',repair:'Implement a structured decision-making process that requires evidence-based analysis.'};
 const real={...misplaced,reason:'The author fails to explain why habit overrides the evidence in this example.',repair:'Explain how a specific decision ignored a conflicting inventory record.'};
 const supported={...misplaced,verdict:'supported',reason:'The author judges reliance on habit and dominant voices to be nonrational.',repair:''};
 for(const [first,second] of [[misplaced,supported],[misplaced,misplaced],[misplaced,real],[real,real]]){
  const prompts:string[]=[];
  const result=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async req=>{
    prompts.push(req.systemPrompt);return JSON.stringify({checks:{'T1.1':prompts.length===1?first:second}});
  }});
  assert.equal(prompts.length,first===real?1:2);
  if(first===misplaced)assert.match(prompts[1],/organisational problem/i);
  if(first===misplaced)assert.match(prompts[1],/writer.s conclusion.*case evidence.*missing link/i);
  assert.equal(result.coverageComplete,second!==misplaced);
  assert.equal(result.findings.some(f=>f.problem===real.reason),second===real);
  assert.ok(!result.findings.some(f=>f.problem===misplaced.reason));
 }
});

test('a disputed either-or omission stays unverified after two unsupported critiques',async()=>{
 const order=makeOrder(['T1.1: Classify the decision (5)']);
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'I judge the reported decisions predominantly nonrational because habit and the loudest voice often guide the choice. '+filler(2)}]);
 const gap={ref:'1.1',verdict:'gap',reason:'The answer does not explicitly state whether the decisions are rational or nonrational based on the case evidence.',repair:'State whether decisions are rational or nonrational.'};
 const result=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async()=>JSON.stringify({checks:{'T1.1':gap}})});
 assert.equal(result.coverageComplete,false);
 assert.ok(!result.findings.some(f=>f.problem===gap.reason));
});

test('on disputed actions prioritise intervention paragraphs but preserve all original references',async()=>{
 const criteria=['T4.4: two justified actions addressing motivation, trust and retention (6).'];
 const order=makeOrder(criteria);order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);order.blueprint!.exactSections[0].rubricCriteria=criteria;
 const content='As a manager, a supervisor assigns work. As a leader, she invites objections.\n\nMy first action is a weekly meeting to redistribute unsafe workloads. Fair workloads build trust.\n\nMy second action is protected coaching during paid shifts. Skills practice could encourage staff to stay.';
  const session=makeSession(order,[{id:'a',title:'1. Introduction',content}]);
 const calls:string[]=[];
 await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async({userPrompt})=>{calls.push(userPrompt);if(calls.length===1)return '{"checks":{"T4.4":{},"T4.4":{}}}';return JSON.stringify({checks:{'T4.4':{ref:'2.1',verdict:'gap',reason:'The answer does not provide two distinct leadership actions that directly address motivation, trust, and retention.',repair:'Provide two justified actions.'}}});}});
 assert.equal(calls.length,2);assert.match(calls[1],/\[2\.1\][\s\S]*\[3\.1\][\s\S]*\[1\.1\]/);
 assert.match(calls[1],/First candidate[^\n]*\n\[2\.1\][\s\S]*Second candidate[^\n]*\n\[3\.1\][\s\S]*Other context\n\[1\.1\]/);
});

test('generic criticism cannot ignore a labelled second action with a null reference',async()=>{
 const criteria=['T4.4: two justified actions addressing motivation, trust and retention (6).'];
 const order=makeOrder(criteria);order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);order.blueprint!.exactSections[0].rubricCriteria=criteria;
 const content='I propose weekly meetings to redistribute unsafe workloads. Fair workloads build trust.\n\nMy second action is protected coaching during paid shifts. Skills practice could encourage staff to stay.';
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content}]);
 const review=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async()=>JSON.stringify({checks:{'T4.4':{ref:'1.1',verdict:'gap',reason:'The proposed action lacks specific evidence of how it addresses motivation, trust, and retention in the case',repair:'Provide concrete evidence of how this will improve staff motivation, trust and retention.',firstEvidence:'1.1',secondEvidence:null}}})});
 assert.equal(review.coverageComplete,false);assert.equal(review.findings.length,0);
});

test('a joint retry must cite each explicitly numbered intervention even for an actionable gap',async()=>{
 const criteria=['T4.4: two justified actions addressing motivation, trust and retention (6).'];
 const order=makeOrder(criteria);order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);order.blueprint!.exactSections[0].rubricCriteria=criteria;
 const content='As a manager, a supervisor assigns work.\n\nMy first action is a weekly meeting to redistribute unsafe workloads. Supervisors should move work to a colleague with spare capacity to protect trust.\n\nMy second action is protected coaching during paid shifts. Skills practice could encourage staff to stay.';
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content}]);
 for(const secondEvidence of ['2.2','3.1']){
 let calls=0;
 const review=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async()=>++calls===1?'{"checks":{"T4.4":{},"T4.4":{}}}':JSON.stringify({checks:{'T4.4':{ref:'2.1',verdict:'gap',reason:'The second intervention does not explain how coaching builds trust.',repair:'Explain why coaching builds trust.',firstEvidence:'2.1',secondEvidence}}})});
 assert.equal(calls,2);assert.equal(review.coverageComplete,secondEvidence==='3.1',secondEvidence);assert.equal(review.findings.length,secondEvidence==='3.1'?1:0);
 }
});

test('report why a joint review retry was rejected without creating a finding against the author',async()=>{
 const criteria=['T4.4: two justified actions addressing motivation, trust and retention (6).'];
 const order=makeOrder(criteria);order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);order.blueprint!.exactSections[0].rubricCriteria=criteria;
 const content='My first action is a weekly meeting to redistribute unsafe workloads. Supervisors should move work to a colleague with spare capacity to protect trust.\n\nMy second action is protected coaching during paid shifts. Skills practice could encourage staff to stay.';
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content}]);
 let calls=0;
 const review=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async()=>++calls===1?'{"checks":{"T4.4":{},"T4.4":{}}}':JSON.stringify({checks:{'T4.4':{ref:'1.1',verdict:'supported',reason:'Weekly meetings and workload balancing improve motivation, trust and retention.',repair:'',firstEvidence:'1.1',secondEvidence:'1.2'}}})});
 assert.equal(calls,2);assert.equal(review.coverageComplete,false);assert.equal(review.findings.length,0);
 assert.match(review.notes.join('\n'),/T4\.4[^\n]*hai biện pháp/);
});

test('retry shows distinct eligible sentence IDs for each labelled intervention without preselecting a verdict',async()=>{
 const criteria=['T4.4: two justified actions addressing motivation, trust and retention (6).'];
 const order=makeOrder(criteria);order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);order.blueprint!.exactSections[0].rubricCriteria=criteria;
 const content='Management allocates tasks.\n\nMy first action is a weekly meeting to redistribute unsafe workloads. Fair workloads build trust.\n\nMy second action is protected coaching during paid shifts. Skills practice could encourage staff to stay.';
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content}]);
 const calls:string[]=[];
 const review=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async({systemPrompt})=>{calls.push(systemPrompt);return calls.length===1?'{"checks":{"T4.4":{},"T4.4":{}}}':JSON.stringify({checks:{'T4.4':{ref:'2.1',verdict:'gap',reason:'The second intervention does not explain how coaching builds trust.',repair:'Explain why coaching builds trust.',firstEvidence:'2.1',secondEvidence:'3.1'}}});}});
 assert.equal(calls.length,2);assert.equal(review.findings.length,1);
 assert.match(calls[1],/firstEvidence.*2\.1, 2\.2.*secondEvidence.*3\.1, 3\.2/);
});

test('a generic demand for evidence across both actions cannot trigger a rewrite when neither action is discussed',async()=>{
 const criteria=['T4.4: two justified actions addressing motivation, trust and retention (6).'];
 const order=makeOrder(criteria);order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);order.blueprint!.exactSections[0].rubricCriteria=criteria;
 const content='Management allocates tasks.\n\nMy first action is a weekly meeting to redistribute unsafe workloads. Fair workloads build trust.\n\nMy second action is protected coaching during paid shifts. Skills practice could encourage staff to stay.';
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content}]);
 const review=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async()=>JSON.stringify({checks:{'T4.4':{ref:'1.1',verdict:'gap',reason:'The answer lacks specific evidence of how the proposed actions will improve motivation, trust, and retention in the context of the case.',repair:'Provide concrete examples of how the leadership approach addresses low motivation, trust and turnover.',firstEvidence:'2.1',secondEvidence:'3.1'}}})});
 assert.equal(review.findings.length,0);assert.equal(review.coverageComplete,false);
 assert.match(review.notes.join('\n'),/T4\.4.*lý do.*biện pháp/i);
 assert.doesNotMatch(review.notes.join('\n'),/đúng thứ tự/i);
});

test('reject repeated or swapped cascade evidence in named rows even for a gap verdict',async()=>{
 const criteria=['T2.4: two SMART goals and cascade to departments and teams (8)'];
 const order=makeOrder(criteria);order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);order.blueprint!.exactSections[0].rubricCriteria=criteria;
 const content=['| SMART goal | Proposed target | Top management decision | Department action | Team action |','|---|---|---|---|---|','| Cut refunds | Two percent | Approve one hour | Finance department: Audit each refund | Team: File receipts daily |','| Cut defects | Three percent | Approve training | Quality department: Inspect samples | Team: Test every batch |'].join('\n');
 for(const [first,second,valid] of [['Audit each refund','File receipts daily',false],['Inspect samples','File receipts daily',false],['Audit each refund','Test every batch',true]] as const){
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content}]);
 const review=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async()=>JSON.stringify({checks:{'T2.4':{ref:'1.2',verdict:'gap',reason:`First row action: ${first}. Second row action: ${second}. There is no sample size specified.`,repair:'Define the sample size for each batch.'}}})});
 assert.equal(review.coverageComplete,valid,first+second);assert.equal(review.findings.length,valid?1:0);
 }
});

test('a gap in the source cannot justify requesting unsupported case examples',async()=>{
 const order=makeOrder(['T1.1: Rational/nonrational decision-making judgement (5)']);
 order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);
 order.blueprint!.exactSections[0].rubricCriteria=['T1.1: Rational/nonrational decision-making judgement (5)'];
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'I judge the reported decisions predominantly nonrational because habit and the loudest voice often guide the choice. '+filler(2)}]);
 const reason='The case lacks explicit evidence of rational decision-making processes, such as data-driven choices or systematic analysis.';
 for(const [repair,valid] of [['The answer should provide specific examples of rational decision-making in the case study.',false],['Acknowledge that the case does not report the alternatives considered and qualify the inference.',true]] as const){
 const result=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async()=>JSON.stringify({checks:{'T1.1':{ref:'1.1',verdict:'gap',reason,repair}}})});
 assert.equal(result.coverageComplete,valid,repair+JSON.stringify(result.notes));assert.equal(result.findings.length,valid?1:0);
 }
});

test('distinguish explicit causal reasoning from a bare classification or an unrelated explanation',async()=>{
 const criteria=['T3.1: Rational/nonrational decision-making judgement (5)'];
 const order=makeOrder(criteria);order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);order.blueprint!.exactSections[0].rubricCriteria=criteria;
 const reason='The answer claims decisions are nonrational but does not explicitly link the evidence to the conclusion.';
 const repair='The answer should explicitly connect the habit and loudest voice evidence to the nonrational decision-making conclusion.';
 for(const [conclusion,valid] of [['I judge the reported decisions predominantly nonrational because habit and the loudest voice often guide the choice.',false],['I judge the decisions nonrational.',true],['I judge decisions nonrational because the company is large.',true]] as const){
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:conclusion+' '+filler(2)}]);
 const result=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async()=>JSON.stringify({checks:{'T3.1':{ref:'1.1',verdict:'gap',reason,repair}}})});
 assert.equal(result.coverageComplete,valid,conclusion);assert.equal(result.findings.length,valid?1:0);
 }
});

test('a control-level example request cannot stand in for assessing whether the proposal fits the case',async()=>{
 const repair='Include specific examples of strategic, tactical, and operational control in the answer to justify suitability and future benefits.';
 const misplaced='The case does not provide evidence of strategic, tactical, and operational control examples beyond the mentioned ones.';
 for(const [criterion,reason,valid] of [
 ['suitability, risks and future benefits justified',misplaced,false],
 ['suitability, risks and future benefits justified','The case does not provide evidence of future benefits or risks from the recommended actions.',false],
 ['suitability, risks and future benefits justified','The answer assumes the pilot will cut complaints without explaining how the training changes handovers.',true],
 ['suitability, risks and future benefits justified','Complaints KPI is defined but not linked to strategic, tactical, or operational controls in the answer.',false],
 ['suitability, risks and future benefits justified','The strategic, tactical and operational controls are not linked to the risk of exhausting the staffing budget.',true],
 ['suitability, risks and future benefits justified','The answer does not explain why the pilot could leave later shifts short of staff or why the controls reduce that risk.',true],
 ['examples of strategic, tactical and operational controls','The answer omits an operational example while describing strategic and tactical controls.',true]
 ] as const){
 const criteria=[`T1.1: ${criterion} (3)`];const order=makeOrder(criteria);order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);order.blueprint!.exactSections[0].rubricCriteria=criteria;
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'The assignment brief reports growth from 3 to 17 stores across three management levels. I would pilot the checks in one store before expanding. Extra checks could increase workload and delay service. Supervisors should protect shift cover. The future benefit is earlier detection of errors across stores. '+filler(2)}]);
 const prompts:string[]=[];
 const result=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async({systemPrompt})=>{prompts.push(systemPrompt);return JSON.stringify({checks:{'T1.1':{ref:'1.1',verdict:'gap',reason,repair}}})}});
 if(!valid){assert.equal(prompts.length,2);assert.doesNotMatch(prompts[1],/selected classification/i);assert.match(prompts[1],/why the proposal fits/i);}
 assert.equal(result.coverageComplete,valid,reason+JSON.stringify(result.notes));assert.equal(result.findings.length,valid?1:0);
 }
});

test('read the follow-up in the same paragraph before accepting an absence claim',async()=>{
 const criteria=['T1.1: Delegation and accountability (4)'];
 const order=makeOrder(criteria);order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);order.blueprint!.exactSections[0].rubricCriteria=criteria;
 for(const [tail,problem,valid] of [
 ['Operations should use its weekly review to stop transfers if they cause shortages at the sending store.','The proposed stock transfer rule allows supervisors to act independently but lacks follow-up mechanisms.',false],
 ['Operations should use its weekly review to stop transfers if they cause shortages at the sending store.','The weekly review fails to identify who restarts transfers after a shortage.',true],
 ['Operations should use its weekly review to stop overtime if staff are exhausted.','The transfer rule lacks follow-up mechanisms.',true]
 ] as const){
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'Supervisors may approve stock transfers between stores. Purchasing checks stock and cost. '+tail+' '+filler(2)}]);
 const result=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async()=>JSON.stringify({checks:{'T1.1':{ref:'1.1',verdict:'gap',reason:problem,repair:'Describe follow-up responsibility for transfers in the proposal.'}}})});
 assert.equal(result.coverageComplete,valid,problem+JSON.stringify(result.notes));assert.equal(result.findings.length,valid?1:0);
 }
});

test('check whether a proposed activity already occurs later in the cited paragraph',async()=>{
 const criteria=['T1.1: Staff participation (4)'];const order=makeOrder(criteria);order.blueprint!.exactSections=order.blueprint!.exactSections.slice(0,1);order.blueprint!.exactSections[0].rubricCriteria=criteria;
 const session=makeSession(order,[{id:'a',title:'1. Introduction',content:'I would ask staff to flag any order they cannot deliver on time safely. For example, a weekly meeting could be introduced where staff challenge an unsafe workload, and the supervisor reallocates tasks to ensure a balanced workload. Following through could build trust and motivate staff to raise risks earlier. '+filler(2)}]);
 for(const [repair,valid] of [['Implement a weekly meeting where staff challenge unsafe workloads and the supervisor reallocates tasks to ensure balanced workloads.',false],['Implement a weekly meeting where staff challenge unsafe workloads and the supervisor records unresolved requests in a confidential register.',true]] as const){
 const result=await runIndependentReview({order,session,round:1,versionId:'local',callReviewer:async()=>JSON.stringify({checks:{'T1.1':{ref:'1.1',verdict:'gap',reason:'The proposed action does not directly address motivation, trust, or retention as required.',repair}}})});
 assert.equal(result.coverageComplete,valid,repair+JSON.stringify(result.notes));
 }
});
