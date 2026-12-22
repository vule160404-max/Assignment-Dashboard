import { OFFICE_ROSTER } from './types';
import { isReferencesSectionTitle } from '../aiWriterClient';
import { countWords } from '../wordHumanizer';
import { deliveryStatus } from './manuscriptReview';
import type {
  AgentActivityState,
  DispatchAgentRole,
  DispatchAgentStatus,
  DispatchMission,
  DispatchMissionStatus,
  DispatchPlaybookId,
} from './types';

export type PipelineStepId =
  | 'brief'
  | 'dispatch'
  | 'evidence'
  | 'draft'
  | 'audit'
  | 'review'
  | 'delivery';

export type PipelineStepState = 'done' | 'active' | 'attention' | 'pending';
export type PipelineTargetTab = 'office' | 'data' | 'sources' | 'draft' | 'exports';
export type PipelineTone = 'neutral' | 'info' | 'good' | 'warn' | 'bad';
export type MissionHistoryBucket = 'active' | 'attention' | 'done' | 'draft';

export interface MissionPipelineStep {
  id: PipelineStepId;
  label: string;
  state: PipelineStepState;
  detail: string;
  targetTab: PipelineTargetTab;
}

export interface PipelineStatusChip {
  label: string;
  value: string;
  tone: PipelineTone;
}

export interface MissionPipelineView {
  steps: MissionPipelineStep[];
  statusChips: PipelineStatusChip[];
  attentionNote: string;
  openReviewCount: number | null;
  completedSteps: number;
  totalSteps: number;
}

export interface MissionSummary {
  total: number;
  running: number;
  needsAttention: number;
  technicalPass: number;
}

export const MISSION_STATUS_LABEL: Record<DispatchMissionStatus, string> = {
  draft: 'Bản nháp',
  awaiting_clarification: 'Chờ làm rõ đề',
  ready_to_dispatch: 'Sẵn sàng điều phối',
  running: 'Đang vận hành',
  awaiting_outline_approval: 'Chờ duyệt dàn ý',
  completed: 'Đã chạy xong',
  error: 'Gặp lỗi',
};

export const PLAYBOOK_LABEL: Record<DispatchPlaybookId, string> = {
  full_research_dag: 'Nghiên cứu đầy đủ',
  surgical_revision: 'Sửa cục bộ',
  express_format: 'Định dạng nhanh',
  express_data: 'Phân tích dữ liệu nhanh',
  integrity_shield: 'Kiểm tra liêm chính',
  slide_deck: 'Thiết kế slide',
};

export const MISSION_BUCKET_LABEL: Record<MissionHistoryBucket, string> = {
  active: 'Đang vận hành',
  attention: 'Cần bạn xử lý',
  done: 'Đã hoàn tất',
  draft: 'Bản nháp',
};

export const MISSION_BUCKET_ORDER: MissionHistoryBucket[] = [
  'active',
  'attention',
  'done',
  'draft',
];

export const AGENT_STATUS_LABEL: Record<DispatchAgentStatus, string> = {
  idle: 'Đang chờ',
  queued: 'Trong hàng đợi',
  walking: 'Đang bàn giao',
  running: 'Đang thực thi',
  waiting_user: 'Chờ bạn xử lý',
  completed: 'Hoàn tất',
  skipped: 'Bỏ qua',
  error: 'Gặp lỗi',
};

export function agentStatusLabel(status: string): string {
  return AGENT_STATUS_LABEL[status as DispatchAgentStatus] ?? status;
}

export function countAgentStatuses(
  agents: Record<DispatchAgentRole, AgentActivityState>
): Record<DispatchAgentStatus, number> {
  const counts: Record<DispatchAgentStatus, number> = {
    idle: 0,
    queued: 0,
    walking: 0,
    running: 0,
    waiting_user: 0,
    completed: 0,
    skipped: 0,
    error: 0,
  };
  for (const agent of Object.values(agents)) {
    if (agent && agent.status in counts) counts[agent.status] += 1;
  }
  return counts;
}

export function formatRelativeTime(
  iso: string,
  nowMs: number = Date.now()
): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return '';
  const diff = Math.max(0, nowMs - time);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'vừa xong';
  if (minutes < 60) return `${minutes} phút trước`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} giờ trước`;
  const days = Math.floor(hours / 24);
  if (days <= 14) return `${days} ngày trước`;
  const date = new Date(time);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

export function filterMissions(
  missions: readonly DispatchMission[],
  query: string
): DispatchMission[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...missions];
  return missions.filter((mission) => {
    const haystack = [
      mission.title,
      mission.workOrder.blueprint?.academicTitle ?? '',
      mission.workOrder.linkedOrderCode ?? '',
      playbookLabel(mission.workOrder.playbookId),
      MISSION_STATUS_LABEL[mission.status],
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(needle);
  });
}

export interface MissionBucketGroup {
  bucket: MissionHistoryBucket;
  label: string;
  missions: DispatchMission[];
}

export function groupMissionsByBucket(
  missions: readonly DispatchMission[]
): MissionBucketGroup[] {
  const sorted = [...missions].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt)
  );
  return MISSION_BUCKET_ORDER.map((bucket) => ({
    bucket,
    label: MISSION_BUCKET_LABEL[bucket],
    missions: sorted.filter(
      (mission) => classifyMissionBucket(mission) === bucket
    ),
  })).filter((group) => group.missions.length > 0);
}

export function playbookLabel(id: string): string {
  return PLAYBOOK_LABEL[id as DispatchPlaybookId] ?? id;
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function agentStatus(mission: DispatchMission, role: string): string {
  const agents = mission.agents as unknown as
    | Record<string, { status?: string } | undefined>
    | undefined;
  return agents?.[role]?.status ?? 'idle';
}

function anyAgentIn(mission: DispatchMission, roles: string[], statuses: string[]): boolean {
  return roles.some((role) => statuses.includes(agentStatus(mission, role)));
}

function openReviewCount(mission: DispatchMission): number | null {
  const review = mission.blackboard.independentReview;
  if (!review) return null;
  return review.openCritical + review.openMajor + review.openMinor;
}

export function needsMissionAttention(mission: DispatchMission): boolean {
  if (
    mission.status === 'awaiting_clarification' ||
    mission.status === 'awaiting_outline_approval' ||
    mission.status === 'ready_to_dispatch' ||
    mission.status === 'error'
  ) {
    return true;
  }
  const open = openReviewCount(mission);
  if (open !== null && open > 0) return true;
  if (mission.blackboard.pendingRevisions?.length) return true;
  const delivery = deliveryStatus(mission);
  if (mission.status === 'completed' && delivery.draft) return true;
  return false;
}

export function classifyMissionBucket(mission: DispatchMission): MissionHistoryBucket {
  if (mission.status === 'running') return 'active';
  if (needsMissionAttention(mission)) return 'attention';
  if (mission.status === 'completed') return 'done';
  return 'draft';
}

export function summarizeMissions(missions: readonly DispatchMission[]): MissionSummary {
  let running = 0;
  let needsAttention = 0;
  let technicalPass = 0;
  for (const mission of missions) {
    if (mission.status === 'running') running += 1;
    if (needsMissionAttention(mission)) needsAttention += 1;
    if (
      mission.status === 'completed' &&
      deliveryStatus(mission).state === 'technical'
    ) {
      technicalPass += 1;
    }
  }
  return { total: missions.length, running, needsAttention, technicalPass };
}

export function buildMissionPipeline(
  mission: DispatchMission,
  flags: { running?: boolean; reviewing?: boolean } = {}
): MissionPipelineView {
  const delivery = deliveryStatus(mission);
  const roster = mission.workOrder.assignedRoster ?? [];
  const waves = mission.workOrder.estimatedWaves?.length ?? 0;
  const questionCount = mission.readiness.questions?.length ?? 0;

  // 1. Brief interpretation
  const briefState: PipelineStepState = mission.readiness.ready
    ? 'done'
    : mission.status === 'awaiting_clarification' || mission.status === 'draft'
      ? 'attention'
      : 'pending';
  const briefDetail = mission.readiness.ready
    ? mission.workOrder.blueprint?.academicTitle
      ? clip(mission.workOrder.blueprint.academicTitle, 54)
      : 'Đã đủ thông tin giao việc'
    : questionCount > 0
      ? `${questionCount} câu cần xác nhận`
      : 'Chưa phân tích đề';

  // 2. Dispatch
  const rosterError =
    mission.status === 'error' ||
    roster.some((role) => agentStatus(mission, role) === 'error');
  const rosterStarted = roster.some((role) => agentStatus(mission, role) !== 'idle');
  const rosterQueued = roster.some((role) => agentStatus(mission, role) === 'queued');
  const rosterCompleted = roster.some((role) => agentStatus(mission, role) === 'completed');
  const dispatchState: PipelineStepState = rosterError
    ? 'attention'
    : flags.running ||
        mission.status === 'running' ||
        (mission.status === 'ready_to_dispatch' && rosterQueued)
      ? 'active'
      : rosterStarted
        ? rosterCompleted
          ? 'done'
          : 'active'
        : 'pending';
  const dispatchDetail = roster.length
    ? `${roster.length} nhân sự · ${waves || 1} chặng`
    : 'Chưa phân công';

  // 3. Evidence: sources & data
  const dataBundle = mission.blackboard.dataBundle;
  const sourceBundle = mission.blackboard.sourceBundle;
  const noteCount = mission.blackboard.matchedNotes?.length ?? 0;
  const evidenceActive = anyAgentIn(
    mission,
    ['knowledge_curator', 'source_hunter', 'data_specialist'],
    ['running', 'walking']
  );
  const evidenceState: PipelineStepState = evidenceActive
    ? 'active'
    : dataBundle || sourceBundle || noteCount > 0
      ? 'done'
      : mission.status === 'running'
        ? 'active'
        : 'pending';
  const evidenceParts: string[] = [];
  if (dataBundle) {
    evidenceParts.push(
      dataBundle.secondaryData ? 'Dữ liệu thứ cấp' : `Dữ liệu N = ${dataBundle.sampleSize}`
    );
  }
  if (sourceBundle) evidenceParts.push(`${sourceBundle.sourceCount} nguồn`);
  if (noteCount > 0) evidenceParts.push(`${noteCount} ghi chú Obsidian`);
  const evidenceDetail = evidenceParts.length
    ? evidenceParts.join(' · ')
    : evidenceActive
      ? 'Đang thu thập nguồn & dữ liệu'
      : 'Chưa có nguồn & dữ liệu';

  // 4. Draft
  const sections =
    mission.blackboard.outlineSections ?? mission.blackboard.writerSession?.outline ?? [];
  const bodySections = sections.filter(
    (section) =>
      !isReferencesSectionTitle(section.title) &&
      !/appendix|phụ\s+lục/i.test(section.title)
  );
  const writtenSections = bodySections.filter((section) => section.content.trim().length > 0);
  const draftWords = bodySections.reduce(
    (total, section) => total + countWords(section.content),
    0
  );
  const draftAgentActive = anyAgentIn(
    mission,
    ['outline_architect', 'academic_writer', 'integrity_humanizer', 'word_formatter'],
    ['running', 'walking']
  );
  let draftState: PipelineStepState;
  let draftDetail: string;
  if (draftAgentActive) {
    draftState = 'active';
    draftDetail = bodySections.length
      ? `${writtenSections.length}/${bodySections.length} mục · ${draftWords} từ`
      : 'Đang lập dàn ý';
  } else if (mission.status === 'awaiting_outline_approval') {
    draftState = 'attention';
    draftDetail = `${sections.length} mục đang chờ bạn duyệt`;
  } else if (writtenSections.length > 0) {
    draftState = 'done';
    draftDetail = `${writtenSections.length} mục có nội dung · ${draftWords} từ`;
  } else if (flags.running || mission.status === 'running') {
    draftState = 'active';
    draftDetail = sections.length
      ? `${sections.length} mục · chưa có nội dung`
      : 'Đang lập dàn ý';
  } else {
    draftState = 'pending';
    draftDetail = sections.length ? `${sections.length} mục · chưa viết` : 'Chưa có dàn ý';
  }

  // 5. Technical audit
  const audit = mission.blackboard.auditSummary;
  const auditActive = anyAgentIn(
    mission,
    ['rubric_auditor', 'integrity_humanizer', 'word_formatter'],
    ['running', 'walking']
  );
  let auditState: PipelineStepState;
  let auditDetail: string;
  if (auditActive) {
    auditState = 'active';
    auditDetail = 'Đang kiểm định & biên tập';
  } else if (delivery.state === 'technical') {
    auditState = 'done';
    auditDetail = 'Qua kiểm tra kỹ thuật (không phải điểm học thuật)';
  } else if (audit && delivery.draft) {
    auditState = 'attention';
    auditDetail = audit.blockers?.length
      ? `${audit.blockers.length} mục cần sửa`
      : delivery.label;
  } else if (flags.running && mission.status === 'running' && writtenSections.length > 0) {
    auditState = 'active';
    auditDetail = 'Đang kiểm định & biên tập';
  } else {
    auditState = 'pending';
    auditDetail = 'Chưa kiểm định kỹ thuật';
  }

  // 6. Independent review
  const review = mission.blackboard.independentReview;
  const openCount = openReviewCount(mission);
  let reviewState: PipelineStepState;
  let reviewDetail: string;
  if (flags.reviewing) {
    reviewState = 'active';
    reviewDetail = 'Đang chạy phản biện độc lập';
  } else if (!review || openCount === null) {
    reviewState = 'pending';
    reviewDetail = 'Chưa chạy phản biện độc lập';
  } else if (openCount > 0) {
    reviewState = 'attention';
    reviewDetail = `${openCount} phiếu mở · ${review.closedCount} đã đóng`;
  } else {
    reviewState = 'done';
    reviewDetail = `${review.closedCount} phiếu đã đóng · ${
      review.reviewer === 'ai_assisted' ? 'đã đọc lại' : 'mới kiểm tra máy'
    }`;
  }

  // 7. Delivery
  const exportList = mission.blackboard.exports ?? [];
  const readyExports = exportList.filter((item) => Boolean(item.dataUrl)).length;
  let deliveryState: PipelineStepState;
  let deliveryDetail: string;
  if (exportList.length === 0) {
    if (flags.running || mission.status === 'running') {
      deliveryState = 'active';
      deliveryDetail = 'Đang hoàn tất hồ sơ bàn giao';
    } else if (mission.status === 'completed') {
      deliveryState = 'attention';
      deliveryDetail = 'Chưa có tệp bàn giao';
    } else {
      deliveryState = 'pending';
      deliveryDetail = 'Chưa có tệp xuất';
    }
  } else if (readyExports === 0) {
    deliveryState = 'attention';
    deliveryDetail = `${exportList.length} tệp nhưng chưa có dữ liệu tải xuống`;
  } else if (delivery.draft) {
    deliveryState = 'attention';
    deliveryDetail = 'Còn mục cần sửa trước khi bàn giao';
  } else {
    deliveryState = 'done';
    deliveryDetail = `${readyExports}/${exportList.length} tệp sẵn sàng`;
  }

  const steps: MissionPipelineStep[] = [
    { id: 'brief', label: 'Đọc đề', state: briefState, detail: briefDetail, targetTab: 'office' },
    {
      id: 'dispatch',
      label: 'Phân công',
      state: dispatchState,
      detail: dispatchDetail,
      targetTab: 'office',
    },
    {
      id: 'evidence',
      label: 'Nguồn & Dữ liệu',
      state: evidenceState,
      detail: evidenceDetail,
      targetTab: dataBundle ? 'data' : 'sources',
    },
    { id: 'draft', label: 'Dàn ý & Bản thảo', state: draftState, detail: draftDetail, targetTab: 'draft' },
    { id: 'audit', label: 'Kiểm định kỹ thuật', state: auditState, detail: auditDetail, targetTab: 'draft' },
    { id: 'review', label: 'Phản biện độc lập', state: reviewState, detail: reviewDetail, targetTab: 'draft' },
    { id: 'delivery', label: 'Bàn giao', state: deliveryState, detail: deliveryDetail, targetTab: 'exports' },
  ];

  let attentionNote = '';
  if (mission.status === 'error') {
    attentionNote = 'Nhiệm vụ gặp lỗi — chạy lại từ bước đang dở.';
  } else if (!mission.readiness.ready && questionCount > 0) {
    attentionNote = `Cần xác nhận ${questionCount} thông tin đề bài trước khi chạy.`;
  } else if (mission.status === 'ready_to_dispatch') {
    attentionNote = 'Phiếu điều phối đã sẵn sàng — chờ bạn phê duyệt để bắt đầu.';
  } else if (mission.status === 'awaiting_outline_approval') {
    attentionNote = 'Dàn ý đang chờ bạn duyệt để giao Chấp bút.';
  } else if (review && openCount !== null && openCount > 0) {
    attentionNote = `Còn ${openCount} phiếu phản biện đang mở — tác giả quyết định cách xử lý.`;
  } else if (mission.blackboard.pendingRevisions?.length) {
    attentionNote = `${mission.blackboard.pendingRevisions.length} thay đổi trọng yếu đang chờ tác giả duyệt.`;
  } else if (delivery.state === 'blocked') {
    attentionNote = 'Kiểm định kỹ thuật chưa đạt — xem danh sách việc cần sửa.';
  } else if (exportList.length > 0 && readyExports === 0) {
    attentionNote = 'Tệp xuất chưa có dữ liệu tải xuống.';
  } else if (mission.status === 'completed' && delivery.state === 'technical') {
    attentionNote = 'Qua kiểm tra kỹ thuật; vẫn cần tác giả đọc lại lập luận và bằng chứng.';
  } else if (mission.status === 'completed' && delivery.draft) {
    attentionNote = 'Đã chạy xong nhưng chưa qua kiểm định kỹ thuật — xem mục cần sửa.';
  }

  const opsTone: PipelineTone =
    mission.status === 'error'
      ? 'bad'
      : mission.status === 'running'
        ? 'info'
        : mission.status === 'awaiting_clarification' ||
            mission.status === 'awaiting_outline_approval' ||
            mission.status === 'ready_to_dispatch'
          ? 'warn'
          : 'neutral';

  const technicalTone: PipelineTone =
    delivery.state === 'technical'
      ? 'good'
      : delivery.state === 'blocked'
        ? 'bad'
        : delivery.state === 'unchecked' || delivery.state === 'limited'
          ? 'warn'
          : 'neutral';
  const technicalValue = {
    technical: 'Qua kiểm tra kỹ thuật',
    blocked: 'Cần sửa · chưa đạt',
    unchecked: 'Chưa kiểm định kỹ thuật',
    limited: 'Chưa đối chiếu được trích dẫn',
    not_applicable: 'Không áp dụng kiểm định luận văn',
  }[delivery.state];

  const playbook = mission.workOrder.playbookId;
  if (['integrity_shield', 'express_format', 'express_data', 'slide_deck'].includes(playbook)) {
    const compact: MissionPipelineStep[] = [{...steps[0], label: 'Tiếp nhận'}];
    for (const role of roster) {
      if (role === 'chief_dispatcher') continue;
      const stage: MissionPipelineStep = {id: 'dispatch', label: OFFICE_ROSTER[role].shortTitle,
        targetTab: 'office', state: 'pending', detail: 'Chờ xử lý'};
      if (role === 'integrity_humanizer') {stage.id = 'audit'; stage.label = 'Quét cục bộ';}
      if (role === 'data_specialist') {stage.id = 'evidence'; stage.targetTab = 'data';}
      if (role === 'knowledge_curator') {stage.id = 'evidence'; stage.targetTab = 'sources';}
      if (role === 'slide_architect') {stage.id = 'draft'; stage.targetTab = 'exports';}
      const status = agentStatus(mission, role);
      stage.state = status === 'completed' || (role === 'integrity_humanizer' && mission.blackboard.integritySummary) ? 'done'
        : status === 'error' || status === 'waiting_user' ? 'attention' : ['running', 'walking'].includes(status) ? 'active' : 'pending';
      stage.detail = mission.agents[role]?.lastActionSummary || agentStatusLabel(status);
      compact.push(stage);
    }
    const hasReport = playbook === 'integrity_shield' && Boolean(mission.blackboard.integritySummary);
    compact.push({id: 'delivery', label: 'Kết quả', targetTab: 'exports',
      state: hasReport || readyExports ? 'done' : deliveryState,
      detail: hasReport ? 'Có báo cáo quét cục bộ' : deliveryDetail});
    const statusChips: PipelineStatusChip[] = [{label: 'Vận hành', value: MISSION_STATUS_LABEL[mission.status], tone: opsTone}];
    if (playbook === 'express_format' || playbook === 'integrity_shield') {
      statusChips.push({label: 'Học thuật', value: 'Chưa đối chiếu đề', tone: 'warn'});
    }
    return {steps: compact, statusChips,
      attentionNote: mission.status === 'completed' ? (hasReport || readyExports ? '' : deliveryDetail) : attentionNote, openReviewCount: null, completedSteps: compact.filter(s => s.state === 'done').length, totalSteps: compact.length};
  }
  const reviewTone: PipelineTone = !review
    ? 'neutral'
    : openCount && openCount > 0
      ? 'warn'
      : 'good';
  const reviewValue = !review
    ? 'Chưa đọc'
    : openCount && openCount > 0
      ? `Cần tác giả quyết định · ${openCount} phiếu mở`
      : `Không còn phiếu mở · ${review.closedCount} đã đóng`;

  const statusChips: PipelineStatusChip[] = [
    { label: 'Vận hành', value: MISSION_STATUS_LABEL[mission.status], tone: opsTone },
    { label: 'Kiểm định kỹ thuật', value: technicalValue, tone: technicalTone },
    { label: 'Phản biện học thuật', value: reviewValue, tone: reviewTone },
  ];

  return {
    steps,
    statusChips,
    attentionNote,
    openReviewCount: openCount,
    completedSteps: steps.filter((step) => step.state === 'done').length,
    totalSteps: steps.length,
  };
}
