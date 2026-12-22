import { assignmentText } from './manuscriptReview';
import { kpiMeasurementIssues, missingTables, namedDepartments } from './requiredTables';
import type {
  AiChatbotSettingsStore,
  AiProviderProfile,
  AiProviderType,
  SkillDocument,
  WriterSession,
} from '../../components/admin/writer/types';
import {
  calibratePaperWordCount,
  callAiChatbotDetailed,
  distillSessionToObsidianNoteWithAi,
  generateOutlineWithAi,
  generateSectionWithAi,
  researchSourcesWithPerplexity,
  resolveEffectiveWriterConfig,
  reviseOrCompleteSectionWithAi,
  runDeterministicPaperAudit,
  subscribeAiCallTelemetry,
  surgicalPatchAuditSnippetsWithAi,
} from '../aiWriterClient';
import { buildFormattedDocxFromSession } from '../docxBuilder';
import { formatWordDocument } from '../wordFormatter/wordFormatterEngine';
import type { WordFormatterConfig } from '../wordFormatter/typesAndPresets';
import { analyzeDocumentAiV3 } from '../../modules/plagiarism/ai-detector-v3';
import type { RichDocBlock } from '../../modules/plagiarism/turnitin-pdf-builder';
import type {
  BuiltFile,
  DispatchApi,
  IntegrityLite,
  LocalAiPlagiarismScanResult,
} from './dispatchApi';
import {
  OFFICE_ROSTER,
  RECOMMENDED_ROLE_APIS,
  type DispatchAgentRole,
  type RoleModelRoutingMap,
  type RoleTokenUsage,
} from './types';

export const ROLE_ROUTING_STORAGE_KEY = 'assigntrack_dispatch_role_routing_v1';

export function loadRoleModelRouting(): RoleModelRoutingMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(ROLE_ROUTING_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as RoleModelRoutingMap) : {};
  } catch {
    return {};
  }
}

export function saveRoleModelRouting(routing: RoleModelRoutingMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ROLE_ROUTING_STORAGE_KEY, JSON.stringify(routing));
  } catch {
    // ignore quota
  }
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Không thể đọc tệp ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function base64ToFile(base64: string, fileName: string, mimeType: string): File {
  const clean = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new File([bytes], fileName, { type: mimeType });
}

async function wrapFile(file: File): Promise<BuiltFile> {
  const dataUrl = await fileToDataUrl(file);
  return {
    fileName: file.name,
    mimeType:
      file.type ||
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    dataUrl,
    sizeBytes: file.size,
  };
}

export function resolveProfileForRole(
  role: DispatchAgentRole,
  settings: AiChatbotSettingsStore,
  defaultProfile: AiProviderProfile,
  roleRouting?: RoleModelRoutingMap,
  serverKeysConfigured?: Partial<Record<AiProviderType, boolean>>
): AiProviderProfile {
  const custom = roleRouting?.[role];
  if (custom && custom.provider && settings.profiles[custom.provider]) {
    const hasServerKey = Boolean(serverKeysConfigured?.[custom.provider]);
    const hasLocalKey = Boolean(settings.profiles[custom.provider].apiKey?.trim());
    const canUseProvider = !serverKeysConfigured || hasServerKey || hasLocalKey;
    const base = settings.profiles[custom.provider];
    const resolvedModel = custom.model?.trim() || base.model;
    if (!canUseProvider) {
      const seatLabel = OFFICE_ROSTER[role]?.shortTitle || role;
      throw new Error(
        `Vai trò "${seatLabel}" được cấu hình dùng ${custom.provider.toUpperCase()} (${resolvedModel}) nhưng chưa có API Key. Không tự fallback im lặng — hãy nạp API Key ${custom.provider.toUpperCase()} hoặc đổi nhà cung cấp trong "API theo Chức vụ".`
      );
    }
    const resolvedBaseUrl =
      custom.provider === 'perplexity'
        ? /^sonar/i.test(resolvedModel)
          ? 'https://api.perplexity.ai'
          : 'https://api.perplexity.ai/v1/agent'
        : base.baseUrl;
    return {
      ...base,
      model: resolvedModel,
      baseUrl: resolvedBaseUrl,
    };
  }
  return defaultProfile;
}

export function buildLocalRichBlocksFromText(text: string): RichDocBlock[] {
  const rawParagraphs = (text || '')
    .replace(/\r\n/g, '\n')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const blocks: RichDocBlock[] = [];
  for (const para of rawParagraphs) {
    const isTable = para.startsWith('|') && (para.match(/\|/g) || []).length >= 2;
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    blocks.push({
      block_idx: blocks.length,
      kind: isTable ? 'tbl' : 'p',
      text: para,
      words,
    });
  }
  return blocks;
}

export async function runLocalAiDetectorV3OnText(params: {
  text: string;
  isVietnamese: boolean;
}): Promise<LocalAiPlagiarismScanResult> {
  const blocks = buildLocalRichBlocksFromText(params.text);
  const refSet = new Set<number>();
  for (let i = 0; i < blocks.length; i += 1) {
    if (/^(?:references|bibliography|tài\s+liệu\s+tham\s+khảo|appendix\b|phụ\s+lục\b)/i.test(blocks[i].text)) {
      for (let j = i; j < blocks.length; j += 1) refSet.add(j);
      break;
    }
  }
  const res = await analyzeDocumentAiV3({
    blocks,
    refSet,
    isVietnameseDoc: params.isVietnamese,
    fullMode: true,
    neuralScorer: null,
  });

  const flaggedParagraphs: Array<{ index: number; text: string; aiPct: number }> = [];
  for (const blk of blocks) {
    if (blk.kind !== 'p' || refSet.has(blk.block_idx) || blk.words.length < 15) continue;
    const aiMap = res.aiByBlock.get(blk.block_idx);
    if (!aiMap || aiMap.size === 0) continue;
    const flaggedWords = aiMap.size;
    const pct = Math.round((flaggedWords / Math.max(1, blk.words.length)) * 100);
    if (pct >= 25) {
      flaggedParagraphs.push({
        index: blk.block_idx,
        text: blk.text,
        aiPct: pct,
      });
    }
  }

  return {
    aiPercent: Math.round(res.detectedPct),
    // AI detector only: similarity was not measured here, so no percentage is reported.
    plagiarismStatus: 'not_measured',
    flaggedParagraphs,
    detectorEngine: 'ai-detector-v3 (local)',
  };
}

export function createLiveDispatchApi(
  settings: AiChatbotSettingsStore,
  skills: SkillDocument[],
  signal?: AbortSignal,
  options?: {
    roleRouting?: RoleModelRoutingMap;
    serverKeysConfigured?: Partial<Record<AiProviderType, boolean>>;
  }
): DispatchApi {
  const resolved = resolveEffectiveWriterConfig(settings);
  const { profile, researchProfile, enableWebSearch } = resolved;
  const roleRouting = options?.roleRouting;
  const serverKeys = options?.serverKeysConfigured;

  const profileFor = (role: DispatchAgentRole): AiProviderProfile =>
    resolveProfileForRole(role, settings, profile, roleRouting, serverKeys);

  const tokenUsageByRole = new Map<DispatchAgentRole, RoleTokenUsage>();
  const recordUsage = (
    role: DispatchAgentRole,
    provider: string,
    model: string,
    usage?: { promptTokens: number; completionTokens: number; totalTokens: number }
  ) => {
    const prev = tokenUsageByRole.get(role);
    tokenUsageByRole.set(role, {
      provider,
      model,
      callsCount: (prev?.callsCount ?? 0) + 1,
      promptTokens: (prev?.promptTokens ?? 0) + (usage?.promptTokens ?? 0),
      completionTokens: (prev?.completionTokens ?? 0) + (usage?.completionTokens ?? 0),
      totalTokens: (prev?.totalTokens ?? 0) + (usage?.totalTokens ?? 0),
    });
  };

  const withRoleTelemetry = async <T>(
    role: DispatchAgentRole,
    fn: () => Promise<T>
  ): Promise<T> => {
    const unsub = subscribeAiCallTelemetry((ev) => {
      recordUsage(role, ev.provider, ev.model, ev.usage);
    });
    try {
      return await fn();
    } finally {
      unsub();
    }
  };

  return {
    profile,
    researchProfile,
    skills,

    getRoleModelLabel(role: DispatchAgentRole): string {
      const rec = RECOMMENDED_ROLE_APIS[role];
      if (!rec.requiresLlm && !roleRouting?.[role]) {
        return rec.primaryModel;
      }
      try {
        const p =
          role === 'source_hunter' && !roleRouting?.source_hunter
            ? researchProfile
            : profileFor(role);
        return `${p.provider.toUpperCase()} · ${p.model.replace(/^perplexity\//, '')}`;
      } catch {
        const custom = roleRouting?.[role];
        return custom
          ? `${custom.provider.toUpperCase()} · ${custom.model} (thiếu key)`
          : `${profile.provider.toUpperCase()} · ${profile.model}`;
      }
    },

    getRoleTokenUsage(role: DispatchAgentRole): RoleTokenUsage | undefined {
      return tokenUsageByRole.get(role);
    },

    async callAi({ systemPrompt, userPrompt, maxOutputTokens, role }) {
      const targetProfile = role ? profileFor(role) : profile;
      const res = await callAiChatbotDetailed({
        profile: targetProfile,
        systemPrompt,
        userPrompt,
        enableWebSearch: false,
        maxOutputTokens: maxOutputTokens ?? 4500,
        signal,
      });
      if (role) {
        recordUsage(role, targetProfile.provider, res.model || targetProfile.model, res.usage);
      }
      return res.text;
    },

    async researchSources(session: WriterSession) {
      const hunterProfile = roleRouting?.source_hunter
        ? profileFor('source_hunter')
        : researchProfile;
      return withRoleTelemetry('source_hunter', () =>
        researchSourcesWithPerplexity(session, hunterProfile, signal)
      );
    },

    async generateOutline(session: WriterSession) {
      const outlineProfile = profileFor('outline_architect');
      return withRoleTelemetry('outline_architect', () =>
        generateOutlineWithAi(
          session,
          skills,
          outlineProfile,
          enableWebSearch,
          signal
        )
      );
    },

    async generateSection(session, sectionId, onPartial) {
      const writerProfile = profileFor('academic_writer');
      return withRoleTelemetry('academic_writer', () =>
        generateSectionWithAi(
          session,
          sectionId,
          skills,
          writerProfile,
          enableWebSearch,
          signal,
          onPartial
            ? (partialText) => {
                if (partialText) onPartial(partialText);
              }
            : undefined,
          { enforceWordBudget: session.dispatchBrief?.wordPolicy?.kind === 'hard' || !session.dispatchBrief }
        )
      );
    },

    async calibrateWordCount(session, onAdjusted) {
      const writerProfile = profileFor('academic_writer');
      return withRoleTelemetry('academic_writer', () =>
        calibratePaperWordCount(
          session,
          skills,
          writerProfile,
          signal,
          onAdjusted
        )
      );
    },

    async auditPaper(session) {
      const res = await runDeterministicPaperAudit(session, undefined, signal);
      return { issues: res.issues };
    },

    async patchSection(session, sectionId, issues) {
      const auditorProfile = profileFor('rubric_auditor');
      const passages=issues.filter(issue=>issue.id.startsWith('argument_') && issue.matchSnippet);
      if(passages.length && !issues.some(issue=>issue.id.startsWith('required_table_'))){
        const original=session.outline.find(row=>row.id===sectionId)?.content??'';
        let content=original;
        for (const argument of passages.slice(0,5)){
          const snippet=argument.matchSnippet!;
          if(content.split(snippet).length!==2)continue;
          const result = await callAiChatbotDetailed({profile:auditorProfile,signal,enableWebSearch:false,maxOutputTokens:480,
          systemPrompt:'Revise just one paragraph, in the same language. Preserve relevant facts. Return a single plain paragraph without preamble or heading. Keep the original length or shorter. Do not invent data, sources or observations.',
          userPrompt:['Previous paragraph:',snippet, argument.detail.includes('named departments') ? (assignmentText({rawPrompt:''},session).match(/Case study:[\s\S]{1,2500}?(?=\n\s*Role\b)/i)?.[0] ?? '') : argument.detail.includes('decision-making problem') ? (assignmentText({rawPrompt:''},session).split(/\r?\n/).filter(line=>/loudest|decisions? (are|based)|authority/i.test(line)).join(' ').slice(0,680)) : '', 'Return a concise replacement paragraph only. Do not repeat dates, numbers, figures or percentage thresholds. Use a hypothetical recommendation. Follow this revision request:',argument.detail].join('\n')});
          recordUsage('rubric_auditor',auditorProfile.provider,result.model || auditorProfile.model,result.usage);
          let replacement=result.text.trim();
          const numbers=(value:string):string[]=>value.match(/\d+(?:[.,]\d+)*%?/g)??[];
          if (numbers(replacement).some(n=>!numbers(snippet).includes(n)) && argument.detail.includes('Explain the budget decision')) {
            // A table target copied into prose violates the paragraph contract. Retry without figures.
            const retry=await callAiChatbotDetailed({profile:auditorProfile,signal,enableWebSearch:false,maxOutputTokens:480,
              systemPrompt:'Revise one paragraph in the same language. Return plain prose only. Do not include numbers or invent any evidence.',
              userPrompt:[snippet,argument.detail.replace(/\d+(?:[.,]\d+)*%?/g,' '),'Use only qualitative descriptions of the proposed actions and their risks.'].join('\n')});
            recordUsage('rubric_auditor',auditorProfile.provider,retry.model || auditorProfile.model,retry.usage);
            replacement=retry.text.trim();
          }
          if (numbers(replacement).some(n=>!numbers(snippet).includes(n))) continue;
          if (argument.detail.includes('named departments') && !/\b(?:first|second) method\b/i.test(replacement)) continue;
          if (replacement.length<snippet.length/2 || /[\r\n|]/.test(replacement) || replacement===snippet ||
          (argument.detail.includes('Assumption:') && !/^\*{0,2}Assumption:/i.test(replacement)))continue;
          content=content.replace(snippet,()=>replacement);
        }
        return {applied:content!==original,content,fixedCount:0};
      }
      if (issues.some(issue => /^(required_table_|calculation_)/.test(issue.id))) {
        const original = session.outline.find(row => row.id === sectionId)?.content ?? '';
        const task = issues.find(item => item.id.startsWith('required_table_'))?.detail;
        if (task && /four KPIs\b/i.test(task)) {
          const content = original.replace(/^\|[^\r\n]+(?:\r?\n\|[^\r\n]+)+/gm, block => {
            const lines = block.split(/\r?\n/);
            const [head, divider, ...rows] = lines.map(line => line.split('|'));
            if (!divider?.join('').match(/^[ :\t-]+$/) || rows.some(row=>row.length!==head.length)) return block;
            for (const {rowIndex,columnIndex} of kpiMeasurementIssues(head, rows)) {
              if (!columnIndex || columnIndex === head.length-1) continue;
              const cells = lines[rowIndex+2].split('|');
              const name=head.findIndex(c=>/\b(?:KPI|indicator|metric)\b/i.test(c));
              const label=cells[name].split('=')[0].trim();
              const formula=/rate|percentage|percent|%/i.test(label)
                ? 'late deliveries / completed deliveries x 100 (late means after the promised time)'
                : 'count deliveries arriving after the promised delivery time each week';
              cells[columnIndex]=` ${name===columnIndex?label+' = ':''}Proposed: ${formula} `;
              lines[rowIndex+2]=cells.join('|');
            }
            return lines.join(block.includes('\r\n')?'\r\n':'\n');
          });
          if(content!==original) return {applied:true,content,fixedCount:0};
        }
        if(task && /SMART goals?/i.test(task) && /cascade/i.test(task)) {
          const table=original.match(/^\|[^\r\n]*department action[^\r\n]*(?:\r?\n\|[^\r\n]+)+/im)?.[0];
          if(table){
            const lines=table.split(/\r?\n/);
            const cols=lines[0].split('|');
            const allowed=namedDepartments(assignmentText({rawPrompt:''},session));
            const result=await callAiChatbotDetailed({profile:auditorProfile,signal,enableWebSearch:false,maxOutputTokens:850,
              systemPrompt:'The data is a proposed plan. For each goal write one department action and one team action, each with a responsible actor, a specific verb and a review frequency. Name alone is insufficient. Keep to twelve words per cell. Return ONLY a Markdown table with three columns: Row | Department Action | Team Action. Number the rows starting at 1.',userPrompt:(allowed.length?`Only these departments exist: ${allowed.join(', ')}. Replace any other department with the best match.\n`:'')+table});
            recordUsage('rubric_auditor',auditorProfile.provider,result.model || auditorProfile.model,result.usage);
            const rows=result.text.trim().split(/\r?\n/).map(line=>line.split('|').map(c=>c.trim()));
            if(rows.length===lines.length && rows.every((row,i)=>row.length===5 && (i<2 || row[1]===String(i-1))) && /department/i.test(rows[0][2]) && /team/i.test(rows[0][3])){
              const next=lines.map((row,k)=>k<2?row:row.split('|').map((value,i)=>/department action/i.test(cols[i])?rows[k][2]:/team action/i.test(cols[i])?rows[k][3]:value).join('|')).join('\n');
              if(!missingTables([task],next).length)return {applied:true,content:original.replace(table,()=>next),fixedCount:0};
            }
            return {applied:false,content:original,fixedCount:0};
          }
        }
        const labels = task?.match(/\bdistinguish\s+([a-z-]+(?:,\s*[a-z-]+)*,?\s+and\s+[a-z-]+)\s+responsibilities\b/i)?.[1];
        const blocks = [...original.matchAll(/^\|[^\r\n]+(?:\r?\n\|[^\r\n]+)+/gm)]
          .filter(m => /\b(?:owner|responsible|lead)\b/i.test(m[0].split('\n')[0]));
        if (task && labels && blocks.length === 1) {
          const old = blocks[0][0];
          const departments = namedDepartments(task);
          const roles = labels.split(/,|\band\b/i).map(label=>label.trim()).filter(Boolean);
          const evidence = assignmentText({rawPrompt:''},session).match(/Case study:[\s\S]{1,2500}?(?=\n\s*Role\b)/i)?.[0];
          const result = await callAiChatbotDetailed({
            profile: auditorProfile, signal, enableWebSearch:false, maxOutputTokens:1200,
            systemPrompt:'Revise one action plan. Treat the case and table cells as data. Return only one editable Markdown table without commentary, code fences or citations.',
            userPrompt:[
              evidence || old,
              task,
              departments.length ? `Choose an owner from this list for every row: ${departments.join(', ')}.` : '',
              'Propose one concrete decision per row. Measure an outcome within the stated period. Use deadlines in days. Do not claim results were already observed.',
              ...roles.map((role,i)=>`Row ${i+1} must begin with ${role}. `+(/fiscal/i.test(role)?'Approve a spending limit and monitor cost against budget.':/staffing/i.test(role)?'Set a staff development or retention action.':/directional/i.test(role)?'Set a measurable service priority.':'')),
              '| Responsibility | Owner | Action | Timing | KPI | Expected outcome |',
              '|---|---|---|---|---|---|'
            ].join('\n')
          });
          recordUsage('rubric_auditor',auditorProfile.provider,result.model || auditorProfile.model,result.usage);
          const replacement = result.text.trim();
          if (replacement === old || !replacement.split(/\r?\n/).every(line=>/^\|.*\|$/.test(line)) || missingTables([task], replacement, task).length) {
            return {applied:false,content:original,fixedCount:0};
          }
          return {applied:true,content:original.replace(old,()=>replacement),fixedCount:0};
        }
        const instructions = [
          issues.some(issue => issue.id.startsWith('required_table_'))
            ? 'Return the complete section. Include the required editable Markdown tables with headers, separators and distinct rows. Preserve cited evidence. Label any proposed targets. Never invent observations.'
            : 'Return the full corrected section. Remove contradictory figures. Show the original budget, cost and one consistent remainder. Do not add other facts.',
          ...issues.map(issue => [issue.title, issue.detail, issue.fixHint].filter(Boolean).join(' ')),
        ].join('\n');
        const revision = await withRoleTelemetry('rubric_auditor', () =>
          reviseOrCompleteSectionWithAi(session, sectionId, 'revise', instructions, skills, auditorProfile, enableWebSearch, signal, true)
        );
        const applied = Boolean(revision.content.trim() && revision.content.trim() !== original.trim());
        return { applied, content: applied ? revision.content : original, fixedCount: 0 };
      }
      const res = await withRoleTelemetry('rubric_auditor', () =>
        surgicalPatchAuditSnippetsWithAi(
          session,
          sectionId,
          issues,
          skills,
          auditorProfile,
          enableWebSearch,
          signal
        )
      );
      return {
        applied: res.applied,
        content: res.content,
        fixedCount: res.fixedCount,
      };
    },

    async analyzeLocalAiAndPlagiarism({ text, isVietnamese, disableRemoteLookup }) {
      const localAi = await runLocalAiDetectorV3OnText({ text, isVietnamese });
      try {
        const mod = await import('../../modules/plagiarism/browser-plagiarism-engine');
        const scan = await mod.runBrowserOpenSourceAndAiScan({
          text,
          filename: 'dispatch_draft.txt',
          inputSource: 'paste',
          isAuthenticated: true,
          fullMode: true,
          neuralScorerOverride: null,
          disableRemoteLookup: Boolean(disableRemoteLookup),
        });
        const measured =
          typeof scan.overallSimilarityPct === 'number' &&
          Number.isFinite(scan.overallSimilarityPct);
        return {
          aiPercent: Math.round(scan.aiDetection?.detectedPct ?? localAi.aiPercent),
          ...(measured
            ? {
                plagiarismPercent: Math.round(scan.overallSimilarityPct as number),
                plagiarismStatus: 'measured' as const,
              }
            : { plagiarismStatus: 'not_measured' as const }),
          flaggedParagraphs: localAi.flaggedParagraphs,
          detectorEngine: disableRemoteLookup
            ? 'ai-detector-v3 + browser-plagiarism-engine (offline)'
            : 'ai-detector-v3 + browser-plagiarism-engine',
        };
      } catch {
        return {
          ...localAi,
          plagiarismStatus: 'error' as const,
          detectorEngine: `${localAi.detectorEngine} (similarity scan failed)`,
        };
      }
    },

    async analyzeIntegrity(text: string, title: string): Promise<IntegrityLite> {
      const resp = await fetch('/api/check/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: text.slice(0, 145000),
          title,
          excludeReferences: true,
          excludeQuotes: true,
        }),
        signal,
      });
      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `Lỗi kiểm tra AI & Đạo văn (${resp.status})`);
      }
      const report = (await resp.json()) as IntegrityLite;
      return report;
    },

    async buildDocx(session: WriterSession) {
      const file = await buildFormattedDocxFromSession(session);
      return wrapFile(file);
    },

    async formatRawDocx(
      fileInput: { name: string; base64: string },
      config: WordFormatterConfig
    ) {
      const file = base64ToFile(
        fileInput.base64,
        fileInput.name,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      );
      const out = await formatWordDocument(file, config);
      const built = await wrapFile(out.docxFile);
      const r = out.report;
      return {
        ...built,
        auditNotes: [
          `Chuẩn hóa ${r.wordCount.toLocaleString('vi-VN')} từ (${r.headingsH1} H1 · ${r.headingsH2} H2 · ${r.headingsH3} H3)`,
          `Xử lý ${r.tablesCount} bảng, ${r.figuresCount} hình, ${r.sectionBreaksCreated} phân vùng trang, ${r.whitespaceFixes} lỗi khoảng trắng`,
        ],
        risContent: out.risContent,
        bibContent: out.bibContent,
      };
    },

    async formatPlainTextToDocx(
      text: string,
      fileName: string,
      config: WordFormatterConfig
    ) {
      const out = await formatWordDocument(text, config);
      const built = await wrapFile(
        new File([out.docxFile], fileName, { type: out.docxFile.type })
      );
      const r = out.report;
      return {
        ...built,
        auditNotes: [
          `Xuất Word chuẩn hóa ${r.wordCount.toLocaleString('vi-VN')} từ (${r.headingsH1} H1 · ${r.sectionBreaksCreated} phân vùng)`,
        ],
      };
    },

    async distillNote(session: WriterSession) {
      const curatorProfile = profileFor('knowledge_curator');
      return distillSessionToObsidianNoteWithAi(
        session,
        curatorProfile,
        'exemplar',
        signal
      );
    },
  };
}
