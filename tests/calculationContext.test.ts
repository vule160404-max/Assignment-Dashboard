import test from 'node:test';import assert from 'node:assert/strict';import {empty} from '../server/assistant.js';import {telegramLife} from '../server/lifeAnswer.js';
for(const [q,follow,expect] of [['Báo giá 1tr5 giảm 10% cọc 30%','Nếu cọc 50% thì sao?',/Còn 675\.000đ/],['Chia đều 1tr5 cho 4 người','còn 5 người?',/300\.000đ/],['Hẹn 8h30, đi mất 35 phút, đến sớm 10 phút','nếu đi mất 50 phút thì sao?',/07:30/]] as const)test(follow,async t=>{
 process.env.LIFE_AI_ENABLED='false';let now=Date.now();t.mock.method(Date,'now',()=>now);let i=0;const db=empty();const ask=(text:string)=>telegramLife(db,{text},++i);await ask(q);assert.match(await ask(follow),expect);await ask('/reset');assert.doesNotMatch(await ask(follow),expect);await ask(q);now+=301000;assert.doesNotMatch(await ask(follow),expect);await ask(q);await ask('doanh thu tháng này');assert.doesNotMatch(await ask(follow),expect);
});
test('phép tính mới sai cú pháp không được dùng lại ngữ cảnh cũ', async () => {
 process.env.LIFE_AI_ENABLED='false'; const db=empty(); const ask=(text:string)=>telegramLife(db,{text},Math.random());
 await ask('Báo giá 1tr5 giảm 10% cọc 30%');
 await ask('Báo giá không rõ');
 assert.doesNotMatch(await ask('Nếu cọc 50% thì sao?'), /Còn 675\.000đ/);
});
test('thời gian di chuyển bằng không được yêu cầu nhập lại', async () => {
 process.env.LIFE_AI_ENABLED='false';
 const reply = await telegramLife(empty(), {text:'Hẹn 8h30, đi mất 0 phút'}, 901);
 assert.match(reply, /ghi giờ hẹn và thời gian đi/i);
});
