import test from "node:test";
import assert from "node:assert/strict";
import { empty } from "../server/assistant.js";
import { snapshot } from "../server/revenue.js";
import { telegramLife } from "../server/lifeAnswer.js";
test("Xem doanh thu sau 6 giờ 34 phút và hỏi công nợ rồi đồng bộ lại", async (t) => {
  let now = Date.parse("2026-12-25T09:20:21+07:00");
  t.mock.method(Date, "now", () => now);
  process.env.LIFE_AI_ENABLED = "false";
  const db = empty();
  const orders = ["AA12", "BB20"].map((orderCode) => ({
    orderCode,
    clientDisplayName: "Minh",
    totalAmount: 1000000,
    paidAmount: 100000,
    createdAt: new Date(now).toISOString(),
  }));
  db.sales = snapshot(orders);
  let i = 0;
  const ask = (text: string) => telegramLife(db, { text }, ++i);
  now = Date.parse("2026-12-25T15:54:21+07:00");
  for (const text of [
    "tổng doanh thu tháng này",
    "có đơn nào chưa thanh toán không",
    "Minh còn nợ bao nhiêu?",
    "mã BB20",
  ]) {
    const r = await ask(text);
    assert.match(r, /6 giờ 34 phút/);
    assert.match(r, /đồng bộ/i);
    assert.ok(r.length < 320);
  }
  db.sales = snapshot(orders.map((o) => ({ ...o, paidAmount: 1000000 })));
  const fresh = await ask("tổng doanh thu tháng này");
  assert.doesNotMatch(fresh, /6 giờ|đồng bộ/);
  assert.match(fresh, /Đã thu 2\.000\.000đ/);
});
