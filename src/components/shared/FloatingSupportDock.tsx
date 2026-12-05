import { useEffect, useState } from 'react';
import {
  ChevronUpHairlineSvg,
  ConciergeChatSvg,
  MessengerHairlineSvg,
} from './AcademicIcons';

const ZALO_URL = 'https://zalo.me/0916045202';
const MESSENGER_URL = 'https://www.facebook.com/messages/t/61596358456580';

export function FloatingSupportDock() {
  const [showScrollTop, setShowScrollTop] = useState(false);

  useEffect(() => {
    const handleScroll = () => {
      setShowScrollTop(window.scrollY > 360);
    };
    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <aside
      aria-label="Kênh tư vấn trực tuyến Concierge"
      className="fixed right-3.5 bottom-3.5 sm:right-5 sm:bottom-5 z-[90] select-none"
    >
      <div className="capsule-glass inline-flex items-center gap-1 p-1 rounded-full shadow-[0_12px_30px_rgba(11,37,89,0.12)]">
        {/* Polite Single Concierge Pill: Zalo 24/7 */}
        <a
          href={ZALO_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Tư vấn trực tiếp qua Zalo 0916045202"
          title="Tư vấn Zalo 24/7: 0916.045.202"
          className="pill-oxford-active min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[11.5px] font-semibold whitespace-nowrap"
        >
          <span
            aria-hidden="true"
            className="w-1.5 h-1.5 rounded-full bg-[#34D399] shadow-[0_0_0_2px_rgba(52,211,153,0.28)] shrink-0"
          />
          <ConciergeChatSvg className="w-3.5 h-3.5 text-[#93C5FD] shrink-0" />
          <span>Tư vấn Zalo</span>
        </a>

        {/* Secondary Messenger Action inside Unified Concierge Pill */}
        <a
          href={MESSENGER_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Nhắn tin qua Facebook Messenger"
          title="Nhắn tin Facebook Messenger"
          className="btn-press w-9 h-9 rounded-full bg-[#F4F8FE] hover:bg-[#EBF2FE] text-[#12489B] border border-[#DCE6F7] flex items-center justify-center shrink-0"
        >
          <MessengerHairlineSvg className="w-4 h-4" />
        </a>

        {showScrollTop && (
          <button
            type="button"
            onClick={scrollToTop}
            aria-label="Cuộn lên đầu trang"
            title="Lên đầu trang"
            className="btn-press w-9 h-9 rounded-full bg-[#F4F8FE] hover:bg-[#0B2559] text-[#0A162E] hover:text-white border border-[#DCE6F7] flex items-center justify-center shrink-0 cursor-pointer"
          >
            <ChevronUpHairlineSvg className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </aside>
  );
}
