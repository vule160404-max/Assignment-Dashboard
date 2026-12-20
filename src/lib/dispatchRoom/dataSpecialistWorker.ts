import JSZip from 'jszip';
import type { SessionContextImage } from '../../components/admin/writer/types';
import {
  buildGoogleFormCsv,
  buildGoogleFormQuestionSummaries,
  convertGoogleFormToQuantImport,
  simulateGoogleFormResponses,
  type GoogleFormAiCaller,
} from '../../components/admin/googleFormRunner';
import {
  GOOGLE_FORM_THEMES,
  parseBulkSurveyTextToQuestions,
  parseGeneratedQuestionsJson,
  type GoogleFormQuestion,
  type GoogleFormResponseRow,
  type GoogleFormTheme,
} from '../../components/admin/googleFormHelpers';
import type { GoogleFormQuestionSummaryItem } from '../../components/admin/googleFormChartExport';
import type {
  FullStatsAnalysis,
  LikertConstruct,
  SurveyProject,
} from '../../types/dataLab';
import {
  buildApaStatsReportText,
  createDefaultSurveyProject,
  exportSurveyProjectToCsv,
  fmtNum,
  fmtP,
  generateSyntheticDataset,
  parseCsvIntoSurveyRows,
  runFullSurveyAnalysis,
} from '../statsEngine';
import type { GeneratedDataChart } from '../dataLabCharts';
import type {
  CroppedVisualAsset,
  DataArtifactBundle,
  DispatchWorkOrder,
} from './types';

export const DATA_LAB_PROJECT_STORAGE_KEY = 'assigntrack_data_lab_project_v1';
export const GFORM_SCHEMA_STORAGE_KEY = 'assigntrack_gform_schema_v1';
export const GFORM_SIMULATOR_STORAGE_KEY = 'assigntrack_gform_simulator_v1';

export interface DataSpecialistContext {
  obsidianContext: string;
  briefText: string;
  /** Raw CSV text when the client uploaded a real dataset */
  uploadedCsvText?: string;
}

export interface DataSpecialistDeps {
  callAi: (args: {
    systemPrompt: string;
    userPrompt: string;
  }) => Promise<string>;
  cropTables?: (analysis: FullStatsAnalysis) => Promise<CroppedVisualAsset[]>;
  renderFormCards?: (
    summaries: GoogleFormQuestionSummaryItem[],
    totalResponses: number,
    theme: GoogleFormTheme
  ) => Promise<CroppedVisualAsset[]>;
  renderCharts?: (
    project: SurveyProject,
    analysis: FullStatsAnalysis
  ) => GeneratedDataChart[];
  persist?: (key: string, value: string) => void;
  onProgress?: (pct: number, message: string) => void;
  now?: () => number;
}

function dataUrlBytes(dataUrl: string): number {
  return Math.floor(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4);
}

function defaultPersist(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // quota: ignore, bundle still holds the data
  }
}

function extractJsonObject(raw: string): unknown {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const s = cleaned.indexOf('{');
  const e = cleaned.lastIndexOf('}');
  if (s === -1 || e <= s) return null;
  try {
    return JSON.parse(cleaned.slice(s, e + 1));
  } catch {
    return null;
  }
}

function cleanCode(raw: unknown, fallback: string): string {
  const c = String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 8);
  return c || fallback;
}

/** Validate an AI-proposed research model; returns null when unusable. */
export function parseAiSurveyModel(
  raw: string,
  likert: 5 | 7
): Pick<SurveyProject, 'title' | 'demographics' | 'constructs'> | null {
  const obj = extractJsonObject(raw) as {
    title?: string;
    demographics?: Array<{ code?: string; label?: string; options?: string[] }>;
    constructs?: Array<{
      code?: string;
      name?: string;
      role?: string;
      items?: Array<{ label?: string } | string>;
      targetBeta?: number;
      targetSupported?: boolean;
    }>;
  } | null;
  if (!obj || !Array.isArray(obj.constructs)) return null;

  const usedCodes = new Set<string>();
  const constructs: LikertConstruct[] = [];
  obj.constructs.slice(0, 7).forEach((c, idx) => {
    const items = (Array.isArray(c.items) ? c.items : [])
      .map((it) => (typeof it === 'string' ? it : it?.label || ''))
      .map((s) => String(s).trim())
      .filter(Boolean)
      .slice(0, 6);
    if (items.length < 2 || !c.name) return;
    let code = cleanCode(c.code, `F${idx + 1}`).toUpperCase();
    while (usedCodes.has(code)) code = `${code}${idx}`;
    usedCodes.add(code);
    constructs.push({
      id: `c_${code.toLowerCase()}`,
      code,
      name: String(c.name).trim().slice(0, 64),
      role: c.role === 'dependent' ? 'dependent' : 'independent',
      items: items.map((label, i) => ({ code: `${code}${i + 1}`, label })),
      targetBeta:
        typeof c.targetBeta === 'number'
          ? Math.max(0.1, Math.min(0.65, c.targetBeta))
          : undefined,
      targetSupported: c.targetSupported,
    });
  });
  const dependents = constructs.filter((c) => c.role === 'dependent');
  const independents = constructs.filter((c) => c.role === 'independent');
  if (independents.length < 2 || dependents.length !== 1) return null;

  const demographics = (Array.isArray(obj.demographics) ? obj.demographics : [])
    .map((d, i) => ({
      id: `dq_${i + 1}`,
      code: cleanCode(d.code, `DM${i + 1}`),
      label: String(d.label || '').trim(),
      options: (Array.isArray(d.options) ? d.options : [])
        .map((o) => String(o).trim())
        .filter(Boolean),
    }))
    .filter((d) => d.label && d.options.length >= 2)
    .slice(0, 5);

  void likert;
  return {
    title: String(obj.title || '').trim() || 'Khảo sát định lượng',
    demographics,
    constructs,
  };
}

export function buildEditableMarkdownTables(
  project: SurveyProject,
  analysis: FullStatsAnalysis,
  isEn: boolean
): string {
  const blocks: string[] = [];

  // Table 1: Variable Descriptions
  blocks.push(
    isEn
      ? [
          '### Table 1: Variable Descriptions and Measurement Scales',
          '| Variable Name | Role | Definition | Scale / Unit | Source |',
          '|---|---|---|---|---|',
          ...project.constructs.map(
            (c) =>
              `| ${c.name} | ${c.role === 'dependent' ? 'Dependent variable' : 'Independent variable'} | Composite mean of ${c.items.length} Likert items (${c.items.map((it) => it.code).join(', ')}) | ${project.likertScale}-point Likert (1 = Strongly disagree to ${project.likertScale} = Strongly agree) | Primary survey (N = ${analysis.validN}) |`
          ),
          ...project.demographics.map(
            (d) =>
              `| ${d.label} | Demographic / Control | Categorical respondent attribute (${d.options.join(', ')}) | Categorical | Primary survey (N = ${analysis.validN}) |`
          ),
        ].join('\n')
      : [
          '### Bảng 1: Mô tả các biến nghiên cứu và thang đo',
          '| Tên biến | Vai trò | Định nghĩa đo lường | Thang đo / Đơn vị | Nguồn |',
          '|---|---|---|---|---|',
          ...project.constructs.map(
            (c) =>
              `| ${c.name} | ${c.role === 'dependent' ? 'Biến phụ thuộc' : 'Biến độc lập'} | Trung bình cộng ${c.items.length} biến quan sát (${c.items.map((it) => it.code).join(', ')}) | Thang Likert ${project.likertScale} mức (1–${project.likertScale}) | Khảo sát sơ cấp (N = ${analysis.validN}) |`
          ),
        ].join('\n')
  );

  // Table 2: Descriptive Summary Statistics & Reliability
  blocks.push(
    isEn
      ? [
          `### Table 2: Summary Statistics and Scale Reliability (N = ${analysis.validN})`,
          "| Variable Name | Observations (N) | Mean | Standard Deviation | Minimum | Maximum | Cronbach's Alpha |",
          '|---|---:|---:|---:|---:|---:|---:|',
          ...analysis.constructDescriptives.map((d) => {
            const cr = analysis.cronbachResults.find((x) => x.code === d.code);
            return `| ${d.name} | ${d.n} | ${fmtNum(d.mean, 2)} | ${fmtNum(d.sd, 2)} | ${fmtNum(d.min, 2)} | ${fmtNum(d.max, 2)} | ${cr && cr.itemCount >= 2 ? fmtNum(cr.alpha, 3) : 'N/A'} |`;
          }),
        ].join('\n')
      : [
          `### Bảng 2: Thống kê mô tả và Độ tin cậy thang đo Cronbach's Alpha (N = ${analysis.validN})`,
          "| Tên nhân tố | Số quan sát (N) | Trung bình (Mean) | Độ lệch chuẩn (SD) | Nhỏ nhất (Min) | Lớn nhất (Max) | Cronbach's Alpha |",
          '|---|---:|---:|---:|---:|---:|---:|',
          ...analysis.constructDescriptives.map((d) => {
            const cr = analysis.cronbachResults.find((x) => x.code === d.code);
            return `| ${d.name} | ${d.n} | ${fmtNum(d.mean, 2)} | ${fmtNum(d.sd, 2)} | ${fmtNum(d.min, 2)} | ${fmtNum(d.max, 2)} | ${cr && cr.itemCount >= 2 ? fmtNum(cr.alpha, 3) : 'N/A'} |`;
          }),
        ].join('\n')
  );

  // Table 3: Pearson Correlation Matrix
  if (analysis.correlationMatrix) {
    const codes = analysis.correlationMatrix.constructCodes;
    const names = analysis.correlationMatrix.constructNames;
    blocks.push(
      [
        isEn
          ? '### Table 3: Pearson Correlation Matrix'
          : '### Bảng 3: Ma trận tương quan Pearson',
        `| ${isEn ? 'Variable' : 'Nhân tố'} | ${codes.map((_, i) => `(${i + 1})`).join(' | ')} |`,
        `|---|${codes.map(() => '---:').join('|')}|`,
        ...codes.map((cA, i) => {
          const cells = codes.map((cB) => {
            if (cA === cB) return '1.000';
            const cell = analysis.correlationMatrix!.matrix[cA][cB];
            return `${fmtNum(cell.r, 3)}${cell.stars}`;
          });
          return `| (${i + 1}) ${names[cA] || cA} | ${cells.join(' | ')} |`;
        }),
        isEn
          ? '*Note:* \\* p < .05, \\*\\* p < .01 (two-tailed).'
          : '*Ghi chú:* \\* p < 0.05, \\*\\* p < 0.01 (kiểm định 2 phía).',
      ].join('\n')
    );
  }

  // Table 4: OLS Multiple Linear Regression Results
  if (analysis.regression) {
    const reg = analysis.regression;
    blocks.push(
      isEn
        ? [
            `### Table 4: OLS Multiple Regression Results — Dependent Variable: ${reg.dependentName}`,
            '| Explanatory Variable | Unstandardized B | Std. Error | Standardized Beta | t-statistic | p-value | VIF | Hypothesis Result |',
            '|---|---:|---:|---:|---:|---:|---:|---|',
            `| (Constant) | ${fmtNum(reg.intercept.b, 3)} | ${fmtNum(reg.intercept.se, 3)} | — | ${fmtNum(reg.intercept.t, 2)} | ${fmtP(reg.intercept.p)} | — | — |`,
            ...reg.coefficients.map(
              (c) =>
                `| ${c.name} | ${fmtNum(c.b, 3)} | ${fmtNum(c.se, 3)} | ${fmtNum(c.beta, 3)} | ${fmtNum(c.t, 2)} | ${fmtP(c.p)} | ${fmtNum(c.vif, 2)} | ${c.supported ? 'Supported' : 'Not supported'} |`
            ),
            '',
            `*Model fit:* N = ${reg.n}, R² = ${fmtNum(reg.rSquare, 3)}, Adjusted R² = ${fmtNum(reg.adjRSquare, 3)}, F(${reg.anova.dfRegression}, ${reg.anova.dfResidual}) = ${fmtNum(reg.anova.fStat, 2)} (p = ${fmtP(reg.anova.pValue)}), Durbin-Watson = ${fmtNum(reg.durbinWatson, 2)}.`,
          ].join('\n')
        : [
            `### Bảng 4: Kết quả hồi quy tuyến tính đa biến OLS — Biến phụ thuộc: ${reg.dependentName}`,
            '| Biến độc lập | B chưa chuẩn hóa | Sai số chuẩn (SE) | Beta chuẩn hóa | t | Sig. (p) | VIF | Kết luận giả thuyết |',
            '|---|---:|---:|---:|---:|---:|---:|---|',
            `| (Hằng số) | ${fmtNum(reg.intercept.b, 3)} | ${fmtNum(reg.intercept.se, 3)} | — | ${fmtNum(reg.intercept.t, 2)} | ${fmtP(reg.intercept.p)} | — | — |`,
            ...reg.coefficients.map(
              (c) =>
                `| ${c.name} | ${fmtNum(c.b, 3)} | ${fmtNum(c.se, 3)} | ${fmtNum(c.beta, 3)} | ${fmtNum(c.t, 2)} | ${fmtP(c.p)} | ${fmtNum(c.vif, 2)} | ${c.supported ? 'Chấp nhận' : 'Bác bỏ'} |`
            ),
            '',
            `*Độ phù hợp mô hình:* N = ${reg.n}, R² = ${fmtNum(reg.rSquare, 3)}, Adjusted R² = ${fmtNum(reg.adjRSquare, 3)}, F(${reg.anova.dfRegression}, ${reg.anova.dfResidual}) = ${fmtNum(reg.anova.fStat, 2)} (Sig. = ${fmtP(reg.anova.pValue)}), Durbin-Watson = ${fmtNum(reg.durbinWatson, 2)}.`,
          ].join('\n')
    );
  }

  return blocks.join('\n\n');
}

export function buildQuestionnaireAppendixMarkdown(
  project: SurveyProject,
  isEn: boolean
): string {
  const lines: string[] = isEn
    ? [
        '### Part A: Respondent Background Information',
        'All responses are anonymous and collected solely for academic research purposes.',
        '',
        ...project.demographics.map(
          (d, i) => `${i + 1}. **${d.label}:** ${d.options.join(' | ')}`
        ),
        '',
        `### Part B: Measurement Scale Items (1 = Strongly Disagree to ${project.likertScale} = Strongly Agree)`,
        '',
        '| Construct | Code | Survey Statement |',
        '|---|---|---|',
        ...project.constructs.flatMap((c) =>
          c.items.map((it) => `| ${c.name} | ${it.code} | ${it.label} |`)
        ),
      ]
    : [
        '### Phần A: Thông tin chung của đáp viên',
        'Mọi thông tin trả lời được bảo mật ẩn danh và chỉ phục vụ mục đích nghiên cứu học thuật.',
        '',
        ...project.demographics.map(
          (d, i) => `${i + 1}. **${d.label}:** ${d.options.join(' | ')}`
        ),
        '',
        `### Phần B: Thang đo các biến quan sát (1 = Hoàn toàn không đồng ý đến ${project.likertScale} = Hoàn toàn đồng ý)`,
        '',
        '| Nhân tố | Mã biến | Nội dung phát biểu khảo sát |',
        '|---|---|---|',
        ...project.constructs.flatMap((c) =>
          c.items.map((it) => `| ${c.name} | ${it.code} | ${it.label} |`)
        ),
      ];
  return lines.join('\n');
}

async function designSurveyProject(
  order: DispatchWorkOrder,
  ctx: DataSpecialistContext,
  deps: DataSpecialistDeps
): Promise<SurveyProject> {
  const likert = order.dataSpec.likertScale;
  const nowId = `proj_${deps.now?.() ?? Date.now()}`;

  // 1. Honor Chief Dispatcher's Cognitive Blueprint Data Model directly!
  const bpModel = order.blueprint?.dataModelPlan;
  if (bpModel && bpModel.constructs.length >= 3) {
    return {
      id: nowId,
      title: bpModel.title || order.title,
      description: `Primary quantitative survey dataset for: ${order.title}`,
      likertScale: bpModel.likertScale || likert,
      targetAdjRSquare: bpModel.targetAdjRSquare ?? 0.64,
      demographics: bpModel.demographics.map((d, i) => ({
        id: `dq_${i + 1}`,
        code: d.code,
        label: d.label,
        options: d.options,
      })),
      constructs: bpModel.constructs.map((c) => ({
        id: `c_${c.code.toLowerCase()}`,
        code: c.code,
        name: c.name,
        role: c.role,
        targetBeta: c.targetBeta,
        targetSupported: c.targetSupported,
        items: c.items.map((label, idx) => ({
          code: `${c.code}${idx + 1}`,
          label,
        })),
      })),
      rows: [],
      updatedAt: new Date(deps.now?.() ?? Date.now()).toISOString(),
    };
  }

  const base = createDefaultSurveyProject();
  const fallback: SurveyProject = {
    ...base,
    id: nowId,
    title: order.topic.slice(0, 120),
    description: `Dữ liệu khảo sát cho đề tài: ${order.topic}`,
    likertScale: likert,
    rows: [],
    targetAdjRSquare: order.dataSpec.targetAdjRSquare ?? 0.66,
  };
  try {
    const langHint =
      order.writingLanguage === 'English' ? 'English' : 'Vietnamese';
    const raw = await deps.callAi({
      systemPrompt:
        'You are a quantitative research methodologist. Return ONLY valid RFC-8259 JSON (no markdown).',
      userPrompt: `Design a quantitative Likert-${likert} survey model in ${langHint} for: "${order.topic}".
Obsidian context (if any):
${ctx.obsidianContext.slice(0, 4500)}

Requirements: 3-4 independent constructs + exactly 1 dependent construct; 3-4 realistic statements per construct; 3 demographic variables. Use clear human-readable construct names.
JSON: {"title":"...","demographics":[{"code":"Gender","label":"Gender","options":["Male","Female"]}],"constructs":[{"code":"CL","name":"...","role":"independent|dependent","items":["item 1","item 2","item 3"]}]}`,
    });
    const model = parseAiSurveyModel(raw, likert);
    if (model) {
      return {
        ...fallback,
        title: model.title,
        demographics:
          model.demographics.length >= 2 ? model.demographics : fallback.demographics,
        constructs: model.constructs,
      };
    }
  } catch {
    // fall through to deterministic default model
  }
  return fallback;
}

async function defaultRenderFormCards(
  summaries: GoogleFormQuestionSummaryItem[],
  total: number,
  theme: GoogleFormTheme
): Promise<CroppedVisualAsset[]> {
  const mod = await import('../../components/admin/googleFormChartExport');
  return summaries.map((s, i) => {
    const canvas = mod.renderGoogleFormQuestionCardCanvas(s, total, theme, 3);
    const dataUrl = canvas.toDataURL('image/png');
    return {
      id: `gf_card_${i + 1}`,
      tag: `IMG_${i + 1}`,
      fileName: `Cau_${String(i + 1).padStart(2, '0')}.png`,
      caption: `Biểu đồ tóm tắt Google Form — Câu ${i + 1}: ${s.question.title}`,
      sourceKind: 'google_form_card_crop' as const,
      mimeType: 'image/png' as const,
      dataUrl,
      width: canvas.width,
      height: canvas.height,
      sizeBytes: dataUrlBytes(dataUrl),
    };
  });
}

async function defaultCropTables(
  analysis: FullStatsAnalysis
): Promise<CroppedVisualAsset[]> {
  const mod = await import('./dataLabDomCropper');
  return mod.cropDataLabTables(analysis);
}

function defaultRenderCharts(
  project: SurveyProject,
  analysis: FullStatsAnalysis,
  lang: 'en' | 'vi' = 'vi'
): Promise<GeneratedDataChart[]> | GeneratedDataChart[] {
  return import('../dataLabCharts').then((m) => {
    const list: GeneratedDataChart[] = [];
    try {
      const cHist = m.renderDependentHistogramChart(project, analysis, lang);
      if (cHist) list.push(cHist);
      const cGroup = m.renderGroupComparisonBarChart(project, analysis, lang);
      if (cGroup) list.push(cGroup);
      const cBeta = m.renderRegressionBetaChart(analysis);
      if (cBeta) list.push(cBeta);
      const cMeans = m.renderConstructMeansChart(project, analysis);
      if (cMeans) list.push(cMeans);
      if (list.length < 2) {
        const cDemo = m.renderDemographicChart(analysis);
        if (cDemo) list.push(cDemo);
      }
    } catch {
      // canvas unavailable
    }
    return list;
  }) as unknown as GeneratedDataChart[];
}

function chartsToAssets(charts: GeneratedDataChart[]): CroppedVisualAsset[] {
  return charts.map((c, i) => ({
    id: `chart_${c.id || i + 1}`,
    tag: `IMG_${i + 1}`,
    fileName: c.fileName || `chart_${i + 1}.png`,
    caption: c.caption,
    sourceKind: 'datalab_chart' as const,
    mimeType: 'image/png' as const,
    dataUrl: c.dataUrl,
    width: c.width ?? 0,
    height: c.height ?? 0,
    sizeBytes: dataUrlBytes(c.dataUrl),
  }));
}

function retag(assets: CroppedVisualAsset[]): CroppedVisualAsset[] {
  return assets.map((a, i) => ({ ...a, tag: `IMG_${i + 1}` }));
}

function toContextImages(
  assets: CroppedVisualAsset[],
  nowIso: string,
  forbidStatisticalTableScreenshots = false
): SessionContextImage[] {
  return assets.map((a) => ({
    id: a.id,
    tag: a.tag,
    name: a.fileName,
    caption: a.caption,
    mimeType: a.mimeType,
    dataUrl: a.dataUrl,
    width: a.width,
    height: a.height,
    sizeBytes: a.sizeBytes,
    insertIntoPaper:
      forbidStatisticalTableScreenshots && a.sourceKind === 'datalab_table_crop'
        ? false
        : true,
    uploadedAt: nowIso,
  }));
}

async function buildZip(
  assets: CroppedVisualAsset[],
  csvFile: string,
  csv: string,
  apa: string
): Promise<string | undefined> {
  try {
    const zip = new JSZip();
    for (const a of assets) {
      zip.file(a.fileName, a.dataUrl.slice(a.dataUrl.indexOf(',') + 1), {
        base64: true,
      });
    }
    zip.file(csvFile, csv);
    if (apa) zip.file('Bao_cao_APA.txt', apa);
    const b64 = await zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
    return `data:application/zip;base64,${b64}`;
  } catch {
    return undefined;
  }
}

function analyze(project: SurveyProject) {
  const analysis = runFullSurveyAnalysis(project);
  return { analysis, apa: buildApaStatsReportText(project, analysis) };
}

export async function runDataSpecialist(
  order: DispatchWorkOrder,
  ctx: DataSpecialistContext,
  deps: DataSpecialistDeps
): Promise<DataArtifactBundle> {
  const persist = deps.persist ?? defaultPersist;
  const progress = deps.onProgress ?? (() => undefined);
  const nowMs = deps.now?.() ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const spec = order.dataSpec;
  const mode = spec.mode;
  const wantsForm = mode === 'google_form' || mode === 'both';
  const N = spec.sampleSize;
  if (mode !== 'uploaded_csv' && (!N || N < 10)) {
    throw new Error('Thiếu cỡ mẫu (N) hợp lệ để chạy dữ liệu.');
  }

  let questions: GoogleFormQuestion[] = [];
  let responses: GoogleFormResponseRow[] = [];
  let formAssets: CroppedVisualAsset[] = [];
  let formCsv = '';
  let project: SurveyProject | null = null;

  // ---------------------------------------------------------------- Google Form
  if (wantsForm) {
    progress(8, 'Đọc bộ câu hỏi khảo sát');
    const sourceText = spec.surveyQuestionsRawText || ctx.briefText;
    const idx = sourceText.search(/(?:^|\n)\s*(?:PHẦN\s+1|Câu\s+1[.:])/i);
    questions = parseBulkSurveyTextToQuestions(
      idx >= 0 ? sourceText.slice(idx) : sourceText
    );
    if (questions.length === 0) {
      progress(10, 'Thiết kế bảng hỏi từ đề tài');
      const raw = await deps.callAi({
        systemPrompt:
          'Bạn là chuyên gia thiết kế bảng hỏi Google Form. Chỉ trả về JSON hợp lệ.',
        userPrompt: `Thiết kế 10-14 câu hỏi khảo sát (gồm 3 câu nhân khẩu học trắc nghiệm, các câu trắc nghiệm/hộp kiểm về thói quen, và ít nhất 1 lưới trắc nghiệm hoặc thang đo tuyến tính ${spec.likertScale} mức) cho đề tài: "${order.topic}".
JSON: {"questions":[{"title":"...","type":"multiple_choice|checkboxes|dropdown|linear_scale|multiple_choice_grid|short_answer|paragraph","required":true,"options":["..."],"scaleMin":1,"scaleMax":${spec.likertScale},"gridRows":["..."],"gridColumns":["..."]}]}`,
      });
      questions = parseGeneratedQuestionsJson(raw);
    }
    if (questions.length === 0) {
      throw new Error('Không dựng được bộ câu hỏi khảo sát từ yêu cầu.');
    }
    const formTitle = order.topic.slice(0, 140);
    const profile = `Người trả lời khảo sát thật tại Việt Nam, phù hợp với đề tài: ${order.topic}. ${ctx.obsidianContext.slice(0, 600)}`;
    progress(15, `Mô phỏng ${N} người tham gia`);
    responses = await simulateGoogleFormResponses({
      formTitle,
      formDescription: `Khảo sát phục vụ nghiên cứu học thuật: ${order.topic}`,
      intervieweeProfile: profile,
      questions,
      targetCount: N as number,
      callAi: deps.callAi as GoogleFormAiCaller,
      nowMs,
      onProgress: (done, total) =>
        progress(15 + Math.round((done / total) * 35), `Đã sinh ${done}/${total} phiếu`),
    });
    formCsv = buildGoogleFormCsv(questions, responses);
    const summaries = buildGoogleFormQuestionSummaries(questions, responses);
    progress(55, 'Cắt ảnh biểu đồ tóm tắt Google Form');
    const theme = GOOGLE_FORM_THEMES[0];
    formAssets = await (deps.renderFormCards ?? defaultRenderFormCards)(
      summaries,
      responses.length,
      theme
    );

    persist(
      GFORM_SCHEMA_STORAGE_KEY,
      JSON.stringify({
        formTitle,
        formDescription: `Khảo sát phục vụ nghiên cứu học thuật: ${order.topic}`,
        themeId: theme.id,
        collectEmail: false,
        acceptingResponses: true,
        questions,
        intervieweeProfile: profile,
        respondentCount: responses.length,
        appendMode: 'replace',
        mainMode: 'responses',
        gFormTab: 'summary',
      })
    );
    persist(GFORM_SIMULATOR_STORAGE_KEY, JSON.stringify({ responses }));

    if (mode === 'both') {
      const imp = convertGoogleFormToQuantImport({
        formTitle,
        questions,
        responses,
        likertMax: spec.likertScale,
      });
      if (imp) {
        const demos = imp.demographics.map((d, i) => ({
          id: `gf_demo_${i + 1}_${d.key}`,
          code: d.key,
          label: d.label,
          options: d.options,
        }));
        project = {
          id: `proj_${nowMs}`,
          title: imp.title,
          description: `Dữ liệu từ Google Form: ${order.topic}`,
          likertScale: imp.likertMax,
          demographics: demos,
          constructs: imp.constructs as LikertConstruct[],
          rows: imp.rows,
          updatedAt: nowIso,
        };
      }
    }
  }

  // ---------------------------------------------------------------------- SPSS
  if (mode === 'spss_quantitative' || mode === 'uploaded_csv') {
    progress(10, 'Thiết kế mô hình nghiên cứu');
    project = await designSurveyProject(order, ctx, deps);
    if (mode === 'uploaded_csv') {
      if (!ctx.uploadedCsvText) throw new Error('Chưa có nội dung file CSV tải lên.');
      const parsed = parseCsvIntoSurveyRows(ctx.uploadedCsvText, project);
      if (parsed.matchedColumns === 0) {
        throw new Error(
          'File CSV không khớp mã biến của mô hình (cần cột trùng mã biến, ví dụ CL1, HL1).'
        );
      }
      project = { ...project, rows: parsed.rows };
    } else {
      progress(30, `Sinh bộ dữ liệu N = ${N}`);
      project = {
        ...project,
        rows: generateSyntheticDataset(project, N as number),
      };
    }
  }

  let analysis: FullStatsAnalysis | undefined;
  let apa = '';
  let markdownTablesBlock = '';
  let questionnaireAppendixMarkdown = '';
  let tableAssets: CroppedVisualAsset[] = [];
  let chartAssets: CroppedVisualAsset[] = [];
  let csvContent = formCsv;
  let csvFileName = `GoogleForm_Responses_${responses.length}.csv`;
  const isEn = order.writingLanguage === 'English';
  const forbidTableScreenshots = Boolean(
    order.blueprint?.briefConstraints.forbidStatisticalTableScreenshots
  );

  if (project && project.rows.length >= 3) {
    progress(60, 'Chạy Cronbach Alpha, tương quan, hồi quy OLS');
    const res = analyze(project);
    analysis = res.analysis;
    apa = res.apa;
    markdownTablesBlock = buildEditableMarkdownTables(project, analysis, isEn);
    questionnaireAppendixMarkdown = buildQuestionnaireAppendixMarkdown(project, isEn);

    progress(72, 'Cắt ảnh các bảng thống kê & vẽ biểu đồ phân tích từ Data Lab');
    try {
      tableAssets = await (deps.cropTables ?? defaultCropTables)(analysis);
    } catch (err) {
      apa += `\n[Lưu ý: không cắt được ảnh bảng — ${
        err instanceof Error ? err.message : 'lỗi không xác định'
      }]`;
    }
    try {
      const charts = deps.renderCharts
        ? await deps.renderCharts(project, analysis)
        : await defaultRenderCharts(project, analysis, isEn ? 'en' : 'vi');
      chartAssets = chartsToAssets(Array.isArray(charts) ? charts : []);
    } catch {
      chartAssets = [];
    }
    if (mode !== 'both') {
      csvContent = exportSurveyProjectToCsv(project);
      csvFileName = `DataLab_${project.rows.length}_phieu.csv`;
    }
    persist(
      DATA_LAB_PROJECT_STORAGE_KEY,
      JSON.stringify({
        ...project,
        likertMax: project.likertScale,
        updatedAt: nowIso,
      })
    );
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('assigntrack:datalab-updated'));
    }
  }

  // When statistical table screenshots are forbidden in the paper, put real charts FIRST as IMG_1..IMG_K!
  const croppedAssets = retag(
    forbidTableScreenshots
      ? [...chartAssets, ...formAssets, ...tableAssets]
      : [...tableAssets, ...chartAssets, ...formAssets]
  );
  if (croppedAssets.length === 0 && !analysis && responses.length === 0) {
    throw new Error('Chuyên viên Dữ liệu không tạo được kết quả nào.');
  }
  progress(90, 'Đóng gói CSV, bảng APA và ảnh biểu đồ');
  const zipDataUrl = await buildZip(
    croppedAssets,
    csvFileName,
    csvContent,
    [apa, markdownTablesBlock, questionnaireAppendixMarkdown].filter(Boolean).join('\n\n')
  );

  const sampleSize = project?.rows.length ?? responses.length;
  const headline =
    analysis && analysis.regression
      ? `N = ${analysis.validN}, Adj. R² = ${analysis.regression.adjRSquare.toFixed(3)}, ${croppedAssets.length} ảnh bảng/biểu đồ + Bảng Markdown APA + CSV`
      : `N = ${sampleSize}, ${croppedAssets.length} ảnh biểu đồ + CSV`;
  progress(100, 'Hoàn tất');

  return {
    mode: mode === 'uploaded_csv' ? 'spss_quantitative' : (mode as 'google_form' | 'spss_quantitative' | 'both'),
    sampleSize,
    csvFileName,
    csvContent,
    apaReportText: apa,
    markdownTablesBlock: markdownTablesBlock || undefined,
    questionnaireAppendixMarkdown: questionnaireAppendixMarkdown || undefined,
    croppedAssets,
    contextImages: toContextImages(croppedAssets, nowIso, forbidTableScreenshots),
    zipFileName: `Data_${sampleSize}_phieu.zip`,
    zipBase64DataUrl: zipDataUrl,
    surveyProject: project ?? undefined,
    statsAnalysis: analysis,
    googleFormQuestions: wantsForm ? questions : undefined,
    googleFormResponses: wantsForm ? responses : undefined,
    summaryHeadline: headline,
  };
}
