export function namedDepartments(brief: string): string[] {
  const list = brief.match(/\b(?:main )?departments\s*:\s*([a-z &,-]{3,180})(?=[.\r\n]|$)/i)?.[1];
  return list
    ? list
        .toLowerCase()
        .split(/,|\band\b/i)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
}

function withinPlan(text: string, requireTime = false) {
  const matches = [
    ...text.matchAll(
      /\b(?:(days?|weeks?|months?)\s+(\d+)(?:\s*[-–]\s*(\d+))?|(\d+)\s+(days?|weeks?|months?))\b/gi,
    ),
  ];
  return (
    (!requireTime || matches.length > 0) &&
    matches.every(([, unit, n, end, count, suffix]) => {
      const u = (unit || suffix).toLowerCase();
      return (
        Math.max(Number(n || count), Number(end || 0)) <=
        (u.startsWith('month') ? 3 : u.startsWith('week') ? 12 : 90)
      );
    })
  );
}

// Validate the measurement cell, never rationale text which can mention another KPI.
// Return cell locations so callers can repair only the mismatched definition.
export function kpiMeasurementIssues(columns: string[], rows: string[][]) {
  const name = columns.findIndex(c => /\b(?:KPI|indicator|metric)\b/i.test(c));
  const measure = columns.findIndex(c => /measure|formula|definition|description|calculation/i.test(c));
  if (name < 0 || measure < 0) return [];
  return rows.flatMap((row, rowIndex) => {
    const label = row[name].split('=')[0];
    const definition = (name === measure ? row[measure].split('=').slice(1).join('=') : row[measure]).trim();
    const denominator = definition.split(/\/|\bdivided by\b/i)[1] ?? '';
    const problem = (instruction:string) => [{rowIndex,columnIndex:measure,measurement:row[measure],instruction}];
    if (/\b(?:absenteeism|absence rate)\b/i.test(label) && /\b(?:total|calendar|number of)\b.*\bdays\b/i.test(denominator) && !/employee|staff|schedul|working|planned/i.test(denominator)) {
      return problem('Compare absent employee-days with employee-days scheduled over the same period.');
    }
    if (/\b(?:employee|staff|worker) turnover\b/i.test(label) && /\btotal (?:number of )?(?:employees|staff|workers)\b/i.test(denominator) && !/average|mean/i.test(denominator)) {
      return problem('Specify the average headcount over the same period as departures.');
    }
    if (!/\bdeliver\w*\b/i.test(label) || !/\b(?:late|lateness|delays?|delayed)\b/i.test(label)) return [];
    // A named late-event count/rate or comparison with the promised deadline is valid.
    const lateEvents = /\b(?:late|delayed|overdue)\b.{0,30}\b(?:deliver\w*|orders?|arrivals?)\b/i.test(definition);
    const deadline = /\b(?:promised|scheduled|agreed|expected|due|deadline|SLA)\b/i.test(definition);
    const duration = /\b(?:time|duration|elapsed|hours?|minutes?)\b/i.test(definition);
    const unit = row[columns.findIndex(c=>/\bunits?\b/i.test(c))]?.replace(/\*/g,'').trim() ?? '';
    const timeUnit = /^(?:hours?|minutes?|days?)$/i.test(unit);
    const countsEvents = /\b(?:count|number of|percentage of|share of)\b|\bx\s*100\b/i.test(definition);
    if (lateEvents && /deliver/i.test(denominator) && !deadline && /number of delayed deliveries/i.test(definition)) return problem('Define the delay against the promised delivery time.');
    const wrongUnit = timeUnit && (countsEvents || !deadline || !duration);
    if (!wrongUnit && (!duration || lateEvents || deadline)) return [];
    return [{ rowIndex, columnIndex: measure, measurement: row[measure],
      instruction: 'Define delivery lateness relative to the promised or scheduled delivery time, or count late deliveries. Total delivery duration measures service time, not delay. Preserve the other KPI rows; label new definitions as proposed and do not invent observed results.' }];
  });
}

// Survey population checks need surrounding plan context. Keep these separate
// from kpiMeasurementIssues: its callers also perform deterministic repairs.
function surveyPopulationIssues(columns: string[], rows: string[][], context: string) {
  const affirmative = (text: string) => text.split(/[.!?;|\r\n]+/)
    .filter(clause => !/\b(?:no|not|never|without|cannot|won't|isn't|isnt|isn’t)\b/i.test(clause));
  const satisfaction = /\b(?:customer satisfaction|CSAT)\b/i;
  const statements = affirmative(context).filter(clause => satisfaction.test(clause));
  if (!statements.some(clause => /\bsurveys?\b/i.test(clause))) return [];
  const name = columns.findIndex(c => /\b(?:KPI|indicator|metric)\b/i.test(c));
  const measure = columns.findIndex(c => /measure|formula|definition|description|calculation/i.test(c));
  if (name < 0 || measure < 0) return [];
  return rows.flatMap(row => {
    const label = (row[name] ?? '').split('=')[0];
    if (!satisfaction.test(label)) return [];
    const definition = name === measure ? row[measure].split('=').slice(1).join('=') : row[measure];
    const denominator = definition.split(/\/|\bdivided by\b/i)[1] ?? '';
    if (!/^\s*(?:the\s+)?(?:total(?:\s+number of)?|all(?:\s+the)?)\s+customers\b/i.test(denominator) ||
        /\b(?:respondents?|responses?|responded|surveyed|participated)\b/i.test(denominator)) return [];
    const coverage = [...statements, ...affirmative(definition)];
    if (coverage.some(clause => !/\b(?:aim|hope|target|intend|invite)\w*\b/i.test(clause) &&
      (/\bcensus\b[^.!?;|]*\ball customers\b/i.test(clause) ||
       /\b(?:full|100%)\s+(?:customer\s+)?(?:response|coverage)\b/i.test(clause)))) return [];
    return ['Customer satisfaction survey: propose (satisfied valid respondents / total valid survey respondents) x 100 for the same survey period; define the satisfaction threshold and count each eligible respondent once. Retain all customers only if an explicit census or full response coverage supports that denominator. Do not invent observed results or silently change data.'];
  });
}

// Word count alone accepts lists of actors in place of delegated actions.
function hasDelegatedAction(cell: string, departments: string[]) {
  if (cell.split(/\s+/).length < 3 || /(?:^| )(?:department|team)$/i.test(cell)) return false;
  const remaining = cell.toLowerCase().replace(/\b(?:and|or|the)\b|[,;&/]/g, ' ').trim().split(/\s+/);
  const names = new Set(departments.flatMap(name => name.split(/\s+/)));
  return remaining.some(word => !names.has(word) &&
    !/^(?:stores?|supervisors?|managers?|management|staff|employees?|teams?|members?|leaders?|departments?|operations|marketing|finance|hr|customer|service|purchasing|sales|logistics)$/.test(word));
}

// Match tables in their own section. Separate requirements need separate tables.
function populationMatchesBrief(text: string, brief: string) {
  // Universal coverage asserts an existing population; an ordinary proposed
  // target count does not. Bind counts to their nouns, never to bare numbers.
  const countedNoun = String.raw`(\d[\d,]*)\s+((?:[a-z-]+\s+){0,2}?[a-z]+s)\b`;
  const noun = (phrase: string) => phrase.toLowerCase().split(/\s+/).at(-1)!;
  const evidence = [...brief.matchAll(new RegExp(`\\b${countedNoun}`, 'gi'))]
    .map(([, count, entity]) => ({count: count.replaceAll(',', ''), entity: noun(entity)}));
  const assertions = text.matchAll(new RegExp(`\\ball\\s+(?:the\\s+)?${countedNoun}`, 'gi'));
  for (const [, rawCount, phrase] of assertions) {
    const count = rawCount.replaceAll(',', '');
    const entity = noun(phrase);
    const sameEntity = evidence.filter(fact => fact.entity === entity);
    if (sameEntity.length) {
      // In a growth narrative, the last count is the current population.
      if (sameEntity.at(-1)!.count !== count) return false;
    } else if (evidence.some(fact => fact.count === count)) return false;
  }
  return true;
}

function smartRowIsConcrete(columns: string[], row: string[], requirement: string, brief: string) {
  const target = columns.findIndex(c => /target|success|measure/i.test(c));
  const goal = columns.findIndex(c => /goal|objective/i.test(c));
  const deadline = columns.findIndex(c => /deadline|time.?frame|due|when/i.test(c));
  const management = columns.findIndex(c => /management|executive|strategic decision/i.test(c));
  // Inspect the target itself: dates, row numbers and action frequencies are not results.
  const measurement = (row[target >= 0 ? target : goal] ?? '')
    .replace(/\b(?:by|within|in|after|before)\s+(?:\d+\s+(?:days?|weeks?|months?|years?)|(?:day|week|month|year)\s+\d+|\d{4}-\d{2}-\d{2})\b/gi, '')
    .replace(/\b\d+\s+(?:days?|weeks?|months?|years?)\b/gi, '');
  if (!/\d+(?:[.,]\d+)?\s*(?:%|[a-z])/i.test(measurement)) return false;
  if (deadline >= 0 && !/\b(?:Q[1-4]\s+\d{4}|\d+\s*(?:days?|weeks?|months?|years?)|(?:day|week|month|quarter)\s*\d+|\d{4}-\d{2}-\d{2}|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?))\b/i.test(row[deadline])) return false;
  if (!populationMatchesBrief(row.join(' '), brief)) return false;
  // A final review can be a noun in an adjunct, not an objectless decision.
  const decision = (row[management] ?? '').replace(/\s+\b(?:after|before|following|subject to)\s+(?:[a-z-]+\s+){0,4}review\s*[.!*]*$/i, '');
  if (management >= 0 && /\b(?:approv(?:e|es|ed)|reserves?|allocates?|decides?|adopts?|sets?|selects?|funds?|reviews?|assigns?|authori[zs]es?)\s*[.!*]*$/i.test(decision)) return false;
  if (management < 0) return !/top management|senior management|executive/i.test(requirement);
  if (/top management|senior management|executive/i.test(requirement) &&
      !/\b(?:top (?:management|managers?)|executives?|board|directors?|CEO|senior (?:management|leaders?|managers?)|leadership team)\b/i.test(`${columns[management]} ${decision}`) &&
      /\b(?:HR|finance|purchasing|operations?|service|store|team|department|shift|regional|branch|sales) (?:managers?|heads?|leads?|supervisors?)\b/i.test(decision)) return false;
  return /\b(?:approv\w*|protects?\s+(?:correction|coaching|training|staff|review)\s+time|reserv(?:e|es|ed)\s+(?:(?:pilot|trial|staff|additional|training)\s+)?(?:capacity|funds|resources|time|slots|hours)|allocat\w*|authoris\w*|authoriz\w*|prioritis\w*|prioritiz\w*|set[st]?|decid\w*|adopt\w*|select\w*|fund\w*|commit\w*|assign\w*|establish\w*|review\w*|mandat\w*)\b/i.test(decision) && hasDelegatedAction(decision, []);
}

export function missingTables(elements: string[], content: string, brief = ''): string[] {
  const available = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .map((line) => (/^\|.*\|/.test(line) ? line : ''))
    .join('\n')
    .split(/\n{2,}/)
    .map((block) =>
      block
        .trim()
        .split('\n')
        .map((row) =>
          row
            .replace(/^\||\|$/g, '')
            .split('|')
            .map((cell) => cell.trim()),
        ),
    )
    .filter(
      (rows) =>
        rows.length >= 3 &&
        rows[0].length >= 2 &&
        rows[1].every((c) => /^:?-{2,}:?$/.test(c)) &&
        rows.every(
          (row, i) =>
            row.length === rows[0].length &&
            (i === 1 || row.every((c) => c && !/^(?:TBD|TODO|N\/A|[-–—]+)$/i.test(c))),
        ),
    )
    .map(([head, , ...body]) => ({
      columns: head,
      rows: body,
      head: head.join(' '),
      body: [...new Set(body.map((row) => row.join(' ').toLowerCase()))],
    }));
  const directives = [
    ...new Set(
      elements.filter((text) =>
        text
          .split(/(?<=[.!?])\s+|\n/)
          .some(
            (line) =>
              /^(?:present|show|include|create|provide|prepare|display)\b[^.!?]*\btable\b(?! of contents)/i.test(
                line.trim(),
              ) && !/\b(?:optional|if needed|without|or a chart|no table)\b/i.test(line),
          ),
      ),
    ),
  ];
  const missing = directives.filter((text) => {
    const categories = text.match(
      /\bdistinguish\s+([a-z-]+(?:,\s*[a-z-]+)*,?\s+and\s+[a-z-]+)\s+responsibilities\b/i,
    );
    if (categories) {
      const labels = categories[1].split(/,\s*|\s*\band\b\s*/i).filter(Boolean);
      if (labels.some((label) => !new RegExp(`\\b${label}\\b`, 'i').test(content))) return true;
    }
    const idx = available.findIndex(({ head, body, columns, rows }) => {
      const table = [head, ...body].join(' ');
      if (/\bSMART goals?\b/i.test(text) && /cascade/i.test(text)) {
        return (
          body.length >= (/\btwo\b/i.test(text) ? 2 : 1) &&
          /department|function|division/i.test(table) &&
          /team|staff|individual/i.test(table) &&
          columns.every((label,i)=>!/(department|team) action/i.test(label) || rows.every(row=>hasDelegatedAction(row[i],namedDepartments(brief)))) &&
          rows.every(row => smartRowIsConcrete(columns, row, text, brief))
        );
      }
      if (/\bfour KPIs\b/i.test(text))
        return (
          body.length >= 4 &&
          kpiMeasurementIssues(columns, rows).length === 0 &&
          surveyPopulationIssues(columns, rows, content + '\n' + brief).length === 0 &&
          /measure|metric|formula|indicator|rate/i.test(table) &&
          /why|purpose|reason|relevance|impact|importance|rationale|matters/i.test(head)
        );
      if (/three.*actions?/i.test(text) && /owner/i.test(text)) {
        const owner = columns.findIndex((c) => /owner|responsible|lead/i.test(c));
        const time = columns.findIndex((c) => /when|time|timing|date|week|day|period/i.test(c));
        const role = columns.findIndex((c) => /responsibility|category|type/i.test(c));
        const departments = namedDepartments(brief);
        if (owner < 0 || time < 0) return false;
        if (
          categories &&
          role >= 0 &&
          categories[1]
            .split(/,|\band\b/i)
            .some(
              (label) =>
                label.trim() &&
                !rows.some((row) => row[role].toLowerCase().includes(label.trim().toLowerCase())),
            )
        )
          return false;
        return (
          body.length >= 3 &&
          rows.every((row) => {
            const name = row[owner].match(/^([a-z &-]+) department$/i)?.[1];
            if (name && departments.length && !departments.includes(name.toLowerCase()))
              return false;
            if (
              categories &&
              /\bfiscal\b/i.test(row[role] ?? '') &&
              !/\b(?:budget\w*|costs?|fund\w*|spend\w*|finance\w*|savings?|cash|fees?|profit\w*|revenue\w*|expenses?|purchas\w*|prices?|expenditure)\b/i.test(
                row.filter((_, i) => i !== owner && i !== role).join(' '),
              )
            )
              return false;
            return (
              !/\b90[- ]day/i.test(text) ||
              (withinPlan(row[time], true) && withinPlan(row.join(' ')))
            );
          }) &&
          /owner|responsible|lead/i.test(head) &&
          /when|time|timing|date|week|day|period/i.test(table) &&
          /KPI|measur|metric/i.test(head) &&
          /outcome|result|benefit/i.test(head)
        );
      }
      return true;
    });
    if (idx < 0) return true;
    available.splice(idx, 1);
    return false;
  });
  return missing.map(text => {
    if (!/\bfour KPIs\b/i.test(text)) return text;
    const advice = available.flatMap(({columns, rows}) => surveyPopulationIssues(columns, rows, content + '\n' + brief));
    return advice.length ? `${text} ${[...new Set(advice)].join(' ')}` : text;
  });
}
