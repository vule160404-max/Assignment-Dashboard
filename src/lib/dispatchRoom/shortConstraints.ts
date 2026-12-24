/** Closed, evidence-backed grammars: unconsumed qualifiers make a task unsupported. */
export interface ConstraintEvidence {
  variable: string;
  raw: string;
  start: number;
  end: number;
  value: number;
}
export interface ShortConstraintSolution {
  kind: 'capacity' | 'comparison' | 'margin' | 'weighted' | 'voluntary' | 'rates' | 'retry' | 'savings' | 'threshold' | 'bounds' | 'circuit' | 'campaign' | 'sampling' | 'necessary-condition';
  content: string;
  values: Record<string, number>;
  evidence: ConstraintEvidence[];
}
const words = ['zero','one','two','three','four','five','six','seven','eight','nine','ten',
  'eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen','twenty'];
const tens=['twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
const numeric=`(?:\\d+(?:\\.\\d{1,2})?|${words.join('|')}|(?:${tens.join('|')})(?:[- ](?:${words.slice(1,10).join('|')}))?)`;
function readQuantity(raw:string){
 if(/^\d/.test(raw))return Number(raw);
 if(/^none$/i.test(raw))return 0;
 const [base,unit]=raw.toLowerCase().split(/[- ]/);
 const i=tens.indexOf(base);
 return i<0?words.indexOf(base):(i+2)*10+(unit?words.indexOf(unit):0);
}
const number = (name: string) => `(?<${name}>${numeric})`;
const format = (value: number) => String(Number(value.toFixed(6)));
const integer = (value: number) => Number.isSafeInteger(value) && value >= 0;
const close = (a: number, b: number) => Math.abs(a-b) <= 1e-10 * Math.max(1,Math.abs(a),Math.abs(b));

function extract(prompt: string, clauses: string[]) {
  const match = new RegExp(`^\\s*${clauses.join('\\s+')}\\s*$`, 'id').exec(prompt);
  if (!match?.groups || !match.indices?.groups) return null;
  const values: Record<string, number> = {};
  const evidence: ConstraintEvidence[] = [];
  for (const [variable, raw] of Object.entries(match.groups)) {
    const value = readQuantity(raw);
    if (!Number.isFinite(value) || value < 0 || value > 1e6) return null;
    const [start,end] = match.indices.groups[variable];
    values[variable] = value;
    evidence.push({variable,raw,start,end,value});
  }
  return {values,evidence};
}

function sampling(prompt: string): ShortConstraintSolution | null {
  const parsed = extract(prompt, [
    `(?:In a sampling-theory exercise,?\\s+)?(?:independently\\s+)?select ${number('departmentsSelected')} of ${number('departmentsTotal')} (?:fictional )?departments uniformly without replacement, then ${number('studentsSelected')} of ${number('studentsPerDepartment')} students uniformly within each selected department\\.`,
    "(?:Find|Calculate) one student's inclusion probability and the expected sample size\\.",
    'Does this design alone remove nonresponse bias\\?',
    'Do not invent responses\\.'
  ]);
  if (!parsed) return null;
  const {departmentsSelected:d,departmentsTotal:D,studentsSelected:s,studentsPerDepartment:S} = parsed.values;
  if (!Object.values(parsed.values).every(integer) || D <= 0 || S <= 0 || d > D || s > S) return null;
  const probability = (d/D)*(s/S), sampleSize = d*s, population = D*S;
  if (!close(population*probability,sampleSize)) return null;
  return {kind:'sampling',evidence:parsed.evidence,values:{...parsed.values,probability,sampleSize,population},
    content:`One student's inclusion probability = (${d}/${D}) * (${s}/${S}) = ${format(probability)}. The selected sample size is fixed: ${d} * ${s} = ${sampleSize} students; its expectation is therefore ${sampleSize}. Cross-check: population ${population} * inclusion probability = ${sampleSize}. This design alone does not remove nonresponse bias: respondents and nonrespondents within the selected sample may differ in relevant characteristics. The actual number of respondents and their answers are unknown. Random selection does not guarantee random response.`};
}

function necessaryCondition(prompt: string): ShortConstraintSolution | null {
  const parsed = extract(prompt, [
    `(?:In a fictional classroom rule,?\\s+)?an application is accepted only if the fee is paid and either ${number('requiredCredits')} credits are completed or a waiver is granted\\.`,
    `A has paid, completed ${number('aCredits')} credits?, and has a waiver\\.`,
    `B has ${number('bCredits')} credits? but has not paid\\.`,
    'Decide both cases using only this rule\\.'
  ]);
  if (!parsed || !Object.values(parsed.values).every(integer) || parsed.values.requiredCredits <= 0) return null;
  return {kind:'necessary-condition',evidence:parsed.evidence,values:parsed.values,
    content:`Let P mean accepted, F mean fee paid, C mean ${parsed.values.requiredCredits} credits completed, and W mean waiver granted. The rule is P implies F AND (C OR W). A: fee paid and waiver granted, so the necessary condition holds, but acceptance is undetermined; the rule does not supply the converse. B: fee not paid, so the necessary condition fails and B cannot be accepted under this rule. A waiver substitutes for credits, not for the fee. Meeting a necessary condition alone never establishes a sufficient condition.`};
}

/** Null means no deterministic revision is justified; it is not an auditor decision. */
export function solveShortConstraints(prompt: string): ShortConstraintSolution | null {

  if (prompt.length > 1800) return null;
  const task=prompt.replace(/(?:\s+(?:Answer in (?:plain )?English in (?:about )?\d+ words|Give the steps, units where relevant, a check and a conclusion|Use only the stated inputs)\.)+\s*$/i,'');
  return staffingCapacity(task) ?? returnComparison(task) ?? grossMargin(task) ?? weighted(task) ?? voluntary(task) ?? rates(task) ?? releasedCounts(task) ?? retryCounts(task) ?? savings(task) ?? parallelPair(task) ?? entry(task) ?? bounds(task) ?? threshold(task) ?? circuit(task) ?? campaign(task) ?? sampling(task) ?? necessaryCondition(task);
}

function campaign(prompt: string): ShortConstraintSolution | null {
  const parsed = extract(prompt, [
    `(?:In a classroom simulation,?\\s+)?(?:a\\s+)?campaign costs ${number('fixed')} credits and (?:yields|generates) ${number('orders')} orders at ${number('price')} credits each\\.`,
    `${number('refunds')} orders are fully refunded\\.`,
    `Each retained order has a variable cost of ${number('variable')} credits; refunded orders have no other cost\\.`,
    '(?:Calculate|Find) net contribution after campaign cost and the minimum retained orders needed to break even\\.'
  ]);
  if (!parsed) return null;
  const {fixed,orders,price,refunds,variable} = parsed.values;
  if (!integer(orders) || !integer(refunds) || refunds > orders || price <= 0) return null;
  // Integer cents prevent a floating-point quotient from adding a spurious order.
  const fixedCents = Math.round(fixed*100), priceCents = Math.round(price*100);
  const variableCents = Math.round(variable*100), margin = priceCents-variableCents;
  if (margin <= 0) return null;
  const retained = orders-refunds;
  const refundAmount = refunds*priceCents/100;
  const revenue = retained*priceCents/100, variableCost = retained*variableCents/100;
  const net = (retained*margin-fixedCents)/100;
  const breakEven = Math.ceil(fixedCents/margin);
  if (breakEven*margin < fixedCents || (breakEven > 0 && (breakEven-1)*margin >= fixedCents)) return null;
  return {kind:'campaign',evidence:parsed.evidence,
    values:{...parsed.values,retained,refundAmount,revenue,variableCost,net,breakEven},
    content:`Refunds = ${refunds} * ${price} = ${format(refundAmount)} credits. Retained orders = ${orders} - ${refunds} = ${retained}. Retained revenue = ${format(revenue)} credits; variable cost = ${format(variableCost)} credits. Net contribution after campaign cost = ${format(revenue)} - ${format(variableCost)} - ${fixed} = ${format(net)} credits. Each retained order contributes ${format(margin/100)} credits toward campaign cost. Break-even requires ceiling(${fixed} / ${format(margin/100)}) = ${breakEven} retained orders. At that count profit is ${format((breakEven*margin-fixedCents)/100)} credits.${breakEven > 0 ? ` One fewer gives ${format(((breakEven-1)*margin-fixedCents)/100)} credits, so the minimum is verified.` : ''}`};
}

function circuit(prompt: string): ShortConstraintSolution | null {
  const parsed = extract(prompt, [
    `(?:In an ideal circuit,?\\s+)?(?:a\\s+)?${number('series')}-ohm resistor is in series with a parallel (?:pair|combination) of ${number('first')}-ohm and ${number('second')}-ohm resistors across a ${number('voltage')}-volt source\\.`,
    '(?:Find|Calculate) source current and each branch current,? then check power balance\\.'
  ]);
  if (!parsed) return null;
  const {series,first,second,voltage} = parsed.values;
  if (Math.min(series,first,second,voltage) <= 0) return null;
  const parallel = first*second/(first+second);
  const total = series+parallel;
  const current = voltage/total;
  const branchVoltage = current*parallel;
  const current1 = branchVoltage/first, current2 = branchVoltage/second;
  const seriesPower = current*current*series;
  const power1 = current1*current1*first, power2 = current2*current2*second;
  const sourcePower = voltage*current;
  if (!close(current,current1+current2) || !close(sourcePower,seriesPower+power1+power2)) return null;
  return {kind:'circuit',evidence:parsed.evidence,
    values:{...parsed.values,parallel,total,current,branchVoltage,current1,current2,seriesPower,power1,power2,sourcePower},
    content:`Parallel resistance = ${format(parallel)} ohms; total = ${format(total)} ohms. Source current = ${format(current)} A. The series voltage drop leaves ${format(branchVoltage)} V across both branches. Branch currents (${first} ohms, ${second} ohms) = ${format(current1)} A and ${format(current2)} A; their sum equals source current. Series resistor power = ${format(seriesPower)} W; branch powers = ${format(power1)} W and ${format(power2)} W. Total resistor power = ${format(sourcePower)} W, matching source power V * I = ${format(sourcePower)} W. Displayed decimals are rounded; checks use unrounded values.`};
}
function entry(prompt:string):ShortConstraintSolution|null {
  const rule=/^\s*(?:In a fictional game, )?holding ((?:a|an) (?:[a-z]+ ){0,2}(?:pass|badge|invitation|ticket|permit)) is necessary to ((?:enter|access|attend|use) the [a-z]+)\. No other entry rule is provided\. ([a-z]+) holds \1 and ([a-z]+) does not\. Decide for each player whether entry is guaranteed, impossible or undetermined and explain why\.\s*$/i.exec(prompt);
  if(!rule)return null;
  const [,credential,action,holder,other]=rule;
  if(holder.toLowerCase()===other.toLowerCase())return null;
  return {kind:'necessary-condition',values:{},evidence:[],
    content:`${holder}: undetermined. ${other}: impossible. To ${action}, a player must hold ${credential}. The implication runs from entry to possession. Since ${other} lacks the required credential, allowing entry would contradict the rule. ${holder} meets the requirement, but it is never stated to be sufficient. Both admitting and refusing ${holder} are consistent with the stated rule. This checks why entry cannot be guaranteed from possession alone.`};
}

function threshold(prompt:string):ShortConstraintSolution|null {
  const parsed=extract(prompt,[
    `(?:A |The )?(?:pop-up stand|booth|stand|venue|theater|club) sells tickets at ${number('price')} credits per ticket\\.`,
    `(?:Venue )?rent is ${number('fixed')} credits,? and the printing cost per ticket sold is ${number('cost')} credits\\.`,
    `For ${number('sold')} tickets sold (?:calculate|find) profit and the minimum whole-ticket sales to avoid a loss\\.`,
    'Verify the threshold on both sides\\.'
  ]);
  if(!parsed)return null;
  const {price,fixed,cost,sold}=parsed.values;
  const margin=Math.round(price*100)-Math.round(cost*100),rent=Math.round(fixed*100);
  if(!integer(sold)||margin<=0||rent<=0)return null;
  const profit=(qty:number)=>(qty*margin-rent)/100;
  const breakEven=Math.ceil(rent/margin),below=profit(breakEven-1),at=profit(breakEven),net=profit(sold);
  if(below>=0||at<0)return null;
  const check=(n:number)=>`${n} tickets: ${n} * ${price} - (${fixed} + ${n} * ${cost}) = ${profit(n)} credits`;
  return {kind:'threshold',evidence:parsed.evidence,values:{...parsed.values,breakEven,below,at,net},
    content:`After printing, each ticket contributes ${margin/100} credits toward rent. Profit for ${check(sold)}. Avoiding a loss includes zero profit. Sales must therefore reach at least ${fixed} / ${margin/100} tickets. Rounding up to a whole ticket gives a minimum of ${breakEven}. Check both sides using the printing cost at each sales volume. At ${check(breakEven-1)}. At ${check(breakEven)}. Profit rises with each sale, so no smaller quantity works.`};
}
function bounds(prompt:string):ShortConstraintSolution|null {
  const activity=/\breport (walking|cycling) to (?:work|school)\./i.exec(prompt)?.[1]?.toLowerCase();
  if(!activity)return null;
  const label=activity==='walking'?'walker':'cyclist';
  const parsed=extract(prompt,[
    `Of ${number('total')} selected individuals, ${number('respondents')} respond\\.`,
    `Of the respondents, ${number('count')} report ${activity} to (?:school|work)\\.`,
    `(?:Calculate|Find) response rate and ${label} share among respondents\\.`,
    `Bound the ${label} share among all ${number('denominator')} without assuming anything about the missing answers\\.`,
    'Explain whether the exact overall share is known\\.'
  ]);
  if(!parsed)return null;
  const {total,respondents,count,denominator}=parsed.values;
  if(!Object.values(parsed.values).every(integer)||total!==denominator||count>respondents||respondents>total||!respondents)return null;
  const missing=total-respondents,responseRate=100*respondents/total,observedShare=100*count/respondents;
  const lower=100*count/total,upper=100*(count+missing)/total;
  const conclusion=missing?`There are ${missing} missing answers. If none of those individuals qualify, the share is ${count}/${total} (${format(lower)}%). If all qualify, it is ${count+missing}/${total} (${format(upper)}%). Both extremes fit the data. The exact overall share is unknown because nothing establishes how many of the missing individuals qualify.`:`Everyone responded, so the overall share is known. Both bounds equal ${format(lower)}%.`;
  return {kind:'bounds',values:{...parsed.values,missing,responseRate,observedShare,lower,upper},evidence:parsed.evidence,
    content:`The response rate is ${respondents}/${total} (${format(responseRate)}%). Among respondents, the ${label} share is ${count}/${respondents} (${format(observedShare)}%). For the full sample, the denominator stays at ${total}. ${conclusion}`};
}
function savings(prompt:string):ShortConstraintSolution|null {
 const parsed=extract(prompt,[
  `A savings balance of ${number('opening')} tokens earns ${number('rate')} percent interest at each year end\\.`,
  `Immediately after the interest, (?:remove|withdraw) ${number('amount')} tokens\\.`,
  `Repeat for ${number('years')} years\\.`,
  '(?:Calculate|Find) the closing balance and total interest and check using net cash flows\\. No fees\\.'
 ]);
 if(!parsed)return null;
 const {opening,rate,amount,years}=parsed.values;
 if(!integer(years)||years<1||years>4||rate>100)return null;
 let closing=opening,interest=0;
 const steps=[];
 for(let year=1;year<=years;year++){
  const earned=closing*rate/100,next=closing+earned-amount;
  if(next<0||Math.abs(earned-Number(format(earned)))>1e-9)return null;
  steps.push(`Year ${year} earns ${format(closing)} * ${rate}% = ${format(earned)} tokens. After withdrawal the balance is ${format(next)} tokens.`);
  closing=Number(format(next));interest=Number(format(interest+earned));
 }
 const out=amount*years;
 if(!close(opening+interest-out,closing))return null;
 return {kind:'savings',evidence:parsed.evidence,values:{...parsed.values,closing,interest},content:`Interest is credited before each withdrawal of ${amount} tokens. ${steps.join(' ')} Total interest is ${interest} tokens. To check the closing balance, subtract all ${years} withdrawals from the opening balance plus interest. Net cash flows give ${opening} + ${interest} - ${format(out)} = ${closing} tokens, matching the final balance.`};
}
function parallelPair(prompt:string):ShortConstraintSolution|null {
 const parsed=extract(prompt,[
  `(?:For a classroom circuit, )?connect two resistors of ${number('first')} ohms and ${number('second')} ohms in parallel to an ideal ${number('voltage')} V supply\\.`,
  '(?:Find|Calculate) the two currents, equivalent resistance and total power\\.',
  'Check against the sum of the two resistor powers\\.'
 ]);
 if(!parsed)return null;
 const {first,second,voltage}=parsed.values;
 if(Math.min(first,second,voltage)<=0)return null;
 const a=voltage/first,b=voltage/second,total=a+b,resistance=first*second/(first+second);
 const power=voltage*total,left=voltage**2/first,right=voltage**2/second;
 if(!close(total,voltage/resistance)||!close(power,left+right))return null;
 return {kind:'circuit',evidence:parsed.evidence,values:{...parsed.values,a,b,total,resistance,power,left,right},content:`Both branches have the full ${voltage} V across them. By Ohm's law, the currents are ${voltage}/${first} = ${format(a)} A and ${voltage}/${second} = ${format(b)} A. They add to ${format(total)} A. The equivalent resistance is 1/(1/${first} + 1/${second}) = ${format(resistance)} ohms. Supply power is voltage times total current, or ${format(power)} W. As a check, dividing squared voltage by each resistance gives ${format(left)} W and ${format(right)} W. Their sum matches ${format(power)} W before rounding.`};
}
function rates(prompt:string):ShortConstraintSolution|null {
 const p=extract(prompt,[
 `A print service charges ${number('a')} credits plus ${number('b')} per page\\.`,
 `A competing service charges ${number('c')} credits plus ${number('d')} per page\\.`,
 `At what whole page count do costs match, and which option costs less at ${number('n')} pages\\?`,
 'Show both totals and the saving\\.'
 ]);
 if(!p)return null;
 const {a,b,c,d,n}=p.values;
 const cents=(v:number)=>Math.round(v*100);
 const crossing=(cents(c)-cents(a))/(cents(b)-cents(d));
 if(!integer(crossing)||!integer(n))return null;
 const cost=(x:number,y:number,q:number)=>(cents(x)+q*cents(y))/100;
 const firstTotal=cost(a,b,n),secondTotal=cost(c,d,n),saving=Math.abs(cents(firstTotal)-cents(secondTotal))/100;
 const equal=cost(a,b,crossing);
 if(equal!==cost(c,d,crossing))return null;
 const decision=saving?`The ${firstTotal<secondTotal?'first':'second'} service saves ${saving} credits.`:'Neither service is cheaper.';
 return {kind:'rates',evidence:p.evidence,values:{...p.values,crossing,firstTotal,secondTotal,saving},content:`Equating the two prices gives ${a} + ${b}q = ${c} + ${d}q, where q counts pages. Dividing the difference in fixed fees by the difference in page rates gives ${crossing} pages. Both quotes are then ${equal} credits. At ${n} pages the first costs ${a} + ${b} * ${n} = ${firstTotal} credits and the second costs ${c} + ${d} * ${n} = ${secondTotal} credits. ${decision}`};
}
function retryCounts(prompt:string):ShortConstraintSolution|null {
 const p=extract(prompt,[
 `A packing line processes ${number('rate')} parcels per hour for ${number('minutes')} minutes\\.`,
 `${number('rejects')} parcels need rework\\.`,
 `Of those ${number('subset')}, ${number('recovered')} pass on retry\\.`,
 'Count distinct parcels accepted immediately and by the end, and give the final acceptance percentage of original parcels\\.',
 'Explain your denominator\\.'
 ]);
 if(!p)return null;
 const {rate,minutes,rejects,subset,recovered}=p.values;
 const total=rate*minutes/60;
 if(![total,rejects,recovered].every(integer)||!total||subset!==rejects||rejects>total||recovered>rejects)return null;
 const immediate=total-rejects,accepted=immediate+recovered,remaining=rejects-recovered;
 if(accepted+remaining!==total)return null;
 const percent=100*accepted/total;
 return {kind:'retry',values:{...p.values,total,immediate,accepted,remaining,percent},evidence:p.evidence,content:`At ${rate} parcels per hour, the line processes ${rate} * ${minutes} / 60 = ${total} distinct parcels. Removing the ${rejects} that need rework leaves ${immediate} accepted immediately. The retry adds ${recovered} successes, bringing final acceptance to ${accepted} parcels. As a check, ${remaining} still fail and ${accepted} + ${remaining} = ${total}. The final acceptance rate is ${accepted}/${total}, or ${Number(percent.toFixed(2))}%. The denominator stays at ${total} because each retry concerns an original parcel already counted.`};
}

function weighted(prompt:string):ShortConstraintSolution|null {
  const parsed=extract(prompt,[
    `Class A has ${number('a')} students with mean score ${number('x')}\\.`,
    `Class B has ${number('b')} students with mean score ${number('y')}\\.`,
    `A score of ${number('actual')} in class [AB] was entered as ${number('recorded')} when these means were calculated\\.`,
    '(?:Recompute|Calculate) the combined mean and (?:show|explain) why averaging the two published means fails\\.'
  ]) ?? extract(prompt,[
    `Two (?:workshops|classes|groups) reported (?:average|mean) scores of ${number('x')} for ${number('a')} (?:learners|students) and ${number('y')} for ${number('b')} (?:learners|students)\\.`,
    `In the (?:first|second) (?:workshop|class|group), a (?:mark|score) recorded as ${number('recorded')} should have been ${number('actual')}\\.`,
    '(?:Find|Calculate) the corrected (?:overall|combined) mean\\.',
    'Explain why the midpoint of the reported averages is unreliable\\.'
  ]);
  if(!parsed){
    const aggregate=extract(prompt,[
      'A school recorded two group averages\\.',
      `The first ${number('a')} pupils averaged ${number('x')} and the next ${number('b')} averaged ${number('y')}\\.`,
      `One mark was typed as ${number('recorded')} instead of ${number('actual')}\\.`,
      `What is the corrected mean across all ${number('total')} pupils\\?`,
      'Explain the correction\\.'
    ]);
    if(!aggregate)return null;
    const {a,b,x,y,recorded,actual,total}=aggregate.values;
    if(!integer(a)||!integer(b)||!a||!b||a+b!==total)return null;
    const possible=(n:number,avg:number)=>n===1?close(avg,recorded):n*avg>=recorded;
    if(!possible(a,x)&&!possible(b,y))return null;
    const published=a*x+b*y, corrected=published-recorded+actual,mean=corrected/total;
    return {kind:'weighted',values:{...aggregate.values,published,corrected,mean},evidence:aggregate.evidence,
      content:`The two reported totals are ${a} × ${x} = ${format(a*x)} and ${b} × ${y} = ${format(b*y)}. Together they give ${format(published)} points. The question does not identify which group contains the error. Replace the mark once in the combined total: ${format(published)} − ${recorded} + ${actual} = ${format(corrected)}. This changes the points by ${format(actual-recorded)} without adding a pupil. The count remains ${a} + ${b} = ${total}, so the corrected mean is ${format(corrected)} / ${total} = ${format(mean)} points.`};
  }
;
  const {a,b,x,y,actual,recorded}=parsed.values;
  if(!integer(a)||!integer(b)||!a||!b)return null;
  const first=/in class A was|in the first/i.test(prompt);
  const published=first?a*x:b*y, other=first?b*y:a*x;
  if(published<recorded||((first?a:b)===1&&!close(published,recorded)))return null;
  const corrected=published-recorded+actual, mean=(corrected+other)/(a+b);
  const naive=(x+y)/2;
  const comparison=close(naive,mean)?'happens to agree here':'does not give the corrected mean';
  return {kind:'weighted',evidence:parsed.evidence,values:{...parsed.values,published,corrected,mean,naive},
    content:`The published totals are ${a} × ${x} = ${format(a*x)} for group A and ${b} × ${y} = ${format(b*y)} for group B. In group ${first?'A':'B'}, replace the recorded score once. The corrected total is ${format(published)} − ${recorded} + ${actual} = ${format(corrected)}. The combined mean is (${format(other)} + ${format(corrected)}) / ${a+b} = ${format(mean)} points. Simply averaging the published means gives ${format(naive)}, which ${comparison}. It ignores the correction and gives each group equal weight. Each learner should count once, so the group weights are ${a}/${a+b} and ${b}/${a+b}.`};
}

function voluntary(prompt:string):ShortConstraintSolution|null {
  const parsed=extract(prompt,[
    `Of ${number('total')} users, ${number('trained')} chose training and ${number('done')} of those finished the task\\.`,
    `Of the other users ${number('otherDone')} finished\\.`,
    '(?:Calculate|Compute) both completion rates, the percentage-point gap and the relative (?:increase|change) against the untrained group\\.',
    'Can training be credited with causing the difference\\? Explain why\\.'
  ]);
  if(!parsed){
    const groups=extract(prompt,[
     'A (?:tutorial|workshop|course) was optional\\.',
     `Of ${number('trained')} who opted in, ${number('done')} completed the (?:project|task)\\.`,
     `Of ${number('other')} who declined, ${number('otherDone')} completed it\\.`,
     'Compare completion in the first group against the second, giving the signed difference in percentage points and the signed relative change\\.',
     'Is a causal conclusion justified\\?'
    ]) ?? extract(prompt,[
     `A voluntary (?:mentoring|coaching|training) program enrolled ${number('trained')} people and ${number('done')} succeeded\\.`,
     `(?<otherDone>none|${numeric}) of the ${number('other')} nonparticipants succeeded\\.`,
     'Compare success rates in percentage points and as a relative increase over nonparticipants\\.',
     'Discuss what the design allows us to infer\\.'
    ]);
    if(!groups||!Object.values(groups.values).every(integer))return null;
    const {trained:n,done:x,other:m,otherDone:y}=groups.values;
    if(!n||!m||x>n||y>m)return null;
    const rate=100*x/n,baseline=100*y/m,gap=100*(x*m-y*n)/(n*m);
    const relative=y?100*(x*m-y*n)/(n*y):null;
    const signed=(v:number)=>(v>0?'+':'')+format(v);
    const change=relative===null?'Relative change is undefined because the baseline is zero.':`Dividing the unrounded gap by the second rate and multiplying by 100 gives ${signed(relative)}% relative change.`;
    return {kind:'voluntary',evidence:groups.evidence,values:{...groups.values,rate,baseline,gap,...(relative===null?{}:{relative})},
      content:`Participants: ${x}/${n} = ${format(rate)}%. Nonparticipants: ${y}/${m} = ${format(baseline)}%. Subtracting the second rate from the first gives ${signed(gap)} percentage points. ${change} As a check, adding the signed gap to the baseline recovers the participant rate. This is an association. Self-selection prevents a causal conclusion because prior motivation could influence both participation and success.`};
  }
;
  const {total,trained,done,otherDone}=parsed.values;
  const other=total-trained;
  if(!Object.values(parsed.values).every(integer)||trained<=0||other<=0||done>trained||otherDone>other)return null;
  const rate=100*done/trained, baseline=100*otherDone/other;
  const delta=done*other-otherDone*trained;
  const gap=100*delta/(trained*other);
  const relative=otherDone?100*delta/(trained*otherDone):null;
  const change=relative===null?'Relative change is undefined because the baseline is zero.':`Dividing the unrounded gap by the untrained rate gives ${format(Math.abs(relative))}% ${delta<0?'lower':delta>0?'higher':'change'} relative to that baseline.`;
  return {kind:'voluntary',evidence:parsed.evidence,values:{...parsed.values,other,rate,baseline,gap,...(relative===null?{}:{relative})},
    content:`The untrained group has ${total} − ${trained} = ${other} users. Completion was ${done}/${trained} = ${format(rate)}% with training and ${otherDone}/${other} = ${format(baseline)}% without it. The trained rate differs by ${format(Math.abs(gap))} percentage points${delta<0?' below':delta>0?' above':' from'} the untrained rate. ${change} This comparison cannot establish causation. Users chose training, so self-selection could affect the result. For example, prior motivation might influence both participation and completion. Random assignment would help separate those effects.`};
}

function releasedCounts(prompt:string):ShortConstraintSolution|null {
 const p=extract(prompt,[
  `A (?:depot|warehouse) (?:saw|received) ${number('total')} boxes\\.`,
  `${number('held')} were held for inspection\\.`,
  `Of those held, ${number('first')} were released on Monday and another ${number('second')} on Tuesday\\.`,
  'The other boxes were released immediately\\.',
  'What fraction of distinct boxes had been released by Tuesday\\?',
  'Reconcile the count with those still held\\.'
 ]) ?? extract(prompt,[
  `Of ${number('total')} packages, ${number('held')} initially failed inspection\\.`,
  `${number('first')} of those passed a second inspection and ${number('second')} more passed a third one\\.`,
  'How many unique packages have passed in total\\?',
  'Give both the final pass rate and the number still failing\\.',
  'Explain why the denominator does not change\\.'
 ]);
 if(!p||!Object.values(p.values).every(integer))return null;
 const {total,held,first,second}=p.values;
 if(!total||held>total||first+second>held)return null;
 const immediate=total-held,accepted=immediate+first+second,remaining=held-first-second;
 if(accepted+remaining!==total)return null;
 if(/initially failed inspection/i.test(prompt))return {
  kind:'retry',evidence:p.evidence,values:{...p.values,immediate,accepted,remaining},
  content:`The first inspection cleared ${total} - ${held} = ${immediate} packages. Of the initial failures, ${first} passed on the second inspection and ${second} more on the third. This yields ${immediate} + ${first} + ${second} = ${accepted} unique passes, or ${accepted}/${total} = ${format(100*accepted/total)}%. Reinspection adds no new packages to the denominator. Still failing: ${held} - ${first} - ${second} = ${remaining}. Check: ${accepted} + ${remaining} = ${total}.`
 };
 return {kind:'retry',values:{...p.values,immediate,accepted,remaining},evidence:p.evidence,
  content:`Of ${total} distinct boxes, ${total} - ${held} = ${immediate} were released immediately. The Monday and Tuesday releases came from the held group, so they add no new boxes to the denominator. By Tuesday, ${immediate} + ${first} + ${second} = ${accepted} had been released, a fraction of ${accepted}/${total} (about ${format(100*accepted/total)}%). Still held: ${held} - ${first} - ${second} = ${remaining}. The check is ${accepted} + ${remaining} = ${total}.`};
}

function grossMargin(prompt:string):ShortConstraintSolution|null {
  const pct = '(?: percent|%)';
  const parsed=extract(prompt,[
    `A (?:shop|store|retailer) pays ${number('cost')} per (?:unit|item|lamp|book|shirt|box) and wants gross profit equal to ${number('margin')}${pct} of the selling price\\.`,
    `(?:Calculate|Find) (?:its|the) selling price and explain why adding ${number('markup')}${pct} to cost is (?:not sufficient|insufficient)\\.`
  ]);
  if(!parsed)return null;
  const {cost,margin,markup}=parsed.values;
  if(cost<=0 || margin<=0 || margin>=100 || markup!==margin)return null;
  const price=cost*100/(100-margin),alternative=cost*(100+markup)/100;
  const achieved=100*markup/(100+markup);
  if(!close(price*(1-margin/100),cost) || format(price)===format(alternative))return null;
  const percent=Number(achieved.toFixed(2))===margin?format(achieved):Number(achieved.toFixed(2));
  return {kind:'margin',evidence:parsed.evidence,values:{...parsed.values,price,alternative,achieved},
    content:`Gross margin uses the selling price as its denominator. Cost therefore accounts for ${format(100-margin)}% of the price. Dividing ${cost} by ${format(1-margin/100)} gives a selling price of ${format(price)}${price===Number(format(price))?'':' (rounded)'}. Adding ${markup}% to cost instead gives ${format(alternative)}, with gross profit of ${format(alternative-cost)}. Dividing that profit by ${format(alternative)} gives a margin of about ${percent}%, below the required ${margin}%.`};
}

function staffingCapacity(task:string):ShortConstraintSolution|null {
 const p=extract(task,[
  `A (?:help|service) desk (?:gets|receives) ${number('tickets')} tickets per day\\. Each ticket takes ${number('minutes')} minutes\\.`,
  `Each agent has a ${number('hours')}[ -]hour shift but spends ${number('share')}(?: percent|%) of it in meetings\\.`,
  'What is the minimum whole number of agents required per day\\? (?:Assume work divides evenly and there is no backlog|Each ticket must be completed by one agent within a single shift\\. There is no backlog)\\. Explain why this is a lower bound\\.'
 ]);
 if(!p)return null;
 const {tickets,minutes,hours,share}=p.values;
 if(!integer(tickets)||!tickets||!minutes||!hours||hours>24||share>=100)return null;
 const demand=Math.round(tickets*minutes*100)*10000;
 const capacity=Math.round(hours*100)*60*Math.round((100-share)*100);
 const available=capacity/1e6;
 if (/each ticket must be completed by one agent/i.test(task)) {
  // Compare integer micro-minutes so an exact fit such as 288 / 0.1 stays exact.
  const perAgent=Math.floor(capacity/(Math.round(minutes*100)*10000));
  if(!perAgent)return null;
  const agents=Math.ceil(tickets/perAgent);
  const fewer=(agents-1)*perAgent;
  return {kind:'capacity',evidence:p.evidence,values:{...p.values,agents,available,perAgent},
   content:`The minimum is ${agents} ${agents===1?'agent':'agents'} per day. Each shift provides ${format(hours*60)} minutes. After ${share}% meeting time, ${available} minutes remain. At ${minutes} minutes per ticket, one agent can complete ${perAgent} whole ${perAgent===1?'ticket':'tickets'}. Spare minutes cannot be pooled across agents. Dividing ${tickets} by ${perAgent} and rounding up gives ${agents}. With one fewer agent, capacity would be ${fewer} of ${tickets} tickets. This is a lower bound because uneven arrivals or interruptions could reduce throughput.`};
 }
 const agents=Math.ceil(demand/capacity);
 if(!Number.isSafeInteger(demand)||!Number.isSafeInteger(agents*capacity))return null;
 return {kind:'capacity',evidence:p.evidence,values:{...p.values,agents,available},content:`The minimum is ${agents} ${agents===1?'agent':'agents'} per day. Processing ${tickets} tickets at ${minutes} minutes each requires ${format(demand/1e6)} minutes. Each shift lasts ${format(hours*60)} minutes. After allowing ${share}% for meetings, each agent has ${available} minutes available. Dividing demand by that capacity and rounding up gives ${agents}. One fewer would leave ${format((demand-(agents-1)*capacity)/1e6)} minutes uncovered. This is a lower bound because uneven arrivals or absences could require extra cover.`};
}

function returnComparison(task:string):ShortConstraintSolution|null {
 const months='january february march april may june july august september october november december'.split(' ');
 const dates=Array.from(task.toLowerCase().matchAll(/\bin ([a-z]+)\b/g),m=>months.indexOf(m[1])).filter(i=>i>=0);
 if(dates.length!==3||dates[0]!==dates[2]||dates[1]>=dates[2])return null;
 const month=`(?:${months.join('|')})`;
 const p=extract(task,[
  `A library introduced reminders in ${month}\\.`,
  `Late returns fell from ${number('before')} of ${number('first')} loans in ${month} to ${number('after')} of ${number('last')} in ${month}\\.`,
  'Calculate the change in percentage points and the relative reduction in the late return rate\\. Can the library attribute the change to reminders\\? Suggest a credible test\\.'
 ]);
 if(!p)return null;
 const {before,first,after,last}=p.values;
 if(![before,first,after,last].every(Number.isSafeInteger)||!first||!last||!before||before>first||after>last)return null;
 const difference=before*last-after*first;
 if(difference<=0||!Number.isSafeInteger(first*last))return null;
 const delta=-100*difference/(first*last),reduction=100*difference/(before*last);
 return {kind:'comparison',values:{...p.values,delta,reduction},evidence:p.evidence,content:`Late returns fell from ${before} of ${first} loans (${format(100*before/first)}%) to ${after} of ${last} (${format(100*after/last)}%). The fall was ${format(-delta)} percentage points, a ${format(reduction)}% reduction relative to the original rate. The comparison cannot establish that reminders caused the change because borrower mix may have shifted. Randomly assign eligible borrowers to receive reminders or continue without reminders over the same period. Compare overdue loans as a share of all loans in each group using the same deadline rule.`};
}
