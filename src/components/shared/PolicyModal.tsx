import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Award,
  FileText,
  Lock,
  RotateCcw,
  Scale,
  X,
} from 'lucide-react';

export type PolicyTabKey = 'terms' | 'commitment' | 'refund' | 'privacy';

interface PolicyModalProps {
  initialTab: PolicyTabKey | null;
  onClose: () => void;
}

const TABS: {
  key: PolicyTabKey;
  label: string;
  shortDesc: string;
  icon: typeof FileText;
}[] = [
  {
    key: 'terms',
    label: 'Điều khoản Dịch vụ',
    shortDesc: 'Phạm vi hợp pháp & hợp đồng',
    icon: FileText,
  },
  {
    key: 'commitment',
    label: 'Cam kết & Bảo hành',
    shortDesc: 'Chuẩn chất lượng & 72h nghiệm thu',
    icon: Award,
  },
  {
    key: 'refund',
    label: 'Chính sách Hoàn trả',
    shortDesc: 'Đặt cọc, đối soát & miễn trừ',
    icon: RotateCcw,
  },
  {
    key: 'privacy',
    label: 'Bảo mật Dữ liệu',
    shortDesc: 'Tuân thủ Nghị định 13/2023/NĐ-CP',
    icon: Lock,
  },
];

export function PolicyModal({ initialTab, onClose }: PolicyModalProps) {
  const [activeTab, setActiveTab] = useState<PolicyTabKey>(
    initialTab || 'terms'
  );

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    if (!initialTab) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [initialTab, onClose]);

  if (!initialTab || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Chính sách pháp lý và điều khoản dịch vụ AssignMart"
      className="modal-backdrop fixed inset-0 z-[118] bg-[#071636]/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="modal-panel w-full max-w-4xl h-[min(680px,90vh)] bg-white rounded-3xl border border-[#DCE5FA] shadow-2xl overflow-hidden flex flex-col"
      >
        {/* Header */}
        <div className="px-6 py-4 bg-[#0B2559] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-sky-400/20 border border-sky-300/30 text-sky-300 flex items-center justify-center shrink-0">
              <Scale className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className="text-[10.5px] uppercase tracking-wider text-sky-200/85 font-semibold">
                AssignMart · Khung Pháp Lý &amp; Quy Chế Dịch Vụ
              </div>
              <h2 className="text-base font-bold truncate">
                {TABS.find((t) => t.key === activeTab)?.label}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-white/75 hover:text-white hover:bg-white/10 shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Fixed-size 2-Column Layout: Left Sidebar + Right Scrollable Legal Text */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row">
          <aside className="w-full md:w-60 shrink-0 border-b md:border-b-0 md:border-r border-[#E5ECF9] bg-[#F8FAFF] p-2.5 md:p-3 flex md:flex-col gap-1.5 overflow-x-auto md:overflow-visible">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  className={`flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl text-left transition-colors shrink-0 md:w-full cursor-pointer ${
                    active
                      ? 'bg-[#EEF4FF] text-[#1D4ED8] md:shadow-[inset_3px_0_0_0_#1D4ED8]'
                      : 'text-[#36415C] hover:bg-white hover:text-[#0B2559]'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      active ? 'text-[#1D4ED8]' : 'text-slate-400'
                    }`}
                  />
                  <span className="min-w-0">
                    <span className="block text-xs font-bold whitespace-nowrap md:whitespace-normal">
                      {tab.label}
                    </span>
                    <span className="hidden md:block text-[10.5px] font-normal text-slate-500 mt-0.5 leading-snug">
                      {tab.shortDesc}
                    </span>
                  </span>
                </button>
              );
            })}
          </aside>

          <div className="flex-1 min-w-0 p-5 sm:p-7 overflow-y-auto space-y-5 text-xs sm:text-[13.2px] text-slate-700 leading-[1.68]">
            {activeTab === 'terms' && (
              <>
                <div className="rounded-2xl bg-amber-50/80 border border-amber-200/90 p-4 text-xs text-amber-950">
                  <strong>Hiệu lực hợp đồng điện tử (Luật Giao dịch điện tử 2023):</strong>{' '}
                  Bằng việc gửi phiếu yêu cầu, xác nhận báo giá qua Zalo/Chat hệ thống, nạp Ví dịch vụ hoặc chuyển khoản đặt cọc tại <strong>AssignMart (assignmart.forum)</strong>, Khách hàng xác nhận đã đọc kỹ, hiểu rõ và đồng ý ràng buộc pháp lý không hủy ngang với toàn bộ quy định tại văn bản này.
                </div>

                <section className="space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    1. Bản chất Pháp lý của Dịch vụ &amp; Giới hạn Mục đích Sử dụng Hợp pháp
                  </h3>
                  <ul className="list-disc pl-5 space-y-1.5">
                    <li>
                      AssignMart là nền tảng cung cấp <strong>dịch vụ tư vấn học thuật, hướng dẫn phương pháp nghiên cứu, xử lý và giải thích dữ liệu thống kê, biên soạn tài liệu tham khảo mẫu (Model Reference Paper &amp; Study Outline), hiệu đính ngôn ngữ học thuật (Proofreading/Editing) và công cụ rà soát trùng lặp kỹ thuật</strong> theo Bộ luật Dân sự 2015 và Luật Thương mại 2005.
                    </li>
                    <li>
                      <strong>Quy định tuân thủ pháp luật giáo dục Việt Nam:</strong> Mọi bản thảo, đề cương, tệp phân tích dữ liệu và tài liệu do AssignMart bàn giao chỉ được cung cấp với tư cách là <strong>tài liệu tham khảo mẫu, khung gợi ý lập luận và học liệu hướng dẫn cá nhân</strong> để Khách hàng tự nghiên cứu, tiếp thu kiến thức và tự hoàn thiện bài làm của chính mình.
                    </li>
                    <li>
                      <strong>Nghiêm cấm sử dụng sai mục đích:</strong> AssignMart không cung cấp dịch vụ thi hộ, không đại diện thực hiện nghĩa vụ khảo thí và <strong>nghiêm cấm Khách hàng nộp nguyên văn (verbatim submission) tài liệu tham khảo mẫu dưới danh nghĩa tác phẩm tự làm</strong> trái với quy chế liêm chính học thuật của cơ sở đào tạo hoặc Điều 14 Nghị định 04/2021/NĐ-CP (sửa đổi, bổ sung bởi Nghị định 127/2021/NĐ-CP). Khách hàng chịu <strong>100% trách nhiệm pháp lý và học vụ độc lập</strong> đối với mọi hành vi sử dụng tài liệu sau thời điểm bàn giao.
                    </li>
                  </ul>
                </section>

                <section className="space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    2. Chốt Phạm vi Công việc (&ldquo;Scope Freeze&rdquo;) &amp; Yêu cầu Phát sinh
                  </h3>
                  <ul className="list-disc pl-5 space-y-1.5">
                    <li>
                      Phạm vi chuyên môn của mỗi đơn hàng được <strong>khóa cố định (Scope Freeze)</strong> dựa trên đề bài, Marking Rubric, số lượng từ, chuẩn trích dẫn và bộ dữ liệu mà Khách hàng đã gửi <strong>trước hoặc tại thời điểm đặt cọc</strong>.
                    </li>
                    <li>
                      Khách hàng có nghĩa vụ cung cấp đầy đủ, chính xác 100% tài liệu bắt buộc ngay từ đầu. Trường hợp Khách hàng không đính kèm hướng dẫn riêng, chuyên viên có toàn quyền áp dụng chuẩn mực học thuật phổ quát phù hợp nhất với đề bài và việc này không bị xem là sai sót dịch vụ.
                    </li>
                    <li>
                      Mọi yêu cầu đưa thêm sau thời điểm đặt cọc (thay đổi đề tài, gửi thêm slide/tài liệu giảng viên mới, đổi mô hình định lượng, tăng số từ, rút ngắn thời hạn giao) được tính là <strong>phụ lục phát sinh ngoài hợp đồng gốc</strong>; AssignMart có quyền từ chối thực hiện hoặc thông báo phụ phí và gia hạn thời hạn bàn giao tương ứng.
                    </li>
                  </ul>
                </section>

                <section className="space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    3. Quy chế Đặt cọc (Điều 328 BLDS 2015), Tất toán &amp; Ví Dịch vụ
                  </h3>
                  <ul className="list-disc pl-5 space-y-1.5">
                    <li>
                      Khoản thanh toán đợt đầu là <strong>Tiền đặt cọc bảo đảm giao kết và thực hiện hợp đồng</strong> nhằm khóa lịch nhân sự chuyên môn và chi trả chi phí nghiên cứu khởi tạo.
                    </li>
                    <li>
                      Khi sản phẩm hoàn thành, Khách hàng được kiểm tra bản xem trước trên Cổng đơn hàng và có nghĩa vụ <strong>tất toán đủ 100% phí dịch vụ còn lại</strong> trước khi mở khóa tải tệp gốc. Trước khi tất toán đủ 100%, toàn bộ quyền sở hữu trí tuệ đối với bản thảo thuộc về AssignMart; nghiêm cấm sao chép, chụp màn hình hoặc sử dụng trái phép bản xem trước.
                    </li>
                    <li>
                      Số dư nạp vào <strong>Ví dịch vụ AssignMart</strong> qua VietQR (<code>NAPxxxxxx</code>) là tín dụng tiêu dùng nội bộ trên hệ thống (dùng cho công cụ Check AI &amp; Trùng lặp và các tiện ích số), không phải tiền gửi, không tính lãi và <strong>không quy đổi ngược ra tiền mặt</strong>.
                    </li>
                  </ul>
                </section>

                <section className="space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    4. Giới hạn Trách nhiệm Bồi hoàn Tối đa (Liability Cap)
                  </h3>
                  <ul className="list-disc pl-5 space-y-1.5">
                    <li>
                      Trong mọi trường hợp và dưới bất kỳ căn cứ khiếu nại nào, <strong>tổng trách nhiệm tài chính tối đa của AssignMart đối với Khách hàng tuyệt đối không vượt quá tổng số tiền thực tế Khách hàng đã thanh toán cho riêng đơn hàng hoặc lượt dịch vụ trực tiếp phát sinh tranh chấp đó</strong>.
                    </li>
                    <li>
                      AssignMart được <strong>miễn trừ hoàn toàn trách nhiệm</strong> đối với mọi thiệt hại gián tiếp, hệ quả điểm số tổng kết môn, học phí học lại, học bổng, tiến độ xét tốt nghiệp, thị thực du học hoặc các sự kiện bất khả kháng (sự cố đường truyền viễn thông quốc tế, gián đoạn cổng LMS của trường, thiên tai, thay đổi chính sách đột xuất của bên thứ ba).
                    </li>
                  </ul>
                </section>

                <section className="space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    5. Chứng cứ Điện tử, Bảo mật Tranh chấp &amp; Luật Điều chỉnh
                  </h3>
                  <ul className="list-disc pl-5 space-y-1.5">
                    <li>
                      <strong>Giá trị chứng cứ gốc:</strong> Nhật ký máy chủ (System Logs), dấu thời gian tải tệp trên hạ tầng Cloudflare R2, lịch sử trao đổi trên Cổng đơn hàng/Zalo chính thức và dữ liệu đối soát ngân hàng là <strong>chứng cứ điện tử hợp lệ và có giá trị xác thực ưu tiên cao nhất</strong> khi giải quyết mọi khiếu nại.
                    </li>
                    <li>
                      <strong>Nghĩa vụ thiện chí &amp; bảo mật quá trình đối soát:</strong> Mọi vướng mắc phải được thông báo trước tiên qua kênh hỗ trợ chính thức để hai bên thương lượng trong vòng <strong>15 ngày</strong> theo pháp luật Việt Nam. Trường hợp Khách hàng có hành vi đe dọa, gian lận biên lai, đòi hoàn tiền trái quy chế sau khi đã tải tệp, hoặc đăng tải thông tin một chiều/sai sự thật gây tổn hại uy tín thương mại của AssignMart, AssignMart có quyền <strong>đơn phương chấm dứt toàn bộ nghĩa vụ bảo hành/hỗ trợ, khóa quyền truy cập tài khoản/mã đơn</strong> và bảo lưu quyền yêu cầu bồi thường thiệt hại theo Điều 592 Bộ luật Dân sự 2015.
                    </li>
                  </ul>
                </section>
              </>
            )}

            {activeTab === 'commitment' && (
              <>
                <div className="rounded-2xl bg-blue-50/80 border border-blue-200/80 p-4 text-xs text-[#0B2559]">
                  <strong>Tiêu chuẩn kiểm soát chất lượng:</strong> AssignMart cam kết tính nguyên bản của tài liệu tham khảo mẫu, nguồn trích dẫn học thuật xác thực và cơ chế bảo hành hiệu đính rõ ràng theo đúng phạm vi Rubric đã chốt.
                </div>

                <section className="space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    1. Cam kết Chuyên môn &amp; Kiểm soát Trùng lặp / Văn phong AI
                  </h3>
                  <ul className="list-disc pl-5 space-y-1.5">
                    <li>
                      <strong>Biên soạn mới độc bản:</strong> Tài liệu hướng dẫn và bản thảo tham khảo được biên soạn mới theo từng đơn hàng bởi chuyên viên/Thạc sĩ đúng lĩnh vực, không tái sử dụng bài của khách hàng khác.
                    </li>
                    <li>
                      <strong>Nguồn học liệu xác thực:</strong> Danh mục tài liệu tham khảo (APA 7th, Harvard, IEEE, OSCOLA, Vancouver...) được trích xuất từ tạp chí, sách chuyên khảo và báo cáo có thật, có thể kiểm chứng.
                    </li>
                    <li>
                      <strong>Rà soát kỹ thuật không lưu kho:</strong> Trước khi bàn giao, sản phẩm được đối chiếu trùng lặp nguồn mở và kiểm tra chỉ số văn phong AI ở chế độ riêng tư không lưu vào kho bài nộp của trường.
                    </li>
                  </ul>
                </section>

                <section className="space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    2. Quy định Pháp lý về &ldquo;Thang Điểm Tham Chiếu&rdquo; của Gói Dịch vụ
                  </h3>
                  <ul className="list-disc pl-5 space-y-1.5">
                    <li>
                      Các khung gói dịch vụ trên website (<em>Standard 65%–74%</em>, <em>Premium 75%–84%</em>, <em>Ultra Premium 85%+</em>) là <strong>thước đo độ sâu học thuật tham chiếu theo chuẩn Marking Rubric quốc tế</strong> nhằm phân định cấp độ chuyên gia, mật độ tài liệu học thuật phê phán và mức độ chi tiết của bản thảo mẫu.
                    </li>
                    <li>
                      Do sản phẩm chỉ dùng làm tài liệu tham khảo và kết quả chấm điểm thực tế tại cơ sở đào tạo phụ thuộc vào nhiều biến số ngoài phạm vi kiểm soát của AssignMart (quá trình tự biên tập của sinh viên, chuyên cần, bài thuyết trình/vấn đáp, tiêu chí chấm chủ quan của từng giảng viên), các khung tham chiếu này <strong>không phải là lời hứa bao đậu hay cam kết bảo lãnh điểm số hành chính</strong>.
                    </li>
                  </ul>
                </section>

                <section className="space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    3. Quy chế Bảo hành Hiệu đính &amp; Nghiệm thu Mặc định sau 72 Giờ
                  </h3>
                  <ul className="list-disc pl-5 space-y-1.5">
                    <li>
                      Khách hàng được hỗ trợ <strong>hiệu đính miễn phí</strong> đối với các điểm chưa sát với <strong>Đề bài &amp; Rubric chốt ban đầu</strong> (01 lượt hiệu đính chuẩn cho gói <em>Standard</em>; hỗ trợ hiệu đính linh hoạt trong phạm vi gốc cho gói <em>Premium</em> và <em>Ultra Premium</em>).
                    </li>
                    <li>
                      <strong>Cửa sổ nghiệm thu 72 giờ (Deemed Acceptance):</strong> Khách hàng có trách nhiệm kiểm tra sản phẩm và gửi yêu cầu hiệu đính chi tiết ngay trên Cổng đơn hàng trong vòng <strong>72 giờ (03 ngày)</strong> kể từ thời điểm hệ thống ghi nhận bàn giao bản hoàn chỉnh. Sau 72 giờ mà không phát sinh yêu cầu hiệu đính hợp lệ, sản phẩm được xem là <strong>đã được Khách hàng nghiệm thu hoàn tất 100% về mặt chất lượng</strong>.
                    </li>
                    <li>
                      Đối với đơn hàng dài hạn chia theo nhiều mốc/chương (Đề cương → Chương 1, 2, 3...): mốc/chương nào Khách hàng hoặc người hướng dẫn đã xác nhận thông qua để triển khai bước kế tiếp được xem là đã nghiệm thu dứt điểm mốc đó; việc yêu cầu đổi hướng/viết lại mốc cũ đã duyệt sẽ tính phí như công việc phát sinh mới.
                    </li>
                  </ul>
                </section>

                <section className="space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    4. Quy định về Sai số Giữa Các Phần mềm Kiểm tra AI / Trùng lặp
                  </h3>
                  <ul className="list-disc pl-5 space-y-1.5">
                    <li>
                      Các thuật toán nhận diện văn phong AI là mô hình ước lượng xác suất (không phải bằng chứng tuyệt đối) và có thể dao động khác nhau giữa các công cụ bên thứ ba (Turnitin, GPTZero, Originality, Copyleaks...) cũng như giữa các thời điểm cập nhật phiên bản.
                    </li>
                    <li>
                      AssignMart chỉ căn cứ trên chuẩn báo cáo kỹ thuật đi kèm lúc bàn giao. Trường hợp trong thời hạn bảo hành 72 giờ, Khách hàng cung cấp báo cáo xuất trực tiếp từ trường trên bản gốc chưa tự ý chỉnh sửa có chỉ số vượt mức thỏa thuận, biện pháp bảo hành duy nhất và tối ưu là AssignMart <strong>biên tập, hiệu đính lại thủ công miễn phí</strong> các đoạn văn đó về ngưỡng an toàn.
                    </li>
                  </ul>
                </section>
              </>
            )}

            {activeTab === 'refund' && (
              <>
                <div className="rounded-2xl bg-slate-50 border border-slate-200/90 p-4 text-xs text-slate-800">
                  <strong>Nguyên tắc đối soát:</strong> Vì dịch vụ tư vấn và biên soạn tài liệu mẫu theo yêu cầu riêng tiêu tốn trực tiếp thời gian chất xám của nhân sự chuyên môn ngay từ lúc nhận đơn, AssignMart áp dụng <strong>nguyên tắc ưu tiên hiệu đính khắc phục trước</strong> và chỉ hoàn trả theo đúng các điều kiện định lượng dưới đây.
                </div>

                <section className="space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    1. Các Trường hợp Hoàn trả 100% (Giới hạn trong 03 trường hợp)
                  </h3>
                  <ul className="list-disc pl-5 space-y-1.5">
                    <li>
                      <strong>(a) Từ chối trước khi triển khai:</strong> AssignMart chủ động thông báo không bố trí được chuyên viên phù hợp sau khi Khách hàng đã đặt cọc và chưa bàn giao bất kỳ dàn ý hay bản thảo nào.
                    </li>
                    <li>
                      <strong>(b) Chuyển khoản nhầm / trùng giao dịch:</strong> Khách hàng chuyển thừa hoặc chuyển đúp hai lần cho cùng một mã thanh toán (hoàn lại đúng phần tiền dôi dư sau khi ngân hàng của AssignMart ghi có thực tế).
                    </li>
                    <li>
                      <strong>(c) Không giao bài quá hạn chốt cuối cùng:</strong> AssignMart không bàn giao sản phẩm sau thời điểm deadline đã cam kết dẫn đến mất hoàn toàn khả năng tham khảo, <em>ngoại trừ</em> trường hợp chậm trễ do Khách hàng gửi thiếu dữ liệu, thay đổi đề, chậm duyệt dàn ý hoặc phản hồi tin nhắn chậm làm gián đoạn tiến độ.
                    </li>
                  </ul>
                </section>

                <section className="space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    2. Chính sách Xét Hỗ trợ Khấu trừ / Hoàn phí Một phần (10% – 50%)
                  </h3>
                  <p>
                    Trường hợp tài liệu bàn giao có sai lệch chuyên môn trọng yếu so với Rubric gốc mà không thể khắc phục qua hiệu đính, bộ phận Kiểm soát Chất lượng (QA) sẽ xem xét mức hỗ trợ từ <strong>10% đến tối đa 50%</strong> phí của phần nội dung bị ảnh hưởng (ưu tiên cấp dưới dạng <strong>Tín dụng Ví dịch vụ / Voucher khấu trừ đơn sau</strong> hoặc chuyển khoản theo kết luận QA) khi Khách hàng đáp ứng <strong>đồng thời đủ 05 điều kiện bắt buộc</strong>:
                  </p>
                  <ol className="list-decimal pl-5 space-y-1.5">
                    <li>Đã cung cấp đầy đủ 100% đề bài, Rubric, tài liệu bắt buộc ngay từ thời điểm chốt đơn và không thay đổi yêu cầu giữa chừng;</li>
                    <li>Chưa tự ý thêm bớt, chèn đoạn văn AI hoặc cắt ghép làm biến dạng cấu trúc lập luận của bản thảo gốc do AssignMart cung cấp;</li>
                    <li>Đã gửi yêu cầu hiệu đính trong thời hạn 72 giờ để AssignMart thực hiện quyền khắc phục chuyên môn trước;</li>
                    <li>Cung cấp <strong>minh chứng gốc nguyên vẹn, không cắt ghép</strong> (video quay trực tiếp màn hình mở cổng LMS của trường hoặc tệp phiếu chấm Rubric chính thức của giảng viên chỉ rõ lỗi học thuật thuộc phạm vi đề gốc) trong vòng <strong>05 ngày</strong> kể từ ngày công bố kết quả và <strong>không quá 30 ngày</strong> kể từ ngày bàn giao;</li>
                    <li>Đơn hàng không thuộc nhóm <strong>Đơn gấp (thời gian thực hiện dưới 48 giờ)</strong> hoặc đơn chỉ đặt hỗ trợ một phần lẻ trong bài tập nhóm/dự án lớn.</li>
                  </ol>
                </section>

                <section className="space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    3. Các Trường hợp Không Áp dụng Hoàn tiền (0% Hoàn trả)
                  </h3>
                  <ul className="list-disc pl-5 space-y-1.5">
                    <li>
                      <strong>Khách hàng đơn phương hủy đơn:</strong> Khách hàng tự ý hủy đơn, đổi môn, bảo lưu/nghỉ học hoặc không còn nhu cầu sau khi đơn hàng đã được đặt cọc và phân bổ nhân sự triển khai (khoản đặt cọc thuộc về AssignMart theo Điều 328 Bộ luật Dân sự 2015 để bù đắp chi phí khóa lịch và nghiên cứu đã phát sinh).
                    </li>
                    <li>
                      <strong>Đã tải tệp hoàn chỉnh hoặc hết hạn 72 giờ nghiệm thu:</strong> Khách hàng đã tất toán, mở khóa tải xuống tệp hoàn chỉnh (Final File) hoặc quá 72 giờ kể từ khi bàn giao mà không gửi phản hồi lỗi kỹ thuật hợp lệ.
                    </li>
                    <li>
                      <strong>Lỗi thông tin từ phía Khách hàng:</strong> Cung cấp sai/thiếu đề bài, gửi nhầm bộ số liệu, giấu thông tin hướng dẫn bắt buộc của giảng viên hoặc chậm phản hồi tin nhắn làm trễ tiến độ.
                    </li>
                    <li>
                      <strong>Đánh giá cảm tính cá nhân:</strong> Các lý do chủ quan (&ldquo;cảm thấy chưa hợp văn phong cá nhân&rdquo;, &ldquo;muốn viết lại theo ý tưởng mới&rdquo;) trong khi bản thảo đã bám sát đầy đủ các tiêu chí khách quan của đề bài và Rubric gốc.
                    </li>
                    <li>
                      <strong>Yếu tố ngoài phạm vi tài liệu mẫu:</strong> Điểm số bị trừ do quá trình vấn đáp/thuyết trình của cá nhân, điểm thành viên khác trong nhóm, nộp trễ trên cổng trường, tự ý sửa bài trước khi nộp hoặc sử dụng tài liệu sai mục đích tham khảo quy định tại Mục 1 Điều khoản Dịch vụ.
                    </li>
                    <li>
                      <strong>Số dư Ví dịch vụ &amp; Lượt quét đã sử dụng:</strong> Các lượt Check AI / Trùng lặp đã thực thi thành công trên hệ thống và số dư đã nạp vào Ví dịch vụ không thuộc diện hoàn trả tiền mặt.
                    </li>
                  </ul>
                </section>

                <section className="space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    4. Quy trình Tiếp nhận Đối soát &amp; Quyết định Thẩm định
                  </h3>
                  <p>
                    Yêu cầu đối soát gửi kèm <strong>Mã đơn hàng</strong> và hồ sơ minh chứng gốc qua Zalo chính thức <strong>0916.045.202</strong>. Bộ phận QA của AssignMart tiến hành đối chiếu độc lập giữa Đề bài gốc, Bản thảo trên R2 và Nhật ký hệ thống trong <strong>03 – 05 ngày làm việc</strong>. Biên bản thẩm định chuyên môn của QA dựa trên Rubric gốc là căn cứ giải quyết cuối cùng; khoản hoàn được duyệt (nếu có) sẽ tất toán trong <strong>03 – 07 ngày làm việc</strong> tiếp theo.
                  </p>
                </section>
              </>
            )}

            {activeTab === 'privacy' && (
              <>
                <div className="rounded-2xl bg-emerald-50/80 border border-emerald-200/80 p-4 text-xs text-emerald-950">
                  <strong>Tuân thủ Nghị định 13/2023/NĐ-CP về Bảo vệ dữ liệu cá nhân:</strong>{' '}
                  AssignMart áp dụng nguyên tắc thu thập tối thiểu, ẩn danh hai chiều và tuyệt đối không chia sẻ dữ liệu khách hàng cho bất kỳ bên thứ ba thương mại hay cơ sở đào tạo nào.
                </div>

                <section className="space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    1. Phạm vi Dữ liệu Thu thập &amp; Khuyến nghị Ẩn danh Chủ động
                  </h3>
                  <ul className="list-disc pl-5 space-y-1.5">
                    <li>
                      AssignMart chỉ ghi nhận các thông tin tối thiểu do Khách hàng tự nguyện cung cấp để phục vụ liên lạc và thực hiện đơn hàng: địa chỉ Email / số Zalo liên hệ, yêu cầu chuyên môn và tệp đề bài đính kèm.
                    </li>
                    <li>
                      Khách hàng hoàn toàn có thể sử dụng biệt danh khi giao dịch và được <strong>khuyến nghị chủ động che/xóa họ tên thật, mã số sinh viên trên tệp đề bài</strong> trước khi tải lên hệ thống.
                    </li>
                  </ul>
                </section>

                <section className="space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    2. Cơ chế Tường lửa Ẩn danh Hai chiều &amp; Mã đơn Passcode
                  </h3>
                  <ul className="list-disc pl-5 space-y-1.5">
                    <li>
                      Thông tin liên hệ của Khách hàng được phân tách độc lập khỏi bộ phận chuyên môn; người biên soạn chỉ tiếp nhận <strong>Mã đơn hàng (<code>ASG-YYYY-XXX</code>)</strong> cùng nội dung học thuật thuần túy.
                    </li>
                    <li>
                      Cổng tra cứu tiến độ vận hành qua cơ chế khóa Passcode riêng biệt, ngăn chặn hoàn toàn việc dò tìm hoặc liệt kê danh sách đơn hàng từ bên ngoài.
                    </li>
                  </ul>
                </section>

                <section className="space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    3. Bảo mật Lưu trữ Đám mây, Công cụ Kiểm tra &amp; Thanh toán
                  </h3>
                  <ul className="list-disc pl-5 space-y-1.5">
                    <li>
                      Tệp tài liệu đơn hàng được lưu trữ mã hóa trên hạ tầng đám mây Cloudflare R2 với đường dẫn ký xác thực tạm thời; AssignMart cam kết <strong>không công bố, không bán lại và không đưa tài liệu đặt riêng của Khách hàng vào thư viện công khai</strong>.
                    </li>
                    <li>
                      Văn bản kiểm tra trên công cụ Check AI &amp; Trùng lặp được xử lý ở chế độ riêng tư, <strong>không lưu vào kho đối chiếu của các trường đại học</strong>.
                    </li>
                    <li>
                      Mọi giao dịch thanh toán thực hiện qua chuyển khoản VietQR ngân hàng; AssignMart không thu thập hay lưu giữ thông tin thẻ thanh toán hoặc mật khẩu ngân hàng của Khách hàng.
                    </li>
                  </ul>
                </section>

                <section className="space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    4. Quyền Xóa Dữ liệu, Trách nhiệm Tự Bảo mật &amp; Ngoại lệ Luật định
                  </h3>
                  <ul className="list-disc pl-5 space-y-1.5">
                    <li>
                      Sau khi đơn hàng đã tất toán và hoàn tất thời hạn nghiệm thu, Khách hàng có quyền yêu cầu AssignMart xóa vĩnh viễn toàn bộ tệp đề bài và bản thảo khỏi hệ thống lưu trữ.
                    </li>
                    <li>
                      <strong>Trách nhiệm tự bảo mật của Khách hàng:</strong> Khách hàng có nghĩa vụ tự giữ kín Mã đơn Passcode và thông tin đăng nhập tài khoản cá nhân. AssignMart được miễn trừ mọi trách nhiệm nếu dữ liệu đơn hàng bị truy cập do Khách hàng tự tiết lộ Mã đơn, dùng chung thiết bị không đăng xuất hoặc bị mã độc trên thiết bị cá nhân của Khách hàng.
                    </li>
                    <li>
                      AssignMart chỉ cung cấp thông tin giao dịch trong trường hợp bắt buộc theo yêu cầu bằng văn bản hợp pháp của cơ quan nhà nước có thẩm quyền theo pháp luật Việt Nam.
                    </li>
                  </ul>
                </section>
              </>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 bg-[#F4F8FE] border-t border-[#D5E2F6] flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <span className="text-[#475874]">
            Hiệu lực áp dụng: 2026 · Pháp luật điều chỉnh: CHXHCN Việt Nam · Zalo hỗ trợ: 0916.045.202
          </span>
          <button
            type="button"
            onClick={onClose}
            className="btn-oxford px-4 py-1.5 rounded-full text-xs font-bold cursor-pointer"
          >
            Đã đọc, Hiểu rõ &amp; Đóng
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
