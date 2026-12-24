export function buildPrompt(context = '') {
  const base = `Đọc toàn bộ kết quả SPSS và bảng hỏi tôi gửi kèm. Hãy dùng Python tạo dữ liệu MÔ PHỎNG ở cấp từng phiếu để thử phân tích. Từ bảng tổng hợp không thể khôi phục duy nhất từng câu trả lời gốc. Không trình bày dữ liệu này như bằng chứng khảo sát thực tế.

1. Ghi nguồn theo tên tệp, trang hoặc tên bảng. Xác định cỡ mẫu, N hợp lệ từng phân tích, biến, nhãn, miền giá trị, câu đảo chiều, mã thiếu và cách tính điểm. Nếu thiếu cỡ mẫu, danh sách biến hoặc thang đo cần thiết hay có mâu thuẫn quan trọng, hỏi gộp một lần trước khi tạo. Nếu đủ thì làm ngay.
2. Tạo mẫu với seed cố định. Dùng phân bố và tương quan có căn cứ trong tài liệu. Ghi rõ giả định, không suy diễn quan hệ giữa các biến chỉ từ tần suất riêng. Không ép kết quả có ý nghĩa thống kê.
3. Xuất Du_lieu_mo_phong.xlsx gồm ba trang tính
- Mo_phong gồm một dòng mỗi phiếu, ID giả lập SIM_0001 trở đi, một cột mỗi biến với mã số đúng thang đo. Không tạo thông tin định danh thật.
- Tu_dien ghi mã, nhãn, cách mã hóa, nguồn, giả định, phương pháp, seed và cảnh báo MÔ PHỎNG.
- Doi_chieu ghi nguồn, chỉ tiêu báo cáo, kết quả tính lại từ file, sai lệch và giới hạn. Kiểm tra số dòng, giá trị thiếu, phạm vi, tần suất, trung bình, độ lệch chuẩn và các phân tích có đủ thông tin như Cronbach’s alpha, EFA, tương quan, hồi quy. Nêu rõ mục nào chưa kiểm chứng và lý do.
4. Mở lại tệp để kiểm tra trước khi gửi liên kết tải Excel và tóm tắt sai lệch chính. Nếu không thể thực thi hoặc đính kèm tệp, nói rõ và cung cấp mã Python hoàn chỉnh để tạo và kiểm tra tệp. Không bịa kết quả hoặc đường dẫn.`;
  return context.trim() ? `${base}\n\nYêu cầu riêng của đề tài\n${context.trim()}` : base;
}
