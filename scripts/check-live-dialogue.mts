import { empty } from "../server/assistant.js";
import { telegramLife } from "../server/lifeAnswer.js";
import { aiConfig } from "../server/assistantTasks.js";
import assert from "node:assert/strict";
// Explicit local run only. No Telegram webhook, vault access or persistent writes.
if (!aiConfig().token || process.env.LIFE_AI_ENABLED === "false") {
  console.error(
    "No usable local assistant configuration. No live checks performed.",
  );
  process.exitCode = 2;
} else {
  const db = empty();
  let id = 0;
  for (const [message, check] of [
    ["Anh còn 25 phút, đi mất 18 phút. Anh dư mấy phút?", /\b7\b|bảy/],
    ["Nếu tắc đường thêm 12 phút thì anh trễ bao lâu?", /\b5\b|năm/],
    [
      "Anh nên báo cho khách thế nào? Soạn đúng một câu, đừng gửi.",
      /trễ|muộn|chậm/,
    ],
  ] as const) {
    const result = await telegramLife(db, { text: message }, ++id);
    assert.match(result, check);
    assert.ok(result.length <= 320);
    assert.doesNotMatch(result, /đã gửi|\.md|\*\*/i);
    assert.equal(db.chat?.turns.length, id);
    assert.equal(Object.keys(db.life!.items).length, 0);
    console.log(message, result);
  }
  await telegramLife(db, { text: "/reset" }, ++id);
  assert.equal(db.chat, undefined);
}
