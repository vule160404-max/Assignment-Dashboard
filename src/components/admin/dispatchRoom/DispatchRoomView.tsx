import { deliveryStatus } from '../../../lib/dispatchRoom/manuscriptReview';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Box,
  Brain,
  CheckCircle2,
  ClipboardList,
  Cpu,
  Download,
  FileText,
  History,
  KeyRound,
  Layers,
  Paperclip,
  Plus,
  Presentation,
  Send,
  Sparkles,
  Trash2,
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
import { VirtualOffice2DView } from './VirtualOffice2DView';
import { VirtualOffice3DView } from './VirtualOffice3DView';
import { RoleApiMatrixModal } from './RoleApiMatrixModal';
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

type StageTab = 'office' | 'data' | 'sources' | 'draft' | 'exports';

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

      const mission = await createMissionCognitively({
        prompt: enrichedPrompt,
        uploadedFiles: pendingFiles,
        linkedOrderCode,
        vaultSnapshot: vaultIndex,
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
      const pendingRevisions = (target.blackboard.pendingRevisions ?? []).filter(
        (item) => item.findingId !== findingId
      );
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

  return (
    <div className="space-y-4">
      {/* Top Command Header + API Key Readiness + Obsidian Status */}
      <section className="bg-white border border-zinc-200/90 rounded-2xl p-4 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-[#12489B] text-[11px] font-bold">
              <Box className="w-3.5 h-3.5" />
              <span>Phòng Điều Phối Học Thuật Đa Tác Tử · Văn phòng 3D / 2D</span>
            </div>
            <h1 className="text-lg font-bold text-[#0B2559]">
              Trung tâm Điều phối Trợ lý &amp; 10 Phòng ban Chuyên trách
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 2D / 3D Switcher (ClawExperts Style) */}
            <div className="inline-flex items-center p-0.5 rounded-full bg-slate-100 border border-zinc-200 text-xs font-bold">
              <button
                type="button"
                onClick={() => {
                  setOfficeViewMode('2d');
                  setStageTab('office');
                }}
                className={`px-3 py-1 rounded-full transition-colors ${
                  officeViewMode === '2d'
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                2D
              </button>
              <button
                type="button"
                onClick={() => {
                  setOfficeViewMode('3d');
                  setStageTab('office');
                }}
                className={`px-3 py-1 rounded-full transition-colors ${
                  officeViewMode === '3d'
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                3D
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowRoleMatrixModal(true)}
              className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-xs font-bold text-[#0B2559]"
            >
              <Cpu className="w-3.5 h-3.5 text-[#12489B]" />
              <span>API theo Chức vụ</span>
            </button>

            <button
              type="button"
              onClick={() => setShowHistoryRail((v) => !v)}
              className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-zinc-200 text-xs font-semibold text-slate-700"
            >
              <History className="w-3.5 h-3.5" />
              <span>Lịch sử ({missions.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setShowVaultModal(true)}
              className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-50 hover:bg-purple-100 border border-purple-200 text-xs font-bold text-purple-800"
            >
              <Brain className="w-3.5 h-3.5" />
              <span>Obsidian ({vaultIndex.notes.length} ghi chú)</span>
            </button>

            <button
              type="button"
              onClick={() => setShowApiModal(true)}
              className={`btn-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold ${
                activeProviderReady
                  ? 'bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-800'
                  : 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-900'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>
                {!keysLoaded
                  ? 'Đang kiểm tra API Key...'
                  : activeProviderReady
                    ? `API Ready: ${activeProvider.toUpperCase()}`
                    : `Thiếu API Key (${activeProvider.toUpperCase()})`}
              </span>
            </button>
          </div>
        </div>

        {/* Transparent API Key Status Notice when keys are missing */}
        {keysLoaded && !activeProviderReady && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Nhà cung cấp AI đang chọn (<strong>{activeProvider.toUpperCase()}</strong>) chưa có API Key trên máy chủ.
                Các tác vụ <strong>Format Word</strong> và <strong>SPSS + Cắt ảnh bảng Data Lab</strong> vẫn chạy bình thường, nhưng để chạy <strong>Săn nguồn / Viết bài / Google Form AI / Slide</strong> hãy nạp thêm API Key (Perplexity, Gemini, OpenAI hoặc Claude).
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowApiModal(true)}
              className="btn-press px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px]"
            >
              Nạp API Key ngay
            </button>
          </div>
        )}

        {/* Quick-Start Scenarios */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-zinc-500 mr-1">
            Mẫu giao việc nhanh:
          </span>
          {QUICK_SCENARIOS.map((sc) => (
            <button
              key={sc.id}
              type="button"
              onClick={() => setPromptText(sc.prompt)}
              className="px-2.5 py-1 rounded-full bg-slate-50 hover:bg-blue-50 border border-zinc-200 hover:border-blue-300 text-[11px] font-semibold text-slate-700 hover:text-[#0B2559] transition-colors"
            >
              {sc.label}
            </button>
          ))}
        </div>
      </section>

      {/* Main Split Command Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Optional Collapsible Mission History Sidebar */}
        {showHistoryRail && (
          <aside className="xl:col-span-3 bg-white border border-zinc-200/90 rounded-2xl p-3 space-y-2.5 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#0B2559]">
                Hồ sơ Nhiệm vụ ({missions.length})
              </span>
              <button
                type="button"
                onClick={() => {
                  setActiveMissionId('');
                  setPromptText('');
                  setPendingFiles([]);
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#0B2559] text-white text-[11px] font-bold"
              >
                <Plus className="w-3 h-3" /> Mới
              </button>
            </div>
            <div className="space-y-1.5 max-h-[540px] overflow-y-auto">
              {missions.length === 0 ? (
                <p className="text-xs text-zinc-400 py-4 text-center">
                  Chưa có nhiệm vụ nào.
                </p>
              ) : (
                missions.map((m) => (
                  <div
                    key={m.id}
                    className={`group rounded-xl border p-2.5 cursor-pointer transition-colors ${
                      m.id === activeMissionId
                        ? 'bg-blue-50/70 border-[#12489B]'
                        : 'bg-white border-zinc-200 hover:bg-slate-50'
                    }`}
                    onClick={() => setActiveMissionId(m.id)}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-xs font-bold text-slate-900 line-clamp-2">
                        {m.title}
                      </div>
                      <button
                        type="button"
                        aria-label="Xóa nhiệm vụ"
                        onClick={(e) => {
                          e.stopPropagation();
                          setMissions((prev) => prev.filter((x) => x.id !== m.id));
                          if (activeMissionId === m.id) setActiveMissionId('');
                        }}
                        className="opacity-0 group-hover:opacity-100 text-zinc-400 hover:text-rose-600 p-0.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10.5px] text-zinc-500">
                      <span>{m.workOrder.playbookId}</span>
                      <span className="font-semibold text-[#12489B]">{m.status === 'completed' ? deliveryStatus(m).label : m.status}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </aside>
        )}

        {/* Left/Center Column: Chat with Chief Dispatcher & File Uploader */}
        <section
          className={`${showHistoryRail ? 'xl:col-span-4' : 'xl:col-span-5'} bg-white border border-zinc-200/90 rounded-2xl shadow-2xs flex flex-col overflow-hidden`}
        >
          <div className="px-4 py-3 border-b border-zinc-100 bg-[#F8FAFC] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-full bg-[#0B2559] text-white flex items-center justify-center text-xs font-bold shrink-0">
                MQ
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900 truncate">
                  Trưởng phòng Minh Quân (HQ-01)
                </div>
                <div className="text-[10.5px] text-zinc-500 truncate">
                  Nhận tài liệu · Kiểm tra Obsidian · Phân bổ nhân sự
                </div>
              </div>
            </div>
            {activeMission && (
              <button
                type="button"
                onClick={() => {
                  setActiveMissionId('');
                  setPromptText('');
                  setPendingFiles([]);
                }}
                className="text-[11px] font-bold text-[#12489B] hover:underline shrink-0"
              >
                + Việc mới
              </button>
            )}
          </div>

          {/* Conversation Feed */}
          <div className="p-4 space-y-3 max-h-[520px] overflow-y-auto bg-slate-50/40">
            {!activeMission ? (
              <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-6 text-center space-y-2">
                <Sparkles className="w-7 h-7 text-[#12489B] mx-auto" />
                <div className="text-sm font-bold text-[#0B2559]">
                  Giao tài liệu hoặc yêu cầu cho Trưởng phòng
                </div>
                <p className="text-xs text-zinc-500 leading-relaxed">
                  Gửi đề bài (`.docx`, `.pdf`, `.csv`, `.txt`) hoặc mô tả nhiệm vụ bên dưới. Trưởng phòng sẽ đối chiếu kho Obsidian Second Brain, hỏi xác nhận nếu thiếu thông số rồi trực tiếp điều động đúng phòng ban trên bản đồ 2D.
                </p>
              </div>
            ) : (
              activeMission.messages.map((msg) => {
                const isUser = msg.sender === 'user';
                const seat =
                  msg.sender !== 'user' ? OFFICE_ROSTER[msg.sender] : null;
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    {!isUser && seat && (
                      <div className="text-[10.5px] font-bold text-slate-600 mb-1 flex items-center gap-1.5">
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: seat.primaryColor }}
                        />
                        <span>
                          {seat.displayName} · {seat.shortTitle}
                        </span>
                      </div>
                    )}
                    <div
                      className={`max-w-[94%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                        isUser
                          ? 'bg-[#0B2559] text-white'
                          : 'bg-white border border-zinc-200/90 text-slate-800 shadow-2xs'
                      }`}
                    >
                      <div className="whitespace-pre-wrap">{msg.cardType === 'delivery_desk' ? deliveryStatus(activeMission).message : msg.text}</div>

                      {msg.id === activeMission.messages.at(-1)?.id && activeMission.workOrder.blueprint?.fallbackReason && (
                        <p className="mt-2 text-xs text-amber-900">Phân tích theo quy tắc: {activeMission.workOrder.blueprint.fallbackReason}</p>
                      )}
                      {msg.cardType === 'clarification_gate' && msg.id === activeMission.messages.at(-1)?.id &&
                        activeMission.status === 'awaiting_clarification' && (
                          <ClarificationGateCard
                            mission={activeMission}
                            images={previews.current.get(activeMission.blackboard.uploadedFiles.find(f => f.requiresImageReview && !f.rubricConfirmed)?.id || '')}
                            onSubmitAnswers={handleClarificationSubmit}
                          />
                        )}

                      {msg.cardType === 'work_order_plan' && activeMission.readiness.ready && (
                        <WorkOrderApprovalCard
                          mission={activeMission}
                          running={runningMissionId === activeMission.id}
                          onTogglePauseAfterOutline={(val) => {
                            upsertMission({
                              ...activeMission,
                              workOrder: {
                                ...activeMission.workOrder,
                                pauseAfterOutline: val,
                              },
                            });
                          }}
                          onApproveAndRun={() => handleExecuteMission(activeMission)}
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
                          onApprovePending={(findingId) => void handleApprovePending(findingId)}
                          onRejectPending={handleRejectPending}
                          reviewBusy={reviewBusyId === activeMission.id}
                        />
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Briefing Input Composer */}
          <div className="p-3.5 border-t border-zinc-200 bg-white space-y-2.5">
            {orders.length > 0 && (
              <div className="flex items-center gap-2">
                <select
                  value={linkedOrderCode}
                  onChange={(e) => setLinkedOrderCode(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-xl border border-zinc-200 text-xs text-slate-700 bg-slate-50 focus:outline-none focus:border-[#12489B]"
                >
                  <option value="">-- Liên kết đơn hàng #ASG (Tùy chọn) --</option>
                  {orders.slice(0, 30).map((o) => (
                    <option key={o.id} value={o.orderCode}>
                      #{o.orderCode} · {o.subject} ({o.wordCount}w)
                    </option>
                  ))}
                </select>
              </div>
            )}

            {pendingFiles.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {pendingFiles.map((f) => (
                  <span
                    key={f.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-200 text-[11px] font-semibold text-[#0B2559]"
                  >
                    <FileText className="w-3 h-3" />
                    <span className="max-w-[160px] truncate">{f.name}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingFiles((prev) => prev.filter((x) => x.id !== f.id))
                      }
                      className="text-zinc-500 hover:text-rose-600"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <textarea
              ref={promptInputRef}
              rows={3}
              value={promptText}
              onChange={(e) => setPromptText(e.target.value)}
              placeholder="Mô tả nhiệm vụ hoặc đính kèm đề. Nếu đề có tiêu chí trong ảnh, hãy đối chiếu và nhập lại khi được hỏi."
              className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs text-slate-900 placeholder:text-zinc-400 focus:outline-none focus:border-[#12489B] resize-none"
            />

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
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
                  className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  <span>{uploadingFile ? 'Đang đọc...' : 'Đính kèm tài liệu'}</span>
                </button>
              </div>

              <button
                type="button"
                disabled={analyzingBrief || uploadingFile}
                onClick={() => void handleCreateBrief()}
                className="btn-press inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#0B2559] hover:bg-[#12489B] disabled:opacity-60 text-white text-xs font-bold shadow-xs"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {analyzingBrief
                    ? 'Trưởng phòng đang đọc đề...'
                    : 'Gửi Trưởng phòng phân tích'}
                </span>
              </button>
            </div>
          </div>
        </section>

        {/* Right Column: 2D Virtual Office Simulation + Live Blackboard Tabs */}
        <section
          className={`${showHistoryRail ? 'xl:col-span-5' : 'xl:col-span-7'} space-y-3`}
        >
          {/* Stage Navigation Tabs */}
          <div className="bg-white border border-zinc-200/90 rounded-2xl p-1.5 flex flex-wrap gap-1 shadow-2xs">
            {(
              [
                { id: 'office', label: `Văn phòng ${officeViewMode.toUpperCase()}`, icon: Users },
                {
                  id: 'data',
                  label: `Bảng biểu & CSV (${activeMission?.blackboard.dataBundle?.croppedAssets.length || 0})`,
                  icon: BarChart3,
                },
                {
                  id: 'sources',
                  label: `Nguồn & Obsidian (${activeMission?.blackboard.matchedNotes.length || 0})`,
                  icon: Brain,
                },
                {
                  id: 'draft',
                  label: `Dàn ý & Bản thảo (${activeMission?.blackboard.outlineSections?.length || 0})`,
                  icon: BookOpen,
                },
                {
                  id: 'exports',
                  label: `File xuất & Slide (${activeMission?.blackboard.exports.length || 0})`,
                  icon: Layers,
                },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = stageTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setStageTab(t.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                    active
                      ? 'bg-[#0B2559] text-white shadow-2xs'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          {/* TAB 1: Interactive 3D / 2D Virtual Office + Live Employee Workstation Inspector */}
          {stageTab === 'office' && (
            <div className="space-y-3">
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

              {/* Selected Employee Live Workstation Inspector Card */}
              <div className="bg-white border border-zinc-200/90 rounded-2xl p-4 shadow-2xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div
                      className="w-9 h-9 rounded-xl text-white flex items-center justify-center text-xs font-bold"
                      style={{ backgroundColor: inspectedSeat.primaryColor }}
                    >
                      {inspectedSeat.roomCode}
                    </div>
                    <div>
                      <div className="text-sm font-bold text-slate-900">
                        {inspectedSeat.displayName} — {inspectedSeat.shortTitle}
                      </div>
                      <div className="text-[11px] text-zinc-500">
                        {inspectedSeat.departmentName} · Công cụ: {inspectedSeat.toolLabel}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowRoleMatrixModal(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-50 hover:bg-blue-100 border border-blue-200 text-[11px] font-bold text-[#12489B]"
                    >
                      <Cpu className="w-3 h-3" />
                      <span>
                        {inspectedAgent.assignedModelLabel ||
                          (roleRouting[selectedRole]
                            ? `${roleRouting[selectedRole]!.provider.toUpperCase()} · ${roleRouting[selectedRole]!.model}`
                            : RECOMMENDED_ROLE_APIS[selectedRole].requiresLlm
                              ? `${activeProvider.toUpperCase()} · ${effectiveConfig.profile.model.replace(/^perplexity\//, '')}`
                              : RECOMMENDED_ROLE_APIS[selectedRole].primaryModel)}
                      </span>
                    </button>
                    <span className="px-2.5 py-1 rounded-full bg-slate-100 text-xs font-bold text-slate-700">
                      {inspectedAgent.progressPct}% · {inspectedAgent.status}
                    </span>
                  </div>
                </div>

                <p className="text-xs text-slate-600">{inspectedSeat.description}</p>

                {/* Live Model & Token Telemetry for this Role */}
                {inspectedAgent.tokenUsage && (
                  <div className="rounded-xl bg-slate-900 text-slate-100 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                    <div>
                      <span className="text-sky-300 font-bold">
                        {inspectedAgent.tokenUsage.provider.toUpperCase()}
                      </span>{' '}
                      · <span>{inspectedAgent.tokenUsage.model}</span> ·{' '}
                      <span className="text-slate-300">
                        {inspectedAgent.tokenUsage.callsCount} call(s)
                      </span>
                    </div>
                    <div className="text-emerald-300 font-bold">
                      In: {inspectedAgent.tokenUsage.promptTokens.toLocaleString('vi-VN')} · Out:{' '}
                      {inspectedAgent.tokenUsage.completionTokens.toLocaleString('vi-VN')} · Total:{' '}
                      {inspectedAgent.tokenUsage.totalTokens.toLocaleString('vi-VN')} tok
                    </div>
                  </div>
                )}

                {/* Delegated Task Ticket assigned by Chief Dispatcher */}
                {inspectedAgent.assignedTicket && (
                  <div className="rounded-xl bg-blue-50/50 border border-blue-200/80 p-3 space-y-1.5 text-[11.5px]">
                    <div className="flex items-center gap-1.5 font-bold text-[#0B2559]">
                      <ClipboardList className="w-3.5 h-3.5 text-[#12489B]" />
                      <span>Phiếu giao việc từ Trưởng phòng (Task Ticket):</span>
                    </div>
                    <div className="text-slate-800">
                      <strong>Mục tiêu:</strong> {inspectedAgent.assignedTicket.objective}
                    </div>
                    <div className="text-slate-700">
                      <strong>Sản phẩm bàn giao:</strong>{' '}
                      {inspectedAgent.assignedTicket.deliverables.join(' · ')}
                    </div>
                    <div className="text-emerald-800">
                      <strong>Tiêu chí nghiệm thu:</strong>{' '}
                      {inspectedAgent.assignedTicket.acceptanceCriteria.join(' · ')}
                    </div>
                  </div>
                )}

                <div className="rounded-xl bg-slate-50 border border-zinc-200/80 p-3 space-y-1">
                  <div className="text-[11px] font-bold text-slate-700">
                    Nhật ký thao tác trực tiếp tại bàn ({inspectedAgent.logs.length} bước):
                  </div>
                  {inspectedAgent.logs.length === 0 ? (
                    <div className="text-xs text-zinc-400">
                      {inspectedAgent.lastActionSummary}
                    </div>
                  ) : (
                    <ul className="space-y-1 text-[11.5px] text-slate-700 max-h-32 overflow-y-auto">
                      {inspectedAgent.logs.map((ln, idx) => (
                        <li key={idx} className="flex items-start gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                          <span>{ln}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: Cropped Data Lab Tables & Google Form Cards Gallery */}
          {stageTab === 'data' && (
            <div className="bg-white border border-zinc-200/90 rounded-2xl p-4 shadow-2xs space-y-4">
              {!activeMission?.blackboard.dataBundle ? (
                <div className="py-10 text-center text-xs text-zinc-500">
                  Chưa có dữ liệu khảo sát/SPSS nào được chạy trong nhiệm vụ này.
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-100">
                    <div>
                      <div className="text-sm font-bold text-[#0B2559]">
                        {activeMission.blackboard.dataBundle.summaryHeadline}
                      </div>
                      <p className="text-[11px] text-zinc-500">
                        Toàn bộ ảnh bảng biểu dưới đây được cắt trực tiếp từ Data Lab / Google Form và đã đồng bộ vào tab Khảo sát &amp; Dữ liệu.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={onOpenDataLab}
                      className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0B2559] text-white text-xs font-bold"
                    >
                      <BarChart3 className="w-3.5 h-3.5" />
                      <span>Xem trực tiếp trong Data Lab</span>
                    </button>
                  </div>

                  {activeMission.blackboard.dataBundle.secondaryData && (() => {
                    const secondary = activeMission.blackboard.dataBundle!.secondaryData!;
                    return (
                      <details open className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 text-xs space-y-2">
                        <summary className="cursor-pointer font-bold text-[#0B2559]">
                          Dữ liệu thứ cấp: nguồn, từ điển biến ({secondary.dictionary.length}), quyết định loại mẫu ({secondary.exclusions.length}) &amp; tái lập
                        </summary>
                        <p><strong>Nguồn:</strong> {secondary.source.description}</p>
                        <div>
                          <strong>Từ điển biến</strong>
                          <ul className="list-disc pl-4">
                            {secondary.dictionary.map((variable) => (
                              <li key={variable.name}>
                                {variable.name} ({variable.label}) · {variable.type} · {variable.role}
                                {variable.unit ? ` · ${variable.unit}` : ''}
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div>
                          <strong>Quyết định loại mẫu</strong>
                          <ul className="list-disc pl-4">
                            {secondary.exclusions.map((decision) => (
                              <li key={decision.id}>{decision.id}: {decision.rule} — {decision.rationale} (−{decision.removedRows}, còn {decision.remainingRows})</li>
                            ))}
                          </ul>
                        </div>
                        <p>
                          <strong>Tái lập:</strong> mã <code>{secondary.fingerprint}</code> ·{' '}
                          {secondary.reproduction.matched ? `khớp ${secondary.reproduction.checkedValues} giá trị trong sai số làm tròn` : 'chưa khớp'}
                        </p>
                        <pre className="whitespace-pre-wrap font-mono text-[11px] bg-white p-2 rounded border border-indigo-100 overflow-x-auto">
                          {secondary.markdownTablesBlock}
                        </pre>
                      </details>
                    );
                  })()}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {activeMission.blackboard.dataBundle.croppedAssets.map((asset) => (
                      <div
                        key={asset.id}
                        className="rounded-xl border border-zinc-200 overflow-hidden bg-slate-50 flex flex-col"
                      >
                        {asset.dataUrl ? (
                          <div className="p-2 bg-white">
                            <img
                              src={asset.dataUrl}
                              alt={asset.caption}
                              className="w-full h-auto rounded-lg border border-zinc-100"
                            />
                          </div>
                        ) : (
                          <div className="p-6 text-center text-xs text-zinc-400">
                            Ảnh đã rút gọn khỏi cache — hãy chạy lại hoặc mở Data Lab.
                          </div>
                        )}
                        <div className="p-2.5 flex items-center justify-between gap-2 text-[11px]">
                          <div className="min-w-0">
                            <span className="font-mono font-bold text-[#12489B] mr-1.5">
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
                              className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#0B2559] text-white font-bold"
                            >
                              <Download className="w-3 h-3" /> PNG
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 3: Obsidian Matches & Verified Sources */}
          {stageTab === 'sources' && (
            <div className="bg-white border border-zinc-200/90 rounded-2xl p-4 shadow-2xs space-y-4">
              <div>
                <div className="text-xs font-bold text-purple-900 mb-2">
                  Ghi chú tri thức Obsidian Second Brain đã khớp (
                  {activeMission?.blackboard.matchedNotes.length || 0})
                </div>
                {!activeMission || activeMission.blackboard.matchedNotes.length === 0 ? (
                  <p className="text-xs text-zinc-500">
                    Chưa có ghi chú chuyên ngành nào được nạp cho nhiệm vụ này.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {activeMission.blackboard.matchedNotes.map((n) => (
                      <div
                        key={n.noteId}
                        className="rounded-xl border border-purple-200/80 bg-purple-50/40 p-2.5 text-xs"
                      >
                        <div className="font-bold text-slate-900">{n.title}</div>
                        <div className="text-[10.5px] text-purple-700 font-mono mt-0.5">
                          {n.vaultPath} · score {n.score.toFixed(1)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="border-t border-zinc-100 pt-3">
                <div className="text-xs font-bold text-[#0B2559] mb-2">
                  Hồ sơ nguồn học thuật (Perplexity + Crossref DOI)
                </div>
                <pre className="text-[11px] whitespace-pre-wrap bg-slate-50 border border-zinc-200 rounded-xl p-3 max-h-80 overflow-y-auto text-slate-700">
                  {activeMission?.blackboard.sourceBundle?.formattedSourcesBlock ||
                    'Chưa chạy bước Săn nguồn học thuật.'}
                </pre>
              </div>
            </div>
          )}

          {/* TAB 4: Outline, Draft & Rubric Audit */}
          {stageTab === 'draft' && (
            <div className="bg-white border border-zinc-200/90 rounded-2xl p-4 shadow-2xs space-y-3">
              {activeMission?.blackboard.auditSummary && (
                <div
                  className={`rounded-xl border p-3 text-xs space-y-1 ${
                    !deliveryStatus(activeMission).draft
                      ? 'bg-emerald-50 border-emerald-200'
                      : 'bg-amber-50 border-amber-300'
                  }`}
                >
                  <div className="font-bold text-slate-900 flex items-center justify-between gap-2">
                    <span>Kết quả Thanh tra Rubric &amp; Fact/Citation:</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold ${
                        !deliveryStatus(activeMission).draft
                          ? 'bg-emerald-600 text-white'
                          : 'bg-amber-600 text-white'
                      }`}
                    >
                      {deliveryStatus(activeMission).label}
                    </span>
                  </div>
                  <div className="text-slate-800">
                    Số từ: {activeMission.blackboard.auditSummary.wordCountActual.toLocaleString('vi-VN')} /{' '}
                    {activeMission.blackboard.auditSummary.wordCountTarget.toLocaleString('vi-VN')}
                    {activeMission.blackboard.auditSummary.wordCountInRange === false
                      ? ' (ngoài khoảng mục tiêu)'
                      : ''}{' '}
                    · Đã vá {activeMission.blackboard.auditSummary.patchedCount}/
                    {activeMission.blackboard.auditSummary.totalIssuesFound} mục
                    {activeMission.blackboard.auditSummary.factAudit && (
                      <>
                        {' '}
                        · Trích dẫn khớp thư mục:{' '}
                        <strong>
                          {activeMission.blackboard.auditSummary.factAudit.verifiedCitations}/
                          {activeMission.blackboard.auditSummary.factAudit.totalInTextCitations}
                        </strong>
                      </>
                    )}
                  </div>
                  {activeMission.blackboard.auditSummary.notes.map((nt, i) => (
                    <div key={i} className="text-[11px] text-slate-700">
                      • {nt}
                    </div>
                  ))}
                </div>
              )}

              {activeMission?.blackboard.integritySummary && (
                <div
                  className={`rounded-xl border p-3 text-xs space-y-1 ${
                    activeMission.blackboard.integritySummary.passed !== false
                      ? 'bg-sky-50 border-sky-200'
                      : 'bg-rose-50 border-rose-200'
                  }`}
                >
                  <div className="font-bold text-slate-900 flex items-center justify-between gap-2">
                    <span>Voice Editor &amp; Kiểm tra AI/Đạo văn cục bộ:</span>
                    <span className="font-mono text-[10.5px] text-slate-600">
                      {activeMission.blackboard.integritySummary.detectorEngine || 'ai-detector-v3'}
                    </span>
                  </div>
                  <div className="text-slate-800">
                    AI:{' '}
                    <strong>
                      {activeMission.blackboard.integritySummary.aiBeforePct !== undefined
                        ? `${activeMission.blackboard.integritySummary.aiBeforePct}% → ${activeMission.blackboard.integritySummary.aiPercent}%`
                        : `${activeMission.blackboard.integritySummary.aiPercent}%`}
                    </strong>{' '}
                    ({activeMission.blackboard.integritySummary.roundsRun ?? 0}/
                    {activeMission.blackboard.integritySummary.maxRounds ?? 2} vòng sửa) · Tương đồng:{' '}
                    <strong>
                      {activeMission.blackboard.integritySummary.plagiarismStatus === 'measured' ||
                      (activeMission.blackboard.integritySummary.plagiarismStatus === undefined &&
                        activeMission.blackboard.integritySummary.plagiarismPercent !== undefined)
                        ? `${activeMission.blackboard.integritySummary.plagiarismPercent}%`
                        : activeMission.blackboard.integritySummary.plagiarismStatus === 'error'
                          ? 'lỗi quét (chưa đo)'
                          : 'chưa đo'}
                    </strong>
                  </div>
                  {activeMission.blackboard.integritySummary.roundHistory &&
                    activeMission.blackboard.integritySummary.roundHistory.length > 0 && (
                      <div className="text-[11px] text-slate-600 font-mono">
                        {activeMission.blackboard.integritySummary.roundHistory
                          .map(
                            (r) =>
                              `Vòng ${r.round}: ${r.aiBeforePct}%→${r.aiAfterPct}% (sửa ${r.rewrittenParagraphs}/${r.flaggedParagraphs} đoạn)`
                          )
                          .join(' | ')}
                      </div>
                    )}
                </div>
              )}

              {!activeMission?.blackboard.outlineSections?.length ? (
                <p className="py-8 text-center text-xs text-zinc-500">
                  Chưa có dàn ý hoặc bản thảo nào trong nhiệm vụ này.
                </p>
              ) : (
                <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
                  {activeMission.blackboard.outlineSections.map((sec) => (
                    <div
                      key={sec.id}
                      className="rounded-xl border border-zinc-200 p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-bold text-[#0B2559]">
                          {sec.title}
                        </h3>
                        <span className="text-[10.5px] font-mono text-zinc-500">
                          {countWords(sec.content)} / {sec.targetWords}w
                        </span>
                      </div>
                      {sec.content ? (
                        <div className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
                          {sec.content}
                        </div>
                      ) : (
                        <div className="text-[11px] italic text-zinc-400">
                          {sec.guidanceNotes || 'Chờ chấp bút...'}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 5: Exports & Slide Deck Preview */}
          {stageTab === 'exports' && (
            <div className="bg-white border border-zinc-200/90 rounded-2xl p-4 shadow-2xs space-y-4">
              {!activeMission || activeMission.blackboard.exports.length === 0 ? (
                <p className="py-8 text-center text-xs text-zinc-500">
                  Chưa có tệp bàn giao nào. Hãy chạy nhiệm vụ để nhận file Word, CSV, ZIP ảnh hoặc Slide.
                </p>
              ) : (
                <DeliveryDeskCard
                  mission={activeMission}
                  onOpenDataLab={onOpenDataLab}
                  onOpenAiWriter={onOpenAiWriter}
                  onRunReview={() => void handleIndependentReview()}
                  onRunAutoRevision={() => void handleAutoRevision()}
                  onApprovePending={(findingId) => void handleApprovePending(findingId)}
                  onRejectPending={handleRejectPending}
                  reviewBusy={reviewBusyId === activeMission.id}
                />
              )}

              {activeMission?.blackboard.slideDeck && (
                <div className="space-y-2.5 pt-2 border-t border-zinc-100">
                  <div className="flex items-center gap-2 text-xs font-bold text-[#0B2559]">
                    <Presentation className="w-4 h-4 text-purple-700" />
                    <span>
                      Xem trước {activeMission.blackboard.slideDeck.slides.length} Slide:{' '}
                      {activeMission.blackboard.slideDeck.deckTitle}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-96 overflow-y-auto">
                    {activeMission.blackboard.slideDeck.slides.map((sl) => (
                      <div
                        key={sl.slideNumber}
                        className="rounded-xl border border-purple-200/80 bg-gradient-to-br from-white to-purple-50/40 p-3 space-y-1.5 text-xs"
                      >
                        <div className="flex items-center justify-between text-[10px] font-bold text-purple-700 uppercase">
                          <span>Slide {sl.slideNumber}</span>
                          <span>{sl.layout}</span>
                        </div>
                        <div className="font-bold text-slate-900">{sl.title}</div>
                        <ul className="list-disc pl-4 text-[11px] text-slate-700 space-y-0.5">
                          {sl.bullets.slice(0, 4).map((b, i) => (
                            <li key={i}>{b}</li>
                          ))}
                        </ul>
                        {sl.speakerNotes && (
                          <div className="text-[10.5px] text-zinc-500 bg-white/80 rounded p-1.5 border border-zinc-100">
                            <strong>Notes:</strong> {sl.speakerNotes}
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
            const api = createLiveDispatchApi(aiSettings, loadGlobalSkillLibrary());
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
