import test from 'node:test';
import assert from 'node:assert/strict';
import { argumentChecks } from '../../src/lib/dispatchRoom/manuscriptReview';

const smart = ['Write two SMART goals and show how they cascade.'];
const goals = `Orchid Services proposes targets conditional on a baseline and capacity review.
All figures below are proposed targets.
| Goal | Proposed Target | Deadline | Department Action | Team Action |
|---|---|---|---|---|
| Reliable collection | 94% within agreed window | Day 80 | Operations aligns routes with confirmed bookings | Staff release feasible bookings and record missed collections |
| Durable repairs | 88% of repairs remain effective for 12 days | Day 80 | Service assigns owners and removes verified causes | Staff verify repairs and log recurrence |
A pilot tests feasibility: required labour minutes equal bookings multiplied by observed handling time; available paid minutes must cover repairs too.`;
const plan = '| Action | Responsibility | Owner | Timing | KPI | Expected outcome |\n|---|---|---|---|---|---|\n| Protect coaching | Fiscal and staffing | Finance | Day 80 | Cost | Affordable learning |\n\n';
const riskReq = ['Present an action-plan table and discuss risks.'];
const controlsReq = ['Include examples of strategic, tactical and operational control.'];
const controls = 'Operationally, supervisors check overdue bookings daily and revise schedules. Tactically, operations reviews completed repairs weekly against targets and investigates shortfalls. Strategically, directors compare cost against the approved budget at days 40 and 80 before revising investment.';

test('observable cascade actions with a capacity test need no invented team percentages', () => {
  assert.deepEqual(argumentChecks(smart, goals), []);
  assert.ok(argumentChecks(smart, goals.replace('Staff verify repairs and log recurrence', 'Staff try harder')).length);
  assert.ok(argumentChecks(smart, goals.replace('Operations aligns routes with confirmed bookings', 'Operations supports excellence')).length);
});
test('implicit resource conflict plus concrete mitigation is a plan risk', () => {
  const discussion = 'Paid coaching competes with collection coverage. Supervisors would replace duties, not add unpaid hours; finance would verify affordability. This protects learning time.';
  assert.deepEqual(argumentChecks(riskReq, plan + discussion), []);
  assert.ok(argumentChecks(riskReq, plan + 'Finance verifies affordability. Coaching improves confidence.').length);
  assert.ok(argumentChecks(riskReq, plan + 'Paid coaching competes with coverage. Finance verifies affordability.').length);
});
test('named review dates count as cadence while a missing benchmark still fails', () => {
  assert.deepEqual(argumentChecks(controlsReq, controls), []);
  assert.ok(argumentChecks(controlsReq, controls.replace('against the approved budget ', '')).length);
  assert.ok(argumentChecks(controlsReq, controls.replace('at days 40 and 80 ', '')).length);
  assert.ok(argumentChecks(controlsReq, controls.replace('before revising investment', '')).length);
});
