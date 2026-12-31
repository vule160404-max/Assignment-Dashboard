import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import { empty } from "../server/assistant.js";
import { snapshot } from "../server/revenue.js";
import { registerAssistant } from "../server/assistantRoutes.js";
test("Webhook riêng tư, thử lại khi lỗi ghi, không trả lời hai lần", async (t) => {
  const secret = "x".repeat(40);
  Object.assign(process.env, {
    ASSISTANT_WEBHOOK_SECRET: secret,
    ASSISTANT_OWNER_ID: "42",
    ASSISTANT_BOT_TOKEN: "fake",
    LIFE_AI_ENABLED: "false",
  });
  let db = empty(),
    writes = 0,
    reads = 0,
    fail = false;
  db.sales = snapshot([
    {
      clientDisplayName: "An",
      orderCode: "DH55",
      totalAmount: 500000,
      paidAmount: 0,
    },
  ]);
  const app = express();
  app.use(express.json());
  registerAssistant(
    app,
    (_req, _res, next) => next(),
    async () => null,
    {
      readMemory: async () => {
        reads++;
        return { db: structuredClone(db), version: String(writes) };
      },
      saveMemory: async (next, v) => {
        if (fail || v !== String(writes)) throw Error("conflict");
        db = structuredClone(next);
        writes++;
      },
    },
  );
  const server = app.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const url = `http://127.0.0.1:${(server.address() as any).port}/api/assistant/brain`;
  const post = (
    update_id: number,
    text: string,
    uid = 42,
    type = "private",
    key = secret,
  ) =>
    fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Telegram-Bot-Api-Secret-Token": key,
      },
      body: JSON.stringify({
        update_id,
        message: { text, from: { id: uid }, chat: { id: uid, type } },
      }),
    });
  const q = "có đơn nào chưa thanh toán không";
  for (const res of [
    await post(10, q, 55),
    await post(10, q, 42, "group"),
    await post(10, q, 42, "private", "bad"),
  ])
    assert.equal(await res.text(), "OK");
  assert.equal(reads, 0);
  fail = true;
  assert.equal((await post(10, q)).status, 503);
  fail = false;
  const first = await (await post(10, q)).json();
  assert.equal(first.chat_id, "42");
  assert.match(first.text, /DH55/);
  assert.equal(first.method, "sendMessage");
  const changedPayload = await (await post(10, "Nhớ giúp anh mã hồ sơ A30")).json();
  assert.match(changedPayload.text, /Đã lưu/);
  const note = "Nhớ giúp anh mã hồ sơ A31";
  assert.match((await (await post(12, note)).json()).text, /Đã lưu/);
  await post(11, "/lich");
  assert.equal(writes, 4);
  for (const [id, text] of [
    [10, q],
    [12, note],
    [11, "/lich"],
  ] as const)
    assert.equal(await (await post(id, text)).text(), "OK");
  assert.equal(writes, 4);
  assert.equal(Object.keys(db.life!.items).length, 2);
});

test("Webhook đồng thời cùng payload chỉ chạy một side effect", async (t) => {
  const secret = "y".repeat(40);
  Object.assign(process.env, {
    ASSISTANT_WEBHOOK_SECRET: secret,
    ASSISTANT_OWNER_ID: "42",
    ASSISTANT_BOT_TOKEN: "fake",
    LIFE_AI_ENABLED: "false",
  });
  let db = empty();
  let reads = 0;
  let writes = 0;
  const app = express();
  app.use(express.json());
  registerAssistant(app, (_req, _res, next) => next(), async () => null, {
    readMemory: async () => {
      reads++;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { db: structuredClone(db), version: String(writes) };
    },
    saveMemory: async (next, version) => {
      assert.equal(version, String(writes));
      db = structuredClone(next);
      writes++;
    },
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const url = `http://127.0.0.1:${(server.address() as any).port}/api/assistant/brain`;
  const payload = {
    update_id: 77,
    message: { text: "Nhớ giúp anh mã hồ sơ B77", from: { id: 42 }, chat: { id: 42, type: "private" } },
  };
  const request = (extra: Record<string, unknown> = {}) => fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret },
    body: JSON.stringify({ ...payload, message: { ...payload.message, ...extra } }),
  });
  const responses = await Promise.all([request(), request({ extra_field: "ignored" })]);
  assert.deepEqual(responses.map((response) => response.status), [200, 200]);
  assert.equal(reads, 1);
  assert.equal(writes, 1);
  assert.equal(Object.keys(db.life!.items).length, 1);
});

test("Webhook không phát lại receipt của schema cũ", async (t) => {
  const secret = "z".repeat(40);
  Object.assign(process.env, {
    ASSISTANT_WEBHOOK_SECRET: secret,
    ASSISTANT_OWNER_ID: "42",
    ASSISTANT_BOT_TOKEN: "fake",
    LIFE_AI_ENABLED: "false",
  });
  let db = empty();
  db.telegramUpdates = [123];
  let reads = 0;
  let writes = 0;
  const app = express();
  app.use(express.json());
  registerAssistant(app, (_req, _res, next) => next(), async () => null, {
    readMemory: async () => ({ db: structuredClone((reads++, db)), version: "0" }),
    saveMemory: async (next) => {
      db = structuredClone(next);
      writes++;
    },
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const response = await fetch(`http://127.0.0.1:${(server.address() as any).port}/api/assistant/brain`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret },
    body: JSON.stringify({
      update_id: 123,
      message: { text: "Nhớ giúp anh mã cũ", from: { id: 42 }, chat: { id: 42, type: "private" } },
    }),
  });
  assert.equal(await response.text(), "OK");
  assert.equal(reads, 1);
  assert.equal(writes, 0);
  assert.equal(db.life, undefined);
});
