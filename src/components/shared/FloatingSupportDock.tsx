import { useEffect, useState } from 'react';
import { ChevronUpHairlineSvg } from './AcademicIcons';

const ZALO_URL = 'https://zalo.me/0916045202';
const MESSENGER_URL = 'https://www.facebook.com/messages/t/61596358456580';

function ZaloMarkSvg({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      <text
        x="14"
        y="17.8"
        textAnchor="middle"
        fill="currentColor"
        fontFamily="Be Vietnam Pro, system-ui, sans-serif"
        fontSize="10.2"
        fontWeight="800"
        letterSpacing="-0.04em"
      >
        Zalo
      </text>
    </svg>
  );
}

function MessengerSolidSvg({ className = 'w-[18px] h-[18px]' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 2C6.477 2 2 6.145 2 11.243c0 2.912 1.447 5.51 3.713 7.206V22l3.395-1.863c.907.252 1.87.388 2.892.388 5.523 0 10-4.145 10-9.243C22 6.145 17.523 2 12 2zm1.007 12.444l-2.548-2.718-4.97 2.718 5.467-5.803 2.61 2.718 4.908-2.718-5.467 5.803z" />
    </svg>
  );
}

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
      aria-label="Kênh tư vấn trực tuyến"
      className="flex fixed right-3 sm:right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] sm:bottom-5 z-[60] select-none"
    >
      <div className="bg-white/95 backdrop-blur-md border border-[#D5E2F6] rounded-full p-1.5 shadow-[0_10px_28px_rgba(11,37,89,0.12)] flex flex-col items-center gap-1.5">
        {/* Scroll To Top (only visible after scrolling down) */}
        {showScrollTop && (
          <>
            <button
              type="button"
              onClick={scrollToTop}
              aria-label="Cuộn lên đầu trang"
              title="Lên đầu trang"
              className="group relative btn-press w-10 h-10 rounded-full bg-[#F4F8FE] hover:bg-[#0B2559] text-[#0B2559] hover:text-white border border-[#DCE6F7] hover:border-[#0B2559] flex items-center justify-center cursor-pointer transition-colors"
            >
              <span className="pointer-events-none absolute right-full mr-3 whitespace-nowrap rounded-full bg-[#0B2559] px-3 py-1.5 text-[11.5px] font-semibold text-white shadow-[0_8px_20px_rgba(11,37,89,0.18)] opacity-0 translate-x-1.5 group-hover:opacity-100 group-hover:translate-x-0 transition-[opacity,transform] duration-200">
                Lên đầu trang
              </span>
              <ChevronUpHairlineSvg className="w-3.5 h-3.5" />
            </button>
            <span aria-hidden="true" className="w-5 h-px bg-[#DCE6F7]" />
          </>
        )}

        {/* Primary Zalo Support Button */}
        <a
          href={ZALO_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Tư vấn trực tiếp qua Zalo 0916045202"
          title="Tư vấn Zalo 24/7: 0916.045.202"
          className="group relative btn-press w-10 h-10 rounded-full bg-[#0068FF] hover:bg-[#0055D4] text-white shadow-[0_4px_12px_rgba(0,104,255,0.28)] flex items-center justify-center transition-colors"
        >
          <span className="pointer-events-none absolute right-full mr-3 whitespace-nowrap rounded-full bg-[#0B2559] px-3.5 py-1.5 text-[11.5px] font-semibold text-white shadow-[0_8px_20px_rgba(11,37,89,0.18)] opacity-0 translate-x-1.5 group-hover:opacity-100 group-hover:translate-x-0 transition-[opacity,transform] duration-200 flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-[#34D399]" />
            <span>Tư vấn Zalo · 0916.045.202</span>
          </span>
          <ZaloMarkSvg className="w-7 h-7" />
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#10B981] ring-2 ring-white"
          />
        </a>

        {/* Secondary Messenger Button */}
        <a
          href={MESSENGER_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Nhắn tin qua Facebook Messenger"
          title="Nhắn tin Facebook Messenger"
          className="group relative btn-press w-10 h-10 rounded-full bg-[#F4F8FE] hover:bg-[#0084FF] text-[#0084FF] hover:text-white border border-[#DCE6F7] hover:border-[#0084FF] flex items-center justify-center transition-colors"
        >
          <span className="pointer-events-none absolute right-full mr-3 whitespace-nowrap rounded-full bg-[#0B2559] px-3.5 py-1.5 text-[11.5px] font-semibold text-white shadow-[0_8px_20px_rgba(11,37,89,0.18)] opacity-0 translate-x-1.5 group-hover:opacity-100 group-hover:translate-x-0 transition-[opacity,transform] duration-200">
            Nhắn Facebook Messenger
          </span>
          <MessengerSolidSvg className="w-[18px] h-[18px]" />
        </a>
      </div>
    </aside>
  );
}
