import test from 'node:test';
import assert from 'node:assert/strict';
import {isInstructionEcho} from '../../src/lib/dispatchRoom/repairAfterReview';

test('alignment restatement does not qualify as a concrete strategy repair',()=>{
 const before='Pilot expansion only with spare delivery capacity.';
 const fix="Align the mission with the case's growth direction and ensure it reflects the company's values.";
 const echo='To ensure alignment, the mission must directly support growth goals, as without this connection, expansion risks undermining customer trust and operational stability.';
 const action='To ensure alignment, the mission must directly support growth goals by reserving vehicles for confirmed deliveries before opening a new route.';
 const check=(addition:string)=>isInstructionEcho(before,`${before} ${addition}`,fix);
 assert.equal(check(action),false);
 assert.equal(check(echo+' '+action),false);
 assert.equal(isInstructionEcho(echo,echo+' '+before,fix),false);
 assert.equal(check(echo),true);
});

test('reject circular alignment advice across topics but retain concrete decisions and explanations',()=>{
 const before='We will test expansion in one region.';
 const cases:[string,string,string][]=[
  ['Align the mission with growth goals and company values.', 'Our mission should reflect growth objectives because a lack of alignment could hurt trust and stability.', 'Our mission should reflect growth objectives by accepting new orders only when a driver is available.'],
  ['Connect the training plan to retention goals and explain the relationship.', 'The training plan must support retention goals, as a failure to do so risks undermining morale.', 'The training plan must support retention goals by moving coaching into paid hours so employees can avoid overtime.'],
  ['Link the budget to service priorities and explain the trade-off.', 'The budget should be aligned with service priorities because misalignment threatens performance.', 'The budget should be aligned with service priorities. Reserve funds for weekend cover before approving new advertising.']
 ];
 for(const [fix,warning,action] of cases){
  assert.equal(isInstructionEcho(before,`${before} ${action}`,fix),false,action);
  assert.equal(isInstructionEcho(before,`${before} ${warning}`,fix),true,warning);
 }
});

import {losesCitedEvidence} from '../../src/lib/dispatchRoom/repairAfterReview';

test('protect a feasibility inequality in its original table cell during a prose repair',()=>{
 const formula='checks/shift × estimated cases prevented/check ≥ target fraction × baseline cases/shift.';
 const before=`| Goal | Action |\n| --- | --- |\n| Quality | Check one order. Both goals at equal volume: ${formula} |\n| Dispatch | Check one trip. |`;
 const after=before.replace(formula,'');
 assert.equal(losesCitedEvidence(before,before.replace('one order','one confirmed order'),[]),false);
 assert.equal(losesCitedEvidence(before,before.replace(' ≥ ',' >= '),[]),false);
 assert.equal(losesCitedEvidence(before,after,[]),true);
 assert.equal(losesCitedEvidence(before,after.replace('one trip.',`one trip. ${formula}`),[]),true);
 assert.equal(losesCitedEvidence(before,before.replace('≥','≤'),[]),true);
});
