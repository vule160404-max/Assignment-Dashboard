import { officeHint, withOfficeBrain } from './officeBrain';
import { repairAfterReview } from './repairAfterReview';
import type { SecondBrainIndexSnapshot } from '../secondBrain/types';
import {
  applyClarificationAnswers,
  computeRosterAndWaves,
  buildWorkOrderFromPromptAndFiles,
  createInitialAgentStates,
  evaluateDispatchReadiness,
  type UploadedDispatchInputFile,
} from './chiefDispatcher';
import { analyzeBriefCognitively, buildDeterministicBlueprint, buildDelegatedTicketsFromBlueprint } from './cognitiveDispatcher';
import { clarifyIntake } from './intake';
import { auditDataClaims } from './dataAudit';
import { courseSources } from './courseSources';
import { caseConsistency } from './caseConsistency';
import { deliveryStatus, assignmentText, reviewManuscript } from './manuscriptReview';
import { auditEvidence, summarizeEvidenceAudit } from './evidenceAudit';
import type { DataSpecialistDeps } from './dataSpecialistWorker';
import { runDataSpecialist } from './dataSpecialistWorker';
import type { DispatchApi } from './dispatchApi';
import {
  createManuscriptVersion,
  fingerprintSession,
  runIndependentReview,
} from './independentReview';
import type { WriterSession } from '../../components/admin/writer/types';
import {
  runAcademicWriterWorker,
  runIntegrityHumanizerWorker,
  runKnowledgeCurator,
  runOutlineArchitectWorker,
  runRubricAuditorWorker,
  runSlideArchitectWorker,
  runSourceHunterWorker,
  runWordFormatterWorker,
} from './specialistWorkers';
import {
  OFFICE_ROSTER,
  type AuditArtifactSummary,
  type ClarificationQuestion,
  type DispatchAgentRole,
  type DispatchChatMessage,
  type DispatchMission,
  type DispatchPacketHandoff,
  type ExportArtifactItem,
  type MissionBlueprint,
} from './types';

function makeMsg(
  sender: DispatchChatMessage['sender'],
  text: string,
  cardType?: DispatchChatMessage['cardType']
): DispatchChatMessage {
  return {
    id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    sender,
    createdAt: new Date().toISOString(),
    text,
    cardType,
  };
}

function toBase64Utf8(text: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(text, 'utf8').toString('base64');
  }
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

import { integrityInput, integrityReport, integrityTextQuestion } from './integrityShield';

export function datasetPlan(order: DispatchMission['workOrder']) {
  const bp = order.blueprint;
  if (!bp?.needsDataset) return '';
  const sections = bp.exactSections.filter(s => s.targetWords > 0);
  const constraints = bp.briefConstraints;
  return [
    `Kế hoạch trước khi có dữ liệu · ${bp.targetWordCount} từ${bp.wordRange ? ` (${bp.wordRange.min}–${bp.wordRange.max})` : ''}`,
    bp.topicOptions?.join(' · '),
    sections.length ? 'Phân bổ số từ gợi ý:' : '',
    ...sections.map((s,i) => `Q${i+1}. ${s.title.replace(/^\d+\.\s*/, '')} · ${s.targetWords} từ${s.markWeight ? ` · ${s.markWeight} điểm` : ''}`),
    constraints.requiredVisualizationsCount ? `Biểu đồ tối thiểu: ${constraints.requiredVisualizationsCount}.` : '',
    constraints.forbidStatisticalTableScreenshots ? 'Tự lập bảng kết quả, không dùng ảnh chụp phần mềm.' : '',
    'Chưa ước lượng mô hình. Cần xác định nguồn dữ liệu, đơn vị quan sát và các biến trước khi phân tích.',
  ].filter(Boolean).join('\n');
}

export function createMissionFromInput(params: {
  prompt: string;
  uploadedFiles?: UploadedDispatchInputFile[];
  linkedOrderCode?: string;
  vaultSnapshot?: SecondBrainIndexSnapshot | null;
  pauseAfterOutline?: boolean;
  blueprint?: MissionBlueprint;
}): DispatchMission {
  const uploadedFiles = params.uploadedFiles || [];
  const workOrder = buildWorkOrderFromPromptAndFiles({
    prompt: params.prompt,
    uploadedFiles,
    linkedOrderCode: params.linkedOrderCode,
    vaultSnapshot: params.vaultSnapshot,
    pauseAfterOutline: params.pauseAfterOutline,
    blueprint: params.blueprint,
  });
  const readiness = evaluateDispatchReadiness(workOrder, params.vaultSnapshot);
  const nowIso = new Date().toISOString();
  const agents = createInitialAgentStates(
    workOrder.assignedRoster,
    workOrder.blueprint?.delegatedTickets
  );

  const messages: DispatchChatMessage[] = [
    makeMsg(
      'user',
      params.prompt.trim() ||
        `Đã gửi ${uploadedFiles.length} tài liệu: ${uploadedFiles.map((f) => f.name).join(', ')}`
    ),
  ];

  const bpIntro = workOrder.blueprint
    ? `\n• Đề tài chuẩn hóa: "${workOrder.blueprint.academicTitle}"${
        workOrder.blueprint.chosenTopicArea
          ? `\n• Chủ đề đã chọn: ${workOrder.blueprint.chosenTopicArea}`
          : ''
      }\n• Kế hoạch chiến lược: ${workOrder.blueprint.rationaleSummary}`
    : '';

  if (!readiness.ready) {
    agents.chief_dispatcher = {
      ...agents.chief_dispatcher,
      status: 'waiting_user',
      progressPct: 45,
      speechBubble: `Cần xác nhận ${readiness.questions.length} thông tin trước khi điều động`,
      lastActionSummary: readiness.blockingReasons.join(' · '),
      logs: [
        `Đã phân tích đề bài: ${workOrder.title}`,
        `Phát hiện thiếu thông tin đầu vào: ${readiness.blockingReasons.join('; ')}`,
      ],
    };
    messages.push(
      makeMsg(
        'chief_dispatcher',
        `${readiness.knowledgeCoverage.summary}${bpIntro}\n${datasetPlan(workOrder)}\n\nTrước khi phát lệnh cho nhân sự vào bàn làm việc, vui lòng xác nhận nhanh ${readiness.questions.length} điểm sau:`,
        'clarification_gate'
      )
    );
  } else {
    agents.chief_dispatcher = {
      ...agents.chief_dispatcher,
      status: 'idle',
      progressPct: 30,
      speechBubble: `Đội hình ${workOrder.assignedRoster.length} nhân sự đã nhận phiếu việc!`,
      lastActionSummary: `Chế độ: ${workOrder.playbookId}`,
      logs: [
        `Đã phân tích đề bài: ${workOrder.title}`,
        `Phân bổ phiếu việc (ticket) cho ${workOrder.assignedRoster.length} phòng ban.`,
      ],
    };
    messages.push(
      makeMsg(
        'chief_dispatcher',
        `Hồ sơ đã được phân tách chi tiết!${bpIntro}\n\nĐội hình đề xuất gồm ${workOrder.assignedRoster.length} nhân sự (${workOrder.assignedRoster.map((r) => OFFICE_ROSTER[r].shortTitle).join(' → ')}). Bấm vào từng nhân viên trên Văn phòng 3D để xem phiếu giao việc chi tiết, hoặc bấm "Phê duyệt & Bắt đầu chạy" để khởi động.`,
        'work_order_plan'
      )
    );
  }

  return {
    id: `ms_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: workOrder.title,
    createdAt: nowIso,
    updatedAt: nowIso,
    status: readiness.ready ? 'ready_to_dispatch' : 'awaiting_clarification',
    workOrder,
    readiness,
    agents,
    activeHandoffs: [],
    blackboard: {
      uploadedFiles,
      contextFiles: [],
      obsidianContextBlock: '',
      matchedNotes: workOrder.knowledgeMatches,
      exports: [],
    },
    messages,
    nextWaveIndex: 0,
  };
}

/**
 * Cognitive async entrypoint: Chief Dispatcher reads the FULL uploaded brief PDF/DOCX
 * via its assigned reasoning model (with smart deterministic fallback) to extract a
 * real academic title, quantitative data strategy, exact brief constraints, and
 * per-employee delegated task tickets BEFORE presenting the work order.
 */
export async function createMissionCognitively(params: {
  prompt: string;
  uploadedFiles?: UploadedDispatchInputFile[];
  linkedOrderCode?: string;
  vaultSnapshot?: SecondBrainIndexSnapshot | null;
  pauseAfterOutline?: boolean;
  callAi?: (args: {
    systemPrompt: string;
    userPrompt: string;
    maxOutputTokens?: number;
  }) => Promise<string>;
}): Promise<DispatchMission> {
  const uploadedFiles = params.uploadedFiles || [];
  const prelimOrder = buildWorkOrderFromPromptAndFiles({
    prompt: params.prompt,
    uploadedFiles,
    linkedOrderCode: params.linkedOrderCode,
    vaultSnapshot: params.vaultSnapshot,
  });

  // Never submit competing deliverables or unreviewed image rubrics to the model.
  if (
    prelimOrder.intakeQuestions?.some(q => q.field === 'deliverableId') ||
    prelimOrder.playbookId === 'express_format' ||
    prelimOrder.playbookId === 'integrity_shield'
  ) {
    return createMissionFromInput(params);
  }

  const blueprint = await analyzeBriefCognitively({
    prompt: params.prompt,
    uploadedFiles,
    vaultSnapshot: params.vaultSnapshot,
    callAi: prelimOrder.intakeQuestions?.some(q => q.field === 'rubricText') ? undefined : params.callAi && (a=>params.callAi!({...a,userPrompt:a.userPrompt+officeHint(params.vaultSnapshot,'chief_dispatcher','intake')})),
  });

  return createMissionFromInput({
    ...params,
    blueprint,
  });
}

export function resolveMissionClarifications(
  mission: DispatchMission,
  answers: Partial<Record<ClarificationQuestion['field'], string>>,
  vaultSnapshot?: SecondBrainIndexSnapshot | null,
  csv?: UploadedDispatchInputFile
): DispatchMission {
  let clarified = clarifyIntake(mission, answers);
  if (csv) {
    const rows = csv.textContent.trim().split(/\r?\n/);
    if (mission.status !== 'awaiting_clarification' || !mission.readiness.questions.some(q => q.field === 'dataset') ||
        !/\.csv$/i.test(csv.name) || rows.length < 2 || !/[,;]/.test(rows[0]) || !rows.slice(1).some(r => /[,;]/.test(r) && /\d/.test(r))) {
      throw new Error('CSV cần hàng tiêu đề và ít nhất một dòng dữ liệu số, phân cách bằng dấu phẩy hoặc chấm phẩy.');
    }
    clarified = { prompt: clarified?.prompt ?? mission.workOrder.rawPrompt,
      uploadedFiles: [...(clarified?.uploadedFiles ?? mission.blackboard.uploadedFiles), csv] };
  }
  if (!clarified && answers.researchTopic?.trim() && mission.workOrder.blueprint?.topicOptions?.length) {
    clarified = { prompt: mission.workOrder.rawPrompt, uploadedFiles: mission.blackboard.uploadedFiles };
  }
  let base = mission.workOrder;
  if (clarified) {
    const blueprint = buildDeterministicBlueprint(clarified);
    const topic = answers.researchTopic?.trim();
    if (topic && blueprint.topicOptions?.length) {
      blueprint.academicTitle = blueprint.narrowedTopic = blueprint.chosenTopicArea = topic;
      blueprint.scholarlySearchQueries = [topic];
      blueprint.delegatedTickets = buildDelegatedTicketsFromBlueprint(blueprint);
    }
    base = buildWorkOrderFromPromptAndFiles({
      ...clarified, blueprint, vaultSnapshot,
      linkedOrderCode: base.linkedOrderCode, pauseAfterOutline: base.pauseAfterOutline,
    });
    base.knowledgeConfirmedByUser = mission.workOrder.knowledgeConfirmedByUser;
  }
  if (base.playbookId === 'integrity_shield' && answers.integrityText?.trim()) {
    const textContent = answers.integrityText.trim();
    const uploadedFiles = [...mission.blackboard.uploadedFiles.filter(f => f.id !== 'integrity-text'), {
      id: 'integrity-text', name: 'van-ban.txt', mimeType: 'text/plain', textContent, wordCount: textContent.split(/\s+/).length,
    }];
    if (integrityInput('', uploadedFiles, mission.blackboard.writerSession)) {
      clarified = {prompt: base.rawPrompt, uploadedFiles};
      base = {...base, intakeQuestions: base.intakeQuestions?.filter(q => q.field !== 'integrityText')};
    }
  }
  const nextOrder = applyClarificationAnswers(base, answers);
  nextOrder.id = mission.workOrder.id;
  const nextReadiness = evaluateDispatchReadiness(nextOrder, vaultSnapshot);
  const nextAgents = createInitialAgentStates(nextOrder.assignedRoster, nextOrder.blueprint?.delegatedTickets);

  const summaryParts = Object.entries(answers)
    .filter(([, v]) => Boolean(v && v.trim()))
    .map(([k, v]) => {
      if (k === 'deliverableId' && clarified) return `Đề đã chọn: ${mission.blackboard.uploadedFiles.find(f => f.id === v)?.name}. Tạo nhiệm vụ riêng cho các đề còn lại.`;
      if (k === 'integrityText') return 'Đã gửi văn bản để rà soát';
      if (k === 'rubricText') return 'Đã gửi nội dung ảnh để kiểm tra';
      return `${k}: ${v}`;
    });

  const nextMessages = [
    ...mission.messages,
    makeMsg('user', `Đã xác nhận thông số: ${summaryParts.join(' · ')}`),
    makeMsg(
      'chief_dispatcher',
      nextReadiness.ready
        ? `Cảm ơn bạn đã xác nhận! Đội hình ${nextOrder.assignedRoster.length} nhân sự đã vào vị trí (${nextOrder.assignedRoster.map((r) => OFFICE_ROSTER[r].shortTitle).join(' → ')}). Sẵn sàng khởi chạy.`
        : `Vẫn còn ${nextReadiness.questions.length} thông tin cần bổ sung trước khi điều động.`,
      nextReadiness.ready ? 'work_order_plan' : 'clarification_gate'
    ),
  ];

  nextAgents.chief_dispatcher = {
    ...nextAgents.chief_dispatcher,
    status: nextReadiness.ready ? 'idle' : 'waiting_user',
    progressPct: nextReadiness.ready ? 35 : 45,
    speechBubble: nextReadiness.ready
      ? `Sẵn sàng phát lệnh (${nextOrder.assignedRoster.length} nhân sự)`
      : 'Đang chờ bổ sung thông tin',
    lastActionSummary: 'Đã cập nhật thông số từ khách hàng',
    logs: [...mission.agents.chief_dispatcher.logs, `Cập nhật: ${summaryParts.join(', ')}`],
  };

  return {
    ...mission,
    updatedAt: new Date().toISOString(),
    status: nextReadiness.ready ? 'ready_to_dispatch' : 'awaiting_clarification',
    title: nextOrder.title,
    blackboard: { ...mission.blackboard, uploadedFiles: clarified?.uploadedFiles || mission.blackboard.uploadedFiles, matchedNotes: nextOrder.knowledgeMatches },
    workOrder: nextOrder,
    readiness: nextReadiness,
    agents: nextAgents,
    messages: nextMessages,
    nextWaveIndex: 0,
  };
}

export interface RunMissionPipelineOptions {
  api: DispatchApi;
  vaultSnapshot?: SecondBrainIndexSnapshot | null;
  onMissionUpdate?: (mission: DispatchMission) => void;
  dataDepsOverride?: Partial<DataSpecialistDeps>;
}

export async function runMissionPipeline(
  initialMission: DispatchMission,
  options: RunMissionPipelineOptions
): Promise<DispatchMission> {
  const {workOrder, blackboard} = initialMission;
  if (workOrder.playbookId === 'integrity_shield' && !integrityInput(workOrder.rawPrompt, blackboard.uploadedFiles, blackboard.writerSession)) {
    const order = {...workOrder, intakeQuestions: [integrityTextQuestion]};
    const pending: DispatchMission = {...initialMission, workOrder: order, readiness: evaluateDispatchReadiness(order), status: 'awaiting_clarification'};
    options.onMissionUpdate?.(pending);
    return pending;
  }
  if (!initialMission.readiness.ready || initialMission.status === 'awaiting_clarification') return initialMission;
  const { vaultSnapshot = null, onMissionUpdate, dataDepsOverride } = options;
  const api=withOfficeBrain(options.api,vaultSnapshot);

  // Deep-ish clone top-level mutable containers so React state updates cleanly
  let mission: DispatchMission = {
    ...initialMission,
    status: 'running',
    updatedAt: new Date().toISOString(),
    agents: { ...initialMission.agents },
    activeHandoffs: [],
    blackboard: {
      ...initialMission.blackboard,
      exports: [...initialMission.blackboard.exports],
    },
    messages: [...initialMission.messages],
  };

  let obsidianCitationsCache: string[] = [];

  const emit = () => {
    mission = { ...mission, updatedAt: new Date().toISOString() };
    onMissionUpdate?.(mission);
  };

  const setAgent = (
    role: DispatchAgentRole,
    patch: Partial<DispatchMission['agents'][DispatchAgentRole]>,
    appendLog?: string
  ) => {
    const prev = mission.agents[role];
    mission = {
      ...mission,
      agents: {
        ...mission.agents,
        [role]: {
          ...prev,
          ...patch,
          logs: appendLog ? [...prev.logs, appendLog] : prev.logs,
        },
      },
    };
    emit();
  };

  const pushMessage = (
    sender: DispatchChatMessage['sender'],
    text: string,
    cardType?: DispatchChatMessage['cardType']
  ) => {
    mission = {
      ...mission,
      messages: [...mission.messages, makeMsg(sender, text, cardType)],
    };
    emit();
  };

  const appendExports = (items: ExportArtifactItem[]) => {
    if (items.length === 0) return;
    mission = {
      ...mission,
      blackboard: {
        ...mission.blackboard,
        exports: [...mission.blackboard.exports, ...items],
      },
    };
    emit();
  };

  const recordManuscriptReview = async (
    session: WriterSession,
    source: 'writer_draft' | 'auditor_patch' | 'voice_editor',
    auditSummary?: AuditArtifactSummary
  ) => {
    const existingVersions = mission.blackboard.manuscriptVersions ?? [];
    const fingerprint = fingerprintSession(session);
    const latest = existingVersions.at(-1);
    const same = latest?.fingerprint === fingerprint;
    const previous = mission.blackboard.independentReview;
    const rubric = mission.workOrder.blueprint?.rubricCriteria?.filter(line=>line.trim()) ?? [];
    const reviewNeeded = source !== 'writer_draft' && rubric.length > 0 &&
      (!same || previous?.versionId!==latest.id || previous.coverageComplete===undefined);
    if (same && !reviewNeeded) return;
    const nowIso = new Date().toISOString();
    const version = same ? latest : createManuscriptVersion(
      session,
      source,
      existingVersions.length + 1,
      nowIso
    );
    const previousReview = mission.blackboard.independentReview;
    const review = await runIndependentReview({
      order: mission.workOrder,
      session,
      versionId: version.id,
      round: (previousReview?.round ?? 0) + 1,
      previousFindings: previousReview?.findings ?? [],
      now: () => nowIso,
      records: mission.blackboard.sourceBundle?.records ?? [],
      dataBundle: mission.blackboard.dataBundle,
      auditSummary,
      callReviewer: reviewNeeded ? args => api.callAi({...args, role:'rubric_auditor',
        maxOutputTokens: Math.min(8000, Math.max(2600, rubric.length * 260))}) : undefined,
    });
    mission = {
      ...mission,
      blackboard: {
        ...mission.blackboard,
        manuscriptVersions: same ? existingVersions : [...existingVersions, version],
        independentReview: review,
        reviewRounds: [...(mission.blackboard.reviewRounds ?? []), review],
      },
    };
    emit();
  };

  // Existing unstarted revisions may still list export before the optional editor.
  if (mission.nextWaveIndex === 0 && mission.workOrder.playbookId === 'surgical_revision' &&
      mission.workOrder.estimatedWaves.at(-1)?.includes('integrity_humanizer') &&
      mission.workOrder.estimatedWaves.some(wave => wave.includes('word_formatter'))) {
    mission.workOrder = { ...mission.workOrder, ...computeRosterAndWaves(mission.workOrder) };
  }
  const waves = mission.workOrder.estimatedWaves;
  let lastActiveRoles: DispatchAgentRole[] = ['chief_dispatcher'];

  emit();

  try {
    for (let wIdx = mission.nextWaveIndex; wIdx < waves.length; wIdx += 1) {
      const waveRoles = waves[wIdx];

      // Create animated packet handoffs into the 2D Virtual Office
      const handoffs: DispatchPacketHandoff[] = [];
      for (const targetRole of waveRoles) {
        const fromRole =
          lastActiveRoles.find((r) => r !== targetRole) || 'chief_dispatcher';
        if (fromRole !== targetRole) {
          handoffs.push({
            id: `ho_${wIdx}_${fromRole}_${targetRole}_${Date.now()}`,
            fromRole,
            toRole: targetRole,
            label: `Bàn giao sang ${OFFICE_ROSTER[targetRole].roomCode}`,
            createdAt: new Date().toISOString(),
          });
        }
      }
      mission = { ...mission, activeHandoffs: handoffs };
      emit();

      // Execute all roles in this wave concurrently via Promise.all
      await Promise.all(
        waveRoles.map(async (role) => {
          const startedAt = Date.now();
          const intake=officeHint(vaultSnapshot,role,'intake');
          const work=officeHint(vaultSnapshot,role,'work');
          const check=officeHint(vaultSnapshot,role,'check');
          if(intake && work && check) setAgent(role,{},`Obsidian · ${role} · 3/3`);
          const modelLabel = api.getRoleModelLabel?.(role);
          setAgent(
            role,
            {
              status: 'running',
              progressPct: 10,
              startedAt: new Date(startedAt).toISOString(),
              speechBubble: `Đang thực thi tại ${OFFICE_ROSTER[role].roomCode}...`,
              errorMsg: undefined,
              ...(modelLabel ? { assignedModelLabel: modelLabel } : {}),
            },
            `Bắt đầu đợt ${wIdx + 1}/${waves.length}${modelLabel ? ` (${modelLabel})` : ''}`
          );

          const onProgress = (pct: number, msg: string) => {
            setAgent(
              role,
              {
                status: 'running',
                progressPct: Math.min(99, Math.max(5, pct)),
                speechBubble: msg,
                lastActionSummary: msg,
              },
              msg
            );
          };

          if (role === 'chief_dispatcher') {
            onProgress(
              60,
              `Phát lệnh điều phối (${mission.workOrder.assignedRoster.length} nhân sự)...`
            );
            setAgent(
              role,
              {
                status: 'completed',
                progressPct: 100,
                completedAt: new Date().toISOString(),
                durationMs: Date.now() - startedAt,
                speechBubble: 'Đã giao phiếu việc cho các phòng ban!',
                lastActionSummary: `Điều phối ${waves.length} đợt xử lý`,
                artifactCount: 1,
              },
              'Hoàn tất phát lệnh điều phối'
            );
            return;
          }

          if (role === 'knowledge_curator') {
            const res = await runKnowledgeCurator(
              mission.workOrder,
              mission.blackboard,
              vaultSnapshot,
              onProgress
            );
            obsidianCitationsCache = res.verifiedCitations;
            mission = {
              ...mission,
              blackboard: {
                ...mission.blackboard,
                obsidianContextBlock: res.promptBlock,
                matchedNotes: res.matchedNotes,
              },
            };
            setAgent(
              role,
              {
                status: 'completed',
                progressPct: 100,
                completedAt: new Date().toISOString(),
                durationMs: Date.now() - startedAt,
                speechBubble: `Đã trích ${res.matchedNotes.length} ghi chú Obsidian!`,
                lastActionSummary: `${res.matchedNotes.length} ghi chú · ${res.verifiedCitations.length} nguồn xác thực`,
                artifactCount: res.matchedNotes.length,
              },
              `Nạp xong ${res.matchedNotes.length} ghi chú Obsidian`
            );
            return;
          }

          if (role === 'data_specialist') {
            const uploadedCsv = mission.blackboard.uploadedFiles.find((f) =>
              /\.csv$/i.test(f.name)
            );
            const dataBundle = await runDataSpecialist(
              mission.workOrder,
              {
                obsidianContext: mission.blackboard.obsidianContextBlock,
                briefText: [
                  mission.workOrder.rawPrompt,
                  ...mission.blackboard.uploadedFiles.filter(f => !/\.csv$/i.test(f.name)).map((f) => f.textContent),
                ].join('\n\n'),
                uploadedCsvText: uploadedCsv?.textContent,
                uploadedCsvFileName: uploadedCsv?.name,
              },
              {
                callAi: ({ systemPrompt, userPrompt }) =>
                  api.callAi({
                    systemPrompt,
                    userPrompt,
                    maxOutputTokens: 4500,
                    role: 'data_specialist',
                  }),
                onProgress,
                ...dataDepsOverride,
              }
            );
            mission = {
              ...mission,
              blackboard: {
                ...mission.blackboard,
                dataBundle,
              },
            };

            const dataExports: ExportArtifactItem[] = [];
            if (dataBundle.csvContent) {
              dataExports.push({
                id: `exp_csv_${Date.now()}`,
                label: dataBundle.mode === 'secondary_data'
                  ? `Dữ liệu thứ cấp (${dataBundle.sampleSize} dòng .CSV)`
                  : `Dữ liệu khảo sát (${dataBundle.sampleSize} phiếu .CSV)`,
                fileName: dataBundle.csvFileName,
                mimeType: 'text/csv',
                dataUrl: `data:text/csv;charset=utf-8;base64,${toBase64Utf8(
                  dataBundle.csvContent.startsWith('\uFEFF')
                    ? dataBundle.csvContent
                    : `\uFEFF${dataBundle.csvContent}`
                )}`,
                sizeBytes: new TextEncoder().encode(dataBundle.csvContent).byteLength,
                createdBy: 'data_specialist',
              });
            }
            if (dataBundle.zipBase64DataUrl && dataBundle.zipFileName) {
              dataExports.push({
                id: `exp_data_zip_${Date.now()}`,
                label: `Trọn bộ ${dataBundle.croppedAssets.length} ảnh bảng biểu + CSV (.ZIP)`,
                fileName: dataBundle.zipFileName,
                mimeType: 'application/zip',
                dataUrl: dataBundle.zipBase64DataUrl,
                sizeBytes: Math.floor((dataBundle.zipBase64DataUrl.length * 3) / 4),
                createdBy: 'data_specialist',
              });
            }
            appendExports(dataExports);

            setAgent(
              role,
              {
                status: 'completed',
                progressPct: 100,
                completedAt: new Date().toISOString(),
                durationMs: Date.now() - startedAt,
                speechBubble: `Xong Data Lab: ${dataBundle.croppedAssets.length} ảnh + CSV!`,
                lastActionSummary: dataBundle.summaryHeadline,
                artifactCount: dataBundle.croppedAssets.length + dataExports.length,
              },
              `Hoàn tất Data Lab: ${dataBundle.summaryHeadline}`
            );
            pushMessage(
              'data_specialist',
              `Đã chạy xong dữ liệu (${dataBundle.summaryHeadline}) và đồng bộ trực tiếp vào tab Khảo sát & Dữ liệu (Data Lab).`,
              'wave_handoff'
            );
            return;
          }

          if (role === 'source_hunter') {
            const sourceBundle = await runSourceHunterWorker(
              mission.workOrder,
              mission.blackboard,
              api,
              obsidianCitationsCache,
              onProgress
            );
            mission = {
              ...mission,
              blackboard: {
                ...mission.blackboard,
                sourceBundle,
              },
            };
            const usage = api.getRoleTokenUsage?.(role);
            setAgent(
              role,
              {
                status: 'completed',
                progressPct: 100,
                completedAt: new Date().toISOString(),
                durationMs: Date.now() - startedAt,
                speechBubble: `Chốt ${sourceBundle.sourceCount} nguồn có DOI!`,
                lastActionSummary: sourceBundle.summaryHeadline,
                artifactCount: sourceBundle.sourceCount,
                ...(usage ? { tokenUsage: usage } : {}),
              },
              sourceBundle.perplexityError
                ? `Đã săn ${sourceBundle.sourceCount} nguồn (Cảnh báo Perplexity: ${sourceBundle.perplexityError})`
                : `Đã săn xong ${sourceBundle.sourceCount} nguồn`
            );
            return;
          }

          if (role === 'outline_architect') {
            const sessionWithOutline = await runOutlineArchitectWorker(
              mission.workOrder,
              mission.blackboard,
              api,
              onProgress
            );
            mission = {
              ...mission,
              blackboard: {
                ...mission.blackboard,
                writerSession: sessionWithOutline,
                outlineSections: sessionWithOutline.outline,
              },
            };
            const usage = api.getRoleTokenUsage?.(role);
            setAgent(
              role,
              {
                status: 'completed',
                progressPct: 100,
                completedAt: new Date().toISOString(),
                durationMs: Date.now() - startedAt,
                speechBubble: `Đã chốt dàn ý ${sessionWithOutline.outline.length} chương mục!`,
                lastActionSummary: `${sessionWithOutline.outline.length} mục chuẩn phân bổ từ`,
                artifactCount: sessionWithOutline.outline.length,
                ...(usage ? { tokenUsage: usage } : {}),
              },
              `Dựng xong dàn ý ${sessionWithOutline.outline.length} mục`
            );
            return;
          }

          if (role === 'academic_writer') {
            const writtenSession = await runAcademicWriterWorker(
              mission.workOrder,
              mission.blackboard,
              api,
              onProgress
            );
            mission = {
              ...mission,
              blackboard: {
                ...mission.blackboard,
                writerSession: writtenSession,
                outlineSections: writtenSession.outline,
              },
            };
            await recordManuscriptReview(writtenSession, 'writer_draft');
            const usage = api.getRoleTokenUsage?.(role);
            setAgent(
              role,
              {
                status: 'completed',
                progressPct: 100,
                completedAt: new Date().toISOString(),
                durationMs: Date.now() - startedAt,
                speechBubble: `Hoàn tất toàn bộ ${writtenSession.outline.length} phần bài viết!`,
                lastActionSummary: `Đã viết ${writtenSession.outline.length} chương mục`,
                artifactCount: writtenSession.outline.length,
                ...(usage ? { tokenUsage: usage } : {}),
              },
              `Hoàn tất viết bài`
            );
            return;
          }

          if (role === 'rubric_auditor') {
            if (mission.blackboard.writerSession) {
              await recordManuscriptReview(mission.blackboard.writerSession, 'writer_draft');
            }
            const { session: auditedSession, summary, records } =
              await runRubricAuditorWorker(
                mission.workOrder,
                mission.blackboard,
                api,
                onProgress
              );
            mission = {
              ...mission,
              blackboard: {
                ...mission.blackboard,
                sourceBundle: mission.blackboard.sourceBundle ? { ...mission.blackboard.sourceBundle, records } : records.length ? {
                  formattedSourcesBlock: '', sourceCount: records.length, records,
                  obsidianCitationsUsed: [], perplexityUsed: false, summaryHeadline: 'Nguồn đối chiếu trong lượt rà soát',
                } : undefined,
                writerSession: auditedSession,
                outlineSections: auditedSession.outline,
                auditSummary: summary,
              },
            };
            await recordManuscriptReview(auditedSession, 'auditor_patch', summary);
            const checked = await repairAfterReview(mission.workOrder,mission.blackboard,api);
            mission = { ...mission, blackboard: { ...mission.blackboard, ...checked } };
            const afterReview = checked.auditSummary ?? summary;
            const usage = api.getRoleTokenUsage?.(role);
            setAgent(
              role,
              {
                status: 'completed',
                progressPct: 100,
                completedAt: new Date().toISOString(),
                durationMs: Date.now() - startedAt,
                speechBubble: deliveryStatus(mission).label,
                lastActionSummary: `${afterReview.wordCountActual.toLocaleString('vi-VN')}w · Vá ${afterReview.patchedCount}/${afterReview.totalIssuesFound}${afterReview.factAudit ? ` · Cite ${afterReview.factAudit.verifiedCitations}/${afterReview.factAudit.totalInTextCitations}` : ''}`,
                artifactCount: afterReview.notes.length,
                ...(usage ? { tokenUsage: usage } : {}),
              },
              `Hoàn tất thanh tra Rubric & Fact/Citation`
            );
            return;
          }

          if (role === 'integrity_humanizer') {
            const integrityResult = await runIntegrityHumanizerWorker(
              mission.workOrder,
              mission.blackboard,
              api,
              onProgress
            );
            const { updatedSession, ...integritySummary } = integrityResult;
            let refreshedAudit = mission.blackboard.auditSummary;
            if (updatedSession) {
              const records = mission.blackboard.sourceBundle?.records ?? [];
              const dataAudit = mission.blackboard.dataBundle
                ? auditDataClaims(updatedSession.outline, mission.blackboard.dataBundle)
                : undefined;
              const evidence = auditEvidence(updatedSession.outline, records, dataAudit, assignmentText(mission.workOrder,updatedSession));
              const factPassed = evidence.gatePassed;
              const unresolvedTotal = evidence.unresolvedClaims.length + evidence.unresolvedQualitativeClaims.length;
              const prevAudit = mission.blackboard.auditSummary;
              if (prevAudit) {
                const postNotes = prevAudit.notes.filter(note => !note.startsWith('Khuyến nghị, không chặn. Dung lượng:'));
                if (!factPassed) {
                  postNotes.push(
                    `Kiểm định lại sau Voice Editor: còn ${evidence.unverifiedCitations.length} trích dẫn chưa khớp / ${unresolvedTotal} câu số liệu hoặc định tính chưa có nguồn / ${dataAudit?.issues.length ?? 0} lệch bảng.`
                  );
                } else if (!evidence.totalInTextCitations) {
                  postNotes.push('Kiểm định lại bản cuối sau Voice Editor: chưa có trích dẫn để đối chiếu.');
                } else {
                  postNotes.push(
                    `Đã kiểm định lại bản cuối sau Voice Editor: ${evidence.verifiedCitations}/${evidence.totalInTextCitations} trích dẫn khớp.`
                  );
                }
                const final = reviewManuscript(mission.workOrder, updatedSession);
                const finalCourseSources = courseSources(updatedSession);
                const courseProblems = finalCourseSources.filter(source => source.status !== 'located');
                const finalCaseIssues = caseConsistency(updatedSession.outline, assignmentText(mission.workOrder, updatedSession));
                const finalEvidenceBlockers = [
                  ...courseProblems.map(source => `Course source ${source.status}: ${source.title}, Chapter ${source.chapter}, ${source.term} (${source.sectionId}).`),
                  ...finalCaseIssues.map(issue => `${issue.title}: ${issue.detail}`),
                ];
                // Recompute mutable checks; retain outstanding reviewer findings separately.
                const blockers = [...new Set([...(prevAudit.reviewerFindings ?? prevAudit.blockers ?? []), ...final.blockers, ...finalEvidenceBlockers,
                  ...(dataAudit?.issues ?? []).map(issue => issue.detail)])];
                if (final.advisory && !postNotes.includes(final.advisory)) postNotes.push(final.advisory);
                refreshedAudit = {
                  ...prevAudit,
                  review: final.review, blockers,
                  courseSources: finalCourseSources,
                  reviewerFindings: [...new Set([...(prevAudit.reviewerFindings ?? prevAudit.blockers ?? []), ...finalCaseIssues.map(issue => issue.title)])],
                  wordCountActual: final.wordCountActual, wordCountInRange: final.wordCountInRange,
                  passed: (prevAudit.reviewerFindings !== undefined || prevAudit.passed) && factPassed && !blockers.length,
                  factAudit: summarizeEvidenceAudit(
                    evidence,
                    records.length,
                    prevAudit.factAudit?.rewrittenSections ?? [],
                  ),
                  notes: postNotes,
                };
              }
            }
            mission = {
              ...mission,
              blackboard: {
                ...mission.blackboard,
                ...(updatedSession
                  ? {
                      writerSession: updatedSession,
                      outlineSections: updatedSession.outline,
                    }
                  : {}),
                ...(refreshedAudit ? { auditSummary: refreshedAudit } : {}),
                integritySummary,
                ...(mission.workOrder.playbookId === 'integrity_shield' ? {exports: [
                  ...mission.blackboard.exports.filter(e => e.id !== 'integrity-report'), integrityReport(integritySummary),
                ]} : {}),
              },
            };
            if (updatedSession) {
              await recordManuscriptReview(updatedSession, 'voice_editor', refreshedAudit);
            }
            const usage = api.getRoleTokenUsage?.(role);
            setAgent(
              role,
              {
                status: 'completed',
                progressPct: 100,
                completedAt: new Date().toISOString(),
                durationMs: Date.now() - startedAt,
                speechBubble:
                  integritySummary.plagiarismStatus === 'measured'
                    ? integritySummary.aiBeforePct !== undefined &&
                      integritySummary.aiBeforePct !== integritySummary.aiPercent
                      ? `AI ${integritySummary.aiBeforePct}% → ${integritySummary.aiPercent}% · Đạo văn ${integritySummary.plagiarismPercent}%`
                      : `AI ${integritySummary.aiPercent}% · Đạo văn ${integritySummary.plagiarismPercent}%`
                    : integritySummary.plagiarismStatus === 'error'
                      ? `AI ${integritySummary.aiPercent}% · Đạo văn: lỗi quét (chưa đo)`
                      : `AI ${integritySummary.aiPercent}% · Đạo văn: chưa đo`,
                lastActionSummary: integritySummary.summaryHeadline,
                artifactCount: integritySummary.hixEligibleParagraphs.length,
                ...(usage ? { tokenUsage: usage } : {}),
              },
              integritySummary.summaryHeadline
            );
            return;
          }

          if (role === 'word_formatter') {
            const formattedExports = await runWordFormatterWorker(
              mission.workOrder,
              mission.blackboard,
              api,
              onProgress
            );
            appendExports(formattedExports);
            setAgent(
              role,
              {
                status: 'completed',
                progressPct: 100,
                completedAt: new Date().toISOString(),
                durationMs: Date.now() - startedAt,
                speechBubble: `Đã chế bản & xuất ${formattedExports.length} tệp Word!`,
                lastActionSummary: formattedExports.map((e) => e.fileName).join(', '),
                artifactCount: formattedExports.length,
              },
              `Xuất ${formattedExports.length} tệp Word`
            );
            return;
          }

          if (role === 'slide_architect') {
            const { deck, exports: slideExports } = await runSlideArchitectWorker(
              mission.workOrder,
              mission.blackboard,
              api,
              onProgress
            );
            mission = {
              ...mission,
              blackboard: {
                ...mission.blackboard,
                slideDeck: deck,
              },
            };
            appendExports(slideExports);
            const usage = api.getRoleTokenUsage?.(role);
            setAgent(
              role,
              {
                status: 'completed',
                progressPct: 100,
                completedAt: new Date().toISOString(),
                durationMs: Date.now() - startedAt,
                speechBubble: `Xong bộ ${deck.slides.length} slide thuyết trình!`,
                lastActionSummary: `${deck.slides.length} slide + Speaker Notes`,
                artifactCount: deck.slides.length,
                ...(usage ? { tokenUsage: usage } : {}),
              },
              `Hoàn tất ${deck.slides.length} slide`
            );
          }
        })
      );

      lastActiveRoles = waveRoles;
      mission = { ...mission, nextWaveIndex: wIdx + 1, activeHandoffs: [] };

      // Optional checkpoint right after Outline Architect
      if (
        mission.workOrder.pauseAfterOutline &&
        waveRoles.includes('outline_architect') &&
        wIdx + 1 < waves.length
      ) {
        mission = {
          ...mission,
          status: 'awaiting_outline_approval',
        };
        pushMessage(
          'outline_architect',
          `Tôi đã dựng xong dàn ý gồm ${mission.blackboard.outlineSections?.length || 0} mục. Bạn kiểm tra nhanh các mục rồi bấm "Duyệt dàn ý & Giao Chấp bút" để đội viết bài triển khai nhé!`,
          'outline_checkpoint'
        );
        return mission;
      }
    }

    mission = {
      ...mission,
      status: 'completed',
      activeHandoffs: [],
    };
    pushMessage(
      'chief_dispatcher',
      deliveryStatus(mission).message,
      'delivery_desk'
    );
    return mission;
  } catch (err) {
    const errMsg =
      err instanceof Error ? err.message : 'Lỗi không xác định trong quá trình điều phối.';
    // Mark any currently-running agents as error
    const updatedAgents = { ...mission.agents };
    for (const key of Object.keys(updatedAgents) as DispatchAgentRole[]) {
      if (updatedAgents[key].status === 'running') {
        updatedAgents[key] = {
          ...updatedAgents[key],
          status: 'error',
          errorMsg: errMsg,
          speechBubble: `Gặp lỗi: ${errMsg.slice(0, 64)}`,
          logs: [...updatedAgents[key].logs, `LỖI: ${errMsg}`],
        };
      }
    }
    mission = {
      ...mission,
      status: 'error',
      agents: updatedAgents,
      activeHandoffs: [],
    };
    pushMessage(
      'chief_dispatcher',
      `Quá trình thực thi tạm dừng do gặp sự cố: ${errMsg}. Bạn có thể kiểm tra lại API Key hoặc bấm Chạy lại từ đợt đang dang dở.`
    );
    return mission;
  }
}
