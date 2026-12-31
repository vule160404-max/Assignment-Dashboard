import test from "node:test";
import assert from "node:assert/strict";
import { due } from "../server/life.js";
import { telegramLife } from "../server/lifeAnswer.js";
import { empty } from "../server/assistant.js";
const at = Date.parse("2026-12-31T23:59:00+07:00");
for (const [text, expected] of [
  ["Gọi cho Mai", undefined],
  ["Gửi báo giá cho Mai chiều nay", "2026-12-31"],
  ["Mai anh họp với Minh", "2027-01-01"],
  ["Sáng mai anh khám răng", "2027-01-01"],
  ["Thứ 2 tuần sau", "2027-01-04"],
  ["thứ năm tuần sau", "2027-01-07"],
  ["hẹn 1/1", "2027-01-01"],
  ["đã mua ngày 1/1/2024", "2024-01-01"],
  ["hẹn 31/02/2027", undefined],
  ["hẹn 29/2/2028", "2028-02-29"],
  ["Hẹn sau 3 ngày", "2027-01-03"],
] as const)
  test(text, () => assert.equal(due(text, at), expected));
test("invalid dates need clarification before saving or rescheduling", async () => {
  const db = empty();
  const ask = (text: string, id: number) => telegramLife(db, { text }, id);
  assert.match(
    await ask("Nhắc anh gọi Minh ngày 31/02/2027", 1),
    /ngày.*không hợp lệ/i,
  );
  assert.equal(Object.keys(db.life!.items).length, 0);
  await ask("Nhắc anh gọi Minh ngày mai", 2);
  const before = JSON.stringify(db.life!.items);
  assert.match(
    await ask("Dời việc này sang 29/2/2027", 3),
    /ngày.*không hợp lệ/i,
  );
  assert.equal(JSON.stringify(db.life!.items), before);
});
test("Đổi hạn qua giao thừa bằng mã và lời nhắn cho kết quả giống nhau", async (t) => {
  t.mock.method(Date, "now", () => at);
  const db = empty();
  const ask = (text: string, id: number) => telegramLife(db, { text }, id);
  await ask("Nhắc anh gọi khách hôm nay", 101);
  const n = Object.values(db.life!.items)[0];
  await ask("/doi " + n.id + " 1/1", 102);
  assert.equal(n.due, "2027-01-01");
  assert.match(await ask("Dời việc này sang 2/1", 103), /02\/01\/2027/);
  assert.equal(n.due, "2027-01-02");
  assert.equal(due("Anh đã mua ngày 2/1", at), "2026-01-02");
});
test("Lịch cá nhân không kế thừa doanh thu, chuyển kỳ bằng câu hỏi ngắn", async (t) => {
  t.mock.method(Date, "now", () => at);
  const { snapshot } = await import("../server/revenue.js");
  const db = empty();
  db.sales = snapshot([]);
  const ask = (text: string, id: number) => telegramLife(db, { text }, id);
  await ask("Nhắc anh gặp Minh thứ 2 tuần sau", 1);
  assert.match(await ask("doanh thu tháng này", 2), /Tổng/);
  assert.match(await ask("còn hôm nay thì sao", 3), /Tổng/);
  const next = await ask("Tuần sau anh có lịch gì?", 4);
  assert.match(next, /Minh/);
  assert.match(next, /04\/01\/2027/);
  assert.match(await ask("Còn ngày mai thì sao?", 5), /chưa có/i);
});
test("Giới hạn tuần thứ Hai đến Chủ nhật, không hoàn thành nhầm khi có nhiều việc", async (t) => {
  t.mock.method(Date, "now", () => at);
  const db = empty();
  let i = 0;
  const ask = (text: string) => telegramLife(db, { text }, ++i);
  for (const text of [
    "Việc A 03/01/2027",
    "Việc B 04/01/2027",
    "Việc C 10/01/2027",
    "Việc D 11/01/2027",
  ])
    await ask("/viec " + text);
  const next = await ask("Tuần sau có việc gì?");
  assert.match(next, /Việc B/);
  assert.match(next, /Việc C/);
  assert.doesNotMatch(next, /Việc [AD]/);
  assert.match(await ask("Xong việc này rồi"), /chọn/);
  assert.ok(Object.values(db.life!.items).every((x) => !x.done));
});
test("Lịch tuần bỏ sót việc và giới hạn thông báo ngắn", async (t) => {
  t.mock.method(Date, "now", () => at);
  const db = empty();
  let id = 0;
  const ask = (text: string) => telegramLife(db, { text }, ++id);
  for (const title of [
    "Gọi Hà",
    "Khám răng",
    "Họp nội bộ",
    "Báo giá",
    "Gặp Nam",
  ])
    await ask("/viec " + title + " 04/01/2027");
  const next = await ask("Tuần sau có việc gì?");
  assert.match(next, /5 việc/);
  assert.match(next, /2 việc|\/viec/);
  assert.ok(next.length <= 320);
  const tail = await ask("xem tiếp");
  assert.match(tail, /Báo giá/);
  assert.match(tail, /Gặp Nam/);
  assert.doesNotMatch(tail, /Khám răng/);
});
