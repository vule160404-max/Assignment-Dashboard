import { think } from "./assistantTasks.js";
import { life, personal } from "./life.js";
import type { Memory } from "./assistant.js";
export async function telegramLife(db: Memory, msg: any, id: number) {
  const text = String(msg.text || "").trim();
  const inbox = life(db);
  const result = personal(db, msg, id);
  if (
    process.env.LIFE_AI_ENABLED !== "true" ||
    !text ||
    text.startsWith("/") ||
    msg.forward_origin ||
    msg.forward_date ||
    inbox.seen.includes(id) ||
    !result.includes(" · v") ||
    !/\?|^(anh đã lưu|lần trước|tìm |tra cứu)/iu.test(text)
  )
    return result;
  const notes = Object.values(inbox.items)
    .filter((x) => result.includes(x.id + " · "))
    .slice(0, 4);
  if (!notes.length) return result;
  const reply = await think(
    text,
    notes.map((x) => ({
      id: x.id,
      title: x.source + " " + x.date,
      text: x.text,
      path: "",
    })),
    true,
  );
  if (!reply) return result;
  return (
    "AI tổng hợp từ ghi chú cá nhân\n" +
    reply.slice(0, 1200) +
    "\n\nCăn cứ\n" +
    result
  );
}
