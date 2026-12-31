import test from "node:test";
import assert from "node:assert/strict";
import { add, life } from "../server/life.js";
import { exchange } from "../server/lifeSync.js";

test("Bản ghi có ID ổn định không bị nuốt bởi nội dung trùng", () => {
  const b = life({} as any);
  add(b, "Nội dung trùng", "Chủ tài khoản", false, "local-1");
  const synced = add(b, "Nội dung trùng", "Obsidian", false, "obsidian-1");
  assert.equal(synced.id, "obsidian-1");
  assert.equal(synced.source, "Obsidian");
  assert.equal(Object.keys(b.items).length, 2);
});

test("Bản ghi không có ID vẫn dedup theo nội dung", () => {
  const b = life({} as any);
  const first = add(b, "Một ghi chú", "Chủ tài khoản");
  const second = add(b, "Một ghi chú", "Chủ tài khoản");
  assert.equal(second.id, first.id);
  assert.equal(Object.keys(b.items).length, 1);
});

test("Xung đột đồng bộ giữ bản ghi riêng dù nội dung trùng", () => {
  const db = {} as any;
  const b = life(db);
  add(b, "Nội dung trùng", "Ghi chú khác", false, "other-1");
  exchange(db, [{ id: "source-1", v: 0, text: "Nội dung cũ" }]);
  exchange(db, [{ id: "source-1", v: 2, text: "Nội dung trùng" }]);
  const conflict = b.items["source-1-conflict-2"];
  assert.equal(conflict?.text, "Nội dung trùng");
  assert.equal(conflict?.source, "Xung đột source-1");
  assert.ok(conflict?.links.includes("source-1"));
});

test("ID xung đột luôn giữ giới hạn 50 ký tự", () => {
  const db = {} as any;
  const id = "a".repeat(50);
  exchange(db, [{ id, v: 0, text: "Nội dung cũ" }]);
  exchange(db, [{ id, v: 2, text: "Nội dung mới" }]);
  const conflict = Object.values(life(db).items).find((entry: any) => entry.text === "Nội dung mới") as any;
  assert.ok(conflict);
  assert.ok(conflict.id.length <= 50);
  assert.match(conflict.id, /^[a-z0-9-]{6,50}$/);
});

test("Hai xung đột cùng phiên bản không ghi đè lẫn nhau", () => {
  const db = {} as any;
  exchange(db, [{ id: "abcdef", v: 0, text: "Nội dung cũ" }]);
  exchange(db, [
    { id: "abcdef", v: 2, text: "Xung đột một" },
    { id: "abcdef", v: 2, text: "Xung đột hai" },
  ]);
  const entries = Object.values(life(db).items) as any[];
  assert.equal(entries.filter((entry) => entry.id.startsWith("abcdef-conflict-")).length, 2);
  assert.deepEqual(
    entries.filter((entry) => entry.text.startsWith("Xung đột")).map((entry) => entry.text).sort(),
    ["Xung đột hai", "Xung đột một"],
  );
});
