import { fitTables, fitImages, getDocumentSections } from "./tableFit";
import {
  el,
  findChild,
  findAll,
  getParagraphPlainText,
  type XmlElement as E,
} from "./xmlAst";
import type { WordFormatterConfig as Config } from "./typesAndPresets";
const order: Record<string, string[]> = {
  "w:sectPr":
    "headerReference footerReference footnotePr endnotePr type pgSz pgMar paperSrc pgBorders lnNumType pgNumType cols formProt vAlign noEndnote titlePg textDirection bidi rtlGutter docGrid printerSettings sectPrChange".split(
      " ",
    ),
  "w:pPr":
    "pStyle keepNext keepLines pageBreakBefore framePr widowControl numPr suppressLineNumbers pBdr shd tabs suppressAutoHyphens kinsoku wordWrap overflowPunct topLinePunct autoSpaceDE autoSpaceDN bidi adjustRightInd snapToGrid spacing ind contextualSpacing mirrorIndents suppressOverlap jc textDirection textAlignment textboxTightWrap outlineLvl divId cnfStyle rPr sectPr pPrChange".split(
      " ",
    ),
  "w:rPr":
    "rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid vanish webHidden color spacing w kern position sz szCs highlight u effect bdr shd fitText vertAlign rtl cs em lang eastAsianLayout specVanish oMath rPrChange".split(
      " ",
    ),
};
function ensure(parent: E, key: string) {
  const tag = "w:" + key;
  const existing = findChild(parent, tag);
  if (existing) return existing;
  const node = el(tag);
  const keys = order[parent.tag];
  const i = keys
    ? parent.children.findIndex(
        (n) =>
          n.kind === "el" && keys.indexOf(n.tag.slice(2)) > keys.indexOf(key),
      )
    : 0;
  parent.children.splice(i < 0 ? parent.children.length : i, 0, node);
  return node;
}
const tw = (n: number) => Math.round((n * 1440) / 2.54);
const val = (n: E | undefined, key: string) =>
  n && findChild(n, "w:" + key)?.attrs["w:val"];
const labels: Record<string, string> = {
  right: "phải",
  left: "trái",
  top: "trên",
  bottom: "dưới",
  w: "rộng",
  h: "cao",
  code: "mã khổ giấy",
  orient: "hướng giấy",
  before: "trước",
  after: "sau",
  firstLine: "dòng đầu",
  hanging: "thụt treo",
  line: "giãn dòng",
  lineRule: "kiểu giãn",
  ascii: "chữ Latin",
  hAnsi: "chữ có dấu",
  eastAsia: "chữ Đông Á",
  cs: "chữ phức hợp",
  asciiTheme: "phông chủ đề Latin",
  hAnsiTheme: "phông chủ đề chữ có dấu",
  eastAsiaTheme: "phông chủ đề Đông Á",
  beforeAutospacing: "khoảng cách tự động trước",
  afterAutospacing: "khoảng cách tự động sau",
};
const decimal = (v: number) => String(v).replace(".", ",");
const onOff = (node: E) => !/^(0|false|off)$/i.test(node.attrs["w:val"] ?? "1");
const styleKey = (name: string) => name.normalize("NFC").toLowerCase().replace(/[\s_-]+/g, "");
const specialStyle = /^(?:toc[1-9]?|tocheading|tableofcontents|tableoffigures|mục lục|mụclục[1-9]?|title|documenttitle|subtitle|tiêuđềtài liệu|quote|intensequote|blockquote|code|codeblock|htmlpreformatted|bibliography|danhmụctàiliệuthamkhảo)$/u;
const listStyle = /^(?:list|listparagraph|listbullet\d?|listnumber\d?|listcontinue\d?|bullet\d?)$/;
const revisions = ["w:del", "w:ins", "w:moveFrom", "w:moveTo"];

export function repair(body: E, c: Config, styles?: E) {
  const changes: Record<string, number> = {},
    examples: string[] = [];
  let at = "",
    seen = new Set<string>(),
    protectedCount = 0,
    checked = 0;
  function set(
    parent: E,
    key: string,
    attrs: Record<string, string | number>,
    category: string,
    drop = "",
  ) {
    const n = ensure(parent, key);
    const label = (a: string) =>
      (key === "pgMar" ? "lề " : "") + (labels[a] ?? a);
    const details: string[] = [];
    const describe = (a: string, v: string) => {
      if (key === "sz" || key === "szCs") return `${decimal(Number(v) / 2)} pt`;
      if (key === "jc")
        return (
          (
            {
              left: "trái",
              right: "phải",
              center: "giữa",
              both: "đều",
            } as Record<string, string>
          )[v] ?? v
        );
      if (key === "spacing" && ["before", "after"].includes(a))
        return `${decimal(Number(v) / 20)} pt`;
      if (["ind", "pgMar", "pgSz"].includes(key) && Number.isFinite(Number(v)))
        return `${decimal(Number(((Number(v) * 2.54) / 1440).toFixed(2)))} cm`;
      return v;
    };
    let changed = false;
    for (const a of drop.split(" "))
      if (a && "w:" + a in n.attrs) {
        details.push(`bỏ ${label(a)}`);
        delete n.attrs["w:" + a];
        changed = true;
      }
    for (const [a, v] of Object.entries(attrs))
      if (n.attrs["w:" + a] !== String(v)) {
        const old = n.attrs["w:" + a];
        if (old !== undefined)
          details.push(
            `${a === "val" ? "" : label(a) + " "}${describe(a, old)} → ${describe(a, String(v))}`,
          );
        n.attrs["w:" + a] = String(v);
        changed = true;
      }
    if (changed && !seen.has(category)) {
      seen.add(category);
      changes[category] = (changes[category] || 0) + 1;
      examples.push(
        `${at} · ${category} · ${details.length ? details.join(", ") : "bổ sung định dạng trực tiếp"}`,
      );
    }
  }
  const [w, h] = c.paperSize === "Letter" ? [12240, 15840] : [11906, 16838];
  if (!findChild(body, "w:sectPr")) body.children.push(el("w:sectPr"));
  const sections = getDocumentSections(body);
  sections.forEach((s, i) => {
    at = `Phần ${i + 1}`;
    seen.clear();
    const size = findChild(s, "w:pgSz")?.attrs;
    const landscape =
      c.preserveLandscape &&
      (size?.["w:orient"] === "landscape" ||
        (!size?.["w:orient"] && Number(size?.["w:w"]) > Number(size?.["w:h"])));
    set(
      s,
      "pgSz",
      {
        w: landscape ? h : w,
        h: landscape ? w : h,
        orient: landscape ? "landscape" : "portrait",
      },
      "Khổ giấy",
      "code",
    );
    const m = c.marginsCm;
    const mar = findChild(s, "w:pgMar")?.attrs;
    set(
      s,
      "pgMar",
      {
        left: tw(m.left),
        right: tw(m.right),
        top: tw(m.top),
        bottom: tw(m.bottom),
        header: mar?.["w:header"] ?? 720,
        footer: mar?.["w:footer"] ?? 720,
        gutter: mar?.["w:gutter"] ?? 0,
      },
      "Lề trang",
    );
  });
  // Older DOCX producers omit w:type on paragraph styles; treating those as
  // usable paragraph styles is safer than silently losing the outline chain.
  const definitions = (styles ? findAll(styles, "w:style") : []).filter(
    (n) => !n.attrs["w:type"] || n.attrs["w:type"] === "paragraph",
  );
  const byId = new Map(definitions.map((n) => [n.attrs["w:styleId"], n]));
  const defaultId =
    definitions.find(
      (n) =>
        n.attrs["w:type"] === "paragraph" &&
        /^(1|true|on)$/.test(n.attrs["w:default"]),
    )?.attrs["w:styleId"] ?? "";
  const defaultProperties = styles && findChild(findChild(styles, "w:docDefaults") ?? styles, "w:pPrDefault");
  const defaultParagraph = defaultProperties && findChild(defaultProperties, "w:pPr");
  // Resolve each property independently, starting with direct formatting. Style cycles must not hang the repair.
  function resolve(pr: E | undefined) {
    let id = val(pr, "pStyle") ?? defaultId,
      props = pr;
    const chain = new Set<string>(),
      labels: string[] = [];
    let outline: string | undefined, numbered: boolean | undefined, bidi: boolean | undefined;
    function readProperties(p: E | undefined) {
      outline ??= val(p, "outlineLvl");
      const num = p && findChild(p, "w:numPr");
      if (num) numbered ??= val(num, "numId") !== "0";
      const direction = p && findChild(p, "w:bidi");
      if (direction) bidi ??= onOff(direction);
    }
    while (true) {
      readProperties(props);
      if (!id || chain.has(id)) break;
      chain.add(id);
      const node = byId.get(id);
      labels.push(id, val(node, "name") ?? "");
      if (!node) break;
      props = findChild(node, "w:pPr");
      id = val(node, "basedOn") ?? "";
    }
    readProperties(defaultParagraph);
    return { roles: labels.map(styleKey), outline, numbered, bidi };
  }
  const ps = findAll(body, "w:p");
  const cells = new Set(
    findAll(body, "w:tbl").flatMap((t) => findAll(t, "w:p")),
  );
  const skip = new Set(
    ["w:sdt", "w:txbxContent", ...revisions].flatMap((tag) =>
      findAll(body, tag).flatMap((t) => findAll(t, "w:p")),
    ),
  );
  const first = ps.slice(0, 40).filter((p) => !cells.has(p) && !skip.has(p));
  const end = first.findIndex((p) => {
    const pr = findChild(p, "w:pPr"), sect = pr && findChild(pr, "w:sectPr");
    return findAll(p, "w:br").some((n) => n.attrs["w:type"] === "page") ||
      (sect && !["continuous", "nextColumn"].includes(val(sect, "type") ?? ""));
  });
  const coverLines = first.slice(0, end + 1).map((p) => getParagraphPlainText(p).trim()).filter(Boolean);
  const cover =
    end >= 0 &&
    coverLines.slice(0, 8).some((line) => /^(?:trường đại học|bộ giáo dục|học viện|university|.{1,60}\buniversity)(?:\s|$)/iu.test(line)) &&
    coverLines.some((line) => /^(?:đồ án|khóa luận|khoá luận|luận văn|luận án|báo cáo|tiểu luận|đề tài|giảng viên hướng dẫn|sinh viên thực hiện|thesis|dissertation|report|supervisor|submitted by)(?:\s|:|$)/iu.test(line))
      ? ps.indexOf(first[end])
      : -1;

  let depth = 0;
  ps.forEach((p, i) => {
    const text = getParagraphPlainText(p).trim(),
      pr = findChild(p, "w:pPr"),
      { roles, outline, numbered, bidi } = resolve(pr);
    const fields = findAll(p, "w:fldChar");
    const inside = depth > 0;
    for (const f of fields) {
      if (f.attrs["w:fldCharType"] === "begin") depth++;
      if (f.attrs["w:fldCharType"] === "end") depth = Math.max(0, depth - 1);
    }
    if (!text) return;
    if (
      inside ||
      fields.length ||
      skip.has(p) ||
      i <= cover ||
      roles.some((role) => specialStyle.test(role)) ||
      /([.]{3,}|…+)\s*\d+$/.test(text) ||
      [
        "w:drawing",
        "w:object",
        "w:pict",
        "w:fldSimple",
        "w:sdt",
        ...revisions,
        "m:oMath",
        "w:pPrChange",
      ].some((tag) => findAll(p, tag).length)
    ) {
      protectedCount++;
      return;
    }
    checked++;
    at = `Đoạn ${i + 1}`;
    seen.clear();
    const cell = cells.has(p),
      list = (numbered ?? roles.some((role) => listStyle.test(role))) || /^[-•–]\s/.test(text);
    const level = cell
      ? 0
      : outline !== undefined
        ? /^[0-8]$/.test(outline) ? Number(outline) + 1 : 0
        : Number(roles.map((role) => /^(?:heading|tiêuđề)([1-9])$/u.exec(role)?.[1]).find(Boolean) ?? 0);
    // Infer only short, unstyled outline labels. Keep lists and explicit levels authoritative.
    const candidate =
      !cell &&
      !list &&
      !level &&
      outline === undefined &&
      !roles.some((role) => /^(?:caption|tablecaption|figurecaption|chúthích)$/.test(role)) &&
      text.length <= 120 &&
      !/[.!?;…]$/u.test(text) &&
      !text.includes("\t");
    const manual =
      candidate &&
      /^([1-9]\d?\.\d{1,2}(?:\.\d{1,2})?)\.?\s+\p{Lu}[\p{L}\p{M}]/u.exec(text);
    const inferred = manual
      ? manual[1].split(".").length
      : candidate && /^(?:chương|chapter|phần)\s+(?:\d+|[IVX]+)(?:[.:\s]|$)/i.test(text) ? 1 : 0;
    const heading = level || inferred;
    const caption =
      !cell &&
      (roles.some((role) => /^(?:caption|tablecaption|figurecaption|chúthích)$/.test(role)) ||
        /^(bảng|hình|table|figure)\s+\d+(?:[.]\d+)*\s*[:.–-]/i.test(text));
    const size =
      2 *
      (heading === 1
        ? c.headingSizesPt.h1
        : heading === 2
          ? c.headingSizesPt.h2
          : heading >= 3
            ? c.headingSizesPt.h3
            : caption
              ? c.headingSizesPt.caption
              : c.fontSizePt);
    const pp = ensure(p, "pPr");
    if (inferred)
      set(pp, "outlineLvl", { val: heading - 1 }, "Cấp tiêu đề gõ tay");
    set(
      pp,
      "spacing",
      {
        before: cell ? 0 : c.spaceBeforePt * 20,
        after: cell ? 0 : c.spaceAfterPt * 20,
        line: cell ? 240 : Math.round(c.lineSpacing * 240),
        lineRule: "auto",
        beforeAutospacing: 0,
        afterAutospacing: 0,
      },
      "Giãn dòng và khoảng cách",
      "beforeLines afterLines",
    );
    if (!list && !cell && !bidi) {
      set(
        pp,
        "ind",
        {
          left: 0,
          right: 0,
          firstLine: heading || caption ? 0 : tw(c.firstLineIndentCm),
        },
        "Thụt dòng",
        "start end hanging hangingChars leftChars rightChars firstLineChars startChars endChars",
      );
      set(
        pp,
        "jc",
        {
          val:
            heading === 1 || caption
              ? "center"
              : heading
                ? "left"
                : c.alignment,
        },
        "Căn đoạn",
      );
    }
    if (heading) set(pp, "keepNext", { val: 1 }, "Giữ tiêu đề cùng nội dung");
    for (const r of findAll(p, "w:r")) {
      if (!findChild(r, "w:t")) continue;
      const rp = ensure(r, "rPr");
      if (
        findChild(rp, "w:vertAlign") ||
        findChild(rp, "w:rPrChange") ||
        /symbol|wingdings/i.test(
          Object.values(findChild(rp, "w:rFonts")?.attrs ?? {}).join(" "),
        )
      )
        continue;
      set(
        rp,
        "rFonts",
        {
          ascii: c.fontFamily,
          hAnsi: c.fontFamily,
          cs: c.fontFamily,
          eastAsia: c.fontFamily,
        },
        "Phông chữ",
        "asciiTheme hAnsiTheme eastAsiaTheme cstheme csTheme",
      );
      for (const key of ["sz", "szCs"])
        set(rp, key, { val: Math.round(size) }, "Cỡ chữ");
      if (heading) set(rp, "b", { val: 1 }, "In đậm tiêu đề");
    }
  });
  const images = fitImages(body, sections);
  if (images.changed) changes["Ảnh thu theo lề"] = images.changed;
  const tables = fitTables(body, sections);
  if (tables.changed) changes["Bảng thu theo lề"] = tables.changed;
  return {
    images,
    tables,
    changes,
    examples,
    checked,
    protectedCount,
    cover: cover >= 0,
  };
}
