import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BarChart3,
  BookOpen,
  Brain,
  Layers,
  Users,
} from 'lucide-react';
import {
  createInitialAgentStates,
} from '../../src/lib/dispatchRoom/chiefDispatcher';
import { createMissionFromInput } from '../../src/lib/dispatchRoom/orchestrator';
import {
  OFFICE_ROLES_ORDERED,
  OFFICE_ROSTER,
  type AgentActivityState,
  type DispatchMission,
} from '../../src/lib/dispatchRoom/types';
import {
  AGENT_STATUS_LABEL,
  MISSION_BUCKET_LABEL,
  agentStatusLabel,
  buildMissionPipeline,
  classifyMissionBucket,
  countAgentStatuses,
  filterMissions,
  formatRelativeTime,
  groupMissionsByBucket,
  summarizeMissions,
} from '../../src/lib/dispatchRoom/workspaceOverview';
import {
  AgentRosterStrip,
  DispatchHeroHeader,
  MissionHistoryRail,
  MissionPipelineRail,
  WorkstationInspector,
  WorkspaceTabBar,
} from '../../src/components/admin/dispatchRoom/DispatchWorkspaceChrome';

import {
  createSessionFromWorkOrder,
} from '../../src/lib/dispatchRoom/specialistWorkers';
import { createManuscriptVersion } from '../../src/lib/dispatchRoom/independentReview';
import type { MissionBlueprint } from '../../src/lib/dispatchRoom/types';

const NOW = '2026-12-21T10:00:00.000Z';

function baseMission(id: string, title = `Nhiệm vụ ${id}`): DispatchMission {
  const mission = createMissionFromInput({
    prompt: 'Write a report on change management',
    uploadedFiles: [],
  });
  mission.id = id;
  mission.title = title;
  mission.updatedAt = NOW;
  return mission;
}

function markTechnicalPass(mission: DispatchMission): void {
  mission.workOrder.playbookId = 'full_research_dag';
  const criteria = ['P1: Compare drivers for change.', 'P2: Explain the impact.'];
  const bb = mission.blackboard;
  const session = createSessionFromWorkOrder(mission.workOrder, bb);
  mission.workOrder.blueprint = {
    ...mission.workOrder.blueprint,
    rubricCriteria: criteria,
  } as MissionBlueprint;
  session.outline = [
    {
      id: 'intro',
      order: 1,
      title: 'Introduction',
      headingLevel: 'h1',
      targetWords: 40,
      guidanceNotes: criteria.join('\n'),
      content: 'Regional depots coordinate handovers (Smith, 2024).',
      status: 'completed',
    },
  ];
  bb.writerSession = session;
  const version = createManuscriptVersion(session, 'writer_draft', 1);
  bb.manuscriptVersions = [version];
  bb.independentReview = {
    id: 'review',
    versionId: version.id,
    round: 1,
    createdAt: version.createdAt,
    reviewer: 'ai_assisted',
    coverageComplete: true,
    hasOfficialRubric: true,
    rubricNotice: '',
    criteriaMatrix: criteria.map((criterion) => ({
      criterion,
      sectionId: 'intro',
      sectionTitle: 'Introduction',
      locationLabel: 'Introduction, paragraph 1',
      evidence: session.outline[0].content,
      gap: '',
      owner: 'author',
      closureCondition: 'Read the evidence.',
      hasSection: true,
      academicallyMet: 'not_assessed',
      status: 'located',
      kind: 'official',
    })),
    findings: [],
    notes: [],
    openCritical: 0,
    openMajor: 0,
    openMinor: 0,
    closedCount: 0,
    budget: { roundsUsed: 1, maxRounds: 2, exhausted: false },
  };
  mission.blackboard.auditSummary = {
    passed: true,
    totalIssuesFound: 0,
    patchedCount: 0,
    wordCountActual: 1500,
    wordCountTarget: 1500,
    dataConsistencyChecked: false,
    notes: [],
    blockers: [],
    factAudit: {
      totalInTextCitations: 2,
      verifiedCitations: 2,
      unverifiedCitations: [],
      rewrittenSections: [],
      passed: true,
      status: 'verified',
      claimStatus: 'not_assessed',
    },
  };
}

test('workspace overview summarizes missions and groups them by operational bucket', () => {
  const running = baseMission('run', 'Tiểu luận SERVQUAL');
  running.status = 'running';
  running.updatedAt = '2026-12-21T09:00:00.000Z';

  const attention = baseMission('att', 'Báo cáo dữ liệu thứ cấp');
  attention.status = 'error';
  attention.updatedAt = '2026-12-21T09:30:00.000Z';

  const done = baseMission('done', 'Nghiên cứu thay đổi tổ chức');
  done.status = 'completed';
  done.updatedAt = '2026-12-20T08:00:00.000Z';
  markTechnicalPass(done);

  const draft = baseMission('draft', 'Định dạng Word');
  draft.status = 'draft';
  draft.updatedAt = '2026-12-19T08:00:00.000Z';

  const summary = summarizeMissions([draft, done, attention, running]);
  assert.deepEqual(summary, { total: 4, running: 1, needsAttention: 1, technicalPass: 1 });

  assert.equal(classifyMissionBucket(running), 'active');
  assert.equal(classifyMissionBucket(attention), 'attention');
  assert.equal(classifyMissionBucket(done), 'done');
  assert.equal(classifyMissionBucket(draft), 'draft');

  const groups = groupMissionsByBucket([draft, done, attention, running]);
  assert.deepEqual(
    groups.map((group) => group.bucket),
    ['active', 'attention', 'done', 'draft']
  );
  assert.deepEqual(
    groups.map((group) => group.label),
    ['Đang vận hành', 'Cần bạn xử lý', 'Đã hoàn tất', 'Bản nháp']
  );
  assert.equal(MISSION_BUCKET_LABEL.attention, 'Cần bạn xử lý');

  // Newer missions sort first inside a bucket.
  const newerError = baseMission('att2', 'Lỗi mới hơn');
  newerError.status = 'error';
  newerError.updatedAt = '2026-12-21T09:45:00.000Z';
  const attentionGroup = groupMissionsByBucket([attention, newerError])[0];
  assert.deepEqual(attentionGroup.missions.map((mission) => mission.id), ['att2', 'att']);
});

test('workspace overview searches by Vietnamese title and playbook label', () => {
  const formatMission = baseMission('fmt', 'Chuẩn hóa báo cáo');
  formatMission.workOrder.playbookId = 'express_format';
  const researchMission = baseMission('res', 'Phân tích chính sách');
  researchMission.workOrder.playbookId = 'full_research_dag';

  assert.deepEqual(filterMissions([formatMission, researchMission], '').map((m) => m.id), ['fmt', 'res']);
  assert.deepEqual(filterMissions([formatMission, researchMission], 'chuẩn hóa').map((m) => m.id), ['fmt']);
  assert.deepEqual(filterMissions([formatMission, researchMission], 'nghiên cứu đầy đủ').map((m) => m.id), ['res']);
  assert.deepEqual(filterMissions([formatMission, researchMission], 'không tồn tại'), []);
});

test('workspace overview formats relative time and agent status labels', () => {
  const now = Date.parse(NOW);
  assert.equal(formatRelativeTime('2026-12-21T09:59:40.000Z', now), 'vừa xong');
  assert.equal(formatRelativeTime('2026-12-21T09:55:00.000Z', now), '5 phút trước');
  assert.equal(formatRelativeTime('2026-12-21T07:00:00.000Z', now), '3 giờ trước');
  assert.equal(formatRelativeTime('2026-12-19T10:00:00.000Z', now), '2 ngày trước');
  assert.equal(formatRelativeTime('not-a-date', now), '');

  assert.equal(agentStatusLabel('running'), 'Đang thực thi');
  assert.equal(agentStatusLabel('completed'), 'Hoàn tất');
  assert.equal(agentStatusLabel('unknown_state'), 'unknown_state');
  for (const [status, label] of Object.entries(AGENT_STATUS_LABEL)) {
    assert.ok(label.length > 0, `${status} needs a Vietnamese label`);
    assert.notEqual(label, status);
  }

  const agents = createInitialAgentStates(OFFICE_ROLES_ORDERED);
  const idleCounts = countAgentStatuses(agents);
  assert.equal(idleCounts.idle, OFFICE_ROLES_ORDERED.length);
  const runningAgents: Record<typeof OFFICE_ROLES_ORDERED[number], AgentActivityState> = {
    ...agents,
    chief_dispatcher: { ...agents.chief_dispatcher, status: 'running' },
    data_specialist: { ...agents.data_specialist, status: 'completed' },
  };
  const activeCounts = countAgentStatuses(runningAgents);
  assert.equal(activeCounts.idle, OFFICE_ROLES_ORDERED.length - 2);
  assert.equal(activeCounts.running, 1);
  assert.equal(activeCounts.completed, 1);
});

test('mission pipeline rail renders seven clickable stages, chips and attention note', () => {
  const mission = baseMission('p1', 'Tiểu luận SERVQUAL');
  mission.status = 'running';
  mission.readiness = { ...mission.readiness, ready: true, questions: [] };
  mission.blackboard.pendingRevisions = [
    {
      findingId: 'RF-1-1',
      baseVersionId: 'v1',
      proposedText: 'Đoạn sửa',
      paragraphIndex: 1,
      sectionId: 'sec_1',
      significantChanges: ['certainty'],
      createdAt: NOW,
    },
  ];
  const pipeline = buildMissionPipeline(mission);
  assert.deepEqual(
    pipeline.steps.map((step) => step.id),
    ['brief', 'dispatch', 'evidence', 'draft', 'audit', 'review', 'delivery']
  );
  assert.deepEqual(
    pipeline.steps.map((step) => step.label),
    ['Đọc đề', 'Phân công', 'Nguồn & Dữ liệu', 'Dàn ý & Bản thảo', 'Kiểm định kỹ thuật', 'Phản biện độc lập', 'Bàn giao']
  );
  assert.deepEqual(
    pipeline.statusChips.map((chip) => chip.label),
    ['Vận hành', 'Kiểm định kỹ thuật', 'Phản biện học thuật']
  );
  assert.equal(pipeline.totalSteps, 7);

  const html = renderToStaticMarkup(
    createElement(MissionPipelineRail, {
      mission,
      activeTab: 'draft',
      onOpenTab: () => {},
    })
  );
  assert.match(html, /data-dispatch-pipeline="true"/);
  for (const id of ['brief', 'dispatch', 'evidence', 'draft', 'audit', 'review', 'delivery']) {
    assert.match(html, new RegExp(`data-step-id="${id}"`));
  }
  assert.match(html, /data-step-id="brief"[^>]*data-step-state="done"/);
  assert.match(html, /data-step-id="review"[^>]*data-step-state="pending"/);
  assert.match(html, /data-step-id="draft"[^>]*data-active-tab="true"/);
  assert.match(html, /data-step-id="delivery"[^>]*data-step-target="exports"/);
  assert.match(html, /Tiến trình hồ sơ/);
  assert.match(html, /Vận hành/);
  assert.match(html, /Kiểm định kỹ thuật/);
  assert.match(html, /Phản biện học thuật/);
  assert.match(html, /Chưa chạy phản biện độc lập/);
  assert.match(html, /1 thay đổi trọng yếu đang chờ tác giả duyệt/);
});

test('hero header presents stats, quick scenarios and API readiness warning', () => {
  const running = baseMission('a');
  running.status = 'running';
  const attention = baseMission('b');
  attention.status = 'error';
  const done = baseMission('c');
  done.status = 'completed';
  markTechnicalPass(done);

  const baseProps = {
    missions: [running, attention, done],
    keysLoaded: true,
    activeProvider: 'perplexity',
    activeProviderReady: false,
    vaultNoteCount: 5,
    officeViewMode: '3d' as const,
    historyOpen: false,
    quickScenarios: [
      { id: 'spss_crop', label: 'Chạy SPSS & Cắt ảnh bảng Data Lab', prompt: 'prompt' },
    ],
    onSetOfficeViewMode: () => {},
    onOpenRoleMatrix: () => {},
    onToggleHistory: () => {},
    onOpenVault: () => {},
    onOpenApi: () => {},
    onPickScenario: () => {},
  };
  const html = renderToStaticMarkup(createElement(DispatchHeroHeader, baseProps));
  assert.match(html, /Phòng Điều Phối Học Thuật Đa Tác Tử · Văn phòng 3D \/ 2D/);
  assert.match(html, /Trung tâm Điều phối Trợ lý &amp; 10 Phòng ban Chuyên trách/);
  assert.match(html, /aria-label="Tổng hồ sơ: 3"/);
  assert.match(html, /aria-label="Đang vận hành: 1"/);
  assert.match(html, /aria-label="Cần bạn xử lý: 1"/);
  assert.match(html, /aria-label="Qua kiểm định kỹ thuật: 1"/);
  assert.match(html, /Không phải điểm học thuật/);
  assert.match(html, /chưa có API Key trên máy chủ/);
  assert.match(html, /Nạp API Key ngay/);
  assert.match(html, /Mẫu giao việc nhanh:/);
  assert.match(html, /Chạy SPSS &amp; Cắt ảnh bảng Data Lab/);
  assert.match(html, /API theo Chức vụ/);
  assert.match(html, /Lịch sử \(3\)/);
  assert.match(html, /Obsidian \(5 ghi chú\)/);
  assert.match(html, /Thiếu API Key \(PERPLEXITY\)/);

  const readyHtml = renderToStaticMarkup(
    createElement(DispatchHeroHeader, {
      ...baseProps,
      activeProvider: 'gemini',
      activeProviderReady: true,
      historyOpen: true,
    })
  );
  assert.match(readyHtml, /API Ready: GEMINI/);
  assert.doesNotMatch(readyHtml, /Nạp API Key ngay/);
  assert.match(readyHtml, /Lịch sử \(3\)/);

  const loadingHtml = renderToStaticMarkup(
    createElement(DispatchHeroHeader, { ...baseProps, keysLoaded: false })
  );
  assert.match(loadingHtml, /Đang kiểm tra API Key/);
  assert.doesNotMatch(loadingHtml, /Nạp API Key ngay/);
});

test('history rail groups missions with Vietnamese labels, search, filters and delete actions', () => {
  const running = baseMission('a', 'Tiểu luận SERVQUAL');
  running.status = 'running';
  const failed = baseMission('b', 'Báo cáo phân tích dữ liệu');
  failed.status = 'error';
  failed.workOrder.playbookId = 'express_data';
  const draft = baseMission('c', 'Định dạng Word');
  draft.status = 'draft';
  draft.workOrder.playbookId = 'express_format';

  const html = renderToStaticMarkup(
    createElement(MissionHistoryRail, {
      missions: [running, failed, draft],
      activeMissionId: 'a',
      onSelectMission: () => {},
      onDeleteMission: () => {},
      onNewMission: () => {},
    })
  );
  assert.match(html, /Hồ sơ Nhiệm vụ/);
  assert.match(html, /Tìm nhiệm vụ/);
  assert.match(html, /Tất cả \(3\)/);
  assert.match(html, /Nghiên cứu đầy đủ/);
  assert.match(html, /Phân tích dữ liệu nhanh/);
  assert.match(html, /Định dạng nhanh/);
  assert.doesNotMatch(html, /full_research_dag|express_data|express_format/);
  assert.doesNotMatch(html, />running</);
  assert.match(html, /Gặp lỗi/);
  assert.match(html, /data-bucket="active"/);
  assert.match(html, /data-bucket="attention"/);
  assert.match(html, /data-bucket="draft"/);
  assert.match(html, /aria-current="true"/);
  assert.equal((html.match(/aria-label="Xóa nhiệm vụ"/g) || []).length, 3);

  const emptyHtml = renderToStaticMarkup(
    createElement(MissionHistoryRail, {
      missions: [],
      activeMissionId: '',
      onSelectMission: () => {},
      onDeleteMission: () => {},
      onNewMission: () => {},
    })
  );
  assert.match(emptyHtml, /Chưa có nhiệm vụ nào/);
});

test('workstation inspector and roster strip render Vietnamese status, telemetry and ticket', () => {
  const agents = createInitialAgentStates(OFFICE_ROLES_ORDERED);
  const chief: AgentActivityState = {
    ...agents.chief_dispatcher,
    status: 'running',
    progressPct: 42,
    logs: ['Đã đọc đề bài', 'Đã phân tích rubric'],
    assignedTicket: {
      role: 'chief_dispatcher',
      objective: 'Lập kế hoạch điều phối',
      inputsRequired: ['Đề bài'],
      deliverables: ['Phiếu điều phối'],
      acceptanceCriteria: ['Đủ mục tiêu'],
      forbiddenPatterns: [],
    },
    tokenUsage: {
      provider: 'perplexity',
      model: 'sonar-pro',
      callsCount: 2,
      promptTokens: 1200,
      completionTokens: 300,
      totalTokens: 1500,
    },
  };
  const html = renderToStaticMarkup(
    createElement(WorkstationInspector, {
      seat: OFFICE_ROSTER.chief_dispatcher,
      agent: chief,
      modelLabel: 'PERPLEXITY · sonar-pro',
      onOpenRoleMatrix: () => {},
    })
  );
  assert.match(html, /Đang thực thi/);
  assert.doesNotMatch(html, /% · running/);
  assert.match(html, /42%/);
  assert.match(html, /PERPLEXITY · sonar-pro/);
  assert.match(html, /1\.500/);
  assert.match(html, /Lập kế hoạch điều phối/);
  assert.match(html, /Phiếu giao việc từ Trưởng phòng/);
  assert.match(html, /Đã đọc đề bài/);

  const errorHtml = renderToStaticMarkup(
    createElement(WorkstationInspector, {
      seat: OFFICE_ROSTER.chief_dispatcher,
      agent: { ...chief, status: 'error', errorMsg: 'Hết hạn mức gọi mô hình' },
      modelLabel: 'PERPLEXITY · sonar-pro',
      onOpenRoleMatrix: () => {},
    })
  );
  assert.match(errorHtml, /Gặp lỗi/);
  assert.match(errorHtml, /Hết hạn mức gọi mô hình/);

  const rosterHtml = renderToStaticMarkup(
    createElement(AgentRosterStrip, {
      agents: { ...agents, chief_dispatcher: chief },
      selectedRole: 'chief_dispatcher',
      onSelectRole: () => {},
    })
  );
  assert.equal((rosterHtml.match(/data-agent-role=/g) || []).length, OFFICE_ROLES_ORDERED.length);
  assert.match(rosterHtml, /data-agent-role="chief_dispatcher"[^>]*aria-pressed="true"/);
  assert.match(rosterHtml, /Đang thực thi/);
});

test('workspace tab bar marks the active panel and exposes accessible tab semantics', () => {
  const html = renderToStaticMarkup(
    createElement(WorkspaceTabBar, {
      activeTab: 'data',
      onSelectTab: () => {},
      tabs: [
        { id: 'office', label: 'Văn phòng 3D', shortLabel: 'Văn phòng', icon: Users },
        { id: 'data', label: 'Bảng biểu & CSV', shortLabel: 'Dữ liệu', icon: BarChart3, count: 2 },
        { id: 'sources', label: 'Nguồn & Obsidian', shortLabel: 'Nguồn', icon: Brain, count: 1 },
        { id: 'draft', label: 'Dàn ý & Bản thảo', shortLabel: 'Bản thảo', icon: BookOpen, count: 3 },
        { id: 'exports', label: 'File xuất & Slide', shortLabel: 'Bàn giao', icon: Layers, count: 0 },
      ],
    })
  );
  assert.match(html, /role="tablist"/);
  assert.match(html, /data-tab-id="office"[^>]*aria-selected="false"/);
  assert.match(html, /data-tab-id="data"[^>]*aria-selected="true"/);
  assert.match(html, /role="tab"/);
  assert.match(html, /Văn phòng/);
  assert.match(html, /Dữ liệu/);
  assert.match(html, /Nguồn/);
  assert.match(html, /Bản thảo/);
  assert.match(html, /Bàn giao/);
  assert.match(html, /aria-label="Bảng biểu &amp; CSV: 2"/);
});

test('dispatch room view renders the upgraded command workspace shell', async () => {
  const store = new Map<string, string>();
  const stubStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  const globalObject = globalThis as unknown as { localStorage?: unknown };
  const previous = globalObject.localStorage;
  globalObject.localStorage = stubStorage;
  try {
    const { DispatchRoomView } = await import(
      '../../src/components/admin/dispatchRoom/DispatchRoomView'
    );
    const html = renderToStaticMarkup(
      createElement(DispatchRoomView, {
        orders: [],
        onOpenDataLab: () => {},
        onOpenAiWriter: () => {},
        onToast: () => {},
      })
    );
    assert.match(html, /dispatch-room/);
    assert.match(html, /dispatch-hero/);
    assert.match(html, /Trung tâm Điều phối Trợ lý &amp; 10 Phòng ban Chuyên trách/);
    assert.match(html, /Giao tài liệu hoặc yêu cầu cho Trưởng phòng/);
    assert.match(html, /role="tablist"/);
    assert.match(html, /data-tab-id="data"/);
    assert.match(html, /Gửi Trưởng phòng phân tích/);
  } finally {
    if (previous === undefined) {
      delete globalObject.localStorage;
    } else {
      globalObject.localStorage = previous;
    }
  }
});
