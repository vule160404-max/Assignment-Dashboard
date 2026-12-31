import { createHash, timingSafeEqual } from "node:crypto";
import type { SecondBrainIndexSnapshot } from "../src/lib/secondBrain/types.js";
export type Card = { id: string; title: string; text: string; path: string };
export type Memory = {
  calculation?: import("./dailyCalculation.js").CalculationContext;
  telegramUpdates?: number[];
  telegramUpdateKeys?: string[];
  sales?: ReturnType<typeof import("./revenue.js").snapshot>;
  lastSales?: {
    metric?: "rate" | "paid" | "profit" | "debt" | "cost" | "summary";
    choices?: { at: number; codes: string[] };
    detail?: "pending" | "balances" | "zero";
    period: keyof NonNullable<Memory["sales"]>["periods"];
    until: number;
  };
  chat?: { until: number; turns: { user: string; assistant: string }[] };
  life?: import("./life.js").Life;
  notes: Record<string, Card>;
  hidden: string[];
  topics: Record<string, string>;
  seen: Record<string, string>;
  pending?: Record<string, { value: string; expires: number }>;
  history?: { id: string; before?: Card }[];
  tasks?: { title: string; id: string }[];
  vault?: SecondBrainIndexSnapshot;
};
export function empty(): Memory {
  return { notes: {}, hidden: [], topics: {}, seen: {} };
}
export function authorize(
  header: string,
  msg: any,
  owner: string,
  secret: string,
) {
  return (
    /^[1-9]\d+$/.test(owner) &&
    /^[\w-]{32,256}$/.test(secret) &&
    Buffer.byteLength(header) === secret.length &&
    timingSafeEqual(Buffer.from(header), Buffer.from(secret)) &&
    msg?.chat?.type === "private" &&
    !msg.from?.is_bot &&
    String(msg.from?.id) === owner &&
    String(msg.chat.id) === owner
  );
}
const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const key = (s: string) =>
  createHash("sha256").update(s).digest("hex").slice(0, 12);
export function cards(index?: SecondBrainIndexSnapshot): Card[] {
  return (index?.notes || [])
    .filter((n) => n.status === "active")
    .map((n) => ({
      id: "v" + key(n.vaultPath),
      title: n.title,
      text: n.chunks.map((c) => c.content).join("\n"),
      path: n.vaultPath,
    }));
}
function library(db: Memory, base: Card[]) {
  return [
    ...new Map(
      [...base, ...Object.values(db.notes)].map((n) => [n.id, n]),
    ).values(),
  ];
}
export function select(
  db: Memory,
  base: Card[],
  query: string,
  writing = false,
) {
  const q = " " + norm(query) + " ";
  const words = [
    ...new Set(
      q
        .split(" ")
        .filter(
          (t) =>
            t.length > 1 &&
            ![
              "cho",
              "toi",
              "the",
              "cua",
              "nay",
              "and",
              "cac",
              "nhung",
              "mot",
              "with",
              "hay",
              "gi",
              "lam",
              "theo",
              "trong",
              "cach",
              "nhu",
              "thi",
              "nao",
              "voi",
              "bai",
            ].includes(t),
        ),
    ),
  ];
  return library(db, base)
    .flatMap((n) => {
      if (db.hidden.includes(n.id)) return [];
      const topic = norm(db.topics[n.id] || "");
      const pinned = topic && q.includes(` ${topic} `);
      if (writing && topic && !pinned) return [];
      const title = " " + norm(n.title + " " + n.path) + " ",
        body = " " + norm(n.text) + " ";
      const score = words.reduce(
        (s, t) =>
          s + (title.includes(` ${t} `) ? 5 : body.includes(` ${t} `) ? 1 : 0),
        0,
      );
      return pinned || score >= (writing && words.length > 2 ? 2 : 1)
        ? [{ n, score: pinned ? 1000 : score }]
        : [];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((x) => x.n);
}
const help = `Giao việc bằng tiếng Việt hoặc dùng lệnh
/ngay • /moi • /web
Chuyển tiếp tin hoặc trả lời “lưu tiêu đề” rồi xác nhận OK.
/them mã | nội dung • /hoantac
/viec [nội dung] • /xong số
/tim từ khóa • /xem mã [trang]
/kho [trang] • /an mã • /hien mã
/luu tiêu đề | nội dung
/sua mã | tiêu đề | nội dung
/gan mã | cụm chủ đề để tự nạp khi viết
/bo mã để bỏ gán • /da_an`;
export function run(db: Memory, base: Card[], text: string, request: string) {
  const keyId = "r" + key(request);
  const result = (reply: string, changed = false, context: Card[] = []) => ({
    reply,
    changed,
    context,
  });
  if (db.seen[keyId]) return result(db.seen[keyId]);
  const all = library(db, base),
    cmd = text.trim().split(/\s/)[0],
    arg = text.trim().slice(cmd.length).trim();
  const [first, second, ...tail] = arg.split("|").map((s) => s.trim());
  const [id, p] = first.split(/\s+/);
  const n = all.find((v) => v.id === id);
  const label = (a: Card) =>
    `${a.id} · ${a.title.slice(0, 100)}${db.topics[a.id] ? " → " + db.topics[a.id] : ""}`;
  const commit = (reply: string) => {
    db.seen[keyId] = reply;
    return result(reply, true);
  };
  if (cmd === "/kho" || cmd === "/da_an") {
    const active = all.filter(
      (a) => db.hidden.includes(a.id) === (cmd === "/da_an"),
    );
    const page = Math.max(1, parseInt(arg) || 1);
    return result(
      `${active.length} ghi chú · trang ${page}/${Math.ceil(active.length / 12) || 1}\n` +
        active
          .slice((page - 1) * 12, page * 12)
          .map(label)
          .join("\n"),
    );
  }
  if (cmd === "/tim" || !cmd.startsWith("/")) {
    const hits = select(db, base, cmd === "/tim" ? arg : text);
    return result(
      hits.map((a) => label(a) + "\n" + a.text.slice(0, 320)).join("\n\n") ||
        "Chưa tìm thấy ghi chú phù hợp. Gõ /help để xem cách lưu.",
      false,
      cmd === "/tim" ? [] : hits,
    );
  }
  if (cmd === "/them" && n) {
    const extra = arg.split("|").slice(1).join("|").trim();
    if (!extra) return result(help);
    if (n.text.endsWith(extra)) return result("Nội dung đã có.");
    return run(
      db,
      base,
      `/sua ${id} | ${n.title.replaceAll("|", "-")} | ${n.text}\n${extra}`,
      request,
    );
  }
  if (cmd === "/luu" || (cmd === "/sua" && n)) {
    const title = cmd === "/luu" ? first : second,
      body = arg
        .split("|")
        .slice(cmd === "/luu" ? 1 : 2)
        .join("|")
        .trim();
    if (!title || title.length > 120 || !body) return result(help);
    const target = cmd === "/luu" ? "m" + key(request) : id;
    if (cmd === "/luu") {
      const existing = all.find((x) => x.text.trim() === body);
      if (existing) return result("Đã có trong kho · " + label(existing));
    }
    db.history = [
      { id: target, before: db.notes[target] },
      ...(db.history || []),
    ].slice(0, 20);
    db.notes[target] = {
      id: target,
      title,
      text: body,
      path: cmd === "/luu" ? "assistant/" + target : n!.path,
    };
    return commit("Đã lưu " + label(db.notes[target]));
  }
  if (!n) return result(help);
  if (cmd === "/xem") {
    const page = Math.max(1, parseInt(p) || 1);
    return result(
      label(n) +
        ` · ${page}/${Math.ceil(n.text.length / 3200) || 1}\n` +
        n.text.slice((page - 1) * 3200, page * 3200),
    );
  }
  if (cmd === "/an") db.hidden = [...new Set([...db.hidden, id])];
  else if (cmd === "/hien") db.hidden = db.hidden.filter((i) => i !== id);
  else if (cmd === "/gan" && second && norm(second) && second.length <= 100)
    db.topics[id] = second;
  else if (cmd === "/bo") delete db.topics[id];
  else return result(help);
  return commit("Đã cập nhật " + cmd + " · " + label(n));
}
