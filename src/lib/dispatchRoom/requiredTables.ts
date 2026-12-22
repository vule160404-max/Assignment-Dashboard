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
    if (!/\bdeliver\w*\b/i.test(label) || !/\b(?:late|lateness|delays?|delayed)\b/i.test(label)) return [];
    const definition = (name === measure ? row[measure].split('=').slice(1).join('=') : row[measure]).trim();
    // A named late-event count/rate or comparison with the promised deadline is valid.
    const lateEvents = /\b(?:late|delayed|overdue)\b.{0,30}\b(?:deliver\w*|orders?|arrivals?)\b/i.test(definition);
    const deadline = /\b(?:promised|scheduled|agreed|expected|due|deadline|SLA)\b/i.test(definition);
    const duration = /\b(?:time|duration|elapsed|hours?|minutes?)\b/i.test(definition);
    if (!duration || lateEvents || deadline) return [];
    return [{ rowIndex, columnIndex: measure, measurement: row[measure],
      instruction: 'Define delivery lateness relative to the promised or scheduled delivery time, or count late deliveries. Total delivery duration measures service time, not delay. Preserve the other KPI rows; label new definitions as proposed and do not invent observed results.' }];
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
  return directives.filter((text) => {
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
          body.every((r) => /\d/.test(r))
        );
      }
      if (/\bfour KPIs\b/i.test(text))
        return (
          body.length >= 4 &&
          kpiMeasurementIssues(columns, rows).length === 0 &&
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
}
