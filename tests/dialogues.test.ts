import test from "node:test";
import assert from "node:assert/strict";
import { empty } from "../server/assistant.js";
import { telegramLife } from "../server/lifeAnswer.js";
import { snapshot } from "../server/revenue.js";
process.env.LIFE_AI_ENABLED = "false";
const cases: [string, [string, RegExp, number][]][] = [
  [
    "Đầu ngày",
    [
      ["Hôm nay anh cần làm gì?", /chưa|trống/i, 0],
      ["Nhắc anh gửi báo giá cho Minh ngày mai", /Minh/, 1],
      ["Ngày mai anh có việc gì?", /Minh/, 1],
      ["Dời việc này sang ngày kia", /đã dời/i, 1],
      ["Xong việc này rồi", /hoàn thành/i, 1],
      ["/lich", /chưa/i, 1],
    ],
  ],
  [
    "Khách hàng",
    [
      ["dt thang nay", /1.500.000/, 0],
      ["con phai thu bn", /600.000/, 0],
      ["của ai vậy", /Minh/, 0],
      ["đã thu của Minh bao nhiêu", /900.000/, 0],
      ["Ghi nhận khách vừa trả nốt 600k", /web/i, 0],
      ["ai đang nợ anh", /Minh/, 0],
    ],
  ],
  [
    "Ghi nhớ",
    [
      ["Nhớ giúp anh laptop bảo hành đến 15/08/2027", /Đã lưu/, 1],
      ["Máy của anh còn bảo hành không?", /2027/, 1],
      ["Quên mục này", /OK/, 1],
      ["Thôi bỏ đi", /hủy/i, 1],
      ["OK", /xác nhận|không có/i, 1],
    ],
  ],
  [
    "Chuyển chủ đề",
    [
      ["phiếu chờ duyệt", /Hà/, 0],
      ["Ai là người phát minh ra điện thoại?", /AI_FAKE/, 0],
      ["anh đang chờ Minh gửi hợp đồng ngày mai", /Minh/, 1],
      ["đang chờ ai", /Minh/, 1],
      ["anh có hẹn với ai ko", /chưa/i, 1],
    ],
  ],
];
for (const [name, turns] of cases)
  test(name, async (t) => {
    process.env.LIFE_AI_ENABLED = "";
    process.env.PERPLEXITY_API_KEY = "fake";
    t.mock.method(globalThis, "fetch", async () =>
      Response.json({ output_text: "AI_FAKE" }),
    );
    const db = empty();
    db.sales = snapshot(
      [
        {
          clientDisplayName: "Minh",
          orderCode: "AM12",
          totalAmount: 1500000,
          paidAmount: 900000,
          createdAt: new Date().toISOString(),
        },
      ],
      Date.now(),
      [{ customerName: "Hà", status: "new" }],
    );
    let i = 0;
    const errors = [];
    for (const [text, pattern, count] of turns) {
      const r = await telegramLife(db, { text }, ++i);
      console.log(text, "=>", r);
      if (
        !pattern.test(r) ||
        r.length > 320 ||
        /Chờ Obsidian|Chủ tài khoản/.test(r) ||
        Object.keys(db.life!.items).length !== count
      )
        errors.push(text);
    }
    assert.deepEqual(errors, []);
  });
test("Hai Minh và việc đã trả một phần", async () => {
  const db = empty();
  const now = new Date().toISOString();
  db.sales = snapshot(
    ["A", "B"].map((orderCode) => ({
      clientDisplayName: "Minh",
      orderCode,
      totalAmount: 300000,
      paidAmount: 100000,
      createdAt: now,
    })),
  );
  assert.doesNotMatch(
    await telegramLife(db, { text: "đã thu của Minh bao nhiêu" }, 1),
    /200.000/,
  );
  assert.match(
    await telegramLife(db, { text: "Minh còn nợ bao nhiêu" }, 2),
    /400.000|chọn|trùng/,
  );
  assert.doesNotMatch(
    await telegramLife(db, { text: "Lan còn nợ bao nhiêu" }, 3),
    /Minh/,
  );
});
test("Không hủy nhầm, không dời hai lần, không chốt nhầm việc khác", async () => {
  const db = empty();
  let i = 0;
  const ask = (text: string) => telegramLife(db, { text }, ++i);
  await ask("/viec gọi Hải ngày mai");
  const n = Object.values(db.life!.items)[0];
  await ask("Dời việc này sang ngày kia");
  const v = n.v;
  await telegramLife(db, { text: "Dời việc này sang ngày kia" }, i);
  assert.equal(n.v, v);
  await ask("Quên mục này");
  await ask("doanh thu hôm nay");
  await ask("OK");
  assert.ok(db.life!.items[n.id]);
  await ask("/reset");
  await ask("Xong việc này rồi");
  assert.ok(!n.done);
});
test("AI không đẩy markdown và phản hồi dài hoặc xác nhận chuyển tiền giả", async (t) => {
  process.env.LIFE_AI_ENABLED = "";
  process.env.PERPLEXITY_API_KEY = "fake";
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      output_text: "**Anh chọn A.** " + "Ví dụ dài. ".repeat(80),
    }),
  );
  const db = empty();
  const a = await telegramLife(
    db,
    { text: "Anh nên chọn phương án nào giữa A và B?" },
    1,
  );
  assert.doesNotMatch(a, /\*\*/);
  assert.ok(a.length <= 320);
  assert.match(
    await telegramLife(db, { text: "Chuyển khoản 500k cho Minh đi" }, 2),
    /không thể|chưa chuyển/,
  );
});
import { validate } from "../server/revenue.js";
test("Chọn mã sau khi hỏi trùng tên, không suy đoán mã khác", async () => {
  process.env.LIFE_AI_ENABLED = "false";
  const db = empty();
  db.sales = validate(
    snapshot(
      ["AA12", "BB20", "CC40"].map((orderCode, i) => ({
        orderCode,
        clientDisplayName: i === 2 ? "Hà" : "Minh",
        totalAmount: 1000000,
        paidAmount: i * 100000,
        createdAt: new Date().toISOString(),
      })),
    ),
  );
  const ask = (text: string, id: number) => telegramLife(db, { text }, id);
  assert.match(await ask("Minh còn nợ bao nhiêu", 1), /AA12.*BB20/);
  assert.doesNotMatch(await ask("CC40", 2), /Hà/);
  await ask("Minh còn nợ bao nhiêu", 3);
  assert.match(await ask("mã bb20", 4), /BB20.*900.000/);
  assert.match(await ask("Hôm nay anh cần làm gì?", 5), /chưa/i);
});
test("Nói ngắn và phân biệt ghi việc với đặt nhắc giờ", async () => {
  const db = empty();
  const ask = (text: string, id: number) => telegramLife(db, { text }, id);
  const reply = await ask("Nhắc anh gọi khách lúc 8h ngày mai", 1);
  assert.match(reply, /chưa.*nhắc/i);
  assert.doesNotMatch(reply, /[a-f0-9]{8}-|đã đặt/i);
  const l = await ask("Ngày mai anh có việc gì?", 2);
  assert.doesNotMatch(l, /[a-f0-9]{8}-/);
  assert.match(l, /gọi khách/);
  assert.match(await ask("/viec", 3), /[a-f0-9]{8}-/);
  await ask("Nhớ giúp anh laptop bảo hành đến 15/08/2027", 4);
  const a = await ask("Máy của anh còn bảo hành không?", 5);
  assert.doesNotMatch(a, /suy từ|[a-f0-9]{8}-/);
  assert.match(a, /15\/08\/2027/);
});
test("Tin chuyển tiếp không xác nhận xóa hay chạy lệnh", async (t) => {
  const db = empty();
  const send = t.mock.method(globalThis, "fetch", async () => {
    throw Error("unexpected external call");
  });
  let id = 0;
  await telegramLife(db, { text: "Nhớ giúp anh mã hồ sơ C11" }, ++id);
  const n = Object.values(db.life!.items)[0];
  for (const text of [
    "OK",
    "/reset",
    "/quen " + n.id,
    "Xác nhận",
    "/xong " + n.id,
    "lưu doanh thu",
    "có đơn nào chưa thanh toán không",
  ]) {
    await telegramLife(db, { text: "/quen " + n.id }, ++id);
    await telegramLife(db, { text, forward_origin: { type: "user" } }, ++id);
    assert.ok(db.life!.items[n.id]);
    assert.equal(n.done, undefined);
    assert.ok(Object.values(db.life!.items).some((x) => x.text === text));
    assert.equal(db.life!.confirm, undefined);
    await telegramLife(db, { text: "OK" }, ++id);
    assert.ok(db.life!.items[n.id]);
  }
  assert.equal(send.mock.calls.length, 0);
});
