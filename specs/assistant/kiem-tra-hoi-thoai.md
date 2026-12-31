# Kiểm tra trợ lý Telegram

Bản cục bộ dựa trên f37a146. Dữ liệu khách hàng, mã đơn và hạn bảo hành trong hội thoại đều là ví dụ. Không có thay đổi trên máy chủ.

- `node --import tsx scripts/replay-dialogues.ts` tạo lại [hội thoại mẫu](hoi-thoai-mau.md) bằng hàm xử lý của bot với kết nối AI tắt.
- `node --import tsx --test tests/dialogues.test.ts tests/orderLanguage.test.ts tests/telegramChat.test.ts tests/revenue.test.ts tests/assistant.test.ts` kiểm tra câu hỏi trong ảnh, ngữ cảnh, hủy xóa, ghi chú, tin chuyển tiếp, quyền truy cập, tiền thu một phần và trùng tên. API hội thoại được giả lập khi cần.
- `tests/orderLanguage.test.ts` có 23 câu gốc, mỗi câu được gửi dưới ba dạng. Kiểm tra cả độ dài và việc không gửi câu hỏi đơn hàng sang AI.
- `node --import tsx scripts/check-live-dialogue.mts` cần khóa dịch vụ ở môi trường chạy. Ba lượt thử dùng số liệu giả, không gửi tin Telegram. Chưa xác minh bằng API thật cho phiên bản này.

## Kết quả toàn dự án

TypeScript, build và git diff --check thành công. Kết quả kiểm thử toàn dự án bên dưới bao gồm cả những phần ngoài trợ lý.


Chín kiểm thử trong tests/assistantBoundaries.test.ts kiểm tra các câu hỏi riêng tư, yêu cầu gửi tin và mã xác thực trong tin, chú thích hoặc trích dẫn. Dùng API giả lập và kiểm tra số lần gọi bằng 0 trong các tình huống này.

16 kiểm thử ngày tháng trong tests/assistantDates.test.ts gồm tình huống qua giao thừa lúc 23h59 giờ Việt Nam, tên Mai, hạn sai, năm nhuận và đổi hạn bằng cả mã lẫn tin nhắn.

Đã thử lịch từ thứ Hai đến Chủ nhật, hai việc trùng ngữ cảnh và danh sách năm việc được chia thành hai lượt bằng câu “xem tiếp”.
Sáu kiểm thử trong tests/mixedContext.test.ts dùng API giả lập. Trước khi sửa có bốn lỗi gồm gửi lịch tới API khi bật AI và ba phản hồi xác nhận giả. Sau khi sửa, cả sáu đều đạt. Chưa kiểm chứng trên Telegram thật.
Kiểm thử HTTP cục bộ trong tests/webhookDialogue.test.ts xác minh chặn người lạ, nhóm và sai khóa trước khi đọc dữ liệu. Ghi thất bại cho phép thử lại. Ba tin khác thứ tự và các lần phát lại chỉ ghi ba lần. Giới hạn chống trùng là 1.024 mã cập nhật gần nhất.
Năm kiểm thử trong tests/responseStyle.test.ts chạy với phản hồi API giả lập. Bốn lỗi được tái hiện trước khi sửa gồm ngắt giữa câu, còn ký hiệu Markdown, ngắt sau số tiền và lặp dòng. Đã kiểm tra thêm giới hạn 320 ký tự với emoji và yêu cầu giải thích kỹ.
Ba kiểm thử trong tests/collectionRate.test.ts dùng hai đơn khác kỳ để kiểm tra số tiền còn thiếu, tỷ lệ thu và tháng không có doanh thu.
Kiểm thử thứ tư trong tests/collectionRate.test.ts mô phỏng năm lượt hỏi. Tỷ lệ tháng này 15%, tháng trước 30%, hôm qua 20%. Chuyển sang tổng doanh thu phải dừng trả tỷ lệ.
Bốn chuỗi năm lượt trong tests/metricContext.test.ts kiểm tra công nợ, tiền đã thu, công CTV và lãi sau công CTV khi đổi kỳ rồi chuyển sang tổng doanh thu.
tests/yesterdayAgenda.test.ts mô phỏng 00:02 ngày 01/01/2027 tại Việt Nam. Chuyển từ công nợ sang lịch, hỏi ngày mai, hôm qua rồi trở lại công nợ. Kiểm tra việc chưa xong ngày 31/12/2026.
tests/staleOrders.test.ts kiểm tra 4 truy vấn qua nửa đêm theo giờ Việt Nam và đọc lại công nợ từ bản đồng bộ mới.
tests/salesFreshness.test.ts tái hiện khoảng trễ 09:20 đến 15:54, cảnh báo khi dữ liệu từ 60 phút và kiểm tra số mới sau khi đồng bộ.
tests/dailyTools.test.ts chạy 452 lượt gồm 144 giờ hẹn, 240 hóa đơn, 60 báo giá và 8 câu kiểm tra bổ sung. Mẫu phản hồi trong tinh-nhanh.md.
ℹ tests 1068
ℹ pass 1068
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
