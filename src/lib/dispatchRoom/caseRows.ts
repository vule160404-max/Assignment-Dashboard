import {namedDepartments} from './requiredTables';

type Ask = (task: string) => Promise<string>;
type Metric = {formula: string; departments: string[]};
// Definitions are proposed measurement conventions, never observed case results.
const metrics: Record<string, Metric> = {
  complaints: {formula: '(orders with complaints / completed orders) x 100; count each order once within a fixed follow-up window: within 24 hours of completion', departments: ['customer service', 'operations']},
  'customer complaints': {formula: '(orders with complaints / completed orders) x 100; count each order once within a fixed follow-up window: within 24 hours of completion', departments: ['customer service', 'operations']},
  'delivery delays': {formula: '(orders late against the promised time, including overdue / orders due this period) x 100', departments: ['operations']},
  'stock-outs': {formula: '(scheduled item-location checks finding no available stock / all scheduled item-location checks) x 100; fix the item list and check frequency', departments: ['purchasing', 'operations']},
  'staff turnover': {formula: '(departures in 14 days / average headcount over the same 14-day period) x 100', departments: ['hr', 'operations']},
  absenteeism: {formula: '(absent employee-days / employee-days scheduled during the same period) x 100', departments: ['hr', 'operations']},
  'budget variance': {formula: '((actual spending - approved budget) / approved budget) x 100; positive = overspend; match scope and period', departments: ['finance']},
};
// Safe proposed mechanisms are metric conventions, not claims about the case.
const metricMechanisms: Record<string, {topic: RegExp; department: string; team: string; decision: string}> = {
  complaints: {topic: /complaint|customer response/i, department: 'Trace each complaint and fix its recurring cause', team: 'Check one order per shift for repeat complaint causes before release', decision: 'assign complaint follow-up'},
  'delivery delays': {topic: /delivery|overdue|promised|dispatch/i, department: 'Reassign each at-risk delivery before its deadline', team: 'Check one at-risk delivery per shift before dispatch', decision: 'reallocate delivery capacity'},
  'stock-outs': {topic: /stock|replenish|inventory/i, department: 'Check each stock shortage and assign replenishment', team: 'Verify one replenishment handover per shift if available', decision: 'adjust replenishment'},
  'staff turnover': {topic: /departure|retention|turnover/i, department: 'Review each departure concern and assign a retention follow-up', team: 'Review one retention concern per shift if available', decision: 'adjust retention support'},
  absenteeism: {topic: /absen|attendance|coverage/i, department: 'Check each absence and assign safe shift coverage', team: 'Verify one absence coverage handover per shift if needed', decision: 'adjust absence coverage'},
  'budget variance': {topic: /budget|spend|commitment|purchase/i, department: 'Check each spending exception against budget and approve corrections', team: 'Reconcile one spending commitment per shift if available', decision: 'freeze discretionary spending'},
};
metricMechanisms['customer complaints'] = metricMechanisms.complaints;
function metricAction(name: string, value: string, kind: 'department' | 'team') {
  const mechanism = metricMechanisms[name];
  // Broad strategic prose and quotas of adverse events cannot drive a correction.
  const quota = /^(?:record|log|collect) one (?:customer )?(?:complaint|delay|stock-out|departure|absence)\b/i.test(value);
  const scoped = kind === 'department' ? /\b(?:every|each|all)\b/i.test(value) : /\bone\b/i.test(value) && /\bshift\b/i.test(value);
  return action(value) && scoped && mechanism.topic.test(value) && !quota && !/mission|company strategy|key performance indicator/i.test(value)
    ? value : mechanism[kind];
}
const cell = (value: string) => value.replace(/[|\r\n]/g, ' ').replace(/\s+/g, ' ').trim();
const table = (headers: string[], rows: string[][]) => [headers, headers.map(() => '---'), ...rows].map(row => `| ${row.map(cell).join('|')} |`).join('\n');
function department(name: string, facts: string) {
  const available = namedDepartments(facts);
  return metrics[name].departments.find(candidate => available.includes(candidate)) ?? available[0] ?? 'operations';
}
function title(name: string) {
  return name === 'hr' ? 'HR' : name[0].toUpperCase() + name.slice(1);
}
function parse(raw: string): unknown {
  return JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
}
function shortText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().split(/\s+/).length >= 6 && value.length <= 240 &&
    !/[|\r\n<>%\d]/.test(value) && !/\b(?:currently|already|existing|records show|data show|achieved|TBD|TODO)\b/i.test(value);
}
function action(value: unknown): value is string {
  return shortText(value) && /^(?:check|record|review|reserve|reconcile|compare|assign|audit|log|resolve|test|approve|collect|verify|prioritise|prioritize|schedule|allocate|escalate|inspect|match|cap|protect|stop)\b/i.test(value.trim()) &&
    !/^(?:review|check) (?:the )?(?:progress|performance|goals?)\b/i.test(value);
}
function arrayOf(value: unknown, length: number, valid: (item: unknown) => boolean): value is string[] {
  return Array.isArray(value) && value.length === length && value.every(valid);
}
function namesFrom(mode: 'planning' | 'control', links: string) {
  const raw = mode === 'planning'
    ? links.match(/One SMART row for ([^.]+), one for ([^.]+)\./)?.slice(1)
    : links.match(/Exactly four KPI rows in this order: ([^.]+)\./)?.[1].split(',').map(name => name.trim());
  if (!raw || raw.length !== (mode === 'planning' ? 2 : 4) || new Set(raw).size !== raw.length || raw.some(name => !Object.hasOwn(metrics, name))) return [];
  if (mode === 'control' && (!['staff turnover', 'absenteeism'].includes(raw[2]) || raw[3] !== 'budget variance')) return [];
  return raw;
}
function priorTargets(prior: string, names: string[]) {
  const lines = prior.split(/\r?\n/).filter(line => /^\s*\|/.test(line)).map(line => line.trim().slice(1, -1).split('|').map(cell));
  const header = lines.find(row => row.some(value => /target/i.test(value)));
  if (!header) return names.map(() => 'No earlier numerical target supplied; agree one after baseline measurement');
  const goalColumn = Math.max(0, header.findIndex(value => /goal|objective|KPI/i.test(value)));
  const targetColumn = header.findIndex(value => /target/i.test(value));
  return names.map(name => {
    const row = lines.find(row => row[goalColumn]?.toLowerCase().includes(name));
    if (row?.[targetColumn]) {
      const explicitPeriods = lines.map(candidate => candidate[targetColumn] ?? '').map(value => value.match(/Compare days [^.]+\./i)?.[0]).find(Boolean);
      return `${name}: ${row[targetColumn].replace(/Same periods\./i, explicitPeriods ?? 'Confirm matching measurement periods.')}`;
    }
    const reliability = name === 'delivery delays' && lines.find(row => /delivery reliability/i.test(row[goalColumn] ?? ''));
    return reliability ? `Keep delivery reliability target separately: ${reliability[targetColumn]}; do not convert it to a delay reduction` : 'No earlier numerical target supplied; agree one after baseline measurement';
  });
}

function validGoal(answer:unknown):answer is {targetPercent:number;minutesPerShift:number;departmentAction:string;teamAction:string} {
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return false;
  const {targetPercent:percent,minutesPerShift:minutes,departmentAction,teamAction}=answer as Record<string,unknown>;
  return typeof percent === 'number' && Number.isInteger(percent) && percent >= 1 && percent <= 10 &&
    typeof minutes === 'number' && Number.isInteger(minutes) && minutes >= 1 && minutes <= 15 &&
    typeof departmentAction === 'string' && shortText(departmentAction) &&
    typeof teamAction === 'string' && shortText(teamAction);
}
async function planningRows(names: string[], facts: string, ask: Ask) {
  const rows: string[][] = [];
  let combinedMinutes = 0;
  for (const name of names) {
    const owner = title(department(name, facts));
    let answer = parse(await ask(`Return only one JSON object for the proposed ${name} goal, keys: targetPercent (integer 1-10, modest relative reduction proposal), minutesPerShift (integer 1-15, proposed protected time), departmentAction, teamAction. The last two values are short imperative sentences, six to twenty-five words, no digits. ${owner} must check every exception and assign a correction; the team must perform one countable correction or handover task each shift. Use an operational correction for this metric; do not substitute a mission statement or generic KPI logging. Tailor the mechanism to a problem in the supplied case. These are proposals, not observed data. Do not supply a company name, tables, roles, dates or extra fields.`));
    if (!validGoal(answer)) {
      answer=parse(await ask(`Select a tentative relative reduction between one and ten percent for ${name}. Return just JSON. Fill the four fields with numbers and concrete actions. {"targetPercent":5,"minutesPerShift":8,"departmentAction":"Check each ...","teamAction":"Record one ... per shift"}. Replace both dots with a specific correction for this metric, not strategy alignment or generic KPI recording. No performance data.`));
    }
    // A verbose or numeric action must not displace a valid pair of proposed quantities.
    // Discard both contaminated actions and revalidate the proposed quantities.
    if (!validGoal(answer) && answer && typeof answer === 'object') {
      const candidate = answer as Record<string,unknown>;
      const mechanism = metricMechanisms[name === 'customer complaints' ? 'complaints' : name];
      if (mechanism && typeof candidate.departmentAction === 'string' && typeof candidate.teamAction === 'string' &&
          candidate.departmentAction.trim().split(/\s+/).length >= 6 && candidate.teamAction.trim().split(/\s+/).length >= 6 &&
          (/[0-9]/.test(candidate.departmentAction + candidate.teamAction) ||
           [candidate.departmentAction,candidate.teamAction].some(text=>text.trim().split(/\s+/).length>25))) {
        answer = {...candidate, departmentAction:mechanism.department,teamAction:mechanism.team};
      }
    }
    if (!validGoal(answer)) return '';
    const value = answer;
    const percent = value.targetPercent;
    const minutes = value.minutesPerShift;
    const team = metricAction(name, value.teamAction, 'team');
    const correction = metricAction(name, value.departmentAction, 'department');
    combinedMinutes += minutes;
    const goal = name === 'budget variance' ? 'positive budget variance'
      : name === 'complaints' ? 'share of orders with complaints'
      : name === 'delivery delays' ? 'share of orders with delivery delays'
      : `${name} rate`;
    rows.push([
      `Reduce ${goal} (${metrics[name].formula}).`,
      `Proposed ${percent}% relative reduction by day 90. ${rows.length?'Same periods.':'Compare days 76-89 against days 1-14.'} ${name === 'budget variance' ? `Revise if baseline is non-positive or less than ${percent}% is avoidable.` : `Audit baseline. Revise if zero cases, avoidable cases/all cases below ${percent}% or pilot exceeds capacity.`}`,
      `Time pilot. Approve ${minutes} minutes per shift only if checks fit.${rows.length ? ` If shared, verify ${combinedMinutes} minutes spare or scale back.` : ''}`,
      `${owner} department: ${correction.replace(/\.+$/,'')}.`,`Team: ${team.replace(/\.+$/,'')}.${rows.length || !names.includes('complaints') || !names.some(n=>n==='delivery delays' || n==='stock-outs') ? '' : ' Both goals at equal volume: checks/shift × estimated cases prevented/check ≥ target fraction × baseline cases/shift.'}`,    ]);
  }
  return table(['SMART goal', 'Proposed target by day 90', 'Top management decision', 'Department action', 'Team action'], rows);
}

// A rate alone cannot distinguish a process failure from a change in the mix of cases.
function decisionRationale(name:string,reason:string):string {
 const checks:Record<string,string>={
  complaints:'Complaints flag reported service failures. Trace complaint types to order records for recurring handover errors',
  'delivery delays':'Late orders expose missed promises even when customers stay silent. Compare actual delivery times with promised deadlines and include overdue open orders',
  'staff turnover':'Departures can drain experience and strain shift cover. Review departure feedback alongside shift workloads to check for avoidable strain',
  'stock-outs':'Check replenishment records against physical counts to locate the shortage',
  absenteeism:'Compare absences by shift and check remaining skill coverage',
  'budget variance':'An overrun can signal spending pressure on the approved budget. Check spending against invoices and timing differences before attributing an overrun to waste',
 };
 const key=name==='customer complaints'?'complaints':name;
 const unsupported=/\b(?:causes?|caused by|leading to|affected by|compromised by|proves?|due to|results? (?:from|in)|demonstrates?|(?:financial )?mismanagement|poor (?:management|decision[- ]making)|indicates? (?:poor|inadequate|weak|ineffective)\b)\b/i.test(reason);
 const line=(unsupported || (key === 'delivery delays' && /compare dispatch times/i.test(reason)) || /review the relevant exception/i.test(reason)) && checks[key]?checks[key]:reason.replace(/\.+$/,'');
 if (key === 'delivery delays' && line !== checks[key]) return `Check actual delivery times and overdue open orders against deadlines. ${line}.`;
 return /\b(?:decide|assess whether|determine whether)\b/i.test(line)?`${line}.`:`${line}. Decide whether to ${metricMechanisms[key].decision}.`;
}
async function controlRows(names: string[], facts: string, prior: string, ask: Ask) {
  const rawReasons = parse(await ask(`Return only a JSON array of exactly four short strings, in this order: ${names.join(', ')}. For each KPI give a decision rationale connecting a supplied case problem to a specific management decision. Start with Use and mention the KPI. Six to twenty-five words each. No digits, performance claims, existing data sources, formulas, tables or company names.`));
  const reasons=rawReasons && typeof rawReasons==='object' && !Array.isArray(rawReasons) && Object.keys(rawReasons).length===names.length && names.every(n=>Object.hasOwn(rawReasons,n)) ? names.map(n=>(rawReasons as Record<string,unknown>)[n]) : rawReasons;
  if (!arrayOf(reasons, 4, shortText) || reasons.some((reason, index) => !reason.toLowerCase().includes(names[index]))) return '';
  const proposed = parse(await ask(`Return only a JSON array of exactly three short proposed imperative action mechanisms, six to twenty-five words each, with no digits. In order: fiscal spending cap for ${names[3]}; staffing protected shift time for ${names[2]}; directional scale-or-stop decision for ${names[0]} while protecting ${names[1]}. Tailor each mechanism to the supplied case. State what gets checked or changed. No roles, dates, tables, performance claims, existing records or company names.`));
  const mechanisms=arrayOf(proposed,3,action)?proposed:['Compare commitments with the approved cap','Review protected time and overtime together','Compare both rates before expansion'];
  const targets = priorTargets(prior, names.slice(0, 2));
  const parts = targets.map(target => target.split(/\. /));
  const shared = parts[0].slice(1).join('. ');
  const targetSummary = shared && shared === parts[1].slice(1).join('. ')
    ? `${parts[0][0]}; ${parts[1][0]}. ${shared}` : targets.join('. ');
  const checks = names.slice(0,2).every(name=>/complaints|delivery delays/.test(name))
    ? ' Use all eligible orders.' : '';
  const kpis = names.map((name, index) => [name,
    `${metrics[name].formula}. Zero denominator: undefined.${index===0?checks:''}`,
    decisionRationale(name,reasons[index]),
  ]);
  const actions = [
    ['Add actual spending, unexpensed outstanding commitments and the proposed purchase. Count each cost once.','Fiscal',`${title(department(names[3],facts))} manager (proposed)`,'Before each purchase from day 1. Review actuals weekly.', names[3],'Block purchases above the combined cap. Proposed day 90 target: actual spending within the same-period budget.'],
    [mechanisms[1],'Staffing',`${title(department(names[2],facts))} manager (proposed)`,'Baseline days 1-14. Days 15-90',names[2],`Record ${names[2]} and overtime hours / total hours worked on days 1-14. Time each check. Review weekly. Target no rise in either 14-day rate. Investigate increases and adjust cover.`],
    [mechanisms[2],'Directional','Chief executive (proposed)','End of day 90',`${names[0]} and ${names[1]}`,`Pause unless both targets and staffing/budget limits hold.${checks ? ' Weight by baseline shares per order type. Defer if unmatched.' : ''} ${targetSummary}`],
  ];  return table(['KPI', 'Formula', 'Why it matters'], kpis) + '\n\n' + table(['Action', 'Responsibility', 'Owner', 'Timing', 'KPI', 'Expected outcome'], actions);
}

/** Compose tables only. The caller supplies case context to ask and handles fallback/narrative. */
export async function composeCaseTables(mode: 'planning' | 'control', facts: string, links: string, prior: string, ask: Ask): Promise<string> {
  const names = namesFrom(mode, links);
  if (!facts.trim() || !names.length) return '';
  try {
    return mode === 'planning' ? await planningRows(names, facts, ask) : await controlRows(names, facts, prior, ask);
  } catch {
    // A small local model may time out or emit malformed JSON; the caller retains its fallback.
    return '';
  }
}
