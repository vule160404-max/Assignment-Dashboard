import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mirror } from "../scripts/life-sync.js";
import { personal, life, revise } from "../server/life.js";
import { exchange } from "../server/lifeSync.js";
import { empty } from "../server/assistant.js";
import { buildSecondBrainIndex } from "../src/lib/secondBrain/markdownVaultParser.js";
test("private offline, conflict, restore and forget", async () => {
  const db = empty(),
    b = life(db);
  let i = 0;
  const ask = (text: string) => personal(db, { text }, ++i);
  ask("Bảo hành laptop đến 15/8/2027");
  assert.match(ask("Máy của anh còn bảo hành không?"), /Còn hạn/);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "fake-vault-"));
  const sync = () => mirror(d, async (a) => exchange(db, a));
  await sync();
  const n = Object.values(b.items)[0],
    p = path.join(d, "life-" + n.id + ".md");
  assert.equal(
    buildSecondBrainIndex(
      [{ relativePath: "08_Personal/life-x.md", content: n.text }],
      "test",
    ).notes.length,
    0,
  );
  fs.appendFileSync(p, " offline");
  const before = n.text;
  revise(n, "changed");
  await sync();
  assert.equal(Object.keys(b.items).length, 2);
  ask("/undo " + n.id);
  assert.equal(n.text, before);
  await sync();
  assert.ok(fs.readFileSync(p, "utf8").includes(before));
  ask("/quen " + n.id);
  ask("OK");
  await sync();
  assert.ok(!fs.existsSync(p));
  await sync();
  assert.ok(!b.items[n.id]);
});
test("private commitments, repeat, disambiguation, deadline, weekly and permission", () => {
  const db = empty(),
    b = life(db);
  let i = 0;
  const ask = (text: string) => personal(db, { text }, ++i);
  ask("Nhớ giúp anh Minh dự án A");
  ask("Nhớ giúp anh Minh dự án B");
  const t = "Thứ Sáu anh hứa gửi báo giá cho Minh";
  assert.match(ask(t), /Chọn/);
  ask(t);
  assert.equal(Object.keys(b.items).length, 3);
  const n = Object.values(b.items)[2];
  assert.ok(n.due);
  assert.equal(n.links.length, 0);
  ask("/sua " + n.id + " hứa gửi ngày 10/02/2027");
  assert.equal(n.due, "2027-02-10");
  assert.match(ask("/tuan"), /Lời hẹn/);
  ask("/chia " + n.id + " kinh nghiệm báo giá");
  assert.equal(Object.keys(db.notes).length, 0);
  ask("OK");
  assert.equal(Object.keys(db.notes).length, 0);
  personal(
    db,
    { text: "/xong " + n.id, forward_origin: { type: "user" } },
    ++i,
  );
  assert.ok(!n.done);
  assert.match(ask("Viết bài luận"), /tìm ghi chú/);
});

test("personal agenda and read only knowledge", () => {
  const db = empty(),
    b = life(db);
  let k = 0;
  const ask = (text: string) => personal(db, { text }, ++k);
  db.notes.ref = {
    id: "ref",
    title: "Xe máy",
    text: "Mã bảo hiểm ZX739",
    path: "Xe.md",
  };
  assert.match(ask("Mã bảo hiểm là gì?"), /ZX739/);
  db.hidden.push("ref");
  assert.doesNotMatch(ask("/tim bảo hiểm"), /ZX739/);
  ask("Anh đang chờ Minh báo giá ngày mai");
  assert.match(ask("Anh đang chờ ai?"), /Minh/);
  assert.match(ask("/lich"), /Minh/);
  ask("Anh có hẹn với ai không");
  assert.equal(Object.keys(b.items).length, 1);
  const n = Object.values(b.items)[0];
  b.confirm = { id: n.id, action: "share", v: n.v, until: Date.now() + 50000 };
  ask("OK");
  assert.ok(b.items[n.id]);
  assert.equal(Object.keys(db.notes).length, 1);
  ask("/doi " + n.id + " 10/12/2030");
  assert.equal(n.due, "2030-12-10");
  ask("/xong " + n.id);
  assert.doesNotMatch(ask("/cho"), /Minh/);
});
