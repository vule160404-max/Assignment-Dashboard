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

## Quản lý cá nhân trên Telegram

Các lệnh quản trị kho cũ ở trên chỉ dành cho web. Trong chat riêng, chuyển tiếp tin hoặc gửi `Nhớ giúp anh ...`. `/tim từ khóa` tra cả ghi chú cá nhân và kho đã kết nối ở chế độ chỉ đọc. Không chia sẻ sang công cụ viết. `LIFE_AI_ENABLED` để trống cho phép đối thoại qua API khi không có kết quả tra cứu, `false` tắt AI, `true` cho phép gửi thêm tối đa 1100 ký tự kết quả liên quan. Lệnh và tin chuyển tiếp xử lý riêng. Ngữ cảnh 5 lượt trong kho riêng hết hiệu lực sau 30 phút không trò chuyện và dọn ở tin tiếp theo. Dùng /reset để xóa ngay.

- `/viec gọi lại Minh ngày mai`, `/lich` xem bảy ngày, `/doi mã 12/03/2027`, `/xong mã`.
- `Anh đang chờ Minh gửi hợp đồng` rồi hỏi `Anh đang chờ ai?` hoặc `/cho`.
- `/sotay` đếm theo nhóm, `/sotay Gia đình`, `/muctieu`, `/moi`.
- `/xem mã`, `/sua mã nội dung`, `/gan mã mã`, `/undo mã` dùng với ghi chú riêng.

Dùng khóa ngẫu nhiên LIFE_SYNC_KEY riêng tối thiểu 40 ký tự ở máy chủ và máy cá nhân. Sau khi triển khai, chạy `node --import tsx scripts/life-sync.ts --watch` trong phiên người dùng để đồng bộ 60 giây một lần. `--export` xuất JSON cá nhân ở thư mục người dùng. Quản lý file life-<mã>.md trong 08_Personal. Xóa qua /quen mã và OK. File đã xuất độc lập không tự xóa. /undo mã phục hồi phiên bản nội dung trước. Không dùng khóa Telegram làm khóa đồng bộ.

/ngay và /tuan xem ngay. /gio day 07:00 hoặc /gio week 19:00 để chọn giờ, thay giờ bằng off để tắt. Báo cáo chỉ gửi khi có dịch vụ gọi GET /api/assistant/report mỗi phút với Bearer CRON_SECRET riêng từ 32 ký tự. Giờ Việt Nam, báo cáo tuần vào Chủ nhật. Chưa cấu hình lịch chạy mặc định.
