import { useMemo } from 'react';
import {
  OFFICE_ROLES_ORDERED,
  OFFICE_ROSTER,
  type AgentActivityState,
  type DispatchAgentRole,
  type DispatchPacketHandoff,
  type OfficeSeatDefinition,
} from '../../../lib/dispatchRoom/types';

interface VirtualOffice2DViewProps {
  agents: Record<DispatchAgentRole, AgentActivityState>;
  activeHandoffs: DispatchPacketHandoff[];
  selectedRole: DispatchAgentRole;
  onSelectRole: (role: DispatchAgentRole) => void;
}

const STATUS_META: Record<
  AgentActivityState['status'],
  { label: string; dot: string; border: string; pillBg: string; pillText: string }
> = {
  running: {
    label: 'Đang thực thi',
    dot: '#2563EB',
    border: '#2563EB',
    pillBg: '#DBEAFE',
    pillText: '#1D4ED8',
  },
  walking: {
    label: 'Đang bàn giao',
    dot: '#7C3AED',
    border: '#7C3AED',
    pillBg: '#EDE9FE',
    pillText: '#6D28D9',
  },
  completed: {
    label: 'Hoàn tất',
    dot: '#10B981',
    border: '#10B981',
    pillBg: '#D1FAE5',
    pillText: '#047857',
  },
  waiting_user: {
    label: 'Chờ xác nhận',
    dot: '#F59E0B',
    border: '#F59E0B',
    pillBg: '#FEF3C7',
    pillText: '#B45309',
  },
  error: {
    label: 'Gặp sự cố',
    dot: '#E11D48',
    border: '#E11D48',
    pillBg: '#FFE4E6',
    pillText: '#BE123C',
  },
  queued: {
    label: 'Chờ đến lượt',
    dot: '#6366F1',
    border: '#CBD5E1',
    pillBg: '#EEF2FF',
    pillText: '#4338CA',
  },
  idle: {
    label: 'Đang trực',
    dot: '#64748B',
    border: '#CBD5E1',
    pillBg: '#F1F5F9',
    pillText: '#334155',
  },
  skipped: {
    label: 'Nghỉ trực',
    dot: '#CBD5E1',
    border: '#E2E8F0',
    pillBg: '#F8FAFC',
    pillText: '#94A3B8',
  },
};

function renderRoomProp(seat: OfficeSeatDefinition, isActive: boolean) {
  const { x, y, w, h } = seat.roomBox;
  const rx = x + w - 42;
  const ry = y + 34;

  switch (seat.role) {
    case 'knowledge_curator':
      // Obsidian purple crystal + bookshelf
      return (
        <g opacity={isActive ? 1 : 0.72}>
          <rect x={rx - 6} y={ry} width={34} height={42} rx={4} fill="#EDE9FE" stroke="#C4B5FD" strokeWidth={1.2} />
          <line x1={rx - 6} y1={ry + 14} x2={rx + 28} y2={ry + 14} stroke="#C4B5FD" strokeWidth={1} />
          <line x1={rx - 6} y1={ry + 28} x2={rx + 28} y2={ry + 28} stroke="#C4B5FD" strokeWidth={1} />
          <polygon
            points={`${rx + 11},${ry + 4} ${rx + 19},${ry + 18} ${rx + 11},${ry + 36} ${rx + 3},${ry + 18}`}
            fill="#7C3AED"
            opacity={0.9}
          />
        </g>
      );
    case 'data_specialist':
      // Mini bar chart whiteboard
      return (
        <g opacity={isActive ? 1 : 0.75}>
          <rect x={rx - 10} y={ry} width={38} height={30} rx={4} fill="#F0F9FF" stroke="#7DD3FC" strokeWidth={1.2} />
          <rect x={rx - 4} y={ry + 16} width={6} height={10} rx={1} fill="#0284C7" />
          <rect x={rx + 5} y={ry + 10} width={6} height={16} rx={1} fill="#0EA5E9" />
          <rect x={rx + 14} y={ry + 6} width={6} height={20} rx={1} fill="#0B2559" />
        </g>
      );
    case 'source_hunter':
      // Radar / DOI globe
      return (
        <g opacity={isActive ? 1 : 0.75}>
          <circle cx={rx + 10} cy={ry + 16} r={14} fill="#CCFBF1" stroke="#14B8A6" strokeWidth={1.2} />
          <ellipse cx={rx + 10} cy={ry + 16} rx={6} ry={14} fill="none" stroke="#0D9488" strokeWidth={1} />
          <line x1={rx - 4} y1={ry + 16} x2={rx + 24} y2={ry + 16} stroke="#0D9488" strokeWidth={1} />
        </g>
      );
    case 'word_formatter':
      // Document printer & neatly bound stack
      return (
        <g opacity={isActive ? 1 : 0.75}>
          <rect x={x + w - 58} y={y + h - 46} width={40} height={26} rx={4} fill="#ECFDF5" stroke="#6EE7B7" strokeWidth={1.2} />
          <rect x={x + w - 50} y={y + h - 52} width={24} height={10} rx={2} fill="#FFFFFF" stroke="#10B981" strokeWidth={1} />
          <line x1={x + w - 46} y1={y + h - 34} x2={x + w - 26} y2={y + h - 34} stroke="#059669" strokeWidth={1.4} />
        </g>
      );
    case 'slide_architect':
      // 16:9 presentation screen
      return (
        <g opacity={isActive ? 1 : 0.75}>
          <rect x={x + w - 66} y={y + 34} width={50} height={30} rx={4} fill="#1E1B4B" stroke="#A78BFA" strokeWidth={1.3} />
          <rect x={x + w - 60} y={y + 40} width={22} height={4} rx={1} fill="#F59E0B" />
          <rect x={x + w - 60} y={y + 48} width={34} height={3} rx={1} fill="#E2E8F0" />
          <rect x={x + w - 60} y={y + 54} width={26} height={3} rx={1} fill="#94A3B8" />
        </g>
      );
    default:
      // Plant pot accent in corner
      return (
        <g opacity={0.7}>
          <circle cx={rx + 12} cy={ry + 12} r={9} fill="#BBF7D0" />
          <circle cx={rx + 15} cy={ry + 9} r={6} fill="#4ADE80" />
          <rect x={rx + 7} y={ry + 18} width={10} height={8} rx={2} fill="#D97706" />
        </g>
      );
  }
}

function truncateBubble(text: string, maxLen = 34): string {
  const clean = text.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

export function VirtualOffice2DView({
  agents,
  activeHandoffs,
  selectedRole,
  onSelectRole,
}: VirtualOffice2DViewProps) {
  const activeCount = useMemo(
    () =>
      OFFICE_ROLES_ORDERED.filter((r) => agents[r]?.status === 'running').length,
    [agents]
  );
  const completedCount = useMemo(
    () =>
      OFFICE_ROLES_ORDERED.filter((r) => agents[r]?.status === 'completed').length,
    [agents]
  );

  return (
    <div className="bg-white border border-zinc-200/90 rounded-2xl overflow-hidden shadow-2xs">
      {/* Legend & Live Floor Counter */}
      <div className="px-4 py-2.5 border-b border-zinc-100 bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-2 font-bold text-[#0B2559]">
          <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          <span>Sơ đồ Văn phòng Điều phối 2D (10 phòng ban)</span>
          <span className="px-2 py-0.5 rounded-full bg-blue-50 text-[#12489B] font-semibold">
            Đang chạy: {activeCount} · Xong: {completedCount}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-slate-600">
          {(['running', 'completed', 'waiting_user', 'idle', 'skipped'] as const).map(
            (st) => (
              <span key={st} className="inline-flex items-center gap-1">
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: STATUS_META[st].dot }}
                />
                <span>{STATUS_META[st].label}</span>
              </span>
            )
          )}
        </div>
      </div>

      {/* 2D Interactive SVG Office Floorplan */}
      <div className="p-2.5 bg-[#EEF2F7] overflow-x-auto">
        <style>{`
          @keyframes amTypingBob {
            0%, 100% { transform: translateY(0px); }
            50% { transform: translateY(-2.5px); }
          }
          @keyframes amPulseRing {
            0% { r: 22; opacity: 0.7; }
            100% { r: 34; opacity: 0; }
          }
          .am-agent-running { animation: amTypingBob 0.55s ease-in-out infinite; }
          .am-pulse-ring { animation: amPulseRing 1.4s ease-out infinite; }
        `}</style>
        <svg
          viewBox="0 0 1000 560"
          className="w-full min-w-[680px] h-auto select-none rounded-xl shadow-inner"
          role="img"
          aria-label="Mô phỏng văn phòng điều phối 2D gồm 10 phòng ban học thuật"
        >
          <defs>
            <pattern
              id="officeTileGrid"
              width="28"
              height="28"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M 28 0 L 0 0 0 28"
                fill="none"
                stroke="#E2E8F0"
                strokeWidth="0.7"
              />
            </pattern>
            <linearGradient id="corridorGrad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#F1F5F9" />
              <stop offset="50%" stopColor="#E2E8F0" />
              <stop offset="100%" stopColor="#F1F5F9" />
            </linearGradient>
            <filter id="softShadow" x="-10%" y="-10%" width="120%" height="120%">
              <feDropShadow dx="0" dy="2" stdDeviation="2.5" floodColor="#0F172A" floodOpacity="0.08" />
            </filter>
          </defs>

          {/* Studio Floor Base */}
          <rect x="0" y="0" width="1000" height="560" rx="14" fill="#F8FAFC" />
          <rect x="0" y="0" width="1000" height="560" rx="14" fill="url(#officeTileGrid)" />

          {/* Main Horizontal Corridors connecting Departments */}
          <rect x="20" y="190" width="960" height="28" rx="6" fill="url(#corridorGrad)" />
          <rect x="20" y="384" width="960" height="22" rx="6" fill="url(#corridorGrad)" />
          <text
            x="500"
            y="208"
            textAnchor="middle"
            fontSize="10"
            fontWeight="700"
            fill="#64748B"
            letterSpacing="2"
          >
            HÀNH LANG BÀN GIAO TÀI LIỆU &amp; DỮ LIỆU ĐA LUỒNG (ASSIGNMART OPS)
          </text>

          {/* 10 Department Rooms + Desks + 2D Staff Avatars */}
          {OFFICE_ROLES_ORDERED.map((role) => {
            const seat = OFFICE_ROSTER[role];
            const state = agents[role];
            const stMeta = STATUS_META[state.status];
            const isSelected = selectedRole === role;
            const isRunning = state.status === 'running';
            const isSkipped = state.status === 'skipped';
            const { x, y, w, h } = seat.roomBox;
            const cx = seat.deskPos.x;
            const cy = seat.deskPos.y;

            return (
              <g
                key={role}
                data-office-role={role}
                onClick={() => onSelectRole(role)}
                style={{ cursor: 'pointer' }}
                opacity={isSkipped ? 0.58 : 1}
              >
                {/* Room Card Container */}
                <rect
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  rx={12}
                  fill="#FFFFFF"
                  stroke={isSelected ? '#12489B' : stMeta.border}
                  strokeWidth={isSelected ? 2.8 : isRunning ? 2.2 : 1.3}
                  filter="url(#softShadow)"
                />

                {/* Room Top Header Strip */}
                <path
                  d={`M ${x + 12} ${y} H ${x + w - 12} Q ${x + w} ${y} ${x + w} ${y + 12} V ${y + 26} H ${x} V ${y + 12} Q ${x} ${y} ${x + 12} ${y} Z`}
                  fill={seat.accentBg}
                />
                <text
                  x={x + 10}
                  y={y + 17}
                  fontSize="10"
                  fontWeight="800"
                  fill={seat.primaryColor}
                >
                  {seat.roomCode} · {seat.shortTitle}
                </text>

                {/* Status Indicator Dot */}
                <circle cx={x + w - 14} cy={y + 13} r={4.5} fill={stMeta.dot} />

                {/* Department-Specific Furniture Prop */}
                {renderRoomProp(seat, !isSkipped)}

                {/* Desk Surface */}
                <rect
                  x={cx - 48}
                  y={cy + 8}
                  width={96}
                  height={30}
                  rx={7}
                  fill="#F1F5F9"
                  stroke="#CBD5E1"
                  strokeWidth={1.2}
                />
                {/* Monitor on Desk */}
                <rect
                  x={cx - 22}
                  y={cy + 13}
                  width={44}
                  height={16}
                  rx={3}
                  fill={isRunning ? '#0B2559' : '#334155'}
                />
                <rect
                  x={cx - 19}
                  y={cy + 16}
                  width={38}
                  height={10}
                  rx={1.5}
                  fill={
                    isRunning
                      ? '#38BDF8'
                      : state.status === 'completed'
                        ? '#34D399'
                        : '#94A3B8'
                  }
                  opacity={isRunning ? 0.95 : 0.6}
                />

                {/* Pulse Ring when Running */}
                {isRunning && (
                  <circle
                    cx={cx}
                    cy={cy - 8}
                    r={22}
                    fill="none"
                    stroke={seat.primaryColor}
                    strokeWidth={2}
                    className="am-pulse-ring"
                  />
                )}

                {/* 2D Character Avatar Sprite */}
                <g className={isRunning ? 'am-agent-running' : undefined}>
                  {/* Chair Back */}
                  <rect
                    x={cx - 16}
                    y={cy - 26}
                    width={32}
                    height={22}
                    rx={8}
                    fill="#E2E8F0"
                    stroke="#94A3B8"
                    strokeWidth={1}
                  />
                  {/* Shoulders / Outfit */}
                  <path
                    d={`M ${cx - 15} ${cy + 7} Q ${cx - 14} ${cy - 7} ${cx} ${cy - 7} Q ${cx + 14} ${cy - 7} ${cx + 15} ${cy + 7} Z`}
                    fill={seat.outfitColor}
                  />
                  {/* Head */}
                  <circle cx={cx} cy={cy - 16} r={10.5} fill="#FDE6D2" stroke="#D6B59C" strokeWidth={0.8} />
                  {/* Hair Cap */}
                  <path
                    d={`M ${cx - 10.5} ${cy - 17} Q ${cx - 10} ${cy - 28} ${cx} ${cy - 27} Q ${cx + 10} ${cy - 28} ${cx + 10.5} ${cy - 17} Q ${cx} ${cy - 22} ${cx - 10.5} ${cy - 17} Z`}
                    fill={seat.hairColor}
                  />
                  {/* Eyes */}
                  <circle cx={cx - 3.2} cy={cy - 15} r={1.1} fill="#0F172A" />
                  <circle cx={cx + 3.2} cy={cy - 15} r={1.1} fill="#0F172A" />
                  {/* Hands on Keyboard */}
                  <circle cx={cx - 10} cy={cy + 9} r={2.8} fill="#FDE6D2" />
                  <circle cx={cx + 10} cy={cy + 9} r={2.8} fill="#FDE6D2" />
                </g>

                {/* Employee Name & Live Status Footer */}
                <text
                  x={x + 10}
                  y={y + h - 22}
                  fontSize="10.5"
                  fontWeight="700"
                  fill="#0F172A"
                >
                  {seat.displayName}
                </text>
                <rect
                  x={x + w - 78}
                  y={y + h - 34}
                  width={68}
                  height={16}
                  rx={8}
                  fill={stMeta.pillBg}
                />
                <text
                  x={x + w - 44}
                  y={y + h - 23}
                  textAnchor="middle"
                  fontSize="8.8"
                  fontWeight="700"
                  fill={stMeta.pillText}
                >
                  {state.status === 'running'
                    ? `${state.progressPct}%`
                    : stMeta.label}
                </text>

                {/* Mini Progress Bar at bottom of room */}
                <rect
                  x={x + 10}
                  y={y + h - 10}
                  width={w - 20}
                  height={4}
                  rx={2}
                  fill="#E2E8F0"
                />
                {state.progressPct > 0 && (
                  <rect
                    x={x + 10}
                    y={y + h - 10}
                    width={Math.round(((w - 20) * Math.min(100, state.progressPct)) / 100)}
                    height={4}
                    rx={2}
                    fill={state.status === 'error' ? '#E11D48' : state.status === 'completed' ? '#10B981' : seat.primaryColor}
                  />
                )}

                {/* Live Speech Bubble for Active / Waiting / Completed / Error Staff */}
                {(isRunning ||
                  state.status === 'waiting_user' ||
                  state.status === 'error' ||
                  (state.status === 'completed' && state.artifactCount > 0)) && (
                  <g>
                    <rect
                      x={x + 8}
                      y={y + 30}
                      width={Math.min(w - 58, 170)}
                      height={22}
                      rx={6}
                      fill={isRunning ? '#0B2559' : state.status === 'error' ? '#BE123C' : '#FFFFFF'}
                      stroke={isRunning ? '#0B2559' : stMeta.border}
                      strokeWidth={1}
                    />
                    <text
                      x={x + 14}
                      y={y + 44}
                      fontSize="8.8"
                      fontWeight="600"
                      fill={isRunning || state.status === 'error' ? '#FFFFFF' : '#1E293B'}
                    >
                      {truncateBubble(state.speechBubble, 26)}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Animated Packet Handoffs traveling between departments */}
          {activeHandoffs.map((ho) => {
            const from = OFFICE_ROSTER[ho.fromRole].deskPos;
            const to = OFFICE_ROSTER[ho.toRole].deskPos;
            const midY = from.y < 200 && to.y < 200 ? 204 : 395;
            const pathD = `M ${from.x} ${from.y} L ${from.x} ${midY} L ${to.x} ${midY} L ${to.x} ${to.y}`;
            return (
              <g key={ho.id}>
                <path
                  d={pathD}
                  fill="none"
                  stroke="#2563EB"
                  strokeWidth={2.5}
                  strokeDasharray="6 5"
                  opacity={0.75}
                />
                <g>
                  <circle r={8} fill="#F59E0B" stroke="#FFFFFF" strokeWidth={2} />
                  <animateMotion dur="1.3s" repeatCount="indefinite" path={pathD} />
                </g>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
