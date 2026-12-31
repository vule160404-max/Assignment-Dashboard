const VIETNAM_TIME_ZONE = 'Asia/Ho_Chi_Minh';

export function revenueOrderTimestamp(order: { createdAt?: string; deadlineAt?: number }): number | null {
  const created = Date.parse(order.createdAt || '');
  if (Number.isFinite(created)) return created;
  const deadline = order.deadlineAt;
  return typeof deadline === 'number' && Number.isFinite(new Date(deadline).getTime()) ? deadline : null;
}

export function vietnamMonthStart(now = Date.now()): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: VIETNAM_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date(now));
  const year = Number(parts.find((part) => part.type === 'year')?.value);
  const month = Number(parts.find((part) => part.type === 'month')?.value);
  return Date.UTC(year, month - 1, 1) - 7 * 60 * 60 * 1000;
}

export function vietnamMonthKey(timestamp: number): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: VIETNAM_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date(timestamp));
  return parts.find((part) => part.type === 'year')?.value + '-' + parts.find((part) => part.type === 'month')?.value;
}

export function vietnamRecentMonths(now = Date.now(), count = 6) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: VIETNAM_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date(now));
  const year = Number(parts.find((part) => part.type === 'year')?.value);
  const month = Number(parts.find((part) => part.type === 'month')?.value);
  return Array.from({ length: count }, (_, index) => {
    const timestamp = Date.UTC(year, month - 1 - (count - 1 - index), 1) - 7 * 60 * 60 * 1000;
    const key = vietnamMonthKey(timestamp);
    return { key, label: `T${Number(key.slice(5))}` };
  });
}
