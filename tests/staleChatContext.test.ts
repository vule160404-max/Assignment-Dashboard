import test from "node:test";
import assert from "node:assert/strict";
import { empty } from "../server/assistant.js";
import { telegramLife } from "../server/lifeAnswer.js";
import { snapshot } from "../server/revenue.js";

test("Truy vấn dữ liệu riêng tách lịch sử khỏi lượt AI tiếp theo", async (t) => {
  process.env.LIFE_AI_ENABLED = "true";
  process.env.PERPLEXITY_API_KEY = "fake";
  const bodies: any[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return Response.json({ output_text: "Em đã hiểu." });
  });
  const db = empty();
  await telegramLife(db, { text: "Câu hỏi không có ghi chú" }, 8101);
  assert.equal(db.chat?.turns.length, 1);
  await telegramLife(db, { text: "Số tài khoản của anh là gì?" }, 8102);
  assert.equal(db.chat, undefined);
  await telegramLife(db, { text: "Câu hỏi mới không có ghi chú" }, 8103);
  assert.deepEqual(JSON.parse(bodies[1].input).request.history, []);
});

test("Tin nhắn chứa mã bảo mật cũng kết thúc ngữ cảnh AI", async (t) => {
  process.env.LIFE_AI_ENABLED = "true";
  process.env.PERPLEXITY_API_KEY = "fake";
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ output_text: "Em đã hiểu." }),
  );
  const db = empty();
  await telegramLife(db, { text: "Câu hỏi không có ghi chú" }, 8201);
  assert.ok(db.chat);
  await telegramLife(db, { text: "Mã OTP của anh là 827394" }, 8202);
  assert.equal(db.chat, undefined);
});

test("Truy vấn doanh thu cũng tách lịch sử AI", async (t) => {
  process.env.LIFE_AI_ENABLED = "true";
  process.env.PERPLEXITY_API_KEY = "fake";
  const bodies: any[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return Response.json({ output_text: "Em đã hiểu." });
  });
  const db = empty();
  db.sales = snapshot([
    { totalAmount: 1500000, paidAmount: 900000, staffPayoutAmount: 200000, orderStatus: "completed", createdAt: new Date().toISOString() },
  ]);
  await telegramLife(db, { text: "Câu hỏi không có ghi chú" }, 8301);
  assert.ok(db.chat);
  await telegramLife(db, { text: "Doanh thu tháng này" }, 8302);
  assert.equal(db.chat, undefined);
  await telegramLife(db, { text: "Câu hỏi mới không có ghi chú" }, 8303);
  assert.deepEqual(JSON.parse(bodies[1].input).request.history, []);
});
