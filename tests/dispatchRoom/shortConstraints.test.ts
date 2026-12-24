import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {reviewShortAnswer} from '../../src/lib/dispatchRoom/shortAnswerReview';
import {solveShortConstraints} from '../../src/lib/dispatchRoom/shortConstraints';
import type {WriterSession} from '../../src/components/admin/writer/types';
import type {DispatchBlackboard} from '../../src/lib/dispatchRoom/types';

const prompts = JSON.parse(readFileSync(new URL('./fixtures/constraints.json', import.meta.url), 'utf8')) as {id:string;prompt:string}[];
const promptFor = (id:string) => prompts.find(p => p.id === id)!.prompt;
test('numeric variants derive results and retain exact source spans', () => {
  const variants = [
    ['ENG', [['6-ohm','4-ohm'],['12-ohm','10-ohm'],['24-ohm','15-ohm'],['28-volt','30-volt']], {current:3,branchVoltage:18,current1:1.8,current2:1.2,sourcePower:90}],
    ['MKT', [['240 credits','241 credits'],['36 orders','40 orders'],['25 credits','24 credits'],['Six orders','Eight orders'],['9 credits','7 credits']], {retained:32,refundAmount:192,net:303,breakEven:15}],
    ['SOC', [['two of five','three of eight'],['three of ten','four of twenty']], {probability:0.075,sampleSize:12}],
    ['LAW', [['either two credits','either 30 credits'],['completed one credit','completed 8 credits'],['B has two credits','B has 40 credits']], {requiredCredits:30,aCredits:8,bCredits:40}],
  ] as const;
  for (const [id,replacements,expected] of variants) {
    let prompt = promptFor(id);
    for (const [from,to] of replacements) prompt=prompt.replace(from,to);
    const solution=solveShortConstraints(prompt);
    assert.ok(solution,id);
    for (const [key,value] of Object.entries(expected)) assert.ok(Math.abs(solution.values[key]-value)<1e-10,`${id}:${key}`);
    for (const item of solution.evidence) assert.equal(prompt.slice(item.start,item.end),item.raw);
  }
});
test('unsupported assumptions and invalid inputs produce no deterministic revision', () => {
  const invalid = [
    promptFor('ENG').replace('6-ohm','0-ohm'),promptFor('ENG').replace('ideal','nonideal'),
    promptFor('ENG').replace('in series','in parallel'),promptFor('ENG')+' The source has internal resistance.',
    promptFor('MKT').replace('Six orders','Forty orders'),promptFor('MKT').replace('9 credits','25 credits'),
    promptFor('MKT').replace('fully refunded','partially refunded'),promptFor('MKT').replace('no other cost','an additional cost'),
    promptFor('SOC').replace('two of five','six of five'),promptFor('SOC').replace('three of ten','three of zero'),
    promptFor('SOC').replace('uniformly within','nonuniformly within'),promptFor('SOC')+' Assume everyone responds.',
    promptFor('LAW').replace('only if','if and only if'),promptFor('LAW').replace('has a waiver','has no waiver'),
    promptFor('LAW').replace('has not paid','has paid'), 'Compute the mean of 2 and 4.',
  ];
  for (const prompt of invalid) assert.equal(solveShortConstraints(prompt),null,prompt);
});
async function review(prompt:string, overrides:Partial<WriterSession> = {}) {
  const session = {writingLanguage:'English', targetWordCount:100, outline:[{id:'answer',content:'Incorrect draft'}], ...overrides} as WriterSession;
  let calls = 0;
  const result = await reviewShortAnswer(prompt, session, {} as DispatchBlackboard, {callAi:async () => {calls++; throw Error('No external AI in tests');}});
  return {text:result.outline[0].content,calls,session,result};
}

test('ENG corrects branch voltage and accounts for series resistor power', async () => {
  const r = await review(promptFor('ENG'));
  assert.match(r.text, /16 V/); assert.match(r.text, /1\.333333/); assert.match(r.text, /0\.666667/);
  assert.match(r.text, /24 W/); assert.match(r.text, /56 W/); assert.equal(r.calls,0);
});
test('MKT subtracts refunds and variable cost, then rounds break-even upward', async () => {
  const r = await review(promptFor('MKT'));
  assert.match(r.text, /150 credits/); assert.match(r.text, /Net contribution.*240 credits/);
  assert.match(r.text, /15 retained orders/); assert.equal(r.calls,0);
});
test('SOC separates selection from unknown response outcomes', async () => {
  const r = await review(promptFor('SOC'));
  assert.match(r.text, /0\.12/); assert.match(r.text, /2 \* 3 = 6/);
  assert.match(r.text, /respondents and nonrespondents/); assert.match(r.text, /unknown/); assert.equal(r.calls,0);
});
test('LAW never reverses a necessary condition', async () => {
  const r = await review(promptFor('LAW'));
  assert.match(r.text, /A:.*undetermined/); assert.match(r.text, /B:.*cannot be accepted/);
  assert.doesNotMatch(r.text, /A is accepted/); assert.equal(r.calls,0);
});
test('decimal costs and exact break-even do not introduce an extra order', () => {
  const prompt=promptFor('MKT').replace('240 credits','0.30 credits').replace('25 credits','0.20 credits').replace('9 credits','0.10 credits');
  assert.equal(solveShortConstraints(prompt)?.values.breakEven,3);
});
test('digits, spelling and supported vocabulary are interchangeable', () => {
  const prompt=promptFor('SOC').replace('two of five','2 of 5').replace('three of ten','3 of 10').replace('Find','Calculate');
  assert.equal(solveShortConstraints(prompt)?.values.probability,0.12);
  assert.equal(solveShortConstraints(promptFor('ENG').replace('parallel pair','parallel combination').replace('Find','Calculate'))?.values.current,2);
});
test('existing session guards retain their scope', async () => {
  for (const overrides of [{writingLanguage:'Vietnamese'}, {targetWordCount:151}, {contextFiles:[{name:'context'}]}, {outline:[{content:'first'},{content:'second'}]}]) {
    const r=await review(promptFor('ENG'),overrides as Partial<WriterSession>);
    assert.equal(r.result,r.session); assert.equal(r.calls,0);
  }
});
test('unsupported prompt leaves draft intact if AI cannot validate it', async () => {
  const r=await review(promptFor('ENG')+' Include internal source resistance of 3 ohms.');
  assert.equal(r.result,r.session); assert.equal(r.text,'Incorrect draft');
});


test('necessary predicates never prove eligibility by themselves', async () => {
  for(const [holder,other,property,action] of [['Linh','Minh','a green badge','use the lift'],['Ava','Jo','an invitation','attend the show']]) {
    const rule=`Holding ${property} is necessary to ${action}. No other entry rule is provided. ${holder} holds ${property} and ${other} does not. Decide for each player whether entry is guaranteed, impossible or undetermined and explain why.`;
    const result=await review(rule);
    assert.match(result.text,new RegExp(holder+'.{0,24}undetermined'));
    assert.match(result.text,new RegExp(other+'.{0,24}impossible'));
    assert.match(result.text,/sufficient/);
    for(const invalid of [rule.replace('necessary','sufficient'),rule.replace('necessary','necessary and sufficient'),rule.replace('holds '+property,'holds a ticket'),rule.replace(other,holder),rule+' Other passes are allowed.'])assert.equal(solveShortConstraints(invalid),null);
  }
});
test('bounds use the entire sample including every unknown response',()=>{
  const task='Of 80 selected individuals, 50 respond. Of the respondents, 30 report cycling to work. Calculate response rate and cyclist share among respondents. Bound the cyclist share among all 80 without assuming anything about the missing answers. Explain whether the exact overall share is known.';
  const s=solveShortConstraints(task);
  assert.ok(s);assert.deepEqual([s.values.responseRate,s.values.observedShare,s.values.lower,s.values.upper],[62.5,60,37.5,75]);
  assert.match(s.content,/unknown/);
  for(const bad of [task.replace('50 respond','90 respond'),task.replace('30 report','51 report'),task.replace('all 80','all 81'),task+' Assume no missing cyclists.'])assert.equal(solveShortConstraints(bad),null);
  const complete=solveShortConstraints(task.replace('50 respond','80 respond'));
  assert.equal(complete?.values.upper,37.5);assert.doesNotMatch(complete!.content,/unknown/);
});
test('a whole-unit profit threshold is checked at both adjacent quantities',()=>{
  const task='A booth sells tickets at 13.50 credits per ticket. Venue rent is 90 credits, and the printing cost per ticket sold is 3.50 credits. For 11 tickets sold calculate profit and the minimum whole-ticket sales to avoid a loss. Verify the threshold on both sides.';
  const s=solveShortConstraints(task);assert.ok(s);
  assert.deepEqual([s.values.net,s.values.breakEven,s.values.below,s.values.at],[20,9,-10,0]);
  for(const item of s.evidence)assert.equal(task.slice(item.start,item.end),item.raw);
  for(const bad of [task.replace('13.50','3.50'),task.replace('11 tickets','1.1 tickets'),task+' Add tax of 3 credits.'])assert.equal(solveShortConstraints(bad),null);
});
import {auditEvidence} from '../../src/lib/dispatchRoom/evidenceAudit';
test('audit replays the entire constrained solution and rejects tampering or changed inputs',()=>{
 const prompt='Of 80 selected individuals, 50 respond. Of the respondents, 30 report cycling to work. Calculate response rate and cyclist share among respondents. Bound the cyclist share among all 80 without assuming anything about the missing answers. Explain whether the exact overall share is known.';
 const answer=solveShortConstraints(prompt)!.content;
 const ledger=(content:string,assignment=prompt)=>auditEvidence([{id:'s',title:'Analysis',content}],[],undefined,assignment).claimLedger.filter(e=>e.kind==='numeric');
 const formatted=prompt+' Answer in plain English in about 100 words. Give the steps, units where relevant, a check and a conclusion. Use only the stated inputs.';
 assert.ok(ledger(answer,formatted).every(e=>e.evidenceLevel==='calculation'));
 const correct=ledger(answer);assert.ok(correct.length>=3);assert.ok(correct.every(e=>e.evidenceLevel==='calculation'&&e.status==='supported'));
 for(const entries of [ledger(answer.replace('75%','85%')),ledger(answer,prompt.replace('30 report','33 report')),ledger(answer+' Sales increased by 80%.'),ledger(answer,prompt+' Exclude temporary workers.')])assert.ok(entries.some(e=>e.status==='unresolved'));
});
test('savings withdrawals follow interest and reconciliation uses the full cash flow',()=>{
 const p='A savings balance of 1000 tokens earns 5 percent interest at each year end. Immediately after the interest, remove 70 tokens. Repeat for three years. Calculate the closing balance and total interest and check using net cash flows. No fees.';
 const s=solveShortConstraints(p);assert.ok(s);assert.equal(s.values.closing,936.95);assert.equal(s.values.interest,146.95);assert.ok(s.content.includes('1000 + 146.95 - 210 = 936.95'));
 for(const bad of [p.replace('after','before'),p.replace('three','0'),p.replace('70 tokens','1100 tokens'),p.replace('No fees','Fees apply')])assert.equal(solveShortConstraints(bad),null);
});
test('parallel circuits cross-check power and reject series or missing assumptions',()=>{
 const p='For a classroom circuit, connect two resistors of 6 ohms and 3 ohms in parallel to an ideal 18 V supply. Find the two currents, equivalent resistance and total power. Check against the sum of the two resistor powers.';
 const s=solveShortConstraints(p);assert.ok(s);assert.match(s.content,/162 W/);assert.match(s.content,/54.*108/);
 for(const bad of [p.replace('parallel','series'),p.replace('ideal','nonideal'),p.replace('6 ohms','0 ohms')])assert.equal(solveShortConstraints(bad),null);
});
test('two linear prices cross only at a nonnegative integral quantity',()=>{
 const p='A print service charges 12 credits plus 0.30 per page. A competing service charges 24 credits plus 0.20 per page. At what whole page count do costs match, and which option costs less at 110 pages? Show both totals and the saving.';
 const s=solveShortConstraints(p);assert.ok(s);assert.deepEqual([s.values.crossing,s.values.firstTotal,s.values.secondTotal,s.values.saving],[120,45,46,1]);
 assert.equal(solveShortConstraints(p.replace('110 pages','150 pages'))?.values.saving,3);
 for(const bad of [p.replace('0.30','0.20'),p.replace('0.30','0.27'),p.replace('0.30','0.15'),p+' Include tax.'])assert.equal(solveShortConstraints(bad),null);
});
test('rework changes outcomes without increasing the number processed',()=>{
 const p='A packing line processes 80 parcels per hour for 45 minutes. 14 parcels need rework. Of those 14, 9 pass on retry. Count distinct parcels accepted immediately and by the end, and give the final acceptance percentage of original parcels. Explain your denominator.';
 const s=solveShortConstraints(p);assert.ok(s);assert.deepEqual([s.values.total,s.values.immediate,s.values.accepted],[60,46,55]);assert.match(s.content,/91\.6/);
 for(const bad of [p.replace('those 14','those 13'),p.replace('9 pass','15 pass'),p.replace('80 parcels','2 parcels'),p+' Ten more arrive.'])assert.equal(solveShortConstraints(bad),null);
});

test('weighted means separate published totals from corrected totals in either group',()=>{
 const prompt='Class A has 12 students with mean score 55. Class B has 18 students with mean score 75. A score of 40 in class A was entered as 70 when these means were calculated. Recompute the combined mean and show why averaging the two published means fails.';
 const result=solveShortConstraints(prompt);
 assert.ok(result);
 assert.equal(result.values.mean,66);
 assert.match(result.content,/630/);
 assert.match(result.content,/published/i);
 assert.equal(solveShortConstraints(prompt.replace('class A','class C')),null);
 assert.equal(solveShortConstraints(prompt+' Exclude two students.'),null);
 for(const e of result.evidence)assert.equal(prompt.slice(e.start,e.end),e.raw);
});
test('voluntary comparisons distinguish percentage points, baseline and self-selection',()=>{
 const prompt='Of 80 users, 20 chose training and 8 of those finished the task. Of the other users 30 finished. Calculate both completion rates, the percentage-point gap and the relative increase against the untrained group. Can training be credited with causing the difference? Explain why.';
 const result=solveShortConstraints(prompt);
 assert.ok(result);
 assert.match(result.content,/10 percentage points/);
 assert.match(result.content,/20% (?:lower|decrease)/i);
 assert.match(result.content,/self-selection/i);
 assert.match(solveShortConstraints(prompt.replace('30 finished','0 finished'))!.content,/undefined/);
 for(const bad of ['61','30.5'])assert.equal(solveShortConstraints(prompt.replace('30 finished',bad+' finished')),null);
 assert.equal(solveShortConstraints(prompt.replace('20 chose','0 chose')),null);
 assert.equal(solveShortConstraints(prompt.replace('chose','were assigned to')),null);
});
const shortVariants = {"BASE":"A voluntary mentoring program enrolled 12 people and 3 succeeded. None of the 8 nonparticipants succeeded. Compare success rates in percentage points and as a relative increase over nonparticipants. Discuss what the design allows us to infer.","FLOW":"A depot saw 120 boxes. Twenty were held for inspection. Of those held, 12 were released on Monday and another 3 on Tuesday. The other boxes were released immediately. What fraction of distinct boxes had been released by Tuesday? Reconcile the count with those still held.","CHOICE":"A tutorial was optional. Of 50 who opted in, 18 completed the project. Of 75 who declined, 45 completed it. Compare completion in the first group against the second, giving the signed difference in percentage points and the signed relative change. Is a causal conclusion justified?","MIX":"Two workshops reported average scores of 62 for 15 learners and 82 for 25 learners. In the second workshop, a mark recorded as 92 should have been 52. Find the corrected overall mean. Explain why the midpoint of the reported averages is unreliable."};
for(const [label,task] of Object.entries(shortVariants))test(`reconcile quantities from independent clauses ${label}`,async()=>{
 const result=solveShortConstraints(task);
 assert.ok(result,label);
 for(const item of result.evidence) assert.equal(task.slice(item.start,item.end),item.raw);
 const expected:Record<string,Record<string,number>>={MIX:{mean:73.5,naive:72},CHOICE:{rate:36,baseline:60,gap:-24,relative:-40},BASE:{rate:25,baseline:0,gap:25},FLOW:{accepted:115,remaining:5,total:120}};
 for(const [key,n] of Object.entries(expected[label]))assert.equal(result.values[key],n);
 if(label==='BASE')assert.match(result.content,/undefined.*zero/i);
 if(label==='CHOICE')assert.match(result.content,/-40%/);
 if(['BASE','CHOICE'].includes(label))assert.match(result.content,/self.selection/i);
 const check=await review(task+' Answer in plain English in about 100 words. Give the steps, units where relevant, a check and a conclusion. Use only the stated inputs.');assert.equal(check.calls,0);assert.equal(check.text,result.content);
 assert.equal(solveShortConstraints(task+' Exclude all participants who left early.'),null);
});
test('reject inconsistent denominators, reversed dates and intervention changes',()=>{
 const {MIX,CHOICE,BASE,FLOW}=shortVariants;
 for(const bad of [MIX.replace('25 learners','1 learners'),CHOICE.replace('18 completed','51 completed'),BASE.replace('8 nonparticipants','0 nonparticipants'),FLOW.replace('another 3','another 9'),FLOW.replace('by Tuesday','by Monday'),CHOICE.replace('optional','randomized')])assert.equal(solveShortConstraints(bad),null);
});
const independentTasks = {"SPLIT":"A school recorded two group averages. The first 20 pupils averaged 65 and the next 30 averaged 75. One mark was typed as 50 instead of 80. What is the corrected mean across all 50 pupils? Explain the correction.","DECLINE":"A workshop was optional. Of 40 who opted in, 16 completed the task. Of 80 who declined, 16 completed it. Compare completion in the first group against the second, giving the signed difference in percentage points and the signed relative change. Is a causal conclusion justified?","CORRECT":"Two groups reported mean scores of 68 for 10 students and 74 for 30 students. In the first group, a score recorded as 42 should have been 62. Calculate the corrected combined mean. Explain why the midpoint of the reported averages is unreliable.","RETURN":"A warehouse received 200 boxes. Thirty were held for inspection. Of those held, 10 were released on Monday and another 12 on Tuesday. The other boxes were released immediately. What fraction of distinct boxes had been released by Tuesday? Reconcile the count with those still held.","BACKLOG":"Of 180 packages, 24 initially failed inspection. Nine of those passed a second inspection and 6 more passed a third one. How many unique packages have passed in total? Give both the final pass rate and the number still failing. Explain why the denominator does not change."};
test('count both original passes and later releases from a conserved population',()=>{
 const {BACKLOG,RETURN}=independentTasks;
 for(const [task,total,accepted,left] of [[BACKLOG,180,171,9],[RETURN,200,192,8],[RETURN.replace('Thirty','Forty-five'),200,177,23],[BACKLOG.replace('Nine','Twelve'),180,174,6]] as const){
  const result=solveShortConstraints(task);assert.ok(result,task);
  assert.deepEqual([result.values.total,result.values.accepted,result.values.remaining],[total,accepted,left]);
  for(const item of result.evidence) assert.equal(task.slice(item.start,item.end),item.raw);
  assert.ok(result.content.includes(`${accepted}/${total}`));
 }
 for(const invalid of [BACKLOG.replace('6 more','17 more'),RETURN.replace('Thirty','Six'),BACKLOG.replace('6 more','6 of those')])assert.equal(solveShortConstraints(invalid),null);
});
test('correct an unassigned score only at the aggregate level',()=>{
 const {SPLIT}=independentTasks;const r=solveShortConstraints(SPLIT);assert.ok(r);assert.equal(r.values.mean,71.6);
 assert.match(r.content,/3550.*50.*80.*3580/);assert.doesNotMatch(r.content,/in (?:the )?(?:second|first) group/i);
 assert.equal(solveShortConstraints(SPLIT.replace('all 50','all 49')),null);
});

test('gross margin uses selling price as denominator and proves why a markup fails',()=>{
 const prompt='A shop pays 48 per lamp and wants gross profit equal to 20 percent of the selling price. Calculate its selling price and explain why adding 20 percent to cost is not sufficient.';
 for(const [cost,percent,price,alternative] of [[48,20,60,57.6],[75,25,100,93.75]]){
  const task=prompt.replace('48',String(cost)).replaceAll('20',String(percent));
  const answer=solveShortConstraints(task);assert.ok(answer);
  assert.equal(answer.values.price,price);assert.equal(answer.values.alternative,alternative);
  assert.match(answer.content,percent===20?/16\.67%/:/20%/);assert.ok(!answer.content.includes('$'));
  for(const e of answer.evidence)assert.equal(task.slice(e.start,e.end),e.raw);
 }
 for(const bad of [prompt.replaceAll('20','100'),prompt.replace('adding 20','adding 25'),prompt+' Also include taxes.',prompt.replace('48','0')])assert.equal(solveShortConstraints(bad),null);
});

test('pricing proof survives formatting directions without discarding extra conditions',()=>{
 const task='A shop pays 48 per lamp and wants gross profit equal to 20 percent of the selling price. Calculate its selling price and explain why adding 20 percent to cost is not sufficient.';
 const style=' Answer in plain English in about 100 words. Give the steps, units where relevant, a check and a conclusion. Use only the stated inputs.';
 assert.equal(solveShortConstraints(task+style)?.values.price,60);
 assert.equal(solveShortConstraints(task+' Include a tax of 5%.'+style),null);
});


const staffing='A help desk gets 120 tickets per day. Each ticket takes 12 minutes. Each agent has a six hour shift but spends 20 percent of it in meetings. What is the minimum whole number of agents required per day? Assume work divides evenly and there is no backlog. Explain why this is a lower bound.';
const pilot='A library introduced reminders in April. Late returns fell from 30 of 150 loans in March to 30 of 200 in April. Calculate the change in percentage points and the relative reduction in the late return rate. Can the library attribute the change to reminders? Suggest a credible test.';
test('verify capacity in minutes before rounding staffing up',()=>{
 for(const [n,count] of [[120,5],[121,6],[24,1]]){
  const task=staffing.replace('120',String(n));const r=solveShortConstraints(task);assert.ok(r);assert.equal(r.values.agents,count);assert.equal(r.values.available,288);assert.match(r.content,/lower bound/i);
 }
 for(const task of [staffing.replace('20 percent','100 percent'),staffing.replace('six','zero'),staffing+' Add night coverage.'])assert.equal(solveShortConstraints(task),null);
});
test('rate comparisons separate percentage points, relative change and causal attribution',()=>{
 const r=solveShortConstraints(pilot);assert.ok(r);assert.equal(r.values.delta,-5);assert.equal(r.values.reduction,25);assert.match(r.content,/random/i);assert.match(r.content,/without reminders|no reminders/i);
 assert.equal(solveShortConstraints(pilot.replace('30 of 150','0 of 150')),null);
 assert.equal(solveShortConstraints(pilot.replace('30 of 200','90 of 200')),null);
 for(const task of [pilot,staffing]){
  const result=solveShortConstraints(task)!;const check=(content:string)=>auditEvidence([{id:'a',title:'Analysis',content}],[],undefined,task);
  assert.equal(check(result.content).unresolvedClaims.length,0);assert.equal(check(result.content).verifiedCitations,0);
  assert.ok(check(result.content+' A survey found that 94% were satisfied.').unresolvedClaims.some(c=>c.sentence.includes('94')));
 }
});

test('individual ticket ownership limits capacity per agent even when total minutes would fit',()=>{
 const indivisible=staffing.replace('Assume work divides evenly and there is no backlog.','Each ticket must be completed by one agent within a single shift. There is no backlog.');
 for(const [minutes,tickets,expected] of [[50,100,20],[48,100,17],[50,101,21],[288,3,3],[0.1,2881,2]]){
  const q=indivisible.replace('120 tickets',tickets+' tickets').replace('12 minutes',minutes+' minutes');
  const result=solveShortConstraints(q);assert.ok(result,q);assert.equal(result.values.agents,expected);assert.match(result.content,/whole tickets?/i);
  const audit=auditEvidence([{id:'x',title:'Analysis',content:result.content}],[],undefined,q);assert.equal(audit.unresolvedClaims.length,0);assert.equal(audit.verifiedCitations,0);
 }
 assert.equal(solveShortConstraints(indivisible.replace('12 minutes','289 minutes')),null);
 assert.equal(solveShortConstraints(indivisible+' Account for a second shift.'),null);
 assert.equal(solveShortConstraints(staffing.replace('120 tickets','100 tickets').replace('12 minutes','50 minutes'))?.values.agents,18);
});
