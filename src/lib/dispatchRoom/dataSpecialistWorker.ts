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

async function designSurveyProject(
  order: DispatchWorkOrder,
  ctx: DataSpecialistContext,
  deps: DataSpecialistDeps
): Promise<SurveyProject> {
  const likert = order.dataSpec.likertScale;
  const base = createDefaultSurveyProject();
  const fallback: SurveyProject = {
    ...base,
    id: `proj_${(deps.now?.() ?? Date.now())}`,
    title: order.topic.slice(0, 120),
    description: `Dữ liệu khảo sát cho đề tài: ${order.topic}`,
    likertScale: likert,
    rows: [],
    targetAdjRSquare: order.dataSpec.targetAdjRSquare ?? 0.66,
  };
  try {
    const raw = await deps.callAi({
      systemPrompt:
        'Bạn là chuyên gia phương pháp nghiên cứu định lượng. Chỉ trả về JSON hợp lệ (không markdown).',
      userPrompt: `Thiết kế mô hình nghiên cứu định lượng (thang Likert ${likert}) cho đề tài: "${order.topic}".
Tri thức nền từ Obsidian (nếu có):
${ctx.obsidianContext.slice(0, 5000)}

Yêu cầu: 3-5 biến độc lập + đúng 1 biến phụ thuộc; mỗi biến 3-5 biến quan sát là câu phát biểu tiếng Việt tự nhiên; 2-4 câu nhân khẩu học.
JSON: {"title":"...","demographics":[{"code":"GioiTinh","label":"Giới tính","options":["Nam","Nữ"]}],"constructs":[{"code":"CL","name":"...","role":"independent|dependent","items":["câu 1","câu 2","câu 3"]}]}`,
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
  analysis: FullStatsAnalysis
): Promise<GeneratedDataChart[]> | GeneratedDataChart[] {
  return import('../dataLabCharts').then((m) => {
    const list: GeneratedDataChart[] = [];
    try {
      const c1 = m.renderDemographicChart(analysis);
      if (c1) list.push(c1);
      const c2 = m.renderConstructMeansChart(project, analysis);
      if (c2) list.push(c2);
      const c3 = m.renderRegressionBetaChart(analysis);
      if (c3) list.push(c3);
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
  nowIso: string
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
    insertIntoPaper: true,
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
  let tableAssets: CroppedVisualAsset[] = [];
  let chartAssets: CroppedVisualAsset[] = [];
  let csvContent = formCsv;
  let csvFileName = `GoogleForm_Responses_${responses.length}.csv`;

  if (project && project.rows.length >= 3) {
    progress(60, 'Chạy Cronbach Alpha, tương quan, hồi quy');
    const res = analyze(project);
    analysis = res.analysis;
    apa = res.apa;
    progress(72, 'Cắt ảnh các bảng thống kê từ Data Lab');
    try {
      tableAssets = await (deps.cropTables ?? defaultCropTables)(analysis);
    } catch (err) {
      apa += `\n[Lưu ý: không cắt được ảnh bảng — ${
        err instanceof Error ? err.message : 'lỗi không xác định'
      }]`;
    }
    try {
      const charts = await (deps.renderCharts ?? defaultRenderCharts)(project, analysis);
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

  const croppedAssets = retag([...tableAssets, ...chartAssets, ...formAssets]);
  if (croppedAssets.length === 0 && !analysis && responses.length === 0) {
    throw new Error('Chuyên viên Dữ liệu không tạo được kết quả nào.');
  }
  progress(90, 'Đóng gói CSV và ảnh bảng biểu');
  const zipDataUrl = await buildZip(croppedAssets, csvFileName, csvContent, apa);

  const sampleSize = project?.rows.length ?? responses.length;
  const headline =
    analysis && analysis.regression
      ? `N = ${analysis.validN}, Adj. R² = ${analysis.regression.adjRSquare.toFixed(3)}, ${croppedAssets.length} ảnh bảng/biểu đồ + CSV`
      : `N = ${sampleSize}, ${croppedAssets.length} ảnh biểu đồ + CSV`;
  progress(100, 'Hoàn tất');

  return {
    mode: mode === 'uploaded_csv' ? 'spss_quantitative' : (mode as 'google_form' | 'spss_quantitative' | 'both'),
    sampleSize,
    csvFileName,
    csvContent,
    apaReportText: apa,
    croppedAssets,
    contextImages: toContextImages(croppedAssets, nowIso),
    zipFileName: `Data_${sampleSize}_phieu.zip`,
    zipBase64DataUrl: zipDataUrl,
    surveyProject: project ?? undefined,
    statsAnalysis: analysis,
    googleFormQuestions: wantsForm ? questions : undefined,
    googleFormResponses: wantsForm ? responses : undefined,
    summaryHeadline: headline,
  };
}
