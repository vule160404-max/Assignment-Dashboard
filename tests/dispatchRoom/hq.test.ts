import test from "node:test";
import assert from "node:assert/strict";
import {
  matchesSale,
  parseSale,
  decision,
  orderData,
  rooms,
  campaign,
} from "../../src/components/admin/hq/state";
test("Vietnamese sales draft never assumes payment", () => {
  for (const value of ["1tr5", "1,5 triệu", "1500k", "1.500.000đ"])
    assert.deepEqual(parseSale("vừa xong 1 đơn thương mại quốc tế " + value), {
      subject: "thương mại quốc tế",
      amount: 1500000,
    });
  for (const value of [
    "hủy đơn A 1tr",
    "xong 2 đơn B 1tr",
    "xong đơn A 1tr cọc 500k",
    "đơn A -1tr",
    "đơn A 0k",
  ])
    assert.equal(parseSale(value), null);
});
test("requires an explicit approval of an existing draft", () => {
  assert.equal(decision("ok", false), "draft");
  assert.equal(decision("OK", true), "save");
  assert.equal(decision("chưa ok", true), "wait");
  assert.equal(decision("hủy", true), "cancel");
});
test("confirmed order separates gross from cash", () => {
  const o = orderData(
    { subject: "Trade", amount: 1500000 },
    false,
    "HQABCDEF12",
    "a",
    "A",
    100000,
  );
  assert.equal(o.totalAmount, 1500000);
  assert.equal(o.paidAmount, 0);
  assert.equal(o.orderStatus, "completed");
  assert.equal(
    orderData(
      { subject: "Trade", amount: 1500000 },
      true,
      "HQABCDEF12",
      "a",
      "A",
      100000,
    ).paidAmount,
    1500000,
  );
});
test("each desk has a unique location and marketing uses the topic", () => {
  assert.equal(new Set(rooms.map((r) => [r.x, r.z].join())).size, 6);
  assert.match(campaign("Logistics", "Facebook"), /Logistics/);
});
import { world } from "../../src/components/admin/hq/world";
import { Scene, Box3, Vector3 } from "three";
test("six animated desks have bounded geometry and independent selection", () => {
  const s = new Scene(),
    desks = world(s);
  assert.equal(desks.length, 6);
  desks.forEach(({ room, update }, i) => {
    update(0.3, i === 2);
    assert.equal(room.position.y > 0, i === 2);
    const bounds = new Box3().setFromObject(room).getSize(new Vector3());
    assert.ok(bounds.x < 6 && bounds.y > 1 && bounds.z < 5.4);
  });
});
test("a repeated approval can reuse only the same transaction", () => {
  const o = orderData(
    { subject: "A", amount: 1500000 },
    false,
    "HQ12345678",
    "a",
    "A",
    100000,
  );
  assert.equal(
    matchesSale(o, { subject: "A", amount: 1500000 }, false, "a"),
    true,
  );
  assert.equal(
    matchesSale(o, { subject: "A", amount: 2000000 }, false, "a"),
    false,
  );
  assert.equal(
    matchesSale(o, { subject: "A", amount: 1500000 }, true, "a"),
    false,
  );
});
import { pose } from "../../src/components/admin/hq/motion";
test("a seated colleague waits, types, requests input and acknowledges completion", () => {
  assert.ok(pose("waiting_user", 1).lift > 1.8);
  assert.equal(pose("idle", 1).typing, 0);
  assert.notEqual(pose("running", 1).typing, 0);
  assert.ok(pose("completed", 0.5).lift > 1);
  assert.equal(pose("completed", 5).lift, 0);
});
import { wings } from "../../src/components/admin/hq/hub";
test("the five business wings leave the ten specialist desks and circulation clear", () => {
  assert.deepEqual(wings.map((w) => w.id).sort(), [0, 2, 3, 4, 5]);
  for (const a of wings) {
    assert.ok(a.x - 3.6 >= 9.3 && a.x + 3.6 < 27);
    for (const b of wings)
      if (a !== b)
        assert.ok(Math.abs(a.x - b.x) >= 7.5 || Math.abs(a.z - b.z) >= 4);
  }
});
