import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deliveryReview } from '../../src/lib/dispatchRoom/deliveryReview';
const brief='The next customer order is due tomorrow. Regular replenishment takes three days.';
const answer='Order more stock now to ensure delivery on time.';
test('compares actual delivery data even if a generic conditional is present',()=>{
 assert.match(deliveryReview(brief,answer+' If lead time exceeds time left, normal delivery is too late.'),/3 > 1.*2 ngày/);
 assert.match(deliveryReview('Đơn hàng đến hạn sau 5 ngày. Bổ sung hàng mất 2 ngày.', 'Giao hàng trễ.'),/2 < 5.*3 ngày/);
 assert.match(deliveryReview(brief.replace('three','one'),answer),/1 = 1/);
});
test('ignores ambiguous time, multiple orders, missing facts or unrelated paragraphs',()=>{
 for(const b of [brief.replace('three days','3 working days'),brief.replace('three','2 to 3'),brief+' '+brief,brief.split('.')[0],brief.replace('three days','three days or more')])assert.equal(deliveryReview(b,answer),'');
 assert.equal(deliveryReview(brief,'Explain employee motivation.'),'');
});
