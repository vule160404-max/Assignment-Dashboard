import type { User } from 'firebase/auth';
import type { UserProfile } from '../../types/domain';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { normalizeOrderCode } from '../../lib/utils';
import {
  ArrowUpRightHairlineSvg,
  CloseXHairlineSvg,
  MenuBarsHairlineSvg,
  PasscodeKeySvg,
} from './AcademicIcons';
import { BrandLogo } from './BrandLogo';

export type PublicNavKey = 'home' | 'lookup' | 'order' | 'checker' | 'samples';

interface PublicTopNavProps {
  activeNav: PublicNavKey;
  activeFeatureIdx?: number;
  currentUser?: User | null;
  userProfile?: UserProfile | null;
  canAccessAdminWorkspace?: boolean;
  onSelectFeature?: (idx: number) => void;
  onGoHome: () => void;
  onOpenOrder: () => void;
  onOpenLookup: (orderCode?: string) => void;
  onOpenChecker: () => void;
  onOpenSamples: () => void;
  onOpenClientPortal?: () => void;
  onOpenAuth?: () => void;
  onOpenAccountSettings?: () => void;
  onSelectAdmin: () => void;
}

const RECENT_CODES_STORAGE_KEY = 'assigntrack_client_recent_codes_v1';

function readSavedPasscodes(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_CODES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .slice(0, 3);
  } catch {
    return [];
  }
}

export function scrollToHomeSection(
  sectionId: string,
  onGoHome: () => void,
  isHome: boolean
) {
  const hashUrl = `/#${sectionId}`;
  if (!isHome) {
    onGoHome();
    window.setTimeout(() => {
      document
        .getElementById(sectionId)
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      window.history.replaceState({}, '', hashUrl);
    }, 150);
    return;
  }
  document
    .getElementById(sectionId)
    ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  window.history.replaceState({}, '', hashUrl);
}

export function PublicTopNav({
  activeNav,
  activeFeatureIdx = 0,
  currentUser,
  userProfile,
  canAccessAdminWorkspace = false,
  onSelectFeature,
  onGoHome,
  onOpenOrder,
  onOpenLookup,
  onOpenChecker,
  onOpenSamples,
  onOpenClientPortal,
  onOpenAuth,
  onOpenAccountSettings,
  onSelectAdmin,
}: PublicTopNavProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [passcodeDraft, setPasscodeDraft] = useState('');
  const [recentCodes, setRecentCodes] = useState<string[]>([]);
  const [pillRect, setPillRect] = useState<{ x: number; w: number; ready: boolean }>({
    x: 0,
    w: 88,
    ready: false,
  });

  const navWrapRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLElement | null>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const isHome = activeNav === 'home';

  const resolvedTrackIdx =
    activeNav === 'checker'
      ? 2
      : activeNav === 'samples'
      ? 3
      : activeNav === 'lookup'
      ? 4
      : activeNav === 'order'
      ? 0
      : activeFeatureIdx;

  const syncSlidingPill = useCallback(() => {
    const trackEl = trackRef.current;
    const btnEl = itemRefs.current[resolvedTrackIdx];
    if (!trackEl || !btnEl) return;
    const trackBox = trackEl.getBoundingClientRect();
    const btnBox = btnEl.getBoundingClientRect();
    if (btnBox.width <= 0) return;
    setPillRect({
      x: Math.max(0, btnBox.left - trackBox.left - 3),
      w: btnBox.width,
      ready: true,
    });
  }, [resolvedTrackIdx]);

  useEffect(() => {
    syncSlidingPill();
    const timer = window.setTimeout(syncSlidingPill, 80);
    window.addEventListener('resize', syncSlidingPill);
    let cancelled = false;
    if (typeof document !== 'undefined' && 'fonts' in document) {
      document.fonts.ready
        .then(() => {
          if (!cancelled) syncSlidingPill();
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener('resize', syncSlidingPill);
    };
  }, [syncSlidingPill]);

  useEffect(() => {
    if (popoverOpen || mobileMenuOpen) {
      setRecentCodes(readSavedPasscodes());
    }
  }, [popoverOpen, mobileMenuOpen]);

  useEffect(() => {
    if (!popoverOpen && !mobileMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (navWrapRef.current && !navWrapRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
        setMobileMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPopoverOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [popoverOpen, mobileMenuOpen]);

  const handlePasscodeSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeOrderCode(passcodeDraft.trim());
    setPopoverOpen(false);
    setMobileMenuOpen(false);
    if (cleaned) {
      onOpenLookup(cleaned);
    } else {
      onOpenLookup();
    }
  };

  const trackItems = [
    {
      idx: 0,
      label: 'Bản thảo mẫu',
      hasDot: true,
      onClick: () => {
        onSelectFeature?.(0);
        scrollToHomeSection('ban-thao', onGoHome, isHome);
      },
    },
    {
      idx: 1,
      label: 'Quy trình 4 bước',
      hasDot: false,
      onClick: () => {
        onSelectFeature?.(1);
        scrollToHomeSection('quy-trinh', onGoHome, isHome);
      },
    },
    {
      idx: 2,
      label: 'Check AI miễn phí',
      hasDot: false,
      onClick: () => {
        onSelectFeature?.(2);
        onOpenChecker();
      },
    },
    {
      idx: 3,
      label: '73 Bài mẫu',
      hasDot: false,
      onClick: () => {
        onSelectFeature?.(3);
        onOpenSamples();
      },
    },
    {
      idx: 4,
      label: 'Dịch vụ & Cam kết',
      hasDot: false,
      onClick: () => {
        onSelectFeature?.(4);
        scrollToHomeSection('dich-vu', onGoHome, isHome);
      },
    },
  ];

  return (
    <div
      ref={navWrapRef}
      className="sticky top-0 z-50 px-3 sm:px-5 pt-2.5 pb-2 bg-gradient-to-b from-[#F8FAFF]/95 via-white/86 to-white/0"
    >
      <div className="max-w-6xl mx-auto relative">
        <header className="capsule-glass rounded-full pl-3.5 pr-2 py-1.5 min-h-[54px] flex items-center justify-between gap-2">
          {/* Left: Official Scholar Nib & Star A Brand Identity */}
          <div className="flex items-center gap-2 min-w-0 shrink-0">
            <button
              type="button"
              onClick={() => {
                setPopoverOpen(false);
                setMobileMenuOpen(false);
                onGoHome();
              }}
              title="Về Trang chủ AssignTrack"
              aria-label="AssignTrack Trang chủ"
              className="btn-press min-h-[44px] lg:min-h-[38px] inline-flex items-center rounded-full pr-1 focus:outline-none cursor-pointer"
            >
              <BrandLogo size="xs" theme="light" />
            </button>

            {!isHome && (
              <button
                type="button"
                onClick={onGoHome}
                className="hidden sm:inline-flex lg:hidden items-center px-2.5 py-1 rounded-full bg-[#F2F6FD] border border-[#DCE6F7] text-[11px] font-semibold text-[#12489B] hover:text-[#0B2559]"
              >
                Trang chủ
              </button>
            )}
          </div>

          {/* Center: Sliding-Pill Feature & Navigation Track (12c Spec) */}
          <nav
            ref={trackRef}
            aria-label="Điều hướng tính năng cốt lõi"
            className="hidden lg:inline-flex relative items-center bg-[#F2F6FD] border border-[#E1EBF9] rounded-full p-[3px] gap-0.5 shrink-0"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-[3px] bottom-[3px] left-[3px] rounded-full bg-white shadow-[0_1px_4px_rgba(11,37,89,0.1),0_0_0_1px_rgba(18,72,155,0.08)]"
              style={{
                width: `${pillRect.w}px`,
                transform: `translateX(${pillRect.x}px)`,
                opacity: pillRect.ready ? 1 : 0,
                transition:
                  'transform 280ms cubic-bezier(0.23, 1, 0.32, 1), width 280ms cubic-bezier(0.23, 1, 0.32, 1), opacity 160ms ease',
              }}
            />

            {trackItems.map((item) => {
              const active = resolvedTrackIdx === item.idx;
              return (
                <button
                  key={item.label}
                  ref={(el) => {
                    itemRefs.current[item.idx] = el;
                  }}
                  type="button"
                  onMouseEnter={() => {
                    if (isHome) onSelectFeature?.(item.idx);
                  }}
                  onClick={item.onClick}
                  className={`btn-press relative z-10 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11.5px] font-semibold whitespace-nowrap cursor-pointer ${
                    active ? 'text-[#0B2559]' : 'text-[#586882] hover:text-[#0A162E]'
                  }`}
                >
                  {item.hasDot && (
                    <span
                      aria-hidden="true"
                      className="w-1.5 h-1.5 rounded-full bg-[#10B981] shadow-[0_0_0_2px_rgba(16,185,129,0.2)] shrink-0"
                    />
                  )}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right: Quick Passcode Trigger + Sign In + Tactile Order CTA */}
          <div className="flex items-center gap-1.5 shrink-0">
            {!isHome && (
              <button
                type="button"
                onClick={onGoHome}
                className="hidden xl:inline-flex btn-press items-center px-2.5 py-1.5 rounded-full text-[11.5px] font-semibold text-[#586882] hover:text-[#0B2559] hover:bg-[#F2F6FD] cursor-pointer"
              >
                Trang chủ
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setPopoverOpen((v) => !v);
              }}
              aria-expanded={popoverOpen}
              aria-haspopup="dialog"
              className={`btn-press hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] rounded-full font-mono text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                popoverOpen || activeNav === 'lookup'
                  ? 'bg-[#EBF2FE] text-[#12489B] border border-[#BBD0EE]'
                  : 'text-[#586882] border border-transparent hover:bg-[#EBF2FE] hover:text-[#12489B]'
              }`}
            >
              <PasscodeKeySvg className="w-3.5 h-3.5 shrink-0" />
              <span>Tra cứu đơn</span>
            </button>

            {currentUser ? (
              <>
                {canAccessAdminWorkspace ? (
                  <button
                    type="button"
                    onClick={() => {
                      setPopoverOpen(false);
                      setMobileMenuOpen(false);
                      onSelectAdmin();
                    }}
                    className="btn-press hidden md:inline-flex items-center px-3 py-1.5 min-h-[38px] rounded-full bg-[#EBF2FE] border border-[#BBD0EE] hover:bg-[#DCE8FC] text-[#0B2559] text-[11.5px] font-bold whitespace-nowrap cursor-pointer"
                  >
                    Khu làm việc
                  </button>
                ) : onOpenClientPortal ? (
                  <button
                    type="button"
                    onClick={() => {
                      setPopoverOpen(false);
                      setMobileMenuOpen(false);
                      onOpenClientPortal();
                    }}
                    className="btn-press hidden md:inline-flex items-center px-3 py-1.5 min-h-[38px] rounded-full bg-[#EBF2FE] border border-[#BBD0EE] hover:bg-[#DCE8FC] text-[#0B2559] text-[11.5px] font-bold whitespace-nowrap cursor-pointer"
                  >
                    Cổng Khách hàng
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setPopoverOpen(false);
                    setMobileMenuOpen(false);
                    onOpenAccountSettings?.();
                  }}
                  className="btn-press hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] rounded-full bg-white border border-[#D3E0F4] hover:border-[#12489B] hover:bg-[#F8FAFF] text-[#0A162E] text-[12px] font-semibold whitespace-nowrap cursor-pointer max-w-[150px]"
                >
                  <span className="h-2 w-2 rounded-full bg-[#10B981] shrink-0" />
                  <span className="truncate">
                    {userProfile?.displayName ||
                      currentUser.displayName ||
                      currentUser.email?.split('@')[0] ||
                      'Tài khoản'}
                  </span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setPopoverOpen(false);
                  setMobileMenuOpen(false);
                  if (onOpenAuth) onOpenAuth();
                  else onSelectAdmin();
                }}
                className="btn-press hidden md:inline-flex items-center px-3.5 py-1.5 min-h-[38px] rounded-full bg-white border border-[#D3E0F4] hover:border-[#12489B] hover:bg-[#F8FAFF] text-[#0A162E] text-[12px] font-semibold whitespace-nowrap cursor-pointer"
              >
                Đăng nhập
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setPopoverOpen(false);
                setMobileMenuOpen(false);
                onOpenOrder();
              }}
              className="pill-cta-primary inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 min-h-[44px] lg:min-h-[38px] text-[12px] font-semibold whitespace-nowrap cursor-pointer"
            >
              <span>Đặt bài</span>
              <ArrowUpRightHairlineSvg className="w-3 h-3 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => {
                setPopoverOpen(false);
                setMobileMenuOpen((v) => !v);
              }}
              aria-expanded={mobileMenuOpen}
              aria-label={mobileMenuOpen ? 'Đóng menu điều hướng' : 'Mở menu điều hướng'}
              className="lg:hidden btn-press w-11 h-11 rounded-full bg-[#F2F6FD] hover:bg-[#EBF2FE] border border-[#DCE6F7] text-[#0A162E] inline-flex items-center justify-center shrink-0 cursor-pointer"
            >
              {mobileMenuOpen ? (
                <CloseXHairlineSvg className="w-4 h-4" />
              ) : (
                <MenuBarsHairlineSvg className="w-4 h-4" />
              )}
            </button>
          </div>
        </header>

        {/* Featherlight Quick-Order Passcode Popover (12c Spec - 100% Real Lookup) */}
        {popoverOpen && (
          <div
            role="dialog"
            aria-label="Tra cứu nhanh mã đơn Passcode"
            className="popover-enter absolute right-0 top-[calc(100%+8px)] w-[min(328px,calc(100vw-24px))] rounded-2xl bg-white/98 backdrop-blur-md border border-[#C4D5F0] p-3.5 shadow-[0_18px_40px_rgba(11,37,89,0.13)] z-50 space-y-2.5"
          >
            <div className="flex items-center justify-between text-[11px] font-semibold text-[#12489B]">
              <span>Tra cứu nhanh đơn hàng</span>
              <span className="inline-flex items-center gap-1 text-[#0F766E]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                <span>Trực tuyến 24/7</span>
              </span>
            </div>

            <form onSubmit={handlePasscodeSubmit} className="flex items-center gap-1.5">
              <input
                type="text"
                value={passcodeDraft}
                onChange={(e) => setPasscodeDraft(e.target.value)}
                placeholder="VD: ASG-2026-001"
                aria-label="Nhập mã đơn Passcode"
                className="flex-1 min-w-0 min-h-[44px] sm:min-h-[38px] px-3 py-1.5 rounded-xl border border-[#DCE6F7] focus:border-[#12489B] bg-white font-mono text-[16px] sm:text-xs text-[#0A162E] outline-none"
              />
              <button
                type="submit"
                className="btn-press min-h-[44px] sm:min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#0B2559] hover:bg-[#12489B] text-white text-xs font-semibold shrink-0 cursor-pointer"
              >
                Xem
              </button>
            </form>

            {recentCodes.length > 0 && (
              <div className="space-y-1">
                <div className="text-[10.5px] font-medium text-[#586882]">
                  Mã đơn đã lưu trên thiết bị:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {recentCodes.map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => {
                        setPopoverOpen(false);
                        onOpenLookup(code);
                      }}
                      className="btn-press px-2.5 py-1 rounded-lg bg-[#F2F7FF] hover:bg-[#EBF2FE] border border-[#D5E4FA] font-mono text-[11px] font-semibold text-[#0B2559] cursor-pointer"
                    >
                      {code}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="pt-2 border-t border-[#E6EEF8] flex items-center justify-between gap-2 text-[11.5px]">
              <button
                type="button"
                onClick={() => {
                  setPopoverOpen(false);
                  onOpenLookup();
                }}
                className="inline-flex items-center gap-1 font-semibold text-[#12489B] hover:text-[#0B2559] cursor-pointer"
              >
                <span>Mở Cổng tra cứu đầy đủ</span>
                <ArrowUpRightHairlineSvg className="w-2.5 h-2.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setPopoverOpen(false);
                  scrollToHomeSection('faq', onGoHome, isHome);
                }}
                className="text-[#586882] hover:text-[#0A162E] font-medium cursor-pointer"
              >
                Hỏi đáp #FAQ
              </button>
            </div>
          </div>
        )}

        {/* Mobile Floating Capsule Drawer (360px - 430px, >=44px touch targets, 16px input) */}
        {mobileMenuOpen && (
          <div className="popover-enter lg:hidden mt-2 rounded-2xl bg-white/98 backdrop-blur-md border border-[#C4D5F0] p-3.5 shadow-[0_18px_40px_rgba(11,37,89,0.13)] space-y-3">
            <form onSubmit={handlePasscodeSubmit} className="space-y-1.5">
              <div className="flex items-center justify-between font-mono text-[10px] font-semibold text-[#12489B]">
                <span>TRA CỨU NHANH ĐƠN HÀNG (#PASSCODE)</span>
                <span className="text-[#0F766E]">LIVE</span>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={passcodeDraft}
                  onChange={(e) => setPasscodeDraft(e.target.value)}
                  placeholder="Nhập mã đơn (VD: ASG-2026-001)"
                  aria-label="Mã đơn Passcode"
                  className="flex-1 min-w-0 min-h-[44px] px-3 py-2 rounded-xl border border-[#DCE6F7] focus:border-[#12489B] bg-[#F8FAFF] font-mono text-[16px] text-[#0A162E] outline-none"
                />
                <button
                  type="submit"
                  className="btn-press min-h-[44px] px-4 rounded-xl bg-[#0B2559] text-white text-xs font-semibold shrink-0 cursor-pointer"
                >
                  Xem đơn
                </button>
              </div>
            </form>

            <div className="grid grid-cols-2 gap-1.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onGoHome();
                }}
                className={`min-h-[44px] px-3 py-2 rounded-xl text-left flex items-center justify-between ${
                  activeNav === 'home'
                    ? 'bg-[#0B2559] text-white'
                    : 'bg-[#F4F8FE] border border-[#DCE6F7] text-[#0A162E]'
                }`}
              >
                <span>Trang chủ</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenLookup();
                }}
                className={`min-h-[44px] px-3 py-2 rounded-xl text-left flex items-center justify-between ${
                  activeNav === 'lookup'
                    ? 'bg-[#0B2559] text-white'
                    : 'bg-[#F4F8FE] border border-[#DCE6F7] text-[#0A162E]'
                }`}
              >
                <span>Cổng tra cứu</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenChecker();
                }}
                className={`min-h-[44px] px-3 py-2 rounded-xl text-left flex items-center justify-between ${
                  activeNav === 'checker'
                    ? 'bg-[#0B2559] text-white'
                    : 'bg-[#F4F8FE] border border-[#DCE6F7] text-[#0A162E]'
                }`}
              >
                <span>Check AI miễn phí</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenSamples();
                }}
                className={`min-h-[44px] px-3 py-2 rounded-xl text-left flex items-center justify-between ${
                  activeNav === 'samples'
                    ? 'bg-[#0B2559] text-white'
                    : 'bg-[#F4F8FE] border border-[#DCE6F7] text-[#0A162E]'
                }`}
              >
                <span>73 Bài mẫu</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  scrollToHomeSection('quy-trinh', onGoHome, isHome);
                }}
                className="min-h-[44px] px-3 py-2 rounded-xl text-left bg-[#F4F8FE] border border-[#DCE6F7] text-[#0A162E] flex items-center"
              >
                <span>Quy trình 4 bước</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  scrollToHomeSection('bao-chung', onGoHome, isHome);
                }}
                className="min-h-[44px] px-3 py-2 rounded-xl text-left bg-[#F4F8FE] border border-[#DCE6F7] text-[#0A162E] flex items-center"
              >
                <span>Bảo mật Non-Repo</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  scrollToHomeSection('dich-vu', onGoHome, isHome);
                }}
                className="min-h-[44px] px-3 py-2 rounded-xl text-left bg-[#F4F8FE] border border-[#DCE6F7] text-[#0A162E] flex items-center"
              >
                <span>Dịch vụ &amp; Cam kết</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  scrollToHomeSection('faq', onGoHome, isHome);
                }}
                className="min-h-[44px] px-3 py-2 rounded-xl text-left bg-[#F4F8FE] border border-[#DCE6F7] text-[#0A162E] flex items-center"
              >
                <span>Câu hỏi #FAQ</span>
              </button>

              {currentUser ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onOpenAccountSettings?.();
                    }}
                    className="min-h-[44px] px-3 py-2 rounded-xl text-center bg-white border border-[#D3E0F4] text-[#0A162E] font-semibold flex items-center justify-center truncate"
                  >
                    {userProfile?.displayName ||
                      currentUser.displayName ||
                      currentUser.email?.split('@')[0] ||
                      'Tài khoản'}
                  </button>
                  {canAccessAdminWorkspace ? (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        onSelectAdmin();
                      }}
                      className="min-h-[44px] px-3 py-2 rounded-xl text-center bg-[#0B2559] text-white font-semibold flex items-center justify-center"
                    >
                      Khu làm việc
                    </button>
                  ) : onOpenClientPortal ? (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        onOpenClientPortal();
                      }}
                      className="min-h-[44px] px-3 py-2 rounded-xl text-center bg-[#0B2559] text-white font-semibold flex items-center justify-center"
                    >
                      Cổng Khách hàng
                    </button>
                  ) : null}
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    if (onOpenAuth) onOpenAuth();
                    else onSelectAdmin();
                  }}
                  className="col-span-2 min-h-[44px] px-3 py-2 rounded-xl text-center bg-[#EBF2FE] border border-[#BBD0EE] text-[#0B2559] font-semibold flex items-center justify-center"
                >
                  Đăng nhập / Đăng ký
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
