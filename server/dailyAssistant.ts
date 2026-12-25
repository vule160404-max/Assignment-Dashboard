import type { Memory, Card } from "./assistant.js";
export function messageInput(m: any) {
  const quoted = m.reply_to_message?.text || m.reply_to_message?.caption;
  const s = String(m.text || m.caption || "").trim();
  if (!s) return "/web";
  const match = /^\/?(?:lưu|luu|nhớ)(?:\s+(.+))?$/iu.exec(s);
  const forward = m.forward_origin || m.forward_date || !m.text;
  if (forward || (quoted && match)) {
    const content = forward ? s : String(quoted);
    const title = (
      (!forward && match?.[1]) ||
      content.split("\n")[0] ||
      "Ghi chú"
    )
      .replaceAll("|", "-")
      .slice(0, 90);
    return "/nhap " + title + " | " + content;
  }
  return s;
}
export function daily(db: Memory, base: Card[], text: string) {
  const notes = {
    ...Object.fromEntries(base.map((n) => [n.id, n])),
    ...db.notes,
  };
  const recent = (db.history || [])
    .map((h) => h.id)
    .filter(
      (id, i, a) => a.indexOf(id) === i && !db.hidden.includes(id) && notes[id],
    )
    .slice(0, 8)
    .map((id) => id + " · " + notes[id].title)
    .join("\n");
  if (text === "/moi") return recent || "Chưa có cập nhật.";
  if (/^\/ngay$|^hôm nay (có gì|làm gì|cần làm gì)\??$/iu.test(text))
    return (
      new Date().toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) +
      " · Việc đang mở\n" +
      (db.tasks?.map((t, i) => `${i + 1}. ${t.title}`).join("\n") ||
        "Chưa có việc.") +
      "\n\nKiến thức mới\n" +
      (recent || "Chưa có cập nhật.")
    );
  if (text === "/web")
    return "Tôi đọc tin chữ và chú thích. Mở web để xử lý tệp, chỉnh sửa và xuất bài.\nhttps://assignmart.forum/admin/ai-writer\nĐơn hàng https://assignmart.forum/admin/orders\nKho https://assignmart.forum/admin/assistant";
  if (text === "/hoantac") {
    const h = db.history?.shift();
    if (!h) return "Chưa có thay đổi để hoàn tác.";
    if (h.before) db.notes[h.id] = h.before;
    else delete db.notes[h.id];
    if (!notes[h.id] || (!base.some((x) => x.id === h.id) && !h.before)) {
      delete db.topics[h.id];
      db.hidden = db.hidden.filter((x) => x !== h.id);
    }
    return "Đã hoàn tác nội dung " + h.id;
  }
}
