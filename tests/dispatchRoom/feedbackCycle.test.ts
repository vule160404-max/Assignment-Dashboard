import test from 'node:test';
import assert from 'node:assert/strict';
import {argumentChecks} from '../../src/lib/dispatchRoom/manuscriptReview';
test('management feedback connects outcomes to planning without losing the definition',()=>{
 const requirements=['Explain planning, organising, leading and controlling as a connected cycle.'];
 for(const [cause,missing] of [['actual results shape the next plan',false],['results do not shape the next plan',true],['staff shape the next plan',true],['outcomes shape future plans',false]] as const){
  const text=`Management involves planning goals, organising resources, leading staff and controlling performance so that ${cause}. Emergency transfers may exhaust staff. Planning, organizing, leading, and controlling are interdependent processes that use resources to achieve a goal.`;
  assert.equal(argumentChecks(requirements,text).some(c=>c.instruction.includes('95 words')),missing,cause);
 }
});
