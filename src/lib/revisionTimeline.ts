export function sortRevisionsNewestFirst<T extends { createdAt?: unknown }>(items: readonly T[]): T[] {
  return items
    .map((item) => ({ item, timestamp: parseRevisionTimestamp(item.createdAt) }))
    .sort((a, b) => {
      if (a.timestamp !== null || b.timestamp !== null) {
        if (a.timestamp === null) return 1;
        if (b.timestamp === null) return -1;
        return b.timestamp - a.timestamp;
      }
      return 0;
    })
    .map(({ item }) => item);
}

function parseRevisionTimestamp(value: unknown): number | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function formatRevisionTimestamp(value: unknown): string {
  const timestamp = parseRevisionTimestamp(value);
  return timestamp === null
    ? 'Chưa rõ thời điểm gửi'
    : new Date(timestamp).toLocaleString('vi-VN');
}
