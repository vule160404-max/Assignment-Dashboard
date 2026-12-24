import test from 'node:test';
import assert from 'node:assert/strict';
import { connectedCase, focusedManagement } from '../../src/lib/dispatchRoom/connectedCase';

const cycle = 'Define management. Explain why planning, organising, leading and controlling must work as one connected management cycle. Explain the consequences of reactive management.';
const leadership = 'Evaluate leadership, power and employee motivation. Apply one leadership approach from class. Recommend two practical leadership actions to improve motivation, trust and staff retention.';
const repairCase = 'Vale Repairs has three workshops. Supervisors cannot approve routine repairs. Experienced mechanics feel ignored and overworked. Managers record repeat visits without correcting problems.';

test('management cycle aid follows one case problem through correction into a revised plan', () => {
  const result = connectedCase(cycle, repairCase, 300);
  assert.match(result, /same (?:case )?problem/i);
  assert.match(result, /planning[\s\S]*organising[\s\S]*leading[\s\S]*controlling/i);
  assert.match(result, /next plan/i);
  assert.match(result, /reactive[\s\S]*(?:recur|repeat)/i);
  assert.match(result, /proposed/i);
  assert.match(result, /300 words/);
});

const definition = (term: string, meaning: string) => `Concept source: Course handout, Chapter 1, ${term}. Definition: ${meaning}`;
const concepts = [
  definition('Management', 'Use resources to achieve goals.'),
  definition('Controlling', 'Compare results with goals and correct problems.'),
  definition('Productivity', 'UNRELATED OUTPUT DEFINITION'),
  definition('Manager and leader', 'The roles overlap; titles do not guarantee leadership.'),
  definition('Legitimate', 'Power from a formal position.'),
  definition('Referent', 'Power from respect and trust.'),
  definition('Transactional leadership', 'Exchange rewards for performance.'),
  definition('Transformational leadership', 'Create shared direction and commitment to change.'),
];

test('focused cycle retains case facts and supplies a short applied cycle without citation machinery', () => {
  const result = focusedManagement(cycle, repairCase, concepts, 300);
  assert.ok(result.includes(repairCase));
  assert.match(result, /planning[\s\S]*organising[\s\S]*leading[\s\S]*controlling/i);
  assert.match(result, /next plan/i);
  assert.match(result, /reactive/i);
  assert.match(result, /Management: Use resources/);
  assert.match(result, /300 words/);
  assert.match(result, /paragraphs only/i);
  assert.doesNotMatch(result, /Concept source|Course handout|Chapter 1|Definition:|UNRELATED|Transactional|Transformational/);
  assert.ok(result.split(/\s+/).length < 260);
});

test('focused leadership selects one supplied approach and requests two observable interventions', () => {
  const result = focusedManagement(leadership, repairCase, concepts, 400);
  assert.ok(result.includes(repairCase));
  assert.match(result, /Transformational leadership: Create shared direction/);
  assert.doesNotMatch(result, /Transactional|UNRELATED|Concept source|Chapter 1/);
  assert.match(result, /two[\s\S]*actions/i);
  assert.match(result, /workload/i);
  assert.match(result, /trust[\s\S]*retention/i);
  assert.match(result, /propos/i);
  assert.ok(result.split(/\s+/).length < 300);
});

test('focused routing rejects unrelated tasks, absent facts and unsupported theory', () => {
  assert.equal(focusedManagement('Design a control system.', repairCase, concepts, 200), '');
  assert.equal(focusedManagement(cycle, ' ', concepts, 200), '');
  assert.equal(focusedManagement(cycle, repairCase, [], 200), '');
  assert.equal(focusedManagement(leadership, repairCase, concepts.slice(0, 6), 200), '');
});

test('focused approach fallback uses only supplied definitions and sanitises word budgets', () => {
  const result = focusedManagement('Recommend TWO\n practical leadership actions.', repairCase, concepts.slice(0, 7), NaN);
  assert.match(result, /Transactional leadership: Exchange rewards/);
  assert.doesNotMatch(result, /Transformational|NaN|Infinity|undefined/);
  assert.match(focusedManagement(cycle, repairCase, concepts, 220.8), /220 words/);
});

test('leadership aid connects two distinct actions to observable behaviour and retention checks', () => {
  const result = connectedCase(leadership, repairCase, 400);
  assert.match(result, /same supervisor/i);
  assert.match(result, /position power[\s\S]*personal power/i);
  assert.match(result, /two distinct actions/i);
  assert.match(result, /workload/i);
  assert.match(result, /trust[\s\S]*retention/i);
  assert.match(result, /baseline/i);
  assert.match(result, /400 words/);
  assert.doesNotMatch(result, /planning[\s\S]*organising[\s\S]*leading[\s\S]*controlling/i);
});

test('unrelated sections and absent case material do not activate the aid', () => {
  for (const guidance of ['', 'Analyse the planning problem and cascade two SMART goals.', 'Improve decision-making and communication.', 'Design a control system and a 90-day leadership improvement plan.']) {
    assert.equal(connectedCase(guidance, repairCase, 400), '');
  }
  assert.equal(connectedCase(cycle, '  \n ', 300), '');
});

test('routing tolerates spacing and American spelling without relying on task numbers', () => {
  assert.ok(connectedCase('Explain planning, organizing, leading and controlling as an integrated management cycle.', repairCase, 220));
  assert.ok(connectedCase('Recommend TWO\n practical leadership actions for motivation and retention.', repairCase, 220));
});

test('aid transfers to different cases without importing company facts or unsupported measurements', () => {
  const result = connectedCase(leadership, 'Harbour Museum records visitor complaints. Staff report unclear responsibilities.', 250);
  assert.doesNotMatch(result, /\b(?:Vale|Repairs|mechanics|LotusFresh|420|22 stores|high staff turnover)\b/i);
  assert.match(result, /case evidence/i);
  assert.match(result, /(?:do not|never) invent/i);
  assert.match(result, /(?:not|never)[\s\S]*causation/i);
});

test('invalid word budgets never become output instructions', () => {
  for (const words of [0, -100, Number.NaN, Number.POSITIVE_INFINITY]) {
    const result = connectedCase(cycle, repairCase, words);
    assert.ok(result);
    assert.doesNotMatch(result, /(?:NaN|Infinity|-100|0) words/);
  }
});
