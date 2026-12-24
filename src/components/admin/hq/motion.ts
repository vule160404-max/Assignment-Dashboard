export function pose(status: string, t: number) {
  const asking = status === "waiting_user",
    done = status === "completed" && t < 2,
    active = status === "running",
    problem = status === "failed";
  return {
    lift: asking
      ? 2.2 + 0.18 * Math.sin(t * 5)
      : done
        ? 2.05 * Math.sin(t * 1.57)
        : problem
          ? 1.2
          : 0,
    typing: active ? 0.115 * Math.sin(t * 15) : 0,
    turn: asking
      ? 0.32
      : problem
        ? -0.32
        : active
          ? 0.08 * Math.sin(t * 3)
          : 0.16 * Math.sin(t),
    nod: problem
      ? 0.38
      : done
        ? 0.22 * Math.sin(t * 8)
        : active
          ? 0.19 + 0.07 * Math.cos(t * 4)
          : 0.04 * Math.sin(t * 1.8),
  };
}
export const crew = [
  ["Mai · Tiếp nhận đơn", "Nam · Ghi sổ"],
  [],
  ["Chi · Nội dung", "Vũ · Biên tập"],
  ["Lan · Doanh thu", "Hải · Công nợ"],
  ["An · Lịch giao", "Hà · Cảnh báo hạn"],
  ["Minh · Hồ sơ", "Vy · Chăm sóc VIP"],
];
