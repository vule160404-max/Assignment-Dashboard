import { findAll, getParagraphPlainText, findChild as child, type XmlElement as E } from "./xmlAst";
const direct = (p: E, key: string) =>
  p.children.filter((n): n is E => n.kind === "el" && n.tag === "w:" + key);
const integer = (value: string | undefined, fallback = NaN) => {
  if (value === undefined) return fallback;
  return /^[+-]?\d+$/.test(value) && Number.isSafeInteger(Number(value))
    ? Number(value)
    : NaN;
};

function rowWidthEdits(table: E, columns: number[]) {
  const edits: Array<[E, number]> = [];
  const offsets = [0];
  for (const width of columns) offsets.push(offsets[offsets.length - 1] + width);
  const omitted = (properties: E | undefined, tag: string, fallback: number) => {
    const element = properties && child(properties, tag);
    return element ? integer(element.attrs["w:val"]) : fallback;
  };
  const stage = (properties: E | undefined, tag: string, from: number, to: number) => {
    const width = properties && child(properties, tag);
    if (width?.attrs["w:type"] === "dxa") edits.push([width, offsets[to] - offsets[from]]);
  };
  // Wrapped rows and cells may have conditional or tracked structure.
  const rows = direct(table, "tr");
  if (findAll(table, "w:tr").length !== rows.length) return null;
  for (const row of rows) {
    const cells = direct(row, "tc");
    if (findAll(row, "w:tc").length !== cells.length) return null;
    const properties = child(row, "w:trPr");
    const before = omitted(properties, "w:gridBefore", 0);
    const after = omitted(properties, "w:gridAfter", 0);
    if (!(before >= 0 && after >= 0 && before + after <= columns.length)) return null;
    let start = before;
    for (const cell of cells) {
      const cellProperties = child(cell, "w:tcPr");
      const span = omitted(cellProperties, "w:gridSpan", 1);
      if (!(span >= 1 && start + span <= columns.length - after)) return null;
      stage(cellProperties, "w:tcW", start, start + span);
      start += span;
    }
    if (start + after !== columns.length) return null;
    stage(properties, "w:wBefore", 0, before);
    stage(properties, "w:wAfter", start, columns.length);
  }
  return edits;
}

export interface TableReviewDetail {
  tableNumber: number;
  sectionIndex: number;
  reason: "container" | "floating" | "page" | "definition" | "indent" | "width" | "rows";
  excerpt?: string;
}

export function fitTables(
  body: E,
  sections: E[],
  inspectOnly = false,
  details?: TableReviewDetail[],
) {
  let index = 0, changed = 0, review = 0;
  const tables = findAll(body, "w:tbl");
  const positions = details && new Map(tables.map((table, i) => [table, i + 1]));
  const sectionPositions = new Map<E, number>();
  let sectionCursor = 0;
  const assignTableSections = (node: E, section: number) => {
    if (node.tag === "w:tbl") sectionPositions.set(node, section);
    for (const childNode of node.children) {
      if (childNode.kind === "el") assignTableSections(childNode, section);
    }
  };
  for (const node of body.children) {
    if (node.kind !== "el") continue;
    assignTableSections(node, sectionCursor);
    if (node.tag === "w:p" && child(node, "w:pPr")?.children.some(
      (childNode) => childNode.kind === "el" && childNode.tag === "w:sectPr",
    )) sectionCursor++;
  }
  const flag = (table: E, reason: TableReviewDetail["reason"]) => {
    review++;
    if (!details || !positions) return;
    const paragraph = findAll(table, "w:p").find((p) => getParagraphPlainText(p).trim());
    const excerpt = paragraph && getParagraphPlainText(paragraph).replace(/\s+/g, " ").trim().slice(0, 80);
    details.push({ tableNumber: positions.get(table)!, sectionIndex: sectionPositions.get(table) ?? index, reason, ...(excerpt ? { excerpt } : {}) });
  };
  const bodyTables = new Set(direct(body, "tbl"));
  for (const table of tables) if (!bodyTables.has(table)) flag(table, "container");
  for (const t of body.children) {
    if (t.kind !== "el") continue;
    if (
      t.tag === "w:p" &&
      child(t, "w:pPr")?.children.includes(sections[index])
    ) {
      index++;
      continue;
    }
    if (t.tag !== "w:tbl") continue;
    const s = sections[index],
      pr = child(t, "w:tblPr"),
      grid = child(t, "w:tblGrid");
    if (pr && child(pr, "w:tblpPr")) {
      flag(t, "floating");
      continue;
    }
    if (!grid || !pr) {
      flag(t, "definition");
      continue;
    }
    const available = s && columnWidth(s);
    if (!available) {
      flag(t, "page");
      continue;
    }
    const indent = child(pr, "w:tblInd")?.attrs;
    // Percentage/automatic indents cannot be treated as twips.
    if (indent?.["w:type"] && !["dxa", "nil"].includes(indent["w:type"])) {
      flag(t, "indent");
      continue;
    }
    const limit = available - Math.max(0, indent?.["w:type"] === "nil"
      ? 0 : integer(indent?.["w:w"], 0));
    const cols = direct(grid, "gridCol"),
      widths = cols.map((n) => integer(n.attrs["w:w"])),
      sum = widths.reduce((a, b) => a + b, 0);
    const pref = child(pr, "w:tblW")?.attrs;
    if (pref && !["dxa", "pct", "auto", "nil"].includes(pref["w:type"] ?? "")) {
      flag(t, "width");
      continue;
    }
    if (pref && pref["w:type"] === "dxa") {
      const preferredWidth = integer(pref["w:w"]);
      if (!Number.isSafeInteger(preferredWidth) || preferredWidth < 1) {
        flag(t, "width");
        continue;
      }
    } else if (pref && pref["w:type"] === "pct") {
      const preferredPercent = integer(pref["w:w"]);
      if (!Number.isSafeInteger(preferredPercent) || preferredPercent < 0) {
        flag(t, "width");
        continue;
      }
    }
    if (!(limit > 0 && sum > 0) || !Number.isSafeInteger(sum) ||
      widths.some((x) => !Number.isSafeInteger(x) || x < 1)) {
      flag(t, "width");
      continue;
    }
    const maxPercent = Math.floor((5000 * limit) / available);
    const target = Math.min(sum, limit);
    let total = 0,
      prev = 0;
    const scaled = widths.map((x) => {
      total += x;
      const end = Math.round((total * target) / sum),
        v = end - prev;
      prev = end;
      return v;
    });
    if (scaled.some((x) => x < 1)) {
      flag(t, "width");
      continue;
    }
    const preferredOverflow =
      pref &&
      ((pref["w:type"] === "dxa" && Number(pref["w:w"]) > limit) ||
        (pref["w:type"] === "pct" && Number(pref["w:w"]) > maxPercent));
    const edits = sum > limit ? rowWidthEdits(t, scaled) : [];
    if (!edits) {
      flag(t, "rows");
      continue;
    }
    if (preferredOverflow || sum > limit) changed++;
    if (inspectOnly) continue;
    if (preferredOverflow) {
      pref["w:w"] =
        pref["w:type"] === "pct" ? String(maxPercent) : String(limit);
    }
    if (sum > limit) {
      cols.forEach((n, i) => (n.attrs["w:w"] = String(scaled[i])));
      for (const [part, width] of edits) part.attrs["w:w"] = String(width);
    }
  }
  return { changed, review };
}

/** Same geometry pass without mutating the document, for preflight reports. */
export function countOverflowingTables(body: E, sections: E[]) {
  return fitTables(body, sections, true).changed;
}

/** Preflight geometry without mutating the XML; includes manual-review count. */
export function inspectTables(body: E) {
  const details: TableReviewDetail[] = [];
  const counts = fitTables(body, getDocumentSections(body), true, details);
  details.sort((a, b) => a.tableNumber - b.tableNumber);
  return { ...counts, details };
}

export function getDocumentSections(body: E) {
  return body.children.flatMap((n) => {
    if (n.kind !== "el") return [];
    if (n.tag === "w:sectPr") return [n];
    const properties = n.tag === "w:p" ? child(n, "w:pPr") : undefined;
    const section = properties && child(properties, "w:sectPr");
    return section ? [section] : [];
  });
}

function columnWidth(s: E) {
  const mar = child(s, "w:pgMar")?.attrs;
  if (!mar) return 0;
  const usable =
    integer(child(s, "w:pgSz")?.attrs["w:w"]) -
    integer(mar["w:left"]) -
    integer(mar["w:right"]) -
    integer(mar["w:gutter"], 0);
  const layout = child(s, "w:cols");
  const count = integer(layout?.attrs["w:num"], 1);
  const gap = integer(layout?.attrs["w:space"], 720);
  // A floating anchor or unequal columns require rendered position information.
  if (
    !Number.isSafeInteger(usable) || usable <= 0 ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    !Number.isFinite(gap) ||
    gap < 0 ||
    /^(0|false|off)$/i.test(layout?.attrs["w:equalWidth"] ?? "")
  ) {
    return 0;
  }
  return Math.floor((usable - (count - 1) * gap) / count);
}
export function fitImages(body: E, sections: E[]) {
  let i = 0,
    changed = 0,
    review =
      findAll(body, "wp:anchor").length + findAll(body, "wp:inline").length;
  for (const p of direct(body, "p")) {
    const s = sections[i],
      pr = child(p, "w:pPr");
    if (!s) continue;
    if (pr?.children.includes(s)) i++;
    const images = direct(p, "r")
      .flatMap((r) => direct(r, "drawing"))
      .flatMap((d) => {
        const n = child(d, "wp:inline");
        return n ? [n] : [];
      });
    for (const image of images) {
      const box = child(image, "wp:extent"),
        pic = findAll(image, "pic:spPr")[0],
        transform = pic && child(pic, "a:xfrm"),
        ext = transform && child(transform, "a:ext");
      if (!box || !ext || integer(transform?.attrs.rot, 0) !== 0) continue;
      const ind = pr && child(pr, "w:ind")?.attrs;
      const width =
        columnWidth(s) -
        Math.max(0, integer(ind?.["w:start"] ?? ind?.["w:left"], 0)) -
        Math.max(0, integer(ind?.["w:end"] ?? ind?.["w:right"], 0)) -
        Math.max(0, integer(ind?.["w:firstLine"], 0));
      const m = child(s, "w:pgMar")?.attrs,
        height =
          integer(child(s, "w:pgSz")?.attrs["w:h"]) -
          integer(m?.["w:top"]) -
          integer(m?.["w:bottom"]) -
          480;
      const x = integer(box.attrs.cx),
        y = integer(box.attrs.cy);
      if (
        ![width, height, x, y].every((v) => Number.isFinite(v) && v > 0) ||
        ext.attrs.cx !== box.attrs.cx ||
        ext.attrs.cy !== box.attrs.cy
      )
        continue;
      review--;
      const ratio = Math.min((width * 635) / x, (height * 635) / y);
      if (ratio >= 1) continue;
      for (const n of [box, ext]) {
        n.attrs.cx = String(Math.max(1, Math.round(x * ratio)));
        n.attrs.cy = String(Math.max(1, Math.round(y * ratio)));
      }
      changed++;
    }
  }
  return { changed, review };
}
