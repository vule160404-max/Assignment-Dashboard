export const rooms = [
  "Kinh doanh",
  "Chuyên môn",
  "Marketing",
  "Tài chính",
  "Điều phối",
  "Khách hàng",
].map((name, i) => ({
  name,
  x: ((i % 3) - 1) * 6,
  z: i < 3 ? -2.7 : 2.7,
  color: [0x169c92, 0x487ae0, 0xdf7657, 0x7470cc, 0xcc9338, 0x498c61][i],
}));
export type Sale = { subject: string; amount: number };
export function parseSale(text: string): Sale | null {
  const m = text
    .trim()
    .replace(/\s+/g, " ")
    .match(
      /^(?:(?:vừa |mới )?(?:làm xong|xong|hoàn thành|chốt|ghi nhận|thêm) )?(?:(?:1|một) )?đơn (?:hàng )?(.+?) (\d+(?:[.,]\d{1,3})? *(?:tr(?:iệu)?|k)\d{0,3}|\d{1,3}(?:\.\d{3})+|\d{4,}) *(?:đ|đồng|vnd|₫)?[.!]?$/iu,
    );
  if (
    !m ||
    m[1].length > 120 ||
    /\d\s*(tr|k|đ)|[+-]|\b(cọc|giảm) |chưa |hủy /iu.test(m[1])
  )
    return null;
  const [, val, unit, tail] = m[2].match(
    /^([\d.,]+) *(tr(?:iệu)?|k)?(\d*)$/iu,
  )!;
  if (tail && (/[.,]/.test(val) || unit?.toLowerCase() === "k")) return null;
  const amount = unit
    ? Math.round(
        Number(val.replace(",", ".") + (tail ? "." + tail : "")) *
          (unit.toLowerCase() === "k" ? 1000 : 1e6),
      )
    : Number(val.replaceAll(".", ""));
  return amount > 0 && amount <= 1e11 ? { amount, subject: m[1] } : null;
}
export function decision(t: string, pending: boolean) {
  return !pending
    ? "draft"
    : /^(ok|đồng ý|xác nhận)$/i.test(t.trim())
      ? "save"
      : /^hủy$/i.test(t.trim())
        ? "cancel"
        : "wait";
}
export function orderData(
  { subject, amount }: Sale,
  paid: boolean,
  orderCode: string,
  clientId: string,
  clientDisplayName: string,
  deadlineAt: number,
) {
  const createdAt = new Date(deadlineAt).toISOString();
  return {
    subject,
    topic: subject,
    totalAmount: amount,
    paidAmount: paid ? amount : 0,
    depositAmount: 0,
    paymentStatus: paid ? "fully_paid" : "unpaid",
    orderCode,
    clientId,
    clientDisplayName,
    deadlineAt,
    orderStatus: "completed",
    stage: "delivered_revision",
    progressPercent: 100,
    wordCount: 0,
    citationStyle: "Other",
    attachments: [],
    createdAt,
    updatedAt: createdAt,
  } as const;
}
export function campaign(topic: string, channel: string) {
  return `${channel} · ${topic}\n\nBạn đang gặp khó khăn với ${topic}? Hãy bắt đầu bằng ba việc nhỏ. Đọc kỹ yêu cầu, tách từng tiêu chí và chọn một ví dụ thực tế để kiểm tra lập luận.\n\nGửi AssignMart chủ đề và thời hạn để được tư vấn cách lên kế hoạch phù hợp.`;
}
export function matchesSale(
  old: Record<string, unknown>,
  sale: Sale,
  paid: boolean,
  clientId: string,
) {
  return (
    old.subject === sale.subject &&
    old.totalAmount === sale.amount &&
    old.clientId === clientId &&
    old.paidAmount === (paid ? sale.amount : 0) &&
    old.orderStatus === "completed"
  );
}
