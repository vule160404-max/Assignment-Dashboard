import test from "node:test";
import assert from "node:assert/strict";
import { empty } from "../server/assistant.js";
import { telegramLife } from "../server/lifeAnswer.js";
import { snapshot } from "../server/revenue.js";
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

test('stale daily data is never presented as today',async()=>{
const db=empty();db.sales=snapshot([],Date.now()-86400000);
assert.match(await telegramLife(db,{text:'doanh thu hôm nay'},92),/đồng bộ lại/);
});
