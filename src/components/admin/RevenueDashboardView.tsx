import { EmptyState, MetricTile, WorkspaceHeader, WorkspaceTable } from './shared/AdminWorkspacePrimitives';
import { useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Search,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { formatVnd, parseOrderServiceAndNotes } from '../../lib/utils';
import { updateOrderStaffPayout } from '../../services/firestoreService';
import {
  ORDER_SERVICE_OPTIONS,
  OrderRecord,
  OrderServiceKey,
  StaffPayoutStatus,
} from '../../types/domain';

interface RevenueDashboardViewProps {
  orders: OrderRecord[];
  onToast: (msg: string) => void;
}

type RevenueRange = 'month' | '7d' | 'all';
type SettlementTab = 'orders' | 'by_staff';
type PayoutFilter = 'all' | 'unpaid';

const RANGE_OPTIONS: ReadonlyArray<readonly [RevenueRange, string]> = [
  ['month', 'Tháng này'],
  ['7d', '7 ngày'],
  ['all', 'Tất cả'],
];

function formatCompactMillions(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000) {
    const num = (abs / 1_000_000).toFixed(1).replace(/\.0$/, '');
    return `${sign}${num}tr`;
  }
  if (abs >= 1_000) {
    return `${sign}${Math.round(abs / 1_000)}k`;
  }
  return `${sign}${abs}`;
}

export function RevenueDashboardView({ orders, onToast }: RevenueDashboardViewProps) {
  const [range, setRange] = useState<RevenueRange>('all');
  const [serviceFilter, setServiceFilter] = useState<'all' | OrderServiceKey>('all');
  const [settlementTab, setSettlementTab] = useState<SettlementTab>('orders');
  const [payoutFilter, setPayoutFilter] = useState<PayoutFilter>('all');
  const [staffSearch, setStaffSearch] = useState('');
  const [savingOrderId, setSavingOrderId] = useState('');

  const validOrders = useMemo(
    () => orders.filter((o) => o.orderStatus !== 'cancelled'),
    [orders]
  );

  const periodOrders = useMemo(() => {
    if (range === 'all') return validOrders;
    const now = new Date();
    const startMs =
      range === '7d'
        ? now.getTime() - 7 * 24 * 60 * 60 * 1000
        : new Date(now.getFullYear(), now.getMonth(), 1).getTime();

    return validOrders.filter((o) => {
      const created = Date.parse(o.createdAt || '');
      const refMs = Number.isFinite(created) ? created : o.deadlineAt;
      return refMs >= startMs;
    });
  }, [validOrders, range]);

  const serviceBreakdown = useMemo(() => {
    const map = new Map<
      OrderServiceKey,
      {
        key: OrderServiceKey;
        label: string;
        shortLabel: string;
        badgeClass: string;
        ordersCount: number;
        gross: number;
        collected: number;
        net: number;
      }
    >();

    for (const opt of ORDER_SERVICE_OPTIONS) {
      map.set(opt.key, {
        key: opt.key,
        label: opt.label,
        shortLabel: opt.shortLabel,
        badgeClass: opt.badgeClass,
        ordersCount: 0,
        gross: 0,
        collected: 0,
        net: 0,
      });
    }

    for (const o of periodOrders) {
      const { serviceType } = parseOrderServiceAndNotes(o);
      const bucket = map.get(serviceType) || map.get('other')!;
      const collected = Math.max(0, o.paidAmount || 0);
      const staff = Math.max(0, o.staffPayoutAmount || 0);
      bucket.ordersCount += 1;
      bucket.gross += Math.max(0, o.totalAmount || 0);
      bucket.collected += collected;
      bucket.net += collected - staff;
    }

    const active = Array.from(map.values())
      .filter((s) => s.ordersCount > 0)
      .sort((a, b) => b.collected - a.collected || b.gross - a.gross);
    const totalCollectedAllServices = active.reduce((acc, s) => acc + s.collected, 0);
    return { items: active, totalCollectedAllServices };
  }, [periodOrders]);

  const scopedOrders = useMemo(() => {
    if (serviceFilter === 'all') return periodOrders;
    return periodOrders.filter(
      (o) => parseOrderServiceAndNotes(o).serviceType === serviceFilter
    );
  }, [periodOrders, serviceFilter]);

  const summary = useMemo(() => {
    let totalGross = 0;
    let totalCollected = 0;
    let totalRemaining = 0;
    let unpaidBalanceOrders = 0;
    let totalStaffPayout = 0;
    let staffPaid = 0;
    let staffUnpaid = 0;
    let unpaidPayoutOrders = 0;
    let completedCount = 0;
    let activeCount = 0;

    for (const o of scopedOrders) {
      const total = Math.max(0, o.totalAmount || 0);
      const paid = Math.max(0, o.paidAmount || 0);
      const remaining = Math.max(0, total - paid);
      const staff = Math.max(0, o.staffPayoutAmount || 0);

      totalGross += total;
      totalCollected += paid;
      totalRemaining += remaining;
      if (remaining > 0) unpaidBalanceOrders += 1;

      totalStaffPayout += staff;
      if (staff > 0) {
        if (o.staffPayoutStatus === 'paid') {
          staffPaid += staff;
        } else {
          staffUnpaid += staff;
          unpaidPayoutOrders += 1;
        }
      }

      if (o.orderStatus === 'completed') {
        completedCount += 1;
      } else {
        activeCount += 1;
      }
    }

    const netProfit = totalCollected - totalStaffPayout;
    const marginPercent =
      totalCollected > 0 ? Math.round((netProfit / totalCollected) * 100) : 0;
    const collectionPercent =
      totalGross > 0 ? Math.min(100, Math.round((totalCollected / totalGross) * 100)) : 0;

    return {
      totalGross,
      totalCollected,
      totalRemaining,
      unpaidBalanceOrders,
      totalStaffPayout,
      staffPaid,
      staffUnpaid,
      unpaidPayoutOrders,
      completedCount,
      activeCount,
      netProfit,
      marginPercent,
      collectionPercent,
    };
  }, [scopedOrders]);

  const monthlySeries = useMemo(() => {
    const now = new Date();
    const buckets: Array<{
      key: string;
      label: string;
      collected: number;
      staffPayout: number;
      net: number;
    }> = [];

    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      buckets.push({
        key,
        label: `T${d.getMonth() + 1}`,
        collected: 0,
        staffPayout: 0,
        net: 0,
      });
    }

    const byKey = new Map(buckets.map((b) => [b.key, b]));
    for (const o of validOrders) {
      if (
        serviceFilter !== 'all' &&
        parseOrderServiceAndNotes(o).serviceType !== serviceFilter
      ) {
        continue;
      }
      const ms = Date.parse(o.createdAt || '') || o.deadlineAt;
      const d = new Date(ms);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const bucket = byKey.get(key);
      if (!bucket) continue;
      bucket.collected += Math.max(0, o.paidAmount || 0);
      bucket.staffPayout += Math.max(0, o.staffPayoutAmount || 0);
    }

    for (const b of buckets) {
      b.net = b.collected - b.staffPayout;
    }

    const maxVal = Math.max(1, ...buckets.map((b) => Math.max(b.collected, b.staffPayout)));
    return { buckets, maxVal };
  }, [validOrders, serviceFilter]);

  const staffBreakdown = useMemo(() => {
    const map = new Map<
      string,
      {
        name: string;
        ordersCount: number;
        totalPayout: number;
        paid: number;
        unpaid: number;
      }
    >();

    for (const o of scopedOrders) {
      const payout = Math.max(0, o.staffPayoutAmount || 0);
      const hasStaff = Boolean(o.assignedStaffUid || o.assignedStaffName);
      if (!hasStaff && payout === 0) continue;

      const key = o.assignedStaffUid || o.assignedStaffName || 'unassigned';
      const label = o.assignedStaffName || 'CTV chưa đặt tên';
      const current = map.get(key) || {
        name: label,
        ordersCount: 0,
        totalPayout: 0,
        paid: 0,
        unpaid: 0,
      };
      current.ordersCount += 1;
      current.totalPayout += payout;
      if (o.staffPayoutStatus === 'paid') {
        current.paid += payout;
      } else {
        current.unpaid += payout;
      }
      map.set(key, current);
    }

    return Array.from(map.values()).sort((a, b) => b.unpaid - a.unpaid || b.totalPayout - a.totalPayout);
  }, [scopedOrders]);

  const payoutOrders = useMemo(() => {
    const q = staffSearch.trim().toLowerCase();
    return scopedOrders
      .filter((o) => {
        if ((o.staffPayoutAmount || 0) <= 0 && !o.assignedStaffName) return false;
        if (payoutFilter === 'unpaid' && o.staffPayoutStatus === 'paid') return false;
        if (!q) return true;
        return (
          o.orderCode.toLowerCase().includes(q) ||
          o.topic.toLowerCase().includes(q) ||
          (o.assignedStaffName || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.staffPayoutStatus !== b.staffPayoutStatus) {
          return a.staffPayoutStatus === 'unpaid' ? -1 : 1;
        }
        return b.deadlineAt - a.deadlineAt;
      });
  }, [scopedOrders, payoutFilter, staffSearch]);

  const handleToggleStaffPayout = async (order: OrderRecord) => {
    if (savingOrderId) return;
    const nextStatus: StaffPayoutStatus =
      order.staffPayoutStatus === 'paid' ? 'unpaid' : 'paid';
    setSavingOrderId(order.id);
    try {
      await updateOrderStaffPayout({
        orderId: order.id,
        staffPayoutAmount: order.staffPayoutAmount || 0,
        staffPayoutStatus: nextStatus,
      });
      onToast(
        nextStatus === 'paid'
          ? `Đã thanh toán ${formatVnd(order.staffPayoutAmount || 0)} công CTV đơn #${order.orderCode}.`
          : `Đã chuyển trạng thái công CTV đơn #${order.orderCode} về Chờ trả.`
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái trả công.');
    } finally {
      setSavingOrderId('');
    }
  };

  const payoutSharePercent =
    summary.totalCollected > 0
      ? Math.min(100, Math.round((summary.totalStaffPayout / summary.totalCollected) * 100))
      : 0;
  const profitSharePercent = Math.max(0, 100 - payoutSharePercent);

  return (
    <div className="min-w-0 space-y-5 tabular-nums">
      {/* Compact Header & Period Switcher */}
      <WorkspaceHeader title="Doanh thu và tiền công"
        description={<>{scopedOrders.length} đơn hợp lệ với tổng giá trị{' '}
            <span className="font-mono tabular-nums font-semibold text-slate-700 tabular-nums">
              {formatVnd(summary.totalGross)}
            </span></>}
        actions={<div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          <select
            value={serviceFilter}
            onChange={(e) => setServiceFilter(e.target.value as 'all' | OrderServiceKey)}
            aria-label="Lọc theo dịch vụ"
            className="max-w-full px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
          >
            <option value="all">Tất cả dịch vụ</option>
            {ORDER_SERVICE_OPTIONS.map((opt) => (
              <option key={opt.key} value={opt.key}>
                {opt.label}
              </option>
            ))}
          </select>

          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200/80">
            {RANGE_OPTIONS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={range === key}
                onClick={() => setRange(key)}
                className={`btn-press px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors duration-150 ${
                  range === key
                    ? 'bg-white text-[#12489B] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>}
      />

      <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          label={<span className="inline-flex items-center gap-2"><Wallet className="size-4" />Đã thu</span>}
          value={formatVnd(summary.totalCollected)}
          hint={`${summary.collectionPercent}% tổng giá trị đơn`}
        />
        <MetricTile
          label={<span className="inline-flex items-center gap-2"><Clock className="size-4" />Còn phải thu</span>}
          value={formatVnd(summary.totalRemaining)}
          hint={`${summary.unpaidBalanceOrders} đơn chờ thanh toán`}
        />
        <MetricTile
          label={<span className="inline-flex items-center gap-2"><Users className="size-4" />Tiền công cần trả</span>}
          value={formatVnd(summary.staffUnpaid)}
          hint={`Đã trả ${formatCompactMillions(summary.staffPaid)} / ${formatCompactMillions(summary.totalStaffPayout)}`}
        />
        <MetricTile
          label={<span className="inline-flex items-center gap-2"><TrendingUp className="size-4" />Lãi ròng</span>}
          value={`${summary.netProfit < 0 ? '-' : ''}${formatVnd(Math.abs(summary.netProfit))}`}
          hint={`Biên lợi nhuận ${summary.marginPercent}% sau khi trừ tiền công`}
        />
      </div>

      {/* Mid Row: Monthly Chart + Concise Cashflow Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="min-w-0 lg:col-span-7 bg-white border border-slate-200/90 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Dòng tiền 6 tháng gần nhất
              </h2>
              <p className="text-xs text-slate-500">
                So sánh số tiền đã thu và tiền công theo tháng.
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs font-medium text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#12489B]" />
                Đã thu
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-slate-300" />
                Công CTV
              </span>
            </div>
          </div>

          <div className="grid grid-cols-6 items-end gap-1 pt-3 sm:gap-2.5">
            {monthlySeries.buckets.map((b) => {
              const collectedH =
                b.collected > 0
                  ? Math.max(8, Math.round((b.collected / monthlySeries.maxVal) * 100))
                  : 0;
              const staffH =
                b.staffPayout > 0
                  ? Math.max(6, Math.round((b.staffPayout / monthlySeries.maxVal) * 100))
                  : 0;
              return (
                <div
                  key={b.key}
                  className="group flex min-w-0 flex-col items-center justify-end gap-1.5 break-all text-center"
                  title={`${b.label}: Thu ${formatVnd(b.collected)} · CTV ${formatVnd(b.staffPayout)} · Lãi ${formatVnd(b.net)}`}
                >
                  <div className="text-[10px] font-mono tabular-nums font-semibold text-slate-700 tabular-nums">
                    {b.collected > 0 ? formatCompactMillions(b.collected) : '—'}
                  </div>
                  <div className="w-full flex items-end justify-center gap-1 h-24 border-b border-slate-200 px-0.5 sm:px-1.5">
                    <div
                      className="w-3 bg-[#12489B] rounded-t transition-colors duration-150 group-hover:bg-[#0B2559]"
                      style={{ height: `${collectedH}%` }}
                    />
                    <div
                      className="w-3 bg-slate-300 rounded-t transition-colors duration-150"
                      style={{ height: `${staffH}%` }}
                    />
                  </div>
                  <span className="text-xs font-semibold text-slate-600">{b.label}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="min-w-0 lg:col-span-5 bg-white border border-slate-200/90 rounded-2xl p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Cơ cấu dòng tiền
              </h2>
              <span className="text-xs font-mono tabular-nums font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                Giữ lại {profitSharePercent}%
              </span>
            </div>

            <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden flex">
              <div
                className="bg-[#16A34A] transition-colors duration-150"
                style={{ width: `${profitSharePercent}%` }}
                title={`Lãi ròng ${profitSharePercent}%`}
              />
              <div
                className="bg-slate-300 transition-colors duration-150"
                style={{ width: `${payoutSharePercent}%` }}
                title={`Công CTV ${payoutSharePercent}%`}
              />
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl bg-emerald-50/70 border border-emerald-100 px-3 py-2">
                <span className="text-xs text-emerald-800 block">Lãi ròng</span>
                <span className="font-mono tabular-nums font-bold text-emerald-700 tabular-nums">
                  {formatVnd(summary.netProfit)}
                </span>
              </div>
              <div className="rounded-xl bg-rose-50/70 border border-rose-100 px-3 py-2">
                <span className="text-xs text-rose-800 block">Tổng công CTV</span>
                <span className="font-mono tabular-nums font-bold text-rose-600 tabular-nums">
                  {formatVnd(summary.totalStaffPayout)}
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 text-center">
            <div className="rounded-xl bg-slate-50 border border-slate-100 py-2 px-1">
              <p className="text-lg font-bold font-mono tabular-nums text-[#12489B] tabular-nums">
                {summary.activeCount}
              </p>
              <p className="text-xs text-slate-500">Đang làm</p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-100 py-2 px-1">
              <p className="text-lg font-bold font-mono tabular-nums text-emerald-700 tabular-nums">
                {summary.completedCount}
              </p>
              <p className="text-xs text-slate-500">Hoàn thành</p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-100 py-2 px-1">
              <p className="text-lg font-bold font-mono tabular-nums text-rose-600 tabular-nums">
                {summary.unpaidPayoutOrders}
              </p>
              <p className="text-xs text-slate-500">Chờ trả CTV</p>
            </div>
          </div>
        </div>
      </div>

      {/* Revenue Breakdown by Service Type */}
      {serviceBreakdown.items.length > 0 && (
        <div className="bg-white border border-slate-200/90 rounded-2xl p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Thống kê doanh thu theo dịch vụ
              </h2>
              <p className="text-xs text-slate-500">
                Bấm vào một dịch vụ để lọc nhanh các chỉ số và công CTV tương ứng
              </p>
            </div>
            {serviceFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setServiceFilter('all')}
                className="text-xs font-semibold text-[#12489B] hover:underline"
              >
                Xem tất cả dịch vụ
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            {serviceBreakdown.items.map((svc) => {
              const sharePct =
                serviceBreakdown.totalCollectedAllServices > 0
                  ? Math.round(
                      (svc.collected / serviceBreakdown.totalCollectedAllServices) * 100
                    )
                  : 0;
              const isSelected = serviceFilter === svc.key;
              return (
                <button
                  key={svc.key}
              aria-pressed={isSelected}
                  type="button"
                  onClick={() =>
                    setServiceFilter((prev) => (prev === svc.key ? 'all' : svc.key))
                  }
                  className={`text-left rounded-xl border p-3.5 space-y-2 transition-colors duration-150 ${
                    isSelected
                      ? 'border-[#12489B] bg-blue-50/40 ring-1 ring-[#12489B]/20'
                      : 'border-slate-200 bg-slate-50/50 hover:bg-white hover:border-zinc-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`px-2 py-0.5 text-xs font-semibold rounded-md border ${svc.badgeClass}`}
                    >
                      {svc.label}
                    </span>
                    <span className="text-xs font-mono tabular-nums font-semibold text-slate-500">
                      {svc.ordersCount} đơn
                    </span>
                  </div>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-base font-bold font-mono tabular-nums text-slate-900">
                      {formatVnd(svc.collected)}
                    </span>
                    <span className="text-xs font-mono tabular-nums font-semibold text-emerald-700 tabular-nums">
                      Lãi {formatCompactMillions(svc.net)}
                    </span>
                  </div>
                  <div className="space-y-1">
                    <div className="h-1.5 w-full rounded-full bg-zinc-200/70 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#12489B] transition-colors duration-150"
                        style={{ width: `${sharePct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-500">
                      <span>Tỷ trọng doanh thu</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-700">{sharePct}%</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Unified Tabbed CTV Settlement Module */}
      <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setSettlementTab('orders')}
              className={`btn-press px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                settlementTab === 'orders'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Theo đơn ({payoutOrders.length})
            </button>
            <button
              type="button"
              onClick={() => setSettlementTab('by_staff')}
              className={`btn-press px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                settlementTab === 'by_staff'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Theo cộng tác viên ({staffBreakdown.length})
            </button>
          </div>

          {settlementTab === 'orders' && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg border border-slate-200/70">
                <button
                  type="button"
                  onClick={() => setPayoutFilter('all')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                    payoutFilter === 'all'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tất cả
                </button>
                <button
                  type="button"
                  onClick={() => setPayoutFilter('unpaid')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                    payoutFilter === 'unpaid'
                      ? 'bg-white text-[#12489B] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Chờ trả ({summary.unpaidPayoutOrders})
                </button>
              </div>

              <div className="relative w-full sm:w-52">
                <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={staffSearch}
                  onChange={(e) => setStaffSearch(e.target.value)}
                  aria-label="Tìm đơn hoặc cộng tác viên"
                  placeholder="Tìm đơn, cộng tác viên…"
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
                />
              </div>
            </div>
          )}
        </div>

        {settlementTab === 'orders' ? (
          payoutOrders.length === 0 ? (
            <EmptyState
              title={payoutFilter === 'unpaid' ? 'Không có khoản công chưa trả' : 'Chưa có đơn phù hợp'}
              description="Thử chọn khoảng thời gian khác hoặc thay đổi bộ lọc."
            />
          ) : (
            <WorkspaceTable label="Đối soát tiền công theo đơn" className="min-w-[780px] [&_td:nth-child(n+3)]:whitespace-nowrap">
                <thead>
                  <tr className="bg-slate-50/70 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-5">Đơn hàng</th>
                    <th className="py-2.5 px-4">CTV phụ trách</th>
                    <th className="py-2.5 px-4 text-right">Đã thu khách</th>
                    <th className="py-2.5 px-4 text-right">Công CTV</th>
                    <th className="py-2.5 px-4 text-right">Lãi ròng</th>
                    <th className="py-2.5 px-5 text-right">Thanh toán CTV</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {payoutOrders.map((ord) => {
                    const paidByClient = Math.max(0, ord.paidAmount || 0);
                    const staffAmt = Math.max(0, ord.staffPayoutAmount || 0);
                    const net = paidByClient - staffAmt;
                    const isPaid = ord.staffPayoutStatus === 'paid';
                    const { serviceMeta } = parseOrderServiceAndNotes(ord);
                    return (
                      <tr key={ord.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-5">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono tabular-nums text-xs font-semibold text-[#12489B]">
                              #{ord.orderCode}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border ${serviceMeta.badgeClass}`}
                            >
                              {serviceMeta.shortLabel}
                            </span>
                          </div>
                          <div className="text-xs text-slate-600 truncate max-w-[230px]">
                            {ord.topic}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs font-medium text-slate-900">
                          {ord.assignedStaffName || (
                            <span className="text-zinc-400">Chưa gán CTV</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-800">
                          {formatVnd(paidByClient)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs font-semibold tabular-nums text-rose-600">
                          {formatVnd(staffAmt)}
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono tabular-nums text-xs font-semibold tabular-nums ${
                            net >= 0 ? 'text-emerald-700' : 'text-rose-600'
                          }`}
                        >
                          {net < 0 ? '-' : ''}
                          {formatVnd(Math.abs(net))}
                        </td>
                        <td className="py-3 px-5 text-right">
                          <button
                            type="button"
                            disabled={savingOrderId === ord.id}
                            onClick={() => handleToggleStaffPayout(ord)}
                            className={`btn-press inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg border disabled:opacity-50 ${
                              isPaid
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                : 'bg-rose-50 text-rose-600 border-rose-200 hover:bg-rose-100'
                            }`}
                          >
                            {isPaid ? (
                              <>
                                <Check className="w-3 h-3" />
                                Đã trả
                              </>
                            ) : (
                              'Xác nhận trả'
                            )}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
            </WorkspaceTable>
          )
        ) : staffBreakdown.length === 0 ? (
          <EmptyState title="Chưa có tiền công trong kỳ" description="Chưa có đơn được giao cho cộng tác viên hoặc có tiền công trong kỳ đã chọn." />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 p-5">
            {staffBreakdown.map((item) => (
              <div
                key={item.name}
                className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-blue-50 text-[#12489B] flex items-center justify-center shrink-0">
                      <UserCheck className="w-3.5 h-3.5" />
                    </div>
                    <span className="text-xs font-semibold text-slate-900 truncate">
                      {item.name}
                    </span>
                  </div>
                  <span className="text-xs font-mono tabular-nums font-semibold text-slate-500 shrink-0">
                    {item.ordersCount} đơn
                  </span>
                </div>

                <div className="grid gap-2 border-t border-slate-200/70 pt-2 text-xs [&>div]:flex [&>div]:flex-wrap [&>div]:justify-between [&>div]:gap-2">
                  <div>
                    <span className="text-slate-500 block">Tổng công</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 tabular-nums">
                      {formatVnd(item.totalPayout)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Đã trả</span>
                    <span className="font-mono tabular-nums font-semibold text-emerald-700 tabular-nums">
                      {formatVnd(item.paid)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Còn nợ</span>
                    <span className="font-mono tabular-nums font-semibold text-rose-600 tabular-nums">
                      {formatVnd(item.unpaid)}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
