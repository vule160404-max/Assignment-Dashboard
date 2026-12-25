import { randomUUID } from "node:crypto";
import { cards, type Memory } from "./assistant.js";
export type Entry = {
  id: string;
  text: string;
  source: string;
  date: string;
  v: number;
  old: string[];
  tags: string[];
  links: string[];
  due?: string;
  done?: boolean;
  task?: boolean;
  ack?: number;
};
export type Life = {
  items: Record<string, Entry>;
  deleted: string[];
  seen: number[];
  last?: string;
  confirm?: {
    id: string;
    v: number;
    action: string;
    until: number;
  };
  hours?: Record<string, string>;
  sent?: Record<string, string>;
};
export const life = (db: Memory): Life =>
  (db.life ??= { items: {}, deleted: [], seen: [] });
export const day = (ms = Date.now()) =>
  new Date(ms + 25200000).toISOString().slice(0, 10);
export function due(s: string, ms = Date.now()) {
  const d = day(ms),
    m = s.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/);
  if (m) {
    const iso = `${m[3] || d.slice(0, 4)}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    return !isNaN(Date.parse(iso)) &&
      new Date(iso).toISOString().startsWith(iso)
      ? iso
      : undefined;
  }
  const i = [
    "chủ nhật",
    "thứ hai",
    "thứ ba",
    "thứ tư",
    "thứ năm",
    "thứ sáu",
    "thứ bảy",
  ].findIndex((x) => s.toLowerCase().includes(x));
  if (i >= 0)
    return day(ms + ((7 + i - new Date(d).getUTCDay()) % 7) * 86400000);
  if (/ngày mai|mai /i.test(s)) return day(ms + 86400000);
  if (/hôm nay/i.test(s)) return d;
}
const rules = [
  /cho |anh |chị |người /i,
  /dự án|khách|gửi/i,
  /mục tiêu/i,
  /gia đình|bố|mẹ/i,
  /sức khỏe|khám|thuốc/i,
  /tiền|nợ|giá|triệu/i,
  /học|thi /i,
  /quyết định|vì |kết quả/i,
];
const tags = [
  "Người",
  "Dự án",
  "Mục tiêu",
  "Gia đình",
  "Sức khỏe",
  "Tài chính",
  "Học tập",
  "Quyết định",
];
export function revise(n: Entry, text: string) {
  if (n.text) {
    n.old.unshift(n.text);
    n.old.length = Math.min(n.old.length, 20);
  }
  n.text = text;
  n.v++;
  n.tags = tags.filter((_, i) => rules[i].test(text));
  n.due = due(text.split("\nHạn mới ").at(-1)!);
  return n;
}
export function add(
  b: Life,
  text: string,
  source: string,
  task = false,
  id = randomUUID().slice(0, 12),
) {
  const prior = Object.values(b.items).find((n) => n.text === text);
  if (prior) return prior;
  return (b.items[id] = revise(
    {
      id,
      text: "",
      source,
      date: day(),
      v: 0,
      old: [],
      tags: [],
      links: [],
      task,
    },
    text,
  ));
}
const line = (n: Entry) =>
  `${n.id} · ${n.text.slice(0, 220)} ${n.due ? "📅 " + n.due : ""}`;
export function brief(b: Life, weekly = false) {
  const all = Object.values(b.items),
    open = all
      .filter((n) => n.task && !n.done)
      .sort(
        (a, c) =>
          (a.due || "9999").localeCompare(c.due || "9999") ||
          Number(c.tags.includes("Mục tiêu")) -
            Number(a.tags.includes("Mục tiêu")),
      );
  const group = (s: string, a: Entry[]) =>
    a.length ? "\n" + s + "\n" + a.map(line).join("\n") : "";
  return (
    day() +
    group("Ưu tiên", open.slice(0, 3)) +
    group(
      "Quá hạn",
      open.filter((n) => n.due && n.due < day()),
    ) +
    group(
      "Hôm nay",
      open.filter((n) => n.due === day()),
    ) +
    group(
      "Chưa có hạn",
      open.filter((n) => !n.due),
    ) +
    (weekly
      ? group(
          "Lời hẹn",
          open.filter((n) => /hẹn|hứa/i.test(n.text)),
        ) +
        group(
          "Đang chờ",
          open.filter((n) => /chờ|đợi/i.test(n.text)),
        ) +
        group(
          "Dự án chưa có bước tiếp theo",
          all.filter(
            (n) =>
              !n.task &&
              n.tags.includes("Dự án") &&
              !open.some((t) => t.links.includes(n.id)),
          ),
        )
      : "")
  );
}
const words = (s: string) =>
  s
    .toLowerCase()
    .match(/[\p{L}\d]+/gu)
    ?.filter(
      (w) =>
        w.length > 1 &&
        ![
          "anh",
          "của",
          "thế",
          "nào",
          "đã",
          "cho",
          "không",
          "lưu",
          "về",
          "gì",
          "này",
          "và",
          "có",
        ].includes(w),
    ) || [];
function find(b: Life, q: string, linking = false) {
  const terms = words(q.replace(/^\/tim /, "")).filter(
    (t) =>
      !["tôi", "giúp", "tìm", "còn", "khi", "chưa", "đâu", "là"].includes(t),
  );
  return Object.values(b.items)
    .map((n) => ({
      n,
      score: terms.filter((t) =>
        words(n.text + " " + n.tags.join(" ")).includes(t),
      ).length,
    }))
    .filter((x) => x.score && (linking || x.score >= Math.ceil(terms.length / 2)))
    .sort((a, c) => c.score - a.score)
    .map((x) => x.n);
}
export function personal(db: Memory, msg: any, update: number) {
  const b = life(db);
  if (b.seen.includes(update)) return "Đã lưu hoặc xử lý trước đó.";
  const forward = msg.forward_origin || msg.forward_date;
  const raw = String(msg.text || msg.caption || "").trim();
  const quoted = msg.reply_to_message?.text;
  const text = forward ? "/nhớ " + raw : raw;
  const [cmd, key, ...rest] = text.split(/\s+/);
  const n = b.items[(cmd.startsWith("/") ? key : null) || b.last || ""];
  const all = Object.values(b.items);
  const done = (s: string) => {
    b.seen = [update, ...b.seen].slice(0, 1024);
    return s;
  };
  const show = (x: Entry) =>
    `${line(x)}\n${x.source} · ${x.date} · v${x.v} · ${x.ack === x.v ? "Đã đồng bộ" : "Chờ Obsidian"}\n${x.links.join(" ")}`;
  if (!forward && !text.match(/^(ok|đồng ý|xác nhận)$/i)) delete b.confirm;
  if (!raw) return "Hãy gửi văn bản hoặc thêm chú thích.";
  if (/^\/start|^\/help/.test(text))
    return "Chuyển tiếp hoặc nói nhớ giúp anh. /tim từ khóa • /xem mã • /sua mã nội dung • /quen mã • /undo mã • /gan mã mã • /ngay • /tuan • /viec • /xong mã • /lich • /cho • /doi mã ngày • /muctieu • /sotay • /reset xóa cuộc trò chuyện";
  if (!forward) {
    const open = all
      .filter((x) => x.task && !x.done)
      .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
    const list = (title: string, arr: Entry[]) =>
      title + "\n" + (arr.slice(0, 15).map(line).join("\n") || "Chưa có mục.");
    if (text === "/lich" || /^(lịch tuần|7 ngày tới|tuần tới có)/iu.test(text))
      return list(
        "7 ngày tới",
        open.filter(
          (x) =>
            x.due && x.due >= day() && x.due < day(Date.now() + 7 * 86400000),
        ),
      );
    if (
      text === "/cho" ||
      /^(anh |tôi |mình )?(đang )?(chờ|đợi) (ai|gì)/iu.test(text)
    )
      return list(
        "Đang chờ",
        open.filter((x) => /chờ|đợi/i.test(x.text)),
      );
    if (text === "/muctieu")
      return list(
        "Mục tiêu",
        all.filter((x) => !x.done && x.tags.includes("Mục tiêu")),
      );
    if (cmd === "/sotay")
      return key
        ? list(
            [key, ...rest].join(" "),
            all.filter((x) =>
              x.tags.some(
                (t) =>
                  t.toLowerCase() === [key, ...rest].join(" ").toLowerCase(),
              ),
            ),
          )
        : tags
            .map(
              (t) => t + " · " + all.filter((x) => x.tags.includes(t)).length,
            )
            .join("\n");
  }
  if (
    !forward &&
    (text === "/ngay" || /^(?:anh |tôi )?hôm nay (có|cần|làm)/i.test(text))
  )
    return brief(b);
  if (text === "/tuan") return brief(b, true);
  if (text === "/viec" || text === "/moi")
    return (
      all
        .reverse()
        .filter((x) => text === "/moi" || (x.task && !x.done))
        .slice(0, 15)
        .map(line)
        .join("\n") || "Chưa có mục."
    );
  if (/^(ok|đồng ý|xác nhận)$/i.test(text)) {
    const c = b.confirm;
    delete b.confirm;
    const x = c && b.items[c.id];
    if (!c || !x || x.v !== c.v || c.until < Date.now())
      return done("Hãy xác nhận lại mục cụ thể.");
    if (c.action !== "delete") return done("Yêu cầu cũ đã hết hiệu lực.");
    delete b.items[x.id];

    b.deleted.push(x.id);
    delete b.last;
    for (const y of all) y.links = y.links.filter((k) => k !== x.id);
    return done("Đã quên. Obsidian sẽ xóa khi kết nối.");
  }
  delete b.confirm;
  if (
    !forward &&
    /^\/gio (day|week) ((?:[01]\d|2[0-3]):[0-5]\d|off)$/.test(raw)
  ) {
    (b.hours ??= {})[key] = rest[0];
    return done(
      "Giờ Việt Nam " + rest[0] + ". Cần dịch vụ gửi báo cáo hoạt động.",
    );
  }
  if (!forward && n && /^sửa lại thông tin này[ :]+/iu.test(text))
    return done(
      show(revise(n, text.replace(/^sửa lại thông tin này[ :]+/iu, ""))),
    );
  if (n && Object.hasOwn(b.items, n.id)) {
    if (cmd === "/xem") return show(n) + "\n" + n.text;
    if (cmd === "/quen" || /^quên mục này/i.test(text)) {
      b.confirm = {
        id: n.id,
        v: n.v,
        until: Date.now() + 600000,
        action: "delete",
      };
      return done("Xóa " + line(n) + "? OK để xác nhận.");
    }
    if (cmd === "/doi" && n.task) {
      const when = due(rest.join(" "));
      if (!when) return "Dùng /doi mã ngày/tháng/năm";
      revise(
        n,
        n.text.replace(/\nHạn mới .+$/, "") +
          "\nHạn mới " +
          when.split("-").reverse().join("/"),
      );
      return done(show(n));
    }
    if (cmd === "/xong") {
      n.done = true;
      return done("Đã hoàn thành " + n.id);
    }
    if (cmd === "/gan" && b.items[rest[0]]?.id) {
      n.links.push(rest[0]);
      return done("Đã liên kết");
    }
    if (cmd === "/undo" && n.old.length)
      return done(show(revise(n, n.old.shift()!)));
    if (cmd === "/sua" && rest.length)
      return done(show(revise(n, rest.join(" "))));
  }
  if (
    !forward &&
    /^(?:hãy |giúp anh )?(?:viết bài|soạn bài|lập dàn ý|xuất word|viết chương)/i.test(
      text,
    )
  )
    return "Tôi có thể tìm ghi chú đã lưu hoặc theo dõi công việc này.";
  if (!forward && /^(\/chia|cho phép dùng)/iu.test(raw))
    return done("Ghi chú chỉ dùng riêng.");
  const question =
    /\?|(?:không|chưa|là gì|với ai|khi nào|ở đâu|thế nào)$|^(anh đã lưu|tìm |tra cứu|lần trước)/iu.test(
      raw,
    );
  const save =
    forward ||
    /^(\/luu|\/viec |nhớ |ghi nhớ|lưu |bảo hành|mục tiêu|dự án|quyết định|anh đã quyết)/i.test(
      text,
    ) ||
    /hứa|hẹn|nhắc anh|đang chờ|đang đợi/i.test(text);
  if (!save || (!forward && question && !/^nhớ|^ghi nhớ|^lưu/i.test(raw))) {
    const hits = find(b, text).slice(0, 5);
    const terms = words(text.replace(/^\/tim /, "")).filter(
      (t) =>
        !["là", "tôi", "tìm", "giúp", "còn", "khi", "chưa", "đâu"].includes(t),
    );
    const library = new Map(
      [...cards(db.vault), ...Object.values(db.notes)].map((c) => [c.id, c]),
    );
    const refs = [...library.values()]
      .filter(
        (c) =>
          !db.hidden.includes(c.id) &&
          terms.length &&
          terms.every((t) => words(c.title + " " + c.text).includes(t)),
      )
      .slice(0, 3)
      .map((c) => {
        const at = c.text.toLowerCase().indexOf(terms[0]);
        return (
          c.title +
          " · " +
          c.path +
          "\n" +
          c.text.slice(Math.max(0, at - 90), Math.max(0, at) + 380)
        );
      })
      .join("\n\n");
    if (!hits.length) return refs || "Chưa tìm thấy thông tin trong bộ não.";
    b.last = hits[0].id;
    return (
      hits
        .map(
          (x) =>
            (/bảo hành/i.test(x.text) && x.due
              ? (x.due >= day() ? "Còn hạn" : "Đã hết hạn") +
                " (suy từ ngày lưu trong ghi chú)\n"
              : "") + show(x),
        )
        .join("\n\n") + (refs ? "\n\n" + refs : "")
    );
  }
  const body = forward
    ? raw
    : quoted && /^lưu/i.test(raw)
      ? quoted
      : raw.replace(/^\/(luu|viec) /, "");
  const hits = find(b, body, true);
  const x = add(
    b,
    body,
    forward
      ? "Chuyển tiếp " + (msg.forward_origin?.chat?.title || "Telegram")
      : "Chủ tài khoản",
    !forward && /hứa|hẹn|nhắc|đang chờ|đang đợi|\/viec /i.test(raw),
  );
  b.last = x.id;
  const related = hits.filter((y) => y.id !== x.id);
  if (
    !hits.includes(x) &&
    related.length === 1 &&
    !x.links.includes(related[0].id)
  )
    x.links.push(related[0].id);
  return done(
    "Đã lưu · " +
      show(x) +
      (related.length > 1
        ? "\nChọn /gan " +
          x.id +
          " mã liên quan\n" +
          related.slice(0, 3).map(line).join("\n")
        : ""),
  );
}
