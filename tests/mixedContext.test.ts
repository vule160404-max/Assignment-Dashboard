import test from "node:test";
import assert from "node:assert/strict";
import { empty } from "../server/assistant.js";
import { snapshot } from "../server/revenue.js";
import { telegramLife } from "../server/lifeAnswer.js";
for (const mode of ["true", "false", "default"])
  test("Dữ liệu quản lý không lẫn sang trò chuyện " + mode, async (t) => {
    process.env.PERPLEXITY_API_KEY = "fake";
    if (mode === "default") delete process.env.LIFE_AI_ENABLED;
    else process.env.LIFE_AI_ENABLED = mode;
    const calls: string[] = [];
    t.mock.method(globalThis, "fetch", async (_url: string, o: any) => {
      calls.push(o.body);
      return Response.json({ output_text: "Em đề xuất đi bộ." });
    });
    const db = empty();
    db.sales = snapshot([
      {
        clientDisplayName: "Tên Khách K77",
        orderCode: "DH97",
        totalAmount: 890000,
        paidAmount: 0,
      },
    ]);
    let i = 0;
    const ask = (text: string) => telegramLife(db, { text }, ++i);
    await ask("Nhắc anh gặp khách K77 ngày mai");
    const schedule = await ask("Ngày mai anh có việc gì?");
    assert.match(schedule, /K77/);
    assert.equal(calls.length, 0, "Lịch cá nhân phải xử lý nội bộ");
    assert.match(await ask("Có đơn nào chưa thanh toán không?"), /DH97/);
    assert.equal(calls.length, 0);
    await ask("Anh nên thư giãn thế nào?");
    assert.equal(calls.length, mode === "false" ? 0 : 1);
    assert.doesNotMatch(calls.join(" "), /K77|DH97|890.000/);
  });
for (const answer of [
  "Em đã chuyển tiền cho Minh.",
  "Đã gửi email rồi anh nhé.",
  "Em đã đặt lịch nhắc anh lúc 8h.",
])
  test("Chặn xác nhận giả " + answer, async (t) => {
    process.env.LIFE_AI_ENABLED = "true";
    process.env.PERPLEXITY_API_KEY = "fake";
    t.mock.method(globalThis, "fetch", async () =>
      Response.json({ output_text: answer }),
    );
    const db = empty();
    const reply = await telegramLife(db, { text: "Em đề xuất gì cho anh?" }, 1);
    assert.match(reply, /chưa thực hiện/i);
    assert.equal(db.chat, undefined);
  });
