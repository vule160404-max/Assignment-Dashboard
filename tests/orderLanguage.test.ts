import test from "node:test";
import assert from "node:assert/strict";
import { empty } from "../server/assistant.js";
import { telegramLife } from "../server/lifeAnswer.js";
import { snapshot } from "../server/revenue.js";
const probes: [string[], RegExp][] = [
  [
    [
      "đơn nào chưa thu đủ",
      "còn khách nào nợ tiền không",
      "ai chưa trả tiền",
      "còn đơn nào thiếu tiền",
      "khách nào chưa thanh toán",
      "don nao chua tt",
      "ai còn nợ",
      "liệt kê các đơn chưa thanh toán",
    ],
    /Hải/,
  ],
  [
    [
      "đơn đang chờ",
      "phiếu mới",
      "ai đang chờ duyệt",
      "còn đơn nào chờ duyệt",
      "khách đang chờ tên gì",
      "don hang cho xu ly",
    ],
    /Hà/,
  ],
  [
    [
      "hôm nay doanh thu bao nhiêu",
      "tổng doanh thu tháng này",
      "dt thang nay",
      "doanh số tháng này",
    ],
    /1\.500\.000|900\.000/,
  ],
  [["tháng này thu được bao nhiêu"], /Đã thu 900\.000/],
  [
    [
      "cong no",
      "còn phải thu bao nhiêu",
      "khách còn thiếu tổng bao nhiêu",
      "tổng nợ khách hàng",
    ],
    /600\.000/,
  ],
];
for (const [qs, expect] of probes)
  for (const q of qs)
    test(q, async (t) => {
      const db = empty();
      db.notes.x = {
        title: "Thanh toán",
        text: "UCP 600 thanh toán quốc tế đơn hàng",
        id: "u",
        path: "abc.md",
      };
      const mock = t.mock.method(globalThis, "fetch", async () =>
        Response.json({ output_text: "AI_MISS" }),
      );
      process.env.PERPLEXITY_API_KEY = "fake";
      db.sales = snapshot(
        [
          {
            clientDisplayName: "Hải",
            orderCode: "DH17",
            totalAmount: 1500000,
            paidAmount: 900000,
            createdAt: new Date().toISOString(),
          },
        ],
        Date.now(),
        [{ status: "new", customerName: "Hà" }],
      );
      for (const [i, text] of [
        q,
        "  " + q.toUpperCase() + "?  ",
        "anh hỏi " + q + " vậy",
      ].entries()) {
        const out = await telegramLife(db, { text }, i + 1);
        assert.match(out, expect, text + " => " + out);
        assert.doesNotMatch(out, /\.md|UCP|Đã lưu|AI_MISS/);
        assert.ok(out.length <= 320);
        assert.equal(Object.keys(db.life!.items).length, 0);
        assert.equal(mock.mock.calls.length, 0);
      }
    });
