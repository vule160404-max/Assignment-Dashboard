import test from 'node:test';
import assert from 'node:assert/strict';
import { createMissionFromInput } from '../../src/lib/dispatchRoom/orchestrator';
import {
  createSessionFromWorkOrder,
  runWordFormatterWorker,
} from '../../src/lib/dispatchRoom/specialistWorkers';
import { createManuscriptVersion } from '../../src/lib/dispatchRoom/independentReview';
import { deliveryStatus } from '../../src/lib/dispatchRoom/manuscriptReview';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';
import type { DispatchMission, MissionBlueprint, ReviewFinding } from '../../src/lib/dispatchRoom/types';

function fixture() {
  const mission = createMissionFromInput({ prompt: 'Write an academic research report.' });
  mission.workOrder.playbookId = 'full_research_dag';
  const criteria = ['P1: Compare drivers for change.', 'P2: Explain the impact.'];
  const bb = mission.blackboard;
  const session = createSessionFromWorkOrder(mission.workOrder, bb);
  mission.workOrder.blueprint = {
    ...mission.workOrder.blueprint,
    rubricCriteria: criteria,
  } as MissionBlueprint;
  session.outline = [
    {
      id: 'intro',
      order: 1,
      title: 'Introduction',
      headingLevel: 'h1',
      targetWords: 40,
      guidanceNotes: criteria.join('\n'),
      content: 'Regional depots coordinate handovers (Smith, 2024).',
      status: 'completed',
    },
  ];
  bb.writerSession = session;
  const version = createManuscriptVersion(session, 'writer_draft', 1);
  bb.manuscriptVersions = [version];
  bb.auditSummary = {
    passed: true,
    blockers: [],
    totalIssuesFound: 0,
    patchedCount: 0,
    wordCountActual: 40,
    wordCountTarget: 40,
    dataConsistencyChecked: true,
    notes: [],
    factAudit: {
      passed: true,
      status: 'verified',
      totalInTextCitations: 1,
      verifiedCitations: 1,
      unverifiedCitations: [],
      rewrittenSections: [],
    },
  };
  bb.independentReview = {
    id: 'review',
    versionId: version.id,
    round: 1,
    createdAt: version.createdAt,
    reviewer: 'ai_assisted',
    coverageComplete: true,
    hasOfficialRubric: true,
    rubricNotice: '',
    criteriaMatrix: criteria.map((criterion) => ({
      criterion,
      sectionId: 'intro',
      sectionTitle: 'Introduction',
      locationLabel: 'Introduction, paragraph 1',
      evidence: session.outline[0].content,
      gap: '',
      owner: 'author',
      closureCondition: 'Read the evidence.',
      hasSection: true,
      academicallyMet: 'not_assessed',
      status: 'located',
      kind: 'official',
    })),
    findings: [],
    notes: [],
    openCritical: 0,
    openMajor: 0,
    openMinor: 0,
    closedCount: 0,
    budget: { roundsUsed: 1, maxRounds: 2, exhausted: false },
  };
  return mission;
}

const api = {
  buildDocx: async () => ({
    fileName: 'report.docx',
    mimeType: 'application/docx',
    dataUrl: 'data:application/docx;base64,UEs=',
    sizeBytes: 3,
  }),
} as unknown as DispatchApi;

const invalidCases: Array<[string, (mission: DispatchMission) => void]> = [
  [
    'stale review version',
    (m) => {
      m.blackboard.independentReview!.versionId = 'old-version';
    },
  ],
  [
    'changed manuscript',
    (m) => {
      m.blackboard.writerSession!.outline[0].content += ' New conclusion.';
    },
  ],
  [
    'missing version',
    (m) => {
      m.blackboard.manuscriptVersions = [];
    },
  ],
  [
    'missing review',
    (m) => {
      delete m.blackboard.independentReview;
    },
  ],
  [
    'deterministic review',
    (m) => {
      m.blackboard.independentReview!.reviewer = 'deterministic';
    },
  ],
  [
    'missing coverage',
    (m) => {
      delete m.blackboard.independentReview!.coverageComplete;
    },
  ],
  [
    'incomplete coverage',
    (m) => {
      m.blackboard.independentReview!.coverageComplete = false;
    },
  ],
  [
    'empty criteria',
    (m) => {
      m.blackboard.independentReview!.criteriaMatrix = [];
    },
  ],
  [
    'missing criterion',
    (m) => {
      m.blackboard.independentReview!.criteriaMatrix.pop();
    },
  ],
  [
    'missing section',
    (m) => {
      m.blackboard.independentReview!.criteriaMatrix[0].hasSection = false;
    },
  ],
  [
    'missing evidence',
    (m) => {
      m.blackboard.independentReview!.criteriaMatrix[0].evidence = ' ';
    },
  ],
  [
    'open major counter',
    (m) => {
      m.blackboard.independentReview!.openMajor = 1;
    },
  ],
  [
    'open critical counter',
    (m) => {
      m.blackboard.independentReview!.openCritical = 1;
    },
  ],
  [
    'open finding despite zero counters',
    (m) => {
      m.blackboard.independentReview!.findings = [{ status: 'open', severity: 'major' } as ReviewFinding];
    },
  ],
  [
    'unresolved claims',
    (m) => {
      m.blackboard.auditSummary!.factAudit!.unresolvedClaimCount = 1;
    },
  ],
  [
    'failed fact audit',
    (m) => {
      m.blackboard.auditSummary!.factAudit!.passed = false;
    },
  ],
  [
    'unverified citations',
    (m) => {
      m.blackboard.auditSummary!.factAudit!.status = 'unknown';
    },
  ],
];
for (const [name, mutate] of invalidCases) {
  test(`delivery remains a draft for ${name}`, async () => {
    const mission = fixture();
    mutate(mission);
    const [file] = await runWordFormatterWorker(mission.workOrder, mission.blackboard, api);
    assert.deepEqual(
      { label: file.label, draft: deliveryStatus(mission).draft },
      { label: 'Bản nháp (.DOCX)', draft: true },
    );
  });
}
test('current complete review and verified audit allow a checked Word export', async () => {
  const mission = fixture();
  const [file] = await runWordFormatterWorker(mission.workOrder, mission.blackboard, api);
  assert.equal(file.label, 'Đã đối chiếu tiêu chí (.DOCX)');
  assert.equal(deliveryStatus(mission).state, 'technical');
  assert.equal(deliveryStatus(mission).draft, false);
});
for (const [name, mutate] of [
  ['a quote absent from the attributed section', (m: DispatchMission) => {m.blackboard.independentReview!.criteriaMatrix[0].evidence='An unrelated finding not present in the draft.';}],
  ['one criterion duplicated in place of another', (m: DispatchMission) => {const rows=m.blackboard.independentReview!.criteriaMatrix;rows[1]={...rows[0]};}],
  ['a missing writer session', (m: DispatchMission) => {delete m.blackboard.writerSession;}],
  ['an unresolved course citation despite a verified bibliography',(m:DispatchMission)=>{m.blackboard.auditSummary!.courseSources=[{sectionId:'intro',title:'Operations',chapter:3,term:'Coordination',status:'missing'}];}],
] as const) {
  test(`never mark delivery checked for ${name}`,()=>{
    const m=fixture(); mutate(m);assert.equal(deliveryStatus(m).draft,true);
  });
}
test('show both missing independent review and incomplete citation checks on the same draft',()=>{
 const m=fixture();delete m.blackboard.independentReview;m.blackboard.auditSummary!.factAudit!.status='unknown';
 assert.match(deliveryStatus(m).message,/phản biện độc lập/i);assert.match(deliveryStatus(m).message,/trích dẫn/i);
});
test('a displayed quote cannot disagree with the underlying evidence fragments',()=>{
  const m=fixture();const row=m.blackboard.independentReview!.criteriaMatrix[0];row.excerpts=[row.evidence];
  row.evidence='Staff costs increased by 20 percent.';
  assert.equal(deliveryStatus(m).draft,true);
});
test('check every original fragment behind clipped combined evidence',()=>{
  const m=fixture();const row=m.blackboard.independentReview!.criteriaMatrix[1];
  row.excerpts=['Regional depots coordinate','handovers (Smith, 2024).'];row.evidence=row.excerpts.join(' / ');
  assert.equal(deliveryStatus(m).draft,false);
  row.excerpts[1]='Unexpected cost savings.';row.evidence=row.excerpts.join(' / ');
  assert.equal(deliveryStatus(m).draft,true);
});
test('a complete review with open issues asks for repairs instead of another review',()=>{
  const m=fixture();const review=m.blackboard.independentReview!;
  review.findings=[{status:'open',severity:'major'} as ReviewFinding];review.openMajor=1;
  const status=deliveryStatus(m);assert.equal(status.state,'blocked');
  assert.doesNotMatch(status.message,/Chưa có phản biện độc lập/);
  assert.match(status.message,/1 phiếu/);
});
test('one incomplete review must not conceal the other outstanding citation check',()=>{
 const m=fixture();m.blackboard.independentReview!.coverageComplete=false;m.blackboard.auditSummary!.factAudit!.status='unknown';
 assert.match(deliveryStatus(m).message,/trích dẫn/);
});
test('course locations are reported separately from missing bibliography records',()=>{
 const m=fixture();const a=m.blackboard.auditSummary!;
 a.courseSources=[{sectionId:'intro',title:'Example',chapter:1,term:'Management',status:'located'}];
 Object.assign(a.factAudit!,{status:'unknown',recordsAvailable:0,totalInTextCitations:0,verifiedCitations:0});
 const state=deliveryStatus(m);
 assert.equal(state.state,'limited');assert.equal(state.draft,true);
 assert.match(state.message,/định vị 1\/1/i);assert.match(state.message,/bản ghi thư mục/);
});
