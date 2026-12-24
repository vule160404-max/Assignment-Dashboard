// Compare only one explicit pair of calendar durations. Do not infer delivery dates from examples in handouts.
export function deliveryReview(brief:string, answer:string):string {
  if(!/delivery|replenishment|stock.out|giao hàng|bổ sung hàng/iu.test(answer)) return '';
  const text=brief.normalize('NFC').toLowerCase();
  const due=[...text.matchAll(/(?:\border is due|đơn hàng đến hạn) (tomorrow|ngày mai|(?:in|sau) [a-z0-9]+ (?:days?|ngày))(?=[.!\n]|$)/gu)];
  const supply=[...text.matchAll(/(?:\breplenishment takes|bổ sung hàng mất) ([a-z0-9]+) (?:days?|ngày)(?=[.!\n]|$)/gu)];
  if(due.length!==1 || supply.length!==1 || (text.match(/order is due|đơn hàng đến hạn|replenishment takes|bổ sung hàng mất/gu)||[]).length!==2)return '';
  const days=(s:string)=>/^[1-9]\d{0,2}$/.test(s)?Number(s):['','one','two','three','four','five','six','seven','eight','nine','ten'].indexOf(s);
  const left=/^(tomorrow|ngày mai)$/.test(due[0][1])?1:days(due[0][1].split(' ')[1]);
  const lead=days(supply[0][1]);
  if(left<1 || lead<1)return '';
  const margin=left-lead;
  const verdict=margin<0?`> ${left}, trễ ${-margin} ngày. Kiểm tra phương án thay thế trước khi hứa giao kịp.`:
    margin>0?`< ${left}, dư ${margin} ngày nếu không có bước phát sinh.`:`= ${left}, không có thời gian dự phòng.`;
  return `Đối chiếu hạn giao nếu cùng đơn hàng và cùng mốc bắt đầu — ${lead} ${verdict}`;
}
