// Use the same optional measures throughout a planning case. Never treat suggested KPIs as observations.
export function linkedOutcomes(assignment:string, guidance:string, prior:string) {
  const planning = /SMART goals?.*cascade/i.test(guidance);
  const control = /action-plan table/i.test(guidance);
  if (!planning && !control) return '';
  const facts = assignment.match(/^Case study:.*\r?\n([\s\S]+?)^Role\s*$/im)?.[1];
  const choices = assignment.match(/choose four (?:useful )?KPIs[^.]*\.(?:(?!\n\s*(?:\d+\.|Recommended Resources|Assessment criteria))[\s\S]){0,300}?\bYou may use ([a-z ,\-]+)\./i)?.[1];
  if (!facts || !choices || !/next 90 days/i.test(assignment) || !/distinguish fiscal, staffing and directional responsibilities/i.test(assignment)) return '';
  const options = choices.toLowerCase().split(/,\s*(?:or )?| or /).map(s=>s.trim()).filter(x=>x.length>=4);
  const matches = (text:string)=>options.filter(m=>new RegExp(`\\b${m}\\b`,'i').test(text));
  const possible = facts.split(/[.!?\n]/).flatMap(s=>/\b(?:cause|causes|causing|leads? to|resulting in|suffer|face)\b/i.test(s) ? matches(s) : []);
  const observed = matches(facts);
  const fiscal = observed.find(m=>/budget|cost|spending/i.test(m));
  const staffing = observed.find(m=>/staff|absence|turnover|training/i.test(m));
  if (!staffing || !fiscal) return '';
  const goals = [...new Set(possible)].filter(s=>s!==fiscal && s!==staffing).slice(0,2);
  if(goals.length!==2)return '';
  const names=goals.join(' and ');
  if(planning) return `Focus on ${names} as separate outcomes. One SMART row for ${goals[0]}, one for ${goals[1]}. Express each as a rate. Use a proposed relative reduction from a measured baseline by day 90, conditional on avoidable cases and staff capacity. Justify each modest proposed target by the minimum avoidable share required and spare minutes per shift. Both are unknown: check them before commitment. Specify when to abandon the target. Give a clear decision by top management, one named department checking every exception and one countable task for each shift. Do not add a third outcome.`;
  const paired = goals.includes('delivery delays') && !matches(prior).includes('delivery delays') && /\bdelivery reliability\b/i.test(prior);
  if(prior.includes('|') && !goals.every(m=>matches(prior).includes(m) || (paired && m==='delivery delays')))return '';
  const warning = paired ? ' Delivery reliability and delivery delays are not equivalent rates. Never convert a relative increase into the same relative reduction. Track the original target separately, using the same due orders.' : '';
  return `Exactly four KPI rows in this order: ${goals.join(', ')}, ${staffing}, ${fiscal}. Define each rate and its denominator. Use days 1-14 as baseline, days 15-90 for the pilot including protected staffing and days 76-89 for comparison before deciding at the end of day 90. In the action table use one Fiscal row (${fiscal}, spending cap), one Staffing row (${staffing}, protected shift time) and one Directional row (${goals[0]}, day 90 scale or stop decision). Copy KPI names exactly. Preserve the targets. Test the trade-off against ${goals[1]}.${warning}`;
}
