import assert from 'node:assert/strict';
import test from 'node:test';
import {createMissionFromInput} from '../../src/lib/dispatchRoom/orchestrator';
import {createSessionFromWorkOrder,runRubricAuditorWorker} from '../../src/lib/dispatchRoom/specialistWorkers';
import {createLiveDispatchApi} from '../../src/lib/dispatchRoom/liveDispatchApi';
import {loadAiChatbotSettings} from '../../src/lib/aiWriterClient';
const book='Systems Chapters 4 and 5';
const handout=[book,'Student concept reference','Chapter 4 Planning','| Mission | The reason the organisation exists. |','| Vision | The desired future of the organisation. |','| Values | Principles guiding how teams work. |','Chapter 5 People','| Power | Ability to influence other people. |'].join('\n');
const valid=`${book}, Chapter 4, Mission, Vision and Values describe the purpose, future and principles of our organisation.`;
async function inspect(content:string,patch?:string,source=handout,prompt='Explain company planning using theories in the course and acknowledge sources.'){
 const {workOrder,blackboard}=createMissionFromInput({prompt});
 const s=createSessionFromWorkOrder(workOrder,blackboard);s.targetWordCount=content.split(/\s+/).length;
 s.contextFiles=[{id:'book',name:'guide.docx',content:source}] as typeof s.contextFiles;
 s.outline=[{...s.outline[0],id:'main',title:'Planning',targetWords:s.targetWordCount,content,status:'completed'}];
 blackboard.writerSession=s;const api=createLiveDispatchApi(loadAiChatbotSettings(),[]);
 api.patchSection=async()=>({applied:!!patch,content:patch??content,fixedCount:patch?1:0});
 return runRubricAuditorWorker(workOrder,blackboard,api);
}
test('a valid citation cannot hide a second concept assigned to a different chapter',async()=>{
 const wrong=valid+` ${book}, Chapter 4, Power is about influencing others.`;
 const result=await inspect(wrong);assert.equal(result.summary.passed,false);
 assert.ok(result.summary.blockers?.some(x=>x.includes('Power')));
 const repaired=await inspect(wrong,wrong.replace('4, Power','5, Power'));assert.equal(repaired.summary.patchedCount,1);
});

test('multiple names on one line yield separate handout locations without inventing publication metadata',async()=>{
 const {summary}=await inspect(valid);
 assert.deepEqual(summary.courseSources?.map(s=>[s.term,s.line,s.status]),[['Mission',4,'located'],['Vision',5,'located'],['Values',6,'located']]);
 assert.equal(summary.factAudit?.verifiedCitations,0);
 assert.ok(summary.notes.some(n=>n.includes('3/3')));
});
test('quoted definition cannot be substituted or repurposed from a different concept',async()=>{
 const original='Concept source: Systems Chapters 4 and 5, Chapter 4, Mission. Definition: The reason the organisation exists.';
 const result=await inspect(valid+'\n'+original.replace('The reason the organisation exists.','Principles guiding how teams work.'));
 assert.ok(result.summary.blockers?.some(n=>n.includes('Mission')));
 const ok=await inspect(valid+'\n'+original);assert.equal(ok.summary.courseSources?.at(-1)?.status,'located');
});
test('a longer term from a different chapter cannot borrow a shorter match',async()=>{
 const result=await inspect(valid.replace('Mission, Vision and Values','Mission control'),undefined,handout+'\n| Mission control | Manages a telemetry system. |');
 assert.ok(result.summary.blockers?.some(n=>n.includes('Mission control')));
});
test('a contrasted term inherits the same chapter only within the sentence',async()=>{
 const line=`${book}, Chapter 4, Mission explains present purpose, while Vision describes a desired future. Values matter too.`;
 assert.deepEqual((await inspect(line)).summary.courseSources?.map(x=>x.term),['Mission','Vision']);
 assert.equal((await inspect(line.replace('while Vision','while Power'))).summary.courseSources?.at(-1)?.status,'missing');
});
test('an absent title or an invented term in a list cannot hide behind the first valid locator',async()=>{
 const line=valid+' '+valid.replace(book,'Systems Chapters 6 and 7');
 assert.ok((await inspect(line)).summary.courseSources?.some(x=>x.status==='missing'));
 assert.ok((await inspect(valid.replace('and Values','and Magic'))).summary.courseSources?.some(x=>x.status==='missing'));
});
test('conflicting handout entries require manual review',async()=>{
 const {summary}=await inspect(valid,undefined,handout+'\nChapter 4 Planning\n| Mission | The desired future of the organisation. |');
 assert.equal(summary.passed,false);assert.equal(summary.courseSources?.[0].status,'ambiguous');
});
test('replacing a wrong citation by uncredited prose cannot clear its blocker',async()=>{
 const wrong=valid+` ${book}, Chapter 4, Power is about influencing others.`;
 const {summary}=await inspect(wrong,valid+' Power is about influencing others.');
 assert.equal(summary.patchedCount,0);assert.equal(summary.passed,false);
});
const brief='Case study: The company records complaints, staff turnover, budget variance and service time, but managers do not use the information properly to correct performance.\nTasks: You may consider sales performance or expenses.';
const attribution='The assignment brief says sales and expenses dominate existing checks; adding service and people measures addresses that gap.';
const metrics=(target:string,formula:string)=>`| Goal | Proposed Target | Deadline |\n|---|---|---|\n| Reduce complaint rate | ${target} | Day 90 |\n\n| KPI | Formula | Why |\n|---|---|---|\n| Complaint rate | ${formula} | Service |`;
const formula='Distinct order-related complaints / all fulfilled orders x 1,000; complaints per 1,000 orders, weekly';
test('task options are not evidence of current practices attributed to the case',async()=>{
 const r=await inspect(attribution,undefined,handout,brief);assert.ok(r.summary.blockers?.some(b=>b.includes('sales and expenses')));
 const good=await inspect(attribution,'The assignment brief says the company records complaints and staff turnover.',handout,brief);assert.equal(good.summary.patchedCount,1);
});
test('the target population and the KPI formula must agree across tables',async()=>{
 const {summary}=await inspect(metrics('Proposed 10% reduction per 1,000 orders',formula));assert.ok(summary.blockers?.some(b=>b.includes('fulfilled orders')));
});
test('a formula must specify compatible populations even without a goal table',async()=>{
 const {summary}=await inspect(metrics('Reduce','Reported incidents / all active customers x 100; incidents per 100 visitors'));assert.ok(summary.blockers?.some(b=>b.includes('visitors')));
});
test('matching scopes and explicitly labelled proposals are allowed',async()=>{
 const good=metrics('Reduce per 1,000 fulfilled orders','Complaints about fulfilled orders / all fulfilled orders x 1,000; complaints per 1000 fulfilled orders, weekly');
 const {summary}=await inspect('Assumption: sales and expenses dominate existing checks.\n'+good,undefined,handout,brief);
 assert.ok(!summary.blockers?.some(b=>b.includes('fulfilled orders')||b.includes('sales and expenses')));
});test('a detected conflict appears only once even when two reviews report it',async()=>{
 const {summary}=await inspect(attribution,undefined,handout,brief);
 assert.equal(summary.blockers?.filter(s=>s.includes('sales and expenses')).length,1);
});
test('same label across tables cannot hide a contradictory but internally consistent formula',async()=>{
 const {summary}=await inspect(metrics('Proposed 10% reduction per 1,000 orders','Complaints about fulfilled orders / all fulfilled orders x 1,000; complaints per 1,000 fulfilled orders, weekly'));
 assert.ok(summary.blockers?.some(b=>b.includes('fulfilled orders')));
});
test('an attempted repair that simply removes the entire formula keeps the last draft',async()=>{
 const old=metrics('Reduce per 1,000 orders',formula);
 const outcome=await inspect(old,old.replace(formula,''));assert.equal(outcome.summary.patchedCount,0);
});
test('a weekly observation window does not change the population of all orders',async()=>{
 const {summary}=await inspect(metrics('Reduce per 1,000 orders','Complaints on orders placed that week / all orders placed that week x 1,000; complaints per 1,000 orders, weekly'));
 assert.ok(!summary.blockers?.some(b=>b.includes('orders placed that week')));
});
test('a failed local edit does not lose earlier successful edits or starve a later paragraph',async()=>{
 const {workOrder,blackboard}=createMissionFromInput({prompt:'Explain the business case.'});const s=createSessionFromWorkOrder(workOrder,blackboard);
 const lines=Array.from({length:6},(_,i)=>`Original paragraph ${i} needs review.`);
 s.outline=[{...s.outline[0],id:'body',title:'Analysis',content:lines.join('\n'),status:'completed'}];
 const api=createLiveDispatchApi(loadAiChatbotSettings(),[]);const previous=globalThis.fetch;let count=0;
 try{
 globalThis.fetch=async()=>{const i=count++;if(i===1)throw Error('offline');return new Response(JSON.stringify({text:`Revised paragraph ${i} has been checked.`}));};
 const patch=await api.patchSection(s,'body',lines.map((line,i)=>({id:`argument_${i}`,category:'completeness',severity:'critical',title:'Clarify',detail:'Clarify',matchSnippet:line,autoFixable:true,sectionId:'body'})));
 assert.match(patch.content,/Revised paragraph 0/);assert.match(patch.content,/Original paragraph 1/);assert.match(patch.content,/Revised paragraph 5/);
 }finally{globalThis.fetch=previous;}
});
import {planningTableAdvice} from '../../src/lib/dispatchRoom/manuscriptReview';
test('distinguishes early intervention comparisons from pre-intervention baselines',()=>{
 const action='| Action | Timing | Expected outcome |\n|---|---|---|\n| Pilot coaching | Start day 15; day 90 review | Days 61-90 turnover below days 1-30 |';
 assert.ok(planningTableAdvice(action).some(s=>s.includes('1–30')));assert.equal(planningTableAdvice(action.replace('day 15','day 31')).length,0);
});
test('cohort complaints need a common reporting window and a separate late count',()=>{
 const data=metrics('Reduce','Complaints concerning fulfilled orders / all fulfilled orders x 1,000; weekly, same order cohort');
 assert.ok(planningTableAdvice(data).length);assert.equal(planningTableAdvice(data+'\nCount complaints within 7 days of fulfilment; track later reports separately.').length,0);
});
test('a cascade can lack a departmental measure even with a quantified team action',()=>{
 const table='| Goal | Proposed target | Department Action | Team Action |\n|---|---|---|---|\n| Faster | 10% | Coordinate stock | Record 100% of handovers |';
 assert.ok(planningTableAdvice(table).some(s=>s.includes('phòng ban')));assert.equal(planningTableAdvice(table.replace('Coordinate stock','Check every handover')).length,0);
});
test('quotation from a located handout must match its definition even in prose',async()=>{
 const text=`${book}, Chapter 4, Mission states “The desired future of the organisation.”`;
 assert.equal((await inspect(text)).summary.courseSources?.[0]?.status,'mismatch');
 assert.equal((await inspect(text.replace('desired future of the organisation','reason the organisation exists'))).summary.courseSources?.[0]?.status,'located');
});
import { runDeterministicPaperAudit } from '../../src/lib/aiWriterClient';
test('a complete quotation ending in a curly quote is not cut off',async()=>{
 const check=async(content:string)=> {
   const order=await createMissionFromInput({prompt:'Explain team responsibility.',files:[]} as any);
   const s=createSessionFromWorkOrder(order.workOrder,order.blackboard);
   const r=await runDeterministicPaperAudit({...s,outline:[{id:'intro',title:'People',content,targetWords:140,headingLevel:'h1'} as any]});
   return r.issues.some(i=>i.detail.includes('kết thúc dang dở'));
 };
 assert.equal(await check('The handout states “Responsibility follows the assignment of work.”'),false);
 assert.equal(await check('The handout states “Responsibility follows the assignment of work and the supervisor should check the progress of each member before the end of'),true);
});

import { courseSources } from '../../src/lib/dispatchRoom/courseSources';
import { courseLocators } from '../../src/lib/dispatchRoom/courseLocators';
import { auditEvidence } from '../../src/lib/dispatchRoom/evidenceAudit';
function courseSession(content: string, source?: string) {
 const {workOrder,blackboard}=createMissionFromInput({prompt:'Explain theories in the course and acknowledge sources.'});
 const session=createSessionFromWorkOrder(workOrder,blackboard);
 session.contextFiles=source===undefined?[]:[{id:'handout',name:'course.txt',content:source}] as typeof session.contextFiles;
 session.outline=[{...session.outline[0],id:'body',title:'Analysis',content}];
 return session;
}
// Locators and definitions supplied in the local auto174/final.json audit.
const suppliedTitle='POM Chapters 1 and 2';
const suppliedCitation=`${suppliedTitle}, Chapter 1, Management describes coordinating people, time, money and information toward a goal.`;
const suppliedHandout=[suppliedTitle,'Student concept reference','Chapter 1 Management','| Management | Using people, time, money and information to reach a goal. |'].join('\n');
test('acknowledged supplied course material stays located without fabricated bibliography verification',()=>{
 const session=courseSession(suppliedCitation,suppliedHandout);
 assert.equal(courseSources(session)[0]?.status,'located');
 const evidence=auditEvidence(session.outline,[]);
 assert.equal(evidence.gatePassed,true);assert.equal(evidence.status,'unknown');
 assert.equal(evidence.recordsAvailable,0);assert.equal(evidence.verifiedCitations,0);
});
test('missing or unsupported course attachments cannot silently erase explicit locators',()=>{
 for(const source of [undefined,suppliedHandout.replace('Student concept reference','Unidentified reference')]) {
  const refs=courseSources(courseSession(suppliedCitation,source));
  assert.equal(refs.length,1);assert.equal(refs[0].status,'missing');
 }
});
test('an unrelated unsupported course title cannot hide beside a located citation',()=>{
 const refs=courseSources(courseSession(suppliedCitation+'\nEconomics Chapters 9 and 10, Chapter 9, Supply defines market availability.',suppliedHandout));
 assert.equal(refs.length,2);assert.equal(refs[1].status,'missing');
});
test('a claimed course title must start at a word boundary',()=>{
 const refs=courseSources(courseSession(suppliedCitation.replace('POM','NOTPOM'),suppliedHandout));
 assert.equal(refs.length,1);assert.equal(refs[0].status,'missing');
});
test('conflicting supplied definitions never generate an automatic course note',()=>{
 const session=courseSession(suppliedCitation,suppliedHandout+'\n| Management | A conflicting definition of management. |');
 assert.equal(courseSources(session)[0]?.status,'ambiguous');
 assert.equal(courseLocators(session).size,2);
});

import { shapeCourseParagraphs } from '../../src/lib/dispatchRoom/courseLocators';
const classroom = new Map([['Concept source: Management Chapters 7 and 8, Chapter 8, Transactional leadership. Definition: Clear expectations and an exchange of rewards for performance.', 'Transactional leadership']]);
const incorrect='One leadership approach that could be applied to the stores is path-goal leadership. This approach emphasizes clear expectations and the exchange of rewards for performance. The manager could set a service standard.';

test('a proposed approach with the wrong course definition uses the verified term and locator',()=>{
 assert.equal(shapeCourseParagraphs(incorrect,classroom),incorrect);
 const fixed=shapeCourseParagraphs(incorrect,classroom,true);
 assert.match(fixed,/is transactional leadership\./);
 assert.ok(fixed.includes('Management Chapters 7 and 8, Chapter 8, Transactional leadership'));
 assert.ok(fixed.endsWith('The manager could set a service standard.'));
 assert.equal(shapeCourseParagraphs(fixed,classroom,true),fixed);
 const other=incorrect.replace('exchange of rewards for performance','removal of barriers to performance');
 assert.equal(shapeCourseParagraphs(other,classroom,true),other);
 assert.equal(shapeCourseParagraphs(incorrect,new Map()),incorrect);
});

test('remove a long repeated passage only from free prose, preserving numbers and source quotations',()=>{
 const repeated='The department would prepare a monthly schedule and discuss discrepancies with store managers. Team leaders would compare the scheduled hours against paid hours before approving a change.';
 const end='If paid hours fall short, postpone the pilot.';
 const input=`${repeated} ${end} ${repeated}`;
 assert.equal(shapeCourseParagraphs(input,classroom),repeated+' '+end);
 for(const row of ['| '+input+' |','“'+input+'”',input.replaceAll('monthly','30-day'),input.replaceAll('monthly','monthly (Grant, 2024)')])assert.equal(shapeCourseParagraphs(row,classroom),row);
});

test('a numbered goal in future infinitive form is a proposal, not an observed effect',()=>{
 const audit=(content:string)=>auditEvidence([{id:'a',title:'Planning',content}],[],undefined,'Write two SMART goals. Label target figures as proposals.');
 const goals='Two SMART goals for a workshop are proposed. The first goal is to improve engagement and retention by 20% within 90 days. This goal is specific, measurable and attainable. The second goal is to reduce delays by 30% within 90 days.';
 assert.deepEqual(audit(goals).claimLedger.map(row=>row.status),['inference','inference']);
 for(const extra of ['Results already improved by 20% within 90 days.', 'The second goal was achieved by 30% within 90 days.', 'The first goal is to reduce delays by 30% within 90 days, and costs already fell by 20%.']) assert.ok(audit(goals+' '+extra).unresolvedClaims.length);
});

test('quoted concept before a handout is checked with the exact chapter and definition',async()=>{
 const ref=(term:string,chapter:number,definition:string)=>`The concept of “${term}” from ${book}, Chapter ${chapter}, which defines ${definition}.`;
 for(const [term,chapter,definition,status] of [['Mission',4,'the reason the organisation exists','located'],['Mission',5,'the reason the organisation exists','missing'],['Mission',4,'an unrelated definition','mismatch'],['Missing',4,'the reason the organisation exists','missing']] as const){
  const sources=(await inspect(ref(term,chapter,definition))).summary.courseSources;
  assert.deepEqual(sources?.map(s=>[s.term,s.status]),[[term,status]]);
 }
});

test('a short exact handout credit counts only when the prose uses its term and its definition is unambiguous',async()=>{
 const source=handout+'\n| Management | Coordinate time, tasks and staff to reach a goal. |';
 const body='Management involves coordinating staff and shift time to complete orders before closing.';
 const note=`Concept source: ${book}, Chapter 5, Management.`;
 const missing=async (text:string,file=source)=>Boolean((await inspect(text,undefined,file)).summary.blockers?.some(b=>b.includes('Thiếu nguồn cho lý thuyết')));
 assert.equal(await missing(body+'\n'+note.replace('Chapter 5,','Chapter 4,')),true);
 assert.equal(await missing(body+'\n'+note+' Definition: Recovery after an accident.'),true);
 assert.equal(await missing('Check staffing before closing.\n'+note),true);
 assert.equal(await missing(body+'\n'+note,source+'\n| Management | Something quite different about office duties. |'),true);
 assert.equal(await missing(body+'\n'+note),false);
});

test('separate full locators joined by and do not create a phantom term',async()=>{
 const text=`${book}, Chapter 4, Mission and ${book}, Chapter 4, Vision describe distinct concepts.`;
 assert.deepEqual((await inspect(text)).summary.courseSources?.map(x=>x.term),['Mission','Vision']);
});
test('one verified correction may proceed while a separate missing source stays flagged',async()=>{
 const text=`${book}, Chapter 4, Power matters. ${book}, Chapter 4, Magic.`;
 const result=await inspect(text,text.replace('4, Power','5, Power'));
 assert.equal(result.summary.patchedCount,1);
 assert.equal(result.summary.passed,false);
 assert.ok(result.summary.blockers?.some(b=>b.includes('Magic')));
});
test('duplicate citations cannot be dropped while repairing a different locator',async()=>{
 const text=`${valid} ${valid} ${book}, Chapter 4, Power matters.`;
 assert.equal((await inspect(text,text.replace(valid,'').replace('4, Power','5, Power'))).summary.patchedCount,0);
});
