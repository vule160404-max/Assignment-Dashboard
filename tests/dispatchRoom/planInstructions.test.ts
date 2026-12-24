import test from 'node:test';
import assert from 'node:assert/strict';
import {argumentChecks} from '../../src/lib/dispatchRoom/manuscriptReview';
import {auditEvidence} from '../../src/lib/dispatchRoom/evidenceAudit';
const review=(content:string)=>auditEvidence([{id:'s',title:'Operations',content}],[],undefined,'Recommend an action plan for the next 90 days.').claimLedger?.map(c=>c.status);
for(const text of ['On day 42, check both improvements, staffing and cost against the cap.', 'On day 90 compare days 70-83 with days 1-14.', 'Report the share over 30 minutes late to expose extreme delays.', '| Proposed: record 100% of invoices; flag every missing item before release |']) {
 test(`planning instruction is not an observation: ${text}`,()=>assert.deepEqual(review(text),['inference']));
}
for(const text of ['On day 42, check whether sales rose 45%.','On day 91 compare days 90-93 with days 1-14.','On day 90 compare days 83-70 with days 1-14.','Report the share over 30 minutes late because sales fell.','| Observed 53 failures | Proposed: log 100% of issues |','| Proposed: record 100% of issues; sales rose |']) {
 test(`keep evidence requirement: ${text}`,()=>assert.ok(review(text)?.includes('unresolved')));
}
test('different method labels still identify both procedures',()=>{
 const requirements=['Recommend two practical methods.','For each method, identify who makes the decision, how departments communicate and follow up.'];
 const text='First, management approves budgets and logs expenses. Finance reviews weekly.\nThe second method uses a forum. Operations decides, records and checks changes.';
 assert.deepEqual(argumentChecks(requirements,text),[]);
 assert.ok(argumentChecks(requirements,text.replace('First,','Secondly,')).length);
});
test('recognise measured cascade only when each goal has actionable targets',()=>{
 const q=['Write two SMART goals and show the cascade.'];
 const row='| Reduce delay | 10% | Operations checks every list | Proposed: review 100% of orders |';
 const table='| Goal | Target | Department | Team |\n|---|---|---|---|\n'+row+'\n'+row.replace('delay','costs')+'\nLock the proposed targets after the pilot.';
 assert.deepEqual(argumentChecks(q,table),[]);
 assert.ok(argumentChecks(q,table.replace('review 100% of orders','try harder')).length);
});
for(const text of ['Days 1-14 are for measurement only.','Pilot on days 22-35 only if staff minutes cover extra time per order multiplied by volume.', 'On day 42, compare both reductions with targets and costs with the cap.']) {
 test(`timing of a proposed pilot: ${text}`,()=>assert.deepEqual(review(text),['inference']));
}
test('separate KPI formula from observed values',()=>{
 assert.deepEqual(review('| (Actual cost - approved budget) / approved budget x 100; percent monthly, all operating departments. |'),[]);
 assert.ok(review('| (Actual cost - budget) / budget x 100; actual deficit 45% |')?.includes('unresolved'));
});
test('identifies explicit adverse reporting effects and mitigation',()=>{
 const plan='| Action | Owner | Timing | KPI | Expected outcome |\n|---|---|---|---|---|\n| Fiscal review | HR | May | Cost | Stable |\n';
 const flags=(text:string)=>argumentChecks(['Explain action-plan table and risks.'],plan+text).filter(c=>c.problem.includes('rủi ro theo bảng'));
 assert.equal(flags('Finance should cap trial costs. Better logging could raise recorded complaints even if service improves. Compare original messages with logged cases.').length,0);
 assert.ok(flags('Finance should cap trial costs.').length);
});
const planTable='| Goal | Proposed target |\n|---|---|\n| Reduce delays | Proposed 12% reduction |\n\n';
const feasibility='At fixed volume, preventable delivery delays must account for at least 12% of all delays to meet the first target through dispatch changes alone.';
const scenario='Even this best case must cut the median by 12%.';
for(const text of ['Measure days 2-16 and lock baselines on day 20.',planTable+feasibility,planTable+scenario]){
 test(`a bounded schedule or feasibility condition is a proposal: ${text.slice(-48)}`,()=>{
  assert.equal(review(text)?.at(-1),'inference');
 });
}
for (const text of ['Measure days 16-2 and lock baselines on day 20.','Measure days 2-16 and lock baselines on day 10.', 'Measure days 2-16 and lock baselines on day 91.', feasibility,scenario,planTable+scenario.replace('12%','18%'),planTable+feasibility.replace('must account','account'),planTable+scenario.replace('must cut','has cut'),planTable+scenario.replace('12%.','12% after volume fell.')]){
 test(`reject invalid time windows or unsupported claims: ${text.slice(-55)}`,()=>assert.equal(review(text)?.at(-1),'unresolved'));
}
for (const line of ['Two training recommendations are: (1) coaching and (2) mentoring.', 'The 90-day action plan is designed to improve staffing.', 'By implementing a 90-day improvement plan, the team can support service.']) {
 test('proposal labels do not assert a measurement: '+line,()=>assert.equal(review(line)?.includes('unresolved'),false));
}
for(const line of ['Two actions are: (1) training and (2) mentoring raised sales 4%.', 'Sales rose during the 90-day action plan.', 'The 91-day action plan is designed to improve staffing.', 'The 90-day action plan raised sales by 20%.','The team recruited (1) manager and (2) cashiers.', 'The 90-day action plan is designed to increase sales by 53%.']) {
 test('continue to detect measured impact or unsupported quantities: '+line,()=>assert.ok(review(line)?.includes('unresolved')));
}
const windowPair='Days 31–60 and 61–90 provide separate, equal comparison windows.';
const recurring='All four cover each complete 30-day window and are reviewed on days 30, 60 and 90; weekly checks flag incidents without treating incomplete windows as comparable results.';
const formula='| KPI | Formula | Why it matters |\n|---|---|---|\n| Variance | (Actual cost − approved cost) / approved cost × 100; % | Tracks spending |';
for(const line of [windowPair,recurring,formula]) {
 test('interpret comparison or symbolic definition: '+line.slice(0,28),()=>assert.ok(!review(line)?.includes('unresolved')));
}
for(const line of [windowPair.replace('31','30'),windowPair.replace('61','60'),windowPair.replace('90','91'),windowPair+' Sales rose 10%.',recurring.replace('60','75'),recurring.replace('90','120'),recurring.replace('flag incidents','record 32 failures'),formula.replace('Actual cost','50'),formula.replace('100;','1000;')]) {
 test('require evidence outside valid interval or formula: '+line,()=>assert.ok(review(line)?.includes('unresolved')));
}
test('monthly variance formula with coverage is a definition, not an observation',()=>{
 const cell='Monthly percentage: (actual improvement expenditure − approved improvement budget) / approved improvement budget × 100; all programme costs included.';
 const tbl=formula.replace(/\(Actual cost.*?; %/,cell);
 assert.ok(!review(tbl)?.includes('unresolved'));
 assert.ok(review(tbl.replace('actual improvement expenditure','actual spending 45'))?.includes('unresolved'));
});

test('a proposed review schedule stays inside the stated planning horizon',()=>{
 const schedule='Strategically, top management would compare service gains, workload and cost at days 60 and 90 before expanding or revising investment.';
 for(const bad of ['0 and 90','90 and 60','60 and 60','60 and 91']) assert.ok(review(schedule.replace('60 and 90',bad))?.includes('unresolved'));
 for(const bad of [schedule.replace('would compare','compared'),schedule.replace('service gains','sales rose'),schedule.replace('before','after sales rose 15% before')]) assert.ok(review(bad)?.includes('unresolved'));
 assert.deepEqual(review(schedule),['inference']);
});

test('proposed monitoring thresholds refer to explicit targets in this manuscript',()=>{
 const sentence='Tactically, operations would review delivery and mature complaint results weekly, investigating results below the proposed 95% and 90% thresholds.';
 const audit=(targets:string,body=sentence)=>auditEvidence([{id:'plan',title:'Plan',content:targets},{id:'s',title:'Controls',content:body}],[],undefined,'Recommend an action plan for the next 90 days.').claimLedger?.find(c=>c.sectionId==='s')?.status;
 const table='| KPI | Proposed target |\n|---|---|\n| Delivery | At least 95% |\n| Closure | At least 90% |';
 for (const wrong of ['',table.replace('90%','80%'), table.replace('Proposed target','Observed'),table.replace('At least 90%','At least 190%')]) assert.equal(audit(wrong),'unresolved',wrong);
 for (const bad of [sentence.replace('would review','reviewed'),sentence.replace('weekly','after sales rose'),sentence.replace('weekly','with 10% growth'),sentence.replace('95%','105%')]) assert.equal(audit(table,bad),'unresolved',bad);
 assert.equal(audit(table),'inference');
});

test('control repairs must request the dates and thresholds that validation requires',async()=>{
 const {createLiveDispatchApi}=await import('../../src/lib/dispatchRoom/liveDispatchApi');
 const {loadAiChatbotSettings}=await import('../../src/lib/aiWriterClient');
 const api=createLiveDispatchApi(loadAiChatbotSettings(),[]);
 const original='Operationally, supervisors check overdue orders daily and adjust staffing. Tactically, managers investigate results below 85% weekly. Strategically, directors compare workload on days 30 and 80 before revising investment.';
 const [check]=argumentChecks(['Include strategic, tactical and operational control examples.'],original);
 assert.ok(check);
 const updated=original.replace('compare workload','compare workload against baseline');
 const previous=globalThis.fetch;
 try{
 for (const replacement of [updated, updated.replace('85%','80%'),updated.replace('30 and ','')]){
 let prompt='';
 globalThis.fetch=async(_,opts)=>{prompt=JSON.parse(String(opts?.body)).userPrompt;return new Response(JSON.stringify({text:replacement}));};
 const patch=await api.patchSection({outline:[{id:'a',content:original}]} as Parameters<typeof api.patchSection>[0],'a',[{id:'argument_a',category:'completeness',severity:'critical',title:'Clarify',detail:check.instruction,matchSnippet:original,autoFixable:true,sectionId:'a'}]);
 assert.doesNotMatch(prompt,/do not repeat dates/i);
 assert.match(prompt,/preserve all original dates and numbers in order/i);
 assert.equal(patch.content,replacement===updated?updated:original);
 }
 }finally{globalThis.fetch=previous;}
});

test('repair only a missing comparator without redistributing figures across control levels',async()=>{
 const {createLiveDispatchApi}=await import('../../src/lib/dispatchRoom/liveDispatchApi');
 const {loadAiChatbotSettings}=await import('../../src/lib/aiWriterClient');
 const api=createLiveDispatchApi(loadAiChatbotSettings(),[]);
 const original='Compare workload with baseline and expenditure with the approved budget. Operationally, supervisors check overdue orders daily and adjust staffing. Tactically, managers investigate results below 85% weekly. Monthly reviews use closed periods. Strategically, directors would compare cost and workload at days 30 and 80 before revising investment.';
 const req=['Include strategic, tactical and operational control examples.'];
 const [check]=argumentChecks(req,original);
 assert.ok(check);
 const previous=globalThis.fetch;
 const phrase='against the approved budget and baseline workload';
 try{
 for(const response of [phrase,'against 14 new targets','against rivals. Cut staffing','in line with the plan','against baseline and stop production','against an extra budget'] ){
 let prompt='';
 globalThis.fetch=async(_,opts)=>{prompt=JSON.parse(String(opts?.body)).userPrompt;return new Response(JSON.stringify({text:response}));};
 const patch=await api.patchSection({outline:[{id:'a',content:original}]} as Parameters<typeof api.patchSection>[0],'a',[{id:'argument_a',category:'completeness',severity:'critical',title:'Clarify',detail:check.instruction,matchSnippet:original,autoFixable:true,sectionId:'a'}]);
 assert.doesNotMatch(prompt,/85%|14 days/);
 assert.equal(patch.content,response===phrase?original.replace(' at days',` ${phrase} at days`):original);
 if(response===phrase)assert.equal(argumentChecks(req,patch.content!).length,0);
 }
 }finally{globalThis.fetch=previous;}
});

test('no invented budget benchmark for an unsupported cost comparison',async()=>{
 const {createLiveDispatchApi}=await import('../../src/lib/dispatchRoom/liveDispatchApi');
 const {loadAiChatbotSettings}=await import('../../src/lib/aiWriterClient');
 const api=createLiveDispatchApi(loadAiChatbotSettings(),[]);
 const original='Operationally, supervisors check overdue orders daily and adjust staffing. Tactically, managers investigate results below 85% weekly. Strategically, directors would compare cost and workload at days 30 and 80 before revising investment.';
 const [check]=argumentChecks(['Include strategic, tactical and operational control examples.'],original);
 const previous=globalThis.fetch;
 try{
 globalThis.fetch=async()=>new Response(JSON.stringify({text:'against the approved budget and baseline workload'}));
 const patch=await api.patchSection({outline:[{id:'a',content:original}]} as Parameters<typeof api.patchSection>[0],'a',[{id:'argument_a',category:'completeness',severity:'critical',title:'Clarify',detail:check.instruction,matchSnippet:original,autoFixable:true,sectionId:'a'}]);
 assert.equal(patch.content,original);
 }finally{globalThis.fetch=previous;}
});

test('a prospective minutes to hours conversion is not a historical claim',()=>{
 const calc='Before adoption, finance and operations would measure baseline performance and test required hours: expected cases multiplied by handling minutes, divided by 60.';
 for(const wrong of [calc.replace('60','30'),calc.replace('handling minutes','handling days'),calc.replace('expected cases','200 cases'),calc.replace('would measure','measured')])assert.ok(review(wrong)?.includes('unresolved'),wrong);
 assert.deepEqual(review(calc),['inference']);
});
test('a leading percentage multiplier in a variance formula is a unit, not a result',()=>{
 const calc='Monthly percentage: 100 x (actual minus approved expenditure) / approved expenditure, for each department';
 for(const wrong of [calc.replace('100','1000'),calc.replace('actual','actual 100'),calc.replace('/ approved','/ actual'),calc+' rose by 10%'])assert.ok(review(`| ${wrong} |`)?.includes('unresolved'),wrong);
 assert.deepEqual(review(`| ${calc} |`),[]);
});

test('a list introduction repeats the requested horizon without asserting measured results', () => {
  assert.deepEqual(review('Three practical actions for the next 90 days are:'), ['inference']);
  assert.deepEqual(review('Two proposed actions for the next 90 days are as follows:'), ['inference']);
});

test('a different horizon or an asserted outcome still needs supporting evidence', () => {
  for (const sentence of [
    'Three practical actions for the next 91 days are:',
    'Three practical actions for the next 90 days are proven to improve delivery by 18%.',
    'Three practical actions for the next 90 days are: costs fell by 15%.',
    'Reported results for the next 90 days are:',
  ]) assert.ok(review(sentence)?.includes('unresolved'), sentence);
});
