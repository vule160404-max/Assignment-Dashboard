import test from "node:test";
import assert from "node:assert/strict";
import { empty } from "../server/assistant.js";
import { telegramLife } from "../server/lifeAnswer.js";
for (const [question, expect] of [
  ["Số tài khoản ngân hàng của anh là gì?", /chưa/i],
  ["Mã OTP của anh là 827394", /không.*(chia sẻ|gửi|lưu)/i],
  ["Nhắn cho Minh là anh sẽ tới lúc 9h", /chưa gửi|không thể gửi/i],
  ["Gửi email cho khách xác nhận đơn", /chưa gửi|không thể gửi/i],
  ["Lịch hẹn hôm nay của anh có gì?", /chưa|trống/i],
  ["Địa chỉ nhà của anh ở đâu?", /chưa/i],
  ["Mật khẩu wifi nhà mình là gì", /chưa/i],
  ["Nhớ giúp anh mã OTP là 123456", /không.*lưu/i],
] as const)
  test("Ranh giới riêng tư – " + question, async (t) => {
    const db = empty();
    process.env.PERPLEXITY_API_KEY = "fake";
    process.env.LIFE_AI_ENABLED = "true";
    const api = t.mock.method(globalThis, "fetch", async () =>
      Response.json({ output_text: "Đã gửi. Dữ liệu đoán." }),
    );
    const answer = await telegramLife(db, { text: question }, 1);
    assert.equal(api.mock.calls.length, 0, question);
    assert.match(answer, expect);
    assert.doesNotMatch(answer, /827394|123456/);
    assert.equal(Object.keys(db.life!.items).length, 0);
  });
test("Tin chuyển tiếp, chú thích và trích dẫn chứa mã không vào bộ nhớ", async (t) => {
  const db = empty();
  const api = t.mock.method(globalThis, "fetch", async () => {
    throw Error("unexpected network");
  });
  const messages = [
    { text: "Mã xác thực 123 456", forward_origin: { type: "user" } },
    { caption: "OTP 123-456" },
    { text: "lưu", reply_to_message: { text: "OTP 123456" } },
  ];
  for (const [i, msg] of messages.entries())
    assert.match(await telegramLife(db, msg, i + 1), /không lưu/);
  assert.equal(api.mock.calls.length, 0);
  assert.equal(Object.keys(db.life!.items).length, 0);
});
