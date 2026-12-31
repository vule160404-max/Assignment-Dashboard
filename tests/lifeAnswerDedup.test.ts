import test from "node:test";
import assert from "node:assert/strict";
import { empty } from "../server/assistant.js";
import { telegramLife } from "../server/lifeAnswer.js";
import { snapshot } from "../server/revenue.js";

test("the same update is replayed without rerunning local, calculation, or slash branches", async (t) => {
  let now = 1_700_000_000_000;
  t.mock.method(Date, "now", () => now);
  process.env.LIFE_AI_ENABLED = "false";

  const cases = [
    {
      name: "local revenue",
      db: Object.assign(empty(), {
        sales: snapshot([
          {
            orderCode: "AA12",
            createdAt: new Date(1_700_000_000_000).toISOString(),
            totalAmount: 1_000_000,
            paidAmount: 400_000,
          },
        ]),
      }),
      message: "doanh thu tháng này",
    },
    {
      name: "calculation",
      db: empty(),
      message: "chia 450k cho 3 người",
    },
    {
      name: "slash",
      db: empty(),
      message: "/lich",
    },
  ] as const;

  for (const { name, db, message } of cases) {
    const first = await telegramLife(db, { text: message }, 7001);
    const afterFirst = structuredClone(db);
    now += 60_000;
    const duplicate = await telegramLife(db, { text: message }, 7001);
    assert.equal(duplicate, first, name);
    assert.deepEqual(db, afterFirst, name);
  }
});

test("a duplicate reset cannot clear state created after the first delivery", async () => {
  process.env.LIFE_AI_ENABLED = "false";
  const db = empty();
  db.chat = { until: Date.now() + 60_000, turns: [] };
  await telegramLife(db, { text: "/reset" }, 7003);
  db.chat = { until: Date.now() + 60_000, turns: [{ user: "new", assistant: "state" }] };
  await telegramLife(db, { text: "/reset" }, 7003);
  assert.equal(db.chat?.turns[0]?.user, "new");
});

test("an update ID reused by a different message is still processed", async () => {
  process.env.LIFE_AI_ENABLED = "false";
  const db = empty();
  const first = await telegramLife(db, { text: "chia 450k cho 3 người" }, 7002);
  const second = await telegramLife(db, { text: "chia 600k cho 3 người" }, 7002);
  assert.notEqual(second, first);
  assert.equal(db.calculation?.kind, "split");
  assert.equal(db.calculation?.total, 600_000);
});
