import { calculationContext, continueCalculation, dailyCalculation } from "./dailyCalculation.js";
import { revenue } from "./revenue.js";
import { think } from "./assistantTasks.js";
import { life, personal } from "./life.js";
import type { Memory } from "./assistant.js";

type TelegramReplyCache = Map<string, Promise<string>>;
const telegramReplyCaches = new WeakMap<Memory, TelegramReplyCache>();

function telegramUpdateKey(db: Memory, msg: any, id: number) {
  return JSON.stringify([
    id,
    String(msg?.text ?? "").trim(),
    String(msg?.caption ?? "").trim(),
    msg?.forward_origin?.chat?.title ?? null,
    msg?.forward_date ?? null,
    String(msg?.reply_to_message?.text ?? ""),
    String(msg?.reply_to_message?.caption ?? ""),
    // Revenue snapshots are replaced by web sync. A new snapshot is a new
    // local state, so it must not reuse a reply from the previous snapshot.
    db.sales?.at ?? null,
  ]);
}

export async function telegramLife(db: Memory, msg: any, id: number) {
  // assistantRoutes persists update IDs for webhook retries. This bounded,
  // per-memory cache also protects direct callers and in-flight retries while
  // preserving test/tool callers that reuse an ID for a different message.
  const key = telegramUpdateKey(db, msg, id);
  let cache = telegramReplyCaches.get(db);
  if (!cache) telegramReplyCaches.set(db, (cache = new Map()));
  const previous = cache.get(key);
  if (previous) return previous;
  const pending = telegramLifeOnce(db, msg, id);
  cache.set(key, pending);
  while (cache.size > 1024) cache.delete(cache.keys().next().value!);
  try {
    return await pending;
  } catch (error) {
    if (cache.get(key) === pending) cache.delete(key);
    throw error;
  }
}

async function telegramLifeOnce(db: Memory, msg: any, id: number) {
  const text = String(msg.text ?? "").trim() || String(msg.caption ?? "").trim(),
    b = life(db);
  const normalized = (input: string) =>
    input
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replaceAll("đ", "d")
      .replace(/\s+/g, " ")
      .trim();
  const sensitive = (input: string) =>
    /\b(?:otp|ma xac (?:minh|thuc)|ma dang nhap|ma pin|cvv|cvc)\b/.test(
      normalized(input),
    ) && /\d(?:[ -]?\d){2,}/.test(input);
  const q = normalized(text);
  if (
    [
      text,
      msg.caption,
      msg.reply_to_message?.text,
      msg.reply_to_message?.caption,
    ].some((v) => typeof v === "string" && sensitive(v))
  ) {
    delete b.confirm;
    delete db.chat;
    return "Em không lưu hoặc gửi mã bảo mật. Anh giữ kín mã này nhé.";
  }
  const localOnly =
    /\b(so tai khoan|stk|dia chi nha|mat khau|can cuoc|cccd|ho chieu|so dien thoai|ma pin|otp|lich hen|lich cua anh)\b/.test(
      q,
    );
  if (db.chat && db.chat.until <= Date.now()) delete db.chat;
  if (db.calculation && db.calculation.until <= Date.now()) delete db.calculation;
  if (!msg.forward_origin && !msg.forward_date && text === "/reset") {
    delete db.chat;
    delete b.agenda;
    delete b.last;
    delete db.lastSales;
    delete db.calculation;
    delete b.confirm;
    return "Đã xóa ngữ cảnh trò chuyện. Ghi chú vẫn còn.";
  }
  if (!msg.forward_origin && !msg.forward_date) {
    if (
      /^(?:hãy |em |giúp anh )?(chuyển khoản|chuyển tiền|gửi tiền|thanh toán hộ)/iu.test(
        text,
      )
    ) {
      delete b.confirm;
      return "Em không thể chuyển tiền. Anh kiểm tra người nhận và thực hiện trong ứng dụng ngân hàng nhé.";
    }
    if (
      /^(?:(?:hay|em|giup anh|lam on) )*(?:nhan (?:tin |cho )|gui (?:email|mail|tin nhan|tin cho|zalo|cho )|goi dien )/.test(
        q,
      )
    ) {
      delete b.confirm;
      delete db.lastSales;
      return "Em chưa gửi gì cho người khác. Anh có thể nhờ em soạn nội dung để anh xem trước.";
    }
    const calc = dailyCalculation(q);
    if (calc) {
      delete b.confirm;
      delete b.agenda;
      delete db.lastSales;
      delete db.chat;
      const context = calculationContext(q);
      if (context) db.calculation = context;
      else delete db.calculation;
      return calc;
    }
    if (/^(?:bao gia|chia(?: deu)?|(?:anh )?(?:co )?(?:hen|hop)\b)/.test(q))
      delete db.calculation;
    if (db.calculation) {
      const followup = continueCalculation(q, db.calculation);
      if (followup) {
        delete db.chat;
        return followup;
      }
    }
    const r = revenue(db, text);
    if (r) {
      delete b.agenda;
      delete b.confirm;
      delete db.calculation;
      delete db.chat;
      return r;
    }
    delete db.lastSales;
  }
  const schedule =
    /^lich hen (hom nay|ngay mai)(?: cua anh)?(?: co gi)?[?.!]*$/.exec(q);
  const raw = personal(
    db,
    schedule && !msg.forward_origin && !msg.forward_date
      ? {
          text:
            schedule[1] === "hom nay"
              ? "Hôm nay anh có hẹn gì?"
              : "Ngày mai anh có hẹn gì?",
        }
      : msg,
     id,
  );
  const result = text.startsWith("/") ? raw : spoken(raw, text);
  if (b.seen.includes(id)) {
    delete db.chat;
    return result;
  }
  if (
    !text ||
    localOnly ||
    sensitive(result) ||
    text.startsWith("/") ||
    msg.forward_origin ||
    msg.forward_date ||
    process.env.LIFE_AI_ENABLED === "false" ||
    result.startsWith("Tôi có thể tìm ghi chú")
    ) {
    if (localOnly) delete db.chat;
    return result;
    }
  // Local results may contain personal records. Never send them to the chat provider.
  if (!raw.startsWith("Chưa tìm thấy")) {
    return result;
  }
  const history = db.chat?.turns || [];
  const generated = await think(
    JSON.stringify({ history, current: text }),
    [],
    true,
  );
  const fullReply = (generated || "")
    .replace(/\*\*|```|^#{1,6}[ \t]+/gm, "")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/^[ \t]*[*-][ \t]+/gm, "• ")
    .split(/\r?\n/)
    .filter((line, i, lines) => !i || line.trim() !== lines[i - 1].trim())
    .join("\n")
    .trim();
  const reply = /chi tiết|phân tích kỹ|giải thích kỹ/i.test(text)
    ? fullReply
    : shortAnswer(fullReply);
  if (!reply) {
    return "Em tạm thời chưa kết nối được AI. Anh vẫn có thể dùng /tim hoặc /lich.";
  }
  if (
    /\b(?:em |toi |minh )?(?:(?:da |vua )(?:thuc hien(?: viec| thao tac)?|lam|xu ly|tao|lap|gui|hoan tat|hoan thanh|nhac|cap nhat|dong bo)|da chuyen (?:tien|khoan)|thanh toan|gui (?:tin|email|mail|zalo)|dat (?:lich|nhac)|cap nhat (?:doanh thu|thanh toan))\b/.test(
      normalized(fullReply),
    )
  )
  {
    return "Em chưa thực hiện thao tác nào. Anh muốn em giúp chuẩn bị nội dung gì?";
  }
  db.chat = {
    until: Date.now() + 1800000,
    turns: [
      ...history,
      { user: text.slice(0, 900), assistant: reply.slice(0, 1100) },
    ].slice(-5),
  };
  b.seen = [id, ...b.seen].slice(0, 1024);
  return reply;
}

function spoken(raw: string, text: string) {
  const clean = raw
    .replace(/^(?:Chủ tài khoản|Chuyển tiếp .*?) · .+ · v\d+ · .*$/gm, "")
    .trim();
  if (clean.includes("Chọn /gan")) return clean.slice(0, 320);
  if (/^Đã hoàn thành /.test(clean)) return "Đã hoàn thành việc này.";
  const compact = clean
    .replace(/(?:^|\n)[a-f0-9]{8}-[a-f0-9]{3} · /g, "\n")
    .trim()
    .replace(/^(Đã lưu · |Xóa )[a-f0-9]{8}-[a-f0-9]{3} · /, "$1")
    .replace(/^(Đã lưu · |Xóa )(?:nhớ giúp anh |ghi nhớ |nhớ |lưu )/iu, "$1")
    .replace(/(\d{4})-(\d{2})-(\d{2})/g, "$3/$2/$1")
    .replace(/(\d{2}\/\d{2}\/\d{4}) 📅 \1/g, "$1");
  if (compact.startsWith("Đã lưu · ") && /^nhắc anh /i.test(text))
    return (
      compact
        .replace("Đã lưu · ", "Đã lưu việc ")
        .replace(/nhắc anh /i, "")
        .slice(0, 255) + ". Em chưa đặt nhắc giờ."
    );
  if (/^(Còn hạn|Đã hết hạn)/.test(compact) && !compact.includes("\n\n")) {
    const date = clean.match(/📅 (\d{4})-(\d{2})-(\d{2})/);
    const expiry = date?.slice(1).reverse().join("/");
    if (date)
      return compact.startsWith("Còn hạn")
        ? "Theo ghi chú của anh, máy còn bảo hành đến " + expiry + "."
        : "Theo ghi chú của anh, máy đã hết bảo hành ngày " + expiry + ".";
  }
  return compact.slice(0, 320);
}

function shortAnswer(text: string) {
  if (text.length <= 320) return text;
  const prefix = text.slice(0, 320);
  const end = [...text.matchAll(/[.!?…](?=\s|$)/gu)]
    .filter((m) => m.index < 320)
    .pop();
  if (end) return prefix.slice(0, end.index + 1);
  const cutoff = prefix.slice(0, 319).replace(/\s+\S*$/u, "");
  const tail = text.slice(cutoff.length).match(/^\s+(\S+)/u);
  if (tail && /\d/u.test(tail[1])) {
    const full = cutoff + " " + tail[1];
    return full + (full.length < text.length ? "…" : "");
  }
  const words = cutoff;
  return words.replace(/[\uD800-\uDBFF]$/, "") + "…";
}
