import JSZip from 'jszip';

export type UniversityPresetId =
  | 'vn_moet'
  | 'vn_thesis'
  | 'apa7'
  | 'harvard'
  | 'ieee'
  | 'nd30'
  | 'exam'
  | 'journal'
  | 'custom';
export type ReferenceStandard = 'moet_vn' | 'apa7' | 'ieee' | 'harvard' | 'keep';
export type CitationToolMode = 'none' | 'zotero_mendeley' | 'word_endnote_xml';
export type FrontMatterNumbering = 'roman' | 'none';
export type CoverHandlingMode = 'keep_or_auto' | 'generate' | 'none';

export interface CoverGeneratorFields {
  university: string; faculty: string; docType: string; title: string;
  studentName: string; studentId: string; className: string; supervisor: string;
  placeAndYear: string; bordered: boolean;
}

export interface WordFormatterConfig {
  presetId: UniversityPresetId; universityId?: string; paperSize: 'A4' | 'Letter';
  marginsCm: { top: number; bottom: number; left: number; right: number };
  fontFamily: 'Times New Roman' | 'Arial'; fontSizePt: number;
  headingSizesPt: { h1: number; h2: number; h3: number; caption: number };
  lineSpacing: number;
  spaceBeforePt: number; spaceAfterPt: number; alignment: 'both' | 'left'; firstLineIndentCm: number;
  enableSectionBreaks: boolean; frontMatterNumbering: FrontMatterNumbering;
  pageNumberAlign: 'center' | 'right'; pageNumberPosition: 'bottom_center' | 'bottom_right' | 'top_center';
  headerText: string; coverMode: CoverHandlingMode;
  coverFields: CoverGeneratorFields; includeToc: boolean; includeListOfTables: boolean;
  includeListOfFigures: boolean; maxHeadingDepth: 2 | 3 | 4;
  pageBreakMajorChapters: boolean; autoFitTablesAndRepeatHeader: boolean;
  autoCaptionTablesAndFigures: boolean; normalizeMathAndEquations: boolean;
  cleanWhitespaceAndOrphans: boolean; preserveLandscape: boolean; layoutOnlyMode: boolean;
  preserveDocumentContent?: boolean;
  referenceStandard: ReferenceStandard; citationTool: CitationToolMode; language: 'vi' | 'en';
}
export interface DetectedOutlineItem { level: 1 | 2 | 3; text: string; zone: 'front' | 'body'; estPage: number; }

export interface WordAuditReport {
  layout?: ReturnType<typeof import('./layoutRepair').repair>;
  fileName: string; wordCount: number; paragraphCount: number; hasDetectedCover: boolean;
  detectedUniversityId?: string; detectedUniversityName?: string; detectedCategory?: 'academic' | 'nd30' | 'exam';
  frontMatterHeadings: number; headingsH1: number; headingsH2: number; headingsH3: number;
  tablesCount: number; uncaptionedTables: number; overflowingTables: number; tablesNeedingReview: number;
  tableReviewDetails?: import('./tableFit').TableReviewDetail[];
  figuresCount: number; uncaptionedFigures: number; equationsCount: number;
  latexInlineConverted: number; referencesCount: number; liveCitationFieldsDetected: number;
  whitespaceFixes: number; emptyParagraphsRemoved: number; sectionBreaksCreated: number;
  outlinePreview: DetectedOutlineItem[];
}

export interface FormattedWordOutput { docxFile: File; risContent: string; bibContent: string; report: WordAuditReport; }
type PresetEntry = { label: string; badge: string; desc: string; config: Omit<WordFormatterConfig, 'coverFields' | 'headerText'> };

const baseFlags = {
  enableSectionBreaks: true, pageNumberAlign: 'center' as const, pageNumberPosition: 'bottom_center' as const,
  coverMode: 'keep_or_auto' as const, includeToc: true, includeListOfTables: true, includeListOfFigures: true,
  maxHeadingDepth: 4 as const, pageBreakMajorChapters: true, autoFitTablesAndRepeatHeader: true,
  autoCaptionTablesAndFigures: true, normalizeMathAndEquations: true, cleanWhitespaceAndOrphans: true,
  preserveLandscape: true, preserveDocumentContent: true, layoutOnlyMode: false, citationTool: 'none' as const,
  headingSizesPt: { h1: 14, h2: 14, h3: 13, caption: 12 },
};

export const UNIVERSITY_PRESETS: Record<Exclude<UniversityPresetId, 'custom'>, PresetEntry> = {
  vn_moet: {
    label: 'Chuẩn Bộ GD&ĐT / Đại học VN', badge: 'MOET VN',
    desc: 'A4, Times New Roman 13pt, giãn dòng 1.3, lề 2/2/3/1.5 cm',
    config: {
      ...baseFlags, presetId: 'vn_moet', paperSize: 'A4',
      marginsCm: { top: 2.0, bottom: 2.0, left: 3.0, right: 1.5 },
      fontFamily: 'Times New Roman', fontSizePt: 13, lineSpacing: 1.3, spaceBeforePt: 0,
      spaceAfterPt: 6, alignment: 'both', firstLineIndentCm: 1.0,
      frontMatterNumbering: 'roman', referenceStandard: 'moet_vn', language: 'vi',
    },
  },
  vn_thesis: {
    label: 'Khóa luận ĐHQG / Bách Khoa', badge: 'VN Thesis',
    desc: 'A4, Times New Roman 13pt, giãn dòng 1.5, lề 2.5/2.5/3.5/2.0 cm',
    config: {
      ...baseFlags, presetId: 'vn_thesis', paperSize: 'A4',
      marginsCm: { top: 2.5, bottom: 2.5, left: 3.5, right: 2.0 },
      fontFamily: 'Times New Roman', fontSizePt: 13, lineSpacing: 1.5, spaceBeforePt: 0,
      spaceAfterPt: 6, alignment: 'both', firstLineIndentCm: 1.27,
      frontMatterNumbering: 'roman', referenceStandard: 'moet_vn', language: 'vi',
    },
  },
  apa7: {
    label: 'APA 7 Quốc tế', badge: 'APA 7',
    desc: 'A4, Times New Roman 12pt, giãn dòng 2.0, lề 2.54 cm đều, căn trái',
    config: {
      ...baseFlags, presetId: 'apa7', paperSize: 'A4',
      marginsCm: { top: 2.54, bottom: 2.54, left: 2.54, right: 2.54 },
      fontFamily: 'Times New Roman', fontSizePt: 12, headingSizesPt: { h1: 12, h2: 12, h3: 12, caption: 11 },
      lineSpacing: 2.0, spaceBeforePt: 0, spaceAfterPt: 0, alignment: 'left', firstLineIndentCm: 1.27,
      frontMatterNumbering: 'roman', pageNumberAlign: 'right', pageNumberPosition: 'bottom_right',
      referenceStandard: 'apa7', language: 'en',
    },
  },
  harvard: {
    label: 'Harvard Quốc tế', badge: 'Harvard',
    desc: 'A4, Arial 11pt, giãn dòng 1.5, lề 2.54 cm đều, không thụt đầu dòng',
    config: {
      ...baseFlags, presetId: 'harvard', paperSize: 'A4',
      marginsCm: { top: 2.54, bottom: 2.54, left: 2.54, right: 2.54 },
      fontFamily: 'Arial', fontSizePt: 11, headingSizesPt: { h1: 13, h2: 12, h3: 11, caption: 10 },
      lineSpacing: 1.5, spaceBeforePt: 0, spaceAfterPt: 6, alignment: 'both', firstLineIndentCm: 0,
      frontMatterNumbering: 'roman', referenceStandard: 'harvard', language: 'en',
    },
  },
  ieee: {
    label: 'IEEE Kỹ thuật & CNTT', badge: 'IEEE',
    desc: 'A4, Times New Roman 12pt, giãn dòng 1.3, lề 1.9/2.54/1.6/1.6 cm',
    config: {
      ...baseFlags, presetId: 'ieee', paperSize: 'A4',
      marginsCm: { top: 1.9, bottom: 2.54, left: 1.6, right: 1.6 },
      fontFamily: 'Times New Roman', fontSizePt: 12, headingSizesPt: { h1: 13, h2: 12, h3: 12, caption: 10 },
      lineSpacing: 1.3, spaceBeforePt: 0, spaceAfterPt: 6, alignment: 'both', firstLineIndentCm: 0.63,
      frontMatterNumbering: 'roman', referenceStandard: 'ieee', language: 'en',
    },
  },
  nd30: {
    label: 'Nghị định 30/2020/NĐ-CP', badge: 'NĐ 30',
    desc: 'Văn bản hành chính: TNR 13pt, giãn 1.2, lề 2/2/3/2 cm, số trang trên giữa',
    config: {
      ...baseFlags, presetId: 'nd30', paperSize: 'A4',
      marginsCm: { top: 2.0, bottom: 2.0, left: 3.0, right: 2.0 },
      fontFamily: 'Times New Roman', fontSizePt: 13, headingSizesPt: { h1: 14, h2: 13, h3: 13, caption: 11 },
      lineSpacing: 1.2, spaceBeforePt: 0, spaceAfterPt: 6, alignment: 'both', firstLineIndentCm: 1.0,
      enableSectionBreaks: false, frontMatterNumbering: 'none', pageNumberPosition: 'top_center',
      coverMode: 'none', includeToc: false, includeListOfTables: false, includeListOfFigures: false,
      pageBreakMajorChapters: false, autoCaptionTablesAndFigures: false, referenceStandard: 'keep', language: 'vi',
    },
  },
  exam: {
    label: 'Đề thi & Đề cương ôn tập', badge: 'Đề thi',
    desc: 'Lề 2/1.5/2/1.5 cm, TNR 12pt, giãn 1.2 bảo vệ công thức & không chèn bìa/TOC',
    config: {
      ...baseFlags, presetId: 'exam', paperSize: 'A4',
      marginsCm: { top: 2.0, bottom: 1.5, left: 2.0, right: 1.5 },
      fontFamily: 'Times New Roman', fontSizePt: 12, headingSizesPt: { h1: 13, h2: 12, h3: 12, caption: 11 },
      lineSpacing: 1.2, spaceBeforePt: 0, spaceAfterPt: 3, alignment: 'both', firstLineIndentCm: 0,
      enableSectionBreaks: false, frontMatterNumbering: 'none', coverMode: 'none',
      includeToc: false, includeListOfTables: false, includeListOfFigures: false,
      pageBreakMajorChapters: false, autoCaptionTablesAndFigures: false, referenceStandard: 'keep', language: 'vi',
    },
  },
  journal: {
    label: 'Tạp chí / Nghiên cứu tự do', badge: 'Tạp chí',
    desc: 'IMRaD / Pháp lý: lề 2.5/2.5/3/2 cm, 13pt, giãn 1.25, không bìa/TOC',
    config: {
      ...baseFlags, presetId: 'journal', paperSize: 'A4',
      marginsCm: { top: 2.5, bottom: 2.5, left: 3.0, right: 2.0 },
      fontFamily: 'Times New Roman', fontSizePt: 13, headingSizesPt: { h1: 14, h2: 13, h3: 13, caption: 11 },
      lineSpacing: 1.25, spaceBeforePt: 0, spaceAfterPt: 6, alignment: 'both', firstLineIndentCm: 1.0,
      enableSectionBreaks: false, frontMatterNumbering: 'none', coverMode: 'none',
      includeToc: false, includeListOfTables: false, includeListOfFigures: false,
      pageBreakMajorChapters: false, referenceStandard: 'apa7', language: 'vi',
    },
  },
};

export function createDefaultFormatterConfig(
  presetId: Exclude<UniversityPresetId, 'custom'> = 'vn_moet',
): WordFormatterConfig {
  const base = UNIVERSITY_PRESETS[presetId].config;
  return {
    ...base, marginsCm: { ...base.marginsCm }, headerText: '',
    coverFields: {
      university: 'TRƯỜNG ĐẠI HỌC KINH TẾ QUỐC DÂN', faculty: 'KHOA CÔNG NGHỆ THÔNG TIN',
      docType: 'TIỂU LUẬN HỌC PHẦN', title: 'TÊN ĐỀ TÀI NGHIÊN CỨU',
      studentName: 'Nguyễn Minh Anh', studentId: '11220001', className: 'K64-CNTT',
      supervisor: 'TS. Trần Văn Hùng', placeAndYear: `Hà Nội, ${new Date().getFullYear()}`,
      bordered: true,
    },
  };
}

export function parseSchoolGuidelineText(raw: string): { patch: Partial<WordFormatterConfig>; detectedLabels: string[] } {
  const lower = raw.replace(/,/g, '.').toLowerCase();
  const patch: Partial<WordFormatterConfig> = {};
  const labels: string[] = [];
  const toCm = (v: number, unit?: string) => (unit && /in/i.test(unit) ? +(v * 2.54).toFixed(2) : +v.toFixed(2));
  const pickM = (re: RegExp) => { const m = lower.match(re); return m ? toCm(Number(m[1]), m[2]) : undefined; };
  if (/\bletter\b/i.test(lower)) { patch.paperSize = 'Letter'; labels.push('Khổ Letter'); }
  else if (/\ba4\b/i.test(lower)) { patch.paperSize = 'A4'; labels.push('Khổ A4'); }
  if (/times\s*new\s*roman/i.test(lower)) { patch.fontFamily = 'Times New Roman'; labels.push('Times New Roman'); }
  else if (/\barial\b/i.test(lower)) { patch.fontFamily = 'Arial'; labels.push('Arial'); }
  const sizeM = lower.match(/(?:cỡ\s*chữ|font\s*size|size|pt)?\s*(\d{2}(?:\.\d+)?)\s*pt\b|(?:cỡ\s*chữ|font\s*size)\s*[:=]?\s*(\d{2})/i);
  const ptVal = Number(sizeM?.[1] ?? sizeM?.[2]);
  if (ptVal >= 9 && ptVal <= 18) { patch.fontSizePt = ptVal; labels.push(`${ptVal}pt`); }
  if (/\bdouble\b|giãn\s*dòng\s*đôi/i.test(lower)) { patch.lineSpacing = 2.0; labels.push('Line spacing 2.0'); }
  else {
    const lsM = lower.match(/(?:giãn\s*dòng|line\s*spacing|spacing|dãn\s*dòng)\s*[:=]?\s*(1\.\d+|2(?:\.0)?)/i);
    if (lsM) { patch.lineSpacing = Number(lsM[1]); labels.push(`Line ${lsM[1]}`); }
  }
  const befM = lower.match(/(?:before|trước)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(?:pt)?/i);
  const aftM = lower.match(/(?:after|sau)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(?:pt)?/i);
  if (befM) { patch.spaceBeforePt = Number(befM[1]); labels.push(`Before ${befM[1]}pt`); }
  if (aftM) { patch.spaceAfterPt = Number(aftM[1]); labels.push(`After ${aftM[1]}pt`); }
  const top = pickM(/(?:trên|top)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(cm|in(?:ch)?)?/i);
  const bottom = pickM(/(?:dưới|bottom)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(cm|in(?:ch)?)?/i);
  const left = pickM(/(?:trái|left)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(cm|in(?:ch)?)?/i);
  const right = pickM(/(?:phải|right)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(cm|in(?:ch)?)?/i);
  const mAll = lower.match(/(?:lề|margins?)\s*(?:đều|all)?\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(cm|in(?:ch)?)/i);
  if (top || bottom || left || right) {
    patch.marginsCm = { top: top ?? 2.0, bottom: bottom ?? 2.0, left: left ?? 3.0, right: right ?? 1.5 };
    labels.push(`Lề ${patch.marginsCm.top}/${patch.marginsCm.bottom}/${patch.marginsCm.left}/${patch.marginsCm.right} cm`);
  } else if (mAll) {
    const v = toCm(Number(mAll[1]), mAll[2]);
    patch.marginsCm = { top: v, bottom: v, left: v, right: v }; labels.push(`Lề đều ${v} cm`);
  }
  if (/\bapa\s*7?\b/i.test(lower)) { patch.referenceStandard = 'apa7'; labels.push('APA 7'); }
  else if (/\bieee\b/i.test(lower)) { patch.referenceStandard = 'ieee'; labels.push('IEEE'); }
  else if (/\bharvard\b/i.test(lower)) { patch.referenceStandard = 'harvard'; labels.push('Harvard'); }
  else if (/bộ\s*giáo\s*dục|bộ\s*gd|moet/i.test(lower)) { patch.referenceStandard = 'moet_vn'; labels.push('Chuẩn Bộ GD&ĐT'); }
  if (/la\s*mã|roman|\bi,\s*ii\b/i.test(lower)) {
    patch.frontMatterNumbering = 'roman'; patch.enableSectionBreaks = true; labels.push('Đánh số La Mã (i, ii)');
  }
  if (/endnote/i.test(lower)) { patch.citationTool = 'word_endnote_xml'; labels.push('EndNote/Word XML'); }
  else if (/zotero|mendeley/i.test(lower)) { patch.citationTool = 'zotero_mendeley'; labels.push('Zotero/Mendeley'); }
  return { patch, detectedLabels: labels };
}

export async function buildSampleMessyDocx(): Promise<File> {
  const zip = new JSZip();
  const p = (t: string) => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
  const png1x1 = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2Z0AAAAASUVORK5CYII='), (c) => c.charCodeAt(0));
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/></Relationships>');
  zip.file('word/media/image1.png', png1x1);

  const tbl = '<w:tbl><w:tblPr><w:tblW w:w="14000" w:type="dxa"/></w:tblPr><w:tr><w:tc><w:p><w:r><w:t>Khu vực</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Giá trị</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>Miền Bắc</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>450</w:t></w:r></w:p></w:tc></w:tr></w:tbl>';
  const img = '<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="7500000" cy="4000000"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="1" name="Picture 1"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="Picture 1"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="7500000" cy="4000000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
  const math = '<w:p><w:r><w:t xml:space="preserve">Hệ số co giãn: $E_D^P = \\frac{\\Delta Q}{\\Delta P}$ trong mô hình cung cầu.</w:t></w:r></w:p><w:p><m:oMathPara><m:oMath><m:r><m:t>Y = a + bX</m:t></m:r></m:oMath></m:oMathPara></w:p>';
  const body = [
    p('TRƯỜNG ĐẠI HỌC KINH TẾ QUỐC DÂN'), p('TIỂU LUẬN KINH TẾ VI MÔ'),
    p('Sinh viên thực hiện: Nguyễn Minh Anh'), p('LỜI CẢM ƠN'),
    p('Xin chân thành cảm ơn giảng viên hướng dẫn đã hỗ trợ hoàn thành bài tiểu luận.'),
    p('CHƯƠNG 1: CƠ SỞ LÝ LUẬN ........ 1'), p('LỜI MỞ ĐẦU'),
    p('Nghiên cứu hành vi tiêu dùng đóng vai trò thiết yếu  trong kinh tế học , đặc biệt ở thị trường mới nổi.'),
    '<w:p/>', '<w:p/>', '<w:p/>', p('CHƯƠNG 1: CƠ SỞ LÝ LUẬN'), p('1.1. Khái niệm và bản chất'),
    p('1.1.1. Đặc điểm cơ bản'), tbl, p('| Chỉ tiêu | 2024 | 2025 |'), p('| --- | --- | --- |'),
    p('| Doanh thu | 120 | 158 |'), img, math, p('TÀI LIỆU THAM KHẢO'),
    p('Trần Thị Bình (2022). Kinh tế học hành vi ứng dụng. NXB Tài Chính.'),
    p('Nguyễn Văn An (2021). Giáo trình Kinh tế vi mô. NXB Đại học Kinh tế Quốc dân.'),
    p('Smith, J. (2020). Microeconomics for Policy Analysis. Oxford Press.'),
    p('Kotler, P. (2019). Marketing Management (15th ed.). Pearson.'),
  ].join('');
  zip.file('word/document.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><w:body>' + body + '<w:sectPr/></w:body></w:document>');
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([new Uint8Array(bytes)], 'Bai_tap_tho_chua_format.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
