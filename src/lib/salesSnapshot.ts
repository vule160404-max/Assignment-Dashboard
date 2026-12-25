export type Row = {
  totalAmount?: number;
  paidAmount?: number;
  staffPayoutAmount?: number;
  orderStatus?: string;
  createdAt?: string;
  deadlineAt?: number;
};
export function snapshot(rows: Row[], now = Date.now()) {
  const d = new Date(now + 25200000),
    today =
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - 25200000,
    month = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - 25200000;
  function sum(start: number, end = Infinity) {
    let gross = 0,
      paid = 0,
      cost = 0,
      debt = 0,
      count = 0;
    for (const o of rows) {
      if (o.orderStatus === "cancelled") continue;
      const t = Date.parse(o.createdAt || "");
      const at = Number.isFinite(t) ? t : (o.deadlineAt ?? -Infinity);
      if (at < start || at >= end) continue;
      const a = Math.max(0, o.totalAmount || 0),
        b = Math.max(0, o.paidAmount || 0);
      gross += a;
      paid += b;
      cost += Math.max(0, o.staffPayoutAmount || 0);
      debt += Math.max(0, a - b);
      count++;
    }
    return { gross, paid, cost, debt, count };
  }
  return {
    at: now,
    periods: {
      all: sum(-Infinity),
      day: sum(today),
      yesterday: sum(today - 86400000, today),
      week: sum(now - 604800000),
      month: sum(month),
      previous: sum(
        Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1) - 25200000,
        month,
      ),
    },
  };
}
