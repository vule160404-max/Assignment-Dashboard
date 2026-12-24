// Restrict these derivations to short standalone exercises. Unknown wording, extra
// constraints or ambiguous quantities should stay on the normal writing path.
const fmt = (x: number) => String(Number(x.toFixed(5))).replace('.', ',');
const money = (s: string) => Number(s.replace(/\./g,''));
const weekdays = ['thứ Hai','thứ Ba','thứ Tư','thứ Năm','thứ Sáu','thứ Bảy','Chủ nhật'];
const weekday = (s:string) => weekdays.findIndex(d=>d.toLowerCase()===s.toLowerCase());

export function shortExercise(input:string): string | undefined {
  if (input.length > 640) return;
  const q = input.trim().replace(/\s+/g,' ').replace(/ Giải ngắn gọn bằng tiếng Việt, trình bày phép tính hoặc điều kiện, kết luận\. Khoảng \d+ từ\.$/i, '');
  const survey = q.match(/^(?:Bài tập phương pháp với số liệu tình huống giả định\. )?Trong (\d+) người tự nguyện trả lời, (\d+) người bỏ trống(?: câu hỏi)? và (\d+) người (?:chọn )?đồng ý\. Tính tỷ lệ đồng ý trong các câu trả lời hợp lệ\. Có thể suy rộng(?: cho toàn trường)? không\?$/i);
  const surveyAlt = q.match(/^Khảo sát tự nguyện (?:tại một trường )?thu (\d+) phiếu\. Trong đó (\d+) phiếu không trả lời câu hỏi và (\d+) phiếu chọn đồng ý\. Tính (?:phần trăm|tỷ lệ) đồng ý trên số phiếu có trả lời câu này\. Có nên suy rộng cho cả trường không\?$/i);
  if (survey || surveyAlt) {
    const [total,empty,yes] = (survey ?? surveyAlt!).slice(1).map(Number);
    const n=total-empty;
    if (!Number.isSafeInteger(total) || n<=0 || yes>n) return;
    return `Loại các câu bỏ trống, còn ${total} − ${empty} = ${n} câu trả lời hợp lệ. Tỷ lệ đồng ý là ${yes}/${n} × 100 ${Number.isInteger(yes*100/n)?'=':'≈'} ${fmt(yes*100/n)}%. Mẫu tự nguyện có thể thiên lệch do người tham gia tự chọn trả lời. Không đủ căn cứ để suy rộng cho toàn bộ quần thể.`;
  }
  const campaign=q.match(/^(?:Một chiến dịch giả định có (\d+) lượt mua được ghi nhận từ kênh A, (\d+) từ kênh B, với|Kênh A có (\d+) lượt mua, kênh B có (\d+) lượt mua,) (\d+) lượt mua chung hai kênh\. Tổng chi phí (?:là )?(\d+) triệu đồng\. Tính (?:số )?lượt mua duy nhất và chi phí trên một lượt mua duy nhất(?:, nêu vì sao không cộng thẳng)?\.$/i);
  const overlap = q.match(/^(?:Báo cáo )?lượt mua của hai kênh(?: tiếp thị)? lần lượt là (\d+) và (\d+)\. Có (\d+) lượt được ghi nhận ở cả hai kênh\. Với tổng (?:ngân sách đã chi|chi phí) (\d{1,3}(?:\.\d{3})+|\d+) đồng, (?:hãy )?(?:tìm|tính) số lượt mua không trùng và chi phí bình quân mỗi lượt(?:, giải thích cách tính)?\.$/i);
  if (campaign || overlap) {
    const [a,b,both,cost]=(campaign ?? overlap!).slice(1).filter(Boolean).map(money);
    const n=a+b-both, amount=overlap ? cost : cost*1e6;
    if (!(n>0 && both<=Math.min(a,b) && Number.isSafeInteger(amount) && Number.isSafeInteger(a+b))) return;
    return `Cộng trực tiếp sẽ đếm mỗi lượt mua chung hai lần. Giữ lại một lần bằng cách trừ đúng một lần phần giao. Số lượt mua duy nhất là ${a} + ${b} − ${both} = ${n}. Chi phí mỗi lượt mua duy nhất là ${amount} / ${n} ${amount%n?'≈':'='} ${fmt(amount/n)} đồng.`;
  }
  const finance = q.match(/^(?:Trong ví dụ lớp học, một xưởng có )?chi phí cố định ([\d.]+) đồng mỗi tháng, biến phí ([\d.]+) đồng và giá bán ([\d.]+) đồng mỗi chiếc\. Tính số chiếc (?:nguyên tối thiểu )?hòa vốn (?:trong tháng )?và kiểm tra số liền trước\.$/i);
  const byPrice = q.match(/^(?:Cơ sở sản xuất|Xưởng|Công ty) bán một sản phẩm với giá ([\d.]+) đồng\. Mỗi sản phẩm phát sinh ([\d.]+) đồng chi phí biến đổi\. Mỗi tháng (?:cơ sở |xưởng |công ty )?(?:gánh|có) ([\d.]+) đồng chi phí cố định\. Cần bán ít nhất bao nhiêu sản phẩm trong tháng để không lỗ\?(?: Kiểm tra nếu bán ít hơn một sản phẩm\.)?$/i);
  if (finance || byPrice) {
    const amounts = finance ? finance.slice(1) : byPrice!.slice(1).reverse();
    if(amounts.some(n=>! /^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(n))) return;
    const [fixed,variable,price]=amounts.map(money);
    const margin=price-variable, units=Math.ceil(fixed/margin);
    if (![price,variable,fixed,units*margin].every(Number.isSafeInteger) || fixed<=0 || margin<=0) return;
    return `Mỗi chiếc đóng góp ${price} − ${variable} = ${margin} đồng để bù chi phí cố định. Chia ${fixed} cho ${margin} rồi làm tròn lên, cần bán tối thiểu ${units} chiếc mỗi tháng. Bán ${units-1} chiếc còn thiếu ${fixed-(units-1)*margin} đồng. Bán ${units} chiếc cho kết quả ${units} × ${margin} − ${fixed} = ${units*margin-fixed} đồng sau khi bù chi phí.`;
  }
  const circuit=q.match(/^(?:Bài tập lý thuyết mạch điện lý tưởng\. )?Hai điện trở (\d+) (?:Ω|ohm) và (\d+) (?:Ω|ohm) mắc song song vào nguồn (\d+) V\. Tính điện trở tương đương và dòng điện(?: toàn mạch)?, (?:rồi )?kiểm tra (?:bằng )?tổng dòng hai nhánh\.$/i);
  const branches=q.match(/^Nguồn (?:điện )?(?:lý tưởng )?(\d+) V cấp cho hai nhánh song song, một nhánh chỉ có điện trở (\d+) (?:Ω|ohm) và nhánh (?:kia|còn lại) chỉ có điện trở (\d+) (?:Ω|ohm)\. (?:Hãy )?tính điện trở tương đương và dòng qua nguồn\. (?:Đối chiếu|Kiểm tra) với tổng dòng hai nhánh\.$/i);
  if (circuit || branches) {
    const [a,b,u]=(circuit ? circuit.slice(1) : [branches![2],branches![3],branches![1]]).map(Number);
    if (![a,b,u].every(n=>n>0 && n<=100000)) return;
    const resistance=a*b/(a+b),total=u/resistance;
    const eq=(n:number)=>Number(n.toFixed(5))===n?'=':'≈';
    return `Điện trở tương đương R = (${a} × ${b}) / (${a} + ${b}) ${eq(resistance)} ${fmt(resistance)} Ω. Dòng toàn mạch I = ${u} V / R ${eq(total)} ${fmt(total)} A. Mỗi nhánh chịu cùng điện áp nguồn. Dòng nhánh thứ nhất ${eq(u/a)} ${fmt(u/a)} A và dòng nhánh thứ hai ${eq(u/b)} ${fmt(u/b)} A. Kiểm tra bằng tổng dòng nhánh, ${u}/${a} + ${u}/${b} ${eq(total)} ${fmt(total)} A.`;
  }
  const deadline=q.match(/^(?:Chỉ áp dụng quy tắc giả định của trò chơi, không viện dẫn luật thực tế|Quy tắc giả định)\. (?:Đơn phải )?nộp trước (\d{1,2}) giờ vào ngày thứ (hai|ba|tư|năm) sau ngày ký, không tính ngày ký và bỏ qua thứ Bảy và Chủ nhật\. Ký (thứ \p{L}+|Chủ nhật), không có ngày nghỉ khác\. Đơn đến đúng (\d{1,2}) giờ (thứ \p{L}+|Chủ nhật) tuần sau có hợp lệ không\?(?: Giải thích\.)?$/iu);
  const relative=q.match(/^Trong một trò chơi, người chơi phải gửi đơn trước (\d{1,2}) giờ của ngày làm việc thứ (hai|ba|tư|năm) sau khi ký\. Không tính ngày ký, bỏ thứ Bảy và Chủ nhật\. Không có ngày nghỉ khác\. Ký vào (thứ \p{L}+|Chủ nhật)\. Nộp (\d{1,2}) giờ (thứ \p{L}+|Chủ nhật) kế tiếp có đúng hạn không\?(?: Nêu từng ngày được tính\.)?$/iu);
  const dates=deadline ?? relative;
  if (dates) {
    const start=weekday(dates[3]), arrival=weekday(dates[5]);
    if (start<0 || arrival<0 || +dates[1]>23 || +dates[4]>23) return;
    const count=['hai','ba','tư','năm'].indexOf(dates[2].toLowerCase())+2;
    const days:string[]=[];
    let day=start;
    while(days.length<count){day++; if(day%7<5) days.push(weekdays[day%7]);}
    const arrives=relative && arrival>start ? arrival : arrival+7;
    const timely=24*arrives+Number(dates[4]) < 24*day+Number(dates[1]);
    return `Theo quy tắc giả định, bỏ ngày ký và cuối tuần. Các ngày được tính lần lượt là ${days.join(', ')}. Hạn nộp là trước ${dates[1]} giờ ${weekdays[day%7]} ${day>=7?'tuần sau':'tuần ký'}. Đúng giờ giới hạn cũng bị loại. Đơn đến lúc ${dates[4]} giờ ${weekdays[arrival]} ${arrives>=7?'tuần sau':'tuần ký'} nên ${timely?'hợp lệ':'không hợp lệ'}.`;
  }
}
