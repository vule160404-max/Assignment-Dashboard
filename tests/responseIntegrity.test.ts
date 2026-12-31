import test from "node:test";
import assert from "node:assert/strict";
import { empty } from "../server/assistant.js";
import { telegramLife } from "../server/lifeAnswer.js";

test("Không cho AI tự nhận đã thực hiện thao tác chung", async (t) => {
  process.env.LIFE_AI_ENABLED = "true";
  process.env.PERPLEXITY_API_KEY = "fake";
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ output_text: "Em đã thực hiện thao tác gửi báo cáo cho anh." }),
  );
  const db = empty();
  const reply = await telegramLife(db, { text: "Câu hỏi không có ghi chú" }, 9101);
  assert.match(reply, /chưa thực hiện/i);
  assert.equal(db.chat, undefined);
});

test("Không cho AI tự nhận đã tạo hoặc xử lý việc", async (t) => {
  process.env.LIFE_AI_ENABLED = "true";
  process.env.PERPLEXITY_API_KEY = "fake";
  for (const output of [
    "Em đã tạo lịch hẹn cho anh.",
    "Em đã xử lý yêu cầu của anh.",
    "Em đã thực hiện việc gửi báo cáo cho anh.",
    "Em đã gửi báo cáo cho anh.",
    "Em đã hoàn tất việc cập nhật.",
    "Em đã nhắc lịch cho anh rồi.",
    "Em đã hoàn thành việc gửi báo cáo cho anh.",
    "Em vừa gửi báo cáo cho anh.",
    "Em đã đồng bộ doanh thu rồi.",
  ]) {
    t.mock.method(globalThis, "fetch", async () => Response.json({ output_text: output }));
    const db = empty();
    const reply = await telegramLife(db, { text: "Câu hỏi mới" }, Math.floor(Math.random() * 100000) + 9200);
    assert.match(reply, /chưa thực hiện/i);
    assert.equal(db.chat, undefined);
    t.mock.reset();
  }
});

test("Không cắt mất mã số ở cuối câu trả lời ngắn", async (t) => {
  process.env.LIFE_AI_ENABLED = "true";
  process.env.PERPLEXITY_API_KEY = "fake";
  const output = "A".repeat(312) + " 123456789";
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ output_text: output }),
  );
  const reply = await telegramLife(empty(), { text: "Câu hỏi mới" }, 9102);
  assert.match(reply, /123456789/);
});
