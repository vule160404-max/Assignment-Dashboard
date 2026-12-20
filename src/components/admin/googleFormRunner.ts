import {
  GOOGLE_CHART_COLORS,
  computeScaleStats,
  decodeAiRespondentAnswer,
  formatAnswerDisplay,
  formatCleanRespondentLabel,
  generateRealisticSurveyTimestamps,
  parseJsonPayload,
  type GoogleFormAnswerValue,
  type GoogleFormQuestion,
  type GoogleFormResponseRow,
  type RawAiRespondentRow,
} from './googleFormHelpers';
import type { GoogleFormQuestionSummaryItem } from './googleFormChartExport';

/**
 * Headless Google Form simulator pipeline (mirrors GoogleFormSimulatorPanel logic
 * 1:1 without React) so the Dispatch Office can drive the same tool programmatically.
 */

export function buildGoogleFormQuestionSpec(questions: GoogleFormQuestion[]) {
  return questions.map((q, idx) => {
    const isChoice =
      q.type === 'multiple_choice' ||
      q.type === 'checkboxes' ||
      q.type === 'dropdown';
    const isGrid = q.type === 'multiple_choice_grid' || q.type === 'checkbox_grid';
    return {
      index: idx + 1,
      id: q.id,
      title: q.title,
      type: q.type,
      required: q.required,
      maxSelections:
        q.type === 'checkboxes'
          ? q.maxSelections ?? Math.min(3, Math.max(1, q.options.length))
          : undefined,
      optionsIndexed: isChoice
        ? q.options.map((opt, oIdx) => `${oIdx}: ${opt}`)
        : undefined,
      allowOther: isChoice && q.allowOther ? true : undefined,
      scaleRange:
        q.type === 'linear_scale' ? [q.scaleMin ?? 1, q.scaleMax ?? 5] : undefined,
      gridRowsIndexed: isGrid
        ? (q.gridRows || []).map((r, rIdx) => `${rIdx}: ${r}`)
        : undefined,
      gridColumnsIndexed: isGrid
        ? (q.gridColumns || []).map((c, cIdx) => `${cIdx}: ${c}`)
        : undefined,
    };
  });
}

export function buildGoogleFormBatchPrompts(params: {
  formTitle: string;
  formDescription: string;
  intervieweeProfile: string;
  questions: GoogleFormQuestion[];
  batchCount: number;
  globalStartNum: number;
  priorOpenSamples: string[];
}): { systemPrompt: string; userPrompt: string } {
  const {
    formTitle,
    formDescription,
    intervieweeProfile,
    questions,
    batchCount,
    globalStartNum,
    priorOpenSamples,
  } = params;
  const systemPrompt = `You are simulating ${batchCount} real, distinct Vietnamese human respondents completing an online Google Form survey.
CRITICAL REALISM & CONSISTENCY RULES:
1. Adopt the exact demographics, practical habits, budget sensitivity, and natural Vietnamese voice described in TARGET INTERVIEWEE PROFILE.
2. STRICT CROSS-QUESTION CONSISTENCY WITHIN EACH RESPONDENT:
   - Mandatory consent questions (single option) MUST select index 0.
   - Every respondent's answers across ALL questions MUST reflect one coherent real-life persona (usage frequency, budget, tool preference and stated problems must agree with each other).
3. COMPACT ANSWER ENCODING BY QUESTION TYPE (use 0-based integer option indices to guarantee exactness):
   - "multiple_choice" / "dropdown": ONE integer index (0 to optionsIndexed.length - 1). (Only output "Khác: <short text>" rarely if allowOther is true).
   - "checkboxes": JSON array of unique integer indices (e.g. [0, 2]), containing at least 1 and AT MOST "maxSelections" items. Vary the number of selections naturally across respondents!
   - "linear_scale": integer between scaleRange[0] and scaleRange[1].
   - "multiple_choice_grid": JSON array of integer column indices, one per row in gridRowsIndexed (e.g. [3, 4, 2]).
   - "checkbox_grid": JSON array of integer-index arrays, one per row in gridRowsIndexed (e.g. [[1, 2], [0]]).
   - "date": "YYYY-MM-DD" string.
   - "short_answer": if "required": true -> 1 concise natural phrase unique to this person; if false -> ~45% write 1 natural phrase, the rest MUST be "".
   - "paragraph": if "required": true -> 1-3 natural Vietnamese sentences specific to the survey topic and this person's role; if false -> only ~40-50% write a genuine specific 1-2 sentence comment, the rest MUST be "" (never "Không có"/"N/A"). NEVER append "(#1)" or respondent numbers, NEVER write off-topic text.
4. JSON SAFETY: Return ONLY valid RFC-8259 JSON (no markdown fences, no comments, no trailing commas). Never put raw unescaped double quotes or newlines inside strings.
{
  "responses": [
    { "personaTag": "<short persona label>", "answers": { "<question_id>": 0 } }
  ]
}`;

  const avoidBlock =
    priorOpenSamples.length > 0
      ? `\nALREADY SUBMITTED OPEN-ENDED COMMENTS (DO NOT repeat these ideas or phrasings):\n- ${priorOpenSamples
          .slice(-16)
          .join('\n- ')}\n`
      : '';

  const userPrompt = `Form Title: ${formTitle}
Form Description: ${formDescription}

TARGET INTERVIEWEE PROFILE:
${intervieweeProfile}

GENERATE EXACTLY ${batchCount} DISTINCT RESPONDENTS (Respondent #${globalStartNum} to #${
    globalStartNum + batchCount - 1
  }).${avoidBlock}
QUESTIONS SCHEMA:
${JSON.stringify(buildGoogleFormQuestionSpec(questions), null, 2)}`;

  return { systemPrompt, userPrompt };
}

export type GoogleFormAiCaller = (args: {
  systemPrompt: string;
  userPrompt: string;
}) => Promise<string>;

export async function simulateGoogleFormResponses(params: {
  formTitle: string;
  formDescription: string;
  intervieweeProfile: string;
  questions: GoogleFormQuestion[];
  targetCount: number;
  callAi: GoogleFormAiCaller;
  chunkSize?: number;
  onProgress?: (done: number, total: number) => void;
  nowMs?: number;
}): Promise<GoogleFormResponseRow[]> {
  const {
    formTitle,
    formDescription,
    intervieweeProfile,
    questions,
    callAi,
    onProgress,
  } = params;
  const targetCount = Math.max(1, Math.min(400, Math.round(params.targetCount)));
  const chunk = params.chunkSize ?? 8;

  const usedOpen = new Map<string, Set<string>>();
  for (const q of questions) {
    if (q.type === 'short_answer' || q.type === 'paragraph') {
      usedOpen.set(q.id, new Set<string>());
    }
  }
  const collectedOpen: string[] = [];
  const aiRows: RawAiRespondentRow[] = [];
  const maxAttempts = Math.ceil(targetCount / chunk) + 4;
  let attempts = 0;
  let lastErr: unknown = null;

  while (aiRows.length < targetCount && attempts < maxAttempts) {
    attempts += 1;
    const remaining = targetCount - aiRows.length;
    const batchCount = Math.min(chunk, remaining);
    const { systemPrompt, userPrompt } = buildGoogleFormBatchPrompts({
      formTitle,
      formDescription,
      intervieweeProfile,
      questions,
      batchCount,
      globalStartNum: aiRows.length + 1,
      priorOpenSamples: collectedOpen,
    });

    let batch: RawAiRespondentRow[] = [];
    for (let retry = 0; retry < 2; retry++) {
      try {
        const raw = await callAi({ systemPrompt, userPrompt });
        const parsed = parseJsonPayload(raw);
        if (parsed.responses.length > 0) {
          batch = parsed.responses.slice(0, remaining);
          break;
        }
      } catch (err) {
        lastErr = err;
      }
    }
    if (batch.length > 0) {
      aiRows.push(...batch);
      for (const row of batch) {
        for (const q of questions) {
          if (q.type === 'short_answer' || q.type === 'paragraph') {
            const v = row.answers?.[q.id];
            if (typeof v === 'string' && v.trim()) collectedOpen.push(v.trim());
          }
        }
      }
      onProgress?.(aiRows.length, targetCount);
    } else if (aiRows.length === 0 && lastErr) {
      throw lastErr;
    }
  }

  if (aiRows.length === 0) {
    throw new Error('AI không trả về dữ liệu phiếu trả lời nào.');
  }

  const finalCount = Math.min(targetCount, aiRows.length);
  const nowMs = params.nowMs ?? Date.now();
  const timestamps = generateRealisticSurveyTimestamps(finalCount, nowMs);
  const rows: GoogleFormResponseRow[] = [];
  for (let i = 0; i < finalCount; i++) {
    const src = aiRows[i];
    const answers: Record<string, GoogleFormAnswerValue> = {};
    for (const q of questions) {
      answers[q.id] = decodeAiRespondentAnswer(
        q,
        src?.answers?.[q.id],
        i,
        usedOpen.get(q.id) || new Set<string>()
      );
    }
    const num = i + 1;
    rows.push({
      id: `resp_${nowMs}_${num}`,
      submittedAt: timestamps[i],
      respondentLabel: formatCleanRespondentLabel(
        num,
        src?.respondentLabel,
        src?.personaTag
      ),
      answers,
    });
  }
  return rows;
}

function scaleRange(q: GoogleFormQuestion): number[] {
  const min = q.scaleMin ?? 1;
  const max = q.scaleMax ?? 5;
  const arr: number[] = [];
  for (let n = min; n <= max; n++) arr.push(n);
  return arr;
}

export function buildGoogleFormQuestionSummaries(
  questions: GoogleFormQuestion[],
  responses: GoogleFormResponseRow[]
): GoogleFormQuestionSummaryItem[] {
  return questions.map((q) => {
    const counts = new Map<string, number>();
    if (q.type === 'multiple_choice' || q.type === 'checkboxes' || q.type === 'dropdown') {
      q.options.forEach((opt) => counts.set(opt, 0));
    } else if (q.type === 'linear_scale') {
      scaleRange(q).forEach((k) => counts.set(String(k), 0));
    }
    const textAnswers: string[] = [];
    const scaleValues: number[] = [];
    const gridMatrix: Record<string, Record<string, number>> = {};
    if (q.type === 'multiple_choice_grid' || q.type === 'checkbox_grid') {
      (q.gridRows || []).forEach((r) => {
        gridMatrix[r] = {};
        (q.gridColumns || []).forEach((c) => {
          gridMatrix[r][c] = 0;
        });
      });
    }
    let answeredCount = 0;
    for (const r of responses) {
      const ans = r.answers[q.id];
      if (q.type === 'checkboxes' && Array.isArray(ans)) {
        if (ans.length > 0) answeredCount += 1;
        ans.forEach((a) => counts.set(a, (counts.get(a) || 0) + 1));
      } else if (
        q.type === 'multiple_choice' ||
        q.type === 'dropdown' ||
        q.type === 'linear_scale'
      ) {
        const key = String(ans ?? '').trim();
        if (key) {
          answeredCount += 1;
          counts.set(key, (counts.get(key) || 0) + 1);
        }
        if (q.type === 'linear_scale') {
          const num = Number(ans);
          if (Number.isFinite(num)) scaleValues.push(num);
        }
      } else if (
        (q.type === 'multiple_choice_grid' || q.type === 'checkbox_grid') &&
        ans &&
        typeof ans === 'object' &&
        !Array.isArray(ans)
      ) {
        const obj = ans as Record<string, string | string[]>;
        let rowHasAny = false;
        (q.gridRows || []).forEach((row) => {
          const cell = obj[row];
          if (Array.isArray(cell)) {
            if (cell.length > 0) rowHasAny = true;
            cell.forEach((c) => {
              if (gridMatrix[row]) gridMatrix[row][c] = (gridMatrix[row][c] || 0) + 1;
            });
          } else if (typeof cell === 'string' && cell) {
            rowHasAny = true;
            if (gridMatrix[row]) gridMatrix[row][cell] = (gridMatrix[row][cell] || 0) + 1;
          }
        });
        if (rowHasAny) answeredCount += 1;
      } else {
        const txt = formatAnswerDisplay(q, ans).trim();
        if (txt) {
          answeredCount += 1;
          textAnswers.push(txt);
        }
      }
    }
    const entries = Array.from(counts.entries()).map(([label, count], idx) => ({
      label,
      count,
      color: GOOGLE_CHART_COLORS[idx % GOOGLE_CHART_COLORS.length],
    }));
    return {
      question: q,
      entries,
      answeredCount,
      textAnswers,
      scaleStats: q.type === 'linear_scale' ? computeScaleStats(scaleValues) : null,
      gridMatrix,
    };
  });
}

export function buildGoogleFormCsv(
  questions: GoogleFormQuestion[],
  responses: GoogleFormResponseRow[],
  collectEmail = false
): string {
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const headers = [
    'Dấu thời gian',
    ...(collectEmail ? ['Địa chỉ email'] : []),
    ...questions.map((q) => q.title),
  ];
  const rows = responses.map((r) => [
    r.submittedAt,
    ...(collectEmail ? [r.respondentEmail || ''] : []),
    ...questions.map((q) => formatAnswerDisplay(q, r.answers[q.id])),
  ]);
  return [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join(
    '\n'
  );
}

export interface GoogleFormQuantImport {
  title: string;
  likertMax: 5 | 7;
  demographics: Array<{ key: string; label: string; options: string[] }>;
  constructs: Array<{
    id: string;
    code: string;
    name: string;
    role: 'independent' | 'dependent';
    items: Array<{ code: string; label: string }>;
  }>;
  rows: Array<{
    id: string;
    createdAt: string;
    demographics: Record<string, string>;
    values: Record<string, number | null>;
  }>;
}

/** Same mapping as GoogleFormSimulatorPanel.handlePushGformToDataLab, headless. */
export function convertGoogleFormToQuantImport(params: {
  formTitle: string;
  questions: GoogleFormQuestion[];
  responses: GoogleFormResponseRow[];
  likertMax?: 5 | 7;
}): GoogleFormQuantImport | null {
  const { formTitle, questions, responses } = params;
  if (responses.length === 0) return null;
  const quant = questions.filter(
    (q) => q.type === 'linear_scale' || q.type === 'multiple_choice_grid'
  );
  if (quant.length === 0) return null;

  let maxScale: 5 | 7 = params.likertMax ?? 5;
  const constructs: GoogleFormQuantImport['constructs'] = [];
  const converters: Array<{
    itemCode: string;
    extract: (r: GoogleFormResponseRow) => number | null;
  }> = [];

  quant.forEach((q, qIdx) => {
    const isLast = quant.length >= 2 && qIdx === quant.length - 1;
    const role: 'independent' | 'dependent' = isLast ? 'dependent' : 'independent';
    const code = isLast ? 'DV' : `F${qIdx + 1}`;
    if (q.type === 'linear_scale') {
      if ((q.scaleMax ?? 5) >= 6) maxScale = 7;
      const itemCode = `${code}1`;
      const title = q.title.trim();
      constructs.push({
        id: `gf_${q.id}`,
        code,
        name: title.slice(0, 64) || code,
        role,
        items: [{ code: itemCode, label: title || code }],
      });
      converters.push({
        itemCode,
        extract: (r) => {
          const raw = r.answers[q.id];
          const n = typeof raw === 'number' ? raw : Number(raw);
          return Number.isFinite(n) ? n : null;
        },
      });
    } else {
      const gRows = q.gridRows || [];
      const gCols = q.gridColumns || [];
      if (gCols.length >= 6) maxScale = 7;
      const items = gRows.map((rowLabel, rIdx) => {
        const itemCode = `${code}${rIdx + 1}`;
        converters.push({
          itemCode,
          extract: (r) => {
            const g = r.answers[q.id];
            if (!g || typeof g !== 'object' || Array.isArray(g)) return null;
            const col = (g as Record<string, string | string[]>)[rowLabel];
            if (typeof col !== 'string') return null;
            const ci = gCols.indexOf(col);
            if (ci !== -1) return ci + 1;
            const p = Number(col);
            return Number.isFinite(p) ? p : null;
          },
        });
        return { code: itemCode, label: rowLabel };
      });
      if (items.length > 0) {
        constructs.push({
          id: `gf_${q.id}`,
          code,
          name: q.title.slice(0, 64),
          role,
          items,
        });
      }
    }
  });
  if (constructs.length === 0) return null;

  const demoQs = questions.filter(
    (q) => q.type === 'multiple_choice' || q.type === 'dropdown'
  );
  const demographics = demoQs.map((dq, idx) => {
    const seen = new Set<string>((dq.options || []).map((o) => o.trim()).filter(Boolean));
    for (const r of responses) {
      const v = r.answers[dq.id];
      if (typeof v === 'string' && v.trim()) seen.add(v.trim());
    }
    return {
      key: `Q${idx + 1}`,
      label: dq.title.trim().slice(0, 64) || `Q${idx + 1}`,
      options: Array.from(seen),
    };
  });

  const rows = responses.map((r) => {
    const values: Record<string, number | null> = {};
    for (const c of converters) values[c.itemCode] = c.extract(r);
    const demo: Record<string, string> = {};
    demoQs.forEach((dq, idx) => {
      const v = r.answers[dq.id];
      if (typeof v === 'string' && v.trim()) demo[`Q${idx + 1}`] = v.trim();
    });
    return { id: r.id, createdAt: r.submittedAt, demographics: demo, values };
  });

  return {
    title: formTitle.trim() || 'Khảo sát Google Form',
    likertMax: maxScale >= 6 ? 7 : 5,
    demographics,
    constructs,
    rows,
  };
}
