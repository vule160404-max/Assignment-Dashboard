import { empty } from "../server/assistant.js";
import { snapshot, validate } from "../server/revenue.js";
import { telegramLife } from "../server/lifeAnswer.js";
import { writeFileSync } from "node:fs";
process.env.LIFE_AI_ENABLED = "false";
const scenarios = [
  [
    "Đơn hàng",
    "lưu doanh thu",
    "tổng doanh thu tháng này",
    "hiện tại tôi thấy có 1 đơn hàng đang chờ họ tên gì",
    "có đơn nào chưa thanh toán không",
    "Minh còn nợ bao nhiêu",
    "mã BB20",
    "Ghi nhận khách vừa trả nốt 600k",
  ],
  [
    "Việc cá nhân",
    "Hôm nay anh cần làm gì?",
    "Nhắc anh gửi báo giá cho Minh ngày mai",
    "Ngày mai anh có việc gì?",
    "Dời việc này sang ngày kia",
    "Xong việc này rồi",
    "/lich",
  ],
  [
    "Ghi nhớ và hủy xóa",
    "Nhớ giúp anh laptop bảo hành đến 15/08/2027",
    "Máy của anh còn bảo hành không?",
    "Quên mục này",
    "Thôi bỏ đi",
    "OK",
    "/reset",
    "Máy của anh còn bảo hành không?",
  ],
];
const lines = [
  "# Dùng thử trợ lý của Vũ",
  "Dữ liệu giả. Chạy trực tiếp hàm xử lý Telegram, tắt API và thay mã ghi chú bằng ký hiệu ngắn.",
];
for (const [name, ...texts] of scenarios) {
  const db = empty();
  let i = 0;
  lines.push("## " + name);
  db.sales = validate(
    snapshot(
      ["AA12", "BB20"].map((orderCode, j) => ({
        clientDisplayName: "Minh",
        orderCode,
        totalAmount: 1000000,
        paidAmount: j ? 400000 : 800000,
        createdAt: new Date().toISOString(),
      })),
      Date.now(),
      [{ customerName: "Hà", status: "new" }],
    ),
  );
  for (const text of texts) {
    const answer = await telegramLife(db, { text }, ++i);
    lines.push(
      "**Vũ** " + text,
      "**Trợ lý** " +
        answer
          .replace(/[0-9a-f]{8}-[0-9a-f]{3}/g, "[mã]")
          .replaceAll("\n", "  \n"),
    );
  }
}
writeFileSync("specs/assistant/hoi-thoai-mau.md", lines.join("\n\n") + "\n");
