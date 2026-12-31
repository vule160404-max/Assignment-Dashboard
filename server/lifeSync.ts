import { life, add, revise, brief, day } from "./life.js";
import type { Memory } from "./assistant.js";
import type { Express } from "express";
import { telegramConfig } from "./assistantTelegram.js";
import { readMemory, saveMemory } from "./assistantStore.js";
import { createHash } from "node:crypto";
export function exchange(
  db: Memory,
  changes: { id: string; v: number; text: string }[],
) {
  const b = life(db);
  for (const { id, v, text } of changes) {
    if (
      !/^[a-z0-9-]{6,50}$/.test(id) ||
      typeof text !== "string" ||
      !text.trim() ||
      !Number.isSafeInteger(v) ||
      v < 0 ||
      text.length > 24000
    )
      throw Error();
    if (b.deleted.includes(id)) continue;
    const n = b.items[id];
    if (!n) add(b, text, "Obsidian", false, id);
    else if (n.text === text) n.ack = n.v;
    else if (v < n.v && n.old[n.v - v - 1] === text) continue;
    else if (v === n.v) revise(n, text);
    else {
      const rawConflictId = `${id}-conflict-${v}`;
      const suffix = `-c-${createHash("sha256").update(`${id}:${v}`).digest("hex").slice(0, 10)}-${v}`;
      let conflictId = rawConflictId.length <= 50
        ? rawConflictId
        : id.slice(0, 50 - suffix.length) + suffix;
      if (b.items[conflictId] && b.items[conflictId].text !== text) {
        const uniqueSuffix = `-h-${createHash("sha256").update(`${id}:${v}:${text}`).digest("hex").slice(0, 16)}`;
        conflictId = conflictId.slice(0, 50 - uniqueSuffix.length) + uniqueSuffix;
      }
      const x = add(b, text, "Xung đột " + id, false, conflictId);
      if (!x.links.includes(id)) x.links.push(id);
    }
  }
  return b;
}
export function endpoints(app: Express) {
  app.post("/api/assistant/sync", async (req, res) => {
    const k = process.env.LIFE_SYNC_KEY;
    if (!k || k.length < 40 || req.get("authorization") !== "Bearer " + k)
      return res.sendStatus(403);
    try {
      const { db, version } = await readMemory();
      const b = exchange(db, req.body.changes);
      if (req.body.changes.length) await saveMemory(db, version);
      res.set("Cache-Control", "no-store").json(b);
    } catch {
      res.sendStatus(409);
    }
  });
  app.get("/api/assistant/report", async (req, res) => {
    const k = process.env.CRON_SECRET;
    if (!k || k.length < 32 || req.get("authorization") !== "Bearer " + k)
      return res.sendStatus(403);
    try {
      const { db, version } = await readMemory(),
        b = life(db),
        { token, uid } = telegramConfig();
      const time = new Date(Date.now() + 25200000).toISOString().slice(11, 16);
      for (const [mode, h] of Object.entries(b.hours || {})) {
        if (
          h !== time ||
          b.sent?.[mode] === day() ||
          !uid ||
          (mode === "week" && new Date(day()).getUTCDay() !== 0)
        )
          continue;
        const r = await fetch(
          `https://api.telegram.org/bot${token}/sendMessage`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              chat_id: uid,
              text: brief(b, mode === "week").slice(0, 4000),
            }),
          },
        );
        if (!r.ok) throw Error();
        (b.sent ??= {})[mode] = day();
      }
      if (b.sent) await saveMemory(db, version);
      res.sendStatus(200);
    } catch {
      res.sendStatus(503);
    }
  });
}
