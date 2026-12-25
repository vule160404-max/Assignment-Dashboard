import { snapshot } from "../src/lib/salesSnapshot.js";
import type { Memory } from "./assistant.js";
export { snapshot };
export function validate(s: ReturnType<typeof snapshot>) {
  if (!s || !Number.isSafeInteger(s.at) || Math.abs(Date.now() - s.at) > 300000)
    throw Error();
  const clean = snapshot([], s.at);
  for (const key of Object.keys(
    clean.periods,
  ) as (keyof typeof clean.periods)[]) {
    const r = clean.periods[key];
    for (const field of Object.keys(r) as (keyof typeof r)[]) {
      const v = s.periods[key][field];
      if (!Number.isSafeInteger(v) || v < 0) throw Error();
      r[field] = v;
    }
  }
  return clean;
}
export function revenue(db: Memory, text: string) {
  const q = text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("đ", "d");
  if (
    /^\/(?!doanhthu)|^(nho|ghi nho|luu)|tang doanh thu|cach .*doanh thu|la gi/.test(
      q,
    )
  )
    return;
  const previous =
    db.lastSales && db.lastSales.until > Date.now() ? db.lastSales : undefined;
  if (
    !/doanh ?thu|loi nhuan|cong no|da thu|tien ctv|so don hang/.test(q) &&
    !(
      previous &&
      /^(con |the )?(hom nay|hom qua|thang nay|thang truoc|7 ngay)/.test(q)
    )
  )
    return;
  if (/ghi |sua |cong vao|cap nhat|them |xoa /.test(q))
    return "Em chỉ xem số liệu. Anh cập nhật đơn trên web nhé.";
  if (!db.sales)
    return "Chưa có dữ liệu. Anh mở trang quản trị để đồng bộ nhé.";
  if (
    /nam |quy |thang \d|tuan|ngay \d|theo |dich vu|so sanh/.test(q) &&
    !q.includes("7 ngay")
  )
    return "Anh chọn hôm nay, hôm qua, 7 ngày, tháng này, tháng trước hoặc tất cả nhé.";
  const k = /hom qua/.test(q)
    ? "yesterday"
    : /hom nay/.test(q)
      ? "day"
      : /7 ngay/.test(q)
        ? "week"
        : /thang truoc/.test(q)
          ? "previous"
          : /thang nay/.test(q)
            ? "month"
            : /tat ca|tong cong/.test(q)
              ? "all"
              : previous?.period || "all";
  const vnDay=(ms:number)=>new Date(ms+25200000).toISOString().slice(0,10);
  if(k!=='all' && vnDay(db.sales.at)!==vnDay(Date.now()))return 'Số liệu đã qua ngày. Anh mở trang quản trị để đồng bộ lại nhé.';
  db.lastSales = { period: k, until: Date.now() + 300000 };
  const r = db.sales.periods[k],
    m = (v: number) => v.toLocaleString("vi-VN") + "đ";
  const label = {
    yesterday: "Hôm qua",
    day: "Hôm nay",
    month: "Tháng này",
    previous: "Tháng trước",
    week: "7 ngày",
    all: "Tất cả",
  }[k];
  const value = /loi nhuan/.test(q)
    ? "Lãi sau công CTV " + m(r.paid - r.cost)
    : /cong no/.test(q)
      ? "Còn thu " + m(r.debt)
      : /tien ctv/.test(q)
        ? "Công CTV " + m(r.cost)
        : `Tổng ${m(r.gross)} · Đã thu ${m(r.paid)}`;
  const at = new Date(db.sales.at).toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
  });
  return `${label} · ${r.count} đơn\n${value}\nWeb cập nhật ${at}`;
}
