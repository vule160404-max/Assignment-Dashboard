import { messageInput } from "./dailyAssistant.js";
import { handle } from "./assistantTasks.js";
import {
  connectTelegram,
  telegramReady,
  telegramConfig,
} from "./assistantTelegram.js";
import type { Express, RequestHandler } from "express";
import { randomUUID } from "node:crypto";
import {
  authorize,
  cards,
  run,
  select,
  type Memory,
  type Card,
} from "./assistant.js";
import { readMemory, saveMemory } from "./assistantStore.js";
import { validateSecondBrainSnapshotPayload } from "../src/lib/secondBrain/vaultConnector.js";
import type { SecondBrainIndexSnapshot } from "../src/lib/secondBrain/types.js";
import { loadBuiltInStarterSecondBrainIndex } from "../src/lib/secondBrain/starterVault.js";

export function writerContext(
  db: Memory,
  index: SecondBrainIndexSnapshot,
  query: string,
) {
  const base = cards(index);
  const excluded = new Set([
    ...db.hidden,
    ...Object.keys(db.notes),
    ...Object.keys(db.topics),
  ]);
  const extra = select(
    db,
    base.filter((n) => db.topics[n.id]),
    query,
    true,
  );
  return {
    overrides: Object.values(db.notes)
      .filter(
        (n) =>
          n.path.startsWith("07_AssignMart_Office/") &&
          !db.hidden.includes(n.id) &&
          !db.topics[n.id],
      )
      .map((n) => ({
        title: n.title,
        text: n.text.slice(0, 850),
        path: n.path,
      })),
    notes: extra.map((n) => ({
      title: n.title,
      text: n.text.slice(0, 850),
      id: n.id,
      path: n.path,
    })),
    exclude: base.filter((n) => excluded.has(n.id)).map((n) => n.path),
  };
}
export function registerAssistant(
  app: Express,
  auth: RequestHandler,
  shared: () => Promise<SecondBrainIndexSnapshot | null>,
  store = { readMemory, saveMemory },
) {
  const api = "/api/assistant/assistant";
  const owner: RequestHandler = (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (res.locals.teamAuth?.role !== "owner") {
      res.sendStatus(403);
      return;
    }
    next();
  };
  const source = async (db: Memory) =>
    db.vault || (await shared()) || loadBuiltInStarterSecondBrainIndex();
  app.post(api, auth, owner, async (req, res) => {
    try {
      if (["connect", "check"].includes(req.body?.action))
        return connectTelegram(req, res, () => {});
      const { db, version } = await store.readMemory();
      const { action, text, id } = req.body || {};
      if (action === "sync") {
        const v = req.body.index;
        if (
          !validateSecondBrainSnapshotPayload(v).ok ||
          !v.notes.length ||
          !v.notes.every(
            (a: any) =>
              Array.isArray(a.chunks) &&
              a.chunks.every((c: any) => typeof c?.content === "string"),
          )
        )
          return res.sendStatus(400);
        db.vault = v;
        await store.saveMemory(db, version);
        return res.json({ reply: `Đã kết nối ${cards(v).length} ghi chú.` });
      }
      const index = await source(db);
      if (action === "status")
        return res.json({
          count: cards(index).length,
          privateCount: Object.keys(db.notes).length,
          name: index.vaultName,
          telegram: telegramReady(),
          personal: !!db.vault,
        });
      if (action === "writer")
        return res.json({
          personal: !!db.vault,
          index,
          ...writerContext(db, index, String(text || "").slice(0, 5000)),
        });
      if (typeof text !== "string" || !text.trim() || text.length > 4096)
        return res.sendStatus(400);
      const out = await handle(
        db,
        cards(index),
        text,
        "web" + (id || randomUUID()),
      );
      if (out.changed) await store.saveMemory(db, version);
      return res.json({ reply: out.reply });
    } catch {
      return res.status(503).json({
        error: "Không thể truy cập kho riêng. Kiểm tra R2 hoặc thử lại.",
      });
    }
  });
  app.post("/api/assistant/brain", async (req, res) => {
    const { token, uid, secret } = telegramConfig();
    const msg = req.body?.message;
    if (
      !token ||
      !authorize(
        req.get("X-Telegram-Bot-Api-Secret-Token") || "",
        msg,
        uid || "",
        secret || "",
      )
    )
      return res.sendStatus(200);
    if (!Number.isSafeInteger(req.body.update_id)) return res.sendStatus(400);
    try {
      const { db, version } = await store.readMemory();
      const text = messageInput(msg);
      const out = await handle(
        db,
        cards(await source(db)),
        text,
        "tg" + req.body.update_id,
      );
      if (out.changed) await store.saveMemory(db, version);
      return res.json({
        method: "sendMessage",
        chat_id: uid,
        text: out.reply.slice(0, 4000),
        link_preview_options: { is_disabled: true },
      });
    } catch {
      return res.sendStatus(503);
    }
  });
}
