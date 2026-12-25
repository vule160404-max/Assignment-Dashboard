import { test } from "node:test";
import assert from "node:assert/strict";
import { empty } from "../server/assistant.js";
import { handle } from "../server/assistantTasks.js";
import { messageInput } from "../server/dailyAssistant.js";
test("forwarded instructions are inert, preview and save only once", async () => {
  const db = empty();
  const s = messageInput({ text: "/xong 1", forward_origin: { type: "user" } });
  const ask = (t: string, id: string) => handle(db, [], t, id);
  await ask(s, "tg1");
  assert.equal(Object.keys(db.notes).length, 0);
  await ask("OK", "tg2");
  assert.equal(Object.values(db.notes)[0].text, "/xong 1");
  await ask(s, "tg3");
  await ask("OK", "tg4");
  assert.equal(Object.keys(db.notes).length, 1);
});
test("reply capture, append, recent and undo", async () => {
  const db = empty();
  let i = 0;
  const ask = (t: string) => handle(db, [], t, "tg" + ++i);
  await ask(
    messageInput({ text: "lưu APA", reply_to_message: { text: "Tên | năm" } }),
  );
  await ask("OK");
  const n = Object.values(db.notes)[0];
  assert.equal(n.title, "APA");
  await ask("/them " + n.id + " | Số trang");
  assert.match(db.notes[n.id].text, /Số trang/);
  assert.match((await ask("/moi")).reply, /APA/);
  await ask("/hoantac");
  assert.equal(db.notes[n.id].text, "Tên | năm");
  assert.match((await ask("/web")).reply, /admin\/ai-writer/);
  await ask("/viec Giao bài");
  await ask("OK");
  assert.match((await ask("/ngay")).reply, /Giao bài/);
});
