// Input is normalized by telegramLife. Only handle explicit calculations.
export type CalculationContext =
  | { kind: "quote"; net: number; until: number }
  | { kind: "split"; total: number; until: number }
  | { kind: "travel"; appointmentMinutes: number; bufferMinutes: number; until: number };

const money = (x: number) => x.toLocaleString("vi-VN") + "đ";

export function dailyCalculation(input: string) {
  const q = input
    .replace(/[?!.]+$/, "")
    .replace(/^(?:em |hay |giup anh |tinh giup anh )+/, "");
  if (/^bao gia \d/.test(q)) return quote(q);
  if (/^chia (?:deu )?(?:tien |hoa don |[0-9])/.test(q)) {
    const parts =
      /^chia (?:deu )?(?:tien |hoa don )?(.+?) (?:cho |thanh )?(\d+) (?:nguoi|phan|suat)$/.exec(
        q,
      );
    if (!parts)
      return "Anh cho em tổng tiền và số người nhé. Ví dụ “Chia 450k cho 3 người”.";
    const [, amount, n] = parts;
    const total = readMoney(amount);
    if (
      !Number.isSafeInteger(total) ||
      total <= 0 ||
      !Number.isSafeInteger(+n) ||
      +n < 1 ||
      +n > 10000
    )
      return "Anh kiểm tra lại số tiền và số người nhé.";
    const share = Math.floor(total / +n),
      rest = total % +n;
    const money = (x: number) => x.toLocaleString("vi-VN") + "đ";
    return rest
      ? `${rest} người trả ${money(share + 1)}, ${+n - rest} người trả ${money(share)}.`
      : `Mỗi người ${money(share)}.`;
  }
  if (
    !/^(?:anh )?(?:co )?(?:hen|hop) .*\b(?:di mat|di het|xuat phat|di luc)\b/.test(
      q,
    )
  )
    return;
  const m =
    /^(?:anh )?(?:co )?(?:hen|hop) (?:luc )?(\d{1,2})(?:h|:| gio)(\d{2})?,? di (?:mat|het) (\d+) (?:phut|p)(?:,? (?:den som|du phong) (\d+) (?:phut|p))?(?:,? (?:nen )?(?:di|xuat phat) luc may gio)?$/.exec(
      q,
    );
  if (!m || +m[1] > 23 || +(m[2] || 0) > 59 || +m[3] < 1 || +m[3] + +(m[4] || 0) >= 1440)
    return "Anh ghi giờ hẹn và thời gian đi nhé. Ví dụ “Hẹn 8h30, đi mất 35 phút”.";
  const minutes =
    Number(m[1]) * 60 + Number(m[2] || 0) - Number(m[3]) - Number(m[4] || 0);
  const time = new Date((minutes + 1440) * 60000).toISOString().slice(11, 16);
  return `Anh nên xuất phát lúc ${time}${minutes < 0 ? " hôm trước" : ""}.`;
}

export function calculationContext(input: string, now = Date.now()): CalculationContext | undefined {
  const q = input.replace(/[?!.]+$/, "").replace(/^(?:em |hay |giup anh |tinh giup anh )+/, "");
  if (/^bao gia \d/.test(q)) {
    const m = /^bao gia (.+?)(?:,? giam (\d+)%)?(?:,? coc (.+))?$/.exec(q);
    if (!m) return;
    const base = readMoney(m[1]), rate = Number(m[2] || 0);
    if (!Number.isSafeInteger(base * 100) || base <= 0 || rate > 100) return;
    const net = Math.round((base * (100 - rate)) / 100);
    const raw = m[3] || "0", pct = /^(\d+)%$/.exec(raw);
    if (pct && Number(pct[1]) > 100) return;
    const paid = pct ? Math.round((net * Number(pct[1])) / 100) : readMoney(raw);
    if (!Number.isSafeInteger(paid) || paid > net) return;
    return { kind: "quote", net, until: now + 300000 };
  }
  if (/^chia (?:deu )?(?:tien |hoa don |[0-9])/.test(q)) {
    const m = /^chia (?:deu )?(?:tien |hoa don )?(.+?) (?:cho |thanh )?(\d+) (?:nguoi|phan|suat)$/.exec(q);
    if (!m) return;
    const total = readMoney(m[1]), n = Number(m[2]);
    if (!Number.isSafeInteger(total) || total <= 0 || !Number.isSafeInteger(n) || n < 1 || n > 10000) return;
    return { kind: "split", total, until: now + 300000 };
  }
  const m = /^(?:anh )?(?:co )?(?:hen|hop) (?:luc )?(\d{1,2})(?:h|:| gio)(\d{2})?,? di (?:mat|het) (\d+) (?:phut|p)(?:,? (?:den som|du phong) (\d+) (?:phut|p))?(?:,? (?:nen )?(?:di|xuat phat) luc may gio)?$/.exec(q);
  if (!m || Number(m[1]) > 23 || Number(m[2] || 0) > 59 || Number(m[3]) < 1 || Number(m[3]) + Number(m[4] || 0) >= 1440) return;
  return { kind: "travel", appointmentMinutes: Number(m[1]) * 60 + Number(m[2] || 0), bufferMinutes: Number(m[4] || 0), until: now + 300000 };
}

export function continueCalculation(input: string, context: CalculationContext, now = Date.now()) {
  if (context.until <= now) return;
  const q = input.replace(/[?!.]+$/, "");
  if (context.kind === "quote") {
    const m = /(?:coc|dat coc)\s*(\d+)%/.exec(q);
    if (!m || Number(m[1]) > 100) return;
    const paid = Math.round(context.net * Number(m[1]) / 100);
    return `Giá sau giảm ${money(context.net)} · Cọc ${money(paid)} · Còn ${money(context.net - paid)}.`;
  }
  if (context.kind === "split") {
    const m = /(?:con|chia cho|cho)\s*(\d+)\s*nguoi/.exec(q);
    if (!m) return;
    const n = Number(m[1]);
    if (!Number.isSafeInteger(n) || n < 1 || n > 10000) return;
    const share = Math.floor(context.total / n), rest = context.total % n;
    return rest ? `${rest} người trả ${money(share + 1)}, ${n - rest} người trả ${money(share)}.` : `Mỗi người ${money(share)}.`;
  }
  const m = /(?:di|di het|di mat)\s*(\d+)\s*phut/.exec(q);
  if (!m) return;
  const minutes = context.appointmentMinutes - Number(m[1]) - context.bufferMinutes;
  const time = new Date((minutes + 1440) * 60000).toISOString().slice(11, 16);
  return `Anh nên xuất phát lúc ${time}${minutes < 0 ? " hôm trước" : ""}.`;
}

function readMoney(s: string) {
  const m =
    /^(\d{1,3}(?:\.\d{3})+|\d+)(?:\s*(trieu|tr|k)(\d{1,3})?)?\s*(?:d|dong|vnd)?$/.exec(
      s,
    );
  if (!m) return NaN;
  const [, v, u, t] = m;
  const scale = u === "k" ? 1000 : u ? 1000000 : 1;
  return (
    Number(v.replaceAll(".", "")) * scale +
    Number((t || "").padEnd(u === "k" ? 3 : 6, "0"))
  );
}
function quote(q: string) {
  const hint =
    "Anh ghi giá, mức giảm và cọc nhé. Ví dụ “Báo giá 1tr5 giảm 10% cọc 30%”.";
  const m = /^bao gia (.+?)(?:,? giam (\d+)%)?(?:,? coc (.+))?$/.exec(q);
  if (!m) return hint;
  const base = readMoney(m[1]),
    rate = Number(m[2] || 0),
    raw = m[3] || "0";
  if (!Number.isSafeInteger(base * 100) || base <= 0) return hint;
  const pct = /^(\d+)%$/.exec(raw);
  if (rate > 100 || (pct && Number(pct[1]) > 100))
    return "Tỷ lệ tối đa là 100%.";
  const net = Math.round((base * (100 - rate)) / 100),
    paid = pct ? Math.round((net * Number(pct[1])) / 100) : readMoney(raw);
  if (!Number.isSafeInteger(paid)) return hint;
  if (paid > net) return "Tiền cọc vượt giá sau giảm. Anh kiểm tra lại nhé.";
  const fmt = (v: number) => v.toLocaleString("vi-VN") + "đ";
  return `Giá sau giảm ${fmt(net)} · Cọc ${fmt(paid)} · Còn ${fmt(net - paid)}.`;
}
