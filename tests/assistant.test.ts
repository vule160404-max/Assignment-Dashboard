import test from "node:test";
import assert from "node:assert/strict";
import { run, select, empty, authorize } from "../server/assistant.js";
test("private channel, correct secret and owner required", () => {
  const msg = { from: { id: 42 }, chat: { id: 42, type: "private" } };
  const s = "A".repeat(40);
  assert.ok(authorize(s, msg, "42", s));
  assert.ok(!authorize(s, msg, "44", s));
  assert.ok(!authorize("x", msg, "42", s));
  assert.ok(
    !authorize(s, { ...msg, chat: { id: 42, type: "group" } }, "42", s),
  );
  assert.ok(!authorize("", msg, "42", ""));
});
test("memory lifecycle, topic isolation, replay and recovery", () => {
  const db = empty();
  const ask = (text: string, id: string) => run(db, [], text, id);
  ask("/luu logistics | Dùng đơn vị TEU khi phân tích container", "tg1");
  ask("/luu logistics | Nội dung khác", "tg1");
  assert.equal(Object.keys(db.notes).length, 1);
  const id = Object.keys(db.notes)[0];
  assert.match(JSON.stringify(select(db, [], "Logistics")), /TEU/);
  assert.equal(select(db, [], "tài chính").length, 0);
  ask("/sua " + id + " | logistics | Kiểm tra vận đơn", "tg2");
  assert.match(ask("/tim vận đơn", "tg3").reply, /vận đơn/);
  ask("/an " + id, "tg4");
  assert.equal(select(db, [], "logistics").length, 0);
  ask("/hien " + id, "tg5");
  assert.equal(select(db, [], "logistics").length, 1);
});
import express from "express";
import { registerAssistant } from "../server/assistantRoutes.js";
import { assemble } from "../src/lib/assistantWriter.js";
import { buildSecondBrainIndex } from "../src/lib/secondBrain/markdownVaultParser.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
test("Telegram stays private and retired endpoint returns 410", async (t) => {
  const app = express();
  app.use(express.json({ limit: "4mb" }));
  let db = empty();
  registerAssistant(
    app,
    (req, res, next) => {
      res.locals.teamAuth = { role: req.get("role") };
      next();
    },
    async () => null,
    {
      async readMemory() {
        return { db: structuredClone(db) };
      },
      async saveMemory(d) {
        db = d;
      },
    },
  );
  const server = app.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${(server.address() as any).port}/api/assistant/`;
  const secret = "Z".repeat(40);
  Object.assign(process.env, {
    ASSISTANT_BOT_TOKEN: "fake",
    ASSISTANT_OWNER_ID: "42",
    ASSISTANT_WEBHOOK_SECRET: secret,
  });
  const post = (body: object, route = "assistant", role = "owner") =>
    fetch(url + route, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        role,
        "X-Telegram-Bot-Api-Secret-Token": secret,
      },
      body: JSON.stringify(body),
    });
  assert.equal((await post({}, "assistant", "staff")).status, 403);
  const root = process.env.TEST_VAULT_PATH;
  const index = buildSecondBrainIndex(
    root
      ? fs
          .readdirSync(root, { recursive: true, encoding: "utf8" })
          .filter((x) => x.endsWith(".md"))
          .map((relativePath) => ({
            relativePath,
            content: fs.readFileSync(path.join(root, relativePath), "utf8"),
          }))
      : [
          {
            relativePath: "07_AssignMart_Office/data_specialist-work.md",
            content: "## Rule\nCheck data.",
          },
        ],
    "demo",
  );
  console.log(
    "active",
    index.noteCount,
    "specialist",
    index.notes.filter((n) => n.vaultPath.startsWith("07_")).length,
  );
  assert.equal((await post({ action: "sync", index })).status, 200);
  const body = {
    message: {
      from: { id: 42 },
      chat: { type: "private", id: 42 },
      text: "/luu Logistics | Private TEU",
    },
    update_id: 15,
  };
  assert.match((await (await post(body, "brain")).json()).text, /Đã lưu/);
  assert.equal(await (await post(body, "brain")).text(), "OK");
  assert.equal(Object.keys(db.life!.items).length, 1);
  assert.equal(Object.keys(db.notes).length, 0);
  const { snapshot } = await import("../server/revenue.js");
  const sales = snapshot(
    [
      {
        clientDisplayName: "Mai",
        orderCode: "DH1",
        totalAmount: 1200000,
        paidAmount: 200000,
      },
    ],
    Date.now(),
    [{ status: "new", customerName: "An" }],
  );
  assert.equal(
    (await post({ action: "sales", sales }, "assistant", "staff")).status,
    403,
  );
  assert.equal((await post({ action: "sales", sales })).status, 200);
  const query = async (text: string, update_id: number) =>
    (
      await (
        await post({ message: { ...body.message, text }, update_id }, "brain")
      ).json()
    ).text;
  assert.match(
    await query("hiện tại tôi thấy có 1 đơn hàng đang chờ họ tên gì", 16),
    /An/,
  );
  assert.match(
    await query("có đơn nào chưa thanh toán không", 17),
    /Mai.*1.000.000/,
  );
  assert.equal(Object.keys(db.life!.items).length, 1);
  sales.balances[0].due = 11;
  assert.equal((await post({ action: "sales", sales })).status, 400);
  const a = await post({ action: "writer", text: "Private TEU" });
  assert.equal(a.status, 410);
  assert.doesNotMatch(await a.text(), /Private TEU/);
});
import { ingestVaultFromFileList } from "../src/lib/secondBrain/vaultConnector.js";
import { connectTelegram } from "../server/assistantTelegram.js";
test("private vault preview never writes to the shared browser cache", async () => {
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let writes = 0;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      setItem() {
        writes++;
      },
    },
  });
  try {
    const rows = [
      {
        name: "topic.md",
        webkitRelativePath: "root/topic.md",
        text: async () => "# Topic\nInternal note",
      },
    ];
    const index = await ingestVaultFromFileList(rows, null, false);
    assert.equal(index.noteCount, 1);
    assert.equal(writes, 0);
    await ingestVaultFromFileList(rows);
    assert.equal(writes, 1);
  } finally {
    if (old) Object.defineProperty(globalThis, "localStorage", old);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
test("register verified bot, never replace a different webhook", async () => {
  Object.assign(process.env, {
    APP_URL: "https://example.test",
    ASSISTANT_OWNER_ID: "42",
    ASSISTANT_BOT_TOKEN: "demo",
    ASSISTANT_WEBHOOK_SECRET: "t".repeat(40),
  });
  const previous = fetch;
  let url = "https://other.test";
  let writes = 0,
    status = 200;
  let reply = "";
  const res = {
    status(n: number) {
      status = n;
      return this;
    },
    json(o: any) {
      reply = o.reply || o.error;
    },
  };
  globalThis.fetch = async (input, init) => {
    const method = String(input).split("/").pop();
    if (method === "setWebhook") {
      const args = JSON.parse(String(init?.body));
      assert.equal(args.secret_token, "t".repeat(40));
      url = args.url;
      writes++;
    }
    return Response.json({
      ok: true,
      result: { url, username: "fixture", pending_update_count: 0 },
    });
  };
  try {
    const call = () =>
      connectTelegram(
        { body: { action: "connect" } } as any,
        res as any,
        () => {},
      );
    await call();
    assert.equal(status, 409);
    assert.equal(writes, 0);
    url = "";
    await call();
    assert.equal(writes, 1);
    assert.equal(url, "https://example.test/api/assistant/brain");
    assert.match(reply, /đã đăng ký/);
  } finally {
    globalThis.fetch = previous;
  }
});
import { cards } from "../server/assistant.js";

test("sections select the right specialist method and ignore assistant changes", () => {
  const index = buildSecondBrainIndex(
    ["regression", "cashflow", "synthesis"].map((name) => ({
      relativePath: `07_AssignMart_Office/method-${name}.md`,
      content: `---\nid: am-method-${name}\nstatus: active\n---\n## ${name}\nRule-${name}`,
    })),
    "test",
  );
  const db = empty();
  const base = cards(index);
  const render = (cue: string) =>
    JSON.stringify(
      assemble(index, undefined, "Bài nghiên cứu", false, [], cue).parts,
    );
  assert.match(render("2.1 Hồi quy tuyến tính"), /Rule-regression/);
  assert.doesNotMatch(render("Tổng quan"), /Rule-regression/);
  assert.match(render("Tổng quan"), /Rule-synthesis/);
  assert.match(render("NPV"), /Rule-cashflow/);
  assert.doesNotMatch(render("Không dùng hồi quy"), /Rule-regression/);
  const card = base.find((c) => c.path.endsWith("method-regression.md"))!;
  run(db, base, "/sua " + card.id + " | Quy tắc mới | ABC-specific", "4");
  assert.doesNotMatch(render("Hồi quy"), /ABC-specific/);
  assert.match(render("Hồi quy"), /Rule-regression/);
  run(db, base, "/an " + card.id, "5");
  assert.doesNotMatch(render("Hồi quy"), /ABC-specific/);
});
