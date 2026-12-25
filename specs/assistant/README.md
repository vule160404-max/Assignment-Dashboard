# Trợ lý tri thức trên AssignMart

Mở `/admin/assistant` với tài khoản chủ. Đường dẫn `/admin/dispatch-room` vẫn dùng được. Mở **Kết nối thư mục Obsidian** và chọn thư mục gốc có `07_AssignMart_Office`. Kiểm tra số lượng rồi bấm đồng bộ. Đồng bộ lại sau khi sửa Obsidian. Phần sửa từ trợ lý nằm trong kho riêng và không sửa file Markdown.

## Cấu hình trên máy chủ

1. Bật kho R2 riêng cho máy chủ. Không dùng bucket công khai. Trên máy phát triển khi chưa cấu hình R2, bản riêng nằm tại `~/.assignmart-private/assistant.json`. Không thêm file đó vào Git.
2. Dùng @Assign11_bot với TELEGRAM_BOT_TOKEN và TELEGRAM_CHAT_ID cá nhân. Lưu ASSISTANT_WEBHOOK_SECRET ngẫu nhiên 64 ký tự hex trên máy chủ. Không ghi khóa vào Git. Nếu đổi bot, đặt ASSISTANT_BOT_TOKEN và ASSISTANT_OWNER_ID.
3. Trợ lý dùng PERPLEXITY_API_KEY qua /v1/responses. Câu hỏi tự nhiên và tối đa 5 đoạn liên quan được gửi cho nhà cung cấp. Lệnh /tim và /viec chạy trực tiếp. Xác nhận thêm việc hoặc ghi chú bằng OK trong 10 phút ở cùng kênh. /viec liệt kê việc mở, /xong 1 đóng việc đầu tiên. Hạn ghi dạng chữ, chưa tự nhắc giờ.
4. Sau khi đưa phiên bản mới lên web, vào **Telegram riêng**, kiểm tra bot rồi đăng ký webhook. Gửi `/kho` trong chat riêng. Kiểm tra đúng số lượng trước khi viết.

## Dùng thử

- `/luu Logistics | Khi viết về vận tải biển, ghi rõ đơn vị TEU.`
- `/tim Logistics` để lấy mã. Thay `MÃ` dưới đây bằng mã nhận được.
- `/gan MÃ | Logistics` để giới hạn theo cụm chủ đề, `/bo MÃ` để trở lại tìm tự động.
- `/sua MÃ | Tiêu đề | Nội dung`, `/an MÃ`, `/da_an`, `/hien MÃ`, `/xem MÃ 2`.
- Tạo bài Logistics trong AI Writer. Kiểm tra tên ghi chú trên thanh trạng thái sau khi lập dàn ý. Tắt tự nạp nếu không muốn dùng kho cho bài đó.
