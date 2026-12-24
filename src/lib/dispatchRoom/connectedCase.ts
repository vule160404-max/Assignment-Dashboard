/** A standalone first-draft task; the caller supplies the introduction and credits. */
export function focusedManagement(guidance: string, facts: string, definitions: string[], words: number): string {
  const task = guidance.replace(/\s+/g, ' ').trim();
  const cycle = /\b(?:connected|integrated) management cycle\b/i.test(task);
  const leadership = /\b(?:two|2) (?:practical )?leadership actions\b/i.test(task);
  if ((!cycle && !leadership) || !facts.trim()) return '';

  const concepts = definitions.flatMap(line => {
    const match = line.match(/^Concept source:\s*.+,\s*([^,]+?)\.\s*Definition:\s*(.+)$/is);
    return match ? [{ term: match[1].trim(), meaning: match[2].replace(/\s+/g, ' ').trim() }] : [];
  });
  const find = (term: string) => concepts.find(item => item.term.toLowerCase() === term.toLowerCase());
  const approach = ['Transformational leadership', 'Path-goal leadership', 'Servant leadership',
    'Empowering leadership', 'Ethical leadership', 'Transactional leadership'].map(find).find(Boolean);
  const selected = cycle ? [find('Management'), find('Controlling')]
    : [find('Manager and leader'), find('Legitimate'), find('Referent') ?? find('Expert'), approach];
  const relevant = selected.filter((item): item is NonNullable<typeof item> => Boolean(item));
  if (!relevant.length || (!cycle && !approach)) return '';
  const budget = Number.isFinite(words) && words >= 1 ? ` Within ${Math.floor(words)} words.` : '';
  const format = `Write analytical paragraphs only, with no introduction, heading or glossary.${budget} Use only these case facts; label recommendations as proposals and do not invent events or results.\n\nCase facts:\n${facts.trim()}\n\nUse these ideas in the analysis: ${relevant.map(item => `${item.term}: ${item.meaning}`).join(' ')}\n\n`;
  if (cycle) return format +
    'Define management briefly through one documented case problem. Trace that same problem through planning (goal and feasible standard), organising (responsible role, resources and authority), leading (what that role communicates so others can act), and controlling (recorded evidence, comparison and correction). Explain how each enables the next and who revises the next plan after a missed standard. Compare this with a reactive fix: why could the case problem recur? Defend the cycle while acknowledging one resource trade-off.';
  return format +
    `Apply ${approach!.term} to two distinct actions addressing different staff concerns in the facts. Show the same case role managing work and earning cooperation; judge position power versus personal credibility from the evidence. For each action explain a recurring supervisor behaviour, a task or workload change, and how the approach could improve motivation, trust and retention. Make listening lead to a decision and follow-through; make development feasible within available capacity where relevant. State who reviews a trust indicator and a retention measure, against a baseline to be collected, and what they change if the action fails. Explain one resource trade-off; do not claim benefits are proven.`;
}

/** Adds a reasoning sequence; company facts remain in the caller's case context. */
export function connectedCase(guidance: string, caseText: string, words: number): string {
  if (!caseText.trim()) return '';
  const task = guidance.replace(/\s+/g, ' ').trim();
  const cycle = /\b(?:connected|integrated) management cycle\b/i.test(task);
  const leadership = /\b(?:two|2) (?:practical )?leadership actions\b/i.test(task);
  if (!cycle && !leadership) return '';

  const budget = Number.isFinite(words) && words >= 1
    ? `Stay within ${Math.floor(words)} words for the entire section. ` : '';
  const grounding = `${budget}Use case evidence already supplied, not a fresh summary of the brief. Do not invent incidents, people, baselines or results. Label actions and thresholds as proposed; treat mechanisms as hypotheses, not proof of causation. Use only course concepts actually supplied. Write connected analytical paragraphs, without printing this writing aid. `;

  if (cycle) return grounding +
    'After a short definition, spend most of the section following the same case problem through one complete cycle. Select a documented failure, not a hypothetical past event. In planning, propose the outcome and a decision standard after checking available capacity; in organising, assign a responsible role, resources and authority to carry it out; in leading, show what that person would communicate or demonstrate so colleagues can act; in controlling, identify the evidence, comparison and correction. Explicitly connect each decision to the next function. State who changes what in the next plan if the result misses the proposed standard. Explain why a reactive fix may remove the immediate symptom while leaving the documented coordination or resource problem unresolved, allowing recurrence. Defend the cycle against that alternative, including one resource trade-off. Avoid four separate definitions and a generic concluding promise.';

  return grounding +
    'Use the same supervisor or equivalent case role to show management and leadership together: authorising a practical task and earning cooperation to execute it. Explain when position power is legitimate and how personal power from demonstrated expertise or follow-through could change that decision. A reported imbalance does not prove personal power is entirely absent. Choose one supplied leadership approach and apply its mechanism to two distinct actions, each tied to a different documented staff concern. For each action give a recurring supervisor behaviour, the actual task or workload change, the employee response it is intended to enable, and why that response could improve motivation, trust and retention. Explain who reviews completion and what they change if it fails. Make listening consequential through a decision and reported follow-through; make development feasible through protected time or replacement duties when appropriate to the case. Treat these as proposals, not existing practices. Specify a trust indicator and a retention measure with a baseline, population and review window; training attendance alone cannot demonstrate retention. Explain a resource constraint or rival explanation, and how evidence would lead to revising the action. Do not infer a high turnover rate from resignations without a denominator and comparison.';
}
