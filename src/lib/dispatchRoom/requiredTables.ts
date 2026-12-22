// Match tables in their own section. Separate requirements need separate tables.
export function missingTables(elements: string[], content: string): string[] {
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
    const idx = available.findIndex(({ head, body }) => {
      const table = [head, ...body].join(' ');
      if (/\bSMART goals?\b/i.test(text) && /cascade/i.test(text)) {
        return (
          body.length >= (/\btwo\b/i.test(text) ? 2 : 1) &&
          /department|function|division/i.test(table) &&
          /team|staff|individual/i.test(table) &&
          body.every((r) => /\d/.test(r))
        );
      }
      if (/\bfour KPIs\b/i.test(text))
        return (
          body.length >= 4 &&
          /measure|metric|formula|indicator|rate/i.test(table) &&
          /why|purpose|reason|relevance|impact|importance|rationale|matters/i.test(head)
        );
      if (/three.*actions?/i.test(text) && /owner/i.test(text))
        return (
          body.length >= 3 &&
          (!/\b90[- ]day/i.test(text) ||
            body.every(
              (row) =>
                ![...row.matchAll(/\b(\d+)\s+(days?|weeks?|months?)\b/g)].some(
                  ([, n, u]) => Number(n) > (u.startsWith('month') ? 3 : u.startsWith('week') ? 12 : 90),
                ),
            )) &&
          /owner|responsible|lead/i.test(head) &&
          /when|time|timing|date|week|day|period/i.test(table) &&
          /KPI|measur|metric/i.test(head) &&
          /outcome|result|benefit/i.test(head)
        );
      return true;
    });
    if (idx < 0) return true;
    available.splice(idx, 1);
    return false;
  });
}
