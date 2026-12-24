import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createMissionFromInput} from '../../src/lib/dispatchRoom/orchestrator';
import {createSessionFromWorkOrder,runAcademicWriterWorker} from '../../src/lib/dispatchRoom/specialistWorkers';
import type {DispatchApi} from '../../src/lib/dispatchRoom/dispatchApi';
async function write(prompt:string){
 const {workOrder,blackboard}=createMissionFromInput({prompt});
 const s=createSessionFromWorkOrder(workOrder,blackboard);
 s.outline=[{...s.outline[0],title:'Kết quả',targetWords:90,content:''}];s.targetWordCount=90;s.topic=prompt;blackboard.writerSession=s;
 const api={generateSection:async()=> 'Bản thử chưa kiểm tra.',calibrateWordCount:async()=>{}} as unknown as DispatchApi;
 return (await runAcademicWriterWorker(workOrder,blackboard,api)).outline[0].content;
}
const soc='Trong 80 người tự nguyện trả lời, 12 người bỏ trống và 34 người đồng ý. Tính tỷ lệ đồng ý trong các câu trả lời hợp lệ. Có thể suy rộng không?';
const examples:[string,RegExp][]=[
 ['Kênh A có 160 lượt mua, kênh B có 120 lượt mua, 30 lượt mua chung hai kênh. Tổng chi phí 15 triệu đồng. Tính lượt mua duy nhất và chi phí trên một lượt mua duy nhất.',/250[^]*60000/],
 ['Chi phí cố định 17000000 đồng mỗi tháng, biến phí 57000 đồng và giá bán 100000 đồng mỗi chiếc. Tính số chiếc hòa vốn và kiểm tra số liền trước.',/396[^]*395[^]*15000/],
 ['Quy tắc giả định. Nộp trước 17 giờ vào ngày thứ ba sau ngày ký, không tính ngày ký và bỏ qua thứ Bảy và Chủ nhật. Ký thứ Năm, không có ngày nghỉ khác. Đơn đến đúng 17 giờ thứ Ba tuần sau có hợp lệ không?',/thứ Sáu[^]*thứ Hai[^]*thứ Ba[^]*không hợp lệ/i],
 ['Hai điện trở 6 Ω và 3 Ω mắc song song vào nguồn 12 V. Tính điện trở tương đương và dòng điện, kiểm tra tổng dòng hai nhánh.',/2 Ω[^]*6 A[^]*2 A[^]*4 A/],
 [soc,/68[^]*50%[^]*tự nguyện/],
 [soc.replace('12 người','80 người'),/^Bản thử/],
 [soc+' Bổ sung biểu đồ.',/^Bản thử/],
 [soc+' Nhóm khác có 26 người.',/^Bản thử/],
];
for(const [prompt,expected] of examples)test(prompt,async()=>assert.match(await write(prompt),expected));
import {auditEvidence} from '../../src/lib/dispatchRoom/evidenceAudit';
function auditAnswer(prompt:string,content:string) {
 return auditEvidence([{title:'Kết quả',id:'case',content}] as Parameters<typeof auditEvidence>[0],[],undefined,prompt);
}
for (const [q] of examples.slice(0,5))test(`derived values should have calculation evidence: ${q.slice(0,26)}`,async()=>{
 const content=await write(q);
 const audit=auditAnswer(q,content);
 assert.equal(audit.unresolvedClaims.length,0);
 assert.ok(audit.claimLedger.some(line=>line.evidenceLevel==='calculation'));
});
test('a derived answer does not cover a changed number, a new observation or a different task',async()=>{
 const text=await write(soc);
 for (const content of [text.replace('50%','52%'),text+' Nghiên cứu còn ghi nhận 433 học viên.'])assert.ok(auditAnswer(soc,content).unresolvedClaims.length>0);
 assert.ok(auditAnswer(soc.replace('34 người','28 người'),text).unresolvedClaims.length>0);
});

const recast: [string,RegExp][] = [
  ["Báo cáo lượt mua của hai kênh tiếp thị lần lượt là 135 và 105. Có 40 lượt được ghi nhận ở cả hai kênh. Với tổng ngân sách đã chi 18.000.000 đồng, hãy tìm số lượt mua không trùng và chi phí bình quân mỗi lượt, giải thích cách tính.",/200[^]*90000/],
  ["Cơ sở sản xuất bán một sản phẩm với giá 80.000 đồng. Mỗi sản phẩm phát sinh 45.000 đồng chi phí biến đổi. Mỗi tháng cơ sở gánh 8.000.000 đồng chi phí cố định. Cần bán ít nhất bao nhiêu sản phẩm trong tháng để không lỗ? Kiểm tra nếu bán ít hơn một sản phẩm.",/229[^]*228[^]*20000[^]*15000/],
  ["Trong một trò chơi, người chơi phải gửi đơn trước 16 giờ của ngày làm việc thứ hai sau khi ký. Không tính ngày ký, bỏ thứ Bảy và Chủ nhật. Không có ngày nghỉ khác. Ký vào thứ Sáu. Nộp 15 giờ thứ Ba kế tiếp có đúng hạn không? Nêu từng ngày được tính.",/thứ Hai, thứ Ba[^]*nên hợp lệ/],
  ["Nguồn điện lý tưởng 18 V cấp cho hai nhánh song song, một nhánh chỉ có điện trở 9 Ω và nhánh kia chỉ có điện trở 6 Ω. Hãy tính điện trở tương đương và dòng qua nguồn. Đối chiếu với tổng dòng hai nhánh.",/3,6 Ω[^]*5 A[^]*2 A[^]*3 A/],
  ["Khảo sát tự nguyện tại một trường thu 150 phiếu. Trong đó 30 phiếu không trả lời câu hỏi và 48 phiếu chọn đồng ý. Tính phần trăm đồng ý trên số phiếu có trả lời câu này. Có nên suy rộng cho cả trường không?",/120[^]*40%[^]*tự nguyện/],
 ];
for (const [prompt,answer] of recast) test(`alternate phrasing: ${prompt.slice(0,28)}`, async()=>{
 const actual=await write(prompt);
 assert.match(actual,answer);
 assert.equal(auditAnswer(prompt,actual).unresolvedClaims.length,0);
 assert.match(await write(prompt+' Tính thêm lợi nhuận sau thuế.'),/^Bản thử/);
});
test('ambiguous amounts and conflicting task conditions are not resolved by simple formulas',async()=>{
 for(const q of [recast[0][0].replace('40 lượt','140 lượt'),recast[1][0].replace('45.000','95.000'),recast[2][0].replace('trước','chậm nhất'),recast[3][0].replace('song song','nối tiếp'),recast[4][0].replace('30 phiếu','130 phiếu')])assert.match(await write(q),/^Bản thử/);
});
