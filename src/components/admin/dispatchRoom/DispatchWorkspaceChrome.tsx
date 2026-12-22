import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Box,
  Brain,
  CheckCircle2,
  ClipboardList,
  Clock,
  Cpu,
  FolderOpen,
  History,
  KeyRound,
  ListChecks,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { deliveryStatus } from '../../../lib/dispatchRoom/manuscriptReview';
import {
  MISSION_BUCKET_LABEL,
  MISSION_BUCKET_ORDER,
  MISSION_STATUS_LABEL,
  agentStatusLabel,
  buildMissionPipeline,
  classifyMissionBucket,
  countAgentStatuses,
  filterMissions,
  formatRelativeTime,
  groupMissionsByBucket,
  playbookLabel,
  summarizeMissions,
  type MissionHistoryBucket,
  type PipelineStepState,
  type PipelineTargetTab,
  type PipelineTone,
} from '../../../lib/dispatchRoom/workspaceOverview';
import {
  OFFICE_ROLES_ORDERED,
  OFFICE_ROSTER,
  type AgentActivityState,
  type DispatchAgentRole,
  type DispatchAgentStatus,
  type DispatchMission,
  type OfficeSeatDefinition,
} from '../../../lib/dispatchRoom/types';

const BUCKET_ACCENT: Record<
  MissionHistoryBucket,
  { dot: string; text: string; chip: string }
> = {
  active: {
    dot: 'bg-blue-500',
    text: 'text-blue-700',
    chip: 'bg-blue-50 text-blue-700 border-blue-200',
  },
  attention: {
    dot: 'bg-amber-500',
    text: 'text-amber-700',
    chip: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  done: {
    dot: 'bg-emerald-500',
    text: 'text-emerald-700',
    chip: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  draft: {
    dot: 'bg-slate-400',
    text: 'text-slate-600',
    chip: 'bg-slate-50 text-slate-600 border-slate-200',
  },
};

const AGENT_STATUS_DOT: Record<DispatchAgentStatus, string> = {
  idle: 'bg-slate-300',
  queued: 'bg-sky-400',
  walking: 'bg-violet-500',
  running: 'bg-blue-600 animate-pulse motion-reduce:animate-none',
  waiting_user: 'bg-amber-500',
  completed: 'bg-emerald-500',
  skipped: 'bg-slate-300',
  error: 'bg-rose-500',
};

const AGENT_STATUS_PILL: Record<DispatchAgentStatus, string> = {
  idle: 'bg-slate-100 text-slate-600 border-slate-200',
  queued: 'bg-sky-50 text-sky-700 border-sky-200',
  walking: 'bg-violet-50 text-violet-700 border-violet-200',
  running: 'bg-blue-50 text-blue-700 border-blue-200',
  waiting_user: 'bg-amber-50 text-amber-800 border-amber-200',
  completed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  skipped: 'bg-slate-100 text-slate-500 border-slate-200',
  error: 'bg-rose-50 text-rose-700 border-rose-200',
};

const PIPELINE_CHIP_LIGHT: Record<PipelineTone, string> = {
  neutral: 'border-slate-200 bg-white text-slate-700',
  info: 'border-sky-200 bg-sky-50 text-sky-800',
  good: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  warn: 'border-amber-200 bg-amber-50 text-amber-900',
  bad: 'border-rose-200 bg-rose-50 text-rose-800',
};

const STEP_STATE_CARD: Record<PipelineStepState, string> = {
  done: 'border-emerald-200/90 bg-emerald-50/60 text-emerald-950 hover:border-emerald-300 hover:bg-emerald-50',
  active:
    'border-sky-300 bg-sky-50/80 text-[#0B2559] shadow-[0_4px_14px_-10px_rgba(18,72,155,0.6)] hover:border-sky-400 hover:bg-sky-50',
  attention:
    'border-amber-300 bg-amber-50/70 text-amber-950 hover:border-amber-400 hover:bg-amber-50',
  pending:
    'border-[#DDE7F5] bg-white text-slate-600 hover:border-[#B6CCEC] hover:bg-[#F8FBFF]',
};

const STEP_STATE_ICON: Record<PipelineStepState, string> = {
  done: 'bg-emerald-600 text-white',
  active: 'bg-[#12489B] text-white',
  attention: 'bg-amber-500 text-white',
  pending: 'bg-slate-100 text-slate-500',
};

export interface DispatchHeroHeaderProps {
  missions: readonly DispatchMission[];
  keysLoaded: boolean;
  activeProvider: string;
  activeProviderReady: boolean;
  vaultNoteCount: number;
  officeViewMode: '3d' | '2d';
  historyOpen: boolean;
  quickScenarios: ReadonlyArray<{ id: string; label: string; prompt: string }>;
  onSetOfficeViewMode: (mode: '3d' | '2d') => void;
  onOpenRoleMatrix: () => void;
  onToggleHistory: () => void;
  onOpenVault: () => void;
  onOpenApi: () => void;
  onPickScenario: (prompt: string) => void;
}

export function DispatchHeroHeader({
  missions,
  keysLoaded,
  activeProvider,
  activeProviderReady,
  vaultNoteCount,
  officeViewMode,
  historyOpen,
  quickScenarios,
  onSetOfficeViewMode,
  onOpenRoleMatrix,
  onToggleHistory,
  onOpenVault,
  onOpenApi,
  onPickScenario,
}: DispatchHeroHeaderProps) {
  const summary = useMemo(() => summarizeMissions(missions), [missions]);
  const stats = [
    {
      id: 'total',
      label: 'Tổng hồ sơ',
      value: summary.total,
      hint: 'Trong thư viện nhiệm vụ',
      icon: FolderOpen,
      iconClass: 'bg-white/10 text-sky-100',
    },
    {
      id: 'running',
      label: 'Đang vận hành',
      value: summary.running,
      hint: 'Các phòng ban đang chạy',
      icon: Activity,
      iconClass: 'bg-sky-400/15 text-sky-100',
    },
    {
      id: 'attention',
      label: 'Cần bạn xử lý',
      value: summary.needsAttention,
      hint: 'Chờ duyệt hoặc còn lỗi',
      icon: AlertTriangle,
      iconClass: 'bg-amber-400/15 text-amber-100',
    },
    {
      id: 'technical',
      label: 'Qua kiểm định kỹ thuật',
      value: summary.technicalPass,
      hint: 'Không phải điểm học thuật',
      icon: ShieldCheck,
      iconClass: 'bg-emerald-400/15 text-emerald-100',
    },
  ];

  return (
    <section className="dispatch-hero relative overflow-hidden rounded-3xl border border-[#12376f] text-white shadow-[0_24px_50px_-32px_rgba(7,22,54,0.75)]">
      <div className="relative z-10 space-y-5 p-4 sm:p-6">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[10.5px] font-bold tracking-wide text-sky-100 backdrop-blur-sm">
              <Box className="h-3.5 w-3.5" />
              <span>Phòng Điều Phối Học Thuật Đa Tác Tử · Văn phòng 3D / 2D</span>
            </div>
            <h1 className="text-xl font-bold tracking-tight text-white sm:text-2xl">
              Trung tâm Điều phối Trợ lý &amp; 10 Phòng ban Chuyên trách
            </h1>
            <p className="max-w-3xl text-xs leading-relaxed text-sky-100/80 sm:text-[12.5px]">
              Một Trưởng phòng phân tích đề, hỏi lại chỗ còn thiếu và điều động
              đội ngũ chuyên trách từ nguồn học thuật, dữ liệu, dàn ý — bản thảo
              đến kiểm định kỹ thuật, phản biện độc lập và bàn giao.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 xl:max-w-[430px] xl:justify-end">
            <div
              role="group"
              aria-label="Chế độ văn phòng"
              className="inline-flex items-center rounded-full border border-white/15 bg-white/10 p-0.5 text-[11px] font-bold backdrop-blur-sm"
            >
              {(['2d', '3d'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onSetOfficeViewMode(mode)}
                  aria-pressed={officeViewMode === mode}
                  className={`rounded-full px-3 py-1.5 uppercase tracking-wide transition-colors ${
                    officeViewMode === mode
                      ? 'bg-white text-[#0B2559] shadow-sm'
                      : 'text-sky-100/80 hover:text-white'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onOpenRoleMatrix}
              className="btn-press inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3 py-1.5 text-[11px] font-bold text-white backdrop-blur-sm transition-colors hover:bg-white/15"
            >
              <Cpu className="h-3.5 w-3.5 text-sky-200" />
              <span>API theo Chức vụ</span>
            </button>

            <button
              type="button"
              onClick={onToggleHistory}
              aria-pressed={historyOpen}
              className={`btn-press inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-bold backdrop-blur-sm transition-colors ${
                historyOpen
                  ? 'border-sky-300/50 bg-sky-400/20 text-white'
                  : 'border-white/15 bg-white/10 text-white hover:bg-white/15'
              }`}
            >
              <History className="h-3.5 w-3.5 text-sky-200" />
              <span>Lịch sử ({missions.length})</span>
            </button>

            <button
              type="button"
              onClick={onOpenVault}
              className="btn-press inline-flex items-center gap-1.5 rounded-xl border border-violet-300/25 bg-violet-400/15 px-3 py-1.5 text-[11px] font-bold text-violet-50 backdrop-blur-sm transition-colors hover:bg-violet-400/25"
            >
              <Brain className="h-3.5 w-3.5 text-violet-200" />
              <span>Obsidian ({vaultNoteCount} ghi chú)</span>
            </button>

            <button
              type="button"
              onClick={onOpenApi}
              className={`btn-press inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-bold backdrop-blur-sm transition-colors ${
                activeProviderReady
                  ? 'border-emerald-300/35 bg-emerald-400/15 text-emerald-50 hover:bg-emerald-400/25'
                  : 'border-amber-300/40 bg-amber-400/15 text-amber-50 hover:bg-amber-400/25'
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" />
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

        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          {stats.map((stat) => {
            const Icon = stat.icon;
            return (
              <div
                key={stat.id}
                role="group"
                aria-label={`${stat.label}: ${stat.value}`}
                className="rounded-2xl border border-white/10 bg-white/[0.06] px-3.5 py-3 backdrop-blur-sm"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-sky-100/65">
                      {stat.label}
                    </div>
                    <div className="mt-0.5 text-2xl font-bold leading-none tabular-nums text-white">
                      {stat.value}
                    </div>
                  </div>
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${stat.iconClass}`}
                  >
                    <Icon className="h-4 w-4" />
                  </span>
                </div>
                <div className="mt-1.5 text-[10.5px] text-sky-100/60">
                  {stat.hint}
                </div>
              </div>
            );
          })}
        </div>

        {keysLoaded && !activeProviderReady && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200/80 bg-amber-50/95 px-3.5 py-2.5 text-[11.5px] text-amber-950 shadow-sm">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>
                Nhà cung cấp AI đang chọn (
                <strong>{activeProvider.toUpperCase()}</strong>) chưa có API
                Key trên máy chủ. Các tác vụ <strong>Format Word</strong> và{' '}
                <strong>SPSS + Cắt ảnh bảng Data Lab</strong> vẫn chạy bình
                thường, nhưng để chạy{' '}
                <strong>
                  Săn nguồn / Viết bài / Google Form AI / Slide
                </strong>{' '}
                hãy nạp thêm API Key (Perplexity, Gemini, OpenAI hoặc Claude).
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenApi}
              className="btn-press rounded-xl bg-amber-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-amber-700"
            >
              Nạp API Key ngay
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 inline-flex items-center gap-1.5 text-[10.5px] font-semibold text-sky-100/70">
            <Sparkles className="h-3.5 w-3.5 text-sky-200" />
            <span>Mẫu giao việc nhanh:</span>
          </span>
          {quickScenarios.map((scenario) => (
            <button
              key={scenario.id}
              type="button"
              title={scenario.prompt}
              onClick={() => onPickScenario(scenario.prompt)}
              className="rounded-full border border-white/15 bg-white/[0.07] px-2.5 py-1 text-[10.5px] font-semibold text-sky-50 transition-colors hover:border-sky-300/50 hover:bg-white/15"
            >
              {scenario.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

export interface MissionPipelineRailProps {
  mission: DispatchMission;
  activeTab: PipelineTargetTab;
  running?: boolean;
  reviewing?: boolean;
  onOpenTab: (tab: PipelineTargetTab) => void;
}

export function MissionPipelineRail({
  mission,
  activeTab,
  running,
  reviewing,
  onOpenTab,
}: MissionPipelineRailProps) {
  const pipeline = useMemo(
    () => buildMissionPipeline(mission, { running, reviewing }),
    [mission, running, reviewing]
  );

  return (
    <section
      data-dispatch-pipeline="true"
      aria-label="Tiến trình hồ sơ"
      className="overflow-hidden rounded-2xl border border-[#D5E2F6] bg-white shadow-[0_10px_30px_-24px_rgba(10,22,46,0.35)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#E7EEF9] bg-[#F8FBFF] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#0B2559] text-white shadow-sm">
            <ListChecks className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#12489B]">
              Tiến trình hồ sơ
            </div>
            <div className="truncate text-xs font-bold text-[#0B2559]">
              {mission.title}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {pipeline.statusChips.map((chip) => (
            <span
              key={chip.label}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10.5px] font-semibold ${PIPELINE_CHIP_LIGHT[chip.tone]}`}
            >
              <span className="opacity-70">{chip.label}:</span>
              <span>{chip.value}</span>
            </span>
          ))}
          <span className="rounded-full bg-[#EEF4FF] px-2.5 py-1 text-[10.5px] font-bold tabular-nums text-[#12489B]">
            {pipeline.completedSteps}/{pipeline.totalSteps} bước
          </span>
        </div>
      </div>

      <div className="space-y-3 px-4 py-3">
        {pipeline.attentionNote && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-[11.5px] text-amber-950">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span>{pipeline.attentionNote}</span>
          </div>
        )}

        <ol className={`grid grid-cols-2 gap-2 sm:grid-cols-3 ${pipeline.totalSteps === 3 ? '' : pipeline.totalSteps === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-4 xl:grid-cols-7'}`}>
          {pipeline.steps.map((step, index) => {
            const isCurrent = activeTab === step.targetTab;
            return (
              <li key={step.id} className="min-w-0">
                <button
                  type="button"
                  data-step-id={step.id}
                  data-step-state={step.state}
                  data-step-target={step.targetTab}
                  data-active-tab={isCurrent ? 'true' : 'false'}
                  title={`${step.label} — ${step.detail}`}
                  onClick={() => onOpenTab(step.targetTab)}
                  className={`group flex h-full w-full flex-col gap-1.5 rounded-xl border px-2.5 py-2 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12489B]/50 ${
                    STEP_STATE_CARD[step.state]
                  } ${isCurrent ? 'ring-2 ring-[#12489B]/25 ring-offset-1' : ''}`}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${STEP_STATE_ICON[step.state]}`}
                    >
                      {step.state === 'done' ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : step.state === 'attention' ? (
                        <AlertTriangle className="h-3 w-3" />
                      ) : step.state === 'active' ? (
                        <Activity className="h-3.5 w-3.5 animate-pulse motion-reduce:animate-none" />
                      ) : (
                        <span className="text-[9px] font-bold">
                          {index + 1}
                        </span>
                      )}
                    </span>
                    <span className="truncate text-[11px] font-bold">
                      {step.label}
                    </span>
                  </span>
                  <span className="line-clamp-2 text-[10px] leading-snug text-slate-500 group-hover:text-slate-600">
                    {step.detail}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

export interface MissionHistoryRailProps {
  missions: readonly DispatchMission[];
  activeMissionId: string;
  onSelectMission: (id: string) => void;
  onDeleteMission: (id: string) => void;
  onNewMission: () => void;
}

export function MissionHistoryRail({
  missions,
  activeMissionId,
  onSelectMission,
  onDeleteMission,
  onNewMission,
}: MissionHistoryRailProps) {
  const [query, setQuery] = useState('');
  const [bucketFilter, setBucketFilter] = useState<'all' | MissionHistoryBucket>(
    'all'
  );

  const bucketCounts = useMemo(() => {
    const counts: Record<MissionHistoryBucket, number> = {
      active: 0,
      attention: 0,
      done: 0,
      draft: 0,
    };
    for (const mission of missions) {
      counts[classifyMissionBucket(mission)] += 1;
    }
    return counts;
  }, [missions]);

  const groups = useMemo(() => {
    const filtered = filterMissions(missions, query).filter(
      (mission) =>
        bucketFilter === 'all' ||
        classifyMissionBucket(mission) === bucketFilter
    );
    return groupMissionsByBucket(filtered);
  }, [missions, query, bucketFilter]);

  const hasFilters = query.trim().length > 0 || bucketFilter !== 'all';

  return (
    <aside
      data-dispatch-history="true"
      className="min-w-0 space-y-2.5 rounded-2xl border border-[#D5E2F6] bg-white p-3 shadow-[0_10px_30px_-24px_rgba(10,22,46,0.35)] xl:sticky xl:top-4 xl:col-span-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#EEF4FF] text-[#12489B]">
            <History className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="truncate text-xs font-bold text-[#0B2559]">
              Hồ sơ Nhiệm vụ ({missions.length})
            </div>
            <div className="text-[10px] text-slate-500">
              Lọc theo tiến độ và trạng thái
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onNewMission}
          className="btn-press inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#0B2559] px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-[#12489B]"
        >
          <Plus className="h-3 w-3" /> Mới
        </button>
      </div>

      <label className="flex items-center gap-2 rounded-xl border border-[#D5E2F6] bg-[#F8FBFF] px-2.5 py-1.5 focus-within:border-[#12489B] focus-within:ring-2 focus-within:ring-[#12489B]/10">
        <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        <span className="sr-only">Tìm nhiệm vụ</span>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Tìm theo tên, playbook, trạng thái…"
          aria-label="Tìm nhiệm vụ"
          className="w-full min-w-0 bg-transparent text-[11px] text-slate-800 placeholder:text-slate-400 focus:outline-none"
        />
        {query && (
          <button
            type="button"
            aria-label="Xóa từ khóa tìm kiếm"
            onClick={() => setQuery('')}
            className="text-slate-400 hover:text-slate-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </label>

      <div
        role="group"
        aria-label="Lọc nhiệm vụ theo nhóm"
        className="flex flex-wrap gap-1"
      >
        <button
          type="button"
          onClick={() => setBucketFilter('all')}
          aria-pressed={bucketFilter === 'all'}
          className={`rounded-full border px-2 py-1 text-[10px] font-bold transition-colors ${
            bucketFilter === 'all'
              ? 'border-[#0B2559] bg-[#0B2559] text-white'
              : 'border-[#DDE7F5] bg-white text-slate-600 hover:border-[#B6CCEC] hover:text-[#0B2559]'
          }`}
        >
          Tất cả ({missions.length})
        </button>
        {MISSION_BUCKET_ORDER.map((bucket) => (
          <button
            key={bucket}
            type="button"
            onClick={() => setBucketFilter(bucket)}
            aria-pressed={bucketFilter === bucket}
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[10px] font-bold transition-colors ${
              bucketFilter === bucket
                ? 'border-[#0B2559] bg-[#0B2559] text-white'
                : 'border-[#DDE7F5] bg-white text-slate-600 hover:border-[#B6CCEC] hover:text-[#0B2559]'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${BUCKET_ACCENT[bucket].dot}`}
            />
            {MISSION_BUCKET_LABEL[bucket]} ({bucketCounts[bucket]})
          </button>
        ))}
      </div>

      <div className="dispatch-scroll max-h-[560px] space-y-3 overflow-y-auto pr-0.5">
        {groups.length === 0 ? (
          <div className="space-y-1.5 rounded-xl border border-dashed border-[#C9D9F0] bg-[#F8FBFF] px-3 py-6 text-center">
            <FolderOpen className="mx-auto h-5 w-5 text-[#12489B]/60" />
            <div className="text-[11.5px] font-semibold text-slate-600">
              {missions.length === 0
                ? 'Chưa có nhiệm vụ nào.'
                : 'Không tìm thấy nhiệm vụ phù hợp.'}
            </div>
            {missions.length === 0 ? (
              <p className="text-[10.5px] text-slate-400">
                Gửi yêu cầu đầu tiên cho Trưởng phòng để bắt đầu.
              </p>
            ) : hasFilters ? (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setBucketFilter('all');
                }}
                className="text-[10.5px] font-bold text-[#12489B] hover:underline"
              >
                Xóa bộ lọc
              </button>
            ) : null}
          </div>
        ) : (
          groups.map((group) => {
            const accent = BUCKET_ACCENT[group.bucket];
            return (
              <div
                key={group.bucket}
                data-bucket={group.bucket}
                className="space-y-1.5"
              >
                <div className="flex items-center justify-between px-0.5">
                  <span
                    className={`inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.1em] ${accent.text}`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${accent.dot}`}
                    />
                    {group.label}
                  </span>
                  <span className="text-[10px] font-bold tabular-nums text-slate-400">
                    {group.missions.length}
                  </span>
                </div>

                {group.missions.map((mission) => {
                  const active = mission.id === activeMissionId;
                  const delivery = deliveryStatus(mission);
                  const statusText =
                    mission.status === 'completed'
                      ? delivery.label
                      : MISSION_STATUS_LABEL[mission.status];
                  const review = mission.blackboard.independentReview;
                  const openReview = review
                    ? review.openCritical + review.openMajor + review.openMinor
                    : null;
                  return (
                    <div
                      key={mission.id}
                      className={`group relative rounded-xl border p-2.5 transition-all ${
                        active
                          ? 'border-[#12489B] bg-[#EEF4FF] shadow-[inset_3px_0_0_#12489B]'
                          : 'border-[#E2EAF7] bg-white hover:border-[#B6CCEC] hover:bg-[#F8FBFF]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectMission(mission.id)}
                        aria-current={active ? 'true' : undefined}
                        className="block w-full pr-6 text-left focus-visible:outline-none"
                      >
                        <div className="line-clamp-2 text-[11.5px] font-bold leading-snug text-slate-900">
                          {mission.title}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                          <span className="rounded-md border border-[#DDE7F5] bg-[#F8FBFF] px-1.5 py-0.5 font-semibold text-slate-600">
                            {playbookLabel(mission.workOrder.playbookId)}
                          </span>
                          <span
                            className={`inline-flex max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 font-bold ${accent.chip}`}
                          >
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${accent.dot}`}
                            />
                            <span className="truncate">{statusText}</span>
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-slate-400">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {formatRelativeTime(mission.updatedAt) || '—'}
                          </span>
                          {openReview !== null && (
                            <span
                              className={`inline-flex items-center gap-1 font-semibold ${
                                openReview > 0
                                  ? 'text-amber-700'
                                  : 'text-emerald-700'
                              }`}
                            >
                              <ShieldCheck className="h-3 w-3" />
                              {openReview > 0
                                ? `${openReview} phiếu mở`
                                : 'Hết phiếu mở'}
                            </span>
                          )}
                        </div>
                      </button>
                      <button
                        type="button"
                        aria-label="Xóa nhiệm vụ"
                        title="Xóa nhiệm vụ"
                        onClick={(event) => {
                          event.stopPropagation();
                          onDeleteMission(mission.id);
                        }}
                        className="absolute right-1.5 top-1.5 rounded-lg p-1 text-slate-300 transition-colors hover:bg-rose-50 hover:text-rose-600 focus-visible:text-rose-600 focus-visible:outline-none sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}

export interface AgentRosterStripProps {
  agents: Record<DispatchAgentRole, AgentActivityState>;
  selectedRole: DispatchAgentRole;
  onSelectRole: (role: DispatchAgentRole) => void;
}

export function AgentRosterStrip({
  agents,
  selectedRole,
  onSelectRole,
}: AgentRosterStripProps) {
  const counts = countAgentStatuses(agents);
  const busyCount = counts.running + counts.walking + counts.queued;

  return (
    <section className="space-y-2.5 rounded-2xl border border-[#D5E2F6] bg-white p-3.5 shadow-[0_10px_30px_-24px_rgba(10,22,46,0.35)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-[#EEF4FF] text-[#12489B]">
            <Users className="h-3.5 w-3.5" />
          </span>
          <div>
            <div className="text-[11.5px] font-bold text-[#0B2559]">
              Đội hình trực ban
            </div>
            <div className="text-[10px] text-slate-500">
              {busyCount} đang bận · {counts.completed} hoàn tất ·{' '}
              {counts.idle} đang chờ · {counts.error} gặp lỗi
            </div>
          </div>
        </div>
        <span className="text-[10px] text-slate-400">
          Chọn phòng ban để xem bàn làm việc
        </span>
      </div>

      <div
        role="group"
        aria-label="Chọn phòng ban"
        className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-5"
      >
        {OFFICE_ROLES_ORDERED.map((role) => {
          const seat = OFFICE_ROSTER[role];
          const agent = agents[role];
          const selected = role === selectedRole;
          return (
            <button
              key={role}
              type="button"
              data-agent-role={role}
              aria-pressed={selected}
              onClick={() => onSelectRole(role)}
              title={`${seat.displayName} · ${seat.shortTitle} — ${agentStatusLabel(agent.status)}`}
              className={`flex min-w-0 items-center gap-1.5 rounded-xl border px-2 py-1.5 text-left transition-all ${
                selected
                  ? 'border-[#12489B] bg-[#EEF4FF] shadow-[inset_0_0_0_1px_rgba(18,72,155,0.25)]'
                  : 'border-[#E2EAF7] bg-white hover:border-[#B6CCEC] hover:bg-[#F8FBFF]'
              }`}
            >
              <span
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[9px] font-bold text-white"
                style={{ backgroundColor: seat.primaryColor }}
              >
                {seat.roomCode.split('-')[0]}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${AGENT_STATUS_DOT[agent.status]}`}
                  />
                  <span className="truncate text-[10px] font-bold text-slate-800">
                    {seat.shortTitle}
                  </span>
                </span>
                <span className="block truncate text-[9.5px] text-slate-500">
                  {agentStatusLabel(agent.status)}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export interface WorkstationInspectorProps {
  seat: OfficeSeatDefinition;
  agent: AgentActivityState;
  modelLabel: string;
  onOpenRoleMatrix: () => void;
}

export function WorkstationInspector({
  seat,
  agent,
  modelLabel,
  onOpenRoleMatrix,
}: WorkstationInspectorProps) {
  const progress = Math.max(0, Math.min(100, Math.round(agent.progressPct)));
  const statusLabel = agentStatusLabel(agent.status);

  return (
    <section className="overflow-hidden rounded-2xl border border-[#D5E2F6] bg-white shadow-[0_10px_30px_-24px_rgba(10,22,46,0.35)]">
      <div className="h-1 w-full" style={{ backgroundColor: seat.primaryColor }} />
      <div className="space-y-3.5 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-xs font-bold text-white shadow-sm"
              style={{ backgroundColor: seat.primaryColor }}
            >
              {seat.roomCode}
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-[#0B2559]">
                {seat.displayName} — {seat.shortTitle}
              </div>
              <div className="text-[11px] text-slate-500">
                {seat.departmentName} · Công cụ: {seat.toolLabel}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenRoleMatrix}
              className="btn-press inline-flex items-center gap-1 rounded-full border border-[#CFE0F7] bg-[#EEF4FF] px-2.5 py-1 text-[10.5px] font-bold text-[#12489B] hover:bg-[#E0ECFF]"
            >
              <Cpu className="h-3 w-3" />
              <span>{modelLabel}</span>
            </button>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10.5px] font-bold ${AGENT_STATUS_PILL[agent.status]}`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${AGENT_STATUS_DOT[agent.status]}`}
              />
              {progress}% · {statusLabel}
            </span>
          </div>
        </div>

        <div className="space-y-1.5">
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            aria-label={`Tiến độ ${seat.shortTitle}`}
            className="h-2 overflow-hidden rounded-full bg-[#EDF3FC]"
          >
            <div
              className="h-full rounded-full transition-[width] duration-500"
              style={{ width: `${progress}%`, backgroundColor: seat.primaryColor }}
            />
          </div>
          <p className="text-xs leading-relaxed text-slate-600">
            {seat.description}
          </p>
        </div>

        {agent.status === 'error' && agent.errorMsg && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] text-rose-900">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              <strong>Lỗi thực thi:</strong> {agent.errorMsg}
            </span>
          </div>
        )}

        {agent.tokenUsage && (
          <div className="space-y-2 rounded-2xl bg-gradient-to-br from-[#071636] to-[#0B2559] p-3 text-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
              <div className="font-mono">
                <span className="font-bold text-sky-300">
                  {agent.tokenUsage.provider.toUpperCase()}
                </span>
                <span className="text-slate-400"> · </span>
                <span>{agent.tokenUsage.model}</span>
                <span className="text-slate-400"> · </span>
                <span className="text-slate-300">
                  {agent.tokenUsage.callsCount} lượt gọi
                </span>
              </div>
              <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-sky-200/80">
                Token thực tế
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-white/[0.06] px-2 py-1.5">
                <div className="text-[9.5px] uppercase tracking-wide text-sky-200/60">
                  Vào
                </div>
                <div className="font-mono text-xs font-bold text-sky-100">
                  {agent.tokenUsage.promptTokens.toLocaleString('vi-VN')}
                </div>
              </div>
              <div className="rounded-xl bg-white/[0.06] px-2 py-1.5">
                <div className="text-[9.5px] uppercase tracking-wide text-sky-200/60">
                  Ra
                </div>
                <div className="font-mono text-xs font-bold text-sky-100">
                  {agent.tokenUsage.completionTokens.toLocaleString('vi-VN')}
                </div>
              </div>
              <div className="rounded-xl bg-emerald-400/10 px-2 py-1.5">
                <div className="text-[9.5px] uppercase tracking-wide text-emerald-200/70">
                  Tổng
                </div>
                <div className="font-mono text-xs font-bold text-emerald-200">
                  {agent.tokenUsage.totalTokens.toLocaleString('vi-VN')}
                </div>
              </div>
            </div>
          </div>
        )}

        {agent.assignedTicket && (
          <div className="space-y-1.5 rounded-2xl border border-[#CFE0F7] bg-[#F4F8FE] p-3 text-[11.5px]">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#0B2559]">
              <ClipboardList className="h-3.5 w-3.5 text-[#12489B]" />
              <span>Phiếu giao việc từ Trưởng phòng</span>
            </div>
            <div className="text-slate-800">
              <strong>Mục tiêu:</strong> {agent.assignedTicket.objective}
            </div>
            {agent.assignedTicket.inputsRequired.length > 0 && (
              <div className="text-slate-700">
                <strong>Đầu vào:</strong>{' '}
                {agent.assignedTicket.inputsRequired.join(' · ')}
              </div>
            )}
            <div className="text-slate-700">
              <strong>Sản phẩm bàn giao:</strong>{' '}
              {agent.assignedTicket.deliverables.join(' · ')}
            </div>
            <div className="text-emerald-800">
              <strong>Tiêu chí nghiệm thu:</strong>{' '}
              {agent.assignedTicket.acceptanceCriteria.join(' · ')}
            </div>
          </div>
        )}

        <div className="space-y-1.5 rounded-2xl border border-[#E2EAF7] bg-[#F8FBFF] p-3">
          <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-slate-500">
            Nhật ký thao tác trực tiếp tại bàn ({agent.logs.length} bước)
          </div>
          {agent.logs.length === 0 ? (
            <div className="text-xs text-slate-400">
              {agent.lastActionSummary}
            </div>
          ) : (
            <ul className="dispatch-scroll max-h-36 space-y-1.5 overflow-y-auto pr-1 text-[11.5px] text-slate-700">
              {agent.logs.map((log, index) => (
                <li key={index} className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  <span>{log}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

export interface WorkspaceTabItem {
  id: PipelineTargetTab;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
  count?: number;
}

export interface WorkspaceTabBarProps {
  tabs: readonly WorkspaceTabItem[];
  activeTab: PipelineTargetTab;
  onSelectTab: (tab: PipelineTargetTab) => void;
}

export function WorkspaceTabBar({
  tabs,
  activeTab,
  onSelectTab,
}: WorkspaceTabBarProps) {
  return (
    <div
      role="tablist"
      aria-label="Không gian làm việc"
      className="dispatch-scroll flex items-center gap-1 overflow-x-auto rounded-2xl border border-[#D5E2F6] bg-white p-1.5 shadow-[0_10px_30px_-24px_rgba(10,22,46,0.35)]"
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const active = tab.id === activeTab;
        const count = typeof tab.count === 'number' ? tab.count : null;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`dispatch-tab-${tab.id}`}
            data-tab-id={tab.id}
            aria-selected={active}
            aria-controls={`dispatch-tabpanel-${tab.id}`}
            aria-label={count === null ? tab.label : `${tab.label}: ${count}`}
            title={tab.label}
            onClick={() => onSelectTab(tab.id)}
            className={`inline-flex min-w-fit flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-[11.5px] font-bold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12489B]/40 ${
              active
                ? 'bg-gradient-to-r from-[#0B2559] to-[#12489B] text-white shadow-[0_6px_16px_-10px_rgba(11,37,89,0.9)]'
                : 'text-slate-600 hover:bg-[#F1F6FD] hover:text-[#0B2559]'
            }`}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span>{tab.shortLabel}</span>
            {count !== null && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                  active
                    ? 'bg-white/15 text-white'
                    : 'bg-[#EEF4FF] text-[#12489B]'
                }`}
              >
                {count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
