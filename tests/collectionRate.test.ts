import test from "node:test";
import assert from "node:assert/strict";
import { empty } from "../server/assistant.js";
import { snapshot } from "../server/revenue.js";
import { telegramLife } from "../server/lifeAnswer.js";
for (const [q, pattern] of [
  ["vậy đã thu được bao nhiêu phần trăm?", /33,33%/],
  ["còn thiếu bao nhiêu tiền nữa?", /1\.000\.000đ/],
  ["đã thu bao nhiêu phần trăm tháng trước?", /chưa có doanh thu/i],
] as const)
  test(q, async () => {
    process.env.LIFE_AI_ENABLED = "false";
    const db = empty();
    db.sales = snapshot([
      {
        clientDisplayName: "Minh",
        orderCode: "DH01",
        totalAmount: 1500000,
        paidAmount: 500000,
        createdAt: new Date().toISOString(),
      },
      {
        clientDisplayName: "An",
        orderCode: "DH02",
        totalAmount: 1000000,
        paidAmount: 0,
        createdAt: "2001-01-01",
      },
    ]);
    await telegramLife(db, { text: "tổng doanh thu tháng này" }, 1);
    const answer = await telegramLife(db, { text: q }, 2);
    assert.match(answer, pattern);
    assert.match(answer, q.includes("trước") ? /Tháng trước/ : /Tháng này/);
  });
test("Giữ tỷ lệ qua hai lượt đổi kỳ và bỏ khi chuyển sang tổng doanh thu", async (t) => {
  t.mock.method(Date, "now", () => Date.parse("2026-12-25T09:00:00Z"));
  const db = empty();
  db.sales = snapshot(
    [0, 1, 32].map((d, i) => ({
      createdAt: new Date(Date.now() - d * 86400000).toISOString(),
      totalAmount: 1000000,
      paidAmount: 100000 * (i + 1),
    })),
  );
  let n = 0;
  const ask = (text: string) => telegramLife(db, { text }, ++n);
  assert.match(await ask("đã thu bao nhiêu phần trăm tháng này?"), /15%/);
  assert.match(await ask("còn tháng trước?"), /Tháng trước.*30%/);
  assert.match(await ask("thế hôm qua?"), /Hôm qua.*20%/);
  assert.doesNotMatch(await ask("tổng doanh thu hôm nay"), /%/);
  assert.match(await ask("còn hôm qua?"), /Tổng 1\.000\.000đ/);
});
