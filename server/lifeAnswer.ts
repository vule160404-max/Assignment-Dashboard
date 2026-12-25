import { revenue } from "./revenue.js";
import { think } from "./assistantTasks.js";
import { life, personal } from "./life.js";
import type { Memory } from "./assistant.js";
export async function telegramLife(db: Memory, msg: any, id: number) {
  const text = String(msg.text || "").trim(),
    b = life(db);
  if (db.chat && db.chat.until <= Date.now()) delete db.chat;
  if (!msg.forward_origin && !msg.forward_date && text === "/reset") {
    delete db.chat;
    delete b.confirm;
    return "Đã xóa ngữ cảnh trò chuyện. Ghi chú vẫn còn.";
  }
  if (!msg.forward_origin && !msg.forward_date) {
    const r = revenue(db, text);
    if (r) return r;
  }
  const result = personal(db, msg, id);
  if (b.seen.includes(id)) {
    delete db.chat;
    return result;
  }
  if (
    !text ||
    text.startsWith("/") ||
    msg.forward_origin ||
    msg.forward_date ||
    process.env.LIFE_AI_ENABLED === "false" ||
    result.startsWith("Tôi có thể tìm ghi chú")
  )
    return result;
  const missing = result.startsWith("Chưa tìm thấy");
  if (!missing && process.env.LIFE_AI_ENABLED !== "true") return result;
  const history = db.chat?.turns || [];
  const fullReply = await think(
    JSON.stringify({ history, current: text }),
    missing
      ? []
      : [{ id: "local", title: "Kết quả tra cứu", text: result, path: "" }],
    true,
  );
  const reply =
    fullReply &&
    !/chi tiết|phân tích kỹ|giải thích kỹ/i.test(text) &&
    fullReply.length > 320
      ? fullReply.slice(0, 315).replace(/\s+\S*$/, "") + "…"
      : fullReply;
  if (!reply)
    return missing
      ? "Em tạm thời chưa kết nối được AI. Anh vẫn có thể dùng /tim hoặc /lich."
      : result;
  db.chat = {
    until: Date.now() + 1800000,
    turns: [
      ...history,
      { user: text.slice(0, 900), assistant: reply.slice(0, 1100) },
    ].slice(-5),
  };
  b.seen = [id, ...b.seen].slice(0, 1024);
  return missing ? reply : reply.slice(0, 1600) + "\n\nCăn cứ\n" + result;
}
