import test from 'node:test';
import assert from 'node:assert/strict';
import { missingTables } from '../../src/lib/dispatchRoom/requiredTables';
import { claimSentences, numericValues } from '../../src/lib/dispatchRoom/evidenceAudit';
import { parseSections } from '../../src/lib/dispatchRoom/briefInterpretation';

test('explicit opening instructions belong to the first marked task only', () => {
  const intro = 'Begin with a two-sentence introduction covering the industry and employees.';
  const tasks = parseSections(
    [
      'Read the entire case. ' + intro + ' Use specific examples.',
      '1. Analyse the case. (CLO1; 20 marks)',
      'Describe the company.',
      '2. Give recommendations. (CLO2; 30 marks)',
      'Explain the risks.',
    ].join('\n'),
    500,
    'English',
    false,
    [],
  );
  assert.ok(tasks[0].mandatoryElements.includes(intro));
  assert.ok(!tasks[1].mandatoryElements.includes(intro));
});

test('an action table must distinguish responsibility types if the instructions ask for them', () => {
  const instruction = 'Recommend three actions. Identify the owner. Present an action table';
  const full = instruction + ' and distinguish fiscal, staffing and directional responsibilities.';
  const table = `| Action | Owner | Timing | KPI | Outcome |
|---|---|---|---|---|
| Approve spending | CFO | Week 1 | Cost | Lower costs |
| Train | HR | Week 2 | Pass rate | Fewer errors |
| Choose targets | CEO | Week 3 | Returns | Fewer returns |`;
  assert.deepEqual(missingTables([full], table), [full]);
  assert.deepEqual(missingTables([instruction], table), []);
  assert.deepEqual(
    missingTables(
      [full],
      table +
        '\nFiscal oversight belongs to the CFO, staffing to HR, and directional decisions to the CEO.',
    ),
    [],
  );
});

test('emphasized list labels are not measured quantities while the actual data still count', () => {
  const claims = claimSentences('1. **Planning** matters.\n2) **Delivery** slowed by 12%.');
  assert.deepEqual(claims.flatMap(numericValues), ['12%']);
  assert.deepEqual(numericValues('1.45 million and 3 people'), ['1.45', '3']);
});
import { auditDataClaims } from '../../src/lib/dispatchRoom/dataAudit';
import { auditEvidence } from '../../src/lib/dispatchRoom/evidenceAudit';

test('only an exact local table note from the generated data supports its figures', () => {
  const note = '*Note:* Demographic variables (3 items) are used for sample description.';
  const data = { sampleSize: 100, provenance: 'simulated' as const, markdownTablesBlock: note };
  for (const [text, count] of [
    [note, 1],
    [note.replace('3 items', '9 items'), 0],
  ] as const) {
    const result = auditDataClaims([{ id: 'd', title: 'Report', content: text }], data);
    assert.equal(result.supportedClaims.length, count);
  }
});

test('separate explicit proposed goals and planning horizons from observations', () => {
  const evaluate = (content: string) =>
    auditEvidence(
      [{ id: 't', title: 'Plan', content }],
      [],
      undefined,
      'Recommend three actions for the next 90 days.',
    );
  for (const text of [
    'Proposed target: reduce delays by 15% within 90 days.',
    '**Increase satisfaction by 20% within 12 months.** This goal is specific and measurable.',
    'Three practical actions for the next 90 days are recommended:',
  ]) {
    const result = evaluate(text);
    assert.equal(result.unresolvedClaims.length, 0, text);
    assert.equal(result.verifiedCitations, 0);
    assert.equal(result.claimLedger[0].status, 'inference');
  }
  for (const text of [
    'We increased satisfaction by 20% within 12 months.',
    'Proposed target: reduce delays by 15% from a recorded rate of 80%.',
    'The survey counted 90 responses.',
    'We recommend actions because 90 staff resigned.',
    'Proposed target: achieved 90% growth last year.',
  ])
    assert.equal(evaluate(text).unresolvedClaims.length, 1, text);
});
import { createLiveDispatchApi } from '../../src/lib/dispatchRoom/liveDispatchApi';
import { loadAiChatbotSettings } from '../../src/lib/aiWriterClient';
import { createMissionFromInput } from '../../src/lib/dispatchRoom/orchestrator';
import { createSessionFromWorkOrder } from '../../src/lib/dispatchRoom/specialistWorkers';

test('targeted table revision must preserve unrelated prose and correctly written tables', async (t) => {
  const { workOrder, blackboard } = createMissionFromInput({
    prompt: 'Recommend an action plan in English.',
  });
  const s = createSessionFromWorkOrder(workOrder, blackboard);
  const context =
    'The following unrelated analysis must remain intact.\n\n| KPI | Meaning |\n|---|---|\n| Margin | Health |';
  const before =
    '| Action | Owner | Timing | KPI | Outcome |\n|---|---|---|---|---|\n| Cut cost | CFO | Day 1 | Expenses | Savings |';
  const after = `| Action | Responsibility | Owner | Timing | KPI | Outcome |
|---|---|---|---|---|---|
| Cut cost | Fiscal | CFO | Day 1 | Expenses | Savings |
| Recruit | Staffing | HR | Day 4 | Fill rate | Coverage |
| Reposition | Directional | CEO | Day 5 | Share | Visibility |`;
  s.outline = [
    { ...s.outline[0], id: 's', title: 'Plan', content: context + '\n\n' + before + '\n\nConclusion.' },
  ];
  const api = createLiveDispatchApi(loadAiChatbotSettings(), []);
  const issue = {
    id: 'required_table_s',
    category: 'completeness' as const,
    severity: 'critical' as const,
    title: 'Missing categories',
    sectionTitle: 'Plan',
    sectionId: 's',
    autoFixable: true,
    detail:
      'Recommend three actions with owner and timing. Present an action table and distinguish fiscal, staffing and directional responsibilities.',
  };
  let response = after;
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ text: response })));
  const result = await api.patchSection(s, 's', [issue]);
  assert.equal(result.content, context + '\n\n' + after + '\n\nConclusion.');
  response = before;
  assert.equal((await api.patchSection(s, 's', [issue])).applied, false);
});
import { buildDeterministicBlueprint } from '../../src/lib/dispatchRoom/cognitiveDispatcher';
import { argumentChecks, reviewManuscript } from '../../src/lib/dispatchRoom/manuscriptReview';
import { runRubricAuditorWorker } from '../../src/lib/dispatchRoom/specialistWorkers';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';

test('retain assignment facts and its requirement to acknowledge sources from an attached brief, exclude unrelated files', async () => {
  const prompt = 'Write the attached assignment.';
  const fact = 'There are 36 employees.';
  const uploadedFiles = [
    'Assignment Brief\n' + fact + '\nSupport your answers with examples, and acknowledge sources.',
    'There were 42 incidents.',
  ].map((textContent, n) => ({
    id: String(n),
    name: n ? 'draft.docx' : 'brief.docx',
    mimeType: 'text/plain',
    textContent,
    wordCount: 15,
  }));
  const { workOrder, blackboard } = createMissionFromInput({
    prompt,
    uploadedFiles,
    blueprint: buildDeterministicBlueprint({ prompt, uploadedFiles }),
  });
  const session = createSessionFromWorkOrder(workOrder, blackboard);
  session.outline = [
    {
      ...session.outline[0],
      id: 's',
      title: 'Answer',
      content:
        fact +
        ' There were 42 incidents. The case needs analysis and independent evidence to establish the risks of a change.',
    },
  ];
  const api = {
    auditPaper: async () => ({ issues: [] }),
    patchSection: async () => ({ applied: false }),
  } as unknown as DispatchApi;
  const result = await runRubricAuditorWorker(workOrder, { ...blackboard, writerSession: session }, api);
  const ledger = result.summary.factAudit!.claimLedger!;
  assert.equal(ledger.find((c) => c.sentence === fact)?.evidenceLevel, 'assignment');
  assert.equal(ledger.find((c) => c.sentence.includes('42 incidents'))?.status, 'unresolved');
  assert.ok(reviewManuscript(workOrder, session).blockers.some((b) => /ghi nguồn/i.test(b)));
});
import { buildDispatchWritingPrompt } from '../../src/lib/dispatchRoom/writerPrompt';
test('case introduction must use the case facts, and source attribution must identify the actual material', async () => {
  const prompt = 'Write the attached assignment in English.';
  const facts = 'Orchid makes furniture. It grew from 2 shops to 7 shops. It has 53 employees.';
  const instruction =
    'Begin with a two-sentence introduction covering the industry, employees and shops.';
  const textContent = [
    'Assignment Brief',
    'Case study: Orchid',
    facts,
    'Role',
    'Explain the problem and acknowledge sources.',
    instruction,
    '1. Analyse operations. (CLO1; 15 marks)',
    'Define management.',
    '2. Plan. (CLO2; 15 marks)',
    'Make recommendations.',
  ].join('\n');
  const uploadedFiles = [
    { id: 'f', name: 'brief.docx', mimeType: 'text/plain', textContent, wordCount: 60 },
  ];
  const { workOrder, blackboard } = createMissionFromInput({
    prompt,
    uploadedFiles,
    blueprint: buildDeterministicBlueprint({ prompt, uploadedFiles }),
  });
  const s = createSessionFromWorkOrder(workOrder, blackboard);
  s.outline = [
    {
      ...s.outline[0],
      id: 'a',
      title: workOrder.blueprint!.exactSections[0].title,
      guidanceNotes: instruction,
      content: 'Only theory. Source: unknown.',
    },
  ];
  const review = () => reviewManuscript(workOrder, s).blockers.join(' ');
  assert.match(review(), /ghi nguồn/i);
  assert.match(review(), /mở bài/i);
  const q = buildDispatchWritingPrompt(s, 0).userPrompt;
  assert.ok(q.lastIndexOf(facts) > q.indexOf('Write only section'));
  s.outline[0].content = facts + '\n\nSource: Assignment brief, Case study: Orchid.';
  assert.doesNotMatch(review(), /ghi nguồn|mở bài/i);
});
import { runAcademicWriterWorker } from '../../src/lib/dispatchRoom/specialistWorkers';

test('attribute verbatim case context only on an exact match, without claiming a theoretical source', async () => {
  const facts = 'The company sells furniture. It employs 53 people in retail.';
  const prompt = 'Case study: Orchid\n' + facts + '\nWrite a paper and acknowledge sources.';
  const { workOrder, blackboard } = createMissionFromInput({ prompt });
  const session = createSessionFromWorkOrder(workOrder, blackboard);
  session.outline = [{ ...session.outline[0], id: 's', title: 'Introduction', content: '' }];
  for (const head of [facts, facts.replace('53', '12')]) {
    const out = await runAcademicWriterWorker(workOrder, { ...blackboard, writerSession: session }, {
      generateSection: async () => head + '\n\nTheory discussion.',
    } as unknown as DispatchApi);
    const content = out.outline[0].content;
    assert.equal(content.includes('Source: Assignment brief, Case study: Orchid'), head === facts);
    if (head === facts) assert.ok(content.includes('“' + facts + '”'));
  }
});

test('distinguish hypothetical plans from claimed achievements and catch horizons beyond the brief', () => {
  const prompt = 'Recommend three actions for the next 90 days with owner. Present an action table.';
  const claims = (c: string) =>
    auditEvidence([{ id: 'a', title: 'Plan', content: c }], [], undefined, prompt).unresolvedClaims
      .length;
  assert.equal(
    claims(
      'For example, the branch could set a tactical goal to increase sales by 15% within 4 months.',
    ),
    0,
  );
  assert.equal(claims('**90-Day Action Plan**'), 0);
  assert.equal(claims('A 90-day management improvement plan may improve coordination.'), 0);
  assert.equal(claims('A 90-day management improvement plan increased retention by 50%.'), 1);
  assert.equal(claims('The 90-day action plan delivered savings.'), 1);
  const t =
    '| Action | Owner | Timing | KPI | Outcome |\n|---|---|---|---|---|\n| Train | HR | Week 1 | Cost | Down within 6 months |\n| Track | HR | Week 4 | Time | Faster |\n| Manage | CEO | Week 7 | Risk | Lower |';
  assert.deepEqual(missingTables([prompt], t), [prompt]);
  assert.deepEqual(missingTables([prompt], t.replace('6 months', '8 weeks')), []);
});

test('external assumptions must be marked locally and a reversed comparison cannot be certified', () => {
  const instruction =
    'Analyse one internal and one external factor. Clearly label any assumed external condition.';
  const prompt =
    '1. Analyse the situation. (CLO1; 20 marks)\n' +
    instruction +
    '\n2. Respond. (CLO1; 20 marks)\nConsider options.';
  const { workOrder, blackboard } = createMissionFromInput({
    prompt,
    blueprint: buildDeterministicBlueprint({ prompt, uploadedFiles: [] }),
  });
  const session = createSessionFromWorkOrder(workOrder, blackboard);
  const first = workOrder.blueprint!.exactSections[0];
  const inspect = (content: string) => {
    session.outline = [
      { ...session.outline[0], id: 's', title: first.title, content, guidanceNotes: instruction },
    ];
    return reviewManuscript(workOrder, session).blockers.join(' ');
  };
  const market = 'An external factor is the competitive market. Competitors are raising prices.';
  assert.match(inspect('An internal assumption.\n\n' + market), /giả định/i);
  assert.doesNotMatch(inspect('Assumption: ' + market), /giả định/i);
  assert.match(inspect(market + ' Assuming the team succeeds, operations will improve.'), /giả định/i);
  assert.doesNotMatch(
    inspect('The case offers no external evidence. We assume competition may increase.'),
    /giả định/i,
  );
  const inconsistent =
    'One bias is the overreliance on personal power. Managers use formal position power more than personal power.';
  assert.match(inspect(inconsistent), /mâu thuẫn/i);
  assert.doesNotMatch(inspect(inconsistent.replace('on personal', 'on position')), /mâu thuẫn/i);
});

test('repair just the unsupported assumption and preserve its neighbors', async (t) => {
  const prompt =
    '1. Explain the issue. (CLO1; 20 marks)\nClearly label any assumed external condition.\n2. Respond. (CLO1; 20 marks)\nDiscuss.';
  const { workOrder, blackboard } = createMissionFromInput({
    prompt,
    blueprint: buildDeterministicBlueprint({ prompt, uploadedFiles: [] }),
  });
  const session = createSessionFromWorkOrder(workOrder, blackboard);
  const paragraph = 'An external factor is rising rent. All stores face higher costs.';
  const original =
    'The operation relies on stores and the evidence here concerns internal costs.\n\n' +
    paragraph +
    '\n\nThe proposal is to trial smaller stores before expanding.';
  const revised =
    'Assumption: if rent rises, store costs could increase and a smaller pilot would reduce exposure.';
  session.outline = [
    {
      ...session.outline[0],
      id: 's',
      title: workOrder.blueprint!.exactSections[0].title,
      content: original,
    },
  ];
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ text: revised })));
  const api = createLiveDispatchApi(loadAiChatbotSettings(), []);
  const result = await runRubricAuditorWorker(
    workOrder,
    { ...blackboard, writerSession: session },
    { ...api, auditPaper: async () => ({ issues: [] }) },
  );
  assert.equal(result.session.outline[0].content, original.replace(paragraph, revised));
  assert.equal(result.summary.patchedCount, 1);
});

test('bind fiscal decisions, deadlines and named department owners to the actual plan rows', () => {
  const task = 'Recommend three actions for the next 90 days. State the owner. Present a table and distinguish fiscal, staffing and directional responsibilities.';
  const brief = 'The group has three main departments: operations, finance and HR.';
  const plan = `| Action | Responsibility | Owner | Timing | KPI | Expected outcome |
|---|---|---|---|---|---|
| Approve a spending cap | Fiscal | Finance Department | Day 45 | Cost | Save 2% |
| Train staff | Staffing | HR | Days 1-30 | Completion | Train all staff |
| Set service standards | Directional | Operations | 90 days | Waiting time | Reduce queues |`;
  assert.deepEqual(missingTables([task],plan,brief),[]);
  for(const bad of ['Logistics Department','Finance Department']) {
    const row=bad==='Finance Department'?plan.replace('Approve a spending cap','Improve delivery efficiency').replace('Cost | Save 2%','Delays | Shorter waits'):plan.replace('Finance Department',bad);
    assert.deepEqual(missingTables([task],row,brief),[task],bad);
  }
  for (const timing of ['Day 91','Days 45-130','Soon','Week 16']) assert.deepEqual(missingTables([task],plan.replace('Day 45',timing),brief),[task],timing);
});

test('a plan requires a matching rationale with tradeoffs and an actual control loop',()=>{
 const required=['Explain the control process and apply it to the organisation.', 'Recommend three practical actions for the next 90 days. Present this as an action-plan table.', 'Explain why these actions are suitable. Discuss risks and future benefits.'];
 const intro='The control process has three steps. Strategic planning sets the direction. Tactical planning turns it into goals. Operational planning implements actions.';
 const plan='| Responsibility | Owner | Action | Timing | KPI | Expected outcome |\n|---|---|---|---|---|---|\n| Fiscal | Finance | Approve a cost ceiling | Day 30 | Budget variance | Prevent overspend |\n| Staffing | HR | Train supervisors | Day 50 | Completion | Improve retention |\n| Directional | Operations | Set standards | Day 90 | Service | Improve scores |';
 const reason='These actions suit the company. The new delivery routes will reduce delivery times.';
 const inspect=(a:string,b:string)=>argumentChecks(required,[a,plan,b].join('\n\n'));
 const good='Compare actual cost to a budget benchmark every week, investigate deviations, correct orders and measure again.';
 const tradeoff='The spending cap reduces exposure to waste but risks underfunding training. Finance should review exceptions.';
 assert.equal(inspect(intro,reason).length,2);
 assert.equal(inspect(good,reason).length,1);
 assert.equal(inspect(good,tradeoff).length,0);
 assert.equal(inspect(good,'The shipping change risks late deliveries.').length,1);
});


test('a planning horizon does not by itself demonstrate control at that level',()=>{
 const instruction = ['Include examples of strategic, tactical and operational control.'];
 const planning = '- **Strategic Control**: This involves long-term planning and decision-making. Set a strategic goal.';
 const applied = '- **Strategic Control**: Compare service trends against the annual target and revise strategy if the gap persists.';
 assert.equal(argumentChecks(instruction,planning).length,1);
 assert.equal(argumentChecks(instruction,applied).length,0);
});

test('repair multiple distinct flagged passages within a section without rewriting unrelated paragraphs',async t=>{
 const prompt='1. Review the management cycle. (CLO1; 10 marks)\nInclude examples of strategic, tactical and operational control.\n2. Explain changes. (CLO2; 10 marks)\nExplain.';
 const {workOrder,blackboard}=createMissionFromInput({prompt,blueprint:buildDeterministicBlueprint({prompt,uploadedFiles:[]})});
 const session=createSessionFromWorkOrder(workOrder,blackboard);
 const levels=['Strategic','Tactical','Operational'];
 const before=levels.map(level=>`${level} Control: This involves planning. The manager develops a plan.`);
 const after=levels.map(level=>`${level} Control: Compare results against targets and take corrective action.`);
 const original=['Keep this introduction unchanged.',...before].join('\n\n');
 session.outline=[{...session.outline[0],id:'s',title:workOrder.blueprint!.exactSections[0].title,content:original}];
 let calls=0;
 t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify({text:after[calls++]})));
 const result=await runRubricAuditorWorker(workOrder,{...blackboard,writerSession:session},{...createLiveDispatchApi(loadAiChatbotSettings(),[]),auditPaper:async()=>({issues:[]})});
 assert.equal(result.session.outline[0].content,['Keep this introduction unchanged.',...after].join('\n\n'));
 assert.equal(calls,3);
});

test('company is not evidence of a comparison with an established standard',()=>{
 assert.equal(argumentChecks(['Include examples of strategic, tactical and operational control.'],'- **Strategic Control**: This involves planning for the company.').length,1);
});

test('ignore invented percentages in a prose-only repair and retain the rest',async t=>{
 const prompt='1. Review controls. (CLO1; 10 marks)\nInclude examples of strategic, tactical and operational control.\n2. Other. (CLO2; 10 marks)\nExplain.';
 const {workOrder,blackboard}=createMissionFromInput({prompt,blueprint:buildDeterministicBlueprint({prompt,uploadedFiles:[]})});
 const session=createSessionFromWorkOrder(workOrder,blackboard);
 const original='Operational Control: This is short-term planning.';
 session.outline=[{...session.outline[0],id:'s',title:workOrder.blueprint!.exactSections[0].title,content:original}];
 t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify({text:'Operational control: Compare delivery delays against the benchmark of 10% every month.'})));
 const api=createLiveDispatchApi(loadAiChatbotSettings(),[]);
 const result=await api.patchSection(session,'s',[{id:'argument_s_0',category:'structure_and_content',severity:'critical',title:'Explain control',detail:'Describe control without adding data.',matchSnippet:original,sectionId:'s',sectionTitle:'Control',autoFixable:true}]);
 assert.equal(result.content,original);
});

test('a contradictory statement of personal power remains a problem even when word order changes',()=>{
 const p='The overreliance on personal power at a retailer leads to conflict, as managers prioritize formal authority over collaborative decision-making.';
 assert.equal(argumentChecks(['Identify two decision-making biases or group decision-making problems.'],p).length,1);
});

test('control examples must stay connected to the chosen indicators when rewriting',()=>{
 const table='| KPI | Description | Why it matters |\n|---|---|---|\n| Delivery Delays | Late orders | Customer trust |\n| Budget Variance | Costs | Cost control |';
 const tasks=['Include examples of strategic, tactical and operational control.','Choose four useful KPIs and explain why each one matters.'];
 const issues=argumentChecks(tasks,table+'\n\nOperational Control. A supervisor compares actual machinery output against a production target and adjusts machinery.');
 assert.equal(issues.length,1);assert.match(issues[0].instruction,/Delivery Delays/);
 assert.equal(argumentChecks(tasks,table+'\n\nOperational Control. A supervisor compares delivery delays to the agreed service level and reallocates staff.').length,0);
});

test('a department name is not a delegated action in a goal cascade',()=>{
 const task='Write two SMART goals. Present their cascade in a table.';
 const table=`| Goal | Department Action | Team Action |
|---|---|---|
| Cut waste 5% | Finance department | Audit waste weekly |
| Improve retention 8% | HR department | Conduct exit interviews |`;
 assert.deepEqual(missingTables([task],table),[task]);
 assert.deepEqual(missingTables([task],table.replace('Finance department','Finance audits purchases').replace('HR department','HR reviews workloads')),[]);
});

test('each proposed method needs its own actor, handoff and review and retention must have a mechanism',()=>{
 const req=['For each method, identify who makes the decision, who carries out the related management tasks and how departments communicate and follow up.'];
 const one='The first method is delegation. The store manager approves a rota. HR records changes in a shared log. The manager reviews outcomes weekly.';
 const two='The second method is better evidence. This will help with communication and improve decisions.';
 assert.equal(argumentChecks(req,one+'\n\n'+two).length,1);
 assert.equal(argumentChecks(req,one+'\n\n'+two)[0].paragraph,two);
 assert.equal(argumentChecks(req,one+'\n\nThe second method is evidence review. Operations decides priorities. Staff record delays in a shared log and the manager checks it weekly.').length,0);
 assert.equal(argumentChecks([],one+'\n\n'+two).length,0);
 const leadership=['Recommend two practical leadership actions to improve motivation, trust and staff retention.'];
 const example='First, consult employees. Second, the company should invest in training. This can improve motivation.';
 assert.equal(argumentChecks(leadership,example).length,1);
 assert.equal(argumentChecks(leadership,example+' Regular development makes experienced employees more likely to stay.').length,0);
});

test('generic placeholders for responsibility do not count as an assigned method',()=>{
 const req=['For each method, identify who makes the decision, who carries out the related management tasks and how departments communicate and follow up.'];
 assert.equal(argumentChecks(req,'The first method is a manager approves a specific decision, a team updates a shared log and reviews it weekly.').length,1);
});
test('numbered observations must not be rewritten as procedures during method review',()=>{
 const req=['Identify two decision-making biases or group decision-making problems.', 'Recommend two practical methods.', 'For each method, identify who makes the decision, who carries out the related management tasks and how departments communicate and follow up.'];
 const observation='Habitual choices and dominant speakers distort decisions in two ways. First, habitual choices lead managers to rely on past decisions. Second, dominant speakers can sway decisions without evidence.';
 assert.equal(argumentChecks(req,observation).length,0);
 const weak='The second method is better evidence.';
 const strong='The first method is delegation. The store manager approves a rota. HR records changes in a shared log. The manager reviews outcomes weekly.';
 assert.deepEqual(argumentChecks(req,[observation,strong,weak].join('\n\n')).map(x=>x.paragraph),[weak]);
 assert.equal(argumentChecks(req,'First, delegate scheduling to supervisors. Second, use a weekly review.').length,2);
});
