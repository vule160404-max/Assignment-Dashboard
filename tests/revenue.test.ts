import test from "node:test";
import assert from "node:assert/strict";
import { empty } from "../server/assistant.js";
import { telegramLife } from "../server/lifeAnswer.js";
import { snapshot, validate } from "../server/revenue.js";
test("Không cho số tiền đã thu vượt tổng đơn", () => {
  const s = snapshot([
    {
      totalAmount: 1_000_000,
      paidAmount: 1_500_000,
      orderStatus: "completed",
      createdAt: new Date().toISOString(),
    },
  ]);
  assert.equal(s.periods.day.gross, 1_000_000);
  assert.equal(s.periods.day.paid, 1_000_000);
  assert.equal(s.periods.day.debt, 0);
});
test("validate từ chối snapshot có số tiền đã thu vượt tổng", () => {
  const s = snapshot([]);
  s.periods.day.paid = 1;
  assert.throws(() => validate(s));
});
test("web totals only, no AI or names", async () => {
  const db = empty();
  const ask = (text: string) => telegramLife(db, { text }, 1);
  assert.match(await ask("Doanh thu tháng này?"), /chưa/i);
  const row = {
    totalAmount: 1500000,
    paidAmount: 900000,
    staffPayoutAmount: 200000,
    orderStatus: "completed",
    createdAt: new Date().toISOString(),
    client: "SECRET",
  };
  db.sales = snapshot([row, { ...row, orderStatus: "cancelled" }]);
  assert.doesNotMatch(JSON.stringify(db.sales), /SECRET/);
  assert.match(await ask("Doanh thu tháng này?"), /1.500.000/);
  assert.match(await ask("còn lợi nhuận?"), /700.000/);
  assert.match(await ask("công nợ"), /600.000/);
});

test("stale daily data is never presented as today", async () => {
  const db = empty();
  db.sales = snapshot([], Date.now() - 86400000);
  assert.match(
    await telegramLife(db, { text: "doanh thu hôm nay" }, 92),
    /đồng bộ lại/,
  );
});
test("stale snapshot still answers all-time revenue", async () => {
  const db = empty();
  db.sales = snapshot(
    [
      {
        totalAmount: 1_234_000,
        paidAmount: 1_234_000,
        orderStatus: "completed",
        createdAt: new Date().toISOString(),
      },
    ],
    Date.now() - 86400000,
  );
  assert.match(
    await telegramLife(db, { text: "doanh thu tất cả" }, 93),
    /1\.234\.000/,
  );
});
const waiting = "hiện tại tôi thấy có 1 đơn hàng đang chờ họ tên gì";
const balance = "có đơn nào chưa thanh toán không";
for (const text of [waiting, balance, "lưu doanh thu"])
  test("Telegram regression: " + text, async () => {
    const db = empty();
    db.notes.ucp = {
      id: "ucp",
      title: "Thanh toán quốc tế",
      text: "UCP 600",
      path: "sample.md",
    };
    const reply = await telegramLife(db, { text }, 123);
    assert.doesNotMatch(reply, /UCP|Đã lưu|sample.md/);
    assert.match(reply, /đồng bộ|chưa có|chỉ xem|trên web/i);
    assert.deepEqual(db.life?.items, {});
  });
test("pending inquiries and unpaid orders stay distinct", async (t) => {
  t.mock.method(globalThis, "fetch", () => {
    throw Error("no network");
  });
  const db = empty();
  let id = 0;
  const ask = (text: string) => telegramLife(db, { text }, ++id);
  const order = {
    clientDisplayName: "Hà",
    orderCode: "DH12",
    totalAmount: 1400000,
    paidAmount: 400000,
    createdAt: new Date().toISOString(),
    orderStatus: "completed",
    internalNotes: "SECRET",
  };
  const inquiry = { customerName: "An", status: "new", contactInfo: "SECRET" };
  db.sales = validate(
    snapshot(
      [
        order,
        { ...order, orderStatus: "cancelled", clientDisplayName: "Hủy" },
        { ...order, paidAmount: 1400000, clientDisplayName: "Đủ" },
      ],
      Date.now(),
      [inquiry, { ...inquiry, customerName: "Ẩn", status: "converted" }],
    ),
  );
  assert.doesNotMatch(JSON.stringify(db.sales), /SECRET|Hủy|Đủ|Ẩn/);
  await ask("tổng doanh thu tháng này");
  assert.match(await ask(waiting), /An/);
  const reply = await ask(balance);
  assert.match(reply, /Hà/);
  assert.match(reply, /1.000.000/);
  assert.doesNotMatch(reply, /An|Đã lưu/);
  assert.ok(reply.length < 320);
  assert.match(await ask("họ tên gì"), /Hà/);
  assert.deepEqual(db.life?.items, {});
  assert.match(await ask("có ai chưa trả đồng nào không"), /không có/i);
  assert.match(await ask("/luu doanh thu mẫu"), /Đã lưu/);
});
