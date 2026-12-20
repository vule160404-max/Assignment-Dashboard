import type {
  AiChatbotSettingsStore,
  AiProviderProfile,
  AiProviderType,
  SkillDocument,
  WriterSession,
} from '../../components/admin/writer/types';
import {
  calibratePaperWordCount,
  callAiChatbot,
  distillSessionToObsidianNoteWithAi,
  generateOutlineWithAi,
  generateSectionWithAi,
  researchSourcesWithPerplexity,
  resolveEffectiveWriterConfig,
  runDeterministicPaperAudit,
  surgicalPatchAuditSnippetsWithAi,
} from '../aiWriterClient';
import { buildFormattedDocxFromSession } from '../docxBuilder';
import { formatWordDocument } from '../wordFormatter/wordFormatterEngine';
import type { WordFormatterConfig } from '../wordFormatter/typesAndPresets';
import type { BuiltFile, DispatchApi, IntegrityLite } from './dispatchApi';
import {
  RECOMMENDED_ROLE_APIS,
  type DispatchAgentRole,
  type RoleModelRoutingMap,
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
    const canUseProvider =
      !serverKeysConfigured ||
      Boolean(serverKeysConfigured[custom.provider]) ||
      Boolean(settings.profiles[custom.provider].apiKey?.trim());
    if (canUseProvider) {
      const base = settings.profiles[custom.provider];
      return {
        ...base,
        model: custom.model?.trim() || base.model,
      };
    }
  }
  return defaultProfile;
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

  return {
    profile,
    researchProfile,
    skills,

    getRoleModelLabel(role: DispatchAgentRole): string {
      const rec = RECOMMENDED_ROLE_APIS[role];
      if (!rec.requiresLlm && !roleRouting?.[role]) {
        return rec.primaryModel;
      }
      const p =
        role === 'source_hunter' && !roleRouting?.source_hunter
          ? researchProfile
          : profileFor(role);
      return `${p.provider.toUpperCase()} · ${p.model.replace(/^perplexity\//, '')}`;
    },

    async callAi({ systemPrompt, userPrompt, maxOutputTokens, role }) {
      const targetProfile = role ? profileFor(role) : profile;
      return callAiChatbot({
        profile: targetProfile,
        systemPrompt,
        userPrompt,
        enableWebSearch: false,
        maxOutputTokens: maxOutputTokens ?? 4500,
        signal,
      });
    },

    async researchSources(session: WriterSession) {
      const hunterProfile = roleRouting?.source_hunter
        ? profileFor('source_hunter')
        : researchProfile;
      return researchSourcesWithPerplexity(session, hunterProfile, signal);
    },

    async generateOutline(session: WriterSession) {
      const outlineProfile = profileFor('outline_architect');
      return generateOutlineWithAi(
        session,
        skills,
        outlineProfile,
        enableWebSearch,
        signal
      );
    },

    async generateSection(session, sectionId, onPartial) {
      const writerProfile = profileFor('academic_writer');
      return generateSectionWithAi(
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
        { enforceWordBudget: true }
      );
    },

    async calibrateWordCount(session, onAdjusted) {
      const writerProfile = profileFor('academic_writer');
      return calibratePaperWordCount(
        session,
        skills,
        writerProfile,
        signal,
        onAdjusted
      );
    },

    async auditPaper(session) {
      const res = await runDeterministicPaperAudit(session, undefined, signal);
      return { issues: res.issues };
    },

    async patchSection(session, sectionId, issues) {
      const auditorProfile = profileFor('rubric_auditor');
      const res = await surgicalPatchAuditSnippetsWithAi(
        session,
        sectionId,
        issues,
        skills,
        auditorProfile,
        enableWebSearch,
        signal
      );
      return {
        applied: res.applied,
        content: res.content,
        fixedCount: res.fixedCount,
      };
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
