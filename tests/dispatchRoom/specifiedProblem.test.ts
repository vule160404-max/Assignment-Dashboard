import test from 'node:test';
import assert from 'node:assert/strict';
import { supportsSpecifiedProblem as supports } from '../../src/lib/dispatchRoom/specifiedProblem.ts';

const circuit = 'Ideal circuit exercise: two resistors 8 ohms and 8 ohms in parallel on a 24 V source. Calculate equivalent resistance, total current and power with units; verify branch currents.';
const policy = 'Fictional policy only: Section Q permits appeals within 8 calendar days after notification. Exclude notification day; count all later calendar days. Notification is April 27; appeal May 5. Determine deadline and timeliness, applying the fictional rule without citing real law.';

test('derives ideal parallel circuit quantities from supplied values', () => {
  for (const claim of [
    'For the ideal parallel circuit, 1/R = 1/8 + 1/8 = 1/4, so R = 4 ohms.',
    'The source current is I = 6 A from 24 / 4.',
    'Total power is P = 144 W from 24 times 6.',
    'Branch currents are 3 A and 3 A, whose sum is 6 A.',
    'Both branches have the full 24 V supply voltage, as required for parallel resistors.',
  ]) assert.equal(supports(claim, circuit), true, claim);
});

test('rejects incorrect arithmetic, units, topology and additional claims', () => {
  for (const claim of [
    'The source current is I = 8 A from 24 / 4.',
    'The source current is I = 6 W from 24 / 4.',
    'The source current is I = 6 A from 24 + 4.',
    'Total power is P = 144 W from 24 divided by 6.',
    'Branch currents are 2 A and 4 A, whose sum is 6 A.',
    'The source current is I = 6 A from 24 / 4. The circuit is safe.',
    'Both branches have the full 24 V supply voltage, as required for parallel resistors, and last forever.',
  ]) assert.equal(supports(claim, circuit), false, claim);
  assert.equal(supports('R = 4 ohms.', circuit.replace('parallel', 'series')), false);
  assert.equal(supports('R = 4 ohms.', circuit.replace('8 ohms', '0 ohms')), false);
});

test('derives calendar dates across month boundaries', () => {
  for (const claim of [
    'Under fictional Section Q, exclude April 27, the notification day.',
    'April 28 is day 1 and May 5 is day 8.',
    'The deadline is therefore May 5 and the appeal is timely when filed that day.',
  ]) assert.equal(supports(claim, policy), true, claim);
  for (const claim of [
    'April 27 is day 1 and May 4 is day 8.',
    'The deadline is therefore May 5 and the appeal is late when filed that day.',
    'The deadline is therefore May 5 and the appeal is timely when filed that day. Compensation is mandatory.',
    'Under fictional Section Z, exclude April 27, the notification day.',
  ]) assert.equal(supports(claim, policy), false, claim);
  assert.equal(supports('May 5 is day 8.', policy.replace('Exclude notification day', 'Include notification day')), false);
  assert.equal(supports('May 5 is day 8.', policy.replace('April 27', 'April 31')), false);
});

test('uses further values and refuses unsupported input conditions', () => {
  const variant = circuit.replace('8 ohms and 8 ohms', '2.5 ohms and 10 ohms').replace('24 V', '5 V');
  assert.equal(supports('R = 2 ohms.', variant), true);
  assert.equal(supports('The source current is I = 2.5 A from 5 / 2.', variant), true);
  assert.equal(supports('Total power is P = 12.5 W from 5 times 2.5.', variant), true);
  assert.equal(supports('Branch currents are 2 A and 0.5 A, whose sum is 2.5 A.', variant), true);
  assert.equal(supports('R = 2 ohms.', variant + ' One resistor is disconnected.'), false);
  assert.equal(supports('R = 2 ohms and the device is safe.', variant), false);
});

test('requires unambiguous dates and respects late filing and explicit leap years', () => {
  const late = policy.replace('appeal May 5', 'appeal May 6');
  assert.equal(supports('The deadline is May 5 and the appeal is late.', late), true);
  assert.equal(supports('The deadline is May 5 and the appeal is late when filed that day.', late), false);
  const leap = policy.replace('April 27', 'February 25, 2024').replace('May 5', 'March 4, 2024');
  assert.equal(supports('The deadline is March 4, 2024 and the appeal is timely when filed that day.', leap), true);
  assert.equal(supports('The deadline is March 4 and the appeal is timely when filed that day.', leap.replaceAll(', 2024', '')), false);
  assert.equal(supports('May 5 is day 8.', policy.replace('April 27', 'February 29, 2023')), false);
  assert.equal(supports('May 5 is day 8.', policy + ' Public holidays do not count.'), false);
  assert.equal(supports('May 5 is day 8.', policy.replace('calendar', 'business')), false);
});
import {auditEvidence} from '../../src/lib/dispatchRoom/evidenceAudit';
test('format instructions do not suppress checking of supplied rules and derived quantities',()=>{
  const suffix=' Write one short section; no external sources required.';
  for(const [brief,right,wrong] of [[policy,'May 5 is day 8.','May 5 is day 7.'],[circuit,'R = 4 ohms.','R = 16 ohms.']]){
    const inspect=(content:string)=>auditEvidence([{id:'a',title:'Analysis',content}],[],undefined,brief+suffix);
    assert.equal(inspect(right).unresolvedClaims.length,0);
    assert.equal(inspect(wrong).unresolvedClaims.length,1);
    assert.equal(inspect(right).claimLedger[0].evidenceLevel,'calculation');
  }
});
