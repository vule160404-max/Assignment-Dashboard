import test from "node:test";
import assert from "node:assert/strict";
import { parseXml } from "../src/lib/wordFormatter/xmlAst";
import { countOverflowingTables, fitImages, fitTables, inspectTables } from "../src/lib/wordFormatter/tableFit";
import { findAll } from "../src/lib/wordFormatter/xmlAst";

function section(xml = "") {
  return parseXml(
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>${xml}</w:sectPr>`,
  ).root;
}

const table = (width = "12000", indent = "") => parseXml(
  `<w:body><w:tbl><w:tblPr><w:tblW w:type="dxa" w:w="12000"/>${indent}</w:tblPr><w:tblGrid><w:gridCol w:w="${width}"/></w:tblGrid></w:tbl></w:body>`,
).root;
const image = (x = "12700000", rotation = "") => parseXml(
  `<w:body><w:p><w:r><w:drawing><wp:inline><wp:extent cx="${x}" cy="6350000"/><pic:spPr><a:xfrm ${rotation}><a:ext cx="${x}" cy="6350000"/></a:xfrm></pic:spPr></wp:inline></w:drawing></w:r></w:p></w:body>`,
).root;

test("table fitting reviews unknown indent units and malformed grid measurements unchanged", () => {
  for (const body of [
    table("12000", '<w:tblInd w:type="pct" w:w="10"/>'),
    table("Infinity"), table("12000.5"), table("9007199254740992"),
  ]) {
    const before = structuredClone(body);
    assert.deepEqual(fitTables(body, [section()]), { changed: 0, review: 1 });
    assert.deepEqual(body, before);
  }
});

test("image fitting reviews malformed dimensions and rotation without mutation", () => {
  for (const body of [image("12700000.5"), image("12700000", 'rot="invalid"')]) {
    const before = structuredClone(body);
    assert.deepEqual(fitImages(body, [section()]), { changed: 0, review: 1 });
    assert.deepEqual(body, before);
  }
});

test("missing optional gutter means zero for table and image fitting", () => {
  assert.deepEqual(fitTables(table(), [section()]), { changed: 1, review: 0 });
  assert.deepEqual(fitImages(image(), [section()]), { changed: 1, review: 0 });
});

test("preflight reports the same oversized grid that the repair pass will shrink", () => {
  const body = table("12000");
  const sections = [section()];
  assert.equal(countOverflowingTables(body, sections), 1);
  assert.equal(fitTables(body, sections).changed, 1);
  assert.equal(countOverflowingTables(body, sections), 0);
});

test("missing or invalid section geometry is reviewed without throwing or changing media", () => {
  for (const s of [
    parseXml("<w:sectPr/>").root,
    parseXml('<w:sectPr><w:pgMar w:left="0" w:right="0"/></w:sectPr>').root,
    section('<w:cols w:num="2" w:space="Infinity"/>'),
  ]) {
    for (const [body, fit] of [[table(), fitTables], [image(), fitImages]] as const) {
      const before = structuredClone(body);
      assert.deepEqual(fit(body, [s]), { changed: 0, review: 1 });
      assert.deepEqual(body, before);
    }
  }
});

test("nested table review keeps the section where its container appears", () => {
  const body = parseXml("<w:body/>").root;
  const sectionEnd = parseXml('<w:p><w:pPr><w:sectPr/></w:pPr></w:p>').root;
  const outer = table("4000").children[0];
  if (outer.kind !== "el") throw new Error("fixture");
  const row = parseXml('<w:tr><w:tc/></w:tr>').root;
  const cell = row.children[0];
  if (cell.kind !== "el") throw new Error("fixture");
  cell.children.push(table().children[0]);
  outer.children.push(row);
  body.children.push(sectionEnd, outer, section());
  const details = inspectTables(body).details;
  assert.equal(details.some((d) => d.reason === "container" && d.sectionIndex === 1), true);
});

test("reports nested tables for review without assuming the cell has page width", () => {
  const body = table("4000");
  const outer = body.children[0];
  if (outer.kind !== "el") throw new Error("fixture");
  const row = parseXml('<w:tr><w:tc/></w:tr>').root;
  const cell = row.children[0];
  if (cell.kind !== "el") throw new Error("fixture");
  cell.children.push(table().children[0]);
  outer.children.push(row);
  const before = structuredClone(body);
  assert.equal(countOverflowingTables(body, [section()]), 1);
  assert.deepEqual(body, before);
  assert.deepEqual(fitTables(body, [section()]), { changed: 1, review: 1 });
  assert.deepEqual(cell.children, table().children);
});

test("uses the section containing each table in both preflight and repair", () => {
  const body = table();
  const first = section();
  const second = section();
  const size = second.children[0];
  if (size.kind !== "el") throw new Error("fixture");
  size.attrs["w:w"] = "16000";
  const sectionEnd = parseXml('<w:p><w:pPr/></w:p>').root;
  const properties = sectionEnd.children[0];
  if (properties.kind !== "el") throw new Error("fixture");
  properties.children.push(first);
  body.children.push(sectionEnd, table().children[0], second);
  const before = structuredClone(body);
  assert.equal(countOverflowingTables(body, [first, second]), 1);
  assert.deepEqual(body, before);
  assert.deepEqual(fitTables(body, [first, second]), { changed: 1, review: 0 });
  assert.deepEqual(body.children[2], table().children[0]);
});

test("does not silently replace an invalid preferred width with a guessed value", () => {
  for (const width of [
    '<w:tblW w:type="dxa" w:w="Infinity"/>',
    '<w:tblW w:type="pct" w:w="-1"/>',
    '<w:tblW w:type="twips" w:w="12000"/>',
  ]) {
    const body = parseXml(`<w:body><w:tbl><w:tblPr>${width}</w:tblPr><w:tblGrid><w:gridCol w:w="12000"/></w:tblGrid></w:tbl></w:body>`).root;
    const before = structuredClone(body);
    assert.deepEqual(fitTables(body, [section()]), { changed: 0, review: 1 });
    assert.deepEqual(body, before);
  }
});

test("leaves floating drawings unchanged and reports them for manual review", () => {
  const body = parseXml('<w:body><w:p><w:r><w:drawing><wp:anchor><wp:extent cx="12700000" cy="6350000"/></wp:anchor></w:drawing></w:r></w:p></w:body>').root;
  const before = structuredClone(body);
  assert.deepEqual(fitImages(body, [section()]), { changed: 0, review: 1 });
  assert.deepEqual(body, before);
});
const tableWithRow = (row: string) => parseXml(
  `<w:body><w:tbl><w:tblPr><w:tblW w:type="dxa" w:w="15000"/></w:tblPr><w:tblGrid><w:gridCol w:w="5000"/><w:gridCol w:w="5000"/><w:gridCol w:w="5000"/></w:tblGrid>${row}</w:tbl></w:body>`,
).root;

test("unsafe row geometry is reviewed before any table measurements change", () => {
  for (const row of [
    '<w:tr><w:trPr><w:gridBefore w:val="0.5"/></w:trPr><w:tc><w:p/></w:tc></w:tr>',
    '<w:tr><w:tc><w:tcPr><w:gridSpan w:val="4"/></w:tcPr><w:p/></w:tc></w:tr>',
    '<w:sdt><w:sdtContent><w:tr><w:tc><w:p/></w:tc></w:tr></w:sdtContent></w:sdt>',
  ]) {
    const body = tableWithRow(row);
    const before = structuredClone(body);
    assert.equal(countOverflowingTables(body, [section()]), 0);
    assert.deepEqual(fitTables(body, [section()]), { changed: 0, review: 1 });
    assert.deepEqual(body, before);
  }
});

test("table fitting synchronizes cell and omitted-column widths with the resized grid", () => {
  const body = tableWithRow('<w:tr><w:trPr><w:gridBefore w:val="1"/><w:wBefore w:type="dxa" w:w="5000"/><w:gridAfter w:val="1"/><w:wAfter w:type="dxa" w:w="5000"/></w:trPr><w:tc><w:tcPr><w:tcW w:type="dxa" w:w="5000"/></w:tcPr><w:p/></w:tc></w:tr>');
  assert.deepEqual(fitTables(body, [section()]), { changed: 1, review: 0 });
  const grid = findAll(body, "w:gridCol").map((n) => n.attrs["w:w"]);
  assert.deepEqual(["w:wBefore", "w:tcW", "w:wAfter"].map((tag) => findAll(body, tag)[0].attrs["w:w"]), grid);
  assert.deepEqual(fitTables(body, [section()]), { changed: 0, review: 0 });
});
