import test from "node:test";
import assert from "node:assert/strict";
import { empty } from "../server/assistant.js";
import { telegramLife } from "../server/lifeAnswer.js";
import { snapshot } from "../server/revenue.js";
test("Nhận phép tính từ caption khi Telegram không có text", async () => {
  process.env.LIFE_AI_ENABLED = "false";
  const db = empty();
  db.sales = snapshot([
    { totalAmount: 1500000, paidAmount: 900000, staffPayoutAmount: 200000, orderStatus: "completed", createdAt: new Date().toISOString() },
  ]);
  const reply = await telegramLife(db, { caption: "Doanh thu tháng này" }, 7001);
  assert.match(reply, /1\.500\.000/);
  assert.match(
    await telegramLife(db, { text: "  ", caption: "Doanh thu tháng này" }, 7002),
    /1\.500\.000/,
  );
});
test("Tự tính giờ và chia tiền không gửi API, không ghi chú", async (t) => {
  process.env.LIFE_AI_ENABLED = "true";
  process.env.PERPLEXITY_API_KEY = "fake";
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({ output_text: "API" });
  });
  const db = empty();
  let i = 0;
  for (const [q, re] of [
    ["Hẹn 8h30, đi mất 35 phút, đến sớm 10 phút", /07:45/],
    ["Hẹn 00:15, đi mất 30 phút", /23:45.*hôm trước/],
    ["Chia đều 1tr5 cho 4 người", /375\.000đ/],
    ["chia 100k cho 3 người", /33\.334đ.*33\.333đ/],
    ["chia 500k cho 0 người", /số người/],
    ["hẹn 25:00, đi mất 10 phút", /giờ/],
  ] as const)
    assert.match(await telegramLife(db, { text: q }, ++i), re, q);
  assert.equal(calls, 0);
  assert.equal(Object.keys(db.life!.items).length, 0);
});
test("144 giờ hẹn và 240 hóa đơn, bảo toàn số tiền", async () => {
  process.env.LIFE_AI_ENABLED = "false";
  const db = empty();
  let i = 0;
  const ask = (text: string) => telegramLife(db, { text }, ++i);
  for (let h = 0; h < 24; h++)
    for (const travel of [1, 15, 45, 70, 120]) {
      const r = await ask(
        `Họp lúc ${h}h15, đi mất ${travel} phút, dự phòng 5 phút`,
      );
      const d = new Date(Date.UTC(2026, 1, 2, h, 15 - travel - 5));
      assert.ok(r.includes(d.toISOString().slice(11, 16)), r);
      assert.equal(r.includes("hôm trước"), d.getUTCDate() === 1);
    }
  assert.match(await ask("Họp lúc 8h15, đi mất 0 phút, dự phòng 5 phút"), /giờ hẹn và thời gian đi/i);
  for (let n = 1; n <= 20; n++)
    for (let amt = 100000; amt < 100012; amt++) {
      const r = await ask(`Chia đều ${amt} cho ${n} người?`);
      const vals = Array.from(
        r
          .replaceAll(".", "")
          .matchAll(/(?:(\d+) người trả |Mỗi người )(\d+)đ/g),
      );
      assert.equal(
        vals.reduce((s, x) => s + Number(x[1] || n) * Number(x[2]), 0),
        amt,
        r,
      );
      assert.equal(
        vals.reduce((s, x) => s + Number(x[1] || n), 0),
        n,
      );
    }
  assert.equal(Object.keys(db.life!.items).length, 0);
  assert.equal(db.sales, undefined);
  assert.match(await ask("chia 200k cho mấy người"), /số người/);
  assert.match(await ask("Hẹn 8h, nên đi lúc mấy giờ?"), /thời gian đi/);
});
test("Báo giá thử, giảm trước khi cọc, không ghi sổ", async (t) => {
  process.env.LIFE_AI_ENABLED = "true";
  process.env.PERPLEXITY_API_KEY = "fake";
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({ output_text: "API" });
  });
  const db = empty();
  let i = 0;
  const ask = (text: string) => telegramLife(db, { text }, ++i);
  for (const rate of [0, 1, 5, 10, 15, 20, 50, 100])
    for (const deposit of [0, 10, 25, 30, 50, 75, 100]) {
      const total = (1500000 * (100 - rate)) / 100,
        paid = (total * deposit) / 100;
      const result = await ask(`Báo giá 1tr5 giảm ${rate}% cọc ${deposit}%`);
      const money = (x: number) => x.toLocaleString("vi-VN") + "đ";
      assert.equal(
        result,
        `Giá sau giảm ${money(total)} · Cọc ${money(paid)} · Còn ${money(total - paid)}.`,
      );
    }
  assert.match(
    await ask("Báo giá 2.000.000đ giảm 10%, cọc 500k"),
    /Còn 1\.300\.000đ/,
  );
  assert.match(await ask("Báo giá 1tr cọc 2tr"), /vượt/);
  assert.match(await ask("Báo giá 1tr giảm 110%"), /100%/);
  assert.match(await ask("Báo giá 1tr5 cọc bao nhiêu"), /Ví dụ/);
  assert.equal(calls, 0);
  assert.equal(db.sales, undefined);
  assert.equal(Object.keys(db.life!.items).length, 0);
});
