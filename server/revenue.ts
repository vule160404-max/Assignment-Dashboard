import { snapshot, salesRanges } from "../src/lib/salesSnapshot.js";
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
    if (s.periods[key].paid > s.periods[key].gross) throw Error();
    for (const field of Object.keys(r) as (keyof typeof r)[]) {
      const v = s.periods[key][field];
      if (!Number.isSafeInteger(v) || v < 0) throw Error();
      r[field] = v;
    }
  }
  function field(x: string, max: number) {
    if (typeof x !== "string" || x.length > max) throw Error();
    return x.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim();
  }
  clean.pending = s.pending?.map((x) => field(x, 120));
  if (s.balances === undefined) {
    Reflect.deleteProperty(clean, "balances");
    return clean;
  }
  clean.balances = s.balances.map((x) => {
    if (
      !Number.isSafeInteger(x.due) ||
      x.due <= 0 ||
      typeof x.partial !== "boolean" ||
      !Number.isSafeInteger(x.created)
    )
      throw Error();
    return {
      name: field(x.name, 120),
      code: field(x.code, 40),
      received:
        Number.isSafeInteger(x.received) && x.received! >= 0
          ? x.received
          : undefined,
      due: x.due,
      partial: x.partial,
      created: x.created,
    };
  });
  if (
    clean.balances.reduce((sum, x) => sum + x.due, 0) !== clean.periods.all.debt
  )
    throw Error();
  return clean;
}
export function revenue(db: Memory, text: string) {
  const q = text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("đ", "d")
    .replace(/[?!.,]+$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^anh hoi /, "")
    .replace(/ vay$/, "")
    .replace(/\bdoanh so\b/, "doanh thu")
    .replace(/\bthu duoc bao nhieu\b/, "da thu bao nhieu")
    .replace(/\b(khach con thieu tong|tong no khach hang)\b/, "cong no")
    .replace(/^dt (?=thang|hom|7 ngay)/, "doanh thu ")
    .replace(/\b(con phai thu|con bao nhieu chua thu)\b/, "cong no");
  if (
    /^\/(?!doanhthu)|^(nho |ghi nho )|tang doanh thu|cach .*doanh thu/.test(q)
  )
    return;
  if (/^(luu|ghi|them|cap nhat) (lai )?(doanh thu|don hang)/.test(q))
    return "Anh nhập đơn trên web nhé. Em chưa ghi doanh thu hay lưu ghi chú.";
  if (
    /^(?:ghi nhan|cap nhat|danh dau|cong).*?(?:khach|tra not|thanh toan|thu tien)/.test(
      q,
    )
  )
    return "Anh cập nhật thanh toán trên web nhé. Em chưa thay đổi số tiền.";
  const vnDay = (ms: number) => Math.floor((ms + 7 * 3600000) / 86400000);
  const stale = db.sales && vnDay(db.sales.at) !== vnDay(Date.now());
  const refresh =
    "Số liệu đã qua ngày. Anh mở trang quản trị để đồng bộ lại nhé.";
  const age = db.sales ? Math.floor((Date.now() - db.sales.at) / 60000) : 0;
  const warning =
    age >= 60
      ? `\nĐồng bộ cách đây ${Math.floor(age / 60)} giờ${age % 60 ? ` ${age % 60} phút` : ""}. Mở web để cập nhật.`
      : "";
  const previous =
    db.lastSales && db.lastSales.until > Date.now() ? db.lastSales : undefined;
  if (previous?.choices && /^(?:ma |don )?[a-z0-9_-]{1,40}$/.test(q)) {
    if (stale) {
      delete previous.choices;
      return refresh;
    }
    const { codes, at } = previous.choices;
    if (!db.sales || db.sales.at !== at)
      return "Dữ liệu vừa thay đổi. Anh hỏi lại tên khách nhé.";
    const code = q.replace(/^(ma |don )/, "");
    const rows = db.sales.balances?.filter(
      (x) => codes.includes(x.code) && x.code.toLowerCase() === code,
    );
    if (rows?.length !== 1)
      return "Anh chọn một mã trong " + codes.join(", ") + " nhé.";
    delete previous.choices;
    const x = rows[0];
    return `${x.name} · ${x.code} còn ${x.due.toLocaleString("vi-VN")}đ${warning}`;
  }
  const detail = /chua tra dong nao|chua (tra|thu) (mot )?dong/.test(q)
    ? "zero"
    : /\b(chua (thanh toan|tra tien|tt|thu tien|thu du)|cho thanh toan|con (no|thieu tien)|ai no|ai dang no|khach nao dang no|don nao.*(thieu|no|chua tra)|khach.*no tien)\b/.test(
          q,
        )
      ? "balances"
      : /(?:don|phieu|khach).*(?:dang cho|cho duyet|cho xu ly|dang ky moi)|dang cho (?:don|phieu)\b|phieu moi|ai dang cho duyet/.test(
            q,
          )
        ? "pending"
        : previous &&
            /^(?:cua ai|cua khach nao|khach nao|don nao|ai no|ai|ten gi|ho ten gi|la ai)(?: vay| the| nhi)?$/.test(
              q,
            )
          ? previous.detail || "balances"
          : previous?.detail &&
              /^(?:con )?(?:thang truoc|hom qua|hom nay|thang nay|7 ngay)(?: thi sao)?$/.test(
                q,
              )
            ? previous.detail
            : undefined;
  const remaining =
    previous && /^(?:vay )?con thieu bao nhieu(?: tien)?(?: nua)?$/.test(q);
  const periodOnly =
    !!previous &&
    /^(?:con |the |vay )?(?:hom nay|hom qua|thang nay|thang truoc|7 ngay|tat ca)(?: thi sao| the nao)?$/.test(
      q,
    );
  if (!detail && /la gi/.test(q)) return;
  if (
    !detail &&
    !remaining &&
    !periodOnly &&
    !/doanh ?thu|loi nhuan|cong no|da thu|tien ctv|so don hang/.test(q)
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
  const metric = detail
    ? "summary"
    : periodOnly
      ? (previous?.metric ?? "summary")
      : remaining || /cong no/.test(q)
        ? "debt"
        : /\bda thu\b/.test(q) && /\bphan tram\b|%/.test(q)
          ? "rate"
          : /da thu/.test(q) && !/doanh thu/.test(q)
            ? "paid"
            : /loi nhuan/.test(q)
              ? "profit"
              : /tien ctv/.test(q)
                ? "cost"
                : "summary";
  // Only the aggregate all-time summary is safe to answer from an aged
  // snapshot. Debt and order-list views depend on current row state.
  if (stale && (k !== "all" || metric !== "summary" || detail || remaining))
    return refresh;
  db.lastSales = {
    detail,
    metric,
    period: k,
    until: Date.now() + 300000,
  };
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
  const at = new Date(db.sales.at).toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
  });
  if (remaining) return `${label} · Còn thu ${m(r.debt)}\nWeb ${at}${warning}`;
  if (metric === "rate") {
    if (!r.gross)
      return `${label} · Chưa có doanh thu để tính tỷ lệ.\nWeb ${at}${warning}`;
    const rate = (r.paid / r.gross).toLocaleString("vi-VN", {
      style: "percent",
      maximumFractionDigits: 2,
    });
    return `${label} · Đã thu ${rate} (${m(r.paid)}/${m(r.gross)})\nWeb ${at}${warning}`;
  }
  const named =
    q.match(/^da thu cua (.+?)(?: bao nhieu| bn)?$/) ||
    q.match(/^(?:khach )?(.+?) con no(?: bao nhieu| bn)?$/);
  if (
    named &&
    !/^(ai|nao|khach nao|don nao|hien tai|thang nay|hom nay|co ai)$/.test(
      named[1],
    )
  ) {
    const rows = db.sales.balances;
    if (!rows) return "Anh mở lại web để đồng bộ chi tiết nhé.";
    const [from, to] = salesRanges(db.sales.at)[k];
    const matches = rows.filter(
      (x) =>
        x.created >= from &&
        x.created < to &&
        x.name
          .normalize("NFD")
          .replace(/\p{M}/gu, "")
          .toLowerCase()
          .replaceAll("đ", "d") === named[1],
    );
    if (matches.length > 1)
      db.lastSales.choices = {
        at: db.sales.at,
        codes: matches.slice(0, 4).map((x) => x.code),
      };
    if (matches.length > 1)
      return `Có ${matches.length} đơn trùng tên. Anh chọn mã nào trong ${matches
        .slice(0, 4)
        .map((x) => x.code)
        .join(", ")}?${warning}`;
    const x = matches[0];
    if (!x)
      return "Em chưa tìm thấy đơn còn nợ của khách này trong kỳ đã chọn.";
    return `${x.name} · ${x.code} ${x.received === undefined ? "" : "đã thu " + m(x.received) + " · "}còn ${m(x.due)}\nWeb ${at}${warning}`;
  }
  const value = {
    paid: "Đã thu " + m(r.paid),
    profit: "Lãi sau công CTV " + m(r.paid - r.cost),
    debt: "Còn thu " + m(r.debt),
    cost: "Công CTV " + m(r.cost),
    summary: `Tổng ${m(r.gross)} · Đã thu ${m(r.paid)}`,
  }[metric];
  if (detail) {
    const rows = db.sales.balances;
    const pending = detail === "pending";
    if (pending ? !db.sales.pending : !rows)
      return "Chưa có chi tiết. Anh mở lại trang quản trị để đồng bộ nhé.";
    const [start, end] = salesRanges(db.sales.at)[k];
    const entries = pending
      ? db.sales.pending!.map((x) => x || "Chưa có tên")
      : rows!
          .filter((x) => {
            if (detail === "zero" && x.partial) return false;
            return x.created >= start && x.created < end;
          })
          .map(
            (x) =>
              `${x.name.slice(0, 35) || "Chưa có tên"} ${x.code.slice(0, 16)} còn ${m(x.due)}`,
          );
    const title = pending
      ? "phiếu chờ duyệt"
      : detail === "zero"
        ? "đơn chưa trả đồng nào"
        : "đơn chưa thanh toán đủ";
    const header =
      (pending ? "" : label + " · ") +
      (entries.length || "Không có") +
      " " +
      title;
    return [
      header,
      ...entries.slice(0, 3).map((x) => x.slice(0, 80)),
      `Web ${at}${warning}`,
    ].join("\n");
  }
  return `${label} · ${r.count} đơn\n${value}\nWeb cập nhật ${at}${warning}`;
}
