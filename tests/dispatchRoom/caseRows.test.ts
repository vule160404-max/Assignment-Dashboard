import test from 'node:test';
import assert from 'node:assert/strict';
import {composeCaseTables} from '../../src/lib/dispatchRoom/caseRows';
import {linkedOutcomes} from '../../src/lib/dispatchRoom/linkedOutcomes';
import {missingTables} from '../../src/lib/dispatchRoom/requiredTables';

const facts = 'Elm is a repair cooperative. Its main departments: operations, finance, HR and customer service. Poor coordination causes complaints and delivery delays. Staff feel overworked. It records staff turnover and budget variance.';
const planning = 'Write two SMART goals and show how they cascade from top management to departments and teams. Present the two goals in a table.';
const control = 'Choose four useful KPIs. Present the four KPIs in a table showing formula and rationale. Recommend three practical actions for the next 90 days. Present an action-plan table with owner, timing, KPI and expected outcome and distinguish fiscal, staffing and directional responsibilities.';
const assignment = `Case study: Elm\n${facts}\nRole\nAdvise management.\n${planning}\n${control}\nYou may use complaints, delivery delays, staff turnover, budget variance, stock-outs or absenteeism.`;
const links = (mode: 'planning' | 'control', prior = '') => linkedOutcomes(assignment, mode === 'planning' ? planning : control, prior);
const rows = (text: string) => text.split('\n\n').map(block => block.split('\n').slice(2).map(row => row.split('|').slice(1, -1).map(cell => cell.trim())));
const planValue = JSON.stringify({targetPercent: 5, minutesPerShift: 10, departmentAction: 'Check every exception and assign a correction before the next shift', teamAction: 'Record one unresolved exception at each shift handover'});
const rationales = JSON.stringify(['Use complaints to decide which handover failures need correction', 'Use delivery delays to decide whether dispatch coordination needs reallocation', 'Use staff turnover to decide whether workload protection needs revision', 'Use budget variance to decide whether discretionary pilot spending should stop']);
const actions = JSON.stringify(['Reconcile pilot commitments against the approved cap before each purchase', 'Reserve correction time and record workload concerns at every shift handover', 'Review the exception register and compare both outcome rates before scaling']);

test('planning fixes two linked outcomes, feasible conditional proposals and a concrete cascade', async () => {
  const prompts: string[] = [];
  const result = await composeCaseTables('planning', facts, links('planning'), '', async prompt => { prompts.push(prompt); return planValue; });
  assert.equal(rows(result)[0].length, 2);
  assert.equal(prompts.length, 2);
  assert.ok(prompts.every(prompt => !prompt.includes(facts)));
  assert.match(result, /avoidable.*5%|5%.*avoidable/is);
  assert.match(result, /10 minutes per shift/i);
  assert.match(result, /abandon|revise/i);
  assert.match(result, /days 1-14/i);
  assert.match(result, /days 76-89/i);
  assert.deepEqual(missingTables([planning], result, facts), []);
});

test('control fixes four definitions and three real responsibility types, preserving targets', async () => {
  const prior = '| SMART goal | Proposed target by day 90 |\n|---|---|\n| complaints | 7% relative reduction |\n| delivery delays | 9% relative reduction |';
  const prompts: string[] = [];
  const result = await composeCaseTables('control', facts, links('control', prior), prior, async prompt => { prompts.push(prompt); return prompts.length === 1 ? rationales : actions; });
  const tables = rows(result);
  assert.equal(tables.length, 2);
  assert.deepEqual(tables[0].map(row => row[0]), ['complaints', 'delivery delays', 'staff turnover', 'budget variance']);
  assert.deepEqual(tables[1].map(row => row[1]), ['Fiscal', 'Staffing', 'Directional']);
  assert.deepEqual(tables[1].map(row => row[2]), ['Finance manager (proposed)', 'HR manager (proposed)', 'Chief executive (proposed)']);
  assert.ok(prompts.length <= 3);
  assert.match(result, /average headcount/i);
  assert.match(result, /promised/i);
  assert.match(result, /7%/);
  assert.match(result, /9%/);
  assert.match(result, /zero|undefined/i);
  assert.doesNotMatch(result, /records show|existing dashboard|already collects/i);
  assert.deepEqual(missingTables([control], result, facts), []);
});

test('alternate outcomes use their own denominators and available department roles', async () => {
  const otherFacts = facts.replaceAll('delivery delays', 'stock-outs').replace('staff turnover', 'absenteeism').replace(', HR and customer service', ' and purchasing');
  const otherLinks = links('control').replaceAll('delivery delays', 'stock-outs').replaceAll('staff turnover', 'absenteeism');
  let calls = 0;
  const result = await composeCaseTables('control', otherFacts, otherLinks, '', async () => ++calls === 1 ? rationales.replaceAll('delivery delays', 'stock-outs').replaceAll('staff turnover', 'absenteeism') : actions);
  assert.match(result, /employee-days scheduled/i);
  assert.match(result, /stock-outs/i);
  assert.doesNotMatch(result, /HR manager/);
  assert.equal(rows(result)[1].length, 3);
});

test('unusable responses and unsupported scope fail closed for caller fallback', async () => {
  for (const response of ['', 'not JSON', '[]', planValue.replace('Check every exception and assign a correction before the next shift', 'Monitor progress')]) {
    assert.equal(await composeCaseTables('planning', facts, links('planning'), '', async () => response), '');
  }
  assert.equal(await composeCaseTables('control', facts, links('control'), '', async () => { throw new Error('offline'); }), '');
  assert.equal(await composeCaseTables('planning', facts, '', '', async () => { throw new Error('must not ask'); }), '');
  assert.equal(await composeCaseTables('control', facts, links('control').replaceAll('complaints', 'unknown metric'), '', async () => rationales), '');
});

test('retain usable keyed KPI responses and preserve order without trusting unknown keys',async()=>{
 const keyed=Object.fromEntries(['complaints','delivery delays','staff turnover','budget variance'].map((name,i)=>[name,JSON.parse(rationales)[i]]).reverse());
 for(const obj of [keyed,{...keyed,malicious:'unexpected'}]){
  let calls=0;const result=await composeCaseTables('control',facts,links('control'),'',async()=>++calls===1?JSON.stringify(obj):actions);
  assert.equal(result.includes('Fiscal'),obj===keyed);
 }
});
test('request a constrained retry on an invalid proposed percent, keeping real input intact',async()=>{
 let calls=0;const result=await composeCaseTables('planning',facts,links('planning'),'',async()=>++calls===1?planValue.replace(':5,',':15,'):planValue);
 assert.equal(calls,3);assert.match(result,/5% relative/);assert.doesNotMatch(result,/15%/);
});

test('preserve validated measures when a rationale describes a symptom but omits its decision', async()=>{
 let n=0;
 const text=await composeCaseTables('control',facts,links('control'),'',async()=>++n===1?rationales.replace(/to decide/g,'to understand').replace('correction','intervention').replace('reallocation','resources').replace('revision','attention').replace('stop','pause'):actions);
 assert.equal(rows(text)[1]?.length,3);assert.match(text,/decide|investigate/i);
});
test('keep both tables concise and never allocate a quota of adverse events to staff',async()=>{
 const plan=await composeCaseTables('planning',facts,links('planning'),'',async()=>planValue.replace('Record one unresolved exception at each shift handover','Record one complaint per shift for monitoring.'));
 assert.ok(plan);assert.doesNotMatch(plan,/Record one complaint per shift|\.\./);assert.ok(plan.split(/\s+/).length<205);
 let count=0;const result=await composeCaseTables('control',facts,links('control',plan),plan,async()=>++count===1?rationales:actions);
 assert.ok(result);assert.ok(result.split(/\s+/).length<325) /* Includes measurement conventions and carried target conditions. */;assert.match(result,/5%/);
});

test('replace strategic filler with metric-specific proposed corrections and retain valid mechanisms', async () => {
 const vague=JSON.stringify({targetPercent:5,minutesPerShift:8,departmentAction:"Check each department growth mission statement and align with company goals",teamAction:'Record one key performance indicator per shift to reflect company strategy'});
 const result=await composeCaseTables('planning',facts,links('planning'),'',async()=>vague);
 assert.ok(result);assert.doesNotMatch(result,/mission statement|key performance indicator|company strategy/);
 const data=rows(result)[0];
 assert.match(data[0][3],/complaint/i);assert.match(data[0][4],/complaint/i);
 assert.match(data[1][3],/overdue|promised|delivery/i);assert.match(data[1][4],/overdue|delivery/i);
 assert.match(result,/follow-up/i);
 const specific=planValue.replace('Check every exception and assign a correction before the next shift','Check every complaint and assign a customer response before handover').replace('Record one unresolved exception at each shift handover','Resolve one complaint per shift if an unresolved case is available');
 const valid=await composeCaseTables('planning',facts,links('planning'),'',async()=>specific);
 assert.match(valid,/assign a customer response before handover/);
});

test('directional outcome labels equal targets and keeps periods and conditions',async()=>{
 const plan=await composeCaseTables('planning',facts,links('planning'),'',async()=>planValue);
 let n=0;const result=await composeCaseTables('control',facts,links('control',plan),plan,async()=>++n===1?rationales:actions);
 const outcome=rows(result)[1][2][5];
 assert.match(outcome,/complaints:.*5%/i);assert.match(outcome,/delivery delays:.*5%/i);
 assert.match(outcome,/76-89/);assert.match(outcome,/1-14/);assert.match(outcome,/baseline.*zero/);
});

test('all supported outcomes receive their own mechanisms and measurement conventions',async()=>{
 for(const [name,pattern] of [['customer complaints',/complaint/],['stock-outs',/stock|replenish/],['staff turnover',/departure|retention/],['absenteeism',/absence|absent/],['budget variance',/spend|budget/]] as const){
  const result=await composeCaseTables('planning',facts,`One SMART row for ${name}, one for delivery delays.`,'',async()=>planValue);
  assert.ok(result);const row=rows(result)[0][0];assert.match(row[3],pattern);assert.match(row[4],pattern);
  if(name==='stock-outs')assert.match(result,/frequency/);
  if(name==='budget variance')assert.match(result,/positive|overspend/);
 }
});


test('distinct target periods and zero-baseline safeguards survive control carry-over',async()=>{
 const prior='| SMART goal | Target |\n|---|---|\n| complaints | Proposed 4% relative reduction. Compare days 60-73 against days 1-14. Revise if baseline is zero. |\n| delivery delays | Proposed 6% relative reduction. Compare days 76-89 against days 15-28. |';
 let n=0;const result=await composeCaseTables('control',facts,links('control',prior),prior,async()=>++n===1?rationales:actions);
 assert.match(result,/complaints:.*4%.*60-73.*baseline is zero/);
 assert.match(result,/delivery delays:.*6%.*76-89.*15-28/);
 assert.match(result,/count each order once within a fixed follow-up window/);
});

test('malformed numeric and action fields still fail closed',async()=>{
 for(const patch of [{targetPercent:0},{targetPercent:'5'},{minutesPerShift:16},{departmentAction:'Check every complaint currently recorded by the team'},{teamAction:'Record one complaint per shift | invented observation'}]){
  assert.equal(await composeCaseTables('planning',facts,links('planning'),'',async()=>JSON.stringify({...JSON.parse(planValue),...patch})), '');
 }
});

test('when concrete feedback actions fail formatting, retain valid proposed quantities and repair scope locally',async()=>{
 const weak=JSON.stringify({targetPercent:6,minutesPerShift:7,departmentAction:'Implement a centralized customer feedback system to track and resolve complaints in real time',teamAction:'Establish a daily shift log where each team records one specific complaint resolution action per shift'});
 const plan=await composeCaseTables('planning',facts,links('planning'),'',async()=>weak);
 assert.match(plan,/6% relative/);assert.match(plan,/7 minutes/);assert.match(plan,/each|every/i);
 assert.doesNotMatch(plan,/centralized|shift log/);assert.match(rows(plan)[0][1][3],/delivery|promised|overdue/);
});


test('a lower incidence needs prevention before failure, an explicit workload check and matched staffing windows', async () => {
  const plan = await composeCaseTables('planning', facts, links('planning'), '', async () => planValue);
  const [complaints, delays] = rows(plan)[0];
  assert.match(complaints[3], /root cause|recurring cause|repeat cause/i);
  assert.match(complaints[4], /before|prevent/i);
  assert.match(delays[4], /before|at.risk/i);
  assert.match(plan, /20 minutes|20 min\b/);
  assert.match(plan, /spare|unused|free/i);
  let calls = 0;
  const result = await composeCaseTables('control', facts, links('control', plan), plan, async () => ++calls === 1 ? rationales : actions);
  const [, list] = rows(result);
  assert.match(list[1][5], /14.day|fortnight/i);
  assert.match(list[2][5], /pause|stop|hold off/i);
  assert.match(list[2][5], /budget|cap\b/i);
});

test('the proposed complaint window closes by the decision date on both tables',async()=>{
 const plan=await composeCaseTables('planning',facts,links('planning'),'',async()=>planValue);
 let calls=0;
 const control=await composeCaseTables('control',facts,links('control',plan),plan,async()=>++calls===1?rationales:actions);
 for(const table of [plan,control]){
   assert.match(table,/within 24 hours of completion/i);
   assert.match(table,/days 76-89/i);
 }
 assert.match(control,/end of day 90/i);
});

test('pilot decision requires capacity and preventable cases, not extrapolation from a shift check',async()=>{
 const plan=await composeCaseTables('planning',facts,links('planning'),'',async()=>planValue);
 let calls=0;
 const result=await composeCaseTables('control',facts,links('control',plan),plan,async()=>++calls===1?rationales:actions);
 assert.match(result,/all (?:eligible )?orders|whole (?:cohort|period)/i);
 assert.match(result,/avoidab(?:le|ility)|preventable/i);
 assert.match(result,/time the checks|time each check|measure .*minutes/i);
 assert.match(result,/overtime|coverage/i);
});

test('protect shifts through the decision and keep the final measurement window staffed',async()=>{
 for(const metric of ['staff turnover','absenteeism']){
  const brief=links('control').replaceAll('staff turnover',metric);
  let n=0;
  const output=await composeCaseTables('control',facts,brief,'',async()=>++n===1?rationales.replaceAll('staff turnover',metric):actions);
  const [,staffing,decision]=rows(output)[1];
  assert.match(staffing[3],/Days 15-90/i);
  assert.match(staffing[3],/days 1-14/i);
  assert.ok(staffing[5].includes(metric));
  assert.match(staffing[5],/rise|increase|above|exceeds/i);
  assert.match(staffing[5],/review|investigate/i);
  assert.match(staffing[5],/weekly.*overtime|overtime.*weekly/i);
  assert.match(staffing[5],/14.day/i);
  assert.match(staffing[5],/overtime hours.*hours worked/i);
  assert.match(staffing[5],/record.*days 1-14/i);
  assert.match(decision[3],/end of day 90/i);
  assert.match(brief,/days 15-90/i);
  assert.doesNotMatch(brief,/15-75/i);
 }
});

test('compare service rates for like orders and defer expansion if the mix cannot be matched',async()=>{
 for(const alternate of [false,true]){
  const swap=(s:string)=>alternate?s.replaceAll('delivery delays','stock-outs'):s;
  const brief=swap(links('control'));
  let n=0;
  const output=await composeCaseTables('control',swap(facts),brief,'',async()=>++n===1?swap(rationales):actions);
  const decision=rows(output)[1][2][5];
  if(!alternate){
    assert.match(decision,/order (mix|type)/i);
    assert.match(decision,/baseline (weights|shares|mix)/i);
    assert.match(decision,/pause|defer/i);
    assert.match(decision,/unmatched|missing|unavailable/i);
  }else assert.doesNotMatch(decision,/order (mix|type)/i);
 }
});

test('turnover in the KPI table states the same measurement window as the staffing action',async()=>{
 const output=await composeCaseTables('control',facts,links('control'),'',async q=>q.includes('four short')?rationales:actions);
 const [kpis,plan]=rows(output);
 assert.match(kpis.find(r=>r[0]==='staff turnover')![1],/departures .*14-day.*average headcount|departures .*average headcount.*14-day/i);
 assert.match(plan.find(r=>r[1]==='Staffing')![5],/14-day rate/i);
});
test('pre-purchase control accounts for actuals, outstanding obligations and new orders separately',async()=>{
 const prior=await composeCaseTables('planning',facts,links('planning'),'',async()=>planValue);
 const replies=[rationales,actions];
 const tables=rows(await composeCaseTables('control',facts,links('control',prior),prior,async()=>replies.shift()!));
 const fiscal=tables[1].find(r=>r.includes('Fiscal'))!.join(' ');
 assert.match(fiscal,/actual spending/i);
 assert.match(fiscal,/outstanding commitments/i);
 assert.match(fiscal,/proposed purchase/i);
 assert.match(fiscal,/before each purchase/i);
 assert.match(fiscal,/budget variance/i);
  assert.match(tables[1].find(r=>r.includes('Fiscal'))![5],/proposed.*day 90.*actual.*budget/i);
  assert.match(fiscal,/block.*cap/i);
 assert.match(tables[0][3].join(' '),/actual spending - approved budget/);
});
test('retry a malformed goal field before handing planning to free text generation',async()=>{
 const malformed=JSON.stringify({...JSON.parse(planValue),minutesPerShift:30});
 const replies=[malformed,planValue,planValue];
 const table=await composeCaseTables('planning',facts,links('planning'),'',async()=>replies.shift()!);
 assert.equal(rows(table)[0].length,2);assert.match(table,/Proposed 5%/);assert.doesNotMatch(table,/has decided/);
});
test('an extra numeric target in a retry cannot displace the valid planning table',async()=>{
 const replies=[planValue,JSON.stringify({...JSON.parse(planValue),targetPercent:20}),JSON.stringify({targetPercent:5,minutesPerShift:8,departmentAction:'Implement a centralized inventory management system to track stock levels in real time and reduce stock-outs by 5%',teamAction:'Establish a daily inventory check protocol where each team records one key inventory item per shift to ensure accuracy and consistency'})];
 const table=await composeCaseTables('planning',facts,links('planning'),'',async()=>replies.shift()!);
 assert.equal(rows(table)[0].length,2);assert.match(table,/at-risk delivery/i);assert.doesNotMatch(table,/stock-outs|inventory|20%/i);
});

test('performance indicators trigger checks instead of certifying causes',async()=>{
 const unsafe=JSON.stringify(['Use complaints to identify broken procedures which cause repeated customer issues','Use delivery delays to highlight poor coordination leading to lost revenue','Use staff turnover to assess morale which is affected by poor management','Budget variance proves inadequate financial planning by directors']);
 let calls=0;
 const result=await composeCaseTables('control',facts,links('control'),'',async()=>++calls===1?unsafe:actions);
 const kpis=rows(result)[0];assert.equal(kpis.length,4);
 for(const row of kpis){assert.doesNotMatch(row[2],/which cause|leading to|affected by|proves/i);assert.match(row[2],/check|compare|review|trace/i);assert.match(row[2],/decide/i)}
});

test('test the proposed reduction against a measured share of baseline events for each service goal',async()=>{
 for(const percent of [4,6]){
  const plan=await composeCaseTables('planning',facts,links('planning'),'',async()=>planValue.replace('"targetPercent":5','"targetPercent":'+percent));
  assert.equal(rows(plan)[0].length,2);
  for(const row of rows(plan)[0]){
   assert.match(row[1],/avoidable (?:cases|events)\s*\/\s*(?:all|total) (?:cases|events)/i);
   assert.match(row[1],new RegExp(`below ${percent}%`));
   assert.match(row[1],/zero/i);
   assert.match(rows(plan)[0][0][4],/Both goals at equal volume: checks\/shift × estimated cases prevented\/check ≥ target fraction × baseline cases\/shift/i);
   assert.match(row[1],/pilot|trial/i);
   assert.match(row[1],/capacity|staff time/i);
  }
 }
});
test('a proposed time allowance is conditional on measured pilot duration for both goals',async()=>{
 const plan=rows(await composeCaseTables('planning',facts,links('planning'),'',async()=>planValue))[0];
 assert.equal(plan.length,2);
 for(const row of plan)assert.match(row[2],/time (?:the )?pilot.*approve.*only if.*fit/i);
});
test('recover valid quantities from verbose action retries without carrying over invented approval',async()=>{
 const retry={targetPercent:5,minutesPerShift:8,departmentAction:'Implement a centralized complaint tracking system where each department logs and resolves customer complaints within 8 minutes per shift. Top management has approved the target. This system guarantees a prompt resolution.',teamAction:'Train representatives to handle every complaint in 8 minutes per shift. This protocol will be reviewed and updated to ensure it remains effective and relevant to the company.'};
 const invalid=JSON.stringify({...retry,targetPercent:20});
 const replies=[invalid,JSON.stringify(retry),planValue];
 const table=await composeCaseTables('planning',facts,links('planning'),'',async()=>replies.shift()!);
 assert.match(table,/Proposed 5%/);assert.match(table,/8 minutes per shift/);assert.match(table,/Trace each complaint/);assert.equal(rows(table)[0].length,2);assert.doesNotMatch(table,/approved|protocol|20%|centralized/i);
 for(const patch of [{targetPercent:20},{minutesPerShift:0},{teamAction:''},{departmentAction:null}])assert.equal(await composeCaseTables('planning',facts,links('planning'),'',async()=>JSON.stringify({...retry,...patch})), '');
});
test('turnover and spending prompt an investigation, not an accusation of mismanagement',async()=>{
 const inputs=JSON.stringify(['Use complaints to decide whether to change handovers','Use delivery delays to decide whether to revise dispatch routes','Use staff turnover to assess employee dissatisfaction and lack of development, which indicates poor management of human resources and motivation.','Use budget variance to evaluate financial mismanagement and poor decision-making, which affects operational efficiency and profitability.']);
 let i=0;
 const result=rows(await composeCaseTables('control',facts,links('control'),'',async()=>++i===1?inputs:actions))[0];
 assert.match(result[0][2],/change handovers/);assert.match(result[1][2],/revise dispatch routes/);
 assert.match(result[2][2],/departure feedback/i);assert.match(result[3][2],/invoices/i);
 assert.doesNotMatch(result.flat().join(' '),/mismanagement|indicates poor management/);
});

test('delivery performance uses actual receipt and overdue open orders, not dispatch as proof', async () => {
  const prior = await composeCaseTables('planning', facts, links('planning'), '', async () => planValue);
  let i = 0;
  const result = await composeCaseTables('control', facts, links('control', prior), prior, async () => i++ ? actions : rationales);
  const reason = rows(result)[0][1][2];
  assert.match(reason, /actual delivery times|proof of delivery/i);
  assert.match(reason, /overdue (?:open|undelivered) orders/i);
  assert.doesNotMatch(reason, /compare dispatch times/i);
});

test('goal labels describe the proportion of affected orders and retain the metric keys', async () => {
  const plan = await composeCaseTables('planning', facts, links('planning'), '', async () => planValue);
  const [first, second] = rows(plan)[0];
  assert.match(first[0], /share of (?:completed )?orders with complaints/i);
  assert.match(second[0], /share of (?:due )?orders with delivery delays/i);
  assert.deepEqual(missingTables([planning], plan, facts), []);
});
