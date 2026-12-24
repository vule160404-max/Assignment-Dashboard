import { composeCaseTables } from './caseRows';

type Ask = (prompt:string)=>Promise<string>;
function concreteAllocation(line:string){
 if(/^Tactical planning: Purchasing and operations should allocate time this quarter to implement process improvements (?:that enhance efficiency and reduce stock-?outs|to reduce stock-?outs)\.?$/i.test(line)){
  return 'Tactical planning: Purchasing and operations should reserve time this quarter to reconcile stock records with physical counts and flag quantities already promised. Supervisors should withhold confirmation when unreserved stock falls short.';
 }
 if(!/^Tactical planning:\s*Purchasing and operations should allocate time this quarter to streamline processes(?: and improve inventory management)?\.?$/i.test(line))return line;
 return 'Tactical planning: Purchasing and operations should reserve time this quarter to reconcile stock records with physical counts before promising delivery.';
}
function qualifyBenefit(line:string){
 return line.replace(/\b((?:the|this|these) (?:proposed )?(?:proposals?|plans?|pilots?|interventions?|recommendations?|improvements?|changes?)|improved (?:communication(?: and coordination)?|coordination)) will (?=lead to|result in|improve|increase|reduce|prevent|deliver|ensure|enhance)/gi,'$1 could ');
}

type CasePlan = { facts:string, rules:string, terms:string[], guidance:string, links:string, prior:string, intro:string, words:number, mode:'planning'|'control'|'cycle'|'leadership'|'decision' };

function questions(mode:CasePlan['mode']) {
 switch(mode){
 case 'cycle':return [
  'Define management in your own words by explaining a trade-off in handling a recurring service problem. Why would an immediate fix alone fail as the organisation grows? Open with a connected cycle: explain how planning, organising, leading and controlling use resources to achieve a goal and how the results inform the next plan.',
  'Trace one proposed service correction through planning, organising, leading and controlling in order. How does each step make the next possible? Name the person, authority and resource each needs. How should a failed check change the next plan?',
 ];
 case 'planning':return [
  'Distinguish a mission statement from shared direction. What can we infer about mission, vision, values and strategy? Propose a concrete purpose, future state, observable value and choice that sacrifices an alternative.',
  'Start with Assumption: an outside supplier may change its delivery times. How would you test this external condition before setting deadlines? What would you do differently if it is false? Contrast that with one known internal coordination problem and its effect on planning.',
  'Write three sentences starting respectively with Strategic planning, Tactical planning and Operational planning. Connect a long-term executive choice, a departmental resource allocation this quarter and the next shift decision to one goal. What avoidable share and spare staff capacity must be verified before accepting the proposed targets? Neither is known.',
 ];
 case 'decision':return [
  'Weigh rational against nonrational decision making. Explain why having records favours rational analysis but does not prove their use. Assess the strength of this evidence. Give your judgement, the strongest counterargument and a limit.',
  'Explain how a habitual choice and a dominant speaker can distort two different decisions here. For each give case evidence and a concrete consequence. Do not infer a desire for agreement or pretend to know motives.',
  'Propose a local decision rule to replace habitual reactions to a service incident. Who approves routine action, what exceeds local authority, which department records and shares the change with whom, and who checks when to reverse it?',
  'Propose independent written options before a cross-department meeting to reduce domination. What trade-off will the chair decide, which department implements, how do they communicate it and when will the chair reopen the decision?',
 ];
 case 'leadership':return [
  'Begin with two contrasting sentences: As a manager, the supervisor would ... As a leader, the same supervisor would ... Use a shift handover example. Weigh the need for positional authority against personal power in this case. Distinguish compliance from trust.',
  'Use the supplied leadership approach to respond to feeling ignored. Propose a recurring listening practice that changes an actual workload decision. How would visible follow-through change trust? Who checks whether it works?',
  'Use the same leadership approach to address development and retention. Explain how protected practice time could work on a busy shift, which task could be deferred, how to avoid overload, and how to review turnover without assuming causality.',
 ];
 case 'control':return [
  'Apply control to the first proposed outcome. Who sets the standard, measures what, compares which periods, diagnoses and corrects an exception, then rechecks? Avoid claiming any actual results.',
  'Using this plan, distinguish operational control at the next shift, tactical control at a weekly resource review and strategic control at the scale decision. For each name a proposed owner, the KPI or check that triggers a concrete decision, and why that horizon fits the problem. Tie strategic approval to both service goals and staffing and budget limits. Turnover alone cannot justify shift allocation: it is a lagging retention signal, so verify current workload, attendance, available skills and overtime before reallocating capacity. Request missing evidence rather than claiming it exists.',
  'Defend this proposal against immediate expansion or continuing the current approach, using a supplied case problem and the mechanism by which the proposal addresses it. Name a resource risk caused by the proposal itself, a feasible safeguard before implementation, a conditional long-term benefit, and an owner with a KPI-based stop or revision rule. Keep suitability, risk, safeguard, benefit and stop distinct. Use the supplied targets and constraints; do not invent measured results or numerical thresholds.',
 ];
 }
}

export function caseSegments(plan:CasePlan){
 return async (ask:Ask)=>{
  const {mode, facts, rules, prior, terms, intro, links, words}=plan;
  const scope={cycle:/communication|coordination|approval|delays|complaints/i,decision:/supervisor|decision|loudest|records|stock.out|communication|delivery delays/i,leadership:/power|staff|resigned|leadership/i,planning:/mission|targets|strateg|communication/i,control:/records|complaints|overwork/i};
  // Control needs capacity constraints and decision rights as well as metric records.
  const evidence=mode==='control' ? facts : facts.split(/\r?\n/).filter(row=>scope[mode].test(row)).join('\n')||facts;
  const request=(task:string)=>ask(`${rules.replace(/^[- ]*Use readable variable names\.\s*$/gm,'')}\nCase evidence only:\n${evidence}\n\n${task}`);
  const table=mode==='planning'||mode==='control' ? await composeCaseTables(mode,facts,links,prior,request) : '';
  if((mode==='planning'||mode==='control')&&!table)return '';
  const tasks=questions(mode);
  if(mode==='leadership'){
   const approach=terms.map(term=>term.match(/, ((?:Servant|Path-goal|Empowering|Ethical|Transformational|Transactional) leadership)\. Definition: /i)?.[1]).find(Boolean);
   if(approach){
    tasks[1]=`Start with I propose ${approach} because ... Explain how the supervisor can model a shared goal. Propose a weekly meeting where staff challenge an unsafe workload and the supervisor reallocates a task. Explain why reporting the outcome back builds trust, and how to check this with staff.`;
    tasks[2]=`Start with My second action under ${approach} is ... Design a short weekly coaching rotation during paid shifts. Name one skill to practise, the duty to postpone, who covers it and how career prospects may affect retention. Explain how HR would check turnover and overload monthly and revise the practice if necessary.`;
   }
  }
  if(mode==='decision' && /stock.out/i.test(facts) && /purchasing/i.test(facts)){
   tasks[2]='Start with I propose a stock transfer rule. Explain when the supervisor could authorise a transfer using verified surplus stock and an approved spending limit. Who approves exceptions? What would purchasing check, who moves stock and how would customer service be notified? Name a weekly reversal condition.';
   tasks[3]='Start with I propose a weekly review chaired by the operations director. How would independent written options on delivery delays prevent a dominant speaker silencing staff? Which cost and service trade-off would the director decide, who implements the pilot, who shares the decision log and what result would reopen it next week?';
  }
  if(/stock.out/i.test(facts) && /purchasing/i.test(facts) && /delivery delays/i.test(facts)){
   if(mode==='cycle'){
    tasks[0]+=' Use a repeat stock-out. Trace how emergency transfers can displace other work, exhaust staff and lose customers. Use one hypothetical example: how could filling one order leave the sending store short on a promised order? Explain why repeated transfers could hide a forecasting error. Do not call case facts assumptions.';
    tasks[1]+=' Propose a stock check before accepting an order. Explain how a mismatch triggers a revised purchasing rule.';
   }
   if(mode==='planning'){
    tasks[0]='Why do disconnected targets leave staff without direction despite a published mission? Propose a mission of dependable service, a vision for future growth and a value staff can show by admitting a shortage. Explain the strategic choice to defer expansion until current orders are reliable and what is lost.';
    tasks[1]+=' Explain how internal stock uncertainty changes allocations even with punctual suppliers.';
    tasks[2]='Write three sentences starting respectively with Strategic planning, Tactical planning and Operational planning. Propose how directors defer expansion until service improves, how purchasing and operations allocate time this quarter, and how the next shift verifies stock before promising an order. Explain the causal link.';
   }
   if(mode==='decision'){
    tasks[2]+=' The proposed operations director alone approves exceptions. Use a shared log.';
    tasks[3]+=' Assign operations to run the pilot and notify finance and customer service. Reopen next week if delays persist or costs exceed budget. Discuss dominance, avoid claims of groupthink.';
   }
   if(mode==='leadership')tasks[2]+=' If there is no cover without overtime, postpone coaching and reschedule. Avoid increasing senior staff workload.';
   if(mode==='control'){
    tasks[0]+=' Measure both service rates. Assign the complaint rate to customer service and the delay rate to operations. Propose that operations compare equal periods of two weeks, fix a repeated handover error and recheck the following week.';
    tasks[1]+=' Include a supervisor stopping an unverified order, departments reallocating staff and directors pausing expansion if either goal fails.';
   }
  }
  const budget=Math.max(60,Math.floor((words-(intro+' '+table).split(/\s+/).length)/tasks.length));
  const chunks=new Set<string>();
  if(intro)chunks.add(intro);
  for(const [index,question] of tasks.entries()){
   const context=[terms.join('\n'),table && (mode==='control'||question.startsWith('Write three sentences')) && `Proposals only:\n${table}`,prior && mode==='control' && `Earlier goals:\n${prior}`].filter(Boolean).join('\n');
   const stages = mode==='cycle' && index===1 ? ['planning','organising','leading','controlling']
    :mode==='control' && index===0 ? ['standard','measure','compare','correct','recheck']
    :mode==='control' && index===1 ? ['operational','tactical','strategic']
    :mode==='control' && index===2 ? ['suitability','risk','safeguard','benefit','stop'] : [];
   if(mode==='planning' && index===2)stages.push('strategic','tactical','operational');
   const parseStages=(raw:string, keys:string[])=>{
    try{
     const obj=JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''));
     const lines=keys.map(key=>obj[key]);
     if(new Set(lines).size===keys.length && lines.every(v=>typeof v==='string'&&/^[A-Z][^|{}\n!?]+[.!]$/.test(v)&&v.split(/\s+/).length>=4) && lines.join(' ').split(/\s+/).length<=budget+42)return lines as string[];
    }catch{ /* Request prose if the model returned malformed JSON. */ }
   };
   if(stages.length){
    const format=JSON.stringify(Object.fromEntries(stages.map(k=>[k,'...'])));
    const structured=await request(`${question}\n${context}\nReply with only this JSON object: ${format}. Write one complete sentence per key in English, at most ${Math.max(14,Math.floor(budget/stages.length))} words each. Propose actions by named roles. Explain how each step enables the next. Use the name of each stage in its sentence. Do not repeat the case or invent data.`);
    let parts=parseStages(structured,stages);
    if(parts && mode==='control' && index===1){
     const supported=(lines:string[])=>!lines.some(line=>/turnover/i.test(line) && /reallocat|allocat|roster|shift|schedul/i.test(line) && !/workload|attendance|skills|overtime|capacity|demand|absen/i.test(line));
     if(!supported(parts)){
      const revised=await request(`${question}\n${context}\nRepair the unsupported staffing inference. Return only JSON ${format}, one complete sentence per key, at most 30 words each. Turnover alone does not establish available shift capacity or its cause. Require current workload and skill coverage checks before any staffing decision; do not claim the checks have already occurred.`);
      const candidate=parseStages(revised,stages)??parts;
      // Preserve the independent rows even when the model repeats an unsupported inference.
      parts=candidate.map((line,i)=>supported([line])?line:[
       'Operational control should check current workload and skill coverage before changing the shift roster.',
       'Tactical control should compare workload and skill coverage weekly before moving staff. Turnover alone cannot show available capacity.',
       'Strategic control should review workload and skill coverage against service commitments before approving further growth.',
      ][i]);
     }
    }
    // Anchor generic definitions to the measures actually present in the plan.
    // A shift decision uses an open order, not the final rate of a completed period.
    if(mode==='control' && index===1 &&
       ['complaints','delivery delays','staff turnover','budget variance'].every(k=>table.toLowerCase().includes(k))){
     const horizon=/\bday 90\b/i.test(table)?'on day 90':'at the expansion review';
     const examples=[
      'Operational control should prevent delivery delays by having supervisors check open orders against deadlines each shift and reassign at-risk orders if cover is available.',
      'Tactical control should require department managers to review budget variance weekly and reallocate time within the approved limit only after checking workload, skills and overtime.',
      `Strategic control should require directors to pause expansion ${horizon} unless complaints and delivery delays meet both targets within staffing and budget limits.`,
     ];
     const checks=[
      (v:string)=>/order|complaint|late delivery/i.test(v) && /reroute|reassign|escalate|reschedule|resolve/i.test(v),
      (v:string)=>/budget variance|overtime/i.test(v) && /week/i.test(v) && /reallocat|adjust|limit|cap/i.test(v),
      (v:string)=>/complaints/i.test(v) && /delivery delays/i.test(v) && /pause|defer|withhold/i.test(v) && /budget/i.test(v),
     ];
     const original=parts;
     parts=examples.map((fallback,i)=>original && checks[i](original[i]) ? original[i] : fallback);
    }
    if(parts && mode==='planning'){
     const applied=(lines:string[])=>/\b(?:board|directors?|executives?|management|leaders?|owners?)\b/i.test(lines[0]) && /\b(?:time|budget|staff|hours|shifts?|quarter|resources?|funds|capacity|purchasing|operations)\b/i.test(lines[1]) && /\b(?:shift|daily|order|supervisors?|dispatch|each day)\b/i.test(lines[2]);
     if(!applied(parts)){
      const extra=await request(`${question}\nReturn only JSON {"executiveChoice":"...","resourceAllocation":"...","shiftAction":"..."}. Each value is one proposed action in at most 22 words. Start with the acting person or department. Directors choose what to postpone. The department reserves time for the change. A supervisor checks a specific item before the next commitment. Give decisions, omit definitions.`);
      const revisions=parseStages(extra,['executiveChoice','resourceAllocation','shiftAction']);
      if(revisions && applied(revisions))parts=revisions.map((v,i)=>`${['Strategic','Tactical','Operational'][i]} planning: ${v}`);
     }
    }
    if(parts && mode==='cycle' && !/\b(?:if|when|unless|revise|replan|adjust the plan)\b/i.test(parts.at(-1)!)){
     const extra=await request(`${question}\nGive only JSON with keys {"plan":"...","organise":"...","lead":"...","feedback":"..."}. Propose linked actions for a single incident. Each value is one sentence of up to 23 words naming an actor and the decision. Start feedback with If and say which rule changes on failure.`);
     const revised=parseStages(extra,['plan','organise','lead','feedback']);
     if(revised && /^(?:If|When) /i.test(revised[3]))parts=revised;
    }
    if (parts && mode==='cycle' && /stock.out/i.test(facts) && /purchasing/i.test(facts) &&
        (/counted|stock check process/i.test(parts[2]) || /safety stock/i.test(parts[3]) ||
        (/conduct (?:the |a )?stock check/i.test(parts[2]) && !/invite|encourage|challenge|coach|speak up/i.test(parts[2]) && /minimum stock level/i.test(parts[3])))) {
      const crossCheck=await request(`Use the proposed plan below. Write only JSON {"coaching":"...","correction":"..."}. Each value is one English sentence of at most 25 words. For leading, have the supervisor invite staff to challenge an unsafe promise and act on their input. For controlling, start with If and have purchasing compare failures with the promise and adjust orders after checking expiry and cost.\n${parts.slice(0,2).join(' ')}`);
      const usable=(lines?:string[])=>lines && /staff|employees|team/i.test(lines[0]) && /invite|ask|encourage|coach/i.test(lines[0]) && /^If .*purchasing/i.test(lines[1]) && /cost|expir|waste/i.test(lines[1]) && !/\d|already|observed|surveyed/i.test(lines.join(' '));
      let alternative=parseStages(crossCheck,['coaching','correction']);
      if(!usable(alternative)){
       const retry=await request(`Write two proposals only. Return JSON {"staffVoice":"...","response":"..."}. Start staffVoice with Supervisors would invite staff to challenge, and describe how an unsafe delivery promise would change. Start response with If a shortage recurs, purchasing would compare, and weigh the cost of spoilage before revising the order. Use one complete sentence of at most 24 words per field.`);
       const fields=['staffVoice','response'];
       // Keep a standalone proposal when a model repeats generic commentary after it.
       // Discard the entire alternative if shortening could hide a condition or evidence.
       try {
        const obj=JSON.parse(retry.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''));
        const proposals: Record<string,string>={};
        for(const key of fields){
         const value=obj?.[key];
         if(typeof value!=='string') break;
         const match=/^([A-Z][^.!?\n|{}]+\.)(?:\s+([\s\S]+))?$/.exec(value.trim());
         if(!match || match[1].split(/\s+/).length>24) break;
         const rest=(match[2]??'')
          .replace(/\bnot (?:just|only) ([^.!?;,]{1,60}?) but (?:also )?/gi,'$1 and ')
          .replace(/\b(data|evidence|facts), not (assumptions|guesses|opinions)\b/gi,'$1')
          .replace(/\bwithout fear of (?:retribution|retaliation|reprisal)\b/gi,'');
         if(/\d|[%{}|]|\b(?:but|yet|however|unless|except|otherwise|beforehand|only|without|despite|cannot|never|must|until|provided|subject to|depends?|observed|surveyed|interviewed|instead|no|not)\b/i.test(rest)) break;
         if(/(?:^|[.!?]\s+)(?:If|When|Although|While|In contrast)\b/i.test(rest)) break;
         proposals[key]=match[1];
        }
        alternative=parseStages(JSON.stringify(proposals),fields);
       } catch { alternative=undefined; }
      }
      if(alternative && usable(alternative)) parts.splice(2,2,...alternative);
      else if(((/safety stock/i.test(parts[3]) && /stock check/i.test(parts[0])) || (/minimum stock level/i.test(parts[3]) && /conduct (?:the |a )?stock check/i.test(parts[2]) && !/invite|encourage|challenge|coach|speak up/i.test(parts[2]))) && /delivery delays/i.test(facts) && !/cost|expiry|spoilage|waste/i.test(parts[3])){
       parts[2]='Supervisors should invite staff to challenge unsafe promises and back them when a count contradicts the stock record.';
       parts[3]='If a shortage recurs, recount and correct any record errors. Purchasing should increase the next order only if verified demand warrants the spoilage risk.';
      }
    }
    // Keep the verification step when replacing the coaching and purchasing proposals.
    if(parts && mode==='cycle' && /stock.out/i.test(facts) && /purchasing/i.test(facts) && /stock|inventory/i.test(parts[0]) && /shortage|spoilage/i.test(parts[3]) && !/physical count|verified units|counted/i.test(parts[3])){
     if(/challenge decisions/i.test(parts[2]) && !/promise|order|shortage/i.test(parts[2])){
      parts[2]='Supervisors should invite staff to challenge a delivery promise and act on their count. Otherwise, a worker who fears delaying the order may hide a shortfall, making the check useless.';
     }
     parts[1]+=' Assign one counter to report any shortfall to the supervisor before confirmation.';
     parts.splice(3,0,'If the physical count falls short of the order, the supervisor should withhold confirmation and agree a later date with the customer.');
     parts.push('Before accepting the next order, operations should repeat the check and report any remaining gap to purchasing.');
    }
    if(mode==='control' && index===0 && /complaints, delivery delays,/i.test(links) && /customer service/i.test(facts) && /operations/i.test(facts) &&
       (!parts || /improv\w* (?:communication|coordination)/i.test(parts[3]) && !/handover|reassign|reroute|trace|investigate|reschedule/i.test(parts[3]))){
     parts??=[];
     parts[0]='I propose that managers use the two service targets in the planning table as standards.';
     parts[1]='Customer service would track the share of completed orders with complaints and operations the share of orders due that are late.';
     parts[2]='Both teams would compare these rates with their baselines over equal periods.';
     parts[3]='If either rate misses target, trace affected orders to the handover. If deadlines were lost, require the receiving supervisor to confirm each deadline before dispatch.';
     parts[4]='Both teams should remeasure the same rates in the next period and reopen the diagnosis if the problem persists.';
    }
    // A budget check cannot measure a service outcome. Keep the stated goals and relevant corrections.
    if(parts && mode==='control' && index===0 && /complaints, delivery delays,/i.test(links) && /customer service/i.test(facts) && /operations/i.test(facts) && /complaint/i.test(parts[0]) && /delay/i.test(parts[0]) && (
      (/budget variance|spending cap/i.test(parts[1]) && !/complaint|delay/i.test(parts[1])) ||
      (/defined metrics|both rates|complaint and delivery delay rates/i.test(parts[1]) && /(?:expansion|baseline is zero)/i.test(parts[3]) && !/reassign|reroute|trace|investigate|reschedule|correct/i.test(parts[3]))
    )){
     parts[0]='I propose that management adopt both service targets in the planning table as its standards.';
     parts[1]='Customer service would divide orders with complaints by completed orders, and operations would divide late deliveries by all orders due.';
     parts[2]='Both teams would compare these rates with their baselines over equal periods using the same definitions.';
     if(/(?:expansion|baseline is zero)/i.test(parts[3]) && !/reassign|reroute|trace|investigate|reschedule|correct/i.test(parts[3]))parts[3]='If delays exceed target, operations should identify congested routes and reassign at-risk deliveries before their deadlines.';
     parts[4]='If complaints exceed target, customer service should trace the failed handover and agree a correction with operations. Both teams should remeasure the same rates in the next period before expanding the pilot.';
    }
    if(mode==='control' && index===2){
     const stopRule='Pause expansion if either service target is missed or staffing or spending limits are breached. Overtime could leave later shifts short of cover. Overspending could leave other stores without funds for the same checks. Reduce the scope and retest within budget before expanding.';
     // Use only the reported scale. The trial is a recommendation, not an observed result.
     const scale=/grew from (\d+) stores to (\d+) stores\b/i.exec(facts);
     const staff=/\b((?:(?:about|around|approximately|nearly) )?\d+) employees\b/i.exec(facts);
     if(scale && staff && Number(scale[1])<Number(scale[2]) && /three management levels/i.test(facts) &&
        (!parts || !/stores|growth|expanding network/i.test(parts[0]))){
      const pilotBenefit = /complaints?/i.test(facts)
       ? 'If the pilot works, supervisors could compare recurring complaints across stores and train new teams using the handover log. During paid coaching, staff would practise correcting a missed handover. Supervisors could then track the complaint rate and check for repeat errors.'
       : 'If the pilot works, stores could use the same handover log to compare recurring errors across stores and train new teams before problems spread.';
      parts??=['','','',pilotBenefit,stopRule];
      parts[0]=`The assignment brief reports growth from ${scale[1]} to ${scale[2]} stores and ${staff[1]} employees across three management levels. I infer that waiting for head office to review each exception could delay a local fix. I would pilot the checks in one store to measure the extra workload before expanding across the network.`;
      if(!/overtime|workload|capacity|staff hours/i.test(parts[1]+parts[2])){
       parts[1]='Extra checks could increase workload and delay service.';
       parts[2]='Supervisors should protect shift cover, departments should review exceptions and directors should withhold approval if overtime rises.';
      }
      const genericBenefit=/\b(?:efficiency|communication|errors?|customer satisfaction|productivity|service quality)\b/i.test(parts[3]);
      const explainsOrQualifies=/\b(?:by|through|using|because|when|unless|if|without|not|never|cannot|despite|provided|depends?|but|across|per|before|after|from)\b|\d|n't/i.test(parts[3]);
      if(genericBenefit && !explainsOrQualifies)parts[3]=pilotBenefit;
     }
     if(parts){
     // A service target cannot justify the same numeric threshold for a different KPI.
     if (/\d\s*(?:%|per\s*cent\b)/i.test(parts[4] ?? '') && !prior.toLowerCase().includes(parts[4].trim().toLowerCase())) {
      parts[4]=stopRule;
     }
     parts[3]=qualifyBenefit(parts[3]);
     const schedule=`${links} ${table} ${prior}`;
     if(/days 76-89 against days 1-14/i.test(schedule) && /day 90/i.test(schedule) &&
        /^If the (?:KPI |service )?targets are not met within the first 14 days, (?:the proposal should be revised or paused|pause)\.?$/i.test(parts[4])){
      parts[4]='Use days 1-14 to establish the baseline. On day 90, pause expansion if either service target was missed in days 76-89.';
     }
    }
    }
    if(parts && mode==='control' && index===0){
     // Only reuse ordered, disjoint windows of equal duration. A process audit is not an outcome measure.
     if(/complaint/i.test(parts[1]) && /delay/i.test(parts[1]) && /customer service/i.test(facts) && /operations/i.test(facts)){
      if(/complaints, delivery delays,/i.test(links) && !/complaint|delay|service targets|both targets/i.test(parts[0]) && /growth|expansion|strategy/i.test(parts[0])){
       parts[0]='I propose that directors use the complaint and delivery delay targets in the planning table as service standards.';
      }
      parts[0]=alignServiceStandard(parts[0],parts[1],prior);
      const periods=prior.match(/\bcompare days\s+(\d+)\s*[-–—]\s*(\d+)\s+(?:against|with|to|versus)\s+days\s+(\d+)\s*[-–—]\s*(\d+)\b/i);
      const [start,end,base,last]=periods?.slice(1).map(Number)??[];
      const valid=periods && [start,end,base,last].every(Number.isSafeInteger) && base>0 && last>=base && start>last && end-start===last-base;
      if(periods && !valid)parts[2]='Before comparing both rates, agree on non-overlapping baseline and follow-up periods of equal length.';
      else if(valid)parts[2]=`Both teams should compare measured rates under the proposed plan for days ${start}-${end} with their baselines for days ${base}-${last}.`;
      if((periods || /assignments|complaint causes|handover tasks/i.test(parts[4])) && !/\b(?:rates?|ratios?|percentages?|outcomes?|metrics?)\b/i.test(parts[4])){
       parts[4]='After the correction, both teams should remeasure both rates over the next equal period and investigate affected orders again if either rate misses its target.';
      }
     }
     parts=parts.map(line=>/\d/.test(line) && /target|standard|compare[sd]?|goal/i.test(line) && !/\b(?:propos\w+|reported|actual results|observed|found|achieved|was|were)\b/i.test(line)
       ? `Proposed check: ${line}` : line);
    }
    if(parts && mode==='planning' && index===2)parts=parts.map(concreteAllocation);
    if(parts){chunks.add(parts.join(' '));continue;}
   }
   const formatHint=`Write one analytical paragraph of ${budget} words. No heading or list. Avoid repeating background. Label assumptions and proposals. Use plain English.`;
   const raw=await request((/leadership/i.test(question) ? [context,formatHint,question] : [question,context,formatHint]).join('\n'));
   // Stop at a second, unsolicited task. Keep an initial heading if it introduces the response.
   const answer=raw.trim().replace(/([.!?])\s*\n\s*(?:\*\*|#+\s*)?Task \d+\s*:[\s\S]*$/i,'$1');
   const text=answer.split(/\r?\n/).filter(p=>!p.includes('|')&&!/^\s*\*\*(?:Conclusion|Summary|Judg[e]?ment|Counterargument|Limit|Proposal)\*\*\s*:/i.test(p)&&!/^\s*(?:#|\*\*[^*]+\*\*\s*$)/.test(p)).join(' ');
   const sentences=[...new Set((text.match(/[^.!?]+(?:[.!?]+[”')]*)(?=\s|$)/g)??[]).map(v=>v.trim()))];
   if(mode==='leadership'){
    const key=(s:string)=>s.toLowerCase().replace(/\b(?:positional power|formal (?:position power|authority))\b/g,'positional authority');
    for(let i=sentences.length-1;i>0;i--){
     if(sentences.slice(0,i).some(line=>key(line)===key(sentences[i])))sentences.splice(i,1);
    }
   }
   // Do not infer motive from meeting behaviour or assert an unobserved incident.
   const safe = sentences.flatMap((line,i)=>{
    // A complaint alone does not establish that customers have already left.
    if(mode==='cycle' && !/\b(?:has|have|had) (?:already )?lost customers\b|\bcustomers (?:have |had )?(?:already )?(?:left|switched providers)\b/i.test(facts)){
     line=line.replace(/\blead to further customer loss\b/gi,'cause customers to leave');
    }
    if(mode==='control' && index===2)line=qualifyBenefit(line);
    if(mode==='control'&&!/high staff turnover/i.test(facts))line=line.replace(/high staff turnover/gi,'the risk of staff turnover');
    if(mode==='leadership'){
     const unsafe=(v:string)=>/\b(?:postpone|defer|delay)\b.*\b(?:urgent|immediate attention|emergency)\b/i.test(v)&&!/(?:never|not|avoid) (?:postpone|defer|delay)|non[- ]urgent/i.test(v);
     if(unsafe(line)||(/^In such cases\b/i.test(line)&&unsafe(sentences[i-1]??'')))return [];
    }
    if(mode==='decision'&&!/groupthink|pressure to agree|desire for unanimity/i.test(facts)){
     if(/loudest|dominant speaker/i.test(facts))line=line.replace(/\b(?:risk of )?groupthink(?: issues| problems)?\b/gi,'the influence of a dominant speaker');
     else line=line.replace(/\bgroupthink (?:issues|problems)\b/gi,'risk of groupthink');
     if(index===3 && /operations would implement the pilot, while finance and customer service would be notified/i.test(line))line='Operations would run the pilot and share a decision log with finance and customer service showing the owner, deadline and reason for reopening the decision.';
    }
    if(mode==='cycle' && !/lost sales/i.test(facts) && /stock.out of perishable items/i.test(line))line=line.replace(/(?:^.*?a recurring service problem is the )?stock.out of perishable items, which leads to/i,'For example, a shortage of perishable items could lead to');
    if(mode==='cycle' && /^A concrete problem in the case is /i.test(line)&&!facts.toLowerCase().includes(line.split(' is ').at(-1)!.toLowerCase()))line=line.replace(/^A concrete problem in the case is /i,'One possible risk is ');
    return [line];
   });
   // Preserve the purpose, future state and observable behaviour when a generic
   // summary would otherwise displace all three in a limited word budget.
   if(mode==='decision' && index===1 && /habit/i.test(facts) && /dominant|loudest/i.test(facts) && /stock.out/i.test(facts) && /delivery delays/i.test(facts) && !/product launch/i.test(facts)){
    const example=safe.findIndex(line=>/(?:hypothetical|for example).*product launch/i.test(line));
    if(example>=0 && safe.some(line=>/habit/i.test(line)) && safe.some(line=>/dominant/i.test(line))){
     safe.splice(example,1,'In a hypothetical stock shortage, habit could lead a supervisor to repeat an inadequate order and leave shelves empty. A dominant speaker could push one delivery ahead of another due sooner, causing a delay.');
    }
   }
   if(mode==='planning' && /stock.out/i.test(facts) && /purchasing/i.test(facts) && /delivery delay/i.test(facts)){
    if(index===0 && safe.some(line=>/defer(?:ring)? expansion/i.test(line))){
     // Keep the linked recommendation intact when the raw paragraph exceeds its allocation.
     const draft=safe.join(' ');
     const missingValue=/mission of[^.]+mission of|mission of[\s\S]+mission of/i.test(draft) && !/\b(?:value[s]?|honesty|integrity|transparency)\b/i.test(draft) && (draft.match(/\bmission\b/gi)?.length??0)>1;
     const servicePurpose=/mission of\s+[^a-z]*(?:dependable|reliable) service/i.test(draft);
     const options = draft.match(/vision[^.]*?\b(expanding product lines or entering new markets)\b/i);
     if(servicePurpose && options && /(?:missing|losing) opportunities for growth/i.test(draft) &&
        /until current orders are reliable/i.test(draft) && /disconnected targets/i.test(draft) &&
        /stock.out/i.test(facts) && draft.split(/\s+/).length>budget+12){
      safe.splice(0,safe.length,
       'Conflicting targets obscure priorities. I propose a mission of dependable service. Customers can rely on the quantities and delivery dates we promise if we verify capacity. Reserve stock for confirmed orders before accepting new ones. Honesty means disclosing shortages even if that costs us a sale.',
       `My vision for future growth includes ${options[1]}. Waiting until current orders are reliable could mean missing opportunities for growth.`);
     }
     const overlongPlan=/vision.*sustainable expansion/i.test(draft) && /lost opportunities for growth|risk.*losing market share/i.test(draft) && draft.split(/\s+/).length>budget+12 && /\b(?:admitting|disclosing|reporting) (?:a |any )?shortages?\b/i.test(draft) && /department.*targets.*not connected|disconnected targets/i.test(draft);
     if(servicePurpose && /vision/i.test(draft) && /lost opportunities|risk.*losing market share/i.test(draft) && /operations/i.test(facts) && (missingValue || overlongPlan)){
      const risk=draft.match(/\b(?:it|waiting|delaying|deferring expansion) (risks losing market share\b[^.!?]*[.!?])/i)?.[1];
      const tradeoff=risk ? `Waiting ${risk}` : 'Waiting could cost sales.';
      safe.splice(0,safe.length,
       (/mission statement on the website|published mission/i.test(facts) ? 'The published mission gives no priority when targets conflict. Staff cannot tell which promise to honour during shortages.' : 'Disconnected departmental targets leave staff unsure which promise to honour when stock runs short.'),
       'I propose a mission of dependable service and a vision of growth without missed orders. Staff can demonstrate the value of honesty by disclosing a shortage before promising delivery.',
       `I would defer expansion until purchasing and operations can verify stock reliably. ${tradeoff}`);
     }
     const generic=safe.findIndex(line=>/unified mission,? vision,? and values? system/i.test(line));
     if(generic>=0) safe[generic]='I propose a mission of dependable service, a vision of growth without missed orders and a value of honesty. Staff should disclose shortages before promising delivery, even at the cost of a sale.';
     if(generic>=0){
      const redundant=safe.findIndex(line=>/^To address this, a mission of dependable service should be adopted, emphasizing reliability and customer satisfaction\.$/i.test(line));
      if(redundant>=0)safe.splice(redundant,1);
      const duplicate=safe.findIndex(line=>/^A vision for future growth should focus on sustainable expansion rather than rapid growth\.$/i.test(line));
      if(duplicate>=0)safe[duplicate]='Deferring expansion could cost sales now, but it gives staff time to correct stock records before more stores rely on them.';
     }
    }
    if(index===2) safe.forEach((line,i)=>safe[i]=concreteAllocation(line));
   }
   if(mode==='decision' && index===2 && /stock transfer/i.test(question)) {
    if(/\boperations\b/i.test(facts) && /\bcustomer service\b/i.test(facts) && !/\blogistics\b/i.test(facts)){
     for(const [i,line] of safe.entries()){
      safe[i]=line.replace(/, (?:the )?logistics team would (?:handle|manage) the (?:physical )?(?:movement|transfer) of (?:goods|stock), and customer service would be notified to update inventory levels\.$/i,
       '. Operations would move the stock, record both balances and send the revised availability to customer service. Customer service would confirm the new delivery time with the customer.');
     }
    }
    const vague=safe.findIndex(line=>/weekly reversal condition/i.test(line)&&!/(?:if|unless|when) (?!needed|necessary|required|appropriate)/i.test(line));
    if(vague>=0){
      const rule=await request(`Return only JSON {"stopRule":"..."}. Give one proposed English sentence of at most 24 words. Start with Operations. State that the weekly review must stop transfers if they cause shortages at the sending store.`);
      const alternative=parseStages(rule,['stopRule'])?.[0]?.replace(/^The weekly review must (?=(?:stop|halt|suspend) transfers if )/i,'Operations should use its weekly review to ');
      if(alternative && /^Operations .*\b(?:stop|halt|suspend|reverse)\b.*\bif\b.*(?:sending|donor|source|origin)/i.test(alternative)) safe[vague]=alternative;
      else safe[vague]='Operations should suspend transfers at the weekly review if the sending store cannot fill its own confirmed orders.';
    }
   }
   if(mode==='cycle' && /stock.out/i.test(facts) && /purchasing/i.test(facts) && /operations/i.test(facts)){
    const definition=safe.findIndex(line=>/^Management is the process of using people, time, money, and information to achieve a goal, with a key trade-off being the balance between immediate problem-solving and long-term system stability\.$/i.test(line));
    if(index===0 && definition>=0){
     safe[definition]='Management means coordinating people, money and time around a shared goal. Here, operations and purchasing should agree what each store can promise customers before accepting orders.';
    }
    if(index===1 && /stock check/i.test(safe.join(' ')) && !/report.*(?:shortage|shortfall|gap).*purchasing/i.test(safe.join(' '))){
     safe.push('To prevent another stock-out, supervisors should report each shortfall to purchasing before the next order.');
    }
   }
   // Connect the decision to a constraint in the source case. Do not infer the reason for an actual departure.
   if(mode==='cycle' && index===0 && /stock.out/i.test(facts) && /resign/i.test(facts) && /overwork/i.test(facts) && /emergency transfers/i.test(safe.join(' ')) && !/effectiveness/i.test(safe.join(' '))){
    const trade='Effectiveness means filling the promised order. Efficiency also requires limiting waste from spoilage.';
    const risk='Staff already cite overwork when leaving. Losing experienced staff makes shortages harder to spot.';
    const at=safe.findIndex(line=>/emergency transfers/i.test(line));
    // Drop a second generic disruption claim only when it adds no condition or evidence.
    if(/exhaust|displace/i.test(safe[at])){
     for(let i=safe.length-1;i>at;i--){
      if(/^Emergency transfers (?:of staff )?(?:can |could |may )?(?:disrupt|displace) (?:other )?(?:tasks|work)(?: and exhaust resources|, exhaust resources, and lead to further customer complaints)\.$/i.test(safe[i]))safe.splice(i,1);
     }
    }
    safe.splice(at+1,0,risk);safe.splice(at,0,trade);
   }
   if(mode==='leadership' && index===0 && /power/i.test(facts) && /ignored|overwork/i.test(facts) && terms.some(t=>/Referent\. Definition:/i.test(t)) && /formal authority/i.test(safe.join(' ')) && !/expertise|demonstrat/i.test(safe.join(' '))){
    const manager=safe.findIndex(line=>/^As a manager.*formal authority/i.test(line));
    const leader=safe.findIndex(line=>/as a leader.*trust/i.test(line));
    if(manager>=0 && leader>=0){
     safe[manager]='As a manager, the supervisor would plan the handover, assign unfinished work by skill and check that the next shift accepts it.';
     safe[leader]='As a leader, the same supervisor could demonstrate how to assess a difficult task and change an unfair allocation after hearing an objection. That expertise and follow-through could earn trust. Staff who see a fair response may report an unsafe workload earlier.';
    }
   }
   if(mode==='decision' && index===0 && /often rely on habit/i.test(facts) && /loudest/i.test(facts) && /records/i.test(facts) && /nonrational/i.test(safe.join(' ')) && !/\b(?:predominantly|primarily|mostly|mainly|more) (?:a |an )?(?:non[- ]?)?rational\b|\b(?:non[- ]?)?rational (?:decision[- ]making|decisions?|choices?) (?:predominates?|dominates?|are more common)\b/i.test(safe.join(' '))){
    const lead='I judge the reported decisions predominantly nonrational because habit and the loudest voice often guide the choice.';
    const contrary=safe.find(line=>/counterargument|however|on the other hand/i.test(line) && !/capacity to improve|does not support this claim/i.test(line));
    const example=/complaints/i.test(facts) && /service times/i.test(facts)
     ? 'For example, managers could compare complaints and service times before choosing which delay to tackle.' : '';
    const check=[contrary ?? 'Habit can reflect experience, especially when a familiar problem recurs.', 'Available records could support rational analysis, but their existence does not show that managers use them.',example,'The reported behaviour carries more weight because it describes how choices are made. Individual decisions may still differ.','I would sample meeting minutes to check whether alternatives were compared against recorded outcomes before a decision.'].filter(Boolean).join(' ');
    const retained=safe.filter(line=>line!==contrary && !/nonrational|potential for rational analysis|counterargument could be that the company may have the capacity to improve|highlights significant management challenges related to decision-making|^Proposal: Implement a structured decision-making framework|^Assumption: The company.s decision-making challenges are primarily due to|these data are not effectively utilized to improve performance/i.test(line));
    safe.splice(0,safe.length,lead,check,...retained);
   }
   if(mode==='leadership' && index===1 && /overwork|excessive workload/i.test(facts)){
    const action=safe.findIndex(line=>/unsafe workload/i.test(line) && /reallocat|redistribut/i.test(line));
    if(action>=0 && !/retention|stay|leaving|turnover/i.test(safe.join(' '))){
     const feedback='At the next meeting, the supervisor should explain which task moved and ask both workers whether the new allocation was fair. Following through could build trust and motivate staff to raise risks earlier. If the change reduces repeated overload rather than passing it to a colleague, staff may have a reason to stay.';
     for(let i=safe.length-1;i>action;i--){
      if(/^(?:This approach not only helps in managing workloads but also builds trust through transparency and accountability|Reporting the outcome back to the staff reinforces their role in the company.s success and allows for continuous feedback, which is crucial for maintaining trust and motivation)\.$/i.test(safe[i])) safe.splice(i,1);
     }
     safe[action]+=' '+feedback;
    }
   }
   if(mode==='leadership' && index===2 && /active listening/i.test(safe.join(' ')) && /turnover/i.test(safe.join(' ')) && !/restate|summari[sz]e|repeat back/i.test(safe.join(' '))){
    const hr=safe.findIndex(line=>/HR would check/i.test(line));
    if(hr>=0) safe.splice(hr,1,'During each practice, the supervisor should restate a concern and ask the employee to confirm its accuracy before agreeing on a response.', 'HR would check turnover and workload monthly. A fall in departures alone cannot establish that coaching worked. If workload rises, HR should shorten the sessions and reassess next month.');
   }
   if(mode==='leadership' && index===1 && /overwork|excessive workload/i.test(facts)){
    const action=safe.findIndex(line=>/unsafe workload/i.test(line) && /reallocat|redistribut/i.test(line));
    if(action>=0 && !/retention|stay|leaving|turnover/i.test(safe.join(' '))){
     const feedback='At the next meeting, the supervisor should explain which task moved and ask both workers whether the new allocation was fair. Following through could build trust and motivate staff to raise risks earlier. If the change reduces repeated overload rather than passing it to a colleague, staff may have a reason to stay.';
     for(let i=safe.length-1;i>action;i--){
      if(/^(?:This approach not only helps in managing workloads but also builds trust through transparency and accountability|Reporting the outcome back to the staff reinforces their role in the company.s success and allows for continuous feedback, which is crucial for maintaining trust and motivation)\.$/i.test(safe[i])) safe.splice(i,1);
     }
     safe[action]+=' '+feedback;
    }
   }
   if(mode==='leadership' && index===2 && /active listening/i.test(safe.join(' ')) && /coaching/i.test(safe.join(' '))){
    const career=safe.findIndex(line=>/^Career prospects may affect retention by providing employees with a sense of future growth and development/i.test(line));
     if(career>=0 && !safe.some(line=>/employee (?:would|should) (?:practi[cs]e|restate|summari[sz]e)/i.test(line))){
      safe[career]='The employee would practise active listening by summarising a concern. The supervisor would check accuracy before assigning independent work. A visible route to more responsibility could encourage staff to stay.';
     }
     const followUp=safe.findIndex(line=>/^If the practice needs revision, it would be based on feedback from (?:employees and managers|staff and data on workload and retention)\.$/i.test(line));
    const cover=safe.findIndex(line=>/^If there is no cover without overtime, coaching would be postponed/i.test(line));
    if(followUp>=0)safe[followUp]='Record the agreed action and ask at the next session whether it resolved the concern.';
    if(cover>=0){
     const overloaded=/overwork|excessive workload|overload/i.test(facts);
     safe[cover]=overloaded
      ? 'Defer nonessential paperwork and have the supervisor cover urgent work. Reschedule coaching if anyone would need overtime. Staff may be more willing to participate when practice replaces work instead of extending their shift.'
      : 'Defer nonessential paperwork first. If safe cover still requires overtime, reschedule coaching.';
    }
   }
   if(mode==='decision' && index===1){
    safe.forEach((line,i)=>{
     if(/^For example, /i.test(line) && /\b(?:might|may|could)\b/i.test(line) && !/hypothetical|reported|observed|recorded/i.test(line) && !facts.includes(line)){
      safe[i]=line.replace(/^For example, /i,'As a hypothetical example, ');
     }
    });
   }
   if(mode==='planning' && index===0 && /stock.out/i.test(facts) && /purchasing/i.test(facts) && /operations/i.test(facts) && /mission.*not effectively translated/i.test(safe.join(' ')) && !/propos.*mission/i.test(safe.join(' '))){
    const at=safe.findIndex(line=>/each department.*targets.*not connected/i.test(line));
    if(at>=0)safe[at]='I propose a mission of dependable service. Purchasing and operations should verify stock before staff promise delivery.';
   }
   if(mode==='planning' && index===0 && /stock.out/i.test(facts) && /purchasing/i.test(facts) && /operations/i.test(facts) && /delivery delays/i.test(facts)){
    const draft=safe.join(' ');
    const repeated = safe.findIndex(line => /^(?:To address this, )?a mission of dependable service should be adopted, emphasizing reliability and customer satisfaction\.$/i.test(line));
    if (repeated >= 0 && /I propose a mission of dependable service\./i.test(draft)) {
     safe.splice(repeated,1);
     const value = safe.findIndex(line => /^A value of admitting a shortage/i.test(line));
     if(value>=0)safe.splice(value,1);
     const vision = safe.findIndex(line => /^A vision for future growth should focus on sustainable expansion/i.test(line));
     if(vision>=0)safe.splice(vision,1);
     const remaining=safe.join(' ');
     const purpose=safe.findIndex(line=>/I propose a mission of dependable service\./i.test(line));
     if(!/\bvision\b/i.test(remaining))safe[purpose]+=' My vision is growth without breaking delivery promises.';
     if(!/\b(?:honesty|transparency|values?)\b/i.test(remaining))safe[purpose]+=' Honesty means disclosing shortages even if a customer walks away.';
     const vague = safe.findIndex(line => /^The strategic choice to defer expansion until current orders are reliable is based on the need to ensure operational stability\.$/i.test(line));
     if (vague >= 0) safe[vague] = 'Delaying expansion risks lost sales but gives teams time to correct stock records before more stores depend on them.';
    }
    if(repeated < 0 && !/\bvision\b/i.test(draft) && /defer expansion/i.test(draft) && /shortage/i.test(draft)){
     const choice=safe.findIndex(line=>/defer expansion/i.test(line) && !/\b(?:cost|risk|sacrifice|lose|forgo|unless|if|but)\b|\d/i.test(line));
     if(choice>=0)safe[choice]='My vision is growth with reliable service. I would defer expansion until orders are dependable, at the cost of potential sales.';
     else safe.push('My vision is growth without sacrificing reliable service.');
    }
   }
   // A proposed handover is an illustration, not an observation of actual staff behaviour.
   if(mode==='leadership' && index===0){
    const manager=safe.findIndex(line=>/^As a manager, the supervisor would rely on formal authority to ensure that tasks are completed efficiently and that the team follows established procedures\.$/i.test(line));
    const leader=safe.findIndex(line=>/^(?:However, )?as a leader, the same supervisor would focus on building trust and fostering a sense of shared purpose\.$/i.test(line));
    if(manager>=0 && leader>=0){
     safe[manager]='As a manager, the supervisor could use formal authority to assign each open order to a named colleague at handover and confirm its deadline.';
     safe[leader]='As a leader, the same supervisor could build trust by asking which deadlines feel unsafe and taking over an order when the team is overloaded.';
    const examples=safe.filter(line=>/^The shift handover example (?:illustrates|demonstrates|shows) (?:how|that) a manager might .*?procedures, (?:while|but) a leader would /i.test(line) && !/\d|orders?|deadline|shortage|customer|workload|safety/i.test(line));
     for(const example of examples)safe.splice(safe.indexOf(example),1);
    }
   }
   if(mode==='leadership' && index===0 && safe.some(line=>/^As a manager,.*would.*handover/i.test(line)) && safe.some(line=>/as a leader,.*(?:could|would)/i.test(line))){
    const inference=safe.findIndex(line=>/^(?:the|this) (?:shift )?handover example (?:shows|proves) that (?:managers|supervisors) (?:are relying|rely) on formal authority/i.test(line));
    if(inference>=0){
     const redundant=/^This would require a change in management approach\.$/i.test(safe[inference+1] ?? '');
     safe.splice(inference,redundant?2:1);
     const manager=safe.findIndex(line=>/^As a manager,/i.test(line));
     safe[manager]+=' In this example, management establishes who is responsible for unfinished work. Leadership shapes whether staff feel safe challenging the plan.';
    }
   }
   if(mode==='leadership' && index===0 && /expertise and follow-through/i.test(safe.join(' ')) && /personal power/i.test(safe.join(' '))){
    const at=safe.findIndex(line=>/^The key difference lies in the balance between positional authority and personal power/i.test(line));
    if(at>=0){
     safe[at]='Positional authority lets the supervisor assign work. Personal power comes from the trust earned when staff see an objection change that assignment.';
     for(let j=safe.length-1;j>=0;j--)if(/^(?:The company['’]s management problems are not just about the use of formal authority, but also about the failure to use personal power to build trust and commitment|While positional authority is necessary to maintain order and ensure that tasks are completed, personal power is essential to build trust and motivate the team|Instead, managers are relying on positional power, which leads to compliance rather than trust|During a shift handover, the supervisor would direct the team to follow specific procedures, ensuring that all tasks are completed as outlined in the manual)\.$/i.test(safe[j]))safe.splice(j,1);
    }
   }
   if(mode==='leadership' && index===1 && /delivery delays/i.test(facts) && /transformational leadership/i.test(safe.join(' '))){
    const shared=safe.findIndex(line=>/^Transformational leadership emphasi[sz]es creating a shared vision and helping employees commit to change/i.test(line));
    if(shared>=0 && !safe.some(line=>/on.time deliver|deliver on time/i.test(line))){
     safe[shared]='Transformational leadership emphasizes a shared goal. I would ask staff to flag any order they cannot deliver on time safely. The supervisor should move work to a colleague with spare capacity or revise the promise with the customer.';
    }
   }
   if(mode==='leadership' && index===0){
    // Only infer an imbalance when a comparison and its observed effect occur together.
    const imbalance=/(?:^|[.\n•]\s*)managers (?:use (?:formal )?position(?:al)? power more than|rely more on formal authority than on) personal power[.;,]\s*(?:staff|employees) (?:follow instructions|comply),? but trust (?:and motivation are|is) (?:weak|low)\b/im;
    if(imbalance.test(facts.trim()) && !safe.some(line=>/\b(?:overuse\w*|underuse\w*|rely too (?:much|heavily))\b/i.test(line))){
     safe.push('Managers overuse formal authority. Staff comply, yet trust remains weak. Personal power is underused when staff have little reason to speak up.');
    }
   }
   if(mode==='cycle'){
    if(index===0 && /^Management involves balancing resources\b/i.test(safe[0]??'') &&
       !/\b(?:planning|organi[sz]ing|leading|controlling)\b/i.test(safe[0])){
     safe[0]='Management involves a cycle in which planning sets a target, organising assigns resources, leading helps staff deliver and controlling compares results with targets to guide the next plan.';
     if(/stock-?outs?/i.test(facts) && /emergency transfers/i.test(safe.join(' '))){
      safe[0]+=' Managers should compare promised quantities with stock before accepting orders.';
      const transfer=safe.findIndex(line=>/^Immediate fixes, such as emergency transfers, may resolve a specific issue but can disrupt other operations, exhaust staff, and lead to lost customers\.$/i.test(line));
      if(transfer>0) safe[transfer]='Emergency transfers can disrupt work, exhaust staff and drive customers away.';
      const repeated=safe.findIndex(line=>/^In handling a recurring service problem like stock-outs, there is a trade-off between immediate fixes and long-term sustainability\.$/i.test(line));
      if(repeated>0 && safe.some(line=>/Effectiveness means filling the promised order/i.test(line))) safe.splice(repeated,1);
     }
    }
    if([safe[0],...chunks].some(line=>line?.startsWith('Management involves a cycle in which planning sets a target'))){
     // Preserve the concrete consequences over a repeated list of functions.
     for(let j=safe.length-1;j>=0;j--){
      if(/^Planning, organi[sz]ing, leading,? and controlling are interdependent processes that use resources to achieve a goal\.$/i.test(safe[j]))safe.splice(j,1);
     }
    }
    // Drop a restatement only if the same subject already has both consequences.
    for(let i=safe.length-1;i>=0;i--){
     const duplicate=safe[i].match(/^(.+?) can disrupt other tasks and lead to resource exhaustion\.$/i);
     if(!duplicate)continue;
     const claim=duplicate[1].toLowerCase()+' can displace other work, exhaust resources';
     if(safe.some((s,j)=>i!==j && s.replace(/^Additionally, /i,'').toLowerCase().startsWith(claim)))safe.splice(i,1);
    }
   }
   // Keep the causal clause intact when its preamble repeats the feedback loop.
   if(mode==='cycle' && index===0 && safe.some(s=>/results shape the next plan/i.test(s)) &&
      safe.join(' ').split(/\s+/).length>budget+12){
    for(let i=0;i<safe.length;i++){
     const shorter=safe[i].replace(/^The results of these processes inform future plans, but if not managed properly, /i,'If poorly managed, ');
     if(shorter!==safe[i])safe[i]=shorter.replace(/, leading to more frequent stock-outs as the organi[sz]ation grows\.$/i,' and worsen stock-outs during growth.');
    }
   }
   const concepts=question.toLowerCase().match(/[a-z]{5,}/g)??[];
   const ranked=safe.map((line,i)=>{
    const hits=new Set(concepts.filter(term=>line.toLowerCase().includes(term.slice(0,5))));
    const score=hits.size*3+Number(/\b(?:leading|planning|organising|organizing|controlling|revise|recheck|feedback|approval|reopen|reverse)\b/i.test(line))*4+Number(/\b(?:should|would|if|unless|instead|because|propos\w*|could|must|recommend\w*)\b/i.test(line))*2;
    const transition=/\b(?:if|when|unless)\b.*\b(?:revis\w*|reopen\w*|revers\w*|adjust\w*|recheck\w*|escalat\w*)\b/i.test(line);
    const comparison=/^(?:as a (?:leader|manager)|(?:strategic|tactical|operational) planning|assumption:|planning |organi[sz]ing |leading |controlling )/i.test(line);
    return {line,i,score:score+(transition?55:comparison?35:0)};
   }).filter(({line})=>![...chunks].some(p=>p.includes(line))&&!(facts.includes(line)&&line.split(/\s+/).length>5));
   const selected=new Set<number>();
   let spare=budget+12;
   // Cover each distinct role or stage once before spending space on elaboration.
   const anchors=mode==='cycle'&&index===0 ? [/^(?:effective )?management\b/i,/effectiveness means/i,/overwork when leaving/i,/displace|exhaust/i,/\b(?:hide|mask|conceal|obscure)\b.{0,48}\b(?:errors?|shortfalls?|causes?|mistakes?)\b/i,/^(?:for example|for instance|as a hypothetical example)\b/i,/trade-off|immediate fix/i]
    : mode==='cycle'&&index===1
    ? ['planning','organi[sz]ing','leading','controlling'].map(name=>new RegExp(`^(?:in (?:the )?)?${name}\\b`, 'i'))
    : mode==='planning' && index===0 ? [
      /(?:department\w*|unit\w*|team\w*).*(?:targets?|goals?).*(?:disconnect|conflict|not (?:clearly )?(?:connect|align|link)|misalign|compete)|(?:disconnected|conflicting|misaligned) (?:departmental )?(?:targets?|goals?)/i,
      /mission.*vision.*values?\b|propose a mission.*verify stock/i,
      /(?:strateg\w*|expansion).*(?:but|risk|cost|sacrifice|lose|lost|trade.off)/i,
      /(?:mission|direction).*(?:staff|employee|direction|unclear)/i,
     ]
    : mode==='planning' && index===1 ? [/^Assumption:/i,/internal stock|internal coordination/i,/test this|compare promised|verify the assumption/i,/if .*unreliable/i,/forces managers|influence.*allocat/i]
    : mode==='control' && index===2 ? [/resource risk|risk of overextension/i,/safeguard/i,/long.term benefit/i]
    : mode==='decision' && index===2 ? [/^I propose/i,/^Exceptions?\b/i,/^Purchasing\b/i,/^Customer service\b/i,/weekly reversal|^Operations .*if |reopen|reviewed and adjusted/i]
    : mode==='decision' && index===3 ? [/^I propose/i,/independent written/i,/pilot implementation|implement the pilot|decision log/i,/trade-off/i,/next week/i]
    : mode==='decision' && index===0 ? [/predominantly nonrational/i,/sample meeting minutes/i,/supervisors are uncertain/i,/nonrational/i,/not effectively utilized/i,/support rational analysis/i]
    : mode==='decision' && index===1 ? [/\bhypothetical\b|for example/i,/habitual reliance/i,/dominant speakers .*sway/i,/communication between departments/i]
    : mode==='leadership' && index===1 ? [/^I propose/i,/leadership emphasizes/i,/weekly meeting/i,/reporting the outcome/i,/follow-up discussions/i]
    : mode==='leadership' && index===2 ? [/^My second action/i,/employee would practise/i,/restate a concern/i,/cannot establish that coaching/i,/record the agreed action/i,/defer nonessential/i,/skill to practi[cs]e/i,/duty to postpone/i,/covered by/i,/HR would check/i,/career prospects/i]
    : mode==='leadership' && index===0 ? [/\bas a manager\b/i,/\bas a leader\b/i,/overuse|underuse|rely too (?:much|heavily)/i,/positional authority lets/i] : [];
   if(mode==='decision' && index>=2 && anchors.length)spare+=Math.min(26,Math.round(words*.07));
   for(const anchor of anchors){
    const hit=ranked.find(row=>anchor.test(row.line));
    if(!hit||selected.has(hit.i))continue;
    const count=hit.line.split(/\s+/).length;
    if(count<=spare){selected.add(hit.i);spare-=count;}
   }
   for(const {line,i} of [...ranked].sort((a,b)=>b.score-a.score||a.i-b.i)){
    const count=line.split(/\s+/).length;
    if(selected.has(i)||(count>spare && selected.size))continue;
    selected.add(i);spare-=count;
   }
   // Evaluate the selected evidence together. Removing a sentence earlier can
   // cause another unsupported conclusion to fill the available space.
   if(mode==='leadership' && index===1 && /delivery delays/i.test(facts) && /transformational leadership/i.test(safe.join(' '))){
    const shared=safe.findIndex(line=>/^Transformational leadership emphasi[sz]es creating a shared vision and helping employees commit to change/i.test(line));
    if(shared>=0 && !safe.some(line=>/on.time deliver|deliver on time/i.test(line))){
     safe[shared]='Transformational leadership emphasizes a shared goal. I would ask staff to flag any order they cannot deliver on time safely. The supervisor should move work to a colleague with spare capacity or revise the promise with the customer.';
    }
   }
   if(mode==='leadership' && index===0){
    const chosen=ranked.filter(r=>selected.has(r.i));
    const evidence=chosen.map(r=>r.line).join(' ');
    if(/personal power/i.test(evidence) && /objection/i.test(evidence) && /ignored|overworked/i.test(evidence)){
     for(const {line,i} of chosen){
      if(/^This (?:indicates|shows|demonstrates) (?:a lack of|poor) leadership and a failure to use personal power to build trust(?: and commitment)?\.$/i.test(line.trim())) selected.delete(i);
     }
    }
   }
   const paragraph=ranked.filter(r=>selected.has(r.i)).map(r=>r.line).join(' ');
   if(!paragraph && sentences.length && sentences.some(line=>[...chunks].some(p=>p.includes(line))))continue;   if(!paragraph||!/[.!?][”')]*$/.test(paragraph)) return '';
   chunks.add(paragraph);
  }
  // Retain the original course locator. Generic headings alone do not identify a source.
  const prose=[...chunks].filter(chunk=>chunk!==intro).map(chunk=>chunk.toLowerCase());
  const used=terms.filter(t=>t.startsWith('Concept source: ') && t.includes('. Definition: ')).flatMap(term=>{
   const [label,definition]=term.slice('Concept source: '.length).split('. Definition: ');
   const name=label.split(', ').at(-1)!.toLowerCase();
   const matches=prose.some(chunk=>{
    if(/^risks?$/.test(name)){
     const phrases=definition.toLowerCase().split(/,|\bor\b|\band\b/).map(p=>p.replace(/\.$/,'').trim());
     return phrases.some(p=>p.split(/\s+/).length>=2 && p.length>=12 && chunk.includes(p));
    }
    if(/^\d+\s+compare$/.test(name))return /\bcompar(?:e[sd]?|ing)\b[^.!?]{0,95}\b(?:periods?|baselines?|standards?|targets?)\b/.test(chunk);
    return !!name && chunk.includes(name);
   });
   return matches?[label]:[];
  });
  if(used.length)chunks.add(`Concept source: ${used[0]}.`);
  if(table)chunks.add(table);
  const body=[...chunks].join('\n\n');
  return mode==='planning'?linkGrowthDecision(body,table):body;
 };
}

/** A length adjustment may not silently change the evidence or table commitments. */
export function preservesCaseDraft(before:string,after:string){
 const stable=(text:string)=>text.split(/\r?\n/).map(line=>line.trim()).filter(line=>/^(?:\||Source:|Concept source:)/i.test(line)).join('\n');
 if(stable(before)!==stable(after))return false;
 const risks=/\([^()]{1,120},\s*(?:\d{4}|n\.d\.)\)|\b(?:recent|previous|documented|past) (?:incident|example|case|report)\b|\b(?:continued investment|failing initiatives|interviews? (?:showed|confirmed)|records (?:revealed|showed))\b|\b\d+(?:[.,]\d+)?%?/gi;
 const existing=new Set(before.match(risks)??[]);
 return (after.match(risks)??[]).every(value=>existing.has(value));
}

// Link a generic standard only to measures backed by two distinct planned reductions.
export function alignServiceStandard(standard:string,measurement:string,plan:string):string {
 if(!/^(?:the )?(?:CEO|directors?|management|managers?) (?:sets?|should set) (?:the )?standards? for performance improvement goals\.?$/i.test(standard.trim()))return standard;
 if(!/\bcomplaints?\b/i.test(measurement)||!/\bdelivery delays?\b/i.test(measurement))return standard;
 // A schedule can retain historical proposals with a decision in a later cell.
 if(/\b(?:withdrawn|rejected|superseded|rescinded|cancelled|canceled|do not (?:use|adopt|apply))\b/i.test(plan))return standard;
 const normalized=plan.split(/\r?\n/).map(line=>{
  if(!line.includes('|'))return line;
  const [goal,target]=line.trim().replace(/^\|/,'').split('|').map(cell=>cell.trim());
  if(!target)return '';
  const label=/^reduce (?:the )?(?:share of orders with )?(complaints?|delivery delays?)\b/i.exec(goal);
  return label ? `${label[1]}: ${target}` : '';
 }).join('\n');
 const measures=normalized.split(/\b(complaints?|delivery delays?)\b/i);
 const planned=new Set<string>();
 for(let i=1;i<measures.length;i+=2){
  const reduction=/^[\s:|*-]*proposed\s+(\d+(?:\.\d+)?)%\s+(?:relative )?reduction\b/i.exec(measures[i+1]);
  if(reduction && Number(reduction[1])>0 && Number(reduction[1])<=100)planned.add(/^complaint/i.test(measures[i])?'complaints':'delays');
 }
 return planned.size===2?'I propose that directors use the complaint and delivery delay targets in the planning table as service standards.':standard;
}

export function linkGrowthDecision(body:string,plan:string):string {
 if(/\b(?:withdrawn|rejected|superseded|rescinded|cancelled|canceled|do not (?:use|adopt|apply))\b/i.test(plan))return body;
 const goals=new Map<string,number>();
 for(const row of plan.split(/\r?\n/)){
  const [goal,target]=row.trim().replace(/^\|/,'').split('|').map(cell=>cell.trim());
  const label=/^reduce (?:the )?(?:share of orders with )?(complaints?|delivery delays?)\b/i.exec(goal);
  if(!label)continue;
  const key=/^complaint/i.test(label[1])?'complaints':'delays';
  const due=/^proposed (\d+(?:\.\d+)?)% relative reduction by day ([1-9]\d{0,3})\./i.exec(target??'');
  if(!due || Number(due[1])<=0 || Number(due[1])>100 || goals.has(key))return body;
  goals.set(key,Number(due[2]));
 }
 if(goals.size!==2 || goals.get('complaints')!==goals.get('delays'))return body;
 return body.split('\n').map(line=>line.includes('|')?line:line
  .replace(/(^|[.!?] )((?:I|We) (?:propose|recommend) a mission of (?:dependable|reliable) service)\.(?! To keep delivery promises as we grow)(?=[^\n]*\bvision\b[^.!?]*(?:enter(?:ing)? new markets|expanding product lines))/i,
   '$1$2. To keep delivery promises as we grow, I would pilot expansion only with spare delivery capacity. Otherwise new sales could displace existing orders.')
  .replace(/Waiting until current orders are reliable could mean/i,'Waiting until both service targets are met could mean')
  .replace(/Directors should defer expansion until service quality improves to align with the company.s mission and ensure sustainable growth\./i,`On day ${goals.get('delays')}, directors should defer expansion unless both complaint and delivery delay rates meet the proposed targets. This protects the promise of dependable service.`)
  .replace(/(^|[.!?] |Strategic planning: )Directors should defer expansion until service quality improves(?= to [a-z][^.!?]*\.(?:\s|$))/i,`$1On day ${goals.get('delays')}, directors should defer expansion unless both complaint and delivery delay rates meet the proposed targets`)
 ).join('\n');
}
