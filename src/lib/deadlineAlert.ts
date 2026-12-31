import type { OrderRecord } from '../types/domain';
import { hasValidDeadline } from './utils';

type AlertOrder = Pick<OrderRecord, 'deadlineAt' | 'orderStatus' | 'stage' | 'progressPercent'>;

export function getDeadlineAlert(order: AlertOrder, now: number) {
  if (order.orderStatus !== 'active' || !hasValidDeadline(order.deadlineAt)) return null;
  const diffMs = order.deadlineAt - now;
  if (diffMs <= 0) {
    if (order.stage === 'delivered_revision' && order.progressPercent === 100) return null;
    return { tier: 'overdue', label: 'QUÁ HẠN' };
  }
  if (diffMs <= 6 * 60 * 60 * 1000) return { tier: 'under_6h', label: 'Còn dưới 6 giờ' };
  if (diffMs <= 24 * 60 * 60 * 1000) return { tier: 'under_24h', label: 'Sắp hạn (<24h)' };
  return null;
}

export function isUrgentActiveOrder(order: AlertOrder, now: number): boolean {
  const alert = getDeadlineAlert(order, now);
  return alert?.tier === 'under_6h' || alert?.tier === 'under_24h' || alert?.tier === 'overdue';
}
