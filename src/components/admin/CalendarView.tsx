import { EmptyState, SectionCard, WorkspaceHeader } from './shared/AdminWorkspacePrimitives';
import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { evaluateDeadline } from '../../lib/utils';
import { OrderRecord } from '../../types/domain';

interface CalendarViewProps {
  orders: OrderRecord[];
  nowMs: number;
  onSelectOrder: (order: OrderRecord) => void;
}

const DEADLINE_STYLES = {
  overdue: { color: 'bg-rose-600', label: 'Quá hạn' },
  urgent: { color: 'bg-orange-500', label: 'Dưới 24 giờ' },
  due_soon: { color: 'bg-amber-400', label: '24–72 giờ' },
  on_track: { color: 'bg-slate-400', label: 'Trên 72 giờ' },
  completed: { color: 'bg-emerald-500', label: 'Hoàn thành' },
};

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

export function CalendarView({
  orders,
  nowMs,
  onSelectOrder,
}: CalendarViewProps) {
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  const year = cursor.getFullYear();
  const month = cursor.getMonth();

  const calendarCells = useMemo(() => {
    const firstDay = new Date(year, month, 1);
    const startWeekday = (firstDay.getDay() + 6) % 7; // Monday = 0
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: { day: number | null; dateKey: string; dayOrders: OrderRecord[] }[] = [];

    for (let i = 0; i < startWeekday; i++) {
      cells.push({ day: null, dateKey: `empty-${i}`, dayOrders: [] });
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const dayOrders = orders.filter((o) => {
        if (o.orderStatus === 'cancelled') return false;
        const d = new Date(o.deadlineAt);
        return d.getFullYear() === year && d.getMonth() === month && d.getDate() === day;
      });
      cells.push({
        day,
        dateKey: `${year}-${month}-${day}`,
        dayOrders,
      });
    }

    while (cells.length % 7 !== 0) {
      cells.push({
        day: null,
        dateKey: `empty-end-${cells.length}`,
        dayOrders: [],
      });
    }

    return cells;
  }, [orders, year, month]);

  const monthTitle = new Intl.DateTimeFormat('vi-VN', {
    month: 'long',
    year: 'numeric',
  }).format(cursor);

  const today = new Date();

  return (
    <div className="min-w-0 space-y-5 tabular-nums">
      <WorkspaceHeader
        title={`Lịch giao bài · ${monthTitle}`}
        description="Chọn một đơn để xem chi tiết hoặc cập nhật thời hạn."
        actions={<div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCursor(new Date(year, month - 1, 1))}
            className="btn-press p-2.5 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
            aria-label="Tháng trước"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setCursor(new Date(today.getFullYear(), today.getMonth(), 1))}
            className="btn-press px-3.5 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
          >
            Hôm nay
          </button>
          <button
            type="button"
            onClick={() => setCursor(new Date(year, month + 1, 1))}
            className="btn-press p-2.5 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
            aria-label="Tháng sau"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>}
      />

      <SectionCard className="overflow-hidden" contentClassName="">
        <div className="flex flex-wrap gap-x-5 gap-y-2 border-b border-slate-100 px-4 py-3 text-xs text-slate-600">
          {Object.values(DEADLINE_STYLES).map(({ color, label }) => (
            <span key={label} className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className={`size-2 rounded-full ${color}`} />
              {label}
            </span>
          ))}
        </div>
        {calendarCells.every((cell) => !cell.dayOrders.length) && (
          <EmptyState className="md:hidden" title="Tháng này chưa có đơn đến hạn" />
        )}
        <div>
          <div className="hidden grid-cols-7 border-b border-slate-100 bg-slate-50/60 md:grid">
            {WEEKDAYS.map((w) => (
              <div
                key={w}
                className="py-2.5 text-center text-xs font-semibold text-slate-600"
              >
                {w}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-px bg-slate-100 md:grid-cols-7">
            {calendarCells.map((cell) => {
              const isToday =
                cell.day !== null &&
                today.getFullYear() === year &&
                today.getMonth() === month &&
                today.getDate() === cell.day;
              const activeDayCount = cell.dayOrders.filter(
                (o) => o.orderStatus === 'active'
              ).length;
              const overloaded = activeDayCount >= 2;

              return (
                <div
                  key={cell.dateKey}
                  className={`min-w-0 flex-col gap-1.5 p-3 md:flex md:min-h-28 md:p-2 ${cell.dayOrders.length ? 'flex' : 'hidden'} ${cell.day === null ? 'bg-slate-50' : 'bg-white'}`}
                >
                  {cell.day !== null && (
                    <>
                      <div className="flex items-center justify-between gap-1">
                        <span
                          className={`text-xs font-medium tabular-nums px-2 py-1 rounded-full ${
                            isToday
                              ? 'bg-[#12489B] text-white font-semibold'
                              : 'text-slate-600'
                          }`}
                        >
                          <span className="md:hidden">Ngày </span>{cell.day}
                        </span>
                        {overloaded && (
                          <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800" title="Có từ hai đơn đang thực hiện">
                            {activeDayCount} đơn
                          </span>
                        )}
                      </div>

                      <div className="space-y-1">
                        {cell.dayOrders.map((ord) => {
                          const badge = evaluateDeadline(
                            ord.deadlineAt,
                            nowMs,
                            ord.orderStatus
                          );
                          const style = DEADLINE_STYLES[badge.level];
                          const time = new Date(ord.deadlineAt).toLocaleTimeString('vi-VN', {
                            hour: '2-digit', minute: '2-digit',
                          });
                          const label = `${time} · ${ord.orderCode} · ${ord.subject} · ${style.label}`;
                          return (
                            <button
                              key={ord.id}
                              type="button"
                              onClick={() => onSelectOrder(ord)}
                              aria-label={label}
                              title={label}
                              className="btn-press flex w-full min-w-0 items-start gap-2 rounded-md p-2 text-left text-xs hover:bg-slate-50 focus-visible:outline-[#12489B] md:gap-1.5 md:p-1"
                            >
                              <span aria-hidden="true" className={`mt-1 size-2 shrink-0 rounded-full ${style.color}`} />
                              <span className="min-w-0 flex-1">
                                <span className="flex flex-wrap items-center gap-x-1.5 font-medium text-slate-800">
                                  <span>{time}</span>
                                  <span className="truncate text-slate-600">{ord.orderCode}</span>
                                </span>
                                <span className="block truncate text-slate-500">{ord.subject}</span>
                              </span>
                              <span className="text-slate-500 md:hidden">{style.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
