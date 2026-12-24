import { buildAndReadDocx } from './realDocx';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMissionFromInput } from '../../src/lib/dispatchRoom/orchestrator';
import {
  createSessionFromWorkOrder,
  runRubricAuditorWorker,
  runWordFormatterWorker,
} from '../../src/lib/dispatchRoom/specialistWorkers';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';
import JSZip from 'jszip';

for (const solved of [true, false]) {
  test(`Recheck the actual missing requirement after a claimed fix, resolved=${solved}`, async () => {
    const { workOrder, blackboard } = createMissionFromInput({
      prompt: 'Write a financial report comparing all three years in one section.',
    });
    let attempts = 0;
    const api = {
      auditPaper: async (session) => ({
        issues: session.outline[0]?.content.includes('Year three')
          ? []
          : [
              {
                id: 'third',
                title: 'Third year missing',
                detail: 'Compare all years',
                category: 'completeness',
                severity: 'critical',
                autoFixable: true,
                sectionId: 'finance',
              },
            ],
      }),
      patchSection: async (session) => ({
        applied: true,
        fixedCount: 1,
        content:
          session.outline[0].content +
          (++attempts === 2 && solved ? ' Year three.' : ' Still incomplete.'),
      }),
      buildDocx: buildAndReadDocx,
    } satisfies Partial<DispatchApi> as unknown as DispatchApi;
    const seed = createSessionFromWorkOrder(workOrder, blackboard);
    blackboard.writerSession = {
      ...seed,
      outline: [
        {
          ...seed.outline[0],
          id: 'finance',
          title: 'Forecast',
          content: 'Year one and year two. '.repeat(5),
        },
      ],
    };
    const result = await runRubricAuditorWorker(workOrder, blackboard, api);
    const [doc] = await runWordFormatterWorker(
      workOrder,
      { ...blackboard, writerSession: result.session, auditSummary: result.summary },
      api,
    );
    const zip = await JSZip.loadAsync(doc.dataUrl!.split(',')[1], { base64: true });
    const xml = await zip.file('word/document.xml')!.async('text');
    assert.equal(attempts, 2);
    assert.equal(result.summary.patchedCount, solved ? 1 : 0);
    assert.ok(!xml.includes('Still incomplete.'), 'a failed change must not overwrite the original prose');
    assert.equal(result.summary.reviewerFindings?.length, solved ? 0 : 1);
    assert.equal(xml.includes('Year three'), solved);
    if (!solved) assert.match(doc.label, /nháp/i);
  });
}

import {createLiveDispatchApi} from '../../src/lib/dispatchRoom/liveDispatchApi';
import {loadAiChatbotSettings} from '../../src/lib/aiWriterClient';

test('proposed KPIs with unscoped turnover and satisfaction reach the editor before final audit',async()=>{
 const {workOrder,blackboard}=createMissionFromInput({prompt:'Design four KPIs for a 90-day plan. Give proposed definitions.'});
 const seed=createSessionFromWorkOrder(workOrder,blackboard);
 const kpi='| KPI | Formula | Why it matters |\n|---|---|---|\n| Staff Turnover | (Number of employees who left the company) / (Total number of employees) | Retention |\n| Customer Satisfaction | (Number of satisfied customers) / (Total number of customers) | Quality |';
 const intro='Proposed indicators for the next 90 days. Review these rates before making changes.\n\n';
 const api=createLiveDispatchApi(loadAiChatbotSettings(),[]);
 for(const [prefix,expected] of [[intro,true],['Reported company measures, observed last year.\n\n',false],[intro+'Turnover is monthly and uses average daily headcount. All customers responded to the survey.\n\n',false]] as const){
  blackboard.writerSession={...seed,outline:[{...seed.outline[0],id:'plan',title:'Controls',content:prefix+kpi}]};
  const result=await runRubricAuditorWorker(workOrder,blackboard,{auditPaper:async()=>({issues:[]}),patchSection:api.patchSection});
  const text=result.session.outline[0].content;
  if(expected){assert.match(text,/average (?:monthly )?headcount/i);assert.match(text,/respondents|valid responses/i);assert.ok(text.startsWith(prefix));assert.equal(result.summary.patchedCount,1);}
  else assert.equal(text,prefix+kpi);
 }
});

test('proposed action table gets an in-window decision point while retaining its longer goals and owners',async()=>{
 const {workOrder,blackboard}=createMissionFromInput({prompt:'Design a control system. Recommend three practical actions for the next 90 days. Provide a KPI and expected outcome.'});
 const seed=createSessionFromWorkOrder(workOrder,blackboard);
 const kpi='| KPI | Formula | Why it matters |\n|---|---|---|\n| Stock-Outs | (Number of stock-outs) / (Total number of items) | Availability |\n| Delivery Delays | (Number of delayed deliveries) / (Total number of deliveries) | Service |';
 const head='\n\nThree practical actions for the next 90 days are:\n\n| Action | Owner | Timing | KPI | Expected Outcome |\n|---|---|---|---|---|\n';
 const row='| Check allocation | Stock supervisor | Week 2 | Stock-Outs | Reduce stock-outs by 10% within 12 months |';
 const api=createLiveDispatchApi(loadAiChatbotSettings(),[]);
 const patch=async(content:string)=>{
  blackboard.writerSession={...seed,outline:[{...seed.outline[0],id:'ops',title:'Controls',content}]};
  return (await runRubricAuditorWorker(workOrder,blackboard,{auditPaper:async()=>({issues:[]}),patchSection:api.patchSection})).session.outline[0].content;
 };
 const text=await patch(kpi+head+row);
 assert.match(text,/items?[- ](?:location|store)|item checks|item availability checks|item[- ]days/i);
 assert.match(text,/deliveries due|orders due/i);
 assert.match(text,/Stock supervisor \| Week 2 \| Stock-Outs \| [^|]*day 90[^|]*baseline/i);
 assert.ok(text.includes('Reduce stock-outs by 10% within 12 months'));
 assert.equal(await patch(text),text);
 const reported='Observed company results last year.\n'+kpi+head+row;
 assert.equal(await patch(reported),reported);
});

test('delegation repair can replace a verbose assignment of tasks without losing its analysis or course locator',async()=>{
 const {workOrder,blackboard}=createMissionFromInput({prompt:'Recommend two methods. For each method, state who makes the decision and how departments communicate and follow up.'});
 const seed=createSessionFromWorkOrder(workOrder,blackboard);
 const prefix='The first method is to delegate scheduling decisions. Choosing among alternatives, as explained in Business Chapters 3 and 4, Chapter 4, Decision, requires evidence. Supervisors lack clear authority to change a schedule. ';
 const vague='The decision would be made by the head office, who would have the authority to make decisions that affect the entire company. The related management tasks would be carried out by the operations, purchasing, finance, HR, and customer service departments. These departments would communicate and follow up by sharing information and updates with each other, ensuring that everyone is on the same page.';
 const original=prefix+vague;
 const session={...seed,outline:[{...seed.outline[0],id:'op',content:original}]};
 const api=createLiveDispatchApi(loadAiChatbotSettings(),[]);
 const patch=()=>api.patchSection(session,'op',[{id:'argument_op_0',sectionId:'op',matchSnippet:original,category:'structure_and_content',severity:'critical',title:'Allocation',detail:'Start with The first method. Preserve the method. In 70 words give a concrete example using an actual problem from the case and two named departments.',autoFixable:true}]);
 const saved=globalThis.fetch;
 try {
  for (const [text,accept] of [
   ['A supervisor could approve swaps within the rota. HR records each swap in a shared log. Finance reviews overtime weekly and escalates exceptions if approved hours would be exceeded.',true],
   ['Everyone approves the action, records results and reviews them together each week.',false],
   ['A supervisor approves swaps costing $75. HR records them in a log and Finance reviews them weekly.',false],
  ] as const){
   globalThis.fetch=async()=>new Response(JSON.stringify({text}));
   assert.equal((await patch()).content,accept?prefix+text:original);
  }
 }finally{globalThis.fetch=saved;}
});

test('a rejected plan table cannot starve the first attempt at an independent control example',async()=>{
 const task='Present three actions in a 90-day action-plan table showing the owner, timing, KPI and expected outcome.';
 const {workOrder,blackboard}=createMissionFromInput({prompt:'Design a control system. '+task});
 const seed=createSessionFromWorkOrder(workOrder,blackboard);
 const title='Controls';
 const line='- Tactical control: Planning for the next quarter and deciding how to organise the departments.';
 const good='Tactical control. Every month the operations manager compares late orders against the agreed threshold and reschedules routes if delays exceed it.';
 const table='| Action | Owner | Timing | KPI | Expected outcome |\n|---|---|---|---|---|\n| Check coverage | Shift lead | Week 1 | Shifts covered | Retain cover |';
 const seedText=line+'\n\n'+table;
 workOrder.blueprint={...workOrder.blueprint!,sectionsPrescribed:true,exactSections:[{...workOrder.blueprint?.exactSections?.[0],title,mandatoryElements:[task,'Include examples of strategic, tactical and operational control.'],rubricCriteria:[],targetWords:200,headingLevel:'h1'}]} as typeof workOrder.blueprint;
 blackboard.writerSession={...seed,outline:[{...seed.outline[0],title,id:'ops',content:seedText}]};
 const attempts:string[][]=[];
 const result=await runRubricAuditorWorker(workOrder,blackboard,{auditPaper:async()=>({issues:[]}),patchSection:async(s,id,issues)=>{
  attempts.push(issues.map(x=>x.id)); const content=s.outline[0].content;
  if(issues.some(x=>x.id.startsWith('required_table_')))return {applied:false,content,fixedCount:0};
  return {applied:true,content:content.replace(line,good),fixedCount:1};
 }});
 assert.equal(result.session.outline[0].content,good+'\n\n'+table,JSON.stringify(attempts));
 assert.equal(result.summary.passed,false);
 assert.equal(attempts.filter(a=>a.every(k=>k.startsWith('argument_'))).length,1);
});

test('a valid first table repair survives while a second mandatory table in the same section awaits revision',async()=>{
 const tasks=['Present four KPIs in a table showing the formula and why each matters.', 'Recommend three actions for the next 90 days. Present an action table with owner, timing, KPI and expected outcome. Distinguish fiscal, staffing and directional responsibilities.'];
 const {workOrder,blackboard}=createMissionFromInput({prompt:tasks.join('\n')});
 const seed=createSessionFromWorkOrder(workOrder,blackboard);
 const title='Oversight';
 const kpi='| KPI | Formula | Why it matters |\n|---|---|---|\n| Staff Turnover | Employees leaving / total employees | Retention |\n| Cost | Spend per shift | Cash |\n| Complaints | Complaints per day | Service |\n| Backlog | Orders open | Delays |';
 const plan='| Action | Responsibility | Owner | Timing | KPI | Expected outcome |\n|---|---|---|---|---|---|\n| Check cases | Fiscal | Sales | Week 1 | Complaints | Fewer complaints |\n| Coach | Staffing | HR | Week 2 | Staff Turnover | Fewer leavers |\n| Review delays | Directional | Operations | Week 3 | Backlog | Fewer delays |';
 workOrder.blueprint={...workOrder.blueprint!,sectionsPrescribed:true,exactSections:[{...workOrder.blueprint?.exactSections?.[0],title,mandatoryElements:tasks,rubricCriteria:[],targetWords:200,headingLevel:'h1'}]} as typeof workOrder.blueprint;
 const content=kpi+'\n\n'+plan;
 blackboard.writerSession={...seed,outline:[{...seed.outline[0],title,id:'ops',content}]};
 const calls:string[]=[];
 const result=await runRubricAuditorWorker(workOrder,blackboard,{auditPaper:async()=>({issues:[]}),patchSection:async(s,id,issues)=>{
  const task=issues.find(x=>x.id.startsWith('required_table_'))!.detail;calls.push(task);
  const old=s.outline[0].content;
  const next=task.includes('four KPIs')?old.replace('total employees','average headcount'):old.replace('Check cases','Review complaint handling costs');
  return {applied:next!==old,content:next,fixedCount:0};
 }});
 assert.equal(result.session.outline[0].content,content.replace('total employees','average headcount').replace('Check cases','Review complaint handling costs'),JSON.stringify(calls));
 assert.equal(calls.length,2);
});

test('repairing a missing fiscal decision preserves every existing owner, deadline, measure and other action',async()=>{
 const task='Recommend three actions for the next 90 days. Present an action table with owner, timing, KPI and expected outcome. Distinguish fiscal, staffing and directional responsibilities.';
 const {workOrder,blackboard}=createMissionFromInput({prompt:task});
 const seed=createSessionFromWorkOrder(workOrder,blackboard);
 const change='Collect customer feedback';
 const text='| Action | Responsibility | Owner | Timing | KPI | Expected outcome |\n|---|---|---|---|---|---|\n| Collect customer feedback | Fiscal | Operations | Week 1 | Complaints | Fewer complaints |\n| Coach | Staffing | HR | Week 2 | Staff Turnover | Reduce staff turnover by 15% |\n| Review delays | Directional | Operations | Week 3 | Backlog | Fewer delays |';
 const api=createLiveDispatchApi(loadAiChatbotSettings(),[]);
 const session={...seed,outline:[{...seed.outline[0],title:'Controls',id:'s',content:text}]};
 const saved=globalThis.fetch;
 try {
  globalThis.fetch=async()=>new Response(JSON.stringify({text:text.replace(change,'Approve a spending cap').replace('Reduce staff turnover by 15%','Increase retention by 20%')}));
  const out=await api.patchSection(session,'s',[{id:'required_table_s_1',sectionId:'s',category:'completeness',severity:'critical',title:'Plan',detail:task,autoFixable:true}]);
  assert.ok(out.applied);assert.match(out.content,/spending|budget|cost/i);
  assert.ok(out.content.includes(change));
  assert.equal(out.content.split('\n').slice(3).join('\n'),text.split('\n').slice(3).join('\n'));
  assert.ok(out.content.includes('| Fiscal | Operations | Week 1 | Complaints | Fewer complaints |'));
 }finally{globalThis.fetch=saved;}
});

test('a leadership revision may propose a new action but cannot invent an employee incident',async()=>{
 const {workOrder,blackboard}=createMissionFromInput({prompt:'Recommend two practical leadership actions to improve motivation, trust, and staff retention.'});
 const seed=createSessionFromWorkOrder(workOrder,blackboard);
 const original='The second action involves providing regular feedback and support to employees. This could help motivation and trust.';
 const session={...seed,outline:[{...seed.outline[0],id:'lead',content:original}]};
 const api=createLiveDispatchApi(loadAiChatbotSettings(),[]);
 const saved=globalThis.fetch;
 try{
 for(const [text,accept] of [
 ['The second action would invite staff feedback. A supervisor recently made a decision to stock a new product without approval. Check trust weekly.',false],
 ['The second action is regular feedback. A store supervisor made a decision without consulting head office, ignoring a suggestion. Check trust weekly.',false],
 ['The second action would invite feedback from staff. A supervisor could ask which handover creates overtime and check the revised rota each week.',true],
 ]as const){
 globalThis.fetch=async()=>new Response(JSON.stringify({text}));
 const result=await api.patchSection(session,'lead',[{id:'argument_lead_0',sectionId:'lead',matchSnippet:original,category:'structure_and_content',severity:'critical',title:'Action',detail:'Start with The second action. Keep this proposal and give one incident from the case in 65 words.',autoFixable:true}]);
 assert.equal(result.content,accept?text:original);
 }
 }finally{globalThis.fetch=saved;}
});

test('two versions of one proposal cannot assign the same approval to the branch and head office',async()=>{
 const {workOrder,blackboard}=createMissionFromInput({prompt:'Recommend two practical methods. For each method identify who makes the decision and how departments communicate and follow up.'});
 const seed=createSessionFromWorkOrder(workOrder,blackboard);
 const first='The first method would clarify authority and reduce the time it takes to respond to a late order.';
 const next='The decision rights for the first method would be assigned to the head office, while implementation would be carried out by supervisors.';
 const session={...seed,outline:[{...seed.outline[0],id:'ops',content:first+'\n\n'+next}]};
 const api=createLiveDispatchApi(loadAiChatbotSettings(),[]);
 const good='The first method delegates routine cases. The operations manager approves replacement orders. Purchasing records each decision and Finance reviews the log weekly.';
 const clash='The first method assigns decision rights to the head office. If an order is late, the head office approves its replacement. Purchasing records the issue and Finance reviews it weekly.';
 const saved=globalThis.fetch;
 try{
 const answers=[good,clash];
 globalThis.fetch=async()=>new Response(JSON.stringify({text:answers.shift()}));
 const result=await api.patchSection(session,'ops',[first,next].map((matchSnippet,i)=>({id:'argument_ops_'+i,sectionId:'ops',matchSnippet,category:'structure_and_content',severity:'critical',title:'Assign responsibility',detail:'Start with The first method. Preserve the method. In 70 words give a concrete example using an actual problem from the case and two named departments.',autoFixable:true})));
 assert.ok(result.content.includes(good));assert.ok(!result.content.includes(clash));
 }finally{globalThis.fetch=saved;}
});

test('a conflicting request to reassign authority preserves implementation and limits escalation to exceptions',async()=>{
 const {workOrder,blackboard}=createMissionFromInput({prompt:'Recommend two practical methods. For each method identify who makes the decision and how departments communicate and follow up.'});
 const seed=createSessionFromWorkOrder(workOrder,blackboard);
 const first='The first method is delegation. The operations manager approves store inventory decisions, while the purchasing manager approves supplier contracts. Teams record actions and Finance reviews the log weekly.';
 const next='The decision rights for the first method would be assigned to the head office, while the implementation would be carried out by the store supervisors. The outcome would be more efficient decision-making and reduced delays.';
 const session={...seed,outline:[{...seed.outline[0],id:'ops',content:first+'\n\n'+next}]};
 const api=createLiveDispatchApi(loadAiChatbotSettings(),[]);
 const saved=globalThis.fetch;
 try{
 globalThis.fetch=async()=>new Response(JSON.stringify({text:'The first method assigns decision rights to the head office. The head office approves all orders.'}));
 const r=await api.patchSection(session,'ops',[{id:'argument_ops_0',sectionId:'ops',matchSnippet:next,category:'structure_and_content',severity:'critical',title:'Assign responsibility',detail:'Start with The first method. Preserve the method. In 70 words give a concrete example using an actual problem from the case and two named departments.',autoFixable:true}]);
 assert.ok(r.content.startsWith(first));assert.doesNotMatch(r.content,/assigned to the head office|approves all/);assert.match(r.content,/store supervisors/i);assert.match(r.content,/only|exceptions/i);
 }finally{globalThis.fetch=saved;}
});

test('a plan repair keeps the existing commitments even when fiscal approval and an owner both need work',async()=>{
 const task='Recommend three actions for the next 90 days. Present an action table with owner, timing, KPI and expected outcome. Distinguish fiscal, staffing and directional responsibilities. Named departments: operations, purchasing, finance, hr, customer service.';
 const {workOrder,blackboard}=createMissionFromInput({prompt:task});
 const seed=createSessionFromWorkOrder(workOrder,blackboard);
 const text=`| Action | Responsibility | Owner | Timing | KPI | Expected Outcome |
|-------|---------------|-------|--------|-----|------------------|
| Implement a Customer Satisfaction Program | Directional | Operations Manager | Week 1-2 | Customer Satisfaction | Improve customer service and increase customer loyalty. |
| Launch a Staff Retention Program | Staffing | HR Manager | Week 3-4 | Staff Turnover | Reduce turnover by 15% within 90 days. |
| Optimize Supply Chain Operations | Fiscal | Supply Chain Manager | Week 5-6 | Delivery Delays | Reduce delivery delays by 20% within 90 days. |`;
 const api=createLiveDispatchApi(loadAiChatbotSettings(),[]);
 const session={...seed,outline:[{...seed.outline[0],title:'Controls',id:'s',content:text}]};
 const saved=globalThis.fetch;
 try {
  globalThis.fetch=async()=>new Response(JSON.stringify({text:`| Responsibility | Owner | Action | Timing | KPI | Expected outcome |
|---|---|---|---|---|---|
| Fiscal | Finance | Approve a spending limit and monitor cost against budget | Day 1-30 | Monthly budget variance within 5% | Ensure financial control |
| Staffing | HR | Implement a staff development and retention program | Day 1-60 | 20% increase in staff retention | Improve employee satisfaction |
| Directional | Operations | Set a measurable service priority for customer satisfaction | Day 1-90 | 15% improvement in customer satisfaction score | Enhance customer experience |` }));
  const out=await api.patchSection(session,'s',[{id:'required_table_s_1',sectionId:'s',category:'completeness',severity:'critical',title:'Plan',detail:task,autoFixable:true}]);
  assert.ok(out.content.includes('Reduce turnover by 15% within 90 days.'));
  assert.ok(out.content.includes('Reduce delivery delays by 20% within 90 days.'));
  assert.doesNotMatch(out.content,/15% improvement|20% increase/);
  assert.ok(out.applied);assert.match(out.content,/spending|budget|cost/i);assert.doesNotMatch(out.content,/Supply Chain Manager/);
 }finally{globalThis.fetch=saved;}
});

test('full plan regeneration cannot drop a quantitative outcome when repairing a different row',async()=>{
 const task='Recommend three actions for the next 90 days. Present an action table with owner, timing, KPI and expected outcome. Distinguish fiscal, staffing and directional responsibilities.';
 const {workOrder,blackboard}=createMissionFromInput({prompt:task});
 const seed=createSessionFromWorkOrder(workOrder,blackboard);
 const text='| Action | Responsibility | Owner | Timing | KPI | Expected outcome |\n|---|---|---|---|---|---|\n| Map routes | Fiscal | Finance | Week 1 | Delivery delays | Fewer late orders |\n| Coach | Staffing | HR | Week 2 | Staff Turnover | Reduce turnover by 12.5% within 90 days |\n| Review delays | Directional | Operations | Week 3 | Backlog | Fewer delays |';
 const api=createLiveDispatchApi(loadAiChatbotSettings(),[]);
 const session={...seed,outline:[{...seed.outline[0],title:'Controls',id:'s',content:text}]};
 const saved=globalThis.fetch;
 try {
  for(const [newTarget,accepted] of [['Increase retention by 12.5% within 90 days',false],['Reduce turnover by 15% within 90 days',false],['Reduce turnover by 12.5% within 90 days',true]]as const){
   globalThis.fetch=async()=>new Response(JSON.stringify({text:text.replace('Map routes','Approve a spending cap').replace('Reduce turnover by 12.5% within 90 days',newTarget)}));
   const out=await api.patchSection(session,'s',[{id:'required_table_s_1',sectionId:'s',category:'completeness',severity:'critical',title:'Plan',detail:task,autoFixable:true}]);
   assert.equal(out.applied,accepted);assert.ok(out.content.includes('Reduce turnover by 12.5% within 90 days'));
  }
 }finally{globalThis.fetch=saved;}
});

test('shorter method examples keep the original case judgement and course locator, replacing generic repetition',async()=>{
 const {workOrder,blackboard}=createMissionFromInput({prompt:'Case study: Example\nThe company has three main departments: operations, finance and purchasing.\nRole\nRecommend methods.'});
 const seed=createSessionFromWorkOrder(workOrder,blackboard);
 const text='The first method to improve communication is to implement clearer decision rights. This approach aligns with the definition in POM Chapters 3 and 4, Chapter 4, Decision. The company currently suffers from nonrational decision-making, where managers rely on habit, opinion, or the loudest person in meetings instead of evidence. This nonrational approach leads to poor communication between departments and results in stock-outs. By establishing clearer decision rights, the company can ensure that each department has a clear understanding of its role in the overall strategy. This would help to reduce the reliance on habit and opinion, and instead encourage managers to make decisions based on evidence.';
 const api=createLiveDispatchApi(loadAiChatbotSettings(),[]);
 const session={...seed,outline:[{...seed.outline[0],title:'Decisions',id:'s',content:text}]};
 const saved=globalThis.fetch;
 try {
  const reply='The first method is to implement clearer decision rights. For example, the purchasing manager approves the order. Operations records stock levels in a shared log and the finance manager reviews outcomes weekly.';
  globalThis.fetch=async()=>new Response(JSON.stringify({text:reply}));
  const out=await api.patchSection(session,'s',[{id:'argument_method_s',sectionId:'s',category:'completeness',severity:'critical',title:'Example',detail:'Start with The first method. Preserve the method. Use two named departments.',matchSnippet:text,autoFixable:true}]);
  assert.match(out.content,/purchasing manager approves/);assert.match(out.content,/Chapter 4, Decision/);assert.match(out.content,/loudest person/);assert.equal(out.content.match(/first method/gi)?.length,1);assert.doesNotMatch(out.content,/overall strategy/);
 }finally{globalThis.fetch=saved;}
});

test('an operational example may quote the supplied KPI cells inline without creating a new table',async()=>{
 const {workOrder,blackboard}=createMissionFromInput({prompt:'Use the KPI table to give examples of operational control.'});
 const seed=createSessionFromWorkOrder(workOrder,blackboard);
 const text='Operational control is the daily management of activities.';
 const api=createLiveDispatchApi(loadAiChatbotSettings(),[]);
 const session={...seed,outline:[{...seed.outline[0],title:'Control',id:'s',content:text}]};
 const saved=globalThis.fetch;
 try {
  const quote='| Delay rate | Proposed: late orders / completed orders |';
  const detail=`Start with Operational Control. Use this measure only, keeping the same numerator and denominator: ${quote} Customer impact |.`;
  for(const [excerpt,expected] of [[quote,true],[quote.replace('completed','open'),false],['| other |',false]] as const){
   globalThis.fetch=async()=>new Response(JSON.stringify({text:`Operational Control. The measure ${excerpt} indicates service quality. A shift supervisor reviews the rate daily, compares with the target and adjusts dispatch schedules.`}));
   const out=await api.patchSection(session,'s',[{id:'argument_control_s',sectionId:'s',category:'completeness',severity:'critical',title:'Example',detail,matchSnippet:text,autoFixable:true}]);
   assert.equal(out.applied,expected);assert.doesNotMatch(out.content,/\|/);if(expected)assert.match(out.content,/late orders \/ completed orders/);
  }
 }finally{globalThis.fetch=saved;}
});

test('a SMART repair with only a department name assigns a review action and keeps the proposal and deadline',async()=>{
 const task='Write two SMART goals and show how they cascade from top management to departments and teams. Present the two goals and their cascade in a table. Named departments: support, operations, hr.';
 const {workOrder,blackboard}=createMissionFromInput({prompt:task});
 const seed=createSessionFromWorkOrder(workOrder,blackboard);
 const text=`| Goal | Proposed Target | Deadline | Management Decision | Department Action | Team Action |
|---|---|---|---|---|---|
| Service | Reduce complaints by 12% | 60 days | Align goals | Support | Log service incidents |
| People | Reduce absence by 8% | 60 days | Align goals | HR | Review staff schedules |`;
 const api=createLiveDispatchApi(loadAiChatbotSettings(),[]);
 const session={...seed,outline:[{...seed.outline[0],title:'Plan',id:'s',content:text}]};
 const saved=globalThis.fetch;
 try {
  const reply=text.replace('Align goals','Approve a service standard').replace('Align goals','Allocate time for coaching');
  for (const [candidate,accept] of [[reply,true],[reply.replace('12%','10%'),false],[reply.replace('60 days','90 days'),false],[reply.replace('Support','Unlisted'),false]] as const){
   globalThis.fetch=async()=>new Response(JSON.stringify({text:candidate}));
   const out=await api.patchSection(session,'s',[{id:'required_table_s_1',sectionId:'s',category:'completeness',severity:'critical',title:'Plan',detail:task,autoFixable:true}]);
   assert.equal(out.applied,accept);if(accept){assert.match(out.content,/Support reviews/i);assert.match(out.content,/HR reviews/i);assert.match(out.content,/Log service incidents/);}
  }
 }finally{globalThis.fetch=saved;}
});

test('a feasibility repair cannot claim historical performance or spare capacity without figures',async()=>{
 const {workOrder,blackboard}=createMissionFromInput({prompt:'Propose two SMART goals.'});
 const seed=createSessionFromWorkOrder(workOrder,blackboard);
 const text='The proposed targets are based on the company’s current performance and the need to improve service. The deadlines are set to ensure that the goals are achievable within a short timeframe. The team actions are based on the need to implement specific programs that will help achieve the goals.';
 const api=createLiveDispatchApi(loadAiChatbotSettings(),[]);
 const session={...seed,outline:[{...seed.outline[0],title:'Plan',id:'s',content:text}]};
 const saved=globalThis.fetch;
 try {
  const reply=text+' Trial targets are based on current performance, while forecasts are based on projected outcomes. The adoption of these goals is justified against available capacity, as the service team’s contribution is measured by response time improvements, and the HR team’s contribution is measured by staff retention rates. The trade-off is time away from other initiatives.';
  globalThis.fetch=async()=>new Response(JSON.stringify({text:reply}));
  const out=await api.patchSection(session,'s',[{id:'argument_goal_s',sectionId:'s',category:'completeness',severity:'critical',title:'Feasibility',detail:'Preserve all original numbers and baseline windows, validation rules and conditions. Within 135 words distinguish trial targets from forecasts, justify adoption against available capacity.',matchSnippet:text,autoFixable:true}]);
  assert.doesNotMatch(out.content,/based on .*current performance|justified against available capacity|ensure that the goals/);assert.match(out.content,/baseline/);assert.match(out.content,/response time improvements/);assert.match(out.content,/trade-off/);assert.match(out.content,/staff hours/);
 }finally{globalThis.fetch=saved;}
});

test('case auditor must not accept a fabricated event just because a marked gap disappeared',async()=>{
 const brief='Case study: Harbour repair cooperative\nThe cooperative employs 37 technicians in two depots.\nRole\nAssess performance.';
 const {workOrder,blackboard}=createMissionFromInput({prompt:'Analyse this case.',uploadedFiles:[{id:'x',name:'case.txt',mimeType:'text/plain',textContent:brief,wordCount:18}]});
 const seed=createSessionFromWorkOrder(workOrder,blackboard);const content='Planning needs examples. '.repeat(12);
 blackboard.writerSession={...seed,outline:[{...seed.outline[0],id:'plan',title:'Plan',content}]};
 let count=0;const result=await runRubricAuditorWorker(workOrder,blackboard,{auditPaper:async s=>({issues:s.outline[0].content.includes('incident')?[]:[{id:'gap',title:'Example missing',detail:'Apply',category:'completeness',severity:'critical',autoFixable:true,sectionId:'plan'}]}),patchSection:async()=>({applied:true,fixedCount:++count,content:content+'A recent incident showed a repair backlog.'})});
 assert.ok(count);assert.doesNotMatch(result.session.outline[0].content,/recent incident/);
});
