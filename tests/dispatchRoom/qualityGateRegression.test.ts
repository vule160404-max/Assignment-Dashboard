import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSessionFromWorkOrder,
  runRubricAuditorWorker,
  runVoiceEditorHumanizationPass,
} from '../../src/lib/dispatchRoom/specialistWorkers';
import { buildWorkOrderFromPromptAndFiles } from '../../src/lib/dispatchRoom/chiefDispatcher';
import { createMissionFromInput, runMissionPipeline } from '../../src/lib/dispatchRoom/orchestrator';
import { DEFAULT_AI_SETTINGS } from '../../src/components/admin/writer/types';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';
import type { DispatchBlackboard, EvidenceRecord, DataArtifactBundle } from '../../src/lib/dispatchRoom/types';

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

function makeOrder(targetWordCount = 2000) {
  return buildWorkOrderFromPromptAndFiles({
    prompt: `Write a ${targetWordCount}-word English academic report using Harvard citations.`,
    uploadedFiles: [],
  });
}

function makeBlackboard(content: string, records: EvidenceRecord[] = []): DispatchBlackboard {
  const order = makeOrder();
  const session = createSessionFromWorkOrder(order, {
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
      targetWords: 500,
      guidanceNotes: '',
      content,
      status: 'completed',
    },
  ];
  return {
    uploadedFiles: [],
    contextFiles: [],
    obsidianContextBlock: '',
    matchedNotes: [],
    exports: [],
    sourceBundle: {
      formattedSourcesBlock: records.map((r, i) => `${i + 1}. ${r.authors.join(', ')} (${r.year}). ${r.title}`).join('\n'),
      sourceCount: records.length,
      verifiedUrlCount: 0,
      obsidianCitationsUsed: [],
      perplexityUsed: false,
      summaryHeadline: `${records.length} records`,
      records,
    },
    writerSession: session,
  };
}

test('P0: 5-word draft with unsupported numeric claim cannot pass Rubric Auditor', async () => {
  const order = makeOrder(2000);
  const bb = makeBlackboard('Productivity improved by 87 percent.');
  const res = await runRubricAuditorWorker(order, bb, makeApi());
  assert.equal(res.summary.passed, false);
  assert.equal(res.summary.wordCountInRange, false);
  assert.equal(res.summary.factAudit?.passed, false);
  assert.ok((res.summary.factAudit?.unresolvedClaimCount ?? 0) >= 1);
});

test('P0: Kotter (2020) does not cross-match Kotter (2012) and Smith (2020)', async () => {
  const records: EvidenceRecord[] = [
    { id: 'k', authors: ['John P. Kotter'], year: 2012, title: 'Leading Change' },
    { id: 's', authors: ['Jane Smith'], year: 2020, title: 'Organizational Shifts' },
  ];
  const content =
    'This section reviews leadership approaches across multi-site operations and evaluates resistance dynamics before introducing the core theoretical claim from Kotter (2020) regarding urgency, coalition alignment, communication discipline, and sustained operational reinforcement across departments.';
  const order = makeOrder(40);
  const bb = makeBlackboard(content, records);
  const res = await runRubricAuditorWorker(order, bb, makeApi());
  assert.equal(res.summary.passed, false);
  assert.equal(res.summary.factAudit?.verifiedCitations, 0);
  assert.ok(res.summary.factAudit?.unverifiedCitations.some((c) => /Kotter.*2020/i.test(c)));
});

test('P0: post-patch recomputation catches newly invented citation and mutated percentage', async () => {
  const records: EvidenceRecord[] = [
    { id: 'k', authors: ['John P. Kotter'], year: 2012, title: 'Leading Change' },
  ];
  const original =
    'Change initiatives across regional hubs face operational friction and uneven adoption patterns, yet one summary asserts that productivity improved by 87 percent (Fakely, 2098) during the initial quarter without documenting baseline variance or independent verification.';
  const patched =
    'Change initiatives across regional hubs face operational friction and uneven adoption patterns, yet one summary asserts that productivity improved by 99 percent (Invented, 2099) during the initial quarter without documenting baseline variance or independent verification.';
  const order = makeOrder(40);
  const bb = makeBlackboard(original, records);
  const api = makeApi({
    patchSection: async () => ({ applied: true, content: patched, fixedCount: 1 }),
  });
  const res = await runRubricAuditorWorker(order, bb, api);
  assert.equal(res.summary.passed, false);
  assert.equal(res.summary.factAudit?.passed, false);
  assert.equal(res.session.outline[0].content, original);
  assert.equal(res.summary.patchedCount, 0);
  assert.ok(res.summary.factAudit?.unverifiedCitations.some(c => /Fakely.*2098/.test(c)));
  assert.ok(!res.summary.factAudit?.unverifiedCitations.some(c => /Invented.*2099/.test(c)));
  assert.ok((res.summary.factAudit?.unresolvedClaimCount ?? 0) >= 1);
});

test('P0: post-patch data audit rejects a changed sample size', async () => {
  const order = makeOrder(40);
  const original = 'The operational survey reports N = 80 observations across regional depots, with careful review of the collection process and the sampling frame before interpreting any descriptive trends in the resulting data.';
  const patched = original.replace('N = 80', 'N = 99');
  order.blueprint = { ...(order.blueprint!), wordRange: { min: 10, max: 300 }, wordPolicy: { kind: 'recommended', noOverLimitPenalty: true, exclusions: ['references'] } };
  const bb = makeBlackboard(original, [{ id: 's', authors: ['Jane Smith'], year: 2020, title: 'Regional survey', evidenceExcerpts: [original, patched] }]);
  bb.dataBundle = {
    mode: 'spss_quantitative', provenance: 'uploaded_csv', sampleSize: 80,
    csvFileName: 'sample.csv', csvContent: '', apaReportText: '',
    croppedAssets: [], contextImages: [], summaryHeadline: 'N = 80',
  } satisfies DataArtifactBundle;
  const baseline = await runRubricAuditorWorker(order, bb, makeApi());
  assert.equal(baseline.summary.factAudit?.passed, true);
  const res = await runRubricAuditorWorker(order, bb, makeApi({
    auditPaper: async session => ({ issues: session.outline[0].content === patched ? [] : [{
      id: 'fix_wording', severity: 'critical', category: 'completeness',
      title: 'Revise wording', detail: 'Revise this sentence',
      sectionId: 'sec_1', autoFixable: true,
    }] }),
    patchSection: async () => ({ applied: true, content: patched, fixedCount: 1 }),
  }));
  assert.equal(res.session.outline[0].content, original);
  assert.equal(res.summary.patchedCount, 0);
  assert.ok(res.summary.notes.some(note => /Khớp số liệu cỡ mẫu N = 80/.test(note)));
  assert.equal(res.summary.passed, false);
  assert.equal(res.summary.factAudit?.passed, true);

});
test('P0: unmeasured similarity reports not_measured instead of fake 0%', async () => {
  const order = makeOrder(200);
  const bb = makeBlackboard(
    'Natural operational prose describing inventory cadence across three distribution centers without claiming fabricated figures or external surveys.'
  );
  const api = makeApi({
    analyzeLocalAiAndPlagiarism: async () => ({
      aiPercent: 12,
      plagiarismStatus: 'not_measured',
      flaggedParagraphs: [],
      detectorEngine: 'ai-detector-v3 (local)',
    }),
  });
  const res = await runVoiceEditorHumanizationPass(order, bb, api);
  assert.equal(res.plagiarismStatus, 'not_measured');
  assert.equal(res.plagiarismPercent, undefined);
  assert.match(res.summaryHeadline, /chưa đo/i);
});

test('P0: recommended word policy with noOverLimitPenalty does not block over-limit prose', async () => {
  const records: EvidenceRecord[] = [
    { id: 'k', authors: ['John P. Kotter'], year: 2012, title: 'Leading Change',
      abstractSnippet: 'Managers coordinate cross-functional workshops and clarify role expectations to sustain change momentum across regional depots.' },
  ];
  const body = Array.from({ length: 12 }, () =>
    'Managers coordinate cross-functional workshops and clarify role expectations to sustain change momentum across regional depots (Kotter, 2012).'
  ).join(' ');
  const order = makeOrder(40);
  order.blueprint = {
    ...(order.blueprint!),
    wordRange: { min: 30, max: 50 },
    wordPolicy: { kind: 'recommended', noOverLimitPenalty: true, exclusions: ['references'] },
  };
  const bb = makeBlackboard(body, records);
  const res = await runRubricAuditorWorker(order, bb, makeApi());
  assert.equal(res.summary.wordCountInRange, false);
  assert.equal(res.summary.passed, true);
});

test('P0: orchestrator re-audits after Voice Editor edits and flags draft when unverified citation appears', async () => {
  const records: EvidenceRecord[] = [
    { id: 'k', authors: ['John P. Kotter'], year: 2012, title: 'Leading Change',
      abstractSnippet: 'Kotter frames coalition building as an essential first step before scaling procedural updates across regional teams.' },
  ];
  const baseMission = createMissionFromInput({
    prompt: 'Write a 60-word English report on organizational change using Harvard citations.',
    uploadedFiles: [],
  });
  baseMission.status = 'ready_to_dispatch';
  baseMission.readiness = {
    ...baseMission.readiness,
    ready: true,
    blockingReasons: [],
    questions: [],
  };
  baseMission.workOrder.blueprint = {
    ...(baseMission.workOrder.blueprint!),
    wordRange: { min: 10, max: 300 },
    wordPolicy: { kind: 'recommended', noOverLimitPenalty: true, exclusions: ['references'] },
  };
  baseMission.workOrder.estimatedWaves = [
    ['rubric_auditor'],
    ['integrity_humanizer'],
    ['word_formatter'],
  ];
  baseMission.blackboard = makeBlackboard(
    'Kotter (2012) frames coalition building as an essential step before scaling procedural updates across regional teams.\n\nIn today\'s fast-paced digital landscape, it is undeniable that organizational change plays a pivotal role in ensuring long-term sustainability and competitive advantage across global enterprises. Moreover, leadership approaches serve as a testament to the multifaceted nature of transformation, thereby fostering a comprehensive framework for operational excellence.',
    records
  );

  const api = makeApi({
    analyzeLocalAiAndPlagiarism: async ({ text }) => ({
      aiPercent: text.includes('GhostAuthor') ? 10 : 55,
      plagiarismStatus: 'not_measured',
      flaggedParagraphs: text.includes('GhostAuthor')
        ? []
        : [
            {
              index: 1,
              text: "In today's fast-paced digital landscape, it is undeniable that organizational change plays a pivotal role in ensuring long-term sustainability and competitive advantage across global enterprises. Moreover, leadership approaches serve as a testament to the multifaceted nature of transformation, thereby fostering a comprehensive framework for operational excellence.",
              aiPct: 90,
            },
          ],
      detectorEngine: 'ai-detector-v3 (local)',
    }),
    callAi: async () =>
      'Regional supervisors trimmed weekly approval delays and aligned handover routines across teams, following claims attributed to GhostAuthor (2099) during pilot reviews.',
  });

  const done = await runMissionPipeline(baseMission, { api });
  const finalBody = done.blackboard.writerSession?.outline.map((s) => s.content).join('\n') ?? '';
  assert.ok(
    !finalBody.includes('GhostAuthor'),
    'Voice Editor evidence guard must block any rewrite that introduces a new citation'
  );
  assert.ok(done.blackboard.auditSummary);
  assert.equal(done.blackboard.auditSummary!.factAudit?.passed, true);
  assert.equal(done.blackboard.auditSummary!.passed, true);
  assert.ok(
    done.blackboard.auditSummary!.notes.some((n) => /Kiểm định lại|Đã kiểm định lại bản cuối sau Voice Editor/i.test(n)),
    `expected post-Voice-Editor re-audit note in ${JSON.stringify(done.blackboard.auditSummary!.notes)}`
  );
});

test('P0: delivery without an audit cannot claim handoff ready', async () => {
  const mission = createMissionFromInput({ prompt: 'Write a 60-word English report on organizational change using Harvard citations.', uploadedFiles: [] });
  mission.status = 'ready_to_dispatch';
  mission.readiness = { ...mission.readiness, ready: true, blockingReasons: [], questions: [] };
  mission.workOrder.estimatedWaves = [];
  const done = await runMissionPipeline(mission, { api: makeApi() });
  assert.equal(done.blackboard.auditSummary, undefined);
  assert.ok(done.messages.some(message => message.cardType === 'delivery_desk' && /chưa kiểm định|chưa đạt/i.test(message.text)));
});
test('reject a replacement absent from References even when the search returned that author', async () => {
  const original = 'Feedback can guide revision (Carless, 2007).';
  const bb = makeBlackboard(original, [{ id:'n', authors:['J Nieminen','A Smith','B Han'], year:2019, title:'Other work' }]);
  bb.writerSession!.outline.push({ ...bb.writerSession!.outline[0], id:'ref', title:'References', content:'Carless, D. (2007). Learning-oriented assessment.' });
  const result = await runRubricAuditorWorker(makeOrder(), bb, makeApi({
    patchSection: async () => ({ applied:true, fixedCount:1, content:'Feedback can guide revision (Nieminen et al., 2019).' }),
  }));
  assert.equal(result.session.outline[0].content, original);
  assert.equal(result.summary.patchedCount, 0);
  assert.equal(result.summary.factAudit?.passed, false);
});

test('prescribed chapters: enough words cannot hide a missing section; show requirements and unmapped rubric', async () => {
  const order = makeOrder(40);
  order.blueprint = { ...order.blueprint!, sectionsPrescribed: true, rubricCriteria: ['D1: compare', 'D2: discuss'],
    exactSections: [
      { id:'q1', title:'Q1. Findings', targetWords:20, headingLevel:'h1', markWeight:2, mandatoryElements:['Show estimates'], rubricCriteria:['D1: compare'] },
      { id:'q2', title:'Q2. Discussion', targetWords:20, headingLevel:'h1', mandatoryElements:[] },
    ], wordRange:{min:35,max:45}, wordPolicy:{kind:'hard', exclusions:[]} };
  const bb = makeBlackboard('analysis '.repeat(40));
  const result = await runRubricAuditorWorker(order, bb, makeApi());
  assert.equal(result.summary.wordCountInRange, true);
  assert.equal(result.summary.passed, false);
  assert.match(result.summary.blockers!.join(' '), /Discussion/);
  assert.deepEqual(result.summary.review!.sections.map(s => s.words), [40,0]);
  assert.deepEqual(result.summary.review!.sections[0].requirements, ['Show estimates']);
  assert.deepEqual(result.summary.review!.unassigned, ['D2: discuss']);
  order.blueprint.sectionsPrescribed = false;
  bb.writerSession!.outline[0].guidanceNotes = 'D2: discuss';
  const free = await runRubricAuditorWorker(order, bb, makeApi());
  assert.equal(free.summary.passed, true);
  assert.deepEqual(free.summary.review!.unassigned, ['D1: compare']);
});

test('delivery distinguishes no audit, technical checks, missing exports and non-writing work', async () => {
  const { deliveryStatus } = await import('../../src/lib/dispatchRoom/manuscriptReview');
  const m = createMissionFromInput({prompt:'Write a report on change management',uploadedFiles:[]});
  m.workOrder.playbookId = 'full_research_dag';
  m.status = 'completed';
  assert.equal(deliveryStatus(m).state,'unchecked');
  const order = makeOrder();
  order.targetWordCount = 40;
  const result = await runRubricAuditorWorker(order, makeBlackboard('analysis '.repeat(40)), makeApi());
  m.blackboard.auditSummary = result.summary;
  assert.equal(deliveryStatus(m).state,'limited');
  assert.match(deliveryStatus(m).label, /chưa đối chiếu/i);
  m.blackboard.auditSummary = (await runRubricAuditorWorker(order,
    makeBlackboard('analysis '.repeat(38) + '(Kotter, 2012).', [{id:'k',authors:['John Kotter'],year:2012,title:'Leading Change'}]), makeApi())).summary;
  // Structured citations alone do not verify a missing manuscript.
  assert.equal(deliveryStatus(m).state,'unchecked');
  assert.match(deliveryStatus(m).message,/phản biện độc lập/i);
  assert.doesNotMatch(deliveryStatus(m).message,/sẵn sàng|High Distinction/i);
  assert.match(deliveryStatus(m).message,/chưa có tệp/i);
  m.blackboard.auditSummary.passed = false;
  assert.equal(deliveryStatus(m).state,'blocked');
  delete m.blackboard.auditSummary;
  m.workOrder.playbookId='express_format';
  assert.equal(deliveryStatus(m).state,'not_applicable');
});


test('rendered delivery card: missing audit and missing file must not look ready', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { DeliveryDeskCard } = await import('../../src/components/admin/dispatchRoom/DispatchMessageCards');
  const mission = createMissionFromInput({prompt:'Write a report on change management',uploadedFiles:[]});
  mission.workOrder.playbookId = 'full_research_dag';
  mission.blackboard.exports = [{id:'a',label:'Report',fileName:'report.docx',sizeBytes:100,mimeType:'',dataUrl:'',createdBy:'word_formatter'}];
  const render = () => renderToStaticMarkup(createElement(DeliveryDeskCard, {mission,onOpenAiWriter:()=>{},onOpenDataLab:()=>{}}));
  assert.match(render(), /Bản nháp chưa kiểm định/);
  assert.doesNotMatch(render(), /sẵn sàng|Đã lưu bộ nhớ|download=/);
  mission.blackboard.auditSummary = (await runRubricAuditorWorker(makeOrder(),makeBlackboard('too short'),makeApi())).summary;
  assert.match(render(), /Việc cần sửa/);
  assert.match(render(), /Findings/);
  assert.match(render(), /Đối chiếu cấu trúc/);
});

test('revision always exports the final version, with or without the optional editor', async () => {
  const { computeRosterAndWaves } = await import('../../src/lib/dispatchRoom/chiefDispatcher');
  for (const runIntegrityCheck of [true,false]) {
    const { estimatedWaves } = computeRosterAndWaves({...makeOrder(),playbookId:'surgical_revision',runIntegrityCheck});
    assert.deepEqual(estimatedWaves.at(-1),['word_formatter']);
    assert.equal(estimatedWaves.flat().includes('integrity_humanizer'),runIntegrityCheck);
  }
});

test('P0: a real DOI with content about another object is blocked and listed in the claim ledger', async () => {
  const records: EvidenceRecord[] = [{
    id: '10.5555/heat', authors: ['Jane Smith'], year: 2020,
    title: 'Urban heat islands and building energy demand',
    abstractSnippet: 'Urban heat islands increase building energy demand in dense city centres.',
  }];
  const order = makeOrder(40);
  order.blueprint = { ...(order.blueprint!), wordRange: { min: 10, max: 300 }, wordPolicy: { kind: 'recommended', noOverLimitPenalty: true, exclusions: ['references'] } };
  const bb = makeBlackboard('Formative feedback raises student motivation and engagement in secondary school classrooms (Smith, 2020).', records);
  const res = await runRubricAuditorWorker(order, bb, makeApi());
  assert.equal(res.summary.factAudit?.verifiedCitations, 1, 'author and year resolve to the real DOI');
  assert.equal(res.summary.factAudit?.passed, false);
  assert.equal(res.summary.factAudit?.claimStatus, 'unresolved');
  assert.ok((res.summary.factAudit?.unresolvedQualitativeClaimCount ?? 0) >= 1);
  assert.ok(res.summary.blockers?.some(b => /định tính|bằng chứng nội dung/i.test(b)));
  assert.equal(res.summary.factAudit?.claimLedger?.[0]?.evidenceLevel, 'abstract');
});

test('rendered delivery card shows the claim-source ledger, evidence levels and inference status', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { DeliveryDeskCard } = await import('../../src/components/admin/dispatchRoom/DispatchMessageCards');
  const mission = createMissionFromInput({ prompt: 'Write a report on change management', uploadedFiles: [] });
  mission.workOrder.playbookId = 'full_research_dag';
  mission.blackboard.auditSummary = {
    passed: false, totalIssuesFound: 1, patchedCount: 0, wordCountActual: 40, wordCountTarget: 40,
    dataConsistencyChecked: false, notes: [], blockers: ['Câu định tính chưa có bằng chứng nội dung'],
    factAudit: {
      totalInTextCitations: 1, verifiedCitations: 1, unverifiedCitations: [], rewrittenSections: [], passed: false,
      status: 'verified', claimStatus: 'unresolved', unresolvedClaimCount: 1, unresolvedQualitativeClaimCount: 1,
      supportedClaimCount: 0, recordsAvailable: 1,
      claimLedger: [
        { id: 'a:1', sectionId: 'a', sentence: 'Formative feedback raises motivation (Smith, 2020).', kind: 'qualitative', status: 'unresolved', evidenceLevel: 'metadata', citations: ['(Smith, 2020)'], recordIds: ['s'], reason: 'Chỉ khớp metadata/DOI' },
        { id: 'a:2', sectionId: 'a', sentence: 'It can be inferred that feedback matters.', kind: 'qualitative', status: 'inference', evidenceLevel: 'inference', citations: [], recordIds: [], inferenceMarker: 'it can be inferred' },
      ],
    },
  };
  const html = renderToStaticMarkup(createElement(DeliveryDeskCard, { mission, onOpenAiWriter: () => {}, onOpenDataLab: () => {} }));
  assert.match(html, /Sổ luận điểm–nguồn/);
  assert.match(html, /Chưa đủ bằng chứng/);
  assert.match(html, /chỉ metadata\/DOI/);
  assert.match(html, /suy luận của tác giả/);
  assert.doesNotMatch(html, /Qua kiểm tra kỹ thuật/);
});

test('two successive table repairs must not starve the deferred paragraph check', async () => {
  const order = makeOrder(50);
  const first = 'Compare the current service results.';
  const initial = `${first} The workforce measure needs a denominator. The plan needs a named owner.`;
  const bb = makeBlackboard(initial);
  const corrected = 'The service manager compares weekly service time with the agreed limit and investigates excess delays.';
  const edits = [['needs a denominator', 'uses scheduled employee days'], ['needs a named owner', 'assigns the weekly rota to Operations'], [first, corrected]];
  const applied: number[] = [];
  const result = await runRubricAuditorWorker(order, bb, makeApi({
    auditPaper: async session => {
      const row = session.outline[0];
      const tables = edits.slice(0,2).filter(([before])=>row.content.includes(before));
      const issue = {category:'completeness' as const, severity:'critical' as const, autoFixable:true, sectionId:row.id, sectionTitle:row.title, detail:'Improve the report'};
      return {issues:[...tables.map(([title])=>({...issue,id:`required_table_service_${title}`,title})),
        ...(row.content.includes(first) ? [{...issue,id:'argument_service_0',title:'Control example',matchSnippet:first}] : [])]};
    },
    patchSection: async (session, _sectionId, issues) => {
      const content=session.outline[0].content;
      const index=issues.some(i=>i.id.startsWith('required_table_')) ? edits.findIndex(([before])=>content.includes(before)) : 2;
      applied.push(index);
      return {applied:true,content:content.replace(edits[index][0],edits[index][1]),fixedCount:1};
    },
  }));
  assert.deepEqual(applied, [0,1,2]);
  assert.ok(result.session.outline[0].content.includes(corrected));
});
