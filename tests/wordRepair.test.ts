import { parseXml, findChild, findAll } from "../src/lib/wordFormatter/xmlAst";
import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { analyzeRawWordDocument, formatWordDocument } from "../src/lib/wordFormatter/wordFormatterEngine";
import { createDefaultFormatterConfig } from "../src/lib/wordFormatter/typesAndPresets";
const body = `<w:p><w:pPr><w:spacing w:lineRule="exact" w:afterLines="200"/><w:ind w:hanging="600"/><w:sectPr><w:pgSz w:orient="landscape"/></w:sectPr></w:pPr><w:r><w:rPr><w:rFonts w:asciiTheme="majorAscii"/><w:i/></w:rPr><w:t>Văn bản mẫu</w:t><w:br w:type="page"/></w:r></w:p><w:p/><w:sectPr/>`;
test("table audit distinguishes measurable overflow from tables requiring manual review", async () => {
  const grid = '<w:tblGrid><w:gridCol w:w="12000"/></w:tblGrid>';
  const table = `<w:tbl><w:tblPr/>${grid}</w:tbl>`;
  const floating = `<w:tbl><w:tblPr><w:tblpPr/></w:tblPr>${grid}</w:tbl>`;
  const wrapped = `<w:sdt><w:sdtContent>${table}</w:sdtContent></w:sdt>`;
  const section = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:left="1440" w:right="1440" w:top="1440" w:bottom="1440"/></w:sectPr>';
  const input = await make(`${table}${floating}${wrapped}${section}`);
  const audit = await analyzeRawWordDocument(input);
  assert.equal(audit.overflowingTables, 1);
  assert.equal(audit.tablesNeedingReview, 2);
  assert.equal(audit.tablesCount, 3);
  const expected = [
    { tableNumber: 2, sectionIndex: 0, reason: "floating" },
    { tableNumber: 3, sectionIndex: 0, reason: "container" },
  ];
  assert.deepEqual(audit.tableReviewDetails, expected);
  const result = await run(input);
  assert.deepEqual(result.report.layout?.tables, { changed: 1, review: 2 });
  assert.deepEqual(result.report.tableReviewDetails, expected);
  assert.equal(result.report.tablesNeedingReview, 2);
  assert.deepEqual(result.report.tableReviewDetails, expected);
  assert.deepEqual(findChild(findChild(parseXml(result.xml).root, "w:body")!, "w:sdt"), parseXml(wrapped).root);
});
async function make(xml = body) {
  const z = new JSZip();
  z.file("word/header1.xml", "original");
  z.file("word/footer1.xml", "original-footer");
  z.file(
    "word/document.xml",
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${xml}</w:body></w:document>`,
  );
  return new File(
    [await z.generateAsync({ type: "arraybuffer" })],
    "demo.docx",
  );
}
async function run(file: File, layoutOnlyMode = true) {
  const result = await formatWordDocument(file, {
    ...createDefaultFormatterConfig("vn_moet"),
    layoutOnlyMode,
    preserveDocumentContent: !layoutOnlyMode,
  });
  const zip = await JSZip.loadAsync(await result.docxFile.arrayBuffer());
  return {
    ...result,
    zip,
    xml: await zip.file("word/document.xml")!.async("string"),
  };
}
for (const mode of [true, false])
  test(`repair ${mode}`, async () => {
    const out = await run(await make(), mode);
    assert.equal((out.xml.match(/<w:pgMar/g) || []).length, 2);
    assert.match(out.xml, /w:line="312"/);
    assert.match(out.xml, /w:sz w:val="26"/);
    assert.doesNotMatch(out.xml, /asciiTheme|afterLines|hanging/);
    assert.match(out.xml, /<w:i\/><w:sz/);
    assert.match(out.xml, /w:orient="landscape"/);
    assert.match(out.xml, /w:type="page"/);
    assert.equal(
      await out.zip.file("word/header1.xml")!.async("string"),
      "original",
    );
    assert.equal((await run(out.docxFile, mode)).xml, out.xml);
  });
test("nested fields, protected paragraphs and numbered lists", async () => {
  const field =
    '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r></w:p><w:p><w:r><w:t>TOC</w:t></w:r></w:p><w:p><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>';
  const result = await run(
    await make(
      field +
        '<w:p><w:pPr><w:numPr/><w:ind w:hanging="720"/></w:pPr><w:r><w:t>item</w:t></w:r></w:p>',
    ),
  );
  assert.ok(result.xml.includes(field));
  assert.match(result.xml, /w:hanging="720"/);
  assert.equal(result.report.layout?.checked, 1);
  assert.deepEqual((await run(result.docxFile)).report.layout?.changes, {});
});
test("headings, tables and captions follow distinct rules", async () => {
  const { xml } = await run(
    await make(
      '<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Title</w:t></w:r></w:p><w:p><w:r><w:t>Bảng 1.2: Data</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>123</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
    ),
  );
  assert.match(xml, /w:sz w:val="28"/);
  assert.match(xml, /w:sz w:val="24"/);
  assert.match(xml, /w:line="240"/);
  assert.match(xml, /w:jc w:val="center"/);
});
test("wide table fits text area, merged cells and second pass stay stable", async () => {
  const { xml, docxFile } = await run(
    await make(
      '<w:tbl><w:tblPr><w:tblW w:type="dxa" w:w="15000"/></w:tblPr><w:tblGrid><w:gridCol w:w="5000"/><w:gridCol w:w="10000"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:type="dxa" w:w="15000"/><w:gridSpan w:val="2"/></w:tcPr><w:p/></w:tc></w:tr></w:tbl>',
    ),
  );
  assert.match(xml, /w:gridCol w:w="3118"/);
  assert.match(xml, /w:tcW w:type="dxa" w:w="9355"/);
  assert.equal((await run(docxFile)).xml, xml);
});
test("derived heading and inherited numbering retain semantics", async () => {
  const z = await JSZip.loadAsync(
    await (
      await make(
        '<w:p><w:pPr><w:pStyle w:val="Local"/></w:pPr><w:r><w:t>Result</w:t></w:r></w:p><w:p><w:pPr><w:pStyle w:val="Items"/><w:ind w:hanging="400"/></w:pPr><w:r><w:t>First item</w:t></w:r></w:p>',
      )
    ).arrayBuffer(),
  );
  z.file(
    "word/styles.xml",
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:styleId="Local"><w:basedOn w:val="Parent"/></w:style><w:style w:styleId="Parent"><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style><w:style w:styleId="Items"><w:pPr><w:numPr><w:numId w:val="3"/></w:numPr></w:pPr></w:style></w:styles>',
  );
  const { xml } = await run(
    new File([await z.generateAsync({ type: "arraybuffer" })], "derived.docx"),
  );
  assert.match(xml, /w:keepNext/);
  assert.match(xml, /w:hanging="400"/);
});
test("changing presets replaces old values and converges after one pass", async () => {
  let current = await make(
    "<w:p><w:r><w:t>Kiểm tra</w:t></w:r></w:p><w:sectPr/>",
  );
  for (const paperSize of ["Letter", "A4"] as const)
    for (const fontFamily of ["Arial", "Times New Roman"] as const)
      for (const lineSpacing of [1, 1.3, 1.5, 2]) {
        const cfg = {
          ...createDefaultFormatterConfig("vn_moet"),
          layoutOnlyMode: true,
          fontFamily,
          paperSize,
          lineSpacing,
        };
        const result = await formatWordDocument(current, cfg);
        current = result.docxFile;
        const zip = await JSZip.loadAsync(await current.arrayBuffer());
        const xml = await zip.file("word/document.xml")!.async("string");
        assert.ok(xml.includes(`w:ascii="${fontFamily}"`));
        assert.ok(xml.includes(`w:line="${Math.round(240 * lineSpacing)}"`));
        assert.ok(
          xml.includes(`w:w="${paperSize === "Letter" ? 12240 : 11906}"`),
        );
        assert.deepEqual(
          (await formatWordDocument(current, cfg)).report.layout?.changes,
          {},
        );
      }
});
test("two columns reserve the gutter between them and respect table indent", async () => {
  const table =
    '<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblInd w:w="120" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="9000"/></w:tblGrid><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl>';
  const result = await run(
    await make(
      table + '<w:sectPr><w:cols w:num="2" w:space="720"/></w:sectPr>',
    ),
  );
  assert.match(result.xml, /w:gridCol w:w="4197"/);
  assert.equal(result.report.layout?.tables.review, 0);
  assert.equal((await run(result.docxFile)).xml, result.xml);
});
test("floating and asymmetric tables are flagged without guessing positions", async () => {
  for (const floating of [true, false]) {
    const table = `<w:tbl><w:tblPr>${floating ? '<w:tblpPr w:tblpX="100"/>' : ""}</w:tblPr><w:tblGrid><w:gridCol w:w="13000"/></w:tblGrid><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl>`;
    const result = await run(
      await make(
        table +
          (floating
            ? "<w:sectPr/>"
            : '<w:sectPr><w:cols w:num="2" w:equalWidth="0"/></w:sectPr>'),
      ),
    );
    const parsed = findChild(parseXml(result.xml).root, "w:body")!;
    assert.deepEqual(findChild(parsed, "w:tbl"), parseXml(table).root);
    assert.equal(result.report.layout?.tables.changed, 0);
    assert.equal(result.report.layout?.tables.review, 1);
  }
});
test("manual outline headings get a level but dates, decimals and prose stay body text", async () => {
  const lines = [
    "1.2 Phương pháp nghiên cứu",
    "1.2.3. Phạm vi khảo sát",
    "25.12.2026 Ngày nghiệm thu",
    "3.14 là giá trị gần đúng.",
    "1.5 triệu đồng",
    "1.2.3.4 Chi tiết",
    "1.2 Kết quả đã được kiểm tra.",
  ];
  const result = await run(
    await make(
      lines.map((t) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`).join(""),
    ),
  );
  const levels = result.xml
    .split("<w:p>")
    .slice(1)
    .map((p) => p.match(/<w:outlineLvl w:val="(\d+)"/)?.[1]);
  assert.deepEqual(levels, [
    "1",
    "2",
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
  assert.equal((await run(result.docxFile)).xml, result.xml);
});
test("custom subheading stays distinct from a sentence summarizing a chapter", async () => {
  const { xml } = await run(
    await make(
      '<w:p><w:pPr><w:pStyle w:val="KLSubheading"/></w:pPr><w:r><w:t>Phần I. Thông tin chung</w:t></w:r></w:p><w:p><w:r><w:t>Chương 1. Cơ sở lý luận.</w:t></w:r></w:p>',
    ),
  );
  assert.match(xml.split("<w:p>")[1], /w:keepNext/);
  assert.doesNotMatch(xml.split("<w:p>")[2], /w:keepNext/);
});
test("oversized inline picture scales uniformly, preserving crop and anchor", async () => {
  const image =
    '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="12700000" cy="6350000"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:srcRect l="500"/></pic:blipFill><pic:spPr><a:xfrm><a:ext cx="12700000" cy="6350000"/></a:xfrm></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
  const anchor =
    '<w:p><w:r><w:drawing><wp:anchor><wp:extent cx="12700000" cy="6350000"/></wp:anchor></w:drawing></w:r></w:p>';
  const small = image
    .replaceAll("12700000", "100000")
    .replaceAll("6350000", "50000");
  const pair = image.replace("</w:p>", "") + small.replace("<w:p>", "");
  const both = await run(await make(pair));
  assert.equal(both.report.layout?.images.changed, 1);
  assert.equal(both.report.layout?.images.review, 0);
  assert.ok(both.xml.includes('cx="100000"'));
  const out = await run(await make(image + anchor));
  assert.equal(out.xml.match(/cx="5940425" cy="2970213"/g)?.length, 2);
  assert.ok(out.xml.includes(anchor));
  assert.ok(out.xml.includes('l="500"'));
  assert.equal((await run(out.docxFile)).xml, out.xml);
});
test("preserve numeric entities, literal entity text and significant spaces", async () => {
  const input =
    '<w:p><w:r><w:t xml:space="preserve">  &#x110;&#7863;t &amp; &#x1F4C4; &amp;#65;  </w:t></w:r></w:p>';
  const { xml } = await run(await make(input));
  assert.ok(xml.includes("  Đặt &amp; 📄 &amp;#65;  "), xml);
});
test("keep encoded carriage returns and attribute whitespace across XML readers", async () => {
  const { xml } = await run(
    await make(
      '<w:p><w:bookmarkStart w:id="5" w:name="a&#9;b"/><w:r><w:t>Đoạn&#13;hai</w:t></w:r></w:p>',
    ),
  );
  assert.ok(xml.includes("Đoạn&#13;hai"));
  assert.ok(xml.includes("a&#9;b"));
});
test("normalize literal XML line endings before decoding character references", () => {
  const root = parseXml('<x name="a\tb&#9;c">a\r\nb\rc&#13;d</x>').root;
  assert.equal(root.attrs.name, "a b\tc");
  assert.deepEqual(root.children, [{ kind: "text", text: "a\nb\nc\rd" }]);
});
test("reject damaged DOCX instead of silently closing or dropping paragraphs", async () => {
  for (const fragment of [
    "<w:p><w:r><w:t>lost</w:t></w:p>",
    "<w:p></w:p></w:p>",
    "<w:p><!-- truncated",
  ]) {
    const f = await make(fragment);
    await assert.rejects(run(f), /XML/);
  }
});
test("audit identifies the original and corrected explicit values at a specific paragraph", async () => {
  const { report, docxFile } = await run(
    await make(
      '<w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:sz w:val="40"/></w:rPr><w:t>Test</w:t></w:r></w:p>',
    ),
  );
  assert.ok(
    report.layout?.examples.some(
      (x) => x.includes("Đoạn 1") && x.includes("20 pt → 13 pt"),
    ),
  );
  assert.ok(report.layout?.examples.some((x) => x.includes("phải → đều")));
  assert.deepEqual((await run(docxFile)).report.layout?.examples, []);
});
test("audit uses readable margin labels and units", async () => {
  const { report } = await run(
    await make('<w:sectPr><w:pgMar w:right="1134"/></w:sectPr>'),
  );
  assert.ok(
    report.layout?.examples.some((t) => t.includes("lề phải 2 cm → 1,5 cm")),
  );
});
test("layout repair keeps original whitespace policy even on text with edge spaces", async () => {
  const { xml } = await run(
    await make(
      '<w:p><w:r><w:t> space </w:t><w:t xml:space="default"> end </w:t></w:r></w:p>',
    ),
  );
  assert.ok(
    xml.includes('<w:t> space </w:t><w:t xml:space="default"> end </w:t>'),
  );
});
test("default DOCX configuration protects section structure without UI flags", async () => {
  const original = await make();
  const out = await formatWordDocument(
    original,
    createDefaultFormatterConfig("vn_moet"),
  );
  assert.ok(out.report.layout);
  const z = await JSZip.loadAsync(await out.docxFile.arrayBuffer());
  assert.equal(await z.file("word/header1.xml")!.async("string"), "original");
  assert.equal(await z.file("word/footer1.xml")!.async("string"), "original-footer");
  assert.equal(
    (await z.file("word/document.xml")!.async("string")).match(/<w:sectPr/g)
      ?.length,
    2,
  );
});

test("safe DOCX mode keeps every non-document part byte-for-byte semantically intact", async () => {
  const original = await make();
  const source = await JSZip.loadAsync(await original.arrayBuffer());
  source.file("word/customXml/item1.xml", "<custom><value>keep this metadata</value></custom>");
  source.file("word/media/fixture.bin", new Uint8Array([0, 1, 2, 255, 9]));
  const input = new File([await source.generateAsync({ type: "arraybuffer" })], "parts.docx");
  const out = await run(input, false);
  for (const name of ["word/header1.xml", "word/footer1.xml", "word/customXml/item1.xml", "word/media/fixture.bin"]) {
    assert.deepEqual(
      await out.zip.file(name)!.async("uint8array"),
      await source.file(name)!.async("uint8array"),
      name,
    );
  }
});

test("safe DOCX mode preserves distinct custom header/footer references across sections", async () => {
  const xml = `<w:p><w:pPr><w:sectPr><w:headerReference w:type="default" r:id="rIdH1"/><w:footerReference w:type="default" r:id="rIdF1"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:left="1440" w:right="1440" w:top="1440" w:bottom="1440"/></w:sectPr></w:pPr><w:r><w:t>Section one</w:t></w:r></w:p><w:sectPr><w:headerReference w:type="default" r:id="rIdH2"/><w:footerReference w:type="default" r:id="rIdF2"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:left="1440" w:right="1440" w:top="1440" w:bottom="1440"/></w:sectPr>`;
  const input = await make(xml);
  const out = await run(input, true);
  assert.deepEqual(
    findAll(parseXml(out.xml).root, "w:headerReference").map((n) => n.attrs["r:id"]),
    ["rIdH1", "rIdH2"],
  );
  assert.deepEqual(
    findAll(parseXml(out.xml).root, "w:footerReference").map((n) => n.attrs["r:id"]),
    ["rIdF1", "rIdF2"],
  );
});
