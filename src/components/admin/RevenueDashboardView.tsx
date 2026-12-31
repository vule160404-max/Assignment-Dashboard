import { WorkspaceHeader } from './shared/AdminWorkspacePrimitives';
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
    <div className="space-y-5">
      {/* Compact Header & Period Switcher */}
      <WorkspaceHeader title="Doanh thu & công cộng tác viên"
        description={<>{scopedOrders.length} đơn hợp lệ · Tổng giá trị ký{' '}
            <span className="font-mono tabular-nums font-semibold text-slate-700 tabular-nums">
              {formatVnd(summary.totalGross)}
            </span></>}
        actions={<><div className="flex flex-wrap items-center gap-2">
          <select
            value={serviceFilter}
            onChange={(e) => setServiceFilter(e.target.value as 'all' | OrderServiceKey)}
            aria-label="Lọc theo dịch vụ"
            className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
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
        </div></>}
      />

      {/* 4 Clean KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200/90 rounded-2xl p-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-500">Tiền đã thu</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#12489B] mt-1 truncate">
              {formatVnd(summary.totalCollected)}
            </p>
            <p className="text-[11px] text-slate-500 mt-1.5">
              Đạt <strong className="text-slate-700">{summary.collectionPercent}%</strong> tổng giá trị
            </p>
          </div>
          <div className="w-9 h-9 rounded-xl bg-blue-50 text-[#12489B] flex items-center justify-center shrink-0">
            <Wallet className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-white border border-slate-200/90 rounded-2xl p-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-500">Khách còn thiếu</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#D97706] mt-1 truncate">
              {formatVnd(summary.totalRemaining)}
            </p>
            <p className="text-[11px] text-slate-500 mt-1.5">
              <strong className="text-slate-700">{summary.unpaidBalanceOrders}</strong> đơn chờ tất toán
            </p>
          </div>
          <div className="w-9 h-9 rounded-xl bg-amber-50 text-[#D97706] flex items-center justify-center shrink-0">
            <Clock className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-white border border-slate-200/90 rounded-2xl p-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-500">Công CTV cần trả</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-rose-600 mt-1 truncate">
              {formatVnd(summary.staffUnpaid)}
            </p>
            <p className="text-[11px] text-slate-500 mt-1.5">
              Đã trả{' '}
              <span className="font-mono tabular-nums font-medium text-slate-700">
                {formatCompactMillions(summary.staffPaid)}
              </span>{' '}
              / {formatCompactMillions(summary.totalStaffPayout)}
            </p>
          </div>
          <div className="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
            <Users className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-gradient-to-br from-[#0B2559] to-[#12489B] text-white rounded-2xl p-4 flex items-start justify-between gap-3 shadow-sm">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="text-xs font-medium text-sky-200">Lãi ròng thực nhận</p>
              <span className="px-1.5 py-0.5 rounded-full bg-white/15 text-[10px] font-semibold text-white">
                {summary.marginPercent}%
              </span>
            </div>
            <p className="text-2xl font-bold font-mono tabular-nums mt-1 truncate">
              {summary.netProfit < 0 ? '-' : ''}
              {formatVnd(Math.abs(summary.netProfit))}
            </p>
            <p className="text-[11px] text-sky-200/90 mt-1.5">
              Tiền đã thu trừ tổng công CTV
            </p>
          </div>
          <div className="w-9 h-9 rounded-xl bg-white/15 text-sky-200 flex items-center justify-center shrink-0">
            <TrendingUp className="w-4 h-4" />
          </div>
        </div>
      </div>

      {/* Mid Row: Monthly Chart + Concise Cashflow Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 bg-white border border-slate-200/90 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Biểu đồ 6 tháng gần nhất
              </h2>
              <p className="text-[11px] text-slate-500">
                So sánh tiền đã thu, công CTV và lãi ròng hàng tháng
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] font-medium text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#12489B]" />
                Đã thu
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-rose-400" />
                Công CTV
              </span>
            </div>
          </div>

          <div className="grid grid-cols-6 gap-2.5 items-end h-40 pt-3">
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
                  className="flex flex-col items-center gap-1.5 h-full justify-end group"
                  title={`${b.label}: Thu ${formatVnd(b.collected)} · CTV ${formatVnd(b.staffPayout)} · Lãi ${formatVnd(b.net)}`}
                >
                  <div className="text-[10px] font-mono tabular-nums font-semibold text-slate-700 tabular-nums">
                    {b.collected > 0 ? formatCompactMillions(b.collected) : '—'}
                  </div>
                  <div className="w-full flex items-end justify-center gap-1 h-24 bg-slate-50/70 rounded-lg px-1.5 py-1 border border-slate-100">
                    <div
                      className="w-3 bg-[#12489B] rounded-t transition-colors duration-150 group-hover:bg-[#0B2559]"
                      style={{ height: `${collectedH}%` }}
                    />
                    <div
                      className="w-3 bg-rose-400 rounded-t transition-colors duration-150"
                      style={{ height: `${staffH}%` }}
                    />
                  </div>
                  <span className="text-[11px] font-semibold text-slate-600">{b.label}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200/90 rounded-2xl p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Cơ cấu dòng tiền
              </h2>
              <span className="text-[11px] font-mono tabular-nums font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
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
                className="bg-rose-400 transition-colors duration-150"
                style={{ width: `${payoutSharePercent}%` }}
                title={`Công CTV ${payoutSharePercent}%`}
              />
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl bg-emerald-50/70 border border-emerald-100 px-3 py-2">
                <span className="text-[11px] text-emerald-800 block">Lãi ròng</span>
                <span className="font-mono tabular-nums font-bold text-[#16A34A] tabular-nums">
                  {formatVnd(summary.netProfit)}
                </span>
              </div>
              <div className="rounded-xl bg-rose-50/70 border border-rose-100 px-3 py-2">
                <span className="text-[11px] text-rose-800 block">Tổng công CTV</span>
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
              <p className="text-[11px] text-slate-500">Đang làm</p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-100 py-2 px-1">
              <p className="text-lg font-bold font-mono tabular-nums text-[#16A34A] tabular-nums">
                {summary.completedCount}
              </p>
              <p className="text-[11px] text-slate-500">Hoàn thành</p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-100 py-2 px-1">
              <p className="text-lg font-bold font-mono tabular-nums text-rose-600 tabular-nums">
                {summary.unpaidPayoutOrders}
              </p>
              <p className="text-[11px] text-slate-500">Chờ trả CTV</p>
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
              <p className="text-[11px] text-slate-500">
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

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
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
                      className={`px-2 py-0.5 text-[11px] font-semibold rounded-md border ${svc.badgeClass}`}
                    >
                      {svc.label}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums font-semibold text-slate-500">
                      {svc.ordersCount} đơn
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-base font-bold font-mono tabular-nums text-slate-900">
                      {formatVnd(svc.collected)}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums font-semibold text-[#16A34A] tabular-nums">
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
              Quyết toán theo đơn ({payoutOrders.length})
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
              Tổng hợp CTV ({staffBreakdown.length})
            </button>
          </div>

          {settlementTab === 'orders' && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg border border-slate-200/70">
                <button
                  type="button"
                  onClick={() => setPayoutFilter('all')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md ${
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
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md ${
                    payoutFilter === 'unpaid'
                      ? 'bg-rose-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Chờ trả ({summary.unpaidPayoutOrders})
                </button>
              </div>

              <div className="relative w-52">
                <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={staffSearch}
                  onChange={(e) => setStaffSearch(e.target.value)}
                  placeholder="Tìm mã đơn, CTV..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
                />
              </div>
            </div>
          )}
        </div>

        {settlementTab === 'orders' ? (
          payoutOrders.length === 0 ? (
            <div className="py-12 px-4 text-center text-xs text-slate-500">
              {payoutFilter === 'unpaid'
                ? 'Tất cả khoản công CTV trong kỳ này đã được thanh toán.'
                : 'Chưa có đơn hàng nào có công CTV trong kỳ đã chọn.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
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
                              className={`px-1.5 py-0.2 text-[10px] font-semibold rounded border ${serviceMeta.badgeClass}`}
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
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs tabular-nums text-slate-800">
                          {formatVnd(paidByClient)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs font-semibold tabular-nums text-rose-600">
                          {formatVnd(staffAmt)}
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono tabular-nums text-xs font-semibold tabular-nums ${
                            net >= 0 ? 'text-[#16A34A]' : 'text-rose-600'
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
                                ? 'bg-emerald-50 text-[#16A34A] border-emerald-200 hover:bg-emerald-100'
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
              </table>
            </div>
          )
        ) : staffBreakdown.length === 0 ? (
          <div className="py-12 px-4 text-center text-xs text-slate-500">
            Chưa có đơn hàng nào được gán CTV hoặc có tiền công trong kỳ đã chọn.
          </div>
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
                  <span className="text-[11px] font-mono tabular-nums font-semibold text-slate-500 shrink-0">
                    {item.ordersCount} đơn
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200/70 text-[11px]">
                  <div>
                    <span className="text-slate-500 block">Tổng công</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 tabular-nums">
                      {formatVnd(item.totalPayout)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Đã trả</span>
                    <span className="font-mono tabular-nums font-semibold text-[#16A34A] tabular-nums">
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
