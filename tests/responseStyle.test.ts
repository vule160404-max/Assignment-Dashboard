import test from "node:test";
import assert from "node:assert/strict";
import { empty } from "../server/assistant.js";
import { telegramLife } from "../server/lifeAnswer.js";
for (const [name, output, expected] of [
  [
    "Kết thúc trọn câu",
    "Anh nên nghỉ 15 phút. " + "Hãy dành thời gian cho ".repeat(20),
    "Anh nên nghỉ 15 phút.",
  ],
  [
    "Markdown",
    "## **Gợi ý**\n\n* Đi bộ `15 phút`.\n* Uống nước.",
    "Gợi ý\n\n• Đi bộ 15 phút.\n• Uống nước.",
  ],
  [
    "Không cắt giữa số tiền",
    "Ưu tiên khoản 1.500.000đ trước. " + "Ngân sách ".repeat(50),
    "Ưu tiên khoản 1.500.000đ trước.",
  ],
  [
    "Không lặp lại",
    "Anh nghỉ một chút nhé.\nAnh nghỉ một chút nhé.",
    "Anh nghỉ một chút nhé.",
  ],
])
  test(name, async (t) => {
    process.env.LIFE_AI_ENABLED = "true";
    process.env.PERPLEXITY_API_KEY = "fake";
    t.mock.method(globalThis, "fetch", async () =>
      Response.json({ output_text: output }),
    );
    const db = empty();
    const reply = await telegramLife(
      db,
      { text: "Anh nên bắt đầu từ đâu?" },
      1,
    );
    assert.equal(reply, expected);
    assert.equal(db.chat?.turns[0].assistant, expected);
  });
test("Rút gọn an toàn với emoji và giữ phần chi tiết khi được hỏi", async (t) => {
  process.env.LIFE_AI_ENABLED = "true";
  process.env.PERPLEXITY_API_KEY = "fake";
  const output = "🙂".repeat(180);
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ output_text: output }),
  );
  const db = empty();
  const short = await telegramLife(db, { text: "Anh nên làm gì?" }, 1);
  assert.ok(short.length <= 320);
  assert.equal(short, "🙂".repeat(159) + "…");
  assert.equal(
    await telegramLife(db, { text: "Giải thích kỹ hơn nhé" }, 2),
    output,
  );
});
