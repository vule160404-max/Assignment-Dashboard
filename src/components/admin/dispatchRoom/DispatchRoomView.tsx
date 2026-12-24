import { deliveryStatus } from '../../../lib/dispatchRoom/manuscriptReview';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Brain,
  CheckCircle2,
  ClipboardList,
  Download,
  FileText,
  Layers,
  Paperclip,
  Plus,
  Presentation,
  Send,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import type { OrderRecord } from '../../../types/domain';
import {
  loadAiChatbotSettings,
  loadGlobalSkillLibrary,
  resolveEffectiveWriterConfig,
  saveAiChatbotSettings,
  syncServerAiKeysStatus,
} from '../../../lib/aiWriterClient';
import { readBriefDocument, type BriefImage } from '../../../lib/dispatchRoom/briefDocument';
import { countWords } from '../../../lib/wordHumanizer';
import {
  loadCachedSecondBrainIndex,
  resyncConnectedObsidianDirectory,
  pullSecondBrainIndexFromCloud,
  type VaultConnectionState,
} from '../../../lib/secondBrain/vaultConnector';
import type { SecondBrainIndexSnapshot } from '../../../lib/secondBrain/types';
import type {
  AiChatbotSettingsStore,
  AiProviderType,
  WriterSession,
} from '../writer/types';
import { WriterApiSettingsModal } from '../writer/WriterApiSettingsModal';
import { WriterSecondBrainModal } from '../writer/WriterSecondBrainModal';
import {
  createInitialAgentStates,
  type UploadedDispatchInputFile,
} from '../../../lib/dispatchRoom/chiefDispatcher';
import {
  createLiveDispatchApi,
  loadRoleModelRouting,
  saveRoleModelRouting,
} from '../../../lib/dispatchRoom/liveDispatchApi';
import {
  createMissionCognitively,
  createMissionFromInput,
  resolveMissionClarifications,
  runMissionPipeline,
} from '../../../lib/dispatchRoom/orchestrator';
import {
  loadLocalMissions,
  pullMissionsFromCloud,
  pushMissionsToCloud,
  saveLocalMissions,
} from '../../../lib/dispatchRoom/missionStore';
import { createSessionFromWorkOrder } from '../../../lib/dispatchRoom/specialistWorkers';
import {
  applyApprovedPendingRevision,
  createManuscriptVersion,
  fingerprintSession,
  runIndependentReview,
  runReviewRevisionLoop,
  splitParagraphs,
  type ReviewStoppedReason,
} from '../../../lib/dispatchRoom/independentReview';
import { sanitizeSurgicalReplacement } from '../../../lib/surgicalRevision';
import {
  OFFICE_ROLES_ORDERED,
  OFFICE_ROSTER,
  RECOMMENDED_ROLE_APIS,
  type ClarificationQuestion,
  type DispatchAgentRole,
  type DispatchMission,
  type ManuscriptVersionSource,
  type ReviewFinding,
  type RoleModelRoutingMap,
} from '../../../lib/dispatchRoom/types';
import {
  MISSION_STATUS_LABEL,
  type PipelineTargetTab,
} from '../../../lib/dispatchRoom/workspaceOverview';
import { VirtualOffice2DView } from './VirtualOffice2DView';
import { VirtualOffice3DView } from './VirtualOffice3DView';
import { RoleApiMatrixModal } from './RoleApiMatrixModal';
import {
  AgentRosterStrip,
  DispatchHeroHeader,
  MissionHistoryRail,
  MissionPipelineRail,
  WorkstationInspector,
  WorkspaceTabBar,
  type WorkspaceTabItem,
} from './DispatchWorkspaceChrome';
import {
  ClarificationGateCard,
  DeliveryDeskCard,
  OutlineCheckpointCard,
  WorkOrderApprovalCard,
} from './DispatchMessageCards';

interface DispatchRoomViewProps {
  orders: OrderRecord[];
  onOpenDataLab: () => void;
  onOpenAiWriter: () => void;
  onToast: (msg: string) => void;
}

type StageTab = PipelineTargetTab;

const QUICK_SCENARIOS = [
  {
    id: 'spss_crop',
    label: 'Chạy SPSS & Cắt ảnh bảng Data Lab',
    prompt:
      'Chạy SPSS hồi quy cho 120 phiếu về các nhân tố chất lượng dịch vụ SERVQUAL tác động đến sự hài lòng khách hàng, cắt ảnh các bảng thống kê từ Data Lab và xuất file CSV.',
  },
  {
    id: 'format_1',
    label: 'Format Word (1 nhân sự)',
    prompt:
      'Format chuẩn hóa file Word tiểu luận này theo chuẩn Đại học Kinh tế Quốc dân (NEU): lề A4, Times New Roman 13pt, mục lục tự động, đánh số trang La Mã & Ả Rập.',
  },
  {
    id: 'full_servqual',
    label: 'Viết bài Full + SPSS + Bảng biểu',
    prompt:
      'Viết tiểu luận tiếng Việt 2500 từ chuẩn APA về các nhân tố chất lượng dịch vụ SERVQUAL tác động đến sự hài lòng khách hàng kèm chạy dữ liệu khảo sát SPSS N = 150, chụp bảng biểu và xuất Word hoàn chỉnh.',
  },
  {
    id: 'slide_deck',
    label: 'Thiết kế Slide Bảo vệ 12 trang',
    prompt:
      'Thiết kế 12 slide thuyết trình bảo vệ đề tài nghiên cứu các nhân tố chất lượng dịch vụ SERVQUAL ảnh hưởng đến sự hài lòng khách hàng kèm kịch bản thuyết trình.',
  },
];

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      resolve(res.includes(',') ? res.slice(res.indexOf(',') + 1) : res);
    };
    reader.onerror = () => reject(new Error(`Không đọc được nhị phân tệp ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export function DispatchRoomView({
  orders,
  onOpenDataLab,
  onOpenAiWriter,
  onToast,
}: DispatchRoomViewProps) {
  const [missions, setMissions] = useState<DispatchMission[]>(() =>
    loadLocalMissions()
  );
  const [activeMissionId, setActiveMissionId] = useState<string>(
    () => loadLocalMissions()[0]?.id || ''
  );
  const [stageTab, setStageTab] = useState<StageTab>('office');
  const [officeViewMode, setOfficeViewMode] = useState<'3d' | '2d'>('3d');
  const [selectedRole, setSelectedRole] =
    useState<DispatchAgentRole>('chief_dispatcher');
  const [showHistoryRail, setShowHistoryRail] = useState(false);

  // Briefing Composer
  const [promptText, setPromptText] = useState('');
  const [linkedOrderCode, setLinkedOrderCode] = useState('');
  // Previews are local only; never include them in a mission or a model request.
  const previews = useRef(new Map<string, BriefImage[]>());
  const [pendingFiles, setPendingFiles] = useState<UploadedDispatchInputFile[]>([]);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [analyzingBrief, setAnalyzingBrief] = useState(false);
  const [runningMissionId, setRunningMissionId] = useState<string | null>(null);
  const [reviewBusyId, setReviewBusyId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const promptInputRef = useRef<HTMLTextAreaElement | null>(null);
  const feedRef = useRef<HTMLDivElement | null>(null);

  // Per-role API/Model routing
  const [roleRouting, setRoleRouting] = useState<RoleModelRoutingMap>(() =>
    loadRoleModelRouting()
  );
  const [showRoleMatrixModal, setShowRoleMatrixModal] = useState(false);

  // AI Settings & API Key Readiness
  const [aiSettings, setAiSettings] = useState<AiChatbotSettingsStore>(() =>
    loadAiChatbotSettings()
  );
  const [serverKeys, setServerKeys] = useState<Record<AiProviderType, boolean>>({
    perplexity: false,
    gemini: false,
    openai: false,
    anthropic: false,
    custom_openai: false,
  });
  const [keysLoaded, setKeysLoaded] = useState(false);
  const [showApiModal, setShowApiModal] = useState(false);

  // Obsidian Second Brain Vault
  const [vaultIndex, setVaultIndex] = useState<SecondBrainIndexSnapshot>(() =>
    loadCachedSecondBrainIndex()
  );
  const [vaultConnState, setVaultConnState] =
    useState<VaultConnectionState>('starter_only');
  const [showVaultModal, setShowVaultModal] = useState(false);
  const [distillingNote, setDistillingNote] = useState(false);

  const activeMission = useMemo(
    () => missions.find((m) => m.id === activeMissionId) || null,
    [missions, activeMissionId]
  );
  const activeMessageCount = activeMission?.messages.length ?? 0;

  useEffect(() => {
    const feed = feedRef.current;
    if (feed) feed.scrollTop = feed.scrollHeight;
  }, [activeMissionId, activeMessageCount]);

  useEffect(() => {
    const retained = new Set([...pendingFiles, ...missions.flatMap(m => m.blackboard.uploadedFiles)]
      .filter(f => f.requiresImageReview && !f.rubricConfirmed).map(f => f.id));
    for (const id of previews.current.keys()) {
      if (!retained.has(id)) previews.current.delete(id);
    }
  }, [missions, pendingFiles]);

  // Sync server AI keys + cloud Second Brain + cloud Missions on mount
  useEffect(() => {
    let alive = true;
    void (async () => {
      const [keyStatus, cloudVault, cloudMissions] = await Promise.all([
        syncServerAiKeysStatus().catch(() => null),
        pullSecondBrainIndexFromCloud().catch(() => null),
        pullMissionsFromCloud().catch(() => null),
      ]);
      if (!alive) return;
      if (keyStatus) setServerKeys(keyStatus);
      setKeysLoaded(true);
      if (cloudVault?.snapshot && cloudVault.snapshot.notes.length > 0) {
        setVaultIndex(cloudVault.snapshot);
        setVaultConnState('cloud_mirror');
      }
      if (cloudMissions && cloudMissions.length > 0) {
        setMissions((prev) => {
          const map = new Map<string, DispatchMission>();
          for (const m of cloudMissions) map.set(m.id, m);
          for (const m of prev) map.set(m.id, m);
          const merged = Array.from(map.values()).sort((a, b) =>
            b.updatedAt.localeCompare(a.updatedAt)
          );
          if (!activeMissionId && merged[0]) setActiveMissionId(merged[0].id);
          return merged;
        });
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Persist missions locally whenever updated
  useEffect(() => {
    saveLocalMissions(missions);
  }, [missions]);

  const effectiveConfig = useMemo(
    () => resolveEffectiveWriterConfig(aiSettings),
    [aiSettings]
  );
  const activeProvider = effectiveConfig.profile.provider;
  const activeProviderReady = Boolean(
    serverKeys[activeProvider] || effectiveConfig.profile.apiKey?.trim()
  );
  const anyProviderReady = useMemo(
    () =>
      Object.values(serverKeys).some(Boolean) ||
      Boolean(effectiveConfig.profile.apiKey?.trim()),
    [serverKeys, effectiveConfig.profile.apiKey]
  );

  const defaultIdleAgents = useMemo(
    () => createInitialAgentStates(OFFICE_ROLES_ORDERED),
    []
  );
  const currentAgents = activeMission?.agents || defaultIdleAgents;
  const currentHandoffs = activeMission?.activeHandoffs || [];
  const inspectedAgent = currentAgents[selectedRole];
  const inspectedSeat = OFFICE_ROSTER[selectedRole];
  const inspectedModelLabel = useMemo(
    () =>
      inspectedAgent.assignedModelLabel ||
      (roleRouting[selectedRole]
        ? `${roleRouting[selectedRole]!.provider.toUpperCase()} · ${roleRouting[selectedRole]!.model}`
        : RECOMMENDED_ROLE_APIS[selectedRole].requiresLlm
          ? `${activeProvider.toUpperCase()} · ${effectiveConfig.profile.model.replace(/^perplexity\//, '')}`
          : RECOMMENDED_ROLE_APIS[selectedRole].primaryModel),
    [
      inspectedAgent.assignedModelLabel,
      roleRouting,
      selectedRole,
      activeProvider,
      effectiveConfig.profile.model,
    ]
  );

  const upsertMission = (updated: DispatchMission, pushCloud = false) => {
    setMissions((prev) => {
      const exists = prev.some((m) => m.id === updated.id);
      const next = exists
        ? prev.map((m) => (m.id === updated.id ? updated : m))
        : [updated, ...prev];
      if (pushCloud) {
        void pushMissionsToCloud(next);
      }
      return next;
    });
  };

  const handleFileUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingFile(true);
    try {
      const parsed: UploadedDispatchInputFile[] = [];
      const batchImages = new Map<string, BriefImage[]>();
      for (const file of Array.from(files)) {
        const id = `uf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const { textContent, images, requiresImageReview, pageStarts } = /\.(csv|txt|md)$/i.test(file.name)
          ? { textContent: await file.text(), images: [] as BriefImage[], requiresImageReview: false, pageStarts: undefined }
          : await readBriefDocument(file);
        if (!textContent.trim() && !requiresImageReview) throw new Error(`Không đọc được nội dung ${file.name}. Hãy gửi tệp có văn bản.`);
        if (images.length) batchImages.set(id, images);
        const rawBase64 = /\.docx$/i.test(file.name) ? await readFileAsBase64(file) : undefined;
        parsed.push({
          id,
          requiresImageReview,
          name: file.name,
          mimeType: file.type || 'application/octet-stream',
          textContent,
          wordCount: countWords(textContent),
          rawBase64,
          ...(pageStarts ? { pageStarts } : {}),
        });
      }
      batchImages.forEach((images, id) => previews.current.set(id, images));
      setPendingFiles((prev) => [...prev, ...parsed]);
      onToast(`Đã nạp ${parsed.length} tài liệu vào hồ sơ giao việc.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Lỗi đọc tệp tải lên.');
    } finally {
      setUploadingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleCreateBrief = async () => {
    if (analyzingBrief || uploadingFile) return;
    if (!promptText.trim() && pendingFiles.length === 0) {
      onToast('Hãy nhập yêu cầu hoặc tải lên tài liệu đề bài trước.');
      return;
    }
    const orderObj = orders.find((o) => o.orderCode === linkedOrderCode);
    const enrichedPrompt = orderObj
      ? `${promptText.trim()}\n[Đơn hàng #${orderObj.orderCode} · Môn: ${orderObj.subject} · Đề tài: ${orderObj.topic} · Số từ: ${orderObj.wordCount} từ · Chuẩn: ${orderObj.citationStyle}]\n${orderObj.outlineAndInstructions || ''}`.trim()
      : promptText.trim();

    setAnalyzingBrief(true);
    try {
      const skills = loadGlobalSkillLibrary();
      const liveApi = createLiveDispatchApi(aiSettings, skills, undefined, {
        roleRouting,
        serverKeysConfigured: serverKeys,
      });

      const refreshed = await resyncConnectedObsidianDirectory(vaultIndex).catch(()=>null);
      if(refreshed?.snapshot) setVaultIndex(refreshed.snapshot);
      const mission = await createMissionCognitively({
        prompt: enrichedPrompt,
        uploadedFiles: pendingFiles,
        linkedOrderCode,
        vaultSnapshot: refreshed?.snapshot ?? vaultIndex,
        callAi: anyProviderReady
          ? ({ systemPrompt, userPrompt, maxOutputTokens }) =>
              liveApi.callAi({
                systemPrompt,
                userPrompt,
                maxOutputTokens,
                role: 'chief_dispatcher',
              })
          : undefined,
      });
      upsertMission(mission, true);
      setActiveMissionId(mission.id);
      setSelectedRole('chief_dispatcher');
      setStageTab('office');
      setPromptText('');
      setPendingFiles([]);
      onToast(
        !mission.readiness.ready
          ? 'Cần bổ sung thông tin trước khi điều phối.'
          : mission.workOrder.blueprint?.analyzedByLlm
          ? `Trưởng phòng đã đọc sâu đề bài và lập kế hoạch "${mission.title.slice(0, 48)}..."`
          : `Trưởng phòng đã phân tách xong hồ sơ "${mission.title.slice(0, 48)}..."`
      );
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Lỗi phân tích hồ sơ đề bài.'
      );
    } finally {
      setAnalyzingBrief(false);
    }
  };

  const handleClarificationSubmit = (
    answers: Partial<Record<ClarificationQuestion['field'], string>>, csv?: UploadedDispatchInputFile
  ) => {
    if (!activeMission) return;
    if (answers.knowledgeScope === 'wait_upload_materials') {
      onToast(
        'Đã tạm dừng theo yêu cầu. Bạn có thể bấm "Bộ não Obsidian" để đồng bộ thêm ghi chú hoặc tải thêm tài liệu.'
      );
      setShowVaultModal(true);
      return;
    }
    let updated: DispatchMission;
    try { updated = resolveMissionClarifications(activeMission, answers, vaultIndex, csv); }
    catch (error) { onToast(error instanceof Error ? error.message : 'Không thể cập nhật hồ sơ.'); return; }
    const missingReview = updated.readiness.questions.find(q =>
      q.field === 'rubricText' && activeMission.readiness.questions.some(old => old.id === q.id)
    );
    if (missingReview) {
      onToast(`Chưa đủ nội dung ảnh. ${missingReview.reason}`);
      return;
    }
    upsertMission(updated, true);
    onToast(updated.readiness.ready ? 'Đã cập nhật hồ sơ và đội hình điều phối.' : 'Vẫn cần bổ sung thông tin. Kiểm tra các câu hỏi bên dưới.');
  };

  const handleExecuteMission = async (missionToRun: DispatchMission) => {
    if (runningMissionId || !missionToRun.readiness.ready) return;
    const needsLlm =
      missionToRun.workOrder.playbookId !== 'express_format' &&
      missionToRun.workOrder.playbookId !== 'integrity_shield' &&
      !(
        missionToRun.workOrder.playbookId === 'express_data' &&
        missionToRun.workOrder.dataSpec.mode === 'spss_quantitative'
      );

    if (needsLlm && !anyProviderReady) {
      onToast(
        `Chưa có API Key AI cho nhà cung cấp "${activeProvider}". Vui lòng mở "Cấu hình API Key" để thêm key trước khi chạy đội ngũ viết bài / Google Form AI.`
      );
      setShowApiModal(true);
      return;
    }

    setRunningMissionId(missionToRun.id);
    setStageTab('office');
    try {
      const skills = loadGlobalSkillLibrary();
      const api = createLiveDispatchApi(aiSettings, skills, undefined, {
        roleRouting,
        serverKeysConfigured: serverKeys,
      });
      const finished = await runMissionPipeline(missionToRun, {
        api,
        vaultSnapshot: vaultIndex,
        onMissionUpdate: (snap) => {
          upsertMission(snap, false);
          const activeNow = OFFICE_ROLES_ORDERED.find(
            (r) => snap.agents[r].status === 'running'
          );
          if (activeNow) setSelectedRole(activeNow);
        },
      });
      upsertMission(finished, true);
      if (finished.status === 'completed') {
        onToast(deliveryStatus(finished).message);
        if (finished.blackboard.dataBundle && !finished.blackboard.writerSession) {
          setStageTab('data');
        }
      } else if (finished.status === 'awaiting_outline_approval') {
        onToast('Kiến trúc sư đã hoàn tất Dàn ý — mời bạn duyệt để tiếp tục.');
      }
    } finally {
      setRunningMissionId(null);
    }
  };

  const handleIndependentReview = async (missionToReview?: DispatchMission) => {
    const target = missionToReview ?? activeMission;
    const session = target?.blackboard.writerSession;
    if (!target || !session) {
      onToast('Chưa có bản thảo để phản biện độc lập.');
      return;
    }
    if (reviewBusyId) return;
    setReviewBusyId(target.id);
    try {
      const skills = loadGlobalSkillLibrary();
      const liveApi = anyProviderReady
        ? createLiveDispatchApi(aiSettings, skills, undefined, {
            roleRouting,
            serverKeysConfigured: serverKeys,
          })
        : null;
      const existingVersions = [...(target.blackboard.manuscriptVersions ?? [])];
      const currentFingerprint = fingerprintSession(session);
      let versions = existingVersions;
      let currentVersion = existingVersions.find(
        (version) => version.fingerprint === currentFingerprint
      );
      if (!currentVersion) {
        const source: ManuscriptVersionSource =
          existingVersions.length > 0 ? 'author_revision' : 'writer_draft';
        currentVersion = createManuscriptVersion(
          session,
          source,
          existingVersions.length + 1,
          new Date().toISOString()
        );
        versions = [...existingVersions, currentVersion];
      }
      const previousReview = target.blackboard.independentReview;
      const review = await runIndependentReview({
        order: target.workOrder,
        session,
        versionId: currentVersion.id,
        round: (previousReview?.round ?? 0) + 1,
        previousFindings: previousReview?.findings ?? [],
        records: target.blackboard.sourceBundle?.records ?? [],
        dataBundle: target.blackboard.dataBundle,
        auditSummary: target.blackboard.auditSummary,
        callReviewer: liveApi
          ? ({ systemPrompt, userPrompt }) =>
              liveApi.callAi({
                systemPrompt,
                userPrompt,
                maxOutputTokens: 2600,
                role: 'rubric_auditor',
              })
          : undefined,
      });
      const updated: DispatchMission = {
        ...target,
        updatedAt: new Date().toISOString(),
        blackboard: {
          ...target.blackboard,
          manuscriptVersions: versions,
          independentReview: review,
          reviewRounds: [...(target.blackboard.reviewRounds ?? []), review],
        },
      };
      upsertMission(updated, true);
      onToast(
        `Phản biện độc lập: ${review.openCritical} nghiêm trọng, ${review.openMajor} lớn, ${review.openMinor} nhỏ đang mở.`
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể chạy phản biện độc lập.');
    } finally {
      setReviewBusyId(null);
    }
  };

  const handleAutoRevision = async (missionToRevise?: DispatchMission) => {
    const target = missionToRevise ?? activeMission;
    const session = target?.blackboard.writerSession;
    if (!target || !session) {
      onToast('Chưa có bản thảo để sửa.');
      return;
    }
    if (!target.blackboard.independentReview) {
      onToast('Hãy chạy phản biện độc lập trước khi sửa theo phiếu.');
      return;
    }
    if (!anyProviderReady) {
      onToast('Cần API Key AI cho vai trò phản biện để đề xuất bản sửa.');
      setShowApiModal(true);
      return;
    }
    if (reviewBusyId) return;
    setReviewBusyId(target.id);
    try {
      const skills = loadGlobalSkillLibrary();
      const liveApi = createLiveDispatchApi(aiSettings, skills, undefined, {
        roleRouting,
        serverKeysConfigured: serverKeys,
      });
      const existingVersions = [...(target.blackboard.manuscriptVersions ?? [])];
      const currentFingerprint = fingerprintSession(session);
      let versions = existingVersions;
      let currentVersion = existingVersions.find(
        (version) => version.fingerprint === currentFingerprint
      );
      if (!currentVersion) {
        const source: ManuscriptVersionSource =
          existingVersions.length > 0 ? 'author_revision' : 'writer_draft';
        currentVersion = createManuscriptVersion(
          session,
          source,
          existingVersions.length + 1,
          new Date().toISOString()
        );
        versions = [...existingVersions, currentVersion];
      }
      let proposals = 0;
      const callReviewer = ({ systemPrompt, userPrompt }: { systemPrompt: string; userPrompt: string }) =>
        liveApi.callAi({
          systemPrompt,
          userPrompt,
          maxOutputTokens: 2600,
          role: 'rubric_auditor',
        });
      const proposeFix = async (
        finding: ReviewFinding,
        currentSession: WriterSession
      ): Promise<string | null> => {
        if (proposals >= 3) return null;
        const section = currentSession.outline.find(
          (item) => item.id === finding.location.sectionId
        );
        const paragraphs = section ? splitParagraphs(section.content) : [];
        const paragraphIndex = finding.location.paragraphIndex;
        if (!section || !paragraphIndex || paragraphIndex < 1 || paragraphIndex > paragraphs.length) {
          return null;
        }
        const original = paragraphs[paragraphIndex - 1];
        proposals += 1;
        const raw = await liveApi.callAi({
          systemPrompt:
            'Bạn là người sửa đoạn văn theo phiếu phản biện độc lập. Chỉ trả về duy nhất đoạn văn hoàn chỉnh sau khi sửa, giữ nguyên ngôn ngữ, trích dẫn, số liệu và mức độ chắc chắn trừ khi phiếu yêu cầu thay đổi rõ ràng. Không bịa nguồn, số liệu hoặc tuyên bố mới.',
          userPrompt: `Tiêu chí: ${finding.criterion}\nVấn đề: ${finding.problem}\nVì sao mất điểm: ${finding.whyItLosesMarks}\nCách sửa: ${finding.fixInstruction}\nĐiều kiện đóng: ${finding.closureCondition}\n\nĐoạn hiện tại (đoạn ${paragraphIndex}, mục ${section.title}):\n${original}\n\nTrả về duy nhất đoạn văn hoàn chỉnh sau khi sửa.`,
          maxOutputTokens: 1400,
          role: 'rubric_auditor',
        });
        const cleaned = sanitizeSurgicalReplacement(raw, original, '', '').text.trim();
        return cleaned || null;
      };
      const result = await runReviewRevisionLoop({
        order: target.workOrder,
        session,
        versions,
        maxRounds: 2,
        previousFindings: target.blackboard.independentReview.findings,
        callReviewer,
        proposeFix,
        approveMajorChange: async () => false,
        records: target.blackboard.sourceBundle?.records ?? [],
        auditSummary: target.blackboard.auditSummary,
        dataBundle: target.blackboard.dataBundle,
        pendingRevisions: target.blackboard.pendingRevisions ?? [],
        approvals: target.blackboard.reviewApprovals ?? [],
        roundOffset: target.blackboard.independentReview.round,
      });
      const finalReview =
        result.review ?? result.rounds[result.rounds.length - 1] ?? target.blackboard.independentReview;
      const updated: DispatchMission = {
        ...target,
        updatedAt: new Date().toISOString(),
        blackboard: {
          ...target.blackboard,
          writerSession: result.session,
          outlineSections: result.session.outline,
          manuscriptVersions: result.versions,
          independentReview: finalReview,
          reviewRounds: [...(target.blackboard.reviewRounds ?? []), ...result.rounds],
          pendingRevisions: result.pendingRevisions,
          reviewApprovals: result.approvals,
        },
      };
      upsertMission(updated, true);
      const reasonLabel: Record<ReviewStoppedReason, string> = {
        all_closed: 'Đã đóng toàn bộ phiếu sửa.',
        budget_exhausted: 'Hết ngân sách vòng sửa.',
        no_progress: 'Hai vòng không tiến triển nên đã dừng.',
        awaiting_author_approval: 'Có thay đổi trọng yếu đang chờ tác giả duyệt.',
        no_fix_available: 'Không còn đề xuất sửa tự động khả dụng.',
      };
      onToast(
        `${reasonLabel[result.stoppedReason]}${result.rolledBack ? ' Đã giữ bản tốt nhất thay vì bản mới tệ hơn.' : ''}`
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể chạy sửa & kiểm tra lại.');
    } finally {
      setReviewBusyId(null);
    }
  };

  const handleApprovePending = async (findingId: string) => {
    const target = activeMission;
    const session = target?.blackboard.writerSession;
    const pending = target?.blackboard.pendingRevisions?.find(
      (item) => item.findingId === findingId
    );
    const finding = target?.blackboard.independentReview?.findings.find(
      (item) => item.id === findingId
    );
    if (!target || !session || !pending || !finding) {
      onToast('Không tìm thấy phiếu chờ duyệt.');
      return;
    }
    const existingVersions = target.blackboard.manuscriptVersions ?? [];
    const baseVersion = existingVersions.find(
      (version) => version.id === pending.baseVersionId
    );
    if (baseVersion && baseVersion.fingerprint !== fingerprintSession(session)) {
      onToast('Bản thảo đã thay đổi so với lúc đề xuất; hãy chạy lại phản biện để tạo đề xuất mới.');
      return;
    }
    try {
      const applied = applyApprovedPendingRevision({
        order: target.workOrder,
        session,
        versions: existingVersions,
        pending,
        pendingRevisions: target.blackboard.pendingRevisions,
        finding,
        now: () => new Date().toISOString(),
      });
      if (!applied.applied || !applied.version) {
        onToast(
          applied.reason === 'stale_approval'
            ? 'Phiên bản gốc đã thay đổi; cần tạo lại đề xuất trước khi duyệt.'
            : 'Không thể áp dụng thay đổi này.'
        );
        return;
      }
      const versions = [...existingVersions, applied.version];
      const pendingRevisions = applied.remainingPending ?? [];
      const approvals = applied.approval
        ? [...(target.blackboard.reviewApprovals ?? []), applied.approval]
        : (target.blackboard.reviewApprovals ?? []);
      const previousReview = target.blackboard.independentReview;
      const review = await runIndependentReview({
        order: target.workOrder,
        session: applied.session,
        versionId: applied.version.id,
        round: (previousReview?.round ?? 0) + 1,
        previousFindings: previousReview?.findings ?? [],
        records: target.blackboard.sourceBundle?.records ?? [],
        dataBundle: target.blackboard.dataBundle,
        auditSummary: target.blackboard.auditSummary,
      });
      const updated: DispatchMission = {
        ...target,
        updatedAt: new Date().toISOString(),
        blackboard: {
          ...target.blackboard,
          writerSession: applied.session,
          outlineSections: applied.session.outline,
          manuscriptVersions: versions,
          pendingRevisions,
          reviewApprovals: approvals,
          independentReview: review,
          reviewRounds: [...(target.blackboard.reviewRounds ?? []), review],
        },
      };
      upsertMission(updated, true);
      onToast('Đã duyệt và áp dụng thay đổi; đã tạo phiên bản mới và chạy lại kiểm tra máy.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể duyệt thay đổi.');
    }
  };

  const handleRejectPending = (findingId: string) => {
    const target = activeMission;
    const review = target?.blackboard.independentReview;
    if (!target || !review) return;
    const findings = review.findings.map((finding) =>
      finding.id === findingId && finding.status === 'open'
        ? { ...finding, status: 'dismissed_by_author' as const }
        : finding
    );
    const open = findings.filter((finding) => finding.status === 'open');
    const updatedReview = {
      ...review,
      findings,
      openCritical: open.filter((finding) => finding.severity === 'critical').length,
      openMajor: open.filter((finding) => finding.severity === 'major').length,
      openMinor: open.filter((finding) => finding.severity === 'minor').length,
    };
    const pendingRevisions = (target.blackboard.pendingRevisions ?? []).filter(
      (item) => item.findingId !== findingId
    );
    const updated: DispatchMission = {
      ...target,
      updatedAt: new Date().toISOString(),
      blackboard: {
        ...target.blackboard,
        independentReview: updatedReview,
        pendingRevisions,
      },
    };
    upsertMission(updated, true);
    onToast('Đã từ chối đề xuất; phiếu được đánh dấu tác giả bác bỏ.');
  };

  const handleNewMission = () => {
    setActiveMissionId('');
    setPromptText('');
    setPendingFiles([]);
    setStageTab('office');
    promptInputRef.current?.focus();
  };

  const handleSelectMission = (id: string) => {
    setActiveMissionId(id);
  };

  const handleDeleteMission = (id: string) => {
    setMissions((prev) => prev.filter((mission) => mission.id !== id));
    if (activeMissionId === id) setActiveMissionId('');
  };

  const handlePickScenario = (prompt: string) => {
    setPromptText(prompt);
    promptInputRef.current?.focus();
  };

  const handleSetOfficeViewMode = (mode: '3d' | '2d') => {
    setOfficeViewMode(mode);
    setStageTab('office');
  };

  const handleOpenPipelineTab = (tab: PipelineTargetTab) => {
    setStageTab(tab);
    if (typeof document === 'undefined') return;
    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document
      .getElementById('dispatch-workspace')
      ?.scrollIntoView({
        behavior: reduceMotion ? 'auto' : 'smooth',
        block: 'start',
      });
  };

  const dummyVaultSession: WriterSession = useMemo(() => {
    if (activeMission?.blackboard.writerSession) {
      return activeMission.blackboard.writerSession;
    }
    if (activeMission) {
      return createSessionFromWorkOrder(
        activeMission.workOrder,
        activeMission.blackboard
      );
    }
    const stub = createMissionFromInput({
      prompt: 'Quản lý kho tri thức Obsidian',
      vaultSnapshot: vaultIndex,
    });
    return createSessionFromWorkOrder(stub.workOrder, stub.blackboard);
  }, [activeMission, vaultIndex]);

  const workspaceTabs: WorkspaceTabItem[] = [
    {
      id: 'office',
      label: `Văn phòng ${officeViewMode.toUpperCase()}`,
      shortLabel: 'Văn phòng',
      icon: Users,
    },
    {
      id: 'data',
      label: 'Bảng biểu & CSV',
      shortLabel: 'Dữ liệu',
      icon: BarChart3,
      count: activeMission?.blackboard.dataBundle?.croppedAssets.length || 0,
    },
    {
      id: 'sources',
      label: 'Nguồn & Obsidian',
      shortLabel: 'Nguồn',
      icon: Brain,
      count: activeMission?.blackboard.matchedNotes.length || 0,
    },
    {
      id: 'draft',
      label: 'Dàn ý & Bản thảo',
      shortLabel: 'Bản thảo',
      icon: BookOpen,
      count: activeMission?.blackboard.outlineSections?.length || 0,
    },
    {
      id: 'exports',
      label: 'File xuất & Slide',
      shortLabel: 'Bàn giao',
      icon: Layers,
      count: activeMission?.blackboard.exports.length || 0,
    },
  ];

  return (
    <div className="dispatch-room space-y-4">
      <DispatchHeroHeader
        missions={missions}
        keysLoaded={keysLoaded}
        activeProvider={activeProvider}
        activeProviderReady={activeProviderReady}
        vaultNoteCount={vaultIndex.notes.length}
        officeViewMode={officeViewMode}
        historyOpen={showHistoryRail}
        quickScenarios={QUICK_SCENARIOS}
        onSetOfficeViewMode={handleSetOfficeViewMode}
        onOpenRoleMatrix={() => setShowRoleMatrixModal(true)}
        onToggleHistory={() => setShowHistoryRail((value) => !value)}
        onOpenVault={() => setShowVaultModal(true)}
        onOpenApi={() => setShowApiModal(true)}
        onPickScenario={handlePickScenario}
      />

      {activeMission && (
        <MissionPipelineRail
          mission={activeMission}
          activeTab={stageTab}
          running={runningMissionId === activeMission.id}
          reviewing={reviewBusyId === activeMission.id}
          onOpenTab={handleOpenPipelineTab}
        />
      )}

      <div
        id="dispatch-workspace"
        className="grid scroll-mt-24 grid-cols-1 items-start gap-4 xl:grid-cols-12"
      >
        {showHistoryRail && (
          <MissionHistoryRail
            missions={missions}
            activeMissionId={activeMissionId}
            onSelectMission={handleSelectMission}
            onDeleteMission={handleDeleteMission}
            onNewMission={handleNewMission}
          />
        )}

        {/* Chat with Chief Dispatcher & Briefing Composer */}
        <section
          className={`${
            showHistoryRail ? 'xl:col-span-4' : 'xl:col-span-5'
          } flex min-w-0 flex-col overflow-hidden rounded-3xl border border-[#D5E2F6] bg-white shadow-[0_18px_40px_-30px_rgba(10,22,46,0.45)]`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#E7EEF9] bg-gradient-to-r from-[#F8FBFF] to-white px-4 py-3.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="relative shrink-0">
                <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-gradient-to-br from-[#0B2559] to-[#12489B] text-xs font-bold text-white shadow-sm">
                  MQ
                </div>
                <span className="absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full border-2 border-white bg-emerald-500" />
              </div>
              <div className="min-w-0">
                <div className="truncate text-[13px] font-bold text-[#0B2559]">
                  Trưởng phòng Minh Quân (HQ-01)
                </div>
                <div className="truncate text-[10.5px] text-slate-500">
                  Nhận tài liệu · Kiểm tra Obsidian · Phân bổ nhân sự
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {activeMission && (
                <span className="hidden rounded-full border border-[#CFE0F7] bg-white px-2.5 py-1 text-[10px] font-bold text-[#12489B] sm:inline-flex">
                  {MISSION_STATUS_LABEL[activeMission.status]}
                </span>
              )}
              {activeMission && (
                <button
                  type="button"
                  onClick={handleNewMission}
                  className="btn-press inline-flex items-center gap-1 rounded-xl border border-[#D5E2F6] bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#12489B] hover:bg-[#F1F6FD]"
                >
                  <Plus className="h-3 w-3" />
                  <span>Việc mới</span>
                </button>
              )}
            </div>
          </div>

          <div
            ref={feedRef}
            className="dispatch-scroll max-h-[560px] min-h-[260px] space-y-4 overflow-y-auto bg-[linear-gradient(180deg,#F8FBFF_0%,#FFFFFF_100%)] p-4"
          >
            {!activeMission ? (
              <div className="space-y-4 rounded-2xl border border-dashed border-[#B6CCEC] bg-white/85 p-5 text-center sm:p-6">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EEF4FF] text-[#12489B]">
                  <Sparkles className="h-6 w-6" />
                </div>
                <div className="space-y-1">
                  <div className="text-sm font-bold text-[#0B2559]">
                    Giao tài liệu hoặc yêu cầu cho Trưởng phòng
                  </div>
                  <p className="mx-auto max-w-md text-xs leading-relaxed text-slate-500">
                    Gửi đề bài (.docx, .pdf, .csv, .txt) hoặc mô tả nhiệm vụ
                    bên dưới. Trưởng phòng sẽ đối chiếu kho Obsidian Second
                    Brain, hỏi xác nhận nếu thiếu thông số rồi điều động đúng
                    phòng ban trên bản đồ 2D/3D.
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-2 pt-1 text-left sm:grid-cols-3">
                  {[
                    {
                      step: '1',
                      title: 'Gửi đề & tài liệu',
                      detail: 'Kèm rubric, dữ liệu hoặc đơn hàng liên quan.',
                    },
                    {
                      step: '2',
                      title: 'Xác nhận chỗ thiếu',
                      detail:
                        'Trưởng phòng hỏi lại ngắn gọn trước khi giao việc.',
                    },
                    {
                      step: '3',
                      title: 'Theo dõi & bàn giao',
                      detail:
                        'Duyệt dàn ý, xem kiểm định và phản biện độc lập.',
                    },
                  ].map((item) => (
                    <div
                      key={item.step}
                      className="rounded-xl border border-[#E2EAF7] bg-[#F8FBFF] p-2.5"
                    >
                      <div className="flex items-center gap-1.5 text-[10.5px] font-bold text-[#0B2559]">
                        <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[#0B2559] text-[9px] text-white">
                          {item.step}
                        </span>
                        <span>{item.title}</span>
                      </div>
                      <p className="mt-1 text-[10.5px] leading-snug text-slate-500">
                        {item.detail}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              activeMission.messages.map((msg) => {
                const isUser = msg.sender === 'user';
                const seat =
                  msg.sender !== 'user' ? OFFICE_ROSTER[msg.sender] : null;
                const isLast = msg.id === activeMission.messages.at(-1)?.id;
                const isDeliveryCard = msg.cardType === 'delivery_desk';
                const showCard = Boolean(msg.cardType);
                const hasDedicatedCard =
                  msg.cardType === 'clarification_gate' ||
                  msg.cardType === 'work_order_plan' ||
                  msg.cardType === 'outline_checkpoint' ||
                  msg.cardType === 'delivery_desk';
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${
                      isUser ? 'items-end' : 'items-start'
                    }`}
                  >
                    {!isUser && seat && (
                      <div className="mb-1 flex items-center gap-1.5 px-1 text-[10.5px] font-bold text-slate-600">
                        <span
                          className="h-2 w-2 rounded-full ring-2 ring-white"
                          style={{ backgroundColor: seat.primaryColor }}
                        />
                        <span>
                          {seat.displayName} · {seat.shortTitle}
                        </span>
                      </div>
                    )}

                    {showCard ? (
                      <div className="w-full max-w-[96%] space-y-2.5 text-xs leading-relaxed text-slate-800">
                        {!isDeliveryCard && msg.text.trim() && (
                          <div className="rounded-2xl rounded-tl-md border border-[#D5E2F6] bg-white px-3.5 py-2.5 whitespace-pre-wrap text-slate-800 shadow-[0_10px_30px_-24px_rgba(10,22,46,0.35)]">
                            {msg.text}
                          </div>
                        )}

                        {msg.cardType === 'clarification_gate' &&
                          isLast &&
                          activeMission.status === 'awaiting_clarification' && (
                            <ClarificationGateCard
                              mission={activeMission}
                              images={previews.current.get(
                                activeMission.blackboard.uploadedFiles.find(
                                  (file) =>
                                    file.requiresImageReview &&
                                    !file.rubricConfirmed
                                )?.id || ''
                              )}
                              onSubmitAnswers={handleClarificationSubmit}
                            />
                          )}

                        {msg.cardType === 'work_order_plan' &&
                          activeMission.readiness.ready && (
                            <WorkOrderApprovalCard
                              mission={activeMission}
                              running={runningMissionId === activeMission.id}
                              onTogglePauseAfterOutline={(value) => {
                                upsertMission({
                                  ...activeMission,
                                  workOrder: {
                                    ...activeMission.workOrder,
                                    pauseAfterOutline: value,
                                  },
                                });
                              }}
                              onApproveAndRun={() =>
                                handleExecuteMission(activeMission)
                              }
                            />
                          )}

                        {msg.cardType === 'outline_checkpoint' && (
                          <OutlineCheckpointCard
                            mission={activeMission}
                            running={runningMissionId === activeMission.id}
                            onResumeAfterOutline={() =>
                              handleExecuteMission(activeMission)
                            }
                          />
                        )}

                        {msg.cardType === 'delivery_desk' && (
                          <DeliveryDeskCard
                            mission={activeMission}
                            onOpenDataLab={onOpenDataLab}
                            onOpenAiWriter={onOpenAiWriter}
                            onRunReview={() => void handleIndependentReview()}
                            onRunAutoRevision={() => void handleAutoRevision()}
                            onApprovePending={(findingId) =>
                              void handleApprovePending(findingId)
                            }
                            onRejectPending={handleRejectPending}
                            reviewBusy={reviewBusyId === activeMission.id}
                          />
                        )}

                        {!hasDedicatedCard && msg.text.trim() && (
                          <div className="rounded-2xl rounded-tl-md border border-[#D5E2F6] bg-white px-3.5 py-2.5 whitespace-pre-wrap text-slate-800 shadow-[0_10px_30px_-24px_rgba(10,22,46,0.35)]">
                            {msg.text}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div
                        className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap shadow-[0_10px_30px_-24px_rgba(10,22,46,0.35)] ${
                          isUser
                            ? 'rounded-br-md bg-gradient-to-br from-[#0B2559] to-[#12489B] text-white'
                            : 'rounded-tl-md border border-[#D5E2F6] bg-white text-slate-800'
                        }`}
                      >
                        {msg.text}
                      </div>
                    )}

                    {isLast &&
                      activeMission.workOrder.blueprint?.fallbackReason && (
                        <p className="mt-2 px-1 text-[11px] text-amber-900">
                          Phân tích theo quy tắc:{' '}
                          {activeMission.workOrder.blueprint.fallbackReason}
                        </p>
                      )}
                  </div>
                );
              })
            )}
          </div>

          {/* Briefing Input Composer */}
          <div className="space-y-2.5 border-t border-[#E7EEF9] bg-[#F8FBFF] p-3.5 sm:p-4">
            {orders.length > 0 && (
              <label className="flex items-center gap-2 rounded-xl border border-[#D5E2F6] bg-white px-3 py-1.5 focus-within:border-[#12489B] focus-within:ring-2 focus-within:ring-[#12489B]/10">
                <ClipboardList className="h-3.5 w-3.5 shrink-0 text-[#12489B]" />
                <span className="sr-only">Liên kết đơn hàng</span>
                <select
                  value={linkedOrderCode}
                  onChange={(e) => setLinkedOrderCode(e.target.value)}
                  className="w-full min-w-0 bg-transparent text-xs text-slate-700 focus:outline-none"
                >
                  <option value="">
                    -- Liên kết đơn hàng #ASG (Tùy chọn) --
                  </option>
                  {orders.slice(0, 30).map((o) => (
                    <option key={o.id} value={o.orderCode}>
                      #{o.orderCode} · {o.subject} ({o.wordCount}w)
                    </option>
                  ))}
                </select>
              </label>
            )}

            {pendingFiles.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {pendingFiles.map((f) => (
                  <span
                    key={f.id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#CFE0F7] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0B2559]"
                  >
                    <FileText className="h-3 w-3 text-[#12489B]" />
                    <span className="max-w-[160px] truncate">{f.name}</span>
                    <button
                      type="button"
                      aria-label={`Bỏ tệp ${f.name}`}
                      onClick={() =>
                        setPendingFiles((prev) =>
                          prev.filter((x) => x.id !== f.id)
                        )
                      }
                      className="text-slate-400 hover:text-rose-600"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div className="rounded-2xl border border-[#D5E2F6] bg-white shadow-[inset_0_1px_2px_rgba(10,22,46,0.03)] transition-shadow focus-within:border-[#12489B] focus-within:ring-2 focus-within:ring-[#12489B]/10">
              <textarea
                ref={promptInputRef}
                rows={3}
                value={promptText}
                onChange={(e) => setPromptText(e.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === 'Enter' &&
                    (event.ctrlKey || event.metaKey) &&
                    !analyzingBrief &&
                    !uploadingFile
                  ) {
                    event.preventDefault();
                    void handleCreateBrief();
                  }
                }}
                placeholder="Mô tả nhiệm vụ hoặc đính kèm đề. Nếu đề có tiêu chí trong ảnh, hãy đối chiếu và nhập lại khi được hỏi."
                className="w-full resize-none rounded-2xl border-0 bg-transparent px-3.5 py-2.5 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 pb-2.5">
                <div className="flex min-w-0 items-center gap-1.5">
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept=".docx,.pdf,.txt,.md,.csv"
                    className="hidden"
                    onChange={(e) => void handleFileUpload(e.target.files)}
                  />
                  <button
                    type="button"
                    disabled={uploadingFile || analyzingBrief}
                    onClick={() => fileInputRef.current?.click()}
                    className="btn-press inline-flex items-center gap-1.5 rounded-xl border border-[#D5E2F6] bg-[#F8FBFF] px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-[#EEF4FF] disabled:opacity-60"
                  >
                    <Paperclip className="h-3.5 w-3.5" />
                    <span>
                      {uploadingFile ? 'Đang đọc...' : 'Đính kèm tài liệu'}
                    </span>
                  </button>
                  <span className="hidden text-[10.5px] text-slate-400 md:inline">
                    .docx · .pdf · .csv · .txt · .md
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="hidden text-[10px] text-slate-400 sm:inline">
                    Ctrl/⌘ + Enter
                  </span>
                  <button
                    type="button"
                    disabled={analyzingBrief || uploadingFile}
                    onClick={() => void handleCreateBrief()}
                    className="btn-press inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#0B2559] to-[#12489B] px-4 py-2 text-xs font-bold text-white shadow-[0_6px_14px_-8px_rgba(18,72,155,0.8)] hover:opacity-95 disabled:opacity-60"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>
                      {analyzingBrief
                        ? 'Trưởng phòng đang đọc đề...'
                        : 'Gửi Trưởng phòng phân tích'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Right Column: Virtual Office + Workspace Panels */}
        <section
          className={`${
            showHistoryRail ? 'xl:col-span-5' : 'xl:col-span-7'
          } min-w-0 space-y-3`}
        >
          <WorkspaceTabBar
            tabs={workspaceTabs}
            activeTab={stageTab}
            onSelectTab={setStageTab}
          />

          {stageTab === 'office' && (
            <div
              role="tabpanel"
              id="dispatch-tabpanel-office"
              aria-labelledby="dispatch-tab-office"
              className="dispatch-tab-enter space-y-3"
            >
              {officeViewMode === '3d' ? (
                <VirtualOffice3DView
                  agents={currentAgents}
                  activeHandoffs={currentHandoffs}
                  selectedRole={selectedRole}
                  onSelectRole={setSelectedRole}
                  onFocusComposer={() => promptInputRef.current?.focus()}
                  activityFeed={
                    activeMission
                      ? OFFICE_ROLES_ORDERED.flatMap((role) =>
                          currentAgents[role].logs.map((ln, idx) => ({
                            id: `${role}_${idx}`,
                            role,
                            text: ln,
                            time: activeMission.updatedAt.slice(11, 19),
                          }))
                        )
                      : []
                  }
                />
              ) : (
                <VirtualOffice2DView
                  agents={currentAgents}
                  activeHandoffs={currentHandoffs}
                  selectedRole={selectedRole}
                  onSelectRole={setSelectedRole}
                />
              )}

              <AgentRosterStrip
                agents={currentAgents}
                selectedRole={selectedRole}
                onSelectRole={setSelectedRole}
              />

              <WorkstationInspector
                seat={inspectedSeat}
                agent={inspectedAgent}
                modelLabel={inspectedModelLabel}
                onOpenRoleMatrix={() => setShowRoleMatrixModal(true)}
              />
            </div>
          )}

          {stageTab === 'data' && (
            <div
              role="tabpanel"
              id="dispatch-tabpanel-data"
              aria-labelledby="dispatch-tab-data"
              className="dispatch-tab-enter space-y-4 rounded-2xl border border-[#D5E2F6] bg-white p-4 shadow-[0_10px_30px_-24px_rgba(10,22,46,0.35)]"
            >
              {!activeMission?.blackboard.dataBundle ? (
                <div className="flex flex-col items-center gap-2.5 py-10 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EEF4FF] text-[#12489B]">
                    <BarChart3 className="h-5 w-5" />
                  </div>
                  <div className="text-sm font-bold text-[#0B2559]">
                    Chưa có dữ liệu khảo sát/SPSS nào được chạy trong nhiệm vụ
                    này.
                  </div>
                  <p className="max-w-md text-xs leading-relaxed text-slate-500">
                    Khi Trưởng phòng giao việc cho Chuyên viên Dữ liệu, bảng
                    biểu, từ điển biến và tệp CSV sẽ xuất hiện tại đây.
                  </p>
                  <button
                    type="button"
                    onClick={onOpenDataLab}
                    className="btn-press mt-1 inline-flex items-center gap-1.5 rounded-xl border border-[#CFE0F7] bg-[#EEF4FF] px-3 py-1.5 text-xs font-bold text-[#12489B] hover:bg-[#E0ECFF]"
                  >
                    <BarChart3 className="h-3.5 w-3.5" />
                    <span>Mở Data Lab</span>
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E7EEF9] pb-3">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-[#EEF4FF] text-[#12489B]">
                        <BarChart3 className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold tracking-[0.12em] text-[#12489B] uppercase">
                          Bảng biểu &amp; dữ liệu
                        </div>
                        <div className="text-sm font-bold text-[#0B2559]">
                          {
                            activeMission.blackboard.dataBundle
                              .summaryHeadline
                          }
                        </div>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">
                          Toàn bộ ảnh bảng biểu dưới đây được cắt trực tiếp từ
                          Data Lab / Google Form và đã đồng bộ vào tab Khảo sát
                          &amp; Dữ liệu.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onOpenDataLab}
                      className="btn-press inline-flex items-center gap-1.5 rounded-xl bg-[#0B2559] px-3 py-2 text-xs font-bold text-white hover:bg-[#12489B]"
                    >
                      <BarChart3 className="h-3.5 w-3.5" />
                      <span>Xem trực tiếp trong Data Lab</span>
                    </button>
                  </div>

                  {activeMission.blackboard.dataBundle.secondaryData &&
                    (() => {
                      const secondary =
                        activeMission.blackboard.dataBundle!.secondaryData!;
                      return (
                        <details
                          open
                          className="space-y-2.5 rounded-2xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 text-xs"
                        >
                          <summary className="cursor-pointer font-bold text-[#0B2559]">
                            Dữ liệu thứ cấp: nguồn, từ điển biến (
                            {secondary.dictionary.length}), quyết định loại mẫu
                            ({secondary.exclusions.length}) &amp; tái lập
                          </summary>
                          <div className="rounded-xl border border-indigo-100 bg-white/80 px-3 py-2">
                            <span className="text-[10px] font-bold tracking-[0.1em] text-indigo-500 uppercase">
                              Nguồn dữ liệu
                            </span>
                            <p className="mt-0.5 text-slate-800">
                              <strong>Nguồn:</strong>{' '}
                              {secondary.source.description}
                            </p>
                          </div>
                          <div className="space-y-1.5">
                            <div className="text-[10.5px] font-bold tracking-[0.1em] text-indigo-600 uppercase">
                              Từ điển biến ({secondary.dictionary.length})
                            </div>
                            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                              {secondary.dictionary.map((variable) => (
                                <div
                                  key={variable.name}
                                  className="rounded-xl border border-indigo-100 bg-white/85 px-2.5 py-2"
                                >
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <code className="rounded-md bg-indigo-50 px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-indigo-800">
                                      {variable.name}
                                    </code>
                                    <span className="text-[11px] font-bold text-slate-800">
                                      {variable.label}
                                    </span>
                                  </div>
                                  <div className="mt-1 text-[10.5px] text-slate-500">
                                    {variable.type} · {variable.role}
                                    {variable.unit
                                      ? ` · ${variable.unit}`
                                      : ''}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                          <div className="space-y-1.5">
                            <div className="text-[10.5px] font-bold tracking-[0.1em] text-indigo-600 uppercase">
                              Quyết định loại mẫu (
                              {secondary.exclusions.length})
                            </div>
                            <ul className="space-y-1.5">
                              {secondary.exclusions.map((decision) => (
                                <li
                                  key={decision.id}
                                  className="rounded-xl border border-indigo-100 bg-white/85 px-2.5 py-2"
                                >
                                  <div className="font-bold text-slate-800">
                                    {decision.id}: {decision.rule}
                                  </div>
                                  <div className="text-[11px] text-slate-600">
                                    {decision.rationale} (−
                                    {decision.removedRows}, còn{' '}
                                    {decision.remainingRows})
                                  </div>
                                </li>
                              ))}
                            </ul>
                          </div>
                          <div className="space-y-1 rounded-xl border border-indigo-100 bg-white/85 px-3 py-2">
                            <div className="text-[10.5px] font-bold tracking-[0.1em] text-indigo-600 uppercase">
                              Tái lập
                            </div>
                            <p>
                              <strong>Tái lập:</strong> mã{' '}
                              <code className="rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[10.5px] text-indigo-800">
                                {secondary.fingerprint}
                              </code>{' '}
                              ·{' '}
                              {secondary.reproduction.matched
                                ? `khớp ${secondary.reproduction.checkedValues} giá trị trong sai số làm tròn`
                                : 'chưa khớp'}
                            </p>
                            <pre className="dispatch-scroll max-h-72 overflow-auto rounded-xl border border-indigo-100 bg-white p-2.5 font-mono text-[11px] whitespace-pre-wrap text-slate-700">
                              {secondary.markdownTablesBlock}
                            </pre>
                          </div>
                        </details>
                      );
                    })()}

                  <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                    {activeMission.blackboard.dataBundle.croppedAssets.map(
                      (asset) => (
                        <div
                          key={asset.id}
                          className="flex flex-col overflow-hidden rounded-2xl border border-[#E2EAF7] bg-[#F8FBFF] transition-shadow hover:shadow-[0_12px_26px_-20px_rgba(10,22,46,0.45)]"
                        >
                          {asset.dataUrl ? (
                            <div className="bg-white p-2">
                              <img
                                src={asset.dataUrl}
                                alt={asset.caption}
                                className="h-auto w-full rounded-xl border border-[#EEF3FB]"
                              />
                            </div>
                          ) : (
                            <div className="p-6 text-center text-xs text-slate-400">
                              Ảnh đã rút gọn khỏi cache — hãy chạy lại hoặc mở
                              Data Lab.
                            </div>
                          )}
                          <div className="flex items-center justify-between gap-2 p-2.5 text-[11px]">
                            <div className="min-w-0">
                              <span className="mr-1.5 font-mono font-bold text-[#12489B]">
                                [{asset.tag}]
                              </span>
                              <span className="font-semibold text-slate-800">
                                {asset.caption}
                              </span>
                            </div>
                            {asset.dataUrl && (
                              <a
                                href={asset.dataUrl}
                                download={asset.fileName}
                                className="btn-press inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#0B2559] px-2.5 py-1.5 font-bold text-white hover:bg-[#12489B]"
                              >
                                <Download className="h-3 w-3" /> PNG
                              </a>
                            )}
                          </div>
                        </div>
                      )
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {stageTab === 'sources' && (
            <div
              role="tabpanel"
              id="dispatch-tabpanel-sources"
              aria-labelledby="dispatch-tab-sources"
              className="dispatch-tab-enter space-y-4 rounded-2xl border border-[#D5E2F6] bg-white p-4 shadow-[0_10px_30px_-24px_rgba(10,22,46,0.35)]"
            >
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E7EEF9] pb-3">
                <div className="flex items-start gap-2.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-violet-50 text-violet-700">
                    <Brain className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="text-[10px] font-bold tracking-[0.12em] text-violet-600 uppercase">
                      Nguồn &amp; tri thức
                    </div>
                    <div className="text-sm font-bold text-[#0B2559]">
                      Hồ sơ nguồn học thuật &amp; Obsidian Second Brain
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 text-[10.5px] font-bold">
                  <span className="rounded-full border border-violet-200 bg-violet-50 px-2.5 py-1 text-violet-800">
                    {activeMission?.blackboard.matchedNotes.length || 0} ghi chú
                    khớp
                  </span>
                  {activeMission?.blackboard.sourceBundle && (
                    <span className="rounded-full border border-[#CFE0F7] bg-[#EEF4FF] px-2.5 py-1 text-[#12489B]">
                      {activeMission.blackboard.sourceBundle.sourceCount} nguồn
                      học thuật
                    </span>
                  )}
                </div>
              </div>

              <div>
                <div className="mb-2 text-xs font-bold text-purple-900">
                  Ghi chú tri thức Obsidian Second Brain đã khớp (
                  {activeMission?.blackboard.matchedNotes.length || 0})
                </div>
                {!activeMission ||
                activeMission.blackboard.matchedNotes.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-[#D5E2F6] bg-[#F8FBFF] px-3 py-4 text-xs text-slate-500">
                    Chưa có ghi chú chuyên ngành nào được nạp cho nhiệm vụ này.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {activeMission.blackboard.matchedNotes.map((n) => (
                      <div
                        key={n.noteId}
                        className="rounded-xl border border-purple-200/80 bg-purple-50/40 p-2.5 text-xs"
                      >
                        <div className="font-bold text-slate-900">
                          {n.title}
                        </div>
                        <div className="mt-0.5 font-mono text-[10.5px] text-purple-700">
                          {n.vaultPath} · score {n.score.toFixed(1)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="border-t border-[#E7EEF9] pt-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-[#0B2559]">
                    Hồ sơ nguồn học thuật (Perplexity + Crossref DOI)
                  </div>
                  {activeMission?.blackboard.sourceBundle
                    ?.summaryHeadline && (
                    <span className="text-[10.5px] font-semibold text-slate-500">
                      {activeMission.blackboard.sourceBundle.summaryHeadline}
                    </span>
                  )}
                </div>
                <pre className="dispatch-scroll max-h-96 overflow-y-auto rounded-2xl border border-[#E2EAF7] bg-[#F8FBFF] p-3.5 text-[11px] leading-relaxed whitespace-pre-wrap text-slate-700">
                  {activeMission?.blackboard.sourceBundle
                    ?.formattedSourcesBlock ||
                    'Chưa chạy bước Săn nguồn học thuật.'}
                </pre>
              </div>
            </div>
          )}

          {stageTab === 'draft' && (
            <div
              role="tabpanel"
              id="dispatch-tabpanel-draft"
              aria-labelledby="dispatch-tab-draft"
              className="dispatch-tab-enter space-y-3 rounded-2xl border border-[#D5E2F6] bg-white p-4 shadow-[0_10px_30px_-24px_rgba(10,22,46,0.35)]"
            >
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E7EEF9] pb-3">
                <div className="flex items-start gap-2.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-[#EEF4FF] text-[#12489B]">
                    <BookOpen className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="text-[10px] font-bold tracking-[0.12em] text-[#12489B] uppercase">
                      Dàn ý &amp; bản thảo
                    </div>
                    <div className="text-sm font-bold text-[#0B2559]">
                      Kiểm định kỹ thuật &amp; nội dung theo mục
                    </div>
                  </div>
                </div>
                {activeMission?.blackboard.auditSummary && (
                  <span
                    className={`rounded-full border px-2.5 py-1 text-[10.5px] font-bold ${
                      !deliveryStatus(activeMission).draft
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-amber-200 bg-amber-50 text-amber-900'
                    }`}
                  >
                    {deliveryStatus(activeMission).label}
                  </span>
                )}
              </div>

              {activeMission?.blackboard.auditSummary && (
                <div
                  className={`space-y-1.5 rounded-2xl border p-3.5 text-xs ${
                    !deliveryStatus(activeMission).draft
                      ? 'border-emerald-200 bg-emerald-50/70'
                      : 'border-amber-300 bg-amber-50/70'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold text-slate-900">
                    {!deliveryStatus(activeMission).draft ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 text-amber-600" />
                    )}
                    <span>Kết quả Thanh tra Rubric &amp; Fact/Citation:</span>
                  </div>
                  <div className="leading-relaxed text-slate-800">
                    Số từ:{' '}
                    {activeMission.blackboard.auditSummary.wordCountActual.toLocaleString(
                      'vi-VN'
                    )}{' '}
                    /{' '}
                    {activeMission.blackboard.auditSummary.wordCountTarget.toLocaleString(
                      'vi-VN'
                    )}
                    {activeMission.blackboard.auditSummary
                      .wordCountInRange === false
                      ? ' (ngoài khoảng mục tiêu)'
                      : ''}{' '}
                    · Đã vá {activeMission.blackboard.auditSummary.patchedCount}
                    /{activeMission.blackboard.auditSummary.totalIssuesFound} mục
                    {activeMission.blackboard.auditSummary.factAudit && (
                      <>
                        {' '}
                        · Trích dẫn khớp thư mục:{' '}
                        <strong>
                          {
                            activeMission.blackboard.auditSummary.factAudit
                              .verifiedCitations
                          }
                          /
                          {
                            activeMission.blackboard.auditSummary.factAudit
                              .totalInTextCitations
                          }
                        </strong>
                      </>
                    )}
                  </div>
                  {activeMission.blackboard.auditSummary.notes.length > 0 && (
                    <ul className="space-y-1 rounded-xl border border-white/70 bg-white/70 p-2.5">
                      {activeMission.blackboard.auditSummary.notes.map(
                        (note, index) => (
                          <li
                            key={index}
                            className="flex items-start gap-1.5 text-[11px] text-slate-700"
                          >
                            <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-slate-400" />
                            <span>{note}</span>
                          </li>
                        )
                      )}
                    </ul>
                  )}
                </div>
              )}

              {activeMission?.blackboard.integritySummary && (
                <div
                  className={`space-y-1.5 rounded-2xl border p-3.5 text-xs ${
                    activeMission.blackboard.integritySummary.passed !== false
                      ? 'border-sky-200 bg-sky-50/70'
                      : 'border-rose-200 bg-rose-50/70'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-slate-900">
                    <span className="inline-flex items-center gap-1.5">
                      <ShieldCheck className="h-4 w-4 text-sky-600" />
                      <span>Voice Editor &amp; Kiểm tra AI/Đạo văn cục bộ:</span>
                    </span>
                    <span className="font-mono text-[10.5px] font-semibold text-slate-600">
                      {activeMission.blackboard.integritySummary
                        .detectorEngine || 'ai-detector-v3'}
                    </span>
                  </div>
                  <div className="leading-relaxed text-slate-800">
                    AI:{' '}
                    <strong>
                      {activeMission.blackboard.integritySummary.aiBeforePct !==
                      undefined
                        ? `${activeMission.blackboard.integritySummary.aiBeforePct}% → ${activeMission.blackboard.integritySummary.aiPercent}%`
                        : `${activeMission.blackboard.integritySummary.aiPercent}%`}
                    </strong>{' '}
                    (
                    {activeMission.blackboard.integritySummary.roundsRun ?? 0}/
                    {activeMission.blackboard.integritySummary.maxRounds ?? 2}{' '}
                    vòng sửa) · Tương đồng:{' '}
                    <strong>
                      {activeMission.blackboard.integritySummary
                        .plagiarismStatus === 'measured' ||
                      (activeMission.blackboard.integritySummary
                        .plagiarismStatus === undefined &&
                        activeMission.blackboard.integritySummary
                          .plagiarismPercent !== undefined)
                        ? `${activeMission.blackboard.integritySummary.plagiarismPercent}%`
                        : activeMission.blackboard.integritySummary
                              .plagiarismStatus === 'error'
                          ? 'lỗi quét (chưa đo)'
                          : 'chưa đo'}
                    </strong>
                  </div>
                  {activeMission.blackboard.integritySummary.roundHistory &&
                    activeMission.blackboard.integritySummary.roundHistory
                      .length > 0 && (
                      <div className="rounded-xl border border-white/70 bg-white/70 px-2.5 py-2 font-mono text-[10.5px] leading-relaxed text-slate-600">
                        {activeMission.blackboard.integritySummary.roundHistory
                          .map(
                            (round) =>
                              `Vòng ${round.round}: ${round.aiBeforePct}%→${round.aiAfterPct}% (sửa ${round.rewrittenParagraphs}/${round.flaggedParagraphs} đoạn)`
                          )
                          .join(' | ')}
                      </div>
                    )}
                </div>
              )}

              {!activeMission?.blackboard.outlineSections?.length ? (
                <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-[#C9D9F0] bg-[#F8FBFF] px-4 py-10 text-center">
                  <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white text-[#12489B] shadow-sm">
                    <BookOpen className="h-5 w-5" />
                  </div>
                  <div className="text-sm font-bold text-[#0B2559]">
                    Chưa có dàn ý hoặc bản thảo nào trong nhiệm vụ này.
                  </div>
                  <p className="max-w-md text-xs leading-relaxed text-slate-500">
                    Dàn ý, bản thảo từng mục và kết quả kiểm định kỹ thuật sẽ
                    được hiển thị tại đây sau khi đội ngũ viết hoàn tất.
                  </p>
                </div>
              ) : (
                <div className="dispatch-scroll max-h-[540px] space-y-3 overflow-y-auto pr-1">
                  {activeMission.blackboard.outlineSections.map((sec) => {
                    const words = countWords(sec.content);
                    const pct =
                      sec.targetWords > 0
                        ? Math.min(
                            100,
                            Math.round((words / sec.targetWords) * 100)
                          )
                        : 0;
                    return (
                      <div
                        key={sec.id}
                        className="space-y-2 rounded-2xl border border-[#E2EAF7] bg-white p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-xs font-bold text-[#0B2559]">
                            {sec.title}
                          </h3>
                          <span
                            className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${
                              pct >= 80
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-[#D5E2F6] bg-[#F8FBFF] text-slate-600'
                            }`}
                          >
                            {words} / {sec.targetWords}w
                          </span>
                        </div>
                        {sec.targetWords > 0 && (
                          <div className="h-1.5 overflow-hidden rounded-full bg-[#EDF3FC]">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-[#12489B] to-[#3B82F6]"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        )}
                        {sec.content ? (
                          <div className="text-xs leading-relaxed whitespace-pre-wrap text-slate-700">
                            {sec.content}
                          </div>
                        ) : (
                          <div className="rounded-xl border border-dashed border-[#D5E2F6] bg-[#F8FBFF] px-3 py-2.5 text-[11px] text-slate-400 italic">
                            {sec.guidanceNotes || 'Chờ chấp bút...'}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {stageTab === 'exports' && (
            <div
              role="tabpanel"
              id="dispatch-tabpanel-exports"
              aria-labelledby="dispatch-tab-exports"
              className="dispatch-tab-enter space-y-4 rounded-2xl border border-[#D5E2F6] bg-white p-4 shadow-[0_10px_30px_-24px_rgba(10,22,46,0.35)]"
            >
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E7EEF9] pb-3">
                <div className="flex items-start gap-2.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-[#EEF4FF] text-[#12489B]">
                    <Layers className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="text-[10px] font-bold tracking-[0.12em] text-[#12489B] uppercase">
                      Bàn giao
                    </div>
                    <div className="text-sm font-bold text-[#0B2559]">
                      Tệp xuất, kiểm định &amp; phản biện độc lập
                    </div>
                  </div>
                </div>
                {activeMission && (
                  <span className="rounded-full border border-[#CFE0F7] bg-[#EEF4FF] px-2.5 py-1 text-[10.5px] font-bold text-[#12489B]">
                    {activeMission.blackboard.exports.length} tệp
                  </span>
                )}
              </div>

              {!activeMission ||
              (activeMission.blackboard.exports.length === 0 && !(activeMission.workOrder.playbookId === 'integrity_shield' && activeMission.blackboard.integritySummary)) ? (
                <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-[#C9D9F0] bg-[#F8FBFF] px-4 py-10 text-center">
                  <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white text-[#12489B] shadow-sm">
                    <Layers className="h-5 w-5" />
                  </div>
                  <div className="text-sm font-bold text-[#0B2559]">
                    Chưa có tệp bàn giao nào.
                  </div>
                  <p className="max-w-md text-xs leading-relaxed text-slate-500">
                    Hãy chạy nhiệm vụ để nhận file Word, CSV, ZIP ảnh hoặc
                    Slide.
                  </p>
                </div>
              ) : (
                <DeliveryDeskCard
                  mission={activeMission}
                  onOpenDataLab={onOpenDataLab}
                  onOpenAiWriter={onOpenAiWriter}
                  onRunReview={() => void handleIndependentReview()}
                  onRunAutoRevision={() => void handleAutoRevision()}
                  onApprovePending={(findingId) =>
                    void handleApprovePending(findingId)
                  }
                  onRejectPending={handleRejectPending}
                  reviewBusy={reviewBusyId === activeMission.id}
                />
              )}

              {activeMission?.blackboard.slideDeck && (
                <div className="space-y-2.5 border-t border-[#E7EEF9] pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#0B2559]">
                      <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-violet-50 text-violet-700">
                        <Presentation className="h-4 w-4" />
                      </span>
                      <span>
                        Xem trước{' '}
                        {activeMission.blackboard.slideDeck.slides.length}{' '}
                        Slide:{' '}
                        {activeMission.blackboard.slideDeck.deckTitle}
                      </span>
                    </div>
                    <span className="rounded-full border border-violet-200 bg-violet-50 px-2.5 py-1 text-[10.5px] font-bold text-violet-700">
                      {activeMission.blackboard.slideDeck.slides.length} slide
                    </span>
                  </div>
                  <div className="dispatch-scroll grid max-h-96 grid-cols-1 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2">
                    {activeMission.blackboard.slideDeck.slides.map((sl) => (
                      <div
                        key={sl.slideNumber}
                        className="space-y-1.5 rounded-2xl border border-violet-200/80 bg-gradient-to-br from-white to-violet-50/50 p-3 text-xs"
                      >
                        <div className="flex items-center justify-between text-[10px] font-bold tracking-wide text-violet-700 uppercase">
                          <span>Slide {sl.slideNumber}</span>
                          <span className="rounded-md bg-white/80 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-violet-600">
                            {sl.layout}
                          </span>
                        </div>
                        <div className="font-bold text-slate-900">
                          {sl.title}
                        </div>
                        <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-slate-700">
                          {sl.bullets.slice(0, 4).map((bullet, index) => (
                            <li key={index}>{bullet}</li>
                          ))}
                        </ul>
                        {sl.speakerNotes && (
                          <div className="rounded-xl border border-violet-100 bg-white/85 p-2 text-[10.5px] leading-relaxed text-slate-500">
                            <strong className="text-slate-600">
                              Ghi chú thuyết trình:
                            </strong>{' '}
                            {sl.speakerNotes}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Per-Role API & Model Routing Modal */}
      <RoleApiMatrixModal
        isOpen={showRoleMatrixModal}
        routing={roleRouting}
        serverKeysConfigured={serverKeys}
        activeDefaultProvider={activeProvider}
        activeDefaultModel={effectiveConfig.profile.model}
        onSaveRouting={(next) => {
          setRoleRouting(next);
          saveRoleModelRouting(next);
          onToast('Đã lưu cấu hình API/Model riêng cho từng chức vụ nhân viên!');
        }}
        onOpenApiKeysModal={() => {
          setShowRoleMatrixModal(false);
          setShowApiModal(true);
        }}
        onClose={() => setShowRoleMatrixModal(false)}
      />

      {/* API Settings Modal */}
      <WriterApiSettingsModal
        isOpen={showApiModal}
        settings={aiSettings}
        serverKeysConfigured={serverKeys}
        onUpdateServerKeysConfigured={setServerKeys}
        onSaveSettings={(next) => {
          setAiSettings(next);
          saveAiChatbotSettings(next);
        }}
        onClose={() => setShowApiModal(false)}
        onToast={onToast}
      />

      {/* Obsidian Second Brain Modal */}
      <WriterSecondBrainModal
        isOpen={showVaultModal}
        onClose={() => setShowVaultModal(false)}
        session={dummyVaultSession}
        indexSnapshot={vaultIndex}
        connectionState={vaultConnState}
        onIndexUpdated={(snap, st) => {
          setVaultIndex(snap);
          if (st) setVaultConnState(st);
        }}
        onUpdateSession={() => undefined}
        onDistillCurrentPaper={async () => {
          setDistillingNote(true);
          try {
            const api = createLiveDispatchApi(
              aiSettings,
              loadGlobalSkillLibrary()
            );
            return await api.distillNote(dummyVaultSession);
          } finally {
            setDistillingNote(false);
          }
        }}
        distilling={distillingNote}
        onToast={onToast}
      />
    </div>
  );
}
