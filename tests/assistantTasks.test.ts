import { test } from "node:test";
import assert from "node:assert/strict";
import { empty } from "../server/assistant.js";
import { handle } from "../server/assistantTasks.js";
import { telegramConfig } from "../server/assistantTelegram.js";
test("proposal is scoped, confirmed once and cancellable", async () => {
  const db = empty();
  const ask = (s: string, id: string) => handle(db, [], s, id);
  await ask("/viec Gửi dàn ý ngày mai", "tg1");
  assert.equal(db.tasks?.length || 0, 0);
  await ask("OK", "web1");
  assert.equal(db.tasks?.length || 0, 0);
  await ask("OK", "tg2");
  await ask("OK", "tg2");
  assert.equal(db.tasks?.length, 1);
  assert.match((await ask("/viec", "tg3")).reply, /dàn ý/);
  await ask("/viec Kiểm tra", "tg4");
  await ask("hủy", "tg5");
  await ask("ok", "tg6");
  assert.equal(db.tasks?.length, 1);
});
test("private legacy Telegram only", () => {
  assert.equal(
    telegramConfig({ TELEGRAM_CHAT_ID: "-123", TELEGRAM_BOT_TOKEN: "abc" }).uid,
    "",
  );
  assert.equal(
    telegramConfig({ TELEGRAM_CHAT_ID: "123", TELEGRAM_BOT_TOKEN: "abc" }).uid,
    "123",
  );
});
