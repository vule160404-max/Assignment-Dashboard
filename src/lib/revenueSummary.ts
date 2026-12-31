import type { OrderRecord } from '../types/domain';

type RevenueSummaryOrder = Pick<
  OrderRecord,
  'totalAmount' | 'paidAmount' | 'staffPayoutAmount' | 'staffPayoutStatus' | 'orderStatus'
>;

export function summarizeRevenue(orders: readonly RevenueSummaryOrder[]) {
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

  for (const o of orders) {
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

  // Realized profit reflects cash actually paid to staff. Keep totalStaffPayout
  // as the accrued obligation for the payout breakdown and settlement views.
  const netProfit = totalCollected - staffPaid;
  const marginPercent =
    totalCollected > 0 ? Math.round((netProfit / totalCollected) * 100) : 0;
  // Overpayment belongs to the order that received it. It does not settle other orders.
  const collectionPercent = totalGross > 0
    ? Math.floor(((totalGross - totalRemaining) / totalGross) * 100)
    : 0;
  const paidShare = totalCollected > 0 && netProfit >= 0
    ? Math.round((staffPaid / totalCollected) * 100)
    : null;
  const cashShares = paidShare === null ? null : { paid: paidShare, retained: 100 - paidShare };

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
    cashShares,
  };
}
