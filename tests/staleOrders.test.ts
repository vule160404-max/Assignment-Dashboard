import test from "node:test";
import assert from "node:assert/strict";
import { empty } from "../server/assistant.js";
import { revenue, snapshot } from "../server/revenue.js";
import { telegramLife } from "../server/lifeAnswer.js";
for (const question of [
  "có đơn nào chưa thanh toán không",
  "hiện tại tôi thấy có 1 đơn hàng đang chờ họ tên gì",
  "tổng doanh thu tháng này",
  "mã BB20",
])
  test("Qua ngày cần đồng bộ trước khi trả lời " + question, async (t) => {
    let now = Date.parse("2026-12-31T16:59:00Z");
    t.mock.method(Date, "now", () => now);
    process.env.LIFE_AI_ENABLED = "false";
    const db = empty();
    db.sales = snapshot(
      ["AA12", "BB20"].map((orderCode) => ({
        orderCode,
        createdAt: new Date(now).toISOString(),
        totalAmount: 1000000,
        paidAmount: 100000,
        clientDisplayName: "Minh",
      })),
    );
    const ask = (text: string, id: number) => telegramLife(db, { text }, id);
    assert.match(await ask("Minh còn nợ bao nhiêu?", 1), /BB20/);
    now += 120000;
    const reply = await ask(question, 2);
    assert.match(reply, /qua ngày.*đồng bộ/i);
    assert.doesNotMatch(reply, /Minh|900\.000/);
    db.sales = snapshot([
      {
        orderCode: "CC30",
        createdAt: new Date(now).toISOString(),
        totalAmount: 600000,
        paidAmount: 100000,
        clientDisplayName: "Lan",
      },
    ]);
    const fresh = await ask("có đơn nào chưa thanh toán không", 3);
    assert.match(fresh, /Lan CC30 còn 500\.000đ/);
    assert.doesNotMatch(fresh, /Minh|BB20/);
  });

test("Qua ngày vẫn trả tổng doanh thu tất cả, nhưng khóa công nợ và danh sách đơn", (t) => {
  const now = Date.parse("2026-12-31T16:59:00Z");
  t.mock.method(Date, "now", () => now);
  const db = empty();
  db.sales = snapshot([
    {
      orderCode: "AA12",
      createdAt: new Date(now - 86400000).toISOString(),
      totalAmount: 1000000,
      paidAmount: 100000,
      clientDisplayName: "Minh",
    },
  ], now - 86400000);

  assert.match(revenue(db, "tổng doanh thu tất cả")!, /Tất cả · 1 đơn/);
  assert.equal(revenue(db, "công nợ tất cả"), "Số liệu đã qua ngày. Anh mở trang quản trị để đồng bộ lại nhé.");
  assert.equal(revenue(db, "đã thu bao nhiêu tất cả"), "Số liệu đã qua ngày. Anh mở trang quản trị để đồng bộ lại nhé.");
  assert.equal(revenue(db, "lợi nhuận tất cả"), "Số liệu đã qua ngày. Anh mở trang quản trị để đồng bộ lại nhé.");
  assert.equal(revenue(db, "có đơn nào chưa thanh toán không"), "Số liệu đã qua ngày. Anh mở trang quản trị để đồng bộ lại nhé.");
});
