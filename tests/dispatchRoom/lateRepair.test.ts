import { applyApprovedPendingRevision } from '../../src/lib/dispatchRoom/independentReview';
import { deliveryStatus } from '../../src/lib/dispatchRoom/manuscriptReview';
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { buildAndReadDocx } from './realDocx';
import {
  createMissionFromInput,
  runMissionPipeline,
} from '../../src/lib/dispatchRoom/orchestrator';
import { createSessionFromWorkOrder } from '../../src/lib/dispatchRoom/specialistWorkers';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';
import type { MissionBlueprint } from '../../src/lib/dispatchRoom/types';
const criterion = 'T1.1: Assign responsibility for approving refunds (5)';
const initial =
  'The service desk checks receipts and logs each request. Staff send a weekly summary to finance for review.';
const other = 'T1.2: Identify the owner of privacy training (5)';
const fixed = initial + ' The duty manager approves refunds after checking the log.';
async function dispatch(mode: string) {
  const mission = createMissionFromInput({
    prompt: 'Write an English report on service desk responsibilities.',
  });
  mission.status = 'ready_to_dispatch';
  mission.readiness = { ...mission.readiness, ready: true, blockingReasons: [], questions: [] };
  const order = mission.workOrder;
  order.playbookId = 'full_research_dag';
  order.estimatedWaves = [['rubric_auditor'], ['word_formatter']];
  const bb = mission.blackboard,
    s = createSessionFromWorkOrder(order, bb);
  order.blueprint = {
    ...order.blueprint,
    rubricCriteria: ['multiple', 'mixed', 'overlap'].includes(mode) ? [criterion, other] : [criterion],
    exactSections: [],
    briefConstraints: [],
    wordPolicy: { kind: 'recommended', exclusions: [] },
  } as unknown as MissionBlueprint;
  s.outline = [
    {
      id: 'service',
      order: 1,
      title: '1. Refunds',
      headingLevel: 'h1',
      guidanceNotes: ['multiple', 'mixed', 'overlap'].includes(mode)
        ? [criterion, other].join('\n')
        : criterion,
      targetWords: 48,
      status: 'completed',
      content:
        initial +
        '\n\nEmployees should keep customer information private and follow the escalation procedure for suspected fraud.',
    },
  ];
  bb.writerSession = s;
  if (mode === 'exhausted') bb.reviewBudget = { roundsUsed: 2, maxRounds: 2, exhausted: true };
  const reviewPrompts: string[] = [], writerPrompts: string[] = [];
  let proposals = 0,
    reviews = 0;
  const api = {
    auditPaper: async () => ({ issues: [] }),
    patchSection: async () => ({ applied: false, content: '', fixedCount: 0 }),
    buildDocx: buildAndReadDocx,
    callAi: async ({ role, userPrompt }) => {
      if (role === 'academic_writer') {
        writerPrompts.push(userPrompt);
        proposals++;
        if (mode === 'injectedExperience') return fixed + ' In my experience, staff often bypass the receipt check.';
        if (mode === 'inventedInterview') return fixed + ' We interviewed the desk staff about delays.';
        if (mode === 'addedWitness') return fixed + ' I personally observed long queues.';
        if (mode === 'recommendation') return fixed + ' I propose a second review for exceptions.';
        if (mode === 'fabricatedInstruction') return fixed;
        if (mode === 'distant') return fixed + ' The latter appears underdeveloped, not entirely absent. Trust can grow. Personal power is underdeveloped or missing in the case study.';
        if (mode === 'causal') return initial + ' This could cause a missed delivery. This is a risk, not established company history. Managers should measure it first. Reactive management leads to delivery delays and poor communication.';
        if (mode === 'promise') return fixed + ' I will include specific values and strategy elements from the case.';
        if (mode === 'imperative') return fixed + ' Implement proactive measures to prevent missed commitments and delays.';
        if (mode === 'contradiction') return fixed + ' The latter appears underdeveloped, not entirely absent. Personal power is underdeveloped or missing in the case study.';
        if (mode === 'padding' || mode === 'concise') {
          if (proposals === 1 || mode === 'padding')
            return fixed + ' This approach is important for the growth and success of the company.'.repeat(6);
          return fixed;
        }
        if (String(mode) === 'echo') return JSON.parse(userPrompt).paragraph + ' Explain who can approve a refund after checking receipts.';
        if (String(mode) === 'feedback') return JSON.parse(userPrompt).paragraph + ' The answer should include a new rule for delegated approval.';

        if (['multiple', 'mixed', 'overlap'].includes(mode) && userPrompt.includes('privacy training'))
          return (
            JSON.parse(userPrompt).paragraph +
            ' HR arranges privacy training.' +
            (mode === 'mixed' ? ' The cap is 250 euros.' : '')
          );
        assert.match(userPrompt, /responsibility for approving refunds/);
        if (mode === 'deleted') return 'The duty manager approves refunds.';
        if (mode === 'down') throw Error('offline');
        return mode === 'significant' ? fixed + ' The cap is 250 euros.' : fixed;
      }
      reviewPrompts.push(userPrompt);
      reviews++;
      if (reviews === 1)
        return JSON.stringify({
          checks: {
            ...(['multiple', 'mixed', 'overlap'].includes(mode)
              ? {
                  'T1.2': {
                    ref: mode === 'overlap' ? '1.2' : '2.1',
                    verdict: 'gap',
                    reason: 'The person responsible for scheduling privacy training is absent.',
                    repair: 'Specify the owner for staff training.',
                  },
                }
              : {}),
            'T1.1': {
              ref: '1.1',
              verdict: 'gap',
              reason: 'The reviewer cannot identify the person responsible for approving refunds.',
              repair: mode === 'fabricatedInstruction' ? 'Define the responsibility using personal experience and specific examples.' : 'Explain who can approve a refund after checking receipts.',
            },
          },
        });
      if (['multiple', 'mixed', 'overlap'].includes(mode)) {
        const correct = userPrompt.includes('The duty manager approves');
        const trained = userPrompt.includes('HR arranges privacy training');
        const closureDecisions = [...userPrompt.matchAll(/id=(RF-[\d-]+).*?T1\.(\d):/g)].map(
          ([, id, c]) => ({
            id,
            closed: true,
            evidenceQuote: c === '1' ? 'The duty manager approves' : 'HR arranges privacy training',
          }),
        );
        return JSON.stringify({
          coverage: [
            {
              criterion,
              sectionId: 'service',
              paragraphIndex: 1,
              quote: correct ? 'The duty manager approves' : 'The service desk checks receipts',
              reason: correct
                ? 'The manager approves the refund.'
                : 'The service desk logs refund requests.',
            },
            {
              criterion: other,
              sectionId: 'service',
              paragraphIndex: 2,
              quote: trained
                ? 'HR arranges privacy training'
                : 'Employees should keep customer information private',
              reason: trained
                ? 'HR arranges training for the staff.'
                : 'Employees protect the privacy of customers.',
            },
          ],
          findings: [],
          closureDecisions,
        });
      }
      const id = userPrompt.match(/id=(RF-[\d-]+)/)?.[1] ?? '';
      const quote = 'The duty manager approves refunds';
      return JSON.stringify({
        coverage: [
          {
            criterion,
            sectionId: 'service',
            paragraphIndex: 1,
            quote,
            reason: 'The duty manager now owns approvals after logging.',
          },
        ],
        findings: [],
        closureDecisions:
          mode === 'unconfirmed' ? [] : [{ id, closed: true, evidenceQuote: quote }],
      });
    },
  } satisfies Partial<DispatchApi> as unknown as DispatchApi;
  const result = await runMissionPipeline(mission, { api });
  assert.equal(result.status, 'completed', JSON.stringify(result.messages?.slice(-1)));
  const b = result.blackboard;
  const doc = b.exports.find((e) => e.fileName.endsWith('.docx'))!;
  const xml = await (
    await JSZip.loadAsync(doc.dataUrl!.split(',')[1], { base64: true })
  )
    .file('word/document.xml')!
    .async('text');
  return { order, proposals, reviews, reviewPrompts, writerPrompts, b, xml, label: doc.label, status: deliveryStatus(result) };
}
test('independent major is repaired, checked against the same criterion, and exported from the reviewed version', async () => {
  const { b, xml, proposals, reviews } = await dispatch('accepted');
  assert.equal(proposals, 1);
  assert.equal(reviews, 2);
  assert.match(xml, /duty manager approves refunds/);
  assert.match(xml, /keep customer information private/);
  const ticket = b.independentReview!.findings.find(
    (f) => f.verification === 'independent_rereview',
  )!;
  assert.equal(ticket.status, 'closed');
  assert.equal(ticket.closedInVersionId, b.manuscriptVersions!.at(-1)!.id);
  assert.equal(b.independentReview!.coverageComplete, true);
});
for (const mode of ['significant', 'unconfirmed', 'down', 'exhausted', 'deleted'])
  test(`no unverified replacement leaks to Word when ${mode}`, async () => {
    const { b, xml, proposals, label } = await dispatch(mode);
    assert.equal(proposals, mode === 'exhausted' ? 0 : 1);
    assert.doesNotMatch(xml, /duty manager approves refunds/);
    assert.equal(b.independentReview!.openMajor, 1);
    assert.match(label, /nháp/i);
    if (mode === 'significant')
      assert.equal(b.pendingRevisions?.[0].baseVersionId, b.manuscriptVersions!.at(-1)!.id);
  });
test('all confirmed repairs within the review budget reach the Word artifact together', async () => {
  const { b, xml, proposals } = await dispatch('multiple');
  assert.equal(
    proposals,
    2,
    JSON.stringify([
      b.independentReview?.notes,
      b.independentReview?.findings.map((f) => [f.id, f.problem]),
    ]),
  );
  assert.equal(b.independentReview!.openMajor, 0);
  assert.match(xml, /HR arranges privacy training/);
  assert.match(xml, /duty manager approves/);
  assert.equal(b.auditSummary!.patchedCount, 2);
  assert.ok(b.auditSummary!.totalIssuesFound >= 2);
});

test('handoff reports material edits waiting for the author', async () => {
  const { status } = await dispatch('significant');
  assert.match(status.message, /1 đề xuất cần tác giả duyệt/);
});

test('all edits remain available when one of two proposals needs author approval', async () => {
  const { b, xml, proposals } = await dispatch('mixed');
  assert.equal(proposals, 2);
  assert.doesNotMatch(xml, /duty manager approves|HR arranges privacy training/);
  assert.equal(b.pendingRevisions?.length, 2);
  assert.ok(b.pendingRevisions?.some((p) => p.proposedText.includes('duty manager approves')));
  assert.ok(b.pendingRevisions?.some((p) => p.proposedText.includes('250 euros')));
});
test('outline matches the version sent to Word after an accepted repair', async () => {
  const { b } = await dispatch('accepted');
  assert.deepEqual(b.outlineSections, b.writerSession!.outline);
});

test('a separate unchanged paragraph remains eligible for explicit review after another approval', async () => {
  const { order, b } = await dispatch('mixed');
  const [one, two] = b.pendingRevisions!;
  const finding = (id: string) => b.independentReview!.findings.find((f) => f.id === id)!;
  const result = applyApprovedPendingRevision({
    order,
    session: b.writerSession!,
    versions: b.manuscriptVersions!,
    pending: one,
    finding: finding(one.findingId),
    pendingRevisions: [one, two],
  });
  assert.equal(result.applied, true);
  assert.doesNotMatch(result.session.outline[0].content, /duty manager approves/);
  assert.equal(result.remainingPending?.[0]?.baseVersionId, result.version!.id);
  assert.equal(result.remainingPending!.length, 1);
  const next = applyApprovedPendingRevision({
    order,
    session: result.session,
    versions: [...b.manuscriptVersions!, result.version!],
    pending: result.remainingPending![0],
    finding: finding(two.findingId),
  });
  assert.equal(next.applied, true);
  assert.match(next.session.outline[0].content, /duty manager approves/);
  assert.match(next.session.outline[0].content, /250 euros/);
});
for (const mode of ['echo','feedback']) {
  test(`reject an editing instruction in a replacement before review or approval (${mode})`, async () => {
    const { b, xml, reviews, proposals } = await dispatch(mode);
    assert.equal(proposals,1);
    assert.equal(reviews,1);
    assert.equal(b.pendingRevisions?.length ?? 0,0);
    assert.doesNotMatch(xml,/Explain who can approve|The answer should include/);
    assert.ok(b.independentReview?.findings.some(f=>f.status==='open'));
  });
}

for (const mode of ['padding', 'concise']) {
  test(`ask once for a focused edit before offering expansion to an author (${mode})`, async () => {
    const { b, xml, proposals, reviews } = await dispatch(mode);
    assert.equal(proposals, 2);
    assert.doesNotMatch(xml, /growth and success/);
    assert.equal(b.pendingRevisions?.length ?? 0, 0);
    if (mode === 'concise') {
      assert.equal(reviews, 2);
      assert.match(xml, /duty manager approves/);
      assert.equal(b.independentReview!.openMajor, 0);
    } else {
      assert.equal(reviews, 1);
      assert.equal(b.independentReview!.openMajor, 1);
      assert.match(b.independentReview!.notes.join(' '), /quá dài|lặp/);
    }
  });
}

for (const mode of ['promise', 'imperative', 'contradiction', 'distant', 'causal']) {
  test(`never submit a writer pledge, appended command or contradictory afterthought (${mode})`, async () => {
    const { b, xml, reviews } = await dispatch(mode);
    assert.equal(b.pendingRevisions?.length ?? 0, 0);
    assert.equal(reviews, 1);
    assert.equal(b.independentReview!.openMajor, 1);
    assert.doesNotMatch(xml, /I will include|Implement proactive|underdeveloped or missing|leads to delivery delays/);
    assert.match(b.independentReview!.notes.join(' '), /chỉ dẫn chung|kết luận mâu thuẫn/);
  });
}

// Exercise the approval boundary directly; every API is a local stub.
import { repairAfterReview } from '../../src/lib/dispatchRoom/repairAfterReview';
import { createManuscriptVersion } from '../../src/lib/dispatchRoom/independentReview';
async function proposalBoundary(before: string, proposed: string, repair = 'Address the identified gap with evidence.', rubric = criterion) {
  const { order, b } = await dispatch('significant');
  const session = { ...b.writerSession!, outline: b.writerSession!.outline.map((s, i) => i ? s : { ...s, content: before }) };
  const version = createManuscriptVersion(session, 'ai_revision', 1);
  const budget = { roundsUsed: 0, maxRounds: 2, exhausted: false };
  const first = b.independentReview!;
  const finding = { ...first.findings.find(f => f.verification === 'independent_rereview')!, beforeText: before, criterion: rubric, fixInstruction: repair, requiresAuthorApproval: true };
  const input = { ...b, writerSession: session, manuscriptVersions: [version], pendingRevisions: [], reviewBudget: budget,
    independentReview: { ...first, versionId: version.id, budget, findings: [finding] } };
  let proposals = 0;
  const result = await repairAfterReview(order, input, {
    callAi: async ({ role }) => { assert.equal(role, 'academic_writer'); proposals++; return proposed; },
    auditPaper: async () => { assert.fail('Rejected or pending proposals must not reach the auditor'); },
  } satisfies Partial<DispatchApi> as unknown as DispatchApi);
  assert.equal(proposals, 1);
  assert.equal(result.writerSession, undefined);
  assert.equal(result.manuscriptVersions, undefined);
  assert.equal(result.independentReview!.findings[0].status, 'open');
  assert.equal(input.writerSession.outline[0].content, before);
  return result;
}
const pending184 = [
  {
    "id": "RF-1-6",
    "proposed": "Reliance on habit suggests status quo bias: managers might retain an ordering routine despite stock-outs. Verify if any routine caused shortages to confirm status quo bias. Dominant speakers are a separate group problem: persuasive confidence could outweigh quieter employees' operational evidence. This is evidenced more directly than groupthink, which would require evidence of pressure toward unanimity. I would record rejected alternatives and dissent to check whether either problem persists.",
    "before": "Reliance on habit suggests status quo bias: managers might retain an ordering routine despite stock-outs. The case does not establish that any particular routine caused shortages. Dominant speakers are a separate group problem: persuasive confidence could outweigh quieter employees' operational evidence. This is evidenced more directly than groupthink, which would require evidence of pressure toward unanimity. I would record rejected alternatives and dissent to check whether either problem persists."
  },
  {
    "id": "RF-1-1",
    "proposed": "POM Chapters 1 and 2, Chapter 1, Management describes coordinating people, time, money and information toward a goal. I interpret management as coordinating people, time, money and information toward a goal. The brief reports delivery delays and poor departmental communication; this suggests coordination deserves investigation, although it does not establish the cause of every delay.",
    "before": "POM Chapters 1 and 2, Chapter 1, Management describes coordinating people, time, money and information toward a goal. I interpret management as making these resources work together through decisions whose results managers check. The brief reports delivery delays and poor departmental communication; this suggests coordination deserves investigation, although it does not establish the cause of every delay."
  },
  {
    "id": "RF-1-3",
    "proposed": "As operations director, I would trace a reported delivery delay through the connected management cycle. Planning would set a proposed standard: promise delivery only after stock and dispatch capacity are confirmed. Organising would assign purchasing to confirm availability, operations to allocate dispatch capacity and customer service to communicate the promise. Leading would involve explaining the standard and inviting staff to identify impractical steps. Controlling would compare promised and actual delivery times and examine exceptions weekly. Supervisors would approve routine orders meeting the standard; the operations director would decide exceptions. Evidence of unavailable stock or unsafe workloads would reverse approval.",
    "before": "As operations director, I would trace a reported delivery delay through one management cycle. Planning would set a proposed standard: promise delivery only after stock and dispatch capacity are confirmed. Organising would assign purchasing to confirm availability, operations to allocate dispatch capacity and customer service to communicate the promise. Leading would involve explaining the standard and inviting staff to identify impractical steps. Controlling would compare promised and actual delivery times and examine exceptions weekly. Supervisors would approve routine orders meeting the standard; the operations director would decide exceptions. Evidence of unavailable stock or unsafe workloads would reverse approval."
  },
  {
    "id": "RF-1-8",
    "proposed": "Supervisors would correct operational delivery exceptions daily; department heads would tactically revise staffing after reviews. Strategically, the chief executive would expand only if On-time delivery and Timely complaint resolution both meet their proposed targets without falling below their respective baselines and affordable capacity is available; conflicting results would pause expansion and reopen investment. Because recorded information already exists, this is feasible to test. Funding coaching reduces immediate coverage; rushed complaint closure risks misleading success. Protected hours and customer validation would address these risks, with improved customer satisfaction and reduced service disruptions as the expected, measurable benefits.",
    "before": "Supervisors would correct operational delivery exceptions daily; department heads would tactically revise staffing after reviews. Strategically, the chief executive would expand only if On-time delivery and Timely complaint resolution both meet their proposed targets without falling below their respective baselines and affordable capacity is available; conflicting results would pause expansion and reopen investment. Because recorded information already exists, this is feasible to test. Funding coaching reduces immediate coverage; rushed complaint closure risks misleading success. Protected hours and customer validation would address these risks, with more dependable service as the expected, unproven benefit."
  }
];
for (const sample of pending184) {
  test(`reject pending regression ${sample.id} without closing or proposing it`, async () => {
    const result = await proposalBoundary(sample.before, sample.proposed);
    assert.equal(result.pendingRevisions?.length ?? 0, 0);
    assert.ok(result.independentReview!.notes.length > 0);
  });
}
const wordingCases = [
  { name: 'verification command away from ending', before: initial, proposed: initial + ' Verify whether receipts establish the reason for refunds. Finance logs the outcome.', reject: true },
  { name: 'a new definition echo in another topic', before: 'The handbook defines leadership as guiding people toward a shared goal. I interpret leadership as helping staff decide priorities and learn from feedback.', proposed: 'The handbook defines leadership as guiding people toward a shared goal. I interpret leadership as guiding people toward a shared goal.', reject: true },
  { name: 'merely relabelling an existing process', before: 'The team uses a review process to compare complaints with receipts before approving refunds.', proposed: 'The team uses an integrated review process to compare complaints with receipts before approving refunds.', reject: true },
  { name: 'loss of limitation despite unrelated uncertainty', before: 'The expected improvement in customer trust is unproven. Costs might rise during training.', proposed: 'The expected improvement in customer trust is measurable. Costs might rise during training.', reject: true },
  { name: 'an assigned verification task', before: initial, proposed: fixed + ' Finance would verify whether the refund matches the receipt.', reject: false },
  { name: 'an operational quoted instruction', before: initial, proposed: fixed + ' The checklist reads: "Verify if the receipt matches the refund."', reject: false },
  { name: 'a substantive definition interpretation', before: 'The handbook defines leadership as guiding people toward a shared goal.', proposed: 'The handbook defines leadership as guiding people toward a shared goal. I interpret leadership as helping staff decide priorities and learn from feedback.', reject: false },
  { name: 'a responsibility correction with few changed words', before: 'The finance clerk approves refunds after checking the receipt.', proposed: 'The duty manager approves refunds after checking the receipt.', reject: false },
  { name: 'a meaningful restriction with few changed words', before: 'Managers approve requests after checking available capacity.', proposed: 'Managers approve requests only after checking available capacity.', reject: false },
  { name: 'an equivalent explicit qualification', before: 'Improved customer trust is an expected, unproven benefit.', proposed: 'Improved customer trust is an expected benefit that has not yet been demonstrated.', reject: false },
  { name: 'a preserved qualifier plus actual repair', before: 'Improved customer trust is an expected, unproven benefit.', proposed: 'Improved customer trust is an expected, unproven benefit. Finance would compare refund records with receipts each week.', reject: false },
];
for (const sample of wordingCases) {
  test(`proposal boundary: ${sample.name}`, async () => {
    const result = await proposalBoundary(sample.before, sample.proposed);
    assert.equal(result.pendingRevisions?.length ?? 0, sample.reject ? 0 : 1);
    if (!sample.reject) assert.equal(result.pendingRevisions![0].proposedText, sample.proposed);
  });
}

for (const mode of ['injectedExperience', 'inventedInterview', 'addedWitness', 'fabricatedInstruction']) {
  test(`review must not manufacture the author's experiences in the Word output: ${mode}`, async () => {
    const { b, xml, label, reviews, proposals } = await dispatch(mode);
    assert.equal(proposals, mode === 'fabricatedInstruction' ? 0 : 1);
    assert.equal(reviews, 1);
    assert.doesNotMatch(xml, /In my experience|We interviewed|personally observed|duty manager approves/i);
    assert.match(label, /nháp/i);
    assert.equal(b.independentReview!.openMajor, 1);
    assert.match(b.independentReview!.notes.join(' '), /trải nghiệm|lời chứng/i);
  });
}
test('first person recommendation remains eligible for a verified repair', async () => {
  assert.match((await dispatch('recommendation')).xml, /I propose a second review/);
});

test('a second review receives both versions with the applicable source task', async () => {
  const { reviewPrompts } = await dispatch('accepted');
  assert.ok(reviewPrompts[1].includes(fixed));
  assert.equal(reviewPrompts[1].split(initial).length - 1, 2);
  assert.match(reviewPrompts[1], /Write an English report on service desk responsibilities/);
});
test('overlapping issues use one request with both criteria and adjacent context', async () => {
  const {writerPrompts} = await dispatch('overlap');
  assert.equal(writerPrompts.length,1);
  assert.ok(writerPrompts[0].includes(criterion));
  assert.ok(writerPrompts[0].includes(other));
  assert.match(writerPrompts[0],/keep customer information private/);
});

const decision = 'A supervisor would explain why staff can refuse an unsafe request. Staff could challenge a rushed approval without penalty.';
const policy = 'The mission is reliable service. The vision is wider access. Shared values guide our strategy for growth.';
const scope = 'T2.1: Mission, vision, values and strategy analysis (4)';
for (const [name, before, after, deny] of [
  ['appended grading', decision, decision + ' The distinction between a leader and a manager is not clearly applied to the case, as procedures take priority.', true],
  ['grading first', decision, 'The answer does not adequately explain how the case illustrates this issue. ' + decision, true],
  ['rubric language', decision, decision + ' This paragraph meets the criteria for full marks.', true],
  ['real limitation', decision, decision + ' The case does not establish whether supervisors actually intervened.', false],
  ['actual business problem', decision, decision + ' The approval rule is not clearly applied to requests outside opening hours.', false],
  ['drop one required concept', policy, 'The mission is reliable service. Shared values guide our strategy for growth. Each team would check delivery times before approving expansion.', true],
  ['rewrite a complete list', policy, 'Our strategy translates shared values into action. Our mission of reliable service would support a vision of wider access.', false],
] as const) {
 test(`screen before offering author approval - ${name}`, async()=>{
  const result=await proposalBoundary(before,after,'Use a concrete example.',before===policy?scope:criterion);
  assert.equal(result.pendingRevisions?.length ?? 0,deny?0:1);
  if(deny) assert.match(result.independentReview!.notes.join(' '),/nhận xét|tiêu chí/);
 });
}

test('incomplete review may suggest a located correction but cannot change the manuscript',async()=>{
 const {order,b}=await dispatch('significant');
 const first=b.independentReview!;
 const ticket=first.findings.find(f=>f.verification==='independent_rereview')!;
 const budget={roundsUsed:0,maxRounds:2,exhausted:false};
 for(const valid of [true,false]){
  const review={...first,coverageComplete:false,budget,findings:[{...ticket,requiresAuthorApproval:false}],criteriaMatrix:valid?first.criteriaMatrix:[]};
  const input={...b,independentReview:review,pendingRevisions:[],reviewBudget:budget};
  let calls=0;
  const result=await repairAfterReview(order,input,{
   callAi:async()=>{calls++;return fixed;},auditPaper:async()=>assert.fail('cannot apply changes with incomplete coverage'),
  } as unknown as DispatchApi);
  assert.equal(calls,valid?1:0);
  assert.equal(result.writerSession,undefined);
  assert.equal(result.manuscriptVersions,undefined);
  if(valid){
   assert.equal(result.independentReview?.coverageComplete,false);
   assert.equal(result.pendingRevisions?.[0]?.requiresAuthorApproval,true);
   assert.equal(result.pendingRevisions?.[0]?.findingId,ticket.id);
   assert.equal(result.independentReview?.findings[0].status,'open');
  }else assert.deepEqual(result,{});
 }
});

test('shared paragraph retry preserves original and proposes only a causal addition',async()=>{
 const {order,b}=await dispatch('significant');
 const first=b.independentReview!;
 const ticket=first.findings.find(f=>f.verification==='independent_rereview')!;
 const budget={roundsUsed:0,maxRounds:2,exhausted:false};
 const row=first.criteriaMatrix.find(r=>r.code===ticket.criterionCode)!;
 const other={...row,code:'T9.1',excerpts:[ticket.beforeText!]};
 const review={...first,coverageComplete:false,budget,findings:[ticket],criteriaMatrix:[row,other]};
 const input={...b,independentReview:review,pendingRevisions:[],reviewBudget:budget};
 const addition='Without checking the refund log, the duty manager could approve the same refund twice.';
 const prompts:string[]=[];
 const result=await repairAfterReview(order,input,{
  callAi:async(req:{systemPrompt:string})=>{prompts.push(req.systemPrompt);return prompts.length===1?'The revised framework improves operational outcomes and strengthens coordination across departments.':addition;},
  auditPaper:async()=>assert.fail('cannot apply changes with incomplete coverage'),
 } as unknown as DispatchApi);
 assert.equal(prompts.length,2);
 assert.match(prompts[1],/one additional sentence/);
 assert.equal(result.pendingRevisions?.[0]?.proposedText,ticket.beforeText+' '+addition);
 assert.equal(result.writerSession,undefined);
});

test('shared paragraph rejects a causal addition unrelated to the refund criterion',async()=>{
 const {order,b}=await dispatch('significant');
 const first=b.independentReview!;
 const ticket=first.findings.find(f=>f.verification==='independent_rereview')!;
 const budget={roundsUsed:0,maxRounds:2,exhausted:false};
 const row=first.criteriaMatrix.find(r=>r.code===ticket.criterionCode)!;
 const other={...row,code:'T9.1',excerpts:[ticket.beforeText!]};
 const review={...first,coverageComplete:false,budget,findings:[ticket],criteriaMatrix:[row,other]};
 const input={...b,independentReview:review,pendingRevisions:[],reviewBudget:budget};
 const addition='If the step of limiting waste fails, it could lead to increased perishable stock.';
 const prompts:string[]=[];
 const result=await repairAfterReview(order,input,{
  callAi:async(req:{systemPrompt:string})=>{prompts.push(req.systemPrompt);return prompts.length===1?'The revised framework improves operational outcomes and strengthens coordination across departments.':addition;},
  auditPaper:async()=>assert.fail('cannot apply changes with incomplete coverage'),
 } as unknown as DispatchApi);
 assert.equal(prompts.length,2);
 assert.match(prompts[1],/one additional sentence/);
 assert.equal(result.pendingRevisions?.length ?? 0,0);
});

test('list punctuation alone cannot resolve an analytical finding',async()=>{
 const {order,b}=await dispatch('significant');
 const first=b.independentReview!;
 const ticket=first.findings.find(f=>f.verification==='independent_rereview')!;
 const budget={roundsUsed:0,maxRounds:2,exhausted:false};
 const review={...first,coverageComplete:false,budget,findings:[ticket]};
 const input={...b,independentReview:review,pendingRevisions:[],reviewBudget:budget};
 const result=await repairAfterReview(order,input,{
  callAi:async()=>ticket.beforeText!.replace(' and ', ', and '),
  auditPaper:async()=>assert.fail('cannot apply changes with incomplete coverage'),
 } as unknown as DispatchApi);
 assert.equal(result.pendingRevisions?.length??0,0);
 assert.equal(result.writerSession,undefined);
});

for(const mode of ['comma','echo']) test(`partial review recovers a ${mode} edit with one grounded proposal`,async()=>{
 const {order,b}=await dispatch('significant');
 const first=b.independentReview!;
 const ticket=first.findings.find(f=>f.verification==='independent_rereview')!;
 const budget={roundsUsed:0,maxRounds:2,exhausted:false};
 const review={...first,coverageComplete:false,budget,findings:[ticket]};
 const input={...b,independentReview:review,pendingRevisions:[],reviewBudget:budget};
 const addition='Without checking the refund log, the duty manager could approve the same refund twice.';
 const prompts:string[]=[];
 const result=await repairAfterReview(order,input,{
  callAi:async(req:{systemPrompt:string})=>{prompts.push(req.systemPrompt);return prompts.length>1?addition:mode==='comma'?ticket.beforeText!.replace(' and ', ', and '):ticket.problem+' '+ticket.fixInstruction+' '+ticket.beforeText;},
  auditPaper:async()=>assert.fail('no auto-apply'),
 } as unknown as DispatchApi);
 assert.equal(prompts.length,2);
 assert.equal(result.pendingRevisions?.[0]?.proposedText,ticket.beforeText+' '+addition);
 assert.equal(result.writerSession,undefined);
});
