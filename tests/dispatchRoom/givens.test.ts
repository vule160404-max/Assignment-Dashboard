import { buildDeterministicBlueprint } from '../../src/lib/dispatchRoom/cognitiveDispatcher';
import test from 'node:test';
import assert from 'node:assert/strict';
import { auditEvidence } from '../../src/lib/dispatchRoom/evidenceAudit';
import { createMissionFromInput } from '../../src/lib/dispatchRoom/orchestrator';
import { createSessionFromWorkOrder } from '../../src/lib/dispatchRoom/specialistWorkers';
import { buildDispatchWritingPrompt } from '../../src/lib/dispatchRoom/writerPrompt';
const prompt = 'There are 143 entries. Remove 12 duplicates. How many remain?';
const check = (content: string) =>
  auditEvidence([{ id: 'x', title: 'Answer', content }], [], undefined, prompt);
test('distinguish verbatim givens and reproducible arithmetic from external sources', () => {
  const result = check('There are 143 entries. 143 - 12 = 131.');
  assert.equal(result.unresolvedClaims.length, 0);
  assert.deepEqual(
    result.claimLedger.map((c) => c.evidenceLevel),
    ['assignment', 'calculation'],
  );
  assert.equal(result.verifiedCitations, 0);
  assert.notEqual(result.status, 'verified');
});
test('no authority for wrong arithmetic, new inputs, unsupported language or spoofed citations', () => {
  for (const s of [
    '143 - 12 = 129.',
    '143 - 10 = 133.',
    'The sample showed 143 deaths.',
    '143 - 12 = 131 patients recovered.',
    '143 - 12 = 131 (Smith, 2022).',
    '143 / 0 = 0.',
    '143 + 12 = 155 = 153.',
  ])
    assert.ok(check(s).unresolvedClaims.length, s);
});
test('a direct exercise asks for auditable calculations and chronological checks', () => {
  const { workOrder, blackboard } = createMissionFromInput({
    prompt,
    blueprint: buildDeterministicBlueprint({ prompt, uploadedFiles: [] }),
  });
  const s = createSessionFromWorkOrder(workOrder, blackboard);
  s.outline = s.outline.slice(0, 1);
  const q = buildDispatchWritingPrompt(s, 0).userPrompt;
  assert.match(q, /chronological order/);
  assert.match(q, /plain arithmetic/);
});

test('date comparison only follows explicit dates and conditions in the assignment', () => {
  const ask = (prompt: string) => {
    const { workOrder, blackboard } = createMissionFromInput({
      prompt,
      blueprint: buildDeterministicBlueprint({ prompt, uploadedFiles: [] }),
    });
    const s = createSessionFromWorkOrder(workOrder, blackboard);
    s.outline = s.outline.slice(0, 1);
    return buildDispatchWritingPrompt(s, 0).userPrompt;
  };
  assert.match(
    ask('Điều 4 giả định có hiệu lực từ 11/9/2024, không hồi tố. Xét giao dịch ngày 2/9/2024.'),
    /02\/09\/2024 < 11\/09\/2024/,
  );
  assert.match(ask('Quy chế hiệu lực 1/5, không hồi tố. Giao dịch 3/5.'), /03\/05 > 01\/05/);
  assert.doesNotMatch(ask('Quy chế hiệu lực 31/2, không hồi tố. Giao dịch 3/5.'), /03\/05 > 31\/02/);
});
test('reject an equality disguised as a fact with units, date parts or ungrounded signs', () => {
  for (const raw of ['Costs: 143%. Total: 12%.', 'Date 12/8. Total 143.', 'Values are -143 and 12.'])
    assert.ok(
      auditEvidence([{ id: 'x', title: 'Answer', content: '143 - 12 = 131.' }], [], undefined, raw)
        .unresolvedClaims.length,
    );
});

test('check all stated remaining amounts against the displayed subtraction, including a conflicting first sentence', () => {
  const { workOrder, blackboard } = createMissionFromInput({
    prompt: 'Chọn phương án trong ngân sách 26 triệu, chi 19 triệu. Tính tiền dư.',
  });
  const session = createSessionFromWorkOrder(workOrder, blackboard);
  const audit = (value: number) => {
    session.outline = [
      {
        ...session.outline[0],
        id: 'one',
        title: 'Kết quả',
        content: `Đề xuất phương án này với ${value} triệu dư. Phép tính là 26 triệu - 19 triệu = 7 triệu. Kết luận còn dư 7 triệu.`,
      },
    ];
    return reviewManuscript(workOrder, session).blockers;
  };
  assert.ok(audit(700).some((msg) => msg.includes('tiền dư')));
  assert.ok(!audit(7).some((msg) => msg.includes('tiền dư')));
});
import { reviewManuscript } from '../../src/lib/dispatchRoom/manuscriptReview';
import { runRubricAuditorWorker } from '../../src/lib/dispatchRoom/specialistWorkers';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';
test('a conflicting budget answer is sent back for repair and checked again', async () => {
  const { workOrder, blackboard } = createMissionFromInput({
    prompt: 'Ngân sách 26 triệu, gói dịch vụ 19 triệu. Tính số tiền dư.',
  });
  const s = createSessionFromWorkOrder(workOrder, blackboard);
  const bad =
    'Phương án này có 20 triệu dư. Tính lại 26 triệu - 19 triệu = 7 triệu. Kết luận số tiền dư là 7 triệu.';
  s.outline = [{ ...s.outline[0], id: 'one', title: 'Kiểm tra lựa chọn', content: bad }];
  let corrections = 0;
  const api = {
    auditPaper: async () => ({ issues: [] }),
    patchSection: async (_s: unknown, _id: string, issues: { id: string }[]) => {
      if (issues.some((x) => x.id.startsWith('calculation_'))) corrections++;
      return { applied: true, content: bad.replace('20 triệu', '7 triệu'), fixedCount: 1 };
    },
  } as unknown as DispatchApi;
  const result = await runRubricAuditorWorker(workOrder, { ...blackboard, writerSession: s }, api);
  assert.equal(corrections, 1);
  assert.doesNotMatch(result.session.outline[0].content, /20 triệu/);
});
