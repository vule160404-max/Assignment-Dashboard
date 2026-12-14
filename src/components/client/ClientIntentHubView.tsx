import {
  ArrowRightHairlineSvg,
  ArrowUpRightHairlineSvg,
  CircleVerifySvg,
  ManuscriptEssaySvg,
  PasscodeKeySvg,
  ScholarNibSvg,
  ShieldNonRepoSvg,
} from '../shared/AcademicIcons';
import { RevealOnScroll } from '../shared/RevealOnScroll';

interface ClientIntentHubViewProps {
  onSelectOrder: (serviceType?: string) => void;
  onSelectLookup: () => void;
  onSelectChecker: () => void;
}

export function ClientIntentHubView({
  onSelectOrder,
  onSelectLookup,
  onSelectChecker,
}: ClientIntentHubViewProps) {
  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-2 max-w-xl">
          <div className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[#12489B]">
            CỔNG DỊCH VỤ HỌC THUẬT · TRUY CẬP TRỰC TIẾP
          </div>
          <h2 className="text-2xl sm:text-4xl font-medium tracking-[-0.022em] text-[#0A162E]">
            Mọi thao tác trong{' '}
            <em className="italic text-[#12489B] hero-em-highlight">một điểm chạm</em>
          </h2>
        </div>
        <p className="text-sm text-[#586882] max-w-sm leading-relaxed">
          Chọn đúng nhu cầu để gửi đề bài, mở không gian theo dõi đơn hàng hoặc quét kiểm tra văn bản ngay.
        </p>
      </div>

      {/* 3 Oxford Sapphire Porcelain Bento Cards */}
      <RevealOnScroll>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
          {/* Card 1: Đặt bài mới */}
          <div className="motion-card-lift rounded-2xl bg-white border border-[#D5E2F6] hover:border-[#12489B] p-5 sm:p-6 flex flex-col justify-between gap-6 shadow-[0_6px_24px_rgba(11,37,89,0.04)]">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="w-10 h-10 rounded-xl bg-[#0B2559] text-white flex items-center justify-center shrink-0 shadow-[0_2px_0_#051230]">
                  <ManuscriptEssaySvg className="w-4 h-4" />
                </span>
                <span className="text-[11px] font-semibold text-[#12489B] border-b border-[#12489B]/40 pb-0.5">
                  Từ 299K · Báo giá 15p
                </span>
              </div>

              <div className="space-y-1.5">
                <h3 className="text-base font-semibold text-[#0A162E]">
                  Đặt viết bài mới đúng yêu cầu
                </h3>
                <p className="text-xs sm:text-[13px] text-[#586882] leading-relaxed">
                  Gửi đề bài nhận báo giá trong 15 phút. Tặng kèm báo cáo Turnitin sạch &amp; nguồn sách báo thật.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onSelectOrder()}
              className="pill-cta-primary w-full min-h-[42px] py-2.5 px-4 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span>Gửi đề bài ngay</span>
              <ArrowUpRightHairlineSvg className="w-3 h-3" />
            </button>
          </div>

          {/* Card 2: Tra cứu đơn */}
          <div className="motion-card-lift rounded-2xl bg-white border border-[#D5E2F6] hover:border-[#12489B] p-5 sm:p-6 flex flex-col justify-between gap-6 shadow-[0_6px_24px_rgba(11,37,89,0.04)]">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="w-10 h-10 rounded-xl bg-[#EBF2FE] text-[#0B2559] border border-[#C4D5F0] flex items-center justify-center shrink-0">
                  <PasscodeKeySvg className="w-4 h-4" />
                </span>
                <span className="text-[11px] font-medium text-[#586882]">
                  Theo dõi 24/7
                </span>
              </div>

              <div className="space-y-1.5">
                <h3 className="text-base font-semibold text-[#0A162E]">
                  Tra cứu tiến độ đơn hàng
                </h3>
                <p className="text-xs sm:text-[13px] text-[#586882] leading-relaxed">
                  Nhập mã đơn để xem tiến độ làm bài, đọc trước bản thảo và tải bài hoàn chỉnh về máy.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onSelectLookup}
              className="pill-cta-secondary w-full min-h-[42px] py-2.5 px-4 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span>Mở mã đơn hàng</span>
              <ArrowRightHairlineSvg className="w-3.5 h-3.5 text-[#12489B]" />
            </button>
          </div>

          {/* Card 3: Giảm AI & Đạo văn */}
          <div className="motion-card-lift rounded-2xl bg-white border border-[#D5E2F6] hover:border-[#12489B] p-5 sm:p-6 flex flex-col justify-between gap-6 shadow-[0_6px_24px_rgba(11,37,89,0.04)]">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="w-10 h-10 rounded-xl bg-[#EBF2FE] text-[#12489B] border border-[#C4D5F0] flex items-center justify-center shrink-0">
                  <ScholarNibSvg className="w-4 h-4" />
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0F766E]">
                  <CircleVerifySvg className="w-3.5 h-3.5 shrink-0" />
                  <span>Cứu gấp 12h - 24h</span>
                </span>
              </div>

              <div className="space-y-1.5">
                <h3 className="text-base font-semibold text-[#0A162E]">
                  Giảm tỷ lệ AI &amp; Turnitin
                </h3>
                <p className="text-xs sm:text-[13px] text-[#586882] leading-relaxed">
                  Biên tập thủ công câu chữ học thuật xuống dưới 10%, giữ nguyên luận điểm gốc.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onSelectOrder('Giảm tỷ lệ đạo văn & AI (Humanize)')}
              className="pill-cta-secondary w-full min-h-[42px] py-2.5 px-4 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span>Đặt chỉnh sửa AI ngay</span>
              <ArrowRightHairlineSvg className="w-3.5 h-3.5 text-[#12489B]" />
            </button>
          </div>
        </div>
      </RevealOnScroll>

      {/* Single-Row Free Checker Strip */}
      <RevealOnScroll delayMs={60}>
        <div className="rounded-2xl bg-white border border-[#C4D5F0] px-5 py-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-[0_4px_16px_rgba(11,37,89,0.04)]">
          <div className="flex items-start sm:items-center gap-3.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-[#EBF2FE] border border-[#C4D5F0] text-[#12489B] flex items-center justify-center shrink-0">
              <ShieldNonRepoSvg className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h3 className="text-sm font-semibold text-[#0A162E]">
                  Kiểm tra Đạo văn &amp; Văn phong AI chuẩn Turnitin
                </h3>
                <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#0F766E]">
                  <CircleVerifySvg className="w-3 h-3 shrink-0" />
                  <span>10.000đ / lượt · 2 báo cáo PDF</span>
                </span>
              </div>
              <p className="text-xs text-[#586882] mt-0.5">
                Tải file Word (.docx, .pdf) để quét toàn bài &amp; xuất 2 báo cáo PDF chuẩn Turnitin · Không lưu bài lên kho trường.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onSelectChecker}
            className="pill-cta-secondary shrink-0 min-h-[42px] px-4 py-2 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <span>Mở Check AI Turnitin</span>
            <ArrowRightHairlineSvg className="w-3.5 h-3.5 text-[#12489B]" />
          </button>
        </div>
      </RevealOnScroll>
    </div>
  );
}
