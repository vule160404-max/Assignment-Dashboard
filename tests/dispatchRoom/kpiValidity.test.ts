import test from 'node:test';
import assert from 'node:assert/strict';
import { missingTables } from '../../src/lib/dispatchRoom/requiredTables';

const task =
  'Choose four useful KPIs and explain why each matters. Present the four KPIs in a concise table showing what will be measured and why it matters.';
const table = (
  name: string,
  measure: string,
  purpose = 'Indicates the efficiency of logistics operations',
) => `| KPI | Description | Why It Matters |
|---|---|---|
| Staff turnover | Rate at which employees leave | Measures retention |
| Customer satisfaction | Average customer survey score | Reflects customer experience |
| ${name} | ${measure} | ${purpose} |
| Budget variance | Difference between actual and planned budget | Controls costs |`;

for (const [name, measure] of [
  ['Delivery Delays', 'Time taken to deliver products to customers'],
  ['Late delivery rate', 'Average elapsed time from order placement to arrival'],
  ['Delivery lateness', 'Total delivery duration / completed deliveries'],
])
  test(`reject a duration mislabeled as ${name}`, () => {
    assert.deepEqual(missingTables([task], table(name, measure)), [task]);
  });

test('lateness words in the rationale cannot validate an unrelated measurement', () => {
  assert.deepEqual(
    missingTables(
      [task],
      table(
        'Delivery delays',
        'Time taken to deliver products',
        'Reduce late deliveries beyond promised times',
      ),
    ),
    [task],
  );
});

for (const [name, measure] of [
  ['Delivery delays', 'Minutes delivered after the promised delivery time'],
  ['Late delivery rate', 'Late completed deliveries / completed deliveries x 100'],
  ['Delivery lateness', 'Average positive difference between actual and scheduled arrival time'],
  ['Service time', 'Time taken to deliver products to customers'],
  ['On-time delivery', 'Deliveries within promised window / all deliveries x 100'],
])
  test(`accept a coherent measure: ${name}: ${measure}`, () => {
    assert.deepEqual(missingTables([task], table(name, measure)), []);
  });

test('accept combined KPI/formula columns from the edited manuscript', () => {
  assert.deepEqual(
    missingTables(
      [task],
      `| KPI and formula | Owner / review | Purpose and proposed standard |
|---|---|---|
| Complaint rate = distinct complaint cases / completed transactions x 1,000 | Customer service / weekly | Service reliability |
| Voluntary turnover = voluntary leavers / average headcount x 100 | HR / monthly | Retention |
| Late delivery rate = late completed deliveries / completed deliveries x 100 | Operations / weekly | Find delivery failures |
| Budget variance = (actual improvement spending - approved budget) / approved budget x 100 | Finance / monthly | Fiscal discipline |`,
    ),
    [],
  );
});
