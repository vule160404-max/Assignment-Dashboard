import { getStageMeta } from '../../../lib/utils';
import type { OrderRecord } from '../../../types/domain';

interface AdminOrderProgressProps {
  order: Pick<OrderRecord, 'stage' | 'progressPercent' | 'orderStatus'>;
}

export function AdminOrderProgress({ order }: AdminOrderProgressProps) {
  const stageMeta = getStageMeta(order.stage);
  const hasUnrecordedDelivery = order.progressPercent === 100 && order.stage !== 'delivered_revision';

  return (
    <>
      <div className="flex items-center justify-between text-xs mb-1.5">
        <span className="text-zinc-700 truncate">
          {stageMeta.step}. {stageMeta.shortLabel}
        </span>
        <span className="font-mono font-semibold text-slate-900 tabular-nums">
          {order.progressPercent}%
        </span>
      </div>
      <div className="h-1.5 bg-zinc-100 rounded-full overflow-hidden">
        <div
          className="progress-fill h-full w-full bg-[#12489B]"
          style={{
            transform: `scaleX(${Math.max(0, Math.min(100, order.progressPercent)) / 100})`,
          }}
        />
      </div>
      {hasUnrecordedDelivery && (
        <p
          className="mt-1 text-[11px] text-amber-700"
          title="Tiến độ đã đạt 100%, nhưng giai đoạn bàn giao chưa được ghi nhận."
        >
          Chưa ghi nhận bàn giao
        </p>
      )}
    </>
  );
}
