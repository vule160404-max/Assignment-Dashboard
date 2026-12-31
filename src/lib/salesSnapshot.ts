export type Row = {
  clientDisplayName?: string;
  orderCode?: string;
  totalAmount?: number;
  paidAmount?: number;
  staffPayoutAmount?: number;
  orderStatus?: string;
  createdAt?: string;
  deadlineAt?: number;
};
export type Inquiry = { status: string; customerName: string };
export function snapshot(rows: Row[], now = Date.now(), inquiries?: Inquiry[]) {
  const ranges = salesRanges(now);
  const totalFor = (o: Row) => Math.max(0, o.totalAmount || 0);
  const paidFor = (o: Row) => Math.min(totalFor(o), Math.max(0, o.paidAmount || 0));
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
      const a = totalFor(o),
        b = paidFor(o);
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
    pending: inquiries
      ?.filter((x) => x.status === "new")
      .map((x) => x.customerName.slice(0, 120)),
    balances: rows
      .filter(
        (x) =>
          x.orderStatus !== "cancelled" &&
          totalFor(x) > paidFor(x),
      )
      .map((x) => ({
        name: (x.clientDisplayName || "").slice(0, 120),
        code: (x.orderCode || "").slice(0, 40),
        due: totalFor(x) - paidFor(x),
        received: paidFor(x) as number | undefined,
        partial: paidFor(x) > 0,
        created: Date.parse(x.createdAt || "") || x.deadlineAt || 0,
      })),
    periods: Object.fromEntries(
      Object.entries(ranges).map(([key, [start, end]]) => [
        key,
        sum(start, end),
      ]),
    ) as Record<keyof typeof ranges, ReturnType<typeof sum>>,
  };
}
export function salesRanges(now: number) {
  const d = new Date(now + 25200000),
    today =
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - 25200000,
    month = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - 25200000;
  return {
    all: [-Infinity, Infinity],
    day: [today, Infinity],
    yesterday: [today - 86400000, today],
    week: [now - 604800000, Infinity],
    month: [month, Infinity],
    previous: [
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1) - 25200000,
      month,
    ],
  };
}
