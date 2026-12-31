import test from "node:test";
import assert from "node:assert/strict";
import { empty } from "../server/assistant.js";
import { snapshot } from "../server/revenue.js";
import { telegramLife } from "../server/lifeAnswer.js";
for (const [metric, label] of [
  ["công nợ", "Còn thu"],
  ["đã thu", "Đã thu"],
  ["tiền ctv", "Công CTV"],
  ["lợi nhuận", "Lãi sau công CTV"],
])
  test("Đổi kỳ " + metric, async (t) => {
    t.mock.method(Date, "now", () => Date.parse("2026-12-25T09:00:00Z"));
    const db = empty();
    db.sales = snapshot(
      [0, 1, 32].map((d, i) => ({
        createdAt: new Date(Date.now() - d * 86400000).toISOString(),
        staffPayoutAmount: 20000 * (i + 1),
        totalAmount: 1000000,
        paidAmount: 100000 * (i + 1),
      })),
    );
    let n = 0;
    const ask = (text: string) => telegramLife(db, { text }, ++n);
    for (const [q, k] of [
      [metric + " tháng này", "month"],
      ["còn tháng trước?", "previous"],
      ["thế hôm qua?", "yesterday"],
    ] as const) {
      const r: ReturnType<typeof snapshot>["periods"]["month"] =
        db.sales.periods[k];
      const value: number =
        metric === "công nợ"
          ? r.debt
          : metric === "đã thu"
            ? r.paid
            : metric === "tiền ctv"
              ? r.cost
              : r.paid - r.cost;
      const a = await ask(q);
      assert.equal(
        a.split("\n")[1],
        label + " " + value.toLocaleString("vi-VN") + "đ",
      );
    }
    assert.match(await ask("tổng doanh thu hôm nay"), /Tổng 1\.000\.000đ/);
    assert.match(await ask("còn hôm qua?"), /Tổng 1\.000\.000đ/);
  });
