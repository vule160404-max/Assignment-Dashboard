import { auth } from '../firebase';
import type { DispatchMission } from './types';

import { applyClarificationAnswers, buildWorkOrderFromPromptAndFiles, createInitialAgentStates, evaluateDispatchReadiness } from './chiefDispatcher';
import { classifyBrief, separateInstructions } from './briefInterpretation';

import { buildDeterministicBlueprint, buildDelegatedTicketsFromBlueprint } from './cognitiveDispatcher';

import { datasetPlan } from './orchestrator';

import { integrityReport } from './integrityShield';

function restoreSavedPlan(saved: DispatchMission): DispatchMission {
  const previous = saved?.workOrder;
  if (previous?.playbookId === 'integrity_shield' && saved.blackboard.integritySummary &&
      !saved.blackboard.exports.some(e => e.id === 'integrity-report' && e.dataUrl)) {
    return {...saved, blackboard: {...saved.blackboard, exports: [...saved.blackboard.exports.filter(e => e.id !== 'integrity-report'), integrityReport(saved.blackboard.integritySummary)]}};
  }
  if (saved?.status === 'awaiting_clarification' && saved.nextWaveIndex === 0 &&
      previous?.blueprint?.needsDataset && previous.blueprint.topicOptions === undefined &&
      saved.readiness.questions.some(q => q.field === 'dataset') &&
      saved.blackboard.uploadedFiles.length === 1 && saved.blackboard.uploadedFiles[0].textContent.length < 12000) {
    const input = { prompt: previous.rawPrompt, uploadedFiles: saved.blackboard.uploadedFiles };
    const blueprint = buildDeterministicBlueprint(input);
    if (blueprint.needsDataset && blueprint.topicOptions?.length && blueprint.sectionsPrescribed) {
      const parsed = buildWorkOrderFromPromptAndFiles({ ...input, blueprint });
      const workOrder = { ...previous, title: parsed.title, topic: parsed.topic, blueprint,
        extractedTasks: parsed.extractedTasks, intakeQuestions: parsed.intakeQuestions,
        dataSpec: parsed.dataSpec, assignedRoster: parsed.assignedRoster, estimatedWaves: parsed.estimatedWaves };
      const readiness = evaluateDispatchReadiness(workOrder);
      const agents = createInitialAgentStates(workOrder.assignedRoster, blueprint.delegatedTickets);
      agents.chief_dispatcher = { ...saved.agents.chief_dispatcher, assignedTicket: blueprint.delegatedTickets.chief_dispatcher,
        speechBubble: 'Chờ chọn đề tài và bổ sung dữ liệu', lastActionSummary: readiness.blockingReasons.join(' · ') };
      return { ...saved, title: workOrder.title, workOrder, readiness, agents,
        messages: saved.messages.map((msg,i) => i === saved.messages.length - 1 && msg.cardType === 'clarification_gate'
          ? { ...msg, text: datasetPlan(workOrder) } : msg) };
    }
  }
  const m = restorePendingGate(saved);
  const order = m?.workOrder;
  const old = order?.blueprint;
  // The legacy planner rejected lengths below 400 and defaulted to 2000.
  // Only repair an explicit short assignment, never an overridden or started plan.
  if ((m?.status !== 'ready_to_dispatch' && m?.status !== 'awaiting_clarification') || m.nextWaveIndex !== 0 ||
      order?.playbookId !== 'full_research_dag' || m.blackboard?.uploadedFiles?.length !== 0 ||
      order.targetWordCount !== 2000 || old?.targetWordCount !== 2000 || old.wordPolicy ||
      order.dataSpec.required || !/^\s*(?:write|draft|compose|prepare)\s+(?:an?\s+)?[23]\d\d-word\b/i.test(order.rawPrompt)) return m;
  const fresh = buildDeterministicBlueprint({ prompt: order.rawPrompt, uploadedFiles: [] });
  const targetWordCount = fresh.targetWordCount;
  if (targetWordCount < 250 || targetWordCount >= 400 || fresh.needsDataset || fresh.dataStrategy !== 'none') return m;
  const blueprint = { ...fresh, academicTitle: old.academicTitle, narrowedTopic: old.narrowedTopic,
    scholarlySearchQueries: old.scholarlySearchQueries, citationStyle: order.citationStyle,
    writingLanguage: order.writingLanguage ?? fresh.writingLanguage,
    fallbackReason: undefined, rationaleSummary: `Đã khôi phục mục tiêu ${targetWordCount} từ theo đề gốc.` };
  blueprint.delegatedTickets = buildDelegatedTicketsFromBlueprint(blueprint);
  const { extractedTasks } = buildWorkOrderFromPromptAndFiles({ prompt: order.rawPrompt, blueprint });
  const agents = createInitialAgentStates(order.assignedRoster, blueprint.delegatedTickets);
  agents.chief_dispatcher = { ...m.agents.chief_dispatcher, assignedTicket: blueprint.delegatedTickets.chief_dispatcher, logs: [...m.agents.chief_dispatcher.logs, blueprint.rationaleSummary] };
  return { ...m, agents, workOrder: { ...order, blueprint, targetWordCount, extractedTasks } };
}

// Older orders could activate SPSS from a negated clause even when the planner
// chose no data. Never infer a change from a potentially truncated attachment.
function restorePendingGate(m: DispatchMission): DispatchMission {
  const order = m?.workOrder;
  if (m?.status !== 'awaiting_clarification' || m.nextWaveIndex !== 0 ||
      order?.playbookId !== 'full_research_dag' || !order.rawPrompt ||
      m.blackboard?.uploadedFiles?.length !== 0 || !order.dataSpec?.required ||
      order.dataSpec.sampleSize || order.dataSpec.mode !== 'spss_quantitative' ||
      order.blueprint?.dataStrategy !== 'none' || order.blueprint.needsDataset ||
      !m.readiness?.questions?.some(q => q.field === 'sampleSize')) return m;

  const { required, positive } = separateInstructions(order.rawPrompt);
  const intent = classifyBrief(required, positive, false);
  if (intent.needsDataset || intent.dataStrategy !== 'none') return m;
  const parsed = buildWorkOrderFromPromptAndFiles({ prompt: order.rawPrompt });
  if (parsed.dataSpec.required) return m;

  const workOrder = applyClarificationAnswers({ ...order, dataSpec: parsed.dataSpec }, {});
  const readiness = evaluateDispatchReadiness(workOrder);
  const agents = createInitialAgentStates(workOrder.assignedRoster, workOrder.blueprint?.delegatedTickets);
  const text = readiness.ready
    ? 'Đã kiểm tra lại đề: không cần cỡ mẫu. Sẵn sàng điều phối.'
    : `Đã kiểm tra lại đề: không cần cỡ mẫu. Còn ${readiness.questions.length} thông tin cần xác nhận.`;
  agents.chief_dispatcher = {
    ...agents.chief_dispatcher, status: readiness.ready ? 'idle' : 'waiting_user',
    progressPct: readiness.ready ? 35 : 45, speechBubble: text, lastActionSummary: text,
    logs: [...m.agents.chief_dispatcher.logs, text],
  };
  return {
    ...m, workOrder, readiness, agents,
    status: readiness.ready ? 'ready_to_dispatch' : 'awaiting_clarification',
    messages: [...m.messages, {
      id: `${m.id}_restore_data_gate`, sender: 'chief_dispatcher', createdAt: m.updatedAt,
      text, cardType: readiness.ready ? 'work_order_plan' : 'clarification_gate',
    }],
  };
}

export const DISPATCH_MISSIONS_STORAGE_KEY = 'assigntrack_dispatch_missions_v1';
const MAX_SAVED_MISSIONS = 15;
const MAX_DATA_URL_PERSIST_CHARS = 180_000;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

type ReviewRecord = NonNullable<DispatchMission['blackboard']['independentReview']>;

function trimReviewRecord(review: ReviewRecord): ReviewRecord {
  return {
    ...review,
    findings: review.findings.slice(-60).map((finding) => ({
      ...finding,
      problem: finding.problem.slice(0, 2000),
      whyItLosesMarks: finding.whyItLosesMarks.slice(0, 2000),
      fixInstruction: finding.fixInstruction.slice(0, 2000),
      closureCondition: finding.closureCondition.slice(0, 2000),
      location: {
        ...finding.location,
        quote: finding.location.quote?.slice(0, 1000),
      },
      beforeText: finding.beforeText?.slice(0, 12000),
      closedEvidence: finding.closedEvidence?.slice(0, 1000),
    })),
    notes: review.notes.slice(-80).map((note) => note.slice(0, 1200)),
    criteriaMatrix: review.criteriaMatrix.slice(0, 80).map((row) => ({
      ...row,
      evidence: row.evidence.slice(0, 1200),
      gap: row.gap.slice(0, 1200),
      closureCondition: row.closureCondition.slice(0, 1200),
    })),
  };
}

export function sanitizeMissionForPersistence(
  mission: DispatchMission
): DispatchMission {
  return {
    ...mission,
    activeHandoffs: [],
    blackboard: {
      ...mission.blackboard,
      uploadedFiles: mission.blackboard.uploadedFiles.map((f) => ({
        ...f,
        rawBase64: undefined,
        textContent: /\.csv$/i.test(f.name) ? f.textContent : f.textContent.slice(0, 12000),
      })),
      dataBundle: mission.blackboard.dataBundle
        ? {
            ...mission.blackboard.dataBundle,
            zipBase64DataUrl: undefined,
            croppedAssets: mission.blackboard.dataBundle.croppedAssets.map((a) => ({
              ...a,
              dataUrl:
                a.dataUrl.length <= MAX_DATA_URL_PERSIST_CHARS ? a.dataUrl : '',
            })),
            contextImages: mission.blackboard.dataBundle.contextImages.map((img) => ({
              ...img,
              dataUrl:
                img.dataUrl.length <= MAX_DATA_URL_PERSIST_CHARS ? img.dataUrl : '',
            })),
          }
        : undefined,
      exports: mission.blackboard.exports.map((exp) => ({
        ...exp,
        dataUrl:
          exp.dataUrl.length <= MAX_DATA_URL_PERSIST_CHARS ? exp.dataUrl : '',
      })),
      manuscriptVersions: mission.blackboard.manuscriptVersions
        ?.slice(-6)
        .map((version) => ({
          ...version,
          chapters: version.chapters.map((chapter) => ({
            ...chapter,
            content: chapter.content.slice(0, 60000),
            paragraphs: chapter.paragraphs.slice(0, 80).map((paragraph) => paragraph.slice(0, 12000)),
          })),
        })),
      independentReview: mission.blackboard.independentReview
        ? trimReviewRecord(mission.blackboard.independentReview)
        : undefined,
      reviewRounds: mission.blackboard.reviewRounds
        ?.slice(-6)
        .map((review) => trimReviewRecord(review)),
      pendingRevisions: mission.blackboard.pendingRevisions
        ?.slice(-12)
        .map((pending) => ({
          ...pending,
          proposedText: pending.proposedText.slice(0, 12000),
        })),
      reviewApprovals: mission.blackboard.reviewApprovals?.slice(-30),
    },
  };
}

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage;
}

export function loadLocalMissions(storage?: StorageLike | null): DispatchMission[] {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return [];
  try {
    const raw = store.getItem(DISPATCH_MISSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as DispatchMission[]).map(restoreSavedPlan) : [];
  } catch {
    return [];
  }
}

export function saveLocalMissions(
  missions: DispatchMission[],
  storage?: StorageLike | null
): void {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return;
  const trimmed = missions
    .slice(0, MAX_SAVED_MISSIONS)
    .map(sanitizeMissionForPersistence);
  try {
    store.setItem(DISPATCH_MISSIONS_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Strip all dataUrls on quota pressure so mission metadata still persists
    try {
      const ultraLight = trimmed.map((m) => ({
        ...m,
        blackboard: {
          ...m.blackboard,
          dataBundle: m.blackboard.dataBundle
            ? {
                ...m.blackboard.dataBundle,
                croppedAssets: [],
                contextImages: [],
                csvContent: m.blackboard.dataBundle.csvContent.slice(0, 8000),
              }
            : undefined,
          exports: m.blackboard.exports.map((e) => ({ ...e, dataUrl: '' })),
        },
      }));
      store.setItem(DISPATCH_MISSIONS_STORAGE_KEY, JSON.stringify(ultraLight));
    } catch {
      // ignore
    }
  }
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  const user = auth?.currentUser;
  if (!user) return headers;
  try {
    const token = await user.getIdToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  } catch {
    // ignore
  }
  return headers;
}

export async function pullMissionsFromCloud(): Promise<DispatchMission[] | null> {
  try {
    const headers = await getAuthHeaders();
    const resp = await fetch('/api/dispatch-room/missions', {
      method: 'GET',
      credentials: 'same-origin',
      headers,
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { missions?: unknown };
    return Array.isArray(data?.missions) ? (data.missions as DispatchMission[]).map(restoreSavedPlan) : null;
  } catch {
    return null;
  }
}

export async function pushMissionsToCloud(
  missions: DispatchMission[]
): Promise<boolean> {
  try {
    const headers = await getAuthHeaders();
    const sanitized = missions
      .slice(0, MAX_SAVED_MISSIONS)
      .map(sanitizeMissionForPersistence);
    const resp = await fetch('/api/dispatch-room/missions', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ missions: sanitized }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}
