/** Bounded exercise grammar: supplied quantities have roles, never just matching digits. */
const N = '(\\d+(?:\\.\\d+)?)';
const S = '(-?\\d+(?:\\.\\d+)?)';
const close = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1e-10 * Math.max(1, Math.abs(a), Math.abs(b));
const match = (text: string, pattern: string) => text.match(new RegExp('^' + pattern + '$', 'i'));
const unique = (text: string, pattern: string) => {
  const found = [...text.matchAll(new RegExp(pattern, 'gi'))];
  if (!found.length || found.some(m => m.slice(1).join('|').toLowerCase() !== found[0].slice(1).join('|').toLowerCase())) return undefined;
  return found[0];
};
interface Campaign { name: string; cost: number; orders: number; verified: boolean }
function campaignInputs(assignment: string) {
  const campaigns: Campaign[] = [];
  const pattern = new RegExp('\\b(?:Campaign )?([A-Za-z][A-Za-z0-9_-]*) costs? ' + N + '(?: units)? and yields? ' + N + '(?: (verified )?orders)?(?=\\s*(?:[;,.]|$))', 'gi');
  let previousEnd = -1;
  let parsed = 0;
  for (const m of assignment.matchAll(pattern)) {
    const explicit = /orders$/i.test(m[0]);
    const inherited = !explicit && previousEnd >= 0 && /^\s*;\s*$/.test(assignment.slice(previousEnd, m.index));
    if (!explicit && !inherited) continue;
    parsed++;
    const value = { name: m[1].toLowerCase(), cost: Number(m[2]), orders: Number(m[3]), verified: explicit ? !!m[4] : campaigns.at(-1)!.verified };
    const existing = campaigns.find(c => c.name === value.name);
    if (existing && (existing.cost !== value.cost || existing.orders !== value.orders || existing.verified !== value.verified)) return;
    if (!existing) campaigns.push(value);
    previousEnd = m.index! + m[0].length;
  }
  if (parsed !== [...assignment.matchAll(/\b(?:Campaign )?[A-Za-z][A-Za-z0-9_-]* costs? \d/gi)].length) return;
  const budget = unique(assignment, '\\bbudget ' + N + '\\b');
  const minimum = unique(assignment, '\\bminimum ' + N + ' orders\\b');
  if (!campaigns.length || (/\bbudget\s+\d/i.test(assignment) && !budget) || (/\bminimum\s+\d/i.test(assignment) && !minimum)) return;
  return { campaigns, budget: budget ? Number(budget[1]) : undefined, minimum: minimum ? Number(minimum[1]) : undefined };
}

/** Undefined means outside this grammar; false is a recognized unsupported assertion. */
export function exerciseFact(sentence: string, assignment: string, selected?: ReadonlySet<string>): boolean | undefined {
  if (!/\b(?:synthetic|ideal|calculation)\b[^.!?]*\bexercise\b/i.test(assignment)) return undefined;
  const text = sentence.trim().replace(/[.]$/, '');
  const campaign = campaignInputs(assignment);
  const options = campaign?.campaigns.filter(c => !selected?.size || (selected.size === 1 && selected.has(c.name)));
  const order = match(text, 'Cost per order is ' + N + ' / ' + N + ' = ' + N + '(?: units)?');
  if (order) return !!options?.some(c => c.cost === +order[1] && c.orders === +order[2] && c.orders > 0 && close(c.cost / c.orders, +order[3]));
  const remaining = match(text, 'Remaining budget is ' + N + ' - ' + N + ' = ' + S + '(?: units)?');
  if (remaining) return !!campaign && campaign.budget === +remaining[1] && !!options?.some(c => c.cost === +remaining[2]) && close(+remaining[1] - +remaining[2], +remaining[3]);
  const choice = match(text, '(?:I )?(?:select|choose) ([A-Za-z][A-Za-z0-9_-]*) because ' + N + ' (verified )?orders meet the minimum of ' + N + ' and its cost of ' + N + ' is within the budget of ' + N);
  if (choice) {
    const c = campaign?.campaigns.find(c => c.name === choice[1].toLowerCase());
    return !!c && c.orders === +choice[2] && (!choice[3] || c.verified) && campaign?.minimum === +choice[4] && c.cost === +choice[5] && campaign.budget === +choice[6] && c.orders >= +choice[4] && c.cost <= +choice[6];
  }
  const contrast = match(text, '([A-Za-z][A-Za-z0-9_-]*) is infeasible because its ' + N + ' orders fall short of the required ' + N + '(?: despite a (lower|higher) total cost)?');
  if (contrast) {
    const c = campaign?.campaigns.find(c => c.name === contrast[1].toLowerCase());
    const other = campaign?.campaigns.filter(item => item !== c);
    return !!c && c.orders === +contrast[2] && campaign?.minimum === +contrast[3] && c.orders < +contrast[3] && (!contrast[4] || (!!other?.length && other.every(item => contrast[4].toLowerCase() === 'lower' ? c.cost < item.cost : c.cost > item.cost)));
  }
  const feasible = match(text, '(?:Campaign )?([A-Za-z][A-Za-z0-9_-]*) is (feasible|infeasible)');
  if (feasible && /\bcampaign\b/i.test(assignment)) {
    const c = campaign?.campaigns.find(c => c.name === feasible[1].toLowerCase());
    return !!c && campaign?.budget !== undefined && campaign.minimum !== undefined && ((c.cost <= campaign.budget && c.orders >= campaign.minimum) === (feasible[2].toLowerCase() === 'feasible'));
  }
  if (/^(?:Both|All) campaigns are feasible$/i.test(text)) return !!campaign && campaign.budget !== undefined && campaign.minimum !== undefined && (/^Both/i.test(text) ? campaign.campaigns.length === 2 : campaign.campaigns.length >= 2) && campaign.campaigns.every(c => c.cost <= campaign.budget! && c.orders >= campaign.minimum!);
  if (/^(?:(?:Both|All) campaigns are (?:in)?feasible|(?:Campaign )?[A-Za-z][A-Za-z0-9_-]* is (?:in)?feasible|(?:I )?(?:select|choose) )/i.test(text) && /\bcampaign\b/i.test(assignment)) return false;
  if (/\b(?:initial outflow|one inflow|discount rate)\s+-/i.test(assignment)) return undefined;
  const inflow = unique(assignment, '\\bone inflow ' + N + '(?: units)? after (one|two|three|four|five|\\d+) years?\\b');
  const rate = unique(assignment, '\\bdiscount rate ' + N + '\\s*(?:percent|%) annually\\b');
  const outflow = unique(assignment, '\\binitial outflow ' + N + '(?: units)?\\b');
  if (!inflow || !rate || (/\binitial outflow\b/i.test(assignment) && !outflow)) return undefined;
  const words: Record<string, number> = {one: 1, two: 2, three: 3, four: 4, five: 5};
  const years = words[inflow[2].toLowerCase()] ?? Number(inflow[2]);
  const base = 1 + Number(rate[1]) / 100;
  const pv = Number(inflow[1]) / base ** years;
  if (!(years > 0) || !Number.isInteger(years) || !Number.isFinite(pv)) return undefined;
  const discount = match(text, '(?:Discount the single inflow over (both|all) years: |Present value is |PV = )' + N + ' / ' + N + '\\^' + N + ' = ' + N + '(?: units)?');
  if (discount) return (!discount[1] || discount[1].toLowerCase() !== 'both' || years === 2) && +discount[2] === +inflow[1] && close(+discount[3], base) && +discount[4] === years && close(+discount[5], pv);
  const present = match(text, '(?:PV|Present value) (?:=|is) ' + N + '(?: units)?');
  if (present) return close(+present[1], pv);
  if (!outflow) return undefined;
  const initial = +outflow[1], npv = pv - initial, profit = +inflow[1] - initial;
  const decision = match(text, '(accept|reject) the project because NPV is (positive|negative|zero)');
  if (decision) {
    const sign = close(pv, initial) ? 'zero' : npv > 0 ? 'positive' : 'negative';
    return sign !== 'zero' && decision[2].toLowerCase() === sign &&
      decision[1].toLowerCase() === (sign === 'positive' ? 'accept' : 'reject');
  }
  const combined = match(text, '(?:Thus )?PV = ' + N + ' and NPV = ' + S + ' after subtracting the initial ' + N + ' outflow');
  if (combined) return close(+combined[1], pv) && close(+combined[2], npv) && +combined[3] === initial;
  const net = match(text, 'NPV (?:=|is) ' + S + '(?: - ' + N + ' = ' + S + ')?(?: units)?');
  if (net) return net[2] === undefined ? close(+net[1], npv) : close(+net[1], pv) && +net[2] === initial && close(+net[3], npv);
  const difference = match(text, '(?:The difference of ' + S + ' is undiscounted profit|Undiscounted profit is ' + S + ')(?:, not net present value)?');
  if (difference) return close(Number(difference[1] ?? difference[2]), profit) && (!/, not net present value/i.test(text) || !close(profit, npv));
  return undefined;
}
