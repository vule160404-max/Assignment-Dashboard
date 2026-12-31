import { validate } from "./revenue.js";
import { endpoints } from "./lifeSync.js";
import { telegramLife } from "./lifeAnswer.js";
import { handle } from "./assistantTasks.js";
import {
  connectTelegram,
  telegramReady,
  telegramConfig,
} from "./assistantTelegram.js";
import type { Express, RequestHandler } from "express";
import { randomUUID } from "node:crypto";
import { type Memory, authorize, cards, run } from "./assistant.js";
import { readMemory, saveMemory } from "./assistantStore.js";
import { validateSecondBrainSnapshotPayload } from "../src/lib/secondBrain/vaultConnector.js";
import type { SecondBrainIndexSnapshot } from "../src/lib/secondBrain/types.js";
import { loadBuiltInStarterSecondBrainIndex } from "../src/lib/secondBrain/starterVault.js";

export function registerAssistant(
  app: Express,
  auth: RequestHandler,
  shared: () => Promise<SecondBrainIndexSnapshot | null>,
  store = { readMemory, saveMemory },
) {
  endpoints(app);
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
  type WebhookResult =
    | { status: 200; body?: unknown }
    | { status: 503 };
  const webhookInFlight = new Map<string, Promise<WebhookResult>>();
  app.post(api, auth, owner, async (req, res) => {
    try {
      if (req.body?.action === "writer") return res.sendStatus(410);
      if (["connect", "check"].includes(req.body?.action))
        return connectTelegram(req, res, () => {});
      const { db, version } = await store.readMemory();
      const { action, text, id } = req.body || {};
      if (action === "sales") {
        try {
          const next = validate(req.body.sales);
          if (db.sales && db.sales.at > next.at) return res.sendStatus(409);
          db.sales = next;
        } catch {
          return res.sendStatus(400);
        }
        await store.saveMemory(db, version);
        return res.json({ ok: true });
      }
      if (action === "sync") {
        const v = req.body.index;
        if (
          v?.notes?.some?.((x: any) =>
            /08_personal|life-[a-z0-9-]+\.md/i.test(x?.vaultPath),
          )
        )
          return res.sendStatus(400);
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
    const update = req.body.update_id as number;
    // Key only the message fields that affect the assistant response. Telegram
    // may add/reorder transport metadata while retrying the same update.
    const requestKey = JSON.stringify([
      update,
      String(msg?.text ?? "").trim(),
      String(msg?.caption ?? "").trim(),
      msg?.forward_origin?.chat?.title ?? null,
      msg?.forward_date ?? null,
      String(msg?.reply_to_message?.text ?? ""),
      String(msg?.reply_to_message?.caption ?? ""),
    ]);
    const existing = webhookInFlight.get(requestKey);
    if (existing) {
      const result = await existing;
      if (result.status === 503) return res.sendStatus(503);
      return result.body === undefined ? res.sendStatus(200) : res.status(200).json(result.body);
    }
    const work: Promise<WebhookResult> = (async () => {
    try {
      const { db, version } = await store.readMemory();
      const recent = db.telegramUpdateKeys ?? [];
      // Keep receipts written by the pre-payload-key schema from replaying
      // after an upgrade. New receipts use the richer requestKey below.
      if (recent.includes(requestKey) || (db.telegramUpdates ?? []).includes(update))
        return { status: 200 };
      const out = { reply: await telegramLife(db, msg, update) };
      // Commit the receipt and state together so a failed write remains retryable.
      db.telegramUpdateKeys = [requestKey, ...recent].slice(0, 1024);
      await store.saveMemory(db, version);
      return {
        status: 200,
        body: {
          method: "sendMessage",
          chat_id: uid,
          text: out.reply.slice(0, 4000),
          link_preview_options: { is_disabled: true },
        },
      };
    } catch {
      return { status: 503 };
    }
    })();
    webhookInFlight.set(requestKey, work);
    try {
      const result = await work;
      if (result.status === 503) return res.sendStatus(503);
      return result.body === undefined ? res.sendStatus(200) : res.status(200).json(result.body);
    } finally {
      if (webhookInFlight.get(requestKey) === work) webhookInFlight.delete(requestKey);
    }
  });
}
