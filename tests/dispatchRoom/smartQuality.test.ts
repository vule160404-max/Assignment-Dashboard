import test from 'node:test';
import assert from 'node:assert/strict';
import { missingTables } from '../../src/lib/dispatchRoom/requiredTables';

const task =
  'Write two SMART goals and show their cascade from top management to departments and teams. Present the two goals and their cascade in a table. Label any target figures as proposed targets.';
const header =
  '| Goal | Proposed Target | Deadline | Management Decision | Department Action | Team Action |\n|---|---|---|---|---|---|\n';
const good = [
  [
    'Improve coordination',
    'Resolve 90% of handoff issues each week',
    '6 months',
    'Directors approve the escalation policy',
    'Operations reviews handoffs weekly',
    'Staff record missed handoffs daily',
  ],
  [
    'Improve service reliability',
    'Reduce complaint rate by 15%',
    '9 months',
    'Executives allocate the service budget',
    'Customer service reviews complaints weekly',
    'Staff log complaints after each shift',
  ],
];
const render = (rows: string[][]) => header + rows.map((row) => '| ' + row.join(' | ') + ' |').join('\n');
const changed = (column: number, value: string) =>
  good.map((row, i) => row.map((cell, j) => (i === 0 && j === column ? value : cell)));

test('rejects the anonymised deadline-only SMART table from a completed manuscript', () => {
  const rows = [
    [
      'Improve coordination',
      'Establish a planning committee',
      '12 months',
      'Top management',
      'Form cross-departmental committee',
      'Hold monthly meetings',
    ],
    [
      'Develop a clear strategy',
      'Define a unique value proposition',
      '18 months',
      'Top management',
      'Define unique value proposition',
      'Conduct customer surveys',
    ],
  ];
  assert.deepEqual(missingTables([task], render(rows)), [task]);
});

for (const [name, column, value] of [
  ['deadline is not a measured target', 1, 'Complete in 6 months'],
  ['unquantified action is not a measured target', 1, 'Establish a planning committee'],
  ['role title is not a management decision', 3, 'Senior executive leadership team'],
  ['target requires a deadline', 2, 'When feasible'],
] as const)
  test(name, () => {
    assert.deepEqual(missingTables([task], render(changed(column, value))), [task]);
  });

test('accepts proposed numerical targets with distinct deadlines and decisions', () => {
  assert.deepEqual(missingTables([task], render(good)), []);
});

test('accepts time as a performance measure rather than a planning deadline', () => {
  assert.deepEqual(missingTables([task], render(changed(1, 'Reduce average waiting time to 4 minutes'))), []);
});

test('accepts count-based targets without a percentage', () => {
  assert.deepEqual(
    missingTables([task], render(changed(1, 'Resolve at least 25 handoff issues weekly'))),
    [],
  );
});
import { createLiveDispatchApi } from '../../src/lib/dispatchRoom/liveDispatchApi';
import { loadAiChatbotSettings } from '../../src/lib/aiWriterClient';
test('valid table patch with Markdown trailing whitespace replaces only the failed cascade', async (t) => {
  const broken = render(changed(1, 'Launch the committee'));
  const session = {
    contextFiles: [],
    outline: [{ id: 'row', content: 'Keep this.\n\n' + broken + '\n\nKeep that.' }],
  } as any;
  const api = createLiveDispatchApi(loadAiChatbotSettings(), []);
  t.mock.method(
    globalThis,
    'fetch',
    async () => new Response(JSON.stringify({ text: render(good).replaceAll('\n', '  \n') })),
  );
  const patch = await api.patchSection(session, 'row', [{ id: 'required_table_row', detail: task } as any]);
  assert.equal(patch.content, 'Keep this.\n\n' + render(good) + '\n\nKeep that.');
});
test('calendar quarter deadlines need a valid quarter and a year', () => {
  assert.deepEqual(missingTables([task], render(changed(2, 'Q4 2027'))), []);
  assert.deepEqual(missingTables([task], render(changed(2, 'Q5 2027'))), [task]);
  assert.deepEqual(missingTables([task], render(changed(2, 'Q1'))), [task]);
});
test('blind approval is not a concrete decision', () => {
  assert.deepEqual(missingTables([task], render(changed(3, 'Top management must approve.'))), [task]);
});
import { kpiMeasurementIssues } from '../../src/lib/dispatchRoom/requiredTables';
test('a weekly count of late orders is not measured in hours', () => {
  const head = ['KPI', 'Definition', 'Unit', 'Frequency', 'Purpose'];
  const row = [
    'Delivery Delays',
    'Proposed: count deliveries arriving after the promised delivery time each week',
    'Hours',
    'Weekly',
    'Track reliability',
  ];
  assert.equal(kpiMeasurementIssues(head, [row]).length, 1);
  row[2] = 'Deliveries';
  assert.equal(kpiMeasurementIssues(head, [row]).length, 0);
});
test('a repair keeps the time unit and calculates duration for delays measured in hours', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ text: 'No change.' })));
  const broken =
    '| KPI | Definition | Unit | Frequency | Purpose |\n|---|---|---|---|---|\n| Delivery Delays | Number of late deliveries | Hours | Weekly | Track reliability |';
  const session = { contextFiles: [], outline: [{ id: 'row', content: broken }] } as any;
  const api = createLiveDispatchApi(loadAiChatbotSettings(), []);
  const patch = await api.patchSection(session, 'row', [
    { id: 'required_table_row', detail: 'Choose four KPIs and explain how each is measured.' } as any,
  ]);
  assert.match(patch.content, /actual.*promised.*hours/i);
  assert.match(patch.content, /\| Hours \| Weekly \| Track reliability \|/);
});

const replayTask =
  'Write two SMART goals for LotusFresh and show how they can cascade from top management to departments and teams. Present the two goals and their cascade in a concise table. Label any target figures as proposed targets. Named departments: operations, purchasing, finance, hr, customer service.';
const replayOriginal =
  'The website mission exists, but its wording is absent from the brief. Staff cannot explain growth direction, and departmental targets lack a shared strategy. POM Chapters 3 and 4, Chapter 3, Mission, Vision and Values distinguish present purpose, desired future and guiding principles. The evidence shows weak translation into work, not that all three statements are missing. Top management could propose dependable fresh-food service as the direction, reliable fulfilment as the vision priority, and honesty and staff respect as values, then test staff understanding.\n\nInternally, uncertain supervisor authority limits coordinated execution. Before further expansion, top management could prioritise consistent service across existing stores. This would sacrifice some expansion attention but address documented coordination failures. Evidence that stores already operate reliably despite unclear authority would weaken the case for prioritising this change.\n\nAssumption: customers place high value on dependable delivery. Customer service should test this through complaint categories and future feedback. If false, management should reconsider delivery emphasis and redirect resources toward the service attributes customers actually identify.\n\nStrategic planning would set company-wide reliability priorities; tactical planning would have operations and purchasing agree resources and replenishment responsibilities; operational planning would have supervisors check shortages each shift. These levels would serve the same complaint-reduction direction. POM Chapters 3 and 4, Chapter 3, Operational plan supports the focus on shorter-term team work. All targets below are proposals, not forecasts.\n\n| Goal | Proposed Target | Deadline | Management Decision | Department Action | Team Action |\n|---|---|---|---|---|---|\n| Establish complaint correction | Assign an owner and review date to 100% of recorded service complaints | Day 30 | Top management approves a shared correction process | Customer service manager records ownership; operations and purchasing investigate causes | Supervisors log failures and report corrective steps at weekly review |\n| Clarify store authority | Equip all 22 supervisors with approved decision guidance and require correct responses to all critical escalation scenarios | Day 60 | Top management approves delegated limits after finance review | HR and operations train supervisors and reassess unsuccessful responses | Supervisors practise shortage decisions and record unresolved cases |\n\nThese bounded process goals are more defensible than unsupported percentage reductions without baselines. Managers should first measure complaints and decision delays, then assess whether ownership and training improve outcomes. If paperwork consumes excessive service time or errors persist, operations should simplify the process or revise delegation limits rather than claim that completion alone demonstrates success.';
const replayTable =
  '| Goal | Proposed Target | Deadline | Management Decision | Department Action | Team Action |\n|---|---|---|---|---|---|\n| Establish complaint correction | Assign an owner and review date to 100% of recorded service complaints | Day 30 | Top management approves a shared correction process | Customer service manager records ownership; operations and purchasing investigate causes | Supervisors log failures and report corrective steps at weekly review |\n| Clarify store authority | Equip all 22 supervisors with approved decision guidance and require correct responses to all critical escalation scenarios | Day 60 | Top management approves delegated limits after finance review | HR and operations train supervisors and reassess unsuccessful responses | Supervisors practise shortage decisions and record unresolved cases |';
const replayAnswer =
  '| Goal | Proposed Target | Deadline | Management Decision | Department Action | Team Action |\n|---|---|---|---|---|---|\n| Establish complaint correction | Proposed target: 100% of recorded service complaints have a named owner and review date | Day 30 | Top management approves a shared complaint ownership and review policy | Customer service assigns owners; operations and purchasing investigate causes | Store supervisors log complaints and report corrective steps weekly |\n| Clarify store authority | Proposed target: supervisors at all 22 stores answer 100% of approved critical escalation scenarios correctly | Day 60 | Top management approves delegated decision limits and training time after finance review | HR and operations train and assess supervisors, then reassess unsuccessful responses | Store supervisors practise shortage decisions and record unresolved authority questions |';
const replayBrief =
  'Case study: Retail\nThe company grew from 4 stores to 22 stores. It has about 420 employees. Main departments: operations, purchasing, finance, HR and customer service.';

test('accepts the recorded repair ending in after finance review', () => {
  assert.deepEqual(missingTables([replayTask], replayAnswer, replayBrief), []);
});

test('recorded SMART repair replaces the rejected table while preserving surrounding prose', async (t) => {
  const session = {
    contextFiles: [{ name: 'brief.docx', content: replayBrief }],
    outline: [{ id: 'row', content: replayOriginal }],
  } as any;
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ text: replayAnswer })));
  const patch = await createLiveDispatchApi(loadAiChatbotSettings(), []).patchSection(session, 'row', [
    { id: 'required_table_row', detail: replayTask } as any,
  ]);
  assert.equal(patch.applied, true);
  assert.equal(patch.content, replayOriginal.replace(replayTable, replayAnswer));
});

for (const [target, brief, rejected] of [
  ['Train all 22 supervisors', replayBrief, true],
  ['Train supervisors at all 23 stores', replayBrief, true],
  ['Train supervisors at all 22 stores', replayBrief, false],
  ['Train all 37 nurses', 'The organisation operates 37 clinics.', true],
  ['Train nurses at all 37 clinics', 'The organisation operates 37 clinics.', false],
  ['Train all 37 nurses', 'The organisation operates 37 clinics and employs 37 nurses.', false],
  ['Proposed target: train 25 nurses', 'The organisation operates 37 clinics.', false],
] as const)
  test('population count evidence: ' + target + ' / ' + brief, () => {
    assert.deepEqual(missingTables([task], render(changed(1, target)), brief), rejected ? [task] : []);
  });

for (const cell of [
  'Top management approves.',
  'Top management reviews.',
  'Top management approves and reviews.',
])
  test('still rejects objectless decision: ' + cell, () => {
    assert.deepEqual(missingTables([task], render(changed(3, cell))), [task]);
  });

for (const cell of ['Top management approves after finance review', 'Top management after finance review'])
  test('review adjunct cannot supply a missing decision: ' + cell, () => {
    assert.deepEqual(missingTables([task], render(changed(3, cell))), [task]);
  });

test('SMART repair rejects a reassigned store count using the brief, not an answer draft', async (t) => {
  const wrong = replayAnswer.replace('supervisors at all 22 stores', 'all 22 supervisors');
  const session = {
    contextFiles: [
      { name: 'brief.docx', content: replayBrief },
      { name: 'answer.docx', content: 'There are 22 supervisors.' },
    ],
    outline: [{ id: 'row', content: replayOriginal }],
  } as any;
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ text: wrong })));
  const patch = await createLiveDispatchApi(loadAiChatbotSettings(), []).patchSection(session, 'row', [
    { id: 'required_table_row', detail: replayTask } as any,
  ]);
  assert.equal(patch.applied, false);
  assert.equal(patch.content, replayOriginal);
});
test('the top management cascade cannot end at two departmental managers', () => {
  const decision =
    'Staffing: HR manager approves protected discussion time; fiscal: finance manager reviews cover cost';
  assert.ok(missingTables([task], render(changed(3, decision))).length);
  assert.deepEqual(
    missingTables([task], render(changed(3, 'Top management approves protected time after finance review'))),
    [],
  );
});

test('a repair can join an extra department cell to its action without dropping a target or team', async (t)=>{
 const original=render(changed(4,'Operations | Reviews handoffs weekly'));
 const answer=original;
 const session={contextFiles:[],outline:[{id:'row',content:`Intro.\n\n${original}\n\nEnd.`}]} as any;
 t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify({text:answer})));
 const patch=await createLiveDispatchApi(loadAiChatbotSettings(),[]).patchSection(session,'row',[{id:'required_table_row',detail:task} as any]);
 assert.equal(patch.applied,true);
 assert.equal(patch.content,`Intro.\n\n${render(changed(4,'Operations Reviews handoffs weekly'))}\n\nEnd.`);
});
import { kpiMeasurementIssues as checkRatio } from '../../src/lib/dispatchRoom/requiredTables';
const cols153=['KPI','Formula','Why it matters'];
for (const [label,formula,expected] of [
 ['Absenteeism','(Number of days missed by employees) / (Total number of days in a period)',1],
 ['Absenteeism rate','Hours absent / scheduled employee hours',0],
 ['Staff turnover','leavers / total number of employees',1],
 ['Staff turnover','leavers / average number of employees over the same period',0],
 ['Delivery delays','(Number of delayed deliveries) / (Total number of deliveries)',1],
 ['Delivery delays','deliveries after promised time / all completed deliveries',0],
 ['Absenteeism','Number of days missed per month',0],
] as const) test(`measure ${label} as defined in ${formula}`,()=>assert.equal(checkRatio(cols153,[[label,formula,'Useful']]).length,expected));
test('repair only deficient workforce measures and preserve the delivery definition',async()=>{
 const table='| KPI | Formula | Why it matters |\n|---|---|---|\n| Absenteeism | Missed days / total days in a period | Plan shifts |\n| Employee turnover | Departures / total number of employees | Plan recruitment |\n| Late deliveries | Late deliveries beyond the promised date / completed deliveries | Notify customers |\n| Budget | Spend minus budget | Check overspend |';
 const session={contextFiles:[],outline:[{id:'s',content:table}]} as any;
 const patch=await createLiveDispatchApi(loadAiChatbotSettings(),[]).patchSection(session,'s',[{id:'required_table_demo',detail:'Define four KPIs.'} as any]);
 assert.equal(patch.applied,true);
 assert.match(patch.content,/Absenteeism \| Proposed: .*scheduled employee-days/i);
 assert.match(patch.content,/Employee turnover \| Proposed: .*average headcount/i);
 assert.equal(patch.content.split('\n').slice(-2).join('\n'),table.split('\n').slice(-2).join('\n'));
});
test('accepts an explicit resource decision, cascade and deadline with an assessment window',()=>{
 const rows=[['Satisfaction','Proposed 90% satisfied among valid respondents','Day 90; assess days 61–90','Top management reserves pilot capacity','Customer service links dissatisfaction to causes; operations removes verified bottlenecks','Service teams verify promises and invite eligible customers to respond'],['Stock availability','Candidate 10% relative reduction in stock-out rate against days 1–30; confirm after baseline','Day 90; assess days 61–90','Top management conditionally funds replenishment changes','Purchasing aligns arrivals with demand; operations sets reorder checks','Store teams record unavailable requested items and trigger replenishment']];
 assert.equal(missingTables([task],render(rows)).length,0);
});
test('a management resource commitment can reserve correction time',()=>{
 assert.deepEqual(missingTables([task], render(changed(3, 'Top management protects correction time'))), []);
});

import { argumentChecks, reviewManuscript } from '../../src/lib/dispatchRoom/manuscriptReview';
const retentionGoal = 'Proposed SMART target: increase employee retention rate by 15% within 12 months.';
const turnoverPlan = '| Action | KPI | Expected outcome |\n|---|---|---|\n| Fund coaching | Staff turnover | Proposed: reduce staff turnover by 15% within 12 months |';
const metricDiscussion = 'The proposed actions support employee retention through coaching and clearer supervision. HR should monitor outcomes before expanding the programme.';
const metricIssues = (current: string, previous = retentionGoal) => argumentChecks([], current, previous).filter(issue => /retention.*turnover/i.test(issue.problem));

test('cross-section workforce targets need reconciliation in existing prose, without metric substitution', () => {
  const issues = metricIssues(turnoverPlan + '\n\n' + metricDiscussion);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].paragraph, metricDiscussion);
  assert.match(issues[0].instruction, /15%/);
  assert.match(issues[0].instruction, /not equivalent/i);
  assert.match(issues[0].instruction, /Do not replace/i);
  assert.match(issues[0].instruction, /baseline/i);
});

test('table-only target conflict stays attached to the row for non-prose repair', () => {
  const issues = metricIssues(turnoverPlan);
  assert.equal(issues.length, 1);
  assert.match(issues[0].paragraph, /^\| Fund coaching/);
});

for (const current of [
  'Proposed: reduce employee turnover by 7.5% within six months.',
  'Proposed: a 7.5% relative reduction in staff turnover over six months.',
  'Proposed: decrease workforce attrition rate by 7.5% over six months.',
]) test('recognises workforce target wording: ' + current, () => {
  assert.equal(metricIssues(current, 'Proposed: raise staff retention by 7.5% over six months.').length, 1);
});

test('compares reverse section order and targets in the same section', () => {
  assert.equal(metricIssues(retentionGoal, turnoverPlan).length, 1);
  assert.equal(metricIssues(retentionGoal + '\n\n' + turnoverPlan, '').length, 1);
});

for (const [current, previous] of [
  ['Staff turnover is high; HR should monitor employee departures.', retentionGoal],
  ['Proposed: reduce inventory turnover by 15%.', retentionGoal],
  ['Proposed: reduce staff turnover by 15%.', 'Proposed: increase customer retention by 15%.'],
  ['Observed: staff turnover fell by 15% last year.', retentionGoal],
  [turnoverPlan + '\n\nRetention and turnover are independent targets, not equivalent: retention tracks the opening employee cohort; turnover tracks leavers divided by average headcount. Each has its own baseline and assessment period.', retentionGoal],
]) test('does not confuse a separate metric, result or justified independent objective: ' + current, () => {
  assert.deepEqual(metricIssues(current, previous), []);
});

test('a generic independence disclaimer does not explain the workforce objectives', () => {
  assert.equal(metricIssues(turnoverPlan + '\n\nThese are independent targets.').length, 1);
});
