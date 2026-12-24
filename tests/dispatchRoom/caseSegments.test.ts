import {caseSegments} from '../../src/lib/dispatchRoom/caseSegments';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as writer from '../../src/lib/dispatchRoom/writerPrompt';
import type {WriterSession} from '../../src/components/admin/writer/types';
const paragraph='At each shift change, the supervisor would check the delayed repair log before releasing the next job. If the delay recurs, dispatch should reallocate the job to an available technician and explain the revised deadline to the customer.';
const input={topic:'Harbour',writingLanguage:'English',instructions:'Keep the safety constraint.',dispatchBrief:{specialRules:[]},contextFiles:[{name:'brief.txt',content:'Case study: Harbour repair cooperative\nThe cooperative has 37 technicians and two depots. Dispatch records repeated delays.\nRole\nAnalyse the case.'},{name:'course.txt',content:'Methods Chapters 1 and 7\nStudent concept reference\nChapter 1 Management\n| Management | Resources employed toward a goal. | X |\n| Controlling | Compare results with standards. | X |'}],outline:[{title:'Management',targetWords:300,content:'',guidanceNotes:'Explain why planning, organising, leading and controlling must work as one connected management cycle.'}]} as unknown as WriterSession;
test('first draft contains each original paragraph once, despite consecutive model loops',async()=>{
 const task=writer.buildDispatchWritingPrompt(input,0);const prompts:string[]=[];
 assert.ok(task.segments);
 const body=await task.segments(async (query:string)=>{prompts.push(query);return [paragraph,paragraph,paragraph].join('\n\n')});
 assert.ok(prompts.every(q=>q.includes('safety constraint')));
 assert.ok(prompts.length>=2 && prompts.length<=4);
 assert.equal(body.split(paragraph).length,2);
});
test('do not restructure approved text or ignore an attached constraint',()=>{
 const active=structuredClone(input); active.outline[0].content=paragraph;
 assert.ok(!writer.buildDispatchWritingPrompt(active,0).segments);
 active.outline[0].content='';active.contextFiles.push({name:'Review',content:'No new staff.'} as never);
 assert.ok(!writer.buildDispatchWritingPrompt(active,0).segments);
});

test('one overlong response must not trigger a whole-section rewrite or erase the case introduction',async()=>{
 const active=structuredClone(input);active.outline[0].guidanceNotes+=' Begin with an introduction covering the company.';
 const task=writer.buildDispatchWritingPrompt(active,0);assert.ok(task.segments);
 const body=await task.segments(async()=>paragraph+' '+('The company should also ensure this happens at each handover. '.repeat(50))+'The');
 assert.match(body,/37 technicians/);assert.ok(body.includes(paragraph));assert.ok(body.split(/\s+/).length<300);assert.doesNotMatch(body,/The company should also ensure.*The company should also ensure/);
});

test('calibration rejects invented case incidents and unverified citations, retaining all tables',async()=>{
 const {preservesCaseDraft}=await import('../../src/lib/dispatchRoom/caseSegments');
 const body='Source: Assignment brief, Case study: Harbour.\n\n'+paragraph+'\n\n| Role | Action |\n|--|--|\n| Crew | Check |';
 assert.ok(preservesCaseDraft(body,body.replace('would check','would review')));
 for(const extra of ['A recent incident showed staff shortages.','The company continued investment in failing initiatives.','(Example & Test, 2021) emphasize this.'])assert.ok(!preservesCaseDraft(body,body+'\n\n'+extra));
 assert.ok(!preservesCaseDraft(body,body.replace('Crew','Finance')));
 assert.ok(!preservesCaseDraft(body,body.split('\n').slice(1).join('\n')));
});

test('focus the question on the evidence it needs and keep applied conclusions after background',async()=>{
 const active=structuredClone(input);active.contextFiles[0].content=active.contextFiles[0].content.replace('Dispatch records repeated delays.','Dispatch records repeated delays.\n• A supervisor does not know who approves urgent repairs.\n• Staff turnover is high.');
 const task=writer.buildDispatchWritingPrompt(active,0);assert.ok(task.segments);
 const body=await task.segments(async q=>{
  assert.doesNotMatch(q,/Staff turnover is high/);
  return 'The cooperative has 37 technicians and two depots. '.repeat(21)+paragraph;
 });
 assert.match(body,/next shift|next job/);
});

test('a long management answer must retain the feedback decision and all phases', async()=>{
 const active=structuredClone(input);
 const task=writer.buildDispatchWritingPrompt(active,0); assert.ok(task.segments);
 let calls=0;
 const repeat=Array.from({length:8},(_,i)=>`At depot ${i+1}, management must ensure good communication about its growth and improve service across all the teams in the company.`).join(' ');
 const body=await task.segments(async()=>++calls===1?paragraph:`Planning sets the repair deadline. ${repeat} Organising assigns a technician. Leading coaches the team through the handover. Controlling compares repair times against the deadline. If the check fails, the supervisor should revise the plan and change staffing.`);
 assert.match(body,/Planning sets/);assert.match(body,/Organising assigns/);assert.match(body,/Leading coaches/);assert.match(body,/Controlling compares/);assert.match(body,/revise the plan/);
});

test('retain the decision after a failed check, use the supplied reading and remove repeated summary labels',async()=>{
 const active=structuredClone(input);active.outline[0].targetWords=190;
 const task=writer.buildDispatchWritingPrompt(active,0);assert.ok(task.segments);
 let n=0;
 const result=await task.segments(async q=>{
  if(++n===1)return 'Management directs scarce resources towards an agreed goal.\n\n**Proposal**: Management directs scarce resources towards an agreed goal.\n**Conclusion**: Repeat the analysis.';
  return 'Planning sets deadlines for repairs. Organising assigns a repair slot. Leading demonstrates how to check safety. Controlling evaluates late repairs. '+Array.from({length:6},(_,i)=>`In planning, organising, leading and controlling, person ${i+1} should name a resource and a proposed service correction.`).join(' ')+' If a check fails, the supervisor should revise the plan to include a backup technician.';
 });
 assert.match(result,/backup technician/);assert.match(result,/Methods Chapters 1 and 7, Chapter 1, Management/);assert.doesNotMatch(result,/\*\*|Repeat the analysis/);
});

test('leadership and planning prompts ask for the missing comparisons in the presence of long case materials',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 for(const mode of ['leadership','decision'] as const){const prompts:string[]=[];
 await caseSegments({mode,facts:'Staff are overworked. A supervisor cannot decide.',terms:[],rules:'Use readable variable names.\nDo not add staff.',intro:'',guidance:'',links:'',prior:'',words:400})(async q=>{prompts.push(q);return paragraph});
 assert.ok(prompts.every(q=>q.includes('Do not add staff.')));
 assert.ok(prompts.every(q=>!q.includes('readable variable')));
 assert.match(prompts[0],mode==='leadership'?/as a manager.*as a leader/is:/records.*does not prove/is);
 }
});

test('retain the four stage actions and the decision to revise when the answer runs long',async()=>{
 const task=writer.buildDispatchWritingPrompt(input,0);assert.ok(task.segments);
 let i=0;
 const body=await task.segments(async()=>!i++?paragraph:`This correction requires planning, organizing, leading and controlling. In the planning stage, choose a practical deadline. In the organizing stage, assign the bench. In the leading stage, demonstrate safe work. In the controlling stage, compare delays with that deadline. If a check fails, adjust the plan. `+Array.from({length:10},(_,i)=>`Authority over each resource and a person responsible for each proposed service correction are important for planning and controlling in unit ${i}.`).join(' '));
 for(const phrase of ['choose a practical deadline','assign the bench','demonstrate safe work','compare delays','adjust the plan'])assert.ok(body.includes(phrase),phrase);
});

test('keep both sides of a comparison even when the second one follows a connective',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const text=await caseSegments({mode:'leadership',facts:'Technicians feel ignored.',terms:[],rules:'',intro:'',guidance:'',links:'',prior:'',words:235})(async()=>`As a manager, assign tasks. However, as a leader, invite dissent from all technicians and publish the response during a walk around the workshop at the end of the day. `+Array.from({length:10},(_,i)=>`As a manager, the supervisor would rely on positional authority at handover ${i}.`).join(' '));
 assert.match(text,/invite dissent/);
});


test('carry the taught approach into both actions and request an actual decision threshold, not a generic handover',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const plan={facts:'Store supervisors cannot decide. Staff are overworked. Operations and purchasing face stock-outs and delivery delays.',terms:['Concept source: People Chapters 3 and 4, Chapter 4, Servant leadership. Definition: Serve others first.'],rules:'',intro:'',guidance:'',links:'',prior:'',words:420};
 const prompts:string[]=[];
 for(const mode of ['leadership','decision'] as const)await caseSegments({...plan,mode})(async q=>{prompts.push(q);return paragraph});
 for(const q of prompts.slice(1,3)){assert.match(q.trim().split('\n').at(-1)!,/Servant leadership/);assert.doesNotMatch(q,/Transformational/)}
 assert.match(prompts[5],/stock-outs/);assert.match(prompts[5],/spending limit/);assert.match(prompts[6],/operations director/i);
});

test('retain execution owner, escalation, communication and review in both constrained decision paragraphs',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const plan={facts:'Store supervisors cannot decide. Operations and purchasing face stock-outs and delivery delays.',terms:[],rules:'',intro:'',guidance:'',links:'',prior:'',words:320};
 const extra=' The spending limit should help those supervisors authorise stock transfers of surplus stock while the operations director can propose a weekly review of delivery delays. '.repeat(2);
 const text=await caseSegments({...plan,mode:'decision'})(async q=>q.includes('spending limit')?'I propose a stock transfer rule that allows store supervisors to authorize transfers of surplus stock when verified and within an approved spending limit.'+extra+'Exceptions require a director to approve or reject the proposed movement and to report any inventory discrepancy that would affect the stock counts. Purchasing would check the availability and cost of the stock, while the warehouse or logistics team would handle the physical movement of the stock. Customer service would be notified in the dispatch log. A weekly reversal would follow any new shortage if the unexpected reduction in stock creates waste or delays distribution at the store.':q.includes('operations director')?'I propose a weekly review chaired by the operations director.'+extra+'A cost and service trade-off would be discussed. Operations would handle pilot implementation and share the decision log. The next week’s review would evaluate the pilot.':paragraph);
 for(const phrase of ['Exceptions require','Purchasing would','Customer service would','weekly reversal','pilot implementation','next week'])assert.ok(text.includes(phrase),phrase);
});


test('require concrete tradeoffs, a single escalation owner, protected cover and a measurable stop decision in a connected case',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const facts='A co-op has store supervisors. Poor communication between purchasing, customer service and operations causes delivery delays, complaints and stock-outs. Staff feel overworked. Its mission is unclear and targets diverge.';
 const terms=['Concept source: Work Chapters 1 and 2, Chapter 2, Servant leadership. Definition: Serve others first.'];
 const inputs:string[]=[];
 for(const mode of ['cycle','decision','leadership','planning','control'] as const){
  await caseSegments({mode,facts,terms,rules:'',intro:'',guidance:'',prior:'',links:'One SMART row for complaints, one for delivery delays. Exactly four KPI rows in this order: complaints, delivery delays, staff turnover, budget variance.',words:405})(async q=>{
   inputs.push(q);
   if(q.includes('targetPercent'))return JSON.stringify({targetPercent:5,minutesPerShift:7,departmentAction:'Check each complaint and assign an investigation',teamAction:'Review one complaint at handover per shift'});
   if(q.includes('exactly four short'))return JSON.stringify(['Use complaints to decide when to intervene','Use delivery delays to decide on an intervention','Use staff turnover to decide on coverage','Use budget variance to decide on cuts']);
   if(q.includes('exactly three short'))return '[]';return paragraph;
  });
 }
 for(const re of [/repeat stock.out/i,/operations director.*exceptions/i,/no cover/i,/defer expansion/i,/next shift.*order/i,/two weeks.*recheck/i])assert.ok(inputs.some(q=>re.test(q)),String(re));
});

test('preserve definitions, discard task echoes and avoid unsupported diagnoses or delaying urgent work',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const run=async(mode:'cycle'|'decision'|'leadership',replies:string[])=>caseSegments({mode,facts:'A store has stock-outs, delivery delays and poor communication with purchasing. Managers prefer the loudest speaker.',terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:180})(async()=>replies.shift()||'Managers should review changes with the staff next week.');
 const cycle=await run('cycle',['Management involves balancing resources to meet a shared goal. Reactive transfers can exhaust staff and displace work. The recurring service problem can lead to emergency transfers that exhaust staff and displace other work. Managing recurring service problems with an immediate fix could exhaust staff as the organisation grows and displace other work. Emergency transfers can displace other work and exhaust staff when a recurring service problem returns. A short-term fix may lose customers as the organisation grows, because recurring stock-outs exhaust staff.\n**Task 2: Instructions**\nThe case of a recurring service problem requires managing a recurring service problem through operations management.\n**Task 3: More**\nA recurring service problem is a service problem.','A concrete problem in the case is a stock mismatch after order acceptance. Planning starts with a stock check.']);
 const decision=await run('decision',['Managers rely on habit.','Strong voices can crowd out alternatives.','I propose a weekly check.','I propose a weekly review to address the groupthink issues at the store. Collect independent written options.']);
 const lead=await run('leadership',['Managers set rules.','Listen to staff.','My second action is coaching. The duty to postpone would be handling urgent customer complaints. In such cases, the task would be covered by a senior worker. If there is no cover, reschedule coaching.']);
 const defects=[!/^Management involves/.test(cycle),/through operations management|in the case is a stock mismatch/i.test(cycle),/groupthink issues/i.test(decision),/postpone would be handling urgent|In such cases/i.test(lead)];
 assert.deepEqual(defects,[false,false,false,false]);
 assert.match(decision,/independent written/);assert.doesNotMatch(decision,/groupthink issues/i);
 assert.doesNotMatch(lead,/postpone would be handling urgent|In such cases/i);assert.match(lead,/reschedule coaching/i);
});

test('apply four distinct stages, preserve an internal contrast and a closed control loop under tight budgets', async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const facts='A cooperative reports complaints after poor communication, delivery delays and stock-outs. Purchasing cannot confirm orders. It records staff turnover and budget variance.';
 const make=(mode:'cycle'|'planning'|'control',prior='')=>caseSegments({mode,facts,terms:[],rules:'Respect the service cap.',intro:'',guidance:'',prior,links:'One SMART row for complaints, one for delivery delays. Exactly four KPI rows in this order: complaints, delivery delays, staff turnover, budget variance.',words:320});
 const cycle=await make('cycle')(async q=>q.includes('"organising"')?JSON.stringify({planning:'Managers would set a check before every commitment.',organising:'Supervisors would reserve time to confirm stock.',leading:'They would demonstrate how to report a shortage.',controlling:'If orders fail, purchasing would revise the next allocation.'}):'Management means coordinating resources to meet shared goals. A repeated transfer can exhaust staff.');
 assert.match(cycle,/reserve time.*demonstrate.*next allocation/s);
 const ask=async(q:string)=>{
  if(q.includes('targetPercent'))return JSON.stringify({targetPercent:5,minutesPerShift:7,departmentAction:'Check each complaint and assign an investigation',teamAction:'Review one complaint at handover per shift'});
  if(q.includes('exactly four short'))return JSON.stringify(['complaints','delivery delays','staff turnover','budget variance'].map(k=>`Use ${k} to decide when to adjust staffing`));
  if(q.includes('exactly three short'))return '[]';
  if(q.includes('"recheck"'))return JSON.stringify({standard:'Operations sets a service target.',measure:'The team tracks complaints per completed order.',compare:'Managers compare equal periods of two weeks.',correct:'If the rate worsens, dispatch corrects the handover.',recheck:'The supervisor repeats the comparison next week.'});
  if(q.includes('outside supplier'))return 'Assumption: an outside supplier may change its delivery times. '+('If the supplier is unreliable, I would adjust deadlines to allow for delays. ')+('If delays continue, I would adjust commitments to avoid disappointing customers and notify all parties. ')+('If deliveries change, I would revise orders to fit weekly schedules and ensure coverage. ')+('In contrast, internal stock uncertainty forces conservative allocations even with punctual suppliers.');
  return paragraph;
 };
 const plan=await make('planning')(ask);assert.match(plan,/internal stock uncertainty/);
 const control=await make('control',plan)(ask);assert.match(control,/equal periods.*handover.*next week/s);
});

test('planned deadline and percentage formula are not observed data, but historical quantities remain audited', async()=>{
 const {auditEvidence}=await import('../../src/lib/dispatchRoom/evidenceAudit');
 const audit=(content:string)=>auditEvidence([{id:'s',title:'Plan',content}],[],undefined,'Write an improvement plan for the next 90 days.');
 const formula='((actual spending - approved budget) / approved budget) x 100; positive = overspend; match scope and period. Undefined at zero denominator.';
 const goal='Top management sets the standard for complaint reduction and delivery delay reduction by day 90.';
 assert.deepEqual(audit(`${goal}\n\n| Budget | ${formula} |`).unresolvedClaims,[]);
 for(const text of [goal.replace('90','91'),goal.replace('sets the standard for','achieved'),`| Budget | ${formula} Actual spending rose by 18%. |`,`| Budget | ${formula} | Spending increased by 18%. |`])assert.ok(audit(text).unresolvedClaims.length,text);
});

test('keep long-term benefit and safeguard, avoid unsupported severity, focus measurement on the stated outcomes',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const tasks:string[]=[];
 const result=await caseSegments({mode:'control',facts:'Several staff resigned. Poor communication causes complaints, delivery delays and stock-outs. Purchasing handles orders. Departments: operations, HR, customer service and finance. Managers record staff turnover and budget variance.',terms:[],rules:'',intro:'',guidance:'',prior:'| complaints | Proposed 5% relative reduction by day 90. |\n| delivery delays | Proposed 5% relative reduction by day 90. |',links:'Exactly four KPI rows in this order: complaints, delivery delays, staff turnover, budget variance.',words:320})(async q=>{
 tasks.push(q);
 if(q.includes('exactly four short'))return JSON.stringify(['complaints','delivery delays','staff turnover','budget variance'].map(k=>`Use ${k} to decide when to adjust staffing`));
 if(q.includes('exactly three short'))return '[]';
 if(q.includes('Defend this proposal'))return 'Concerns include high staff turnover. '+Array.from({length:6},(_,i)=>`An immediate expansion could exacerbate resource constraints by increasing the risk of overextension in store ${i}.`).join(' ')+' To safeguard against this, start small. The long-term benefit is reliable service.';
 return paragraph;
 });
 assert.match(result,/safeguard.*long-term benefit/);assert.doesNotMatch(result,/high staff turnover/);assert.ok(tasks.some(q=>q.includes('Measure both service rates')));
});

test('distinguish KPI review schedule from past measurements, invalid horizons and overlapping windows',async()=>{
 const {auditEvidence}=await import('../../src/lib/dispatchRoom/evidenceAudit');
 const audit=(content:string)=>auditEvidence([{id:'s',title:'Plan',content}],[],undefined,'Write an improvement plan for the next 90 days.').unresolvedClaims;
 const end='Top management sets the standard for complaint and delivery delay rates by day 90.';
 const compare='Complaint and delivery delay rates are compared against baseline data from days 1-14 and days 76-89.';
 for(const s of [end.replace('90','91'),compare.replace('are','were'),compare.replace('76-89','14-27'),compare.replace('1-14','1-13'),compare.replace('76-89','78-91'),compare.replace('rates','rates of 7%'),end.replace('rates','rates that rose'),compare+' Sales fell by 6%.'])assert.ok(audit(s).length,s);
 assert.deepEqual(audit(end+' '+compare),[]);
});

test('ask for actual decisions at all planning levels and repair an empty four-stage cycle',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const run=(mode:'planning'|'cycle')=>caseSegments({mode,facts:'Poor communication between purchasing, operations, finance, HR and customer service causes complaints, delivery delays and stock-outs. The company has an unclear mission and disconnected targets. Staff are overworked. Managers record staff turnover and budget variance.',terms:[],rules:'',intro:'',guidance:'',prior:'',links:'One SMART row for complaints, one for delivery delays. Exactly four KPI rows in this order: complaints, delivery delays, staff turnover, budget variance.',words:410})(async q=>{
 if(q.includes('targetPercent'))return JSON.stringify({targetPercent:5,minutesPerShift:8,departmentAction:'Check each complaint for a recurring problem',teamAction:'Check one order per shift before release'});
 if(q.includes('"strategic"'))return JSON.stringify({strategic:'Directors would defer expansion until service improves.',tactical:'Purchasing would allocate time this quarter to verify supply.',operational:'Each shift would verify stock before accepting orders.'});
 if(q.includes('"planning"'))return JSON.stringify({planning:'We plan the work.',organising:'We organise the work.',leading:'We lead the team.',controlling:'We check the results.'});
 if(q.includes('"feedback"'))return JSON.stringify({plan:'Operations would check availability before promising orders.',organise:'Purchasing would verify stock.',lead:'Supervisors would coach staff on reporting shortages.',feedback:'If a mismatch recurs, purchasing would revise the ordering rule.'});
 return paragraph;
 });
 assert.match(await run('cycle'),/mismatch recurs/);
 assert.match(await run('planning'),/defer expansion.*this quarter.*Each shift/s);
});

test('recover a real decision and horizon when all three proposed levels are just definitions',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const facts='Separate targets and poor communication between purchasing and operations cause complaints and delivery delays.';
 const output=await caseSegments({mode:'planning',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'One SMART row for complaints, one for delivery delays.',words:368})(async q=>{
 if(q.includes('targetPercent'))return JSON.stringify({targetPercent:5,minutesPerShift:8,departmentAction:'Check each complaint for a recurring problem',teamAction:'Check one order per shift before release'});
 if(q.includes('"strategic"'))return JSON.stringify({strategic:'Strategic planning should align long-term goals with the mission.',tactical:'Tactical planning should define specific goals aligned with strategy.',operational:'Operational planning should set attainable targets for each shift.'});
 if(q.includes('"executiveChoice"'))return JSON.stringify({executiveChoice:'Directors would defer expansion until deliveries are reliable.',resourceAllocation:'Operations would reserve time this quarter to reconcile orders.',shiftAction:'Supervisors would check dispatch times before each shift.'});
 if(q.includes('outside supplier'))return 'Assumption: an outside supplier may change its delivery times. To test this external condition before setting deadlines, I would compare promised dates with receipt dates for recent deliveries, assess reliability, and check the cause of any past disruptions. If the supplier is reliable and delivery times are consistent, I would proceed with setting deadlines based on current schedules. If the supplier is unreliable or delivery times are inconsistent, I would adjust deadlines to allow for potential delays. In contrast, an internal coordination problem, such as poor communication between departments, can lead to misaligned planning and resource allocation. This uncertainty forces managers to allocate resources more conservatively, leading to inefficiencies and potential customer dissatisfaction.';
 return paragraph;
 });
 assert.match(output,/compare promised dates/);
 assert.match(output,/Directors would defer.*this quarter.*Supervisors would check/s);
});

test('recognise a pair of measured outcomes without reading the action plan as more KPI rows', async()=>{
 const {argumentChecks}=await import('../../src/lib/dispatchRoom/manuscriptReview');
 const check=(label:string,gap='\n\n')=>argumentChecks(['action plan table'],`| KPI | Formula |\n|---|---|\n| complaints | complaints per order |\n| delivery delays | late orders per order |${gap}| Action | Owner | KPI |\n|---|---|---|\n| Pause expansion | Director | ${label} |`).filter(c=>c.problem.includes('cách đo'));
 for(const gap of ['\n','\n\n','\r\n\r\n']){
   const unknown=check('complaints and returns',gap);assert.equal(unknown.length,1);
   assert.doesNotMatch(unknown[0].instruction,/Pause expansion|Action, ---/);
   assert.deepEqual(check('complaints and delivery delays',gap),[]);
   assert.equal(check('complaints and delivery delays and returns',gap).length,1);
 }
});

test('service case checks distinguish participation from counting and require a condition for reversing a transfer', async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const facts='A fresh food cooperative reports stock-outs, delivery delays and repeat complaints. Purchasing and operations do not communicate. Staff feel ignored.';
 const make=(mode:'cycle'|'decision')=>caseSegments({mode,facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:360});
 const requests:string[]=[];
 const ask=async(q:string)=>{
  requests.push(q);
  if(q.includes('"coaching"'))return JSON.stringify({coaching:'Supervisors would invite staff to challenge an unsafe delivery promise.',correction:'If stock runs short, purchasing would check expiry and cost before changing the order.'});
  if(q.includes('"organising"'))return JSON.stringify({planning:'Managers would check stock before promising an order.',organising:'Purchasing would schedule the stock check.',leading:'The supervisor should lead the stock check process, ensuring that all items are counted.',controlling:'If checks fail, purchasing should increase safety stock.'});
  if(q.includes('"stopRule"'))return JSON.stringify({stopRule:'Operations would reverse transfers if the sending store misses a confirmed order.'});
  if(q.includes('stock transfer'))return 'I propose a stock transfer rule for supervisors. Purchasing confirms available stock. Customer service updates the log. A weekly reversal condition would be implemented to ensure that any stock transferred is reviewed and adjusted as needed.';
  return paragraph;
 };
 const cycle=await make('cycle')(ask);
 assert.match(cycle,/challenge an unsafe/);assert.match(cycle,/check expiry/);assert.doesNotMatch(cycle,/increase safety stock/);
 const decision=await make('decision')(ask);
 assert.match(decision,/sending store/);assert.doesNotMatch(decision,/weekly reversal condition/);
});

test('a repeated plan needs a focused follow-up, while a weekly stop rule may have an implicit owner', async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const facts='A food cooperative reports stock-outs, delivery delays and repeat complaints. Purchasing and operations do not communicate. Staff feel ignored.';
 const make=(mode:'cycle'|'decision')=>caseSegments({mode,facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:360});
 const plan='The head of operations should plan a stock check before accepting an order to ensure inventory levels are sufficient to meet demand.';
 const ask=async(q:string)=>{
  if(q.includes('"coaching"'))return JSON.stringify({coaching:plan,correction:'If inventory levels are insufficient, the purchasing manager should organize a team to conduct the stock check and coordinate with the warehouse to ensure accurate inventory records.'});
  if(q.includes('"staffVoice"'))return JSON.stringify({staffVoice:'Supervisors invite staff to challenge risky promises and delay unsafe orders.',response:'If supply fails, purchasing should check expiry and cost before revising orders.'});
  if(q.includes('"organising"'))return JSON.stringify({planning:plan,organising:'Purchasing would schedule the stock check.',leading:'The supervisor should lead the stock check process, ensuring that all items are counted.',controlling:'If checks fail, purchasing should increase safety stock.'});
  if(q.includes('"stopRule"'))return JSON.stringify({stopRule:'The weekly review must stop transfers if they cause shortages at the sending store.'});
  if(q.includes('stock transfer'))return 'I propose a stock transfer rule for supervisors. Purchasing confirms available stock. Customer service updates the log. A weekly reversal condition would be implemented to ensure that any stock transferred is reviewed and adjusted as needed.';
  return paragraph;
 };
 const cycle=await make('cycle')(ask); const decision=await make('decision')(ask);
 assert.deepEqual([/check expiry and cost/.test(cycle),/Operations .*stop transfers if .*sending store/i.test(decision)],[true,true]);
});

test('long service proposals keep complete, self-contained actions without repeated padding or a conflicting qualification', async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const facts='A food cooperative reports stock-outs and delivery delays. Purchasing and operations do not communicate. Staff feel ignored.';
 const create=caseSegments({mode:'cycle',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:260});
 const extra=' The team bases decisions on data, not assumptions. The team is not just following orders but is actively contributing. People could speak up without fear of retribution. This process can improve general efficiency by addressing issues early.'.repeat(12);
 const run=(tail:string)=>create(async q=>{
  if(q.includes('"organising"'))return JSON.stringify({planning:'Managers would check stock before promising an order.',organising:'Purchasing would schedule the stock check.',leading:'Supervisors would lead the stock check process.',controlling:'If stock is low, purchasing should increase safety stock.'});
  if(q.includes('"coaching"'))return '{}';
  if(q.includes('"staffVoice"'))return JSON.stringify({staffVoice:'Supervisors would invite staff to challenge decisions, fostering a culture of accountability. An unsafe delivery promise would change by requiring purchasing to compare alternatives, weigh spoilage costs, and revise orders before finalizing.'+extra,response:'If a shortage recurs, purchasing would compare alternatives, weigh spoilage costs, and revise orders before finalizing.'+extra+tail});
  return paragraph;
 });
 const text=await run('');
 assert.match(text,/invite staff to challenge/);assert.match(text,/weigh spoilage costs/);
 assert.doesNotMatch(text,/general efficiency|increase safety stock/);assert.equal(text.split('weigh spoilage costs').length,2);
 for(const tail of [' However, this is only possible with extra staff.', ' Do not use this proposal.', ' Surveyed staff confirmed savings of 30%.']) assert.match(await run(tail),/increase safety stock/);
});

const controlPlan = {
 mode:'control' as const, facts:'A repair cooperative records complaints, stock-outs and budget variance.\nSupervisors report delayed handovers.\nTechnicians lack spare capacity and cannot work overtime.\nHR records staff turnover.',
 terms:[],rules:'',intro:'',guidance:'Defend suitability and risks.',prior:'',words:360,
 links:'Exactly four KPI rows in this order: complaints, stock-outs, staff turnover, budget variance.',
};
const controlLevels = {
 operational:'Operational control: supervisors would stop an unverified repair if the handover check fails.',
 tactical:'Tactical control: operations would review workload, available skills and complaint causes weekly before reallocating shifts.',
 strategic:'Strategic control: directors would defer growth unless both service targets hold within approved staffing and spending limits.',
};
const controlDefence = {
 suitability:'This proposal fits the handover problem because checking commitments could prevent repeated repairs.',
 risk:'The resource risk is that additional checking could overload technicians.',
 safeguard:'The safeguard is to verify spare capacity before reserving review time.',
 benefit:'The long-term benefit could be reliable service supporting sustainable growth.',
 stop:'If overtime rises, operations would reduce the pilot scope and review complaints before restarting.',
};
async function controlReply(q:string) {
 if(q.includes('exactly four short'))return JSON.stringify(['complaints','stock-outs','staff turnover','budget variance'].map(k=>`Use ${k} to decide whether to review the relevant exception`));
 if(q.includes('exactly three short'))return '[]';
 if(q.includes('"operational"'))return JSON.stringify(controlLevels);
 if(q.includes('"suitability"'))return JSON.stringify(controlDefence);
 if(q.includes('"recheck"'))return JSON.stringify({standard:'Managers would agree the complaint standard.',measure:'Staff would measure complaints per repair.',compare:'Managers would compare equal reporting periods.',correct:'Supervisors would correct recurring handover errors.',recheck:'Managers would recheck complaints after correction.'});
 return paragraph;
}
test('control retains all three decisions and a justified resource safeguard under a constrained budget',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const result=await caseSegments(controlPlan)(controlReply);
 for(const sentence of [...Object.values(controlLevels),...Object.values(controlDefence)])assert.ok(result.includes(sentence),sentence);
});
test('control repairs turnover-only shift decisions and retains capacity evidence in every request',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 let levelCalls=0;
 const queries:string[]=[];
 const result=await caseSegments(controlPlan)(async q=>{
  queries.push(q);
  if(q.includes('"operational"') && ++levelCalls===1)return JSON.stringify({...controlLevels,tactical:'Tactical control: operations would reallocate shifts weekly based on turnover data.'});
  return controlReply(q);
 });
 assert.equal(levelCalls,2);
 assert.match(result,/workload, available skills/);
 assert.doesNotMatch(result,/weekly based on turnover data/);
 assert.ok(queries.every(q=>q.includes('cannot work overtime')));
 assert.ok(queries.some(q=>/turnover alone/i.test(q)));
});

test('inadequate staffing retry preserves all control tables and uses a conditional evidence check instead of discarding the section', async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const text=await caseSegments(controlPlan)(async q=>q.includes('"operational"')?JSON.stringify({...controlLevels,tactical:'Tactical reviews use staff turnover to adjust shift allocations every week.'}):controlReply(q));
 assert.match(text,/workload.*skill/i);
 assert.doesNotMatch(text,/use staff turnover to adjust shift/i);
 for(const term of ['Fiscal','Staffing','Directional'])assert.equal(text.split(term).length,2);
});

test('proposed control figures are labelled in the paragraph, separate from observed results', async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const text=await caseSegments(controlPlan)(async q=>q.includes('"recheck"')?JSON.stringify({standard:'Managers set a 5% target for complaints.',measure:'Teams measure complaints per repair.',compare:'Managers compare results over equal periods.',correct:'Supervisors correct repeated handover errors.',recheck:'Operations recheck the next shift.'}):controlReply(q));
 assert.match(text,/propos\w*[^.\n]*5%/i);
});

test('verification survives rewriting leadership and repricing a replenishment order',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const facts='A catering service experiences stock-outs and delivery delays. Purchasing receives order requests from operations.';
 const result=await caseSegments({mode:'cycle',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:300})(async q=>{
  if(q.includes('"organising"'))return JSON.stringify({planning:'Operations should check stock before confirming each order.',organising:'Purchasing should assign a team to count stock.',leading:'Supervisors would lead the stock check process.',controlling:'If inventory falls short, purchasing should increase safety stock.'});
  if(q.includes('"coaching"'))return JSON.stringify({coaching:'Supervisors would invite staff to challenge unsafe promises.',correction:'If a shortage recurs, purchasing would weigh spoilage costs before ordering.'});
  return paragraph;
 });
 assert.match(result,/counted|physical count|verified units/i);assert.match(result,/assign.*report.*shortfall/i);
 assert.match(result,/next (order|shift|delivery)/i);
 assert.match(result,/spoilage/i);
});

test('service targets retain the same measure through correction and remeasurement',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const servicePlan={...controlPlan, facts:controlPlan.facts+' Departments: operations, customer service, HR and finance. They also record delivery delays.', links:controlPlan.links.replace('stock-outs','delivery delays')};
 const text=await caseSegments(servicePlan)(async q=>q.includes('"recheck"')?JSON.stringify({standard:'Directors set targets for complaints and delivery delays.',measure:'Finance measures budget variance against the spending cap.',compare:'Directors compare service rates with the prior period.',correct:'Operations reassign delayed deliveries.',recheck:'Customer service would recheck complaints.'}):(await controlReply(q)).replace('stock-outs','delivery delays'));
 const body=text.split('|')[0];
 assert.doesNotMatch(body,/Finance measures budget variance/);
 assert.match(body,/customer service.*complaint.*operations.*(late|delay)/is);
 assert.match(body,/next (week|period|shift)|following (week|period|shift)/i);
});

test('numbered course steps survive paraphrase without making a future benefit certain', async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const terms=['Concept source: Service Chapters 5 and 6, Chapter 6, 3 Compare. Definition: Find the difference between actual and expected results.'];
 const text=await caseSegments({...controlPlan,terms})(async q=>q.includes('"benefit"')?JSON.stringify({suitability:'The yard already keeps records.',risk:'Changes may burden the shift.',safeguard:'Release one team at a time.',benefit:'The proposal will lead to fewer missed jobs.',stop:'If the checks fail, pause the project.'}):controlReply(q));
 assert.match(text,/The proposal could lead to fewer missed jobs/);assert.match(text,/Concept source: Service Chapters 5 and 6, Chapter 6, 3 Compare\./);
});
test('locate evidence of dominant speakers in a supplied reading, skip unrelated risks', async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const terms=['Concept source: Methods, Chapter 1, Risks. Definition: High water or poor visibility.', 'Concept source: Methods, Chapter 5, Risks. Definition: Slow decisions, dominant speakers or pressure to agree.'];
 const run=caseSegments({...controlPlan,mode:'decision',links:'',terms,facts:'There is little time at depot meetings.'});
 let i=0;const body=await run(async()=>['Supervisors are uncertain which jobs they can approve.','Dominant speakers may sway the group and silence objections.','I propose that technicians propose two feasible options.','I propose that the chair invite dissent before choosing a supplier.'][i++]||paragraph);
 assert.match(body,/Concept source: Methods, Chapter 5, Risks\./);assert.doesNotMatch(body,/Methods, Chapter 1/);
});

test('service checks diagnose missed targets before deciding on expansion',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const terms=['Concept source: Service Chapters 5 and 6, Chapter 6, 3 Compare. Definition: Find the difference between actual and expected results.'];
 const plan={...controlPlan,terms,facts:controlPlan.facts+' Operations and customer service track delivery delays.',links:controlPlan.links.replace('stock-outs','delivery delays')};
 const answer=await caseSegments(plan)(async q=>q.includes('"recheck"')?JSON.stringify({standard:'Directors set complaint and delivery delay targets.',measure:'Customer service and operations measure both rates using defined metrics.',compare:'Rates are compared with baselines on days 1-14.',correct:'The company pauses expansion unless both metrics meet targets.',recheck:'The company compares days 76-89 against days 1-14.'}):(await controlReply(q)).replace('stock-outs','delivery delays'));
 const body=answer.split('|')[0];
 assert.match(body,/customer service.*complaint.*operations.*(late|delay)/is);
 assert.match(body,/reassign|reroute/i);assert.match(body,/trace|investigate/i);assert.match(body,/remeasure|recheck/i);
 assert.ok((body.match(/Proposed check:/gi)??[]).length<2);
 assert.match(answer,/Concept source: Service Chapters 5 and 6, Chapter 6, 3 Compare\./);
});
test('projections are conditional in JSON and in the prose fallback',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 for(const structured of [true,false]){
 const benefit='The improvements will enhance coordination.';
 const result=await caseSegments(controlPlan)(async q=>q.includes('"benefit"')?(structured?JSON.stringify({...controlDefence,benefit}):'invalid'):q.includes('"')||q.includes('exactly')?controlReply(q):benefit);
 assert.match(result,/The improvements could enhance coordination/);
 }
});

test('do not judge pilot results during baseline collection or substitute a baseline reset for correction',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const plan={...controlPlan,facts:controlPlan.facts+' Operations and customer service track delivery delays.',links:controlPlan.links.replace('stock-outs','delivery delays')+' Compare days 76-89 against days 1-14. Target by day 90.'};
 const body=await caseSegments(plan)(async q=>q.includes('"recheck"')?JSON.stringify({standard:'Management sets complaint and delivery delay standards.',measure:'Customer service and operations use defined metrics.',compare:'Compare rates with proposed targets.',correct:'If the baseline is zero, managers adjust the target.',recheck:'Check the target on day 90.'}):q.includes('"benefit"')?JSON.stringify({...controlDefence,benefit:'Improved coordination will lead to fewer stock-outs.',stop:'If the KPI targets are not met within the first 14 days, pause.'}):(await controlReply(q)).replace('stock-outs','delivery delays'));
 assert.doesNotMatch(body,/within the first 14 days|will lead to/);assert.match(body,/Improved coordination could/);assert.match(body,/reassign/i);assert.match(body,/day 90/i);
});

test('each control level makes a distinct decision about a named measure when the model gives generic roles',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const plan={...controlPlan,facts:controlPlan.facts+' Operations and customer service track delivery delays.',links:controlPlan.links.replace('stock-outs','delivery delays')};
 const body=await caseSegments(plan)(async q=>q.includes('"operational"')?JSON.stringify({operational:'Operational control relies on real-time data and immediate needs.',tactical:'Tactical control reviews performance metrics and adjusts staffing.',strategic:'Strategic control reviews long-term goals and performance data.'}):(await controlReply(q)).replace('stock-outs','delivery delays'));
 assert.match(body,/Operational control[^.]*delivery delays/i);assert.match(body,/Tactical control[^.]*budget variance/i);assert.match(body,/Strategic control[^.]*complaints[^.]*delivery delays/i);
});

test('planning protects disconnected targets, the decision and a concrete value before redundant background',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const facts='The mission is unclear. Each department has targets but they are not connected to a shared plan. Poor communication between purchasing, customer service and operations causes complaints, delivery delays and stock-outs.';
 const output=await caseSegments({mode:'planning',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'One SMART row for complaints, one for delivery delays.',words:368})(async q=>{
  if(q.includes('targetPercent'))return JSON.stringify({targetPercent:5,minutesPerShift:8,departmentAction:'Check each complaint for a recurring problem',teamAction:'Check one order per shift before release'});
  if(q.includes('disconnected targets'))return 'Despite a published mission statement, employees lack clear direction because the mission is not effectively translated into actionable goals. Each department has its own targets, but these are not connected to a cohesive company strategy, leading to confusion and misalignment. This disconnect results in poor communication between departments. A value of admitting a shortage can help staff take responsibility and improve service. The strategic choice to defer expansion until current orders are reliable is based on the need to ensure operational stability, but this may result in lost opportunities for growth. Proposals: Adopt a mission of dependable service, a vision for sustainable growth, and a value of admitting shortages.';
  return 'Operations should check the promised time against stock.';
 });
 assert.match(output,/department has its own targets/);assert.match(output,/defer expansion/);assert.match(output,/mission of dependable service/);assert.match(output,/admitting shortages/);
});

test('a dominant speaker alone is not evidence of pressure to agree',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const plan={...controlPlan,mode:'decision' as const,facts:'Decisions follow the loudest person in meetings. Operations records delivery delays. Purchasing handles stock-outs.'};
 const body=await caseSegments(plan)(async q=>q.includes('weekly review chaired')?'I propose a weekly review chaired by the operations director to address groupthink issues. Operations would implement the pilot, while finance and customer service would be notified.':'The loudest person can suppress other options.');
 assert.doesNotMatch(body,/groupthink/i);assert.match(body,/dominant|dominat|unequal participation/i);assert.match(body,/log|record the decision/i);
});

test('generic suitability must explain the supplied growth and distinguish a pilot from a rollout',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const plan={...controlPlan,facts:controlPlan.facts+' The company grew from 3 stores to 17 stores in two years. It has about 230 employees, three management levels and five departments.'};
 const body=await caseSegments(plan)(async q=>q.includes('"suitability"')?JSON.stringify({suitability:'The improvements align with the need for better systems.',risk:'The proposal may cause disruption.',safeguard:'Implement the changes gradually.',benefit:'The improvements could enhance efficiency.',stop:'Pause if either target is missed.'}):controlReply(q));
 assert.match(body,/3 (?:stores )?to 17 stores/);assert.match(body,/pilot/i);assert.match(body,/230 employees/);assert.match(body,/compare.*stores/i);assert.match(body,/workload|overtime/i);assert.doesNotMatch(body,/22 stores|420 employees/);
});

test('unsupported incidents and assumed losses in a diagnosis must remain hypothetical',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const plan={...controlPlan,mode:'cycle' as const,facts:'Purchasing and operations report stock-outs and delivery delays. Experienced staff resigned because they felt overworked.'};
 const body=await caseSegments(plan)(async()=> 'Management involves directing work towards a goal. A recurring service problem is the stock-out of perishable items, which leads to customer dissatisfaction and lost sales. Emergency transfers of staff can displace other tasks.');
 assert.doesNotMatch(body,/which leads to .*lost sales/);assert.match(body,/could|might|would|risk of/i);
});

test('retain a worked management trade-off and the reason to speak up instead of a generic closing',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const facts='Poor communication between purchasing and operations causes stock-outs and delivery delays. Several experienced staff have resigned because they feel overworked. Supervisors are unsure about approval.';
 const terms=['Concept source: Module, Chapter 1, Management. Definition: Using people, time, money and information to reach a goal.'];
 const body=await caseSegments({...controlPlan,mode:'cycle',facts,terms})(async q=>q.includes('"planning"')?JSON.stringify({planning:'Operations should plan a stock check before promising an order.',organising:'Purchasing should organize a team to check the stock.',leading:'Supervisors would invite staff to challenge decisions, fostering a culture of accountability.',controlling:'If shortages recur, purchasing should revise orders after checking spoilage costs.'}):'Management involves using resources to achieve goals. Emergency transfers of staff to resolve stock-outs can displace other tasks. Proposals: Implement a more efficient inventory management system and train staff to handle emergencies without disrupting other operations.');
 assert.match(body,/effective(?:ness)?\b/i);assert.match(body,/efficien(?:t|cy)\b/i);assert.match(body,/experienced staff|resign|overwork/i);assert.match(body,/staff.*(?:report|challenge).*(?:promise|commitment|shortfall|shortage)/i);assert.doesNotMatch(body,/fostering a culture of accountability/);
});

test('leadership contrasts authority with expertise and credible follow-through in the same handover',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const facts='Store supervisors are unsure about approval. Managers rely on position power. Staff feel ignored and overworked. Personal power is underused.';
 const terms=['Concept source: Notes, Chapter 8, Referent. Definition: Power from respect, trust and identification.'];
 const body=await caseSegments({...controlPlan,mode:'leadership',facts,terms})(async q=>q.includes('contrasting sentences')?'As a manager, the supervisor would rely on formal authority to ensure that tasks are completed efficiently. As a leader, the same supervisor would focus on building trust and fostering a sense of shared purpose. The key difference lies in the balance between positional authority and personal power. While positional authority is necessary to maintain order and ensure that tasks are completed, personal power is essential to build trust and motivate the team. Instead, managers are relying on positional power, which leads to compliance rather than trust.':'Supervisors should invite feedback at the weekly meeting.');
 assert.match(body,/handover/i);assert.match(body,/expertise|demonstrat|show how/i);assert.match(body,/check|assign|allocate/i);assert.match(body,/personal power/i);assert.match(body,/report.*earlier/i);assert.doesNotMatch(body,/key difference lies|Instead, managers/i);
});

test('malformed control prose cannot silently bypass decisions and the case scale',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const plan={...controlPlan,facts:controlPlan.facts+' The company grew from 3 stores to 17 stores in two years. It has about 230 employees, three management levels and five departments. Operations and customer service track delivery delays.',links:controlPlan.links.replace('stock-outs','delivery delays')+' Compare days 76-89 against days 1-14. Target by day 90.'};
 const body=await caseSegments(plan)(async q=>q.includes('"operational"')||q.includes('one control example')?'Operational control monitors complaints. Tactical control involves a review. Strategic control involves monitoring complaints. The executive team reviews each quarter. Decisions are made monthly.':q.includes('"suitability"')||q.includes('suitable for the actual')?'Better systems should improve service. This proposal is suitable for the company.':(await controlReply(q)).replace('stock-outs','delivery delays'));
 assert.match(body,/operational control[^.]*delivery delays/i);assert.match(body,/tactical control[^.]*budget variance/i);assert.match(body,/strategic control[^.]*pause expansion/i);assert.match(body,/3 to 17 stores/);assert.match(body,/230 employees/);assert.match(body,/compare.*stores/i);assert.doesNotMatch(body,/each quarter/i);
});

test('cite reported store growth in place and separate its interpretation from the case facts',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const plan={...controlPlan,facts:controlPlan.facts+' The company grew from 3 stores to 17 stores in two years. It has about 230 employees, three management levels and five departments.'};
 const body=await caseSegments(plan)(async q=>q.includes('"suitability"')?'The proposal is suitable for our case.':controlReply(q));
 assert.match(body,/assignment brief[^.]*3 to 17 stores[^.]*230 employees/i);assert.match(body,/infer|could make|may make/i);assert.doesNotMatch(body,/stores makes it harder/i);
});

test('reported growth binds the starting count, current count, approximate staff and levels to the same case',async()=>{
 const {auditEvidence}=await import('../../src/lib/dispatchRoom/evidenceAudit');
 const brief='Case study: Market Group\nMarket Group is a fictional food retailer. The company grew from 3 stores to 17 stores in two years. It has about 230 employees, three management levels and five departments.';
 const fact='The assignment brief reports growth from 3 to 17 stores and about 230 employees across three management levels.';
 const entry=(content:string,source=brief)=>auditEvidence([{id:'s',title:'Proposal',content}],[],undefined,source).claimLedger[0];
 assert.equal(entry(fact).status,'supported');assert.equal(entry(fact).evidenceLevel,'assignment');
 for(const wrong of ['3 to 16','17 to 3','1 to 17'])assert.notEqual(entry(fact.replace('3 to 17',wrong)).status,'supported');
 for(const wrong of ['230','about 203'])assert.notEqual(entry(fact.replace('about 230',wrong)).status,'supported');
 assert.notEqual(entry(fact,brief.replace('three management','two management')).status,'supported');
 assert.notEqual(entry(fact.replace('levels.','levels and a 20% fall in complaints.')).status,'supported');
});

test('leadership prose collapses synonymous power claims without erasing a qualification',async()=>{
 const {caseSegments:compose}=await import('../../src/lib/dispatchRoom/caseSegments');
 const write=compose({facts:'Managers rely on formal power. Staff feel ignored.',mode:'leadership',words:500,terms:[],rules:'',guidance:'',links:'',prior:'',intro:''});
 const parts=['As a manager, a supervisor sets the rota. As a leader, she invites objections. Instead, managers are relying on positional power, which leads to compliance rather than trust. Instead, managers are relying on formal authority, which leads to compliance rather than trust. Formal authority remains essential if a safety issue arises.', 'I propose reviewing workload every Friday with the team.', 'The team should practise safe handovers under supervision.'];
 const text=await write(async()=>parts.shift()!);assert.match(text,/safety issue/);assert.equal(text.match(/compliance rather than trust/g)?.length,1);
});
test('a repeated communication failure needs a testable intervention and a timed follow-up',async()=>{
 const plan={...controlPlan,facts:controlPlan.facts+' Operations and customer service track delivery delays.',links:controlPlan.links.replace('stock-outs','delivery delays')};
 const result=await caseSegments(plan)(async q=>q.includes('"recheck"')?JSON.stringify({standard:'Directors set complaint and delay targets.',measure:'Operations measure both rates using defined metrics.',compare:'Both teams compare rates with baselines.',correct:'Operations correct issues by improving communication and coordination.',recheck:'Both teams check the results after the change.'}):(await controlReply(q)).replace('stock-outs','delivery delays'));
 assert.match(result,/handover/i);assert.match(result,/trace|investigate/i);assert.match(result,/next period|following week/);assert.doesNotMatch(result,/by improving communication and coordination/);
});
test('operational efficiency alone does not cover the tradeoff between fulfilling orders and waste',async()=>{
 const plan={...controlPlan,mode:'cycle' as const,facts:'Purchasing manages stock-outs. Staff resign because of overwork. Emergency transfers disrupt operations.'};
 const body=await caseSegments(plan)(async q=>q.includes('"controlling"')?JSON.stringify({planning:'A supervisor should plan the next order.',organising:'The purchasing team confirms stock availability.',leading:'The supervisor should invite staff to question the plan.',controlling:'If shortages recur the manager should revise the plan.'}):'Management balances staff and service. Emergency transfers displace work and exhaust staff. Assumptions: Recurring stock-outs affect customer satisfaction and operational efficiency. Emergency transfers of staff disrupt other tasks and exhaust resources.');
 assert.match(body,/effectiveness means/i);assert.match(body,/overwork when leaving/i);assert.equal(body.match(/emergency transfers/gi)?.length,1);
});
test('service measures retain a corrective loop if structured prose is missing',async()=>{
 const plan={...controlPlan,facts:controlPlan.facts+' Operations and customer service track delivery delays.',links:controlPlan.links.replace('stock-outs','delivery delays')};
 const text=await caseSegments(plan)(async q=>q.includes('"recheck"')?'No usable stages.':(await controlReply(q)).replace('stock-outs','delivery delays'));
 assert.match(text,/trace affected orders/i);assert.match(text,/remeasure the same rates/i);assert.match(text,/share of completed orders/);
});
test('a shortage alone does not justify buying more stock when both coaching attempts fail',async()=>{
 const plan={...controlPlan,mode:'cycle' as const,facts:'Purchasing handles stock-outs. Operations has delivery delays.'};
 const text=await caseSegments(plan)(async q=>q.includes('"controlling"')?JSON.stringify({planning:'Operations would plan a stock check before order acceptance.',organising:'Purchasing would organise a count.',leading:'The supervisor leads the stock check process.',controlling:'If stock is insufficient, purchasing should require a higher safety stock level.'}):q.includes('Return JSON')||q.includes('"coaching"')?'{}':'Managers plan stock checks to minimise waste.');
 assert.doesNotMatch(text,/require a higher safety stock/);assert.match(text,/spoilage/);assert.match(text,/invite staff/i);
});
test('after sentence selection, paraphrased managerial claims and empty transfer conditions do not survive',async()=>{
 const plan={...controlPlan,words:450,mode:'leadership' as const,facts:'Supervisors rely on power. Staff feel ignored.'};
 const lines=['Instead, managers are relying on positional power, which leads to compliance rather than trust. A manager should assign work carefully. Instead, managers are relying on formal authority, which leads to compliance rather than trust.','A supervisor would hear suggestions each week.','Training could address gaps in handover skills.'];
 const text=await caseSegments(plan)(async()=>lines.shift()!);assert.equal(text.match(/rather than trust/g)?.length,1);
 const out=await caseSegments({...plan,mode:'decision',facts:'Purchasing faces stock-outs and delays.'})(async q=>q.includes('stock transfer rule')?'I propose a stock transfer rule with a spending limit. A weekly reversal condition would be implemented to ensure that any stock transferred is reviewed and adjusted if needed.':q.includes('stopRule')?'{}':paragraph);
 assert.match(out,/sending store/);assert.doesNotMatch(out,/adjusted if needed/);
});
test('generic planning labels do not substitute for an observable value and allocation',async()=>{
 const facts='Staff cannot explain the mission. Department targets are not connected. Poor communication between purchasing, customer service and operations causes complaints, delivery delays and stock-outs.';
 const write=caseSegments({mode:'planning',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'One SMART row for complaints, one for delivery delays.',words:390});
 const output=await write(async q=>{
 if(q.includes('targetPercent'))return JSON.stringify({targetPercent:5,minutesPerShift:8,departmentAction:'Check each complaint for a recurring problem',teamAction:'Check one order per shift before release'});
 if(q.includes('disconnected targets'))return 'Each department has targets which are not connected. The strategic choice is to defer expansion. Proposals: Implement a unified mission, vision, and value system that aligns with customer expectations.';
 if(q.includes('Strategic planning'))return 'Strategic planning: Directors should defer expansion until service improves. Tactical planning: Purchasing and operations should allocate time this quarter to streamline processes and improve inventory management. Operational planning: A supervisor checks a specific item before the next commitment.';
 return 'Assumption: supplier deadlines could change. The team should verify the delivery schedule before promising an order.';
 });
 assert.match(output,/mission of|mission is/i);assert.match(output,/vision of|vision is/i);assert.match(output,/admit|disclose|report a shortage/i);assert.match(output,/this quarter.*(?:count|stock record|shortage)/i);assert.doesNotMatch(output,/unified mission|streamline processes/i);
});
test('structured departmental allocation and a concrete mission survive realistic sentence selection',async()=>{
 const facts='The mission is unclear. Purchasing and operations have unlinked targets. Complaints, delivery delays and stock-outs affect service.';
 const result=await caseSegments({mode:'planning',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'One SMART row for complaints, one for delivery delays.',words:390})(async q=>{
 if(q.includes('targetPercent'))return JSON.stringify({targetPercent:5,minutesPerShift:8,departmentAction:'Check each complaint for a recurring problem',teamAction:'Check one order per shift before release'});
 if(q.includes('disconnected targets'))return 'Each department has targets which are not connected. A vision for future growth should focus on sustainable expansion rather than rapid growth. To address this, a mission of dependable service should be adopted, emphasizing reliability and customer satisfaction. The strategic choice is to defer expansion. Proposals: Implement a unified mission, vision, and value system that aligns with customer expectations.';
 if(q.includes('Strategic planning')&&!q.includes('resourceAllocation'))return JSON.stringify({strategic:'Strategic planning is concerned with future growth.',tactical:'Tactical planning translates strategy into action.',operational:'Operational planning specifies routine tasks.'});
 if(q.includes('resourceAllocation'))return JSON.stringify({executiveChoice:'Directors should defer expansion until service improves.',resourceAllocation:'Purchasing and operations should allocate time this quarter to streamline processes and improve inventory management.',shiftAction:'A supervisor checks stock on the next shift.'});
 return 'Assumption: supplier reliability could change.';
 });
 assert.equal(result.match(/mission of dependable service/gi)?.length,1,result);assert.match(result,/this quarter.*physical count/);assert.match(result,/vision of growth/);assert.match(result,/screen.*baseline|audit.*baseline/i);assert.match(result,/sales|revenue/i);assert.equal(result.match(/vision/gi)?.length,1);
});
test('compare observed behaviour with record availability, without inventing a general finding',async()=>{
 const plan={mode:'decision' as const,facts:'Staff often rely on habit and the loudest person. Managers have records of complaints but rarely analyse them.',terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:400};
 const draft='Managers rely on habit or the loudest person, a form of nonrational decision-making. Having data creates the potential for rational analysis. A limit of this evidence is that it does not account for external factors.';
 const answer=await caseSegments(plan)(async q=>q.includes('Weigh rational')?draft:paragraph);
 assert.match(answer,/predominantly nonrational/i);assert.match(answer,/records.*(?:use|analys)/i);assert.match(answer,/sample|minutes|decision log/i);
 const contrary=await caseSegments({...plan,facts:'Records show regular analysis. No reliance on habit was found.'})(async()=>draft);
 assert.doesNotMatch(contrary,/predominantly nonrational/i);
});
test('coaching review uses observed behaviour before inferring a retention effect',async()=>{
 const plan={mode:'leadership' as const,facts:'Staff feel ignored and overworked. Development is limited.',terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:450};
 const result=await caseSegments(plan)(async q=>q.includes('protected practice')?'I propose coaching on active listening. HR would check turnover and overload monthly by reviewing staff schedules and performance metrics. If the practice needs revision, it would be based on feedback from employees and managers.':paragraph);
 assert.match(result,/repeat|restate|summari[sz]e/i);assert.match(result,/confirm/i);assert.match(result,/monthly/i);assert.match(result,/cannot establish|does not prove/i);
});

test('coaching records follow-through and protects essential work',async()=>{
 const result=await caseSegments({mode:'leadership',facts:'Staff feel ignored and overworked.',terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:450})(async q=>q.includes('protected practice')?'I propose weekly coaching on active listening. HR would check turnover and workload monthly. If the practice needs revision, it would be based on feedback from employees and managers. If there is no cover without overtime, coaching would be postponed and rescheduled to avoid increasing the workload of senior staff.':paragraph);
 assert.match(result,/record.*next session/i);assert.match(result,/defer.*nonessential/i);assert.match(result,/reschedule/i);
});

test('distinguish a hypothetical stocking choice from recorded behaviour',async()=>{
 const plan={mode:'decision' as const,facts:'Staff often rely on habit and the loudest person. Managers have records of complaints but rarely analyse them.',terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:400};
 const example='For example, a decision to stock a particular product may be based on the opinion of a dominant speaker rather than sales data or customer feedback.';
 const result=await caseSegments(plan)(async q=>q.includes('habitual choice')?example:paragraph);
 assert.match(result,/hypothetical.*stock/i);
});

test('a rollout needs a mechanism, preserving concrete benefits and qualifications',async()=>{
 const plan={...controlPlan,facts:controlPlan.facts+' The company grew from 3 stores to 17 stores in two years. It has about 230 employees, three management levels and five departments.'};
 for(const [benefit,keep] of [['The improvements could lead to better communication, reduced errors, and improved customer satisfaction.',false],['The proposal may improve customer satisfaction.',false],['Managers could improve efficiency by comparing return logs across branches before changing order limits.',true],['The changes may not improve efficiency if suppliers fail to report shortages.',true]] as const){
 const body=await caseSegments(plan)(async q=>q.includes('"suitability"')?JSON.stringify({suitability:'The improvements align with the need for better systems.',risk:'The proposal may cause disruption.',safeguard:'Implement the changes gradually.',benefit,stop:'Pause if either target is missed.'}):controlReply(q));
 if(keep)assert.ok(body.includes(benefit),body);else assert.match(body,/compare.*stores.*train/i);
 }
});

test('translated mission and departmental allocation and a concrete mission survive realistic sentence selection',async()=>{
 const facts='The mission is unclear. Purchasing and operations have unlinked targets. Complaints, delivery delays and stock-outs affect service.';
 const result=await caseSegments({mode:'planning',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'One SMART row for complaints, one for delivery delays.',words:390})(async q=>{
 if(q.includes('targetPercent'))return JSON.stringify({targetPercent:5,minutesPerShift:8,departmentAction:'Check each complaint for a recurring problem',teamAction:'Check one order per shift before release'});
 if(q.includes('disconnected targets'))return 'Despite a published mission statement, employees lack clear direction because the mission is not effectively translated into actionable goals. Each department has its own targets, but these are not connected to a unified strategy. A vision for future growth should focus on sustainable expansion, while a value of admitting shortages can help staff take responsibility and improve transparency. The strategic choice to defer expansion until current orders are reliable is based on the need to ensure operational stability and customer trust.';
 if(q.includes('Strategic planning')&&!q.includes('resourceAllocation'))return JSON.stringify({strategic:'Strategic planning is concerned with future growth.',tactical:'Tactical planning translates strategy into action.',operational:'Operational planning specifies routine tasks.'});
 if(q.includes('resourceAllocation'))return JSON.stringify({executiveChoice:'Directors should defer expansion until service improves.',resourceAllocation:'Purchasing and operations should allocate time this quarter to streamline processes and improve inventory management.',shiftAction:'A supervisor checks stock on the next shift.'});
 return 'Assumption: supplier reliability could change.';
 });
 assert.equal(result.match(/mission of dependable service/gi)?.length,1,result);assert.match(result,/propose.*mission.*promise/i);assert.match(result,/purchasing and operations.*verify/i);
});

test('short handover contrasts authority with expertise and credible follow-through in the same handover',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const facts='Store supervisors are unsure about approval. Managers rely on position power. Staff feel ignored and overworked. Personal power is underused.';
 const terms=['Concept source: Notes, Chapter 8, Referent. Definition: Power from respect, trust and identification.'];
 const body=await caseSegments({...controlPlan,mode:'leadership',facts,terms})(async q=>q.includes('contrasting sentences')?'As a manager, the supervisor would rely on formal authority to ensure that tasks are completed efficiently. As a leader, the same supervisor would focus on building trust and fostering a sense of shared purpose. Managers use position power more than personal power.':'Supervisors should invite feedback at the weekly meeting.');
 assert.match(body,/handover/i);assert.match(body,/expertise|demonstrat|show how/i);assert.match(body,/check|assign|allocate/i);assert.match(body,/personal power/i);assert.match(body,/report.*earlier/i);assert.doesNotMatch(body,/key difference lies|Instead, managers/i);
});

test('preserve a qualification when leadership contrasts authority with expertise and credible follow-through in the same handover',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const facts='Store supervisors are unsure about approval. Managers rely on position power. Staff feel ignored and overworked. Personal power is underused.';
 const terms=['Concept source: Notes, Chapter 8, Referent. Definition: Power from respect, trust and identification.'];
 const body=await caseSegments({...controlPlan,mode:'leadership',facts,terms})(async q=>q.includes('contrasting sentences')?'As a manager, the supervisor would rely on formal authority to ensure that tasks are completed efficiently. As a leader, the same supervisor would focus on building trust and fostering a sense of shared purpose. The key difference lies in the balance between positional authority and personal power. While positional authority is necessary to maintain order and ensure that tasks are completed, personal power may fail if a manager ignores a documented safety warning. Instead, managers are relying on positional power, which leads to compliance rather than trust.':'Supervisors should invite feedback at the weekly meeting.');
 assert.match(body,/documented safety warning/i);assert.match(body,/handover/i);assert.match(body,/expertise|demonstrat|show how/i);assert.match(body,/check|assign|allocate/i);assert.match(body,/personal power/i);assert.match(body,/report.*earlier/i);assert.doesNotMatch(body,/key difference lies|Instead, managers/i);
});

test('remove redundant conclusion when leadership contrasts authority with expertise and credible follow-through in the same handover',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const facts='Store supervisors are unsure about approval. Managers rely on position power. Staff feel ignored and overworked. Personal power is underused.';
 const terms=['Concept source: Notes, Chapter 8, Referent. Definition: Power from respect, trust and identification.'];
 const body=await caseSegments({...controlPlan,mode:'leadership',facts,terms})(async q=>q.includes('contrasting sentences')?'As a manager, the supervisor would rely on formal authority to ensure that tasks are completed efficiently. As a leader, the same supervisor would focus on building trust and fostering a sense of shared purpose. The key difference lies in the balance between positional authority and personal power. While positional authority is necessary to maintain order and ensure that tasks are completed, personal power is essential to build trust and motivate the team. Instead, managers are relying on positional power, which leads to compliance rather than trust. The company’s management problems are not just about the use of formal authority, but also about the failure to use personal power to build trust and commitment.':'Supervisors should invite feedback at the weekly meeting.');
 assert.doesNotMatch(body,/management problems are not just/i);assert.match(body,/handover/i);assert.match(body,/expertise|demonstrat|show how/i);assert.match(body,/check|assign|allocate/i);assert.match(body,/personal power/i);assert.match(body,/report.*earlier/i);assert.doesNotMatch(body,/key difference lies|Instead, managers/i);
});

test('retain new details when leadership contrasts authority with expertise and credible follow-through in the same handover',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const facts='Store supervisors are unsure about approval. Managers rely on position power. Staff feel ignored and overworked. Personal power is underused.';
 const terms=['Concept source: Notes, Chapter 8, Referent. Definition: Power from respect, trust and identification.'];
 const body=await caseSegments({...controlPlan,mode:'leadership',facts,terms})(async q=>q.includes('contrasting sentences')?'As a manager, the supervisor would rely on formal authority to ensure that tasks are completed efficiently. As a leader, the same supervisor would focus on building trust and fostering a sense of shared purpose. The key difference lies in the balance between positional authority and personal power. While positional authority is necessary to maintain order and ensure that tasks are completed, personal power is essential to build trust and motivate the team. Instead, managers are relying on positional power, which leads to compliance rather than trust. The company’s management problems are not just about the use of formal authority, but also about the failure to use personal power to build trust and commitment when staff report unsafe shifts.':'Supervisors should invite feedback at the weekly meeting.');
 assert.match(body,/unsafe shifts/i);assert.match(body,/handover/i);assert.match(body,/expertise|demonstrat|show how/i);assert.match(body,/check|assign|allocate/i);assert.match(body,/personal power/i);assert.match(body,/report.*earlier/i);assert.doesNotMatch(body,/key difference lies|Instead, managers/i);
});

test('reject unqualified restatement after sentence replacement when leadership contrasts authority with expertise and credible follow-through in the same handover',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const facts='Store supervisors are unsure about approval. Managers rely on position power. Staff feel ignored and overworked. Personal power is underused.';
 const terms=['Concept source: Notes, Chapter 8, Referent. Definition: Power from respect, trust and identification.'];
 const body=await caseSegments({...controlPlan,mode:'leadership',facts,terms})(async q=>q.includes('contrasting sentences')?'As a manager, the supervisor would rely on formal authority to ensure that tasks are completed efficiently. As a leader, the same supervisor would focus on building trust and fostering a sense of shared purpose. The key difference lies in the balance between positional authority and personal power. While positional authority is necessary to maintain order and ensure that tasks are completed, personal power is essential to build trust and motivate the team. Instead, managers are relying on positional power, which leads to compliance rather than trust. The company’s management problems are not just about the use of formal authority, but also about the failure to use personal power to build trust and commitment. Employees are leaving because they feel ignored, overworked, and underdeveloped. This indicates a lack of leadership and a failure to use personal power to build trust and commitment.':'Supervisors should invite feedback at the weekly meeting.');
 assert.doesNotMatch(body,/management problems are not just|This indicates a lack of leadership/i);assert.match(body,/overworked/i);assert.match(body,/handover/i);assert.match(body,/expertise|demonstrat|show how/i);assert.match(body,/check|assign|allocate/i);assert.match(body,/personal power/i);assert.match(body,/report.*earlier/i);assert.doesNotMatch(body,/key difference lies|Instead, managers/i);
});

test('mission diagnosis cannot displace purpose, future state, values or the cost of a strategic choice',async()=>{
 const facts='The mission is unclear. Purchasing and operations have unlinked targets. Complaints, delivery delays and stock-outs affect service.';
 const result=await caseSegments({mode:'planning',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'One SMART row for complaints, one for delivery delays.',words:390})(async q=>{
 if(q.includes('targetPercent'))return JSON.stringify({targetPercent:5,minutesPerShift:8,departmentAction:'Check each complaint for a recurring problem',teamAction:'Check one order per shift before release'});
 if(q.includes('disconnected targets'))return 'Despite a published mission statement, employees lack clear direction because the mission is not effectively translated into actionable goals. Each department has its own targets, but these are not connected to a cohesive company strategy, leading to confusion and inefficiency. A value of admitting a shortage can help staff take responsibility and improve service. The strategic choice to defer expansion until current orders are reliable is based on the need to ensure operational stability and customer trust.';
 return paragraph;
 });
 assert.match(result,/vision.*(orders|service)/i,result);assert.match(result,/propose.*mission/i);assert.match(result,/value.*shortage/i);assert.match(result,/defer expansion.*(sales|revenue|cost|growth)/i);
});

test('compressing an overlong plan keeps the proposed mission, vision, value and opportunity cost together',async()=>{
 const facts='The mission is unclear. Purchasing and operations have unlinked targets. Complaints, delivery delays and stock-outs affect service.';
 const result=await caseSegments({mode:'planning',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'One SMART row for complaints, one for delivery delays.',words:390})(async q=>{
 if(q.includes('targetPercent'))return JSON.stringify({targetPercent:5,minutesPerShift:8,departmentAction:'Check each complaint for a recurring problem',teamAction:'Check one order per shift before release'});
 if(q.includes('disconnected targets'))return "Despite a published mission statement, Harbour's employees lack clear direction because the mission is not effectively translated into actionable goals. The company's mission is vague and not aligned with the operational needs of the organization. Each department has its own targets, but these are not connected to a cohesive company strategy, leading to confusion and inefficiency. This disconnect results in poor communication between departments, which in turn causes stock-outs, delivery delays, and repeated customer complaints. To address this, a mission of dependable service should be adopted, emphasizing reliability and customer satisfaction. A vision for future growth should focus on sustainable expansion rather than rapid growth. A value of admitting a shortage can help staff take responsibility and improve service. The strategic choice to defer expansion until current orders are reliable is based on the need to ensure operational stability and customer trust. This decision may result in lost opportunities for growth, but it is necessary to maintain the company's reputation and service quality. Assumptions: The company's current operational capacity is limited, and the priority is to stabilize existing operations before expanding. Proposals: Implement a clear, unified mission and vision that align with operational goals, and establish cascading goals that connect departmental targets to the overall strategy.";
 return paragraph;
 });
 const opening=result.split('\n')[0];
 assert.match(opening,/vision/i,opening);assert.match(opening,/mission of dependable service/i);assert.match(opening,/value.*shortage/i);assert.match(opening,/defer expansion.*(lost|sales|revenue|cost|growth)/i);assert.match(opening,/targets/i);assert.ok(opening.split(/\s+/).length<=87);
});

test('service control measures outcomes again instead of checking assignments only',async()=>{
 const plan={...controlPlan,facts:controlPlan.facts+' Operations and customer service track delivery delays.',links:controlPlan.links.replace('stock-outs','delivery delays'),prior:'Compare days 76-89 against days 1-14. Proposed 5% relative reduction by day 90.'};
 const result=await caseSegments(plan)(async q=>q.includes('"recheck"')?JSON.stringify({"standard":"The Chief Executive sets the standard for complaint reduction and delivery delay reduction by day 90.","measure":"Customer service and operations measure the complaint rate and delivery delay rate using order records and dispatch times.","compare":"Complaints and delivery delays are compared against baseline data from days 1-14 and the same period in the second half of the 90-day period.","correct":"Operations reassign at-risk deliveries and customer service trace each complaint to fix its recurring cause.","recheck":"Operations recheck delivery assignments and customer service recheck complaint causes within the next week to ensure improvements are sustained."}):(await controlReply(q)).replace('stock-outs','delivery delays'));
 const body=result.split('\n')[0];
 assert.match(body,/76-89/);assert.match(body,/1-14/);assert.match(body,/re(?:measure|check) both rates/i);assert.match(body,/if .*?(miss|remain|fail)/i);assert.ok((body.match(/Proposed check:/gi)??[]).length<=1);assert.doesNotMatch(body,/second half|recheck delivery assignments/);
});

test('service outcomes survive paraphrases and use only comparable planning windows',async()=>{
 const standard='Directors propose lower complaint and delivery delay rates.';
 const measure='Operations and customer service measure complaints and delivery delays per eligible order.';
 const compare='Teams compare results with the previous month.';
 const correct='Operations reassign late orders and service staff investigate complaints.';
 const run=async(prior:string,recheck:string)=>{
  const plan={...controlPlan,prior,facts:controlPlan.facts+' Operations and customer service track delivery delays.',links:controlPlan.links.replace('stock-outs','delivery delays')};
  return (await caseSegments(plan)(async q=>q.includes('"recheck"')?JSON.stringify({standard,measure,compare,correct,recheck}):(await controlReply(q)).replace('stock-outs','delivery delays'))).split('\n')[0];
 };
 for(const action of ['Managers verify that staff received instructions.','Supervisors audit the rota next Friday.','Both departments inspect completed tasks.']){
  const text=await run('Compare days 30–36 with days 2–8.',action);
  assert.match(text,/30-36.*2-8/);assert.match(text,/remeasure both rates/i);assert.doesNotMatch(text,/previous month|76-89/);
 }
 const valid='Teams remeasure both rates weekly and reopen the investigation if either misses its target.';
 const result=await run('Compare days 30-39 against days 2-8.',valid);
 assert.ok(result.includes(valid));assert.doesNotMatch(result,/30-39|previous month/);
});

test('a growth standard cannot substitute for service targets in a service control loop',async()=>{
 const plan={...controlPlan,prior:'Compare days 76-89 against days 1-14.',facts:controlPlan.facts+' Operations and customer service track delivery delays.',links:controlPlan.links.replace('stock-outs','delivery delays')};
 const result=await caseSegments(plan)(async q=>q.includes('"recheck"')?JSON.stringify({standard:'The CEO sets the standard for growth direction and company strategy.',measure:'Customer service measures complaint rate and operations measures delivery delay rate.',compare:'Teams compare rates over equal periods.',correct:'Operations reassign at-risk deliveries and customer service traces recurring complaints.',recheck:'Managers check the rota again.'}):(await controlReply(q)).replace('stock-outs','delivery delays'));
 assert.match(result.split('.')[0],/complaint.*delivery delay/i);assert.doesNotMatch(result,/standard for growth direction/);
});

test('a repeated purpose cannot substitute for an observable value when the draft omits one',async()=>{
 const facts='The mission is unclear. Purchasing and operations have unlinked targets. Complaints, delivery delays and stock-outs affect service.';
 const draft="Despite a published mission statement, Harbour’s employees lack clear direction because the mission is not effectively translated into actionable goals. The company’s mission is vague and not aligned with specific, measurable objectives, leading to confusion and misalignment across departments. To address this, a new mission of “dependable service” can be proposed, emphasizing reliability and customer satisfaction. This mission would guide daily operations and ensure that all departments work toward a common goal. A vision for future growth could focus on expanding product lines or entering new markets, but this should be deferred until current orders are stable. By prioritizing reliability, the company can build a strong foundation before pursuing expansion, which may result in lost opportunities if delayed too long. Assumptions: The current order stability is a realistic constraint. Proposals: A mission of dependable service, a vision for future growth, and a strategic choice to defer expansion until current orders are reliable.";
 for(const sample of [draft,draft.replaceAll('dependable service','reliable service').replace('Proposals:', 'Recommendation:')]){
 const result=await caseSegments({mode:'planning',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'One SMART row for complaints, one for delivery delays.',words:390})(async q=>{
 if(q.includes('targetPercent'))return JSON.stringify({targetPercent:5,minutesPerShift:8,departmentAction:'Check each complaint for a recurring problem',teamAction:'Check one order per shift before release'});
 if(q.includes('disconnected targets'))return sample;
 return paragraph;
 });
 const opening=result.split('\n')[0];assert.match(opening,/value.*shortage/i);assert.match(opening,/vision.*orders/i);assert.match(opening,/defer expansion.*(sales|cost|lost)/i);assert.equal(opening.match(/mission/gi)?.length,1);assert.ok(opening.split(/\s+/).length<=87);
 }
});

test('preserve mission, vision, conduct and opportunity cost before a repeated strategic explanation',async()=>{
 const facts='The mission is unclear. Purchasing and operations have unlinked targets. Complaints, delivery delays and stock-outs affect service.';
 const result=await caseSegments({mode:'planning',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'One SMART row for complaints, one for delivery delays.',words:370})(async q=>{
 if(q.includes('targetPercent'))return JSON.stringify({targetPercent:5,minutesPerShift:8,departmentAction:'Check each complaint for a recurring problem',teamAction:'Check one order per shift before release'});
 if(q.includes('disconnected targets'))return "Despite a published mission statement, Harbour’s employees lack clear direction because the mission is not effectively translated into actionable goals. The company’s mission is vague and not aligned with the operational needs of the organization. The disconnected targets across departments result in confusion and inefficiency, as each team operates in isolation. A revised mission of “dependable service” would focus on customer satisfaction and operational reliability, which are critical for maintaining trust and loyalty. A vision for future growth should emphasize sustainable expansion, not rapid growth, to ensure the company can meet current demand before expanding. A value of admitting a shortage would encourage transparency and accountability, helping staff recognize the importance of meeting current orders. Deferring expansion until current orders are reliable is a strategic choice to avoid overextending resources, but it risks losing market share and customer trust if not managed carefully. Assumptions: The revised mission and vision are aligned with customer needs and operational feasibility. The strategic choice to defer expansion is based on resource constraints and the need for stability.";
 return paragraph;
 });
 const opening=result.split('\n')[0];assert.match(opening,/market share/i);assert.doesNotMatch(opening,/new stores wait/i);assert.match(opening,/vision/i);assert.match(opening,/value.*shortage/i);assert.match(opening,/mission.*service/i);assert.match(opening,/defer.*expansion.*(sales|risk|cost)/i);assert.ok(opening.split(/\s+/).length<=82);
});
test('preserve the actual risk without inventing lost trust or sales',async()=>{
 const facts='The mission is unclear. Purchasing and operations have unlinked targets. Complaints, delivery delays and stock-outs affect service.';
 const result=await caseSegments({mode:'planning',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'One SMART row for complaints, one for delivery delays.',words:370})(async q=>{
 if(q.includes('targetPercent'))return JSON.stringify({targetPercent:5,minutesPerShift:8,departmentAction:'Check each complaint for a recurring problem',teamAction:'Check one order per shift before release'});
 if(q.includes('disconnected targets'))return "Despite a published mission statement, Harbour’s employees lack clear direction because the mission is not effectively translated into actionable goals. The company’s mission is vague and not aligned with the operational needs of the organization. The disconnected targets across departments result in confusion and inefficiency, as each team operates in isolation. A revised mission of “dependable service” would focus on customer satisfaction and operational reliability, which are critical for maintaining trust and loyalty. A vision for future growth should emphasize sustainable expansion, not rapid growth, to ensure the company can meet current demand before expanding. A value of admitting a shortage would encourage transparency and accountability, helping staff recognize the importance of meeting current orders. Deferring expansion until current orders are reliable is a strategic choice to avoid overextending resources, but it risks losing market share in rural districts if not managed carefully. Assumptions: The revised mission and vision are aligned with customer needs and operational feasibility. The strategic choice to defer expansion is based on resource constraints and the need for stability.";
 return paragraph;
 });
 const opening=result.split('\n')[0];assert.match(opening,/losing market share in rural districts/i);assert.doesNotMatch(opening,/customer trust|lost sales/i);
});


test('illustrate habit and dominance with separate case decisions instead of an unrelated launch',async()=>{
 const facts='Supervisors rely on habit and dominant voices. Purchasing and operations have stock-outs and delivery delays. They have order records.';
 const output=await caseSegments({mode:'decision',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:460})(async q=>q.includes('habitual choice') ? "One key issue is the reliance on habitual choices and dominant speakers during decision-making meetings. This habitual reliance on past decisions can result in suboptimal choices, as new information or changing market conditions may not be considered. Additionally, dominant speakers in meetings can sway the group’s decision, leading to a lack of diversity in perspectives and potentially biased outcomes. As a hypothetical example, if a dominant speaker pushes for a product launch without sufficient data, it could result in stock-outs or overstocking, which would be a direct consequence of the decision being influenced by a single voice rather than a balanced discussion." : paragraph);
 assert.doesNotMatch(output,/product launch/i);assert.match(output,/habit.*stock/i);assert.match(output,/dominant.*delivery/i);assert.match(output,/hypothetical/i);
});
test('raw input illustrate habit and dominance with separate case decisions instead of an unrelated launch',async()=>{
 const facts='Supervisors rely on habit and dominant voices. Purchasing and operations have stock-outs and delivery delays. They have order records.';
 const output=await caseSegments({mode:'decision',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:460})(async q=>q.includes('habitual choice') ? "In the case of LotusFresh, the management problems are primarily rooted in poor decision-making processes and ineffective communication across departments. One key issue is the reliance on habitual choices and dominant speakers during decision-making meetings. Store supervisors are unsure of what decisions they can make without head office approval, leading to a lack of autonomy and a tendency to follow established practices. This habitual reliance on past decisions can result in suboptimal choices, as new information or changing market conditions may not be considered. Additionally, dominant speakers in meetings can sway the group’s decision, leading to a lack of diversity in perspectives and potentially biased outcomes. For example, if a dominant speaker pushes for a product launch without sufficient data, it could result in stock-outs or overstocking, which would be a direct consequence of the decision being influenced by a single voice rather than a balanced discussion. These issues highlight the need for more structured decision-making processes that encourage independent thinking and reduce the influence of dominant voices. Assumptions here include the idea that habitual choices and dominant speakers are the primary factors affecting decision-making, and that the current system is not designed to mitigate these issues. Proposals for improvement include implementing a more structured decision-making framework that encourages diverse input and reduces the influence of dominant voices." : paragraph);
 assert.doesNotMatch(output,/product launch/i);assert.match(output,/habit.*stock/i);assert.match(output,/dominant.*delivery/i);assert.match(output,/hypothetical/i);
});
test('repairing an unrelated illustration preserves documented evidence and an independent check',async()=>{
 const facts='Supervisors rely on habit and dominant voices. Stores report stock-outs and delivery delays. Six requests were rejected according to the order register.';
 const output=await caseSegments({mode:'decision',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:460})(async q=>q.includes('habitual choice') ? 'The order register records six rejected requests. Habit and dominant speakers can distort decisions. I would compare rejection reasons with the meeting notes before blaming a supervisor. For example, a dominant speaker might rush a product launch.' : paragraph);
 assert.match(output,/six rejected requests/i);assert.match(output,/compare rejection reasons/i);assert.doesNotMatch(output,/product launch/i);assert.match(output,/hypothetical/i);
});
test('retain both consequences at the 99 word decision paragraph allocation',async()=>{
 const facts='Supervisors rely on habit and dominant voices. Purchasing and operations have stock-outs and delivery delays. They have order records.';
 const output=await caseSegments({mode:'decision',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:398})(async q=>q.includes('habitual choice') ? "In the case of LotusFresh, the management problems are primarily rooted in poor decision-making processes and ineffective communication across departments. One key issue is the reliance on habitual choices and dominant speakers during decision-making meetings. Store supervisors are unsure of what decisions they can make without head office approval, leading to a lack of autonomy and a tendency to follow established practices. This habitual reliance on past decisions can result in suboptimal choices, as new information or changing market conditions may not be considered. Additionally, dominant speakers in meetings can sway the group’s decision, leading to a lack of diversity in perspectives and potentially biased outcomes. For example, if a dominant speaker pushes for a product launch without sufficient data, it could result in stock-outs or overstocking, which would be a direct consequence of the decision being influenced by a single voice rather than a balanced discussion. These issues highlight the need for more structured decision-making processes that encourage independent thinking and reduce the influence of dominant voices. Assumptions here include the idea that habitual choices and dominant speakers are the primary factors affecting decision-making, and that the current system is not designed to mitigate these issues. Proposals for improvement include implementing a more structured decision-making framework that encourages diverse input and reduces the influence of dominant voices." : paragraph);
 const section=output.split('\n\n').find(p=>/habit/i.test(p))??'';
 assert.match(section,/habit[^.]*order[^.]*empty/i);assert.match(section,/dominant[^.]*delivery[^.]*delay/i);assert.match(section,/hypothetical/i);
});
test('distinguish a risk of losing customers from a documented prior loss',async()=>{
 for(const priorLoss of [false,true]){
 const facts='Supervisors report stock-outs, complaints and delivery delays. Experienced staff have resigned because of overwork.'+(priorLoss?' The company has already lost customers.':'');
 const output=await caseSegments({mode:'cycle',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:460})(async()=> 'Management involves allocating staff and checking results. Emergency transfers of staff to address stock-outs can displace other work, exhaust resources, and lead to further customer loss. An alternative is to check orders before promising delivery.');
 assert.match(output,/displace other work/);assert.equal(/further customer loss/i.test(output),priorLoss);assert.match(output,/customer loss|customers to leave/i);
 }
});
test('power evaluation ties excess reliance to actual compliance evidence, never to the assignment question alone',async()=>{
 const draft='As a manager, the supervisor would allocate work during handover. As a leader, the supervisor would demonstrate a safe handover. Positional authority lets a supervisor assign work. Personal power depends on trust. The supervisor must retain authority to stop unsafe work.';
 const scenarios=['Managers use formal position power more than personal power; staff follow instructions, but trust and motivation are weak.', 'Managers rely more on formal authority than on personal power. Employees comply but trust is low.', 'Managers use personal power more than formal authority. Staff feel heard and trust is high.', 'Discuss whether managers overuse positional power. Staff feel ignored.'];
 for(const [i,source] of scenarios.entries()){
 const body=await caseSegments({mode:'leadership',facts:source+' Store supervisors make decisions.',terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:400})(async q=>q.includes('contrasting sentences')?draft:'Supervisors should invite feedback at the weekly meeting.');
 assert.match(body,/stop unsafe work/);
 if(i<2){assert.match(body,/overus\w* (?:formal |position)|(?:positional|formal|position) (?:power|authority) is overused/i);assert.match(body,/personal power is underused/i);assert.match(body,/comply|follow instructions/i);}
 else assert.doesNotMatch(body,/overuse|underused/i);
 }
});
test('remove a redundant emergency transfer explanation without discarding a separate operational effect',async()=>{
 const facts='Stock-outs are common. Complaints have risen.';
 const body=await caseSegments({mode:'cycle',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:460})(async()=> 'Management involves coordinating staff. Additionally, emergency transfers of staff to address stock-outs can displace other work, exhaust resources, and lead to further customer loss. Emergency transfers of staff to address stock-outs can disrupt other tasks and lead to resource exhaustion. Emergency transfers of staff to address stock-outs can leave the night shift without first aid cover.');
 assert.match(body,/displace other work/);assert.match(body,/first aid cover/);assert.doesNotMatch(body,/resource exhaustion/);
});
test('stock transfers use existing teams and preserve explicit logistics responsibilities',async()=>{
 const draft='I propose a stock transfer rule. Supervisors must verify spare stock before approving transfers. Purchasing would check the availability of stock, the logistics team would handle the physical movement of goods, and customer service would be notified to update inventory levels. Operations should stop transfers if the sending store runs short.';
 for(const known of [false,true]){
 const facts='Departments include operations, purchasing, finance and customer service. Stores report stock-outs and delivery delays.'+(known?' The logistics team handles shipments.':'');
 const body=await caseSegments({mode:'decision',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:460})(async q=>/stock transfer/i.test(q)?draft:paragraph);
 assert.match(body,/verify spare stock/);assert.match(body,/sending store/);assert.match(body,/purchasing would check/i);
 assert.equal(/logistics team/i.test(body),known);
 if(!known){assert.match(body,/operations would .*record/i);assert.match(body,/customer service would .*customer/i);}
 }
});
test('explain why a published mission cannot guide a choice without inventing lost trust or sales',async()=>{
 const facts='There is a mission statement on the website, but employees cannot explain the real direction for growth. Purchasing and operations have unlinked targets. Complaints, delivery delays and stock-outs affect service.';
 const result=await caseSegments({mode:'planning',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'One SMART row for complaints, one for delivery delays.',words:370})(async q=>{
 if(q.includes('targetPercent'))return JSON.stringify({targetPercent:5,minutesPerShift:8,departmentAction:'Check each complaint for a recurring problem',teamAction:'Check one order per shift before release'});
 if(q.includes('disconnected targets'))return "Despite a published mission statement, Harbour’s employees lack clear direction because the mission is not effectively translated into actionable goals. The company’s mission is vague and not aligned with the operational needs of the organization. The disconnected targets across departments result in confusion and inefficiency, as each team operates in isolation. A revised mission of “dependable service” would focus on customer satisfaction and operational reliability, which are critical for maintaining trust and loyalty. A vision for future growth should emphasize sustainable expansion, not rapid growth, to ensure the company can meet current demand before expanding. A value of admitting a shortage would encourage transparency and accountability, helping staff recognize the importance of meeting current orders. Deferring expansion until current orders are reliable is a strategic choice to avoid overextending resources, but it risks losing market share in rural districts if not managed carefully. Assumptions: The revised mission and vision are aligned with customer needs and operational feasibility. The strategic choice to defer expansion is based on resource constraints and the need for stability.";
 return paragraph;
 });
 const opening=result.split('\n')[0];assert.match(opening,/losing market share in rural districts/i);assert.doesNotMatch(opening,/customer trust|lost sales/i);
 assert.match(result,/published mission|website/i);assert.match(result,/conflict|prioriti[sz]e|which promise/i);
});



test('coaching develops employee skill with feedback instead of only modelling supervisor conduct',async()=>{
 const draft='My second action is weekly coaching on active listening. Career prospects may affect retention by providing employees with a sense of future growth and development, which can reduce turnover. HR would check turnover and workload monthly. If the practice needs revision, it would be based on feedback from staff and data on workload and retention. If there is no cover without overtime, coaching would be postponed.';
 const r=await caseSegments({mode:'leadership',facts:'Employees feel ignored and not developed. Customer complaints recur.',terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:398})(async q=>q.includes('protected practice')?draft:paragraph);
 assert.match(r,/employee (?:would|should) (?:practice|practise|restate|summari[sz]e)/i);assert.match(r,/next session/i);assert.match(r,/turnover/i);assert.match(r,/reschedule/i);
 const protectedTime=await caseSegments({mode:'leadership',facts:'Employees leave because of overwork. Staff distrust their supervisors.',terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:398})(async q=>q.includes('protected practice')?draft:paragraph);
 assert.match(protectedTime,/supervisor.*cover urgent work/i);
 assert.match(protectedTime,/willing to participate/i);
 assert.match(r,/if workload rises.*shorten.*next month/i);
});
test('the leadership proposal links a shared goal to a safe shift decision only when the case supports it',async()=>{
 const draft='I propose transformational leadership because staff feel ignored. Transformational leadership emphasizes creating a shared vision and helping employees commit to change. For example, a weekly meeting could be introduced where staff challenge an unsafe workload, and the supervisor reallocates tasks to ensure a balanced workload. Reporting the outcome back to the staff builds trust.';
 for(const relevant of [false,true]){
 const facts='Staff feel ignored and overworked.'+(relevant?' Stores report delivery delays and repeated customer complaints.':'');
 const r=await caseSegments({mode:'leadership',facts,terms:['Concept source: Course, Transformational leadership. Definition: A shared direction.'],rules:'',intro:'',guidance:'',prior:'',links:'',words:400})(async q=>q.includes('unsafe workload')?draft:paragraph);
 assert.equal(/on.time deliver|deliver on time/i.test(r),relevant);assert.match(r,/weekly meeting/i);assert.match(r,/unsafe workload/i);assert.match(r,/reallocates/i);
 }
});
test('retain the mission, vision and observable value across singular and plural shortage wording',async()=>{
 const draft="Despite a published mission statement, the retailer’s employees lack clear direction because the mission is not effectively translated into actionable goals. The company’s mission is vague and not fully understood by staff, leading to disconnected targets that do not align with the overall strategy. To address this, a new mission of \"dependable service\" could be proposed, emphasizing reliability and customer satisfaction. This mission would align with the company’s core values and provide a clear framework for employees. A vision for future growth could focus on sustainable expansion, while a value of admitting shortages would encourage transparency and accountability. However, deferring expansion until current orders are reliable is a strategic choice to ensure stability, but it risks losing market share and customer trust. Assumptions include the belief that a clear mission and vision will improve employee engagement and alignment with company goals.";
 for(const text of [draft,draft.replace('admitting shortages','admitting a shortage')]){
 const facts='There is a mission statement on the website, but employees cannot explain the real direction for growth. Purchasing and operations have unlinked targets. Complaints, delivery delays and stock-outs affect service.';
 const r=await caseSegments({mode:'planning',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'One SMART row for complaints, one for delivery delays.',words:370})(async q=>{
 if(q.includes('targetPercent'))return JSON.stringify({targetPercent:5,minutesPerShift:8,departmentAction:'Check each complaint for a recurring problem',teamAction:'Check one order per shift before release'});
 if(q.includes('disconnected targets'))return text;
 return paragraph;
 });
 assert.match(r,/dependable service/i);assert.match(r,/vision of growth|vision for future growth/i);assert.match(r,/honesty|transparency/i);assert.match(r,/shortage/i);assert.match(r,/market share and customer trust/i);
 }
});
test('preserve actual future options and opportunity cost before unsupported alignment claims',async()=>{
 const draft="Despite a published mission statement, the retailer’s employees lack clear direction because the mission is not effectively translated into actionable goals. The company’s mission is vague and not fully understood by staff, leading to disconnected targets that do not align with the overall strategy. To address this, a new mission of “dependable service” can be proposed, emphasizing reliability and customer satisfaction. This mission would guide all departments, ensuring that each team’s goals support the company’s overall direction. A vision for future growth could focus on expanding product lines or entering new markets, but this should be deferred until current orders are reliable. By prioritizing stability, the company can avoid overextending resources and maintain quality, though this may mean missing opportunities for growth. Assumptions: The new mission and vision are aligned with the company’s core values. Proposals: Implementing the new mission and vision, and deferring expansion until current orders are reliable.";
 for(const text of [draft,draft.replace('missing opportunities','losing opportunities')]){
 const facts='There is a mission statement on the website, but employees cannot explain the real direction for growth. Purchasing and operations have unlinked targets. Complaints, delivery delays and stock-outs affect service.';
 const r=await caseSegments({mode:'planning',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'One SMART row for complaints, one for delivery delays.',words:370})(async q=>{
 if(q.includes('targetPercent'))return JSON.stringify({targetPercent:5,minutesPerShift:8,departmentAction:'Check each complaint for a recurring problem',teamAction:'Check one order per shift before release'});
 if(q.includes('disconnected targets'))return text;
 return paragraph;
 });
 assert.match(r,/dependable service/i);assert.match(r,/vision of growth|vision for future growth/i);assert.match(r,/honesty|transparency/i);assert.match(r,/shortage/i);assert.match(r,/product lines/i);assert.match(r,/new markets/i);assert.match(r,/reserve stock for confirmed orders before accepting new ones/i);assert.match(r,/opportunities for growth/i);assert.doesNotMatch(r,/aligned with the company/i);
 assert.match(r,/customers can rely on the quantities and delivery dates we promise/i);
 assert.match(r,/even if that costs us a sale/i);
 }
});

test('conducting the count is not leading when a minimum inventory rule replaces feedback',async()=>{
 const facts='Purchasing and operations report stock-outs and delivery delays.';
 const body=await caseSegments({mode:'cycle',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:300})(async q=>{
 if(q.includes('"organising"'))return JSON.stringify({planning:'Operations should check stock before promising an order.',organising:'Purchasing should name a counter.',leading:'The store supervisor should conduct the stock check in collaboration with the inventory team to ensure accuracy and compliance with new procedures.',controlling:'If the stock check reveals a mismatch between inventory and order requirements, the purchasing rule should be revised to require a minimum stock level before placing an order.'});
 if(q.includes('"coaching"'))return JSON.stringify({coaching:'Supervisors would invite staff to challenge unsafe promises.',correction:'If a shortage recurs, purchasing would weigh spoilage costs before ordering.'});
 return paragraph;
 });
 assert.match(body,/invite staff to challenge/);assert.match(body,/physical count/);assert.match(body,/next order/);assert.doesNotMatch(body,/require a minimum stock level/);
});
test('two unusable rewrites still require staff voice when a minimum inventory rule replaces feedback',async()=>{
 const facts='Purchasing and operations report stock-outs and delivery delays.';
 const body=await caseSegments({mode:'cycle',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:300})(async q=>{
 if(q.includes('"organising"'))return JSON.stringify({planning:'Operations should check stock before promising an order.',organising:'Purchasing should name a counter.',leading:'The store supervisor should conduct the stock check in collaboration with the inventory team to ensure accuracy and compliance with new procedures.',controlling:'If the stock check reveals a mismatch between inventory and order requirements, the purchasing rule should be revised to require a minimum stock level before placing an order.'});
 if(q.includes('"coaching"') || q.includes('"staffVoice"')) return '{}';
 return paragraph;
 });
 assert.match(body,/invite staff to challenge/);assert.match(body,/physical count/);assert.match(body,/next order/);assert.doesNotMatch(body,/require a minimum stock level/);
});

test('name the planned service measures without importing a deadline or overriding a specific standard',async()=>{
 const {alignServiceStandard}=await import('../../src/lib/dispatchRoom/caseSegments');
 const generic='The CEO sets the standard for performance improvement goals.';
 const plan='Complaints: proposed 4% reduction by day 60. Delivery delays: proposed 6% reduction by day 60.';
 const measures='Customer service and operations measure complaint rates and delivery delays.';
 const result=alignServiceStandard(generic,measures,plan);
 assert.match(result,/complaint and delivery delay targets in the planning table/i);
 assert.doesNotMatch(result,/90|5%|approved/);
 for(const other of ['','Complaints only','Stockouts and turnover','The plan has no delivery delays or complaints.'])assert.equal(alignServiceStandard(generic,measures,other),generic);
 const specific='The CEO sets the standard for performance improvement goals at 3%.';
 assert.equal(alignServiceStandard(specific,measures,plan),specific);
 assert.equal(alignServiceStandard(generic,'Check weekly spending.',plan),generic);
});

test('read each SMART measure and target from neighbouring cells without borrowing a target from another column',async()=>{
 const {alignServiceStandard}=await import('../../src/lib/dispatchRoom/caseSegments');
 const standard='The CEO sets the standard for performance improvement goals.';
 const check=(plan:string)=>alignServiceStandard(standard,'Measure complaint rates and delivery delays.',plan);
 const row='| Reduce complaints rate ((orders with complaints / completed orders) x 100).|Proposed 4% relative reduction by day 60.|Time pilot.|';
 const other='| Reduce delivery delays rate ((late orders / orders due) x 100).|Proposed 6% relative reduction by day 60.|Time pilot.|';
 assert.match(check(row+'\n'+other),/complaint and delivery delay targets/);
 for(const bad of [row,other,row+'\n'+other.replace('6%','0%'),row+'\n'+other.replace('|Proposed','|Pending|Proposed'),row+'\n'+other.replace('delivery delays','complaints')])assert.equal(check(bad),standard);
});

test('withdrawn service proposals cannot become the control standard',async()=>{
 const {alignServiceStandard}=await import('../../src/lib/dispatchRoom/caseSegments');
 const standard='The CEO sets the standard for performance improvement goals.';
 const check=(note:string)=>alignServiceStandard(standard,'Measure complaint rates and delivery delays.',`| Reduce complaints rate | Proposed 5% relative reduction by day 90. | Check capacity |\n| Reduce delivery delays rate | Proposed 5% relative reduction by day 90. | ${note} |`);
 for(const note of ['Target withdrawn','Proposal rejected','Do not use this target','Superseded by revised schedule'])assert.equal(check(note),standard,note);
 assert.match(check('Check capacity'),/planning table/);
});

test('link a proposed expansion decision to both live service targets without inventing a deadline',async()=>{
 const {linkGrowthDecision}=await import('../../src/lib/dispatchRoom/caseSegments');
 const plan='| Reduce complaints rate | Proposed 4% relative reduction by day 60. | Check capacity |\n| Reduce delivery delays rate | Proposed 6% relative reduction by day 60. | Check capacity |';
 const body='I propose a mission of dependable service. Waiting until current orders are reliable could mean missing opportunities for growth.\n\nStrategic planning: Directors should defer expansion until service quality improves to align with the company’s mission and ensure sustainable growth.';
 const revised=linkGrowthDecision(body,plan);
 assert.match(revised,/both service targets/);assert.match(revised,/day 60/);assert.doesNotMatch(revised,/day 90|5%/);
 assert.equal(linkGrowthDecision(revised,plan),revised);
 for(const invalid of [plan.split('\n')[0],plan.replace('day 60','day 45'),plan.replace('Check capacity','Target withdrawn')])assert.equal(linkGrowthDecision(body,invalid),body);
});

test('connect a proposed service mission to growth only when the plan supports it',async()=>{
 const {linkGrowthDecision}=await import('../../src/lib/dispatchRoom/caseSegments');
 const plan='| Reduce complaints rate | Proposed 3% relative reduction by day 45. |\n| Reduce delivery delays rate | Proposed 7% relative reduction by day 45. |';
 for(const mission of ['I propose a mission of dependable service.', 'We recommend a mission of reliable service.']){
  const body=mission+' Our vision is to enter new markets. Waiting until current orders are reliable could mean losing sales.';
  const revised=linkGrowthDecision(body,plan);
  assert.match(revised,/delivery promises.*grow/i);assert.match(revised,/losing sales/);assert.equal(linkGrowthDecision(revised,plan),revised);
  assert.equal(linkGrowthDecision(body,plan.replace('day 45','day 90')),body);
  assert.equal(linkGrowthDecision(mission+' We will close all stores.',plan),mission+' We will close all stores.');
 }
 const original='Our published mission is reliable service. Our vision is to enter new markets.';
 assert.equal(linkGrowthDecision(original,plan),original);
});

test('explain how expansion could consume delivery capacity before recommending a pilot',async()=>{
 const {linkGrowthDecision}=await import('../../src/lib/dispatchRoom/caseSegments');
 const plan='| Reduce complaints rate | Proposed 3% relative reduction by day 45. |\n| Reduce delivery delays rate | Proposed 7% relative reduction by day 45. |';
 for (const vision of ['My vision for future growth includes expanding product lines or entering new markets.', 'Our vision is to enter new markets.']) {
  const body='I propose a mission of dependable service. '+vision+' Waiting until current orders are reliable could mean losing sales.';
  const out=linkGrowthDecision(body,plan);
  assert.ok(out.includes(vision));assert.match(out,/delivery slots|delivery capacity/i);assert.match(out,/trial|pilot/i);assert.match(out,/existing orders|current orders/);assert.match(out,/losing sales/);
  assert.equal(linkGrowthDecision(out,plan),out);
  assert.equal(linkGrowthDecision(body,plan.replace('day 45','day 90')),body);
 }
});

test('first draft links the four management functions and traces the cost to a second location',async()=>{
 const draft=caseSegments({mode:'cycle',words:320,terms:['Management','Planning','Organising','Leading','Controlling'],facts:'Two stores report stock-outs and delivery delays. Purchasing and operations share stock.',rules:'',guidance:'Define management and explain the consequences of reactive management.',links:'',prior:'',intro:''});
 const prompts:string[]=[];
 await draft(async q=>{prompts.push(q);return 'Management involves coordinating people and resources to reach a goal. Repeated emergency transfers can displace other work and exhaust staff.';});
 assert.match(prompts[0],/planning.*organi[sz]ing.*leading.*controlling.*next plan/i);
 assert.match(prompts[0],/sending (store|location)/i);
 assert.match(prompts[0],/hypothetical/i);
});

test('cycle output retains the feedback loop when the writer only defines resources',async()=>{
 const draft=caseSegments({mode:'cycle',words:320,terms:['Management','Planning','Organising','Leading','Controlling'],facts:'Two stores report stock-outs and delivery delays. Purchasing and operations share stock.',rules:'',guidance:'Define management and explain the consequences of reactive management.',links:'',prior:'',intro:''});
 const text=await draft(async q=>q.includes('"organising"')?JSON.stringify({planning:'Managers set a dispatch goal.',organising:'A supervisor allocates a counter.',leading:'Managers invite staff to flag problems.',controlling:'If a count differs, revise the next plan.'}):'Management involves balancing resources to achieve organizational goals. Emergency transfers can displace other work and exhaust staff. Repeated transfers can hide forecasting errors.');
 assert.match(text.split('\n')[0],/planning.*organi[sz]ing.*leading.*controlling.*next plan/i);
 assert.match(text,/forecasting errors/);
});
test('retain the definition and reactive harm under a constrained section budget',async()=>{
 const draft=caseSegments({mode:'cycle',words:260,terms:['Management','Planning','Organising','Leading','Controlling'],facts:'Two stores report stock-outs and delivery delays. Purchasing and operations share stock.',rules:'',guidance:'Define management and explain the consequences of reactive management.',links:'',prior:'',intro:''});
 const text=await draft(async q=>q.includes('"organising"')?JSON.stringify({planning:'Managers set a dispatch goal.',organising:'A supervisor allocates a counter.',leading:'Managers invite staff to flag problems.',controlling:'If a count differs, revise the next plan.'}):"Management involves balancing resources—people, time, money, and information—to achieve organizational goals. In handling a recurring service problem like stock-outs, there is a trade-off between immediate fixes and long-term sustainability. Effectiveness means filling the promised order. Efficiency also requires limiting waste, so holding more perishable stock could solve one problem while creating another. Immediate fixes, such as emergency transfers, may resolve a specific issue but can disrupt other operations, exhaust staff, and lead to lost customers. Staff already cite overwork when leaving. Repeated firefighting could drive away experienced staff, leaving fewer people to spot the next shortage. The results of these processes inform future plans, but if not managed properly, repeated transfers can hide forecasting errors, leading to more frequent stock-outs as the organization grows.");
 assert.match(text,/compare promised quantities with stock before accepting orders/i);
 assert.match(text.split('\n')[0],/planning.*organi[sz]ing.*leading.*controlling.*next plan/i);
 assert.match(text,/exhaust staff/);
 assert.match(text,/planning sets a target.*organising assigns.*leading helps.*controlling compares.*next plan/i);
 assert.doesNotMatch(text,/and cost customers\./);
});

test('a later reference to planning alone does not complete a resource definition',async()=>{
 const draft=caseSegments({mode:'cycle',words:320,terms:['Management','Planning','Organising','Leading','Controlling'],facts:'Stores report stock-outs and delivery delays.',rules:'',guidance:'Define management.',links:'',prior:'',intro:''});
 const text=await draft(async()=> 'Management involves balancing resources to achieve organizational goals. Poor planning can leave a store short.');
 assert.match(text.split('.')[0],/planning.*organising.*leading.*controlling.*next plan/);
});

test('a duplicate list cannot crowd out the reason that repeated transfers conceal errors',async()=>{
 const draft=caseSegments({mode:'cycle',words:280,terms:['Management','Planning','Organising','Leading','Controlling'],facts:'Stores report stock-outs and delivery delays.',rules:'',guidance:'Define management.',links:'',prior:'',intro:''});
 const text=await draft(async()=> 'Management involves balancing resources to achieve organizational goals. Planning, organizing, leading, and controlling are interdependent processes that use resources to achieve a goal. Repeated transfers can hide forecasting errors.');
 assert.match(text,/forecasting errors/);
 assert.match(text,/next plan/);
 assert.doesNotMatch(text,/interdependent processes/);
});

test('preserve an example and recurrent cause before a generic trade-off summary',async()=>{
 const draft=caseSegments({mode:'cycle',words:240,terms:['Management','Planning','Organising','Leading','Controlling'],facts:'Stores report stock-outs and delivery delays. Staff resign because of overwork.',rules:'',guidance:'Define management and discuss reactive decisions.',links:'',prior:'',intro:''});
 const first='Management involves balancing resources to achieve organizational goals. In handling a recurring service problem like stock-outs, there is a trade-off between immediate fixes and long-term sustainability. Immediate fixes, such as emergency transfers, may resolve a specific issue but can disrupt other operations, exhaust staff, and lead to lost customers. For example, if a store fills one order urgently, it may not have enough inventory for a promised order, causing a stock-out. Repeated transfers can hide forecasting errors and cause the next shortage.';
 let calls=0;
 const text=await draft(async()=>calls++===0?first:'A supervisor should check supplies before a sale.');
 const p=text.split('\n')[0];
 assert.match(p,/forecasting errors/);assert.match(p,/For example/);assert.match(p,/exhaust staff/);assert.match(p,/next plan/);
});

test('retain a longer example and recurrent cause before a generic trade-off summary',async()=>{
 const draft=caseSegments({mode:'cycle',words:240,terms:['Management','Planning','Organising','Leading','Controlling'],facts:'Stores report stock-outs and delivery delays. Staff resign because of overwork.',rules:'',guidance:'Define management and discuss reactive decisions.',links:'',prior:'',intro:''});
 const first='Management involves balancing resources to achieve organizational goals. In handling a recurring service problem like stock-outs, there is a trade-off between immediate fixes and long-term sustainability. Immediate fixes, such as emergency transfers, may resolve a specific issue but can disrupt other operations, exhaust staff, and lead to lost customers. For example, if a store fills one order urgently, it may not have enough inventory for a promised order, causing a stock-out. The results of these processes inform future plans, but if not managed properly, repeated transfers can hide forecasting errors, leading to more frequent stock-outs as the organization grows.';
 let calls=0;
 const text=await draft(async()=>calls++===0?first:'A supervisor should check supplies before a sale.');
 const p=text.split('\n')[0];
 assert.match(p,/forecasting errors/);assert.match(p,/For example/);assert.match(p,/exhaust staff/);assert.match(p,/next plan/);
});

test('distinguish bad records from a demand shortfall before increasing purchases',async()=>{
 const plan={...controlPlan,mode:'cycle' as const,facts:'Stores face stock-outs and delivery delays. Purchasing and operations share the stock record. Staff resign because of overwork.',terms:['Management','Planning','Organising','Leading','Controlling']};
 const text=await caseSegments(plan)(async q=>q.includes('"planning"')?JSON.stringify({planning:'The head of operations should plan a stock check before accepting an order to ensure inventory levels are sufficient to meet demand.',organising:'Purchasing should organize a team to check the stock.',leading:'The supervisor leads the stock check process.',controlling:'If stock is insufficient, purchasing should require a higher safety stock level.'}):q.includes('Return JSON')||q.includes('"coaching"')?'{}':'Managers plan stock checks to minimise waste.');
 assert.match(text,/recount|count again/i);assert.match(text,/correct.*record/i);assert.match(text,/spoilage/i);
});

test('weekly workload action explains motivation and retention without inventing resignations',async()=>{
 const draft='I propose transformational leadership because technicians feel ignored. At the weekly meeting staff challenge an unsafe workload and the supervisor reallocates tasks. Reporting the outcome back to the staff builds trust.';
 for(const facts of ['Technicians feel ignored and overworked. Several resigned because of overwork.','Technicians feel ignored and overworked.']){
 const r=await caseSegments({mode:'leadership',facts,terms:['Concept source: Course, Transformational leadership. Definition: A shared direction.'],rules:'',intro:'',guidance:'',prior:'',links:'',words:410})(async q=>q.includes('unsafe workload')?draft:paragraph);
 assert.match(r,/motivat.*rais/i);assert.match(r,/reason to stay/i);assert.doesNotMatch(r,/resigned|delivery promise/i);
 }
});

test('a crowded workload paragraph retains causal evidence over generic praise',async()=>{
 const draft='I propose transformational leadership because technicians feel ignored and their trust and motivation are low. Transformational leadership emphasizes creating a shared vision and helping employees commit to change. For example, a weekly meeting could be introduced where staff challenge an unsafe workload, and the supervisor reallocates tasks to ensure a balanced workload. This approach not only helps in managing workloads but also builds trust through transparency and accountability. Reporting the outcome back to the staff reinforces their role in the company’s success and allows for continuous feedback, which is crucial for maintaining trust and motivation.';
 const r=await caseSegments({mode:'leadership',facts:'Technicians feel ignored and overworked. Customers report delivery delays.',terms:['Concept source: Course, Transformational leadership. Definition: A shared direction.'],rules:'',intro:'',guidance:'',prior:'',links:'',words:400})(async q=>q.includes('unsafe workload')?draft:paragraph);
 assert.match(r,/reason to stay/);assert.doesNotMatch(r,/transparency and accountability|reinforces their role/);assert.match(r,/weekly meeting/);
});

test('a proposed handover illustrates leadership without turning the proposal into observed behaviour',async()=>{
 const facts='Managers use formal position power more than personal power. Staff follow instructions, but trust and motivation are weak. Workers feel ignored and overworked.';
 const terms=['Concept source: Course, Referent. Definition: Influence based on identification.'];
 for(const example of ['The shift handover example shows that managers are relying on formal authority to ensure that tasks are completed, but this approach is not building trust or motivation.', 'This handover example proves that supervisors rely on formal authority.']){
 const draft=`As a manager, the supervisor would rely on formal authority to ensure that tasks are completed efficiently. As a leader, the same supervisor would focus on building trust and fostering a sense of shared purpose. ${example} This would require a change in management approach. Formal authority remains essential if a safety issue arises.`;
 const body=await caseSegments({...controlPlan,mode:'leadership',facts,terms})(async q=>q.includes('contrasting sentences')?draft:'Supervisors should invite feedback at the weekly meeting.');
 assert.doesNotMatch(body,/example (shows|proves)|require a change in management approach/i);
 assert.match(body,/management.*leadership/i);assert.match(body,/safety issue/);assert.match(body,/As a manager/i);assert.match(body,/As a leader/i);
 }
});

test('explain the time cost of escalation in a growing retail network',async()=>{
 const {caseSegments}=await import('../../src/lib/dispatchRoom/caseSegments');
 const plan={...controlPlan,facts:controlPlan.facts+' The company grew from 3 stores to 17 stores in two years. It has about 230 employees, three management levels and five departments.'};
 const body=await caseSegments(plan)(async q=>q.includes('"suitability"')?JSON.stringify({suitability:'The improvements align with the need for better systems.',risk:'The proposal may cause disruption.',safeguard:'Implement the changes gradually.',benefit:'The improvements could enhance efficiency.',stop:'Pause if either target is missed.'}):controlReply(q));
 assert.match(body,/3 (?:stores )?to 17 stores/);assert.match(body,/pilot/i);assert.match(body,/230 employees/);assert.match(body,/compare.*stores/i);assert.match(body,/workload|overtime/i);assert.doesNotMatch(body,/22 stores|420 employees/);
 assert.match(body,/waiting for head office.*delay/i);
 assert.match(body,/one store.*workload/i);assert.equal(body.match(/17 stores/g)?.length,1);assert.match(body,/before expanding across the network/);
});

test('control table explains the signal and limitations behind each decision',async()=>{
 const body=await caseSegments({...controlPlan,links:controlPlan.links.replace('stock-outs','delivery delays'),facts:controlPlan.facts.replace('stock-outs','delivery delays')})(async q=>(await controlReply(q)).replaceAll('stock-outs','delivery delays'));
 assert.match(body,/complaints\s*\|[^\n]*reported service failures/i);
 for(const [label,why] of [['delivery delays','missed promises'],['staff turnover','experience'],['budget variance','spending pressure']]){
  const row=body.split('\n').find(line=>line.trim().startsWith('| '+label+'|'));
  assert.ok(row?.includes(why),row ?? label);
 }
});

test('reject invented percentage triggers in the pilot stop rule',async()=>{
 const body=await caseSegments(controlPlan)(async q=>q.includes('"suitability"')?JSON.stringify({...controlDefence,stop:'If the budget variance exceeds 10% or staff turnover increases by more than 5%, the proposal should be revised.'}):controlReply(q));
 assert.doesNotMatch(body,/10%|more than 5%/);assert.match(body,/Pause expansion if either service target/i);
});

test('connect vague quarterly improvement to a stock reconciliation and a release decision',async()=>{
 const facts='There is a mission statement on the website, but employees cannot explain the real direction for growth. Purchasing and operations have unlinked targets. Complaints, delivery delays and stock-outs affect service.';
 const r=await caseSegments({mode:'planning',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'One SMART row for complaints, one for delivery delays.',words:370})(async q=>{
 if(q.includes('targetPercent'))return JSON.stringify({targetPercent:5,minutesPerShift:8,departmentAction:'Check each complaint for a recurring problem',teamAction:'Check one order per shift before release'});
 if(q.includes('Strategic planning'))return 'Strategic planning: Directors should defer expansion until service improves. Tactical planning: Purchasing and operations should allocate time this quarter to implement process improvements that enhance efficiency and reduce stockouts. Operational planning: A supervisor checks a specific item before the next commitment to ensure inventory accuracy and prevent delivery delays.';
 return paragraph;
 });
 assert.match(r,/this quarter.*physical counts/i);assert.match(r,/withhold confirmation/i);assert.doesNotMatch(r,/implement process improvements/i);
});

test('retain concrete allocation details even if the sentence also mentions streamlining',async()=>{
 const facts='Staff cannot explain the mission. Department targets are not connected. Poor communication between purchasing, customer service and operations causes complaints, delivery delays and stock-outs.';
 const write=caseSegments({mode:'planning',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'One SMART row for complaints, one for delivery delays.',words:390});
 const output=await write(async q=>{
 if(q.includes('targetPercent'))return JSON.stringify({targetPercent:5,minutesPerShift:8,departmentAction:'Check each complaint for a recurring problem',teamAction:'Check one order per shift before release'});
 if(q.includes('Strategic planning'))return 'Strategic planning: Directors should defer expansion until service improves. Tactical planning: Purchasing and operations should streamline processes by comparing signed dispatch logs with warehouse counts each Friday this quarter. Operational planning: A supervisor checks a specific item before the next commitment.';
 return paragraph;
 });
 assert.match(output,/signed dispatch logs with warehouse counts each Friday this quarter/i);
});

test('order-share labels still bind growth decisions to the deadline for both goals', async () => {
 const {linkGrowthDecision}=await import('../../src/lib/dispatchRoom/caseSegments');
 const plan='| Reduce share of orders with complaints ((orders with complaints / completed orders) x 100). | Proposed 3% relative reduction by day 45. |\n| Reduce share of orders with delivery delays ((late / due) x 100). | Proposed 7% relative reduction by day 45. |';
 const body="Directors should defer expansion until service quality improves to align with the company's mission and ensure sustainable growth.";
 assert.match(linkGrowthDecision(body,plan),/day 45.*both complaint and delivery delay rates/i);
 assert.equal(linkGrowthDecision(body,plan.replace('day 45','day 40')),body);
});

test('a second mission proposal must not crowd out vision, values and the cost of waiting',async()=>{
 const facts='Elm has a mission statement on the website. Purchasing and operations have unlinked targets. Complaints, delivery delays and stock-outs affect service.';
 const result=await caseSegments({mode:'planning',facts,terms:[],rules:'',intro:'',guidance:'',prior:'',links:'One SMART row for complaints, one for delivery delays.',words:390})(async q=>{
 if(q.includes('targetPercent'))return JSON.stringify({targetPercent:5,minutesPerShift:8,departmentAction:'Check each complaint for a recurring problem',teamAction:'Check one order per shift before release'});
 if(q.includes('disconnected targets'))return 'Despite a published mission statement, Elm’s employees lack clear direction because the mission is not effectively translated into actionable goals. The company’s mission is vague and not aligned with the operational needs of the organization. Each department has its own targets, but these are not connected to a unified strategy, leading to confusion and inefficiency. This disconnect results in poor communication between departments, which in turn causes stock-outs, delivery delays, and repeated customer complaints. To address this, a mission of dependable service should be adopted, emphasizing reliability and customer satisfaction. A vision for future growth should focus on sustainable expansion, not rapid growth. A value of admitting a shortage can help staff take responsibility and improve transparency. The strategic choice to defer expansion until current orders are reliable is based on the need to ensure operational stability. However, this decision may result in lost opportunities for market expansion.';
 return 'Assumption: supplier reliability could change.';
 });
 assert.equal(result.match(/mission of dependable service/gi)?.length,1,result);
 assert.match(result,/vision/i);assert.match(result,/honest|transparen/i);assert.match(result,/sales|revenue|market share/i);
});

test('bind a vague service condition to both live goals without losing the reason for waiting',async()=>{
 const {linkGrowthDecision}=await import('../../src/lib/dispatchRoom/caseSegments');
 const plan='| Reduce share of orders with complaints | Proposed 3% relative reduction by day 60. |\n| Reduce share of orders with delivery delays | Proposed 7% relative reduction by day 60. |';
 for(const line of ["Strategic planning: Directors should defer expansion until service quality improves to ensure customer satisfaction and reduce the risk of further complaints. Tactical planning: Purchasing and operations should allocate time this quarter to streamline processes and improve inventory management to prevent stock-outs and delivery delays. Operational planning: A supervisor checks a specific item before the next commitment to verify stock levels and ensure orders are fulfilled accurately.","Strategic planning: Directors should defer expansion until service quality improves to ensure customer satisfaction and reduce the risk of further complaints.", "Strategic planning: Directors should defer expansion until service quality improves to protect repeat business."]){
 const revised=linkGrowthDecision(line,plan);
 assert.match(revised,/day 60.*complaint.*delivery delay/i);
 assert.ok(revised.endsWith(line.split('improves')[1]));
 assert.equal(linkGrowthDecision(revised,plan),revised);
 assert.equal(linkGrowthDecision(line,plan.replace('day 60','day 61')),line);
 }
});

test('explain why a rollout can fail despite better rates and how to retest without inventing spending data', async()=>{
 const facts=controlPlan.facts+' It grew from 3 stores to 17 stores. It has about 230 employees and three management levels.';
 const result=await caseSegments({...controlPlan,facts})(async q=>q.includes('"suitability"')?'{}':controlReply(q));
 assert.match(result,/overtime.*(?:cover|shifts)|shifts.*overtime/i);
 assert.match(result,/overspending.*(?:fund|budget)|budget.*(?:unfunded|replicate)/i);
 assert.match(result,/complaint.*train.*(?:recurr|repeat|rework)/i);
 assert.match(result,/supervisors.*train.*(?:rehearse|practise).*complaint rate/i);
 assert.doesNotMatch(result,/customer rework/i);
 assert.match(result,/retest|repeat the pilot/i);
 assert.doesNotMatch(result,/22 stores|420 employees/);
});

test('replace repeated generic handover analogies with distinct supervisory decisions',async()=>{
 const text="As a manager, the supervisor would rely on formal authority to ensure that tasks are completed efficiently and that the team follows established procedures. However, as a leader, the same supervisor would focus on building trust and fostering a sense of shared purpose. In this case, the company\u2019s management problems stem from a reliance on formal authority without addressing the need for personal power, leading to low trust and high turnover. The shift handover example illustrates how a manager might enforce procedures, while a leader would create a shared direction and help the team commit to change. The shift handover example demonstrates how a manager might enforce procedures, but a leader would focus on building trust and creating a shared vision. Managers overuse formal authority. Staff comply, yet trust remains weak. Personal power is underused when staff have little reason to speak up.";
 const r=await caseSegments({mode:'leadership',facts:'Staff feel ignored and overworked. Formal power is overused.',terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:450})(async q=>q.includes('As a manager')?text:'Staff should practise coaching during paid shifts.');
 assert.match(r,/assign.*open order/i);assert.match(r,/ask.*unsafe/i);assert.doesNotMatch(r,/shift handover example/i);
});

test('ground abstract authority claims with distinct supervisory decisions',async()=>{
 const text="As a manager, the supervisor would rely on formal authority to ensure that tasks are completed efficiently and that the team follows established procedures. However, as a leader, the same supervisor would focus on building trust and fostering a sense of shared purpose. The key difference lies in the balance between positional authority and personal power. While positional authority is necessary to maintain order and ensure that tasks are completed, personal power\u2014built on trust, respect, and identification with the team\u2019s goals\u2014is essential for long-term motivation and commitment. In this case, the company\u2019s management problems stem from a reliance on formal authority without addressing the need for personal power, leading to low trust and high turnover. Managers overuse formal authority. Staff comply, yet trust remains weak. Personal power is underused when staff have little reason to speak up.";
 const r=await caseSegments({mode:'leadership',facts:'Staff feel ignored and overworked. Formal power is overused.',terms:[],rules:'',intro:'',guidance:'',prior:'',links:'',words:450})(async q=>q.includes('As a manager')?text:'Staff should practise coaching during paid shifts.');
 assert.match(r,/assign.*open order/i);assert.match(r,/ask.*unsafe/i);assert.doesNotMatch(r,/shift handover example/i);
});

test('decision diagnosis distinguishes the primary cause from the dominant decision style',async()=>{
 const plan={...controlPlan,mode:'decision' as const,facts:'Managers often rely on habit or the loudest speaker. The company maintains records of complaints and service times.',words:450};
 const write=async(first:string)=>{const replies=[first,'Habit may crowd out alternative explanations.','A supervisor could propose a pilot.','Ask each participant to submit an alternative.'];return caseSegments(plan)(async()=>replies.shift()||'Review progress next week.');};
 const result=await write('Managers sometimes display nonrational behavior. A counterargument could be that the company may have the capacity to improve its decision-making processes, but the evidence does not support this claim. Assumption: The challenges are primarily due to a lack of clear authority and communication.');
 assert.match(String(result),/predominantly nonrational/i);
 assert.match(String(result),/meeting minutes/i);
 assert.doesNotMatch(String(result),/capacity to improve/i);
 const explicit=await write('Managers are primarily rational because they compare records. Habit may explain some nonrational decisions.');
 assert.doesNotMatch(String(explicit),/predominantly nonrational/i);
});

test('decision synthesis keeps specific contrary evidence and avoids inventing missing counts',async()=>{
 const plan={...controlPlan,mode:'decision' as const,facts:'Managers often rely on habit or the loudest speaker. The company maintains records. In 14 of 20 meetings staff used habit.',words:450};
 const replies=['The case of Northwind highlights significant management challenges related to decision-making and communication within the organization. Some behavior is nonrational. A counterargument could be that experienced staff recognise seasonal demand before records are updated.','Habit may crowd out alternative explanations.','A supervisor could propose a pilot.','Ask each participant to submit an alternative.'];
 const result=await caseSegments(plan)(async()=>replies.shift()||'Review progress next week.');
 assert.match(result,/seasonal demand/i);assert.doesNotMatch(result,/no frequency counts|highlights significant management challenges/i);
});

test('cycle makes the order promise a shared management goal and connects shortage reports to the next order',async()=>{
 const plan={...controlPlan,mode:'cycle' as const,facts:'Stores face stock-outs and delivery delays. Purchasing and operations communicate poorly. Staff leave because of overwork. There are three management levels.',words:420};
 const replies=['Management is the process of using people, time, money, and information to achieve a goal, with a key trade-off being the balance between immediate problem-solving and long-term system stability. For example, if one store fills an order to meet a customer request, it may leave the store short on inventory for a promised order.', '{}', 'The head of operations should initiate a stock check before accepting an order. The purchasing manager should coordinate with the inventory team. The store supervisor should conduct the stock check.','Managers should improve systems.'];
 const body=await caseSegments(plan)(async()=>replies.shift()||'Review the plan.');
 const parts=body.split(/\n\n/);assert.match(parts[0],/management.*(?:operations|purchasing).*promis/i);assert.match(parts[1],/report.*(?:shortage|shortfall|gap).*purchasing/i);
});

test('send each analytical task once per request, preserving the question and evidence',async()=>{
 const requests:string[]=[];
 await caseSegments({...controlPlan,mode:'cycle' as const,facts:'Operations records stock-outs and delivery delays. Purchasing handles transfers.',words:460})(async q=>{requests.push(q);return 'Managers should check supply before accepting an order.'});
 const sample=requests.find(x=>x.includes('Write one analytical paragraph'));assert.ok(sample);
 const instructions=sample.split('\n').map(x=>x.trim()).filter(x=>x.length>90);
 assert.ok(instructions.length>=2);assert.deepEqual(instructions,[...new Set(instructions)]);
});
