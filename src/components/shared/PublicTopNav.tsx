import { signOut, type User } from 'firebase/auth';
import { Briefcase, FileCheck2, LayoutGrid, LogOut, Settings, Sparkles } from 'lucide-react';
import type { UserProfile } from '../../types/domain';
import {
  FormEvent,
  MouseEvent as ReactMouseEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { auth } from '../../lib/firebase';
import { normalizeOrderCode } from '../../lib/utils';
import {
  ArrowUpRightHairlineSvg,
  CloseXHairlineSvg,
  MenuBarsHairlineSvg,
  PasscodeKeySvg,
} from './AcademicIcons';
import { AccountDropdownPill } from './AccountDropdownPill';
import { BrandLogo } from './BrandLogo';

export type PublicNavKey = 'home' | 'lookup' | 'order' | 'checker' | 'formatter' | 'samples';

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
  onOpenFormatter?: () => void;
  onOpenSamples: () => void;
  onOpenClientPortal?: () => void;
  onOpenAuth?: () => void;
  onOpenAccountSettings?: () => void;
  onOpenWalletSettings?: () => void;
  onOpenSavedOrders?: () => void;
  onSelectAdmin: () => void;
  onToast?: (msg: string) => void;
}

const RECENT_CODES_STORAGE_KEY = 'assigntrack_client_recent_codes_v1';

const SECTION_IDS = [
  'ban-thao',
  'quy-trinh',
  'bao-chung',
  'cam-ket',
  'dich-vu',
  'dich-vu-nhanh',
  'faq',
];

const SECTION_TO_FEATURE_IDX: Record<string, number> = {
  'ban-thao': 0,
  'quy-trinh': 1,
  'dich-vu': 4,
};

const FOCUSABLE_SELECTOR =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

type RouteKey = 'lookup' | 'checker' | 'formatter' | 'samples';

interface DesktopNavSubItem {
  label: string;
  description: string;
  href: string;
  route: RouteKey;
  badge?: string;
}

interface DesktopNavItem {
  label: string;
  href?: string;
  sectionId?: string;
  matchSections?: string[];
  route?: RouteKey;
  children?: DesktopNavSubItem[];
}

interface DrawerNavItem {
  label: string;
  href: string;
  sectionId?: string;
  matchSections?: string[];
  route?: RouteKey;
  home?: boolean;
}

const DESKTOP_NAV_ITEMS: DesktopNavItem[] = [
  {
    label: 'Dịch vụ',
    href: '/#cam-ket',
    sectionId: 'cam-ket',
    matchSections: ['cam-ket', 'dich-vu', 'dich-vu-nhanh', 'bao-chung'],
  },
  {
    label: 'Quy trình',
    href: '/#quy-trinh',
    sectionId: 'quy-trinh',
    matchSections: ['ban-thao', 'quy-trinh'],
  },
  {
    label: 'Công cụ',
    children: [
      {
        label: 'Check AI & Đạo văn',
        description: 'Quét tỷ lệ trùng lặp & văn phong AI',
        href: '/check-ai',
        route: 'checker',
        badge: 'Miễn phí',
      },
      {
        label: 'Format Word tự động',
        description: 'Chuẩn hóa lề, mục lục, đánh số trang & TLTK',
        href: '/format-word',
        route: 'formatter',
        badge: 'Miễn phí',
      },
    ],
  },
  { label: 'Bài mẫu', href: '/samples', route: 'samples' },
  {
    label: 'Hỏi đáp',
    href: '/#faq',
    sectionId: 'faq',
    matchSections: ['faq'],
  },
];

const DRAWER_PRIMARY_ITEMS: DrawerNavItem[] = [
  { label: 'Trang chủ', href: '/', home: true },
  { label: 'Check AI miễn phí', href: '/check-ai', route: 'checker' },
  { label: 'Chuẩn hóa Word Miễn phí', href: '/format-word', route: 'formatter' },
  { label: 'Kho 73 Bài mẫu', href: '/samples', route: 'samples' },
  { label: 'Tra cứu đơn hàng', href: '/tra-cuu', route: 'lookup' },
];

const DRAWER_SECTION_ITEMS: DrawerNavItem[] = [
  { label: 'Xem trước bài làm', href: '/#ban-thao', sectionId: 'ban-thao', matchSections: ['ban-thao'] },
  { label: 'Quy trình 4 bước', href: '/#quy-trinh', sectionId: 'quy-trinh', matchSections: ['quy-trinh'] },
  { label: 'Đội ngũ & Bảo mật', href: '/#bao-chung', sectionId: 'bao-chung', matchSections: ['bao-chung'] },
  { label: 'Gói hỗ trợ & Dịch vụ', href: '/#cam-ket', sectionId: 'cam-ket', matchSections: ['cam-ket', 'dich-vu', 'dich-vu-nhanh'] },
  { label: 'Hỏi đáp & Chính sách', href: '/#faq', sectionId: 'faq', matchSections: ['faq'] },
];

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

function isModifiedClick(event: ReactMouseEvent<Element>): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function scrollToHomeSection(
  sectionId: string,
  onGoHome: () => void,
  isHome: boolean
) {
  const hashUrl = `/#${sectionId}`;
  const behavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth';

  const scrollNow = () => {
    document
      .getElementById(sectionId)
      ?.scrollIntoView({ behavior, block: 'start' });
    window.history.replaceState({}, '', hashUrl);
  };

  if (!isHome) {
    onGoHome();
    window.setTimeout(scrollNow, 150);
    return;
  }
  scrollNow();
}

export function PublicTopNav({
  activeNav,
  currentUser,
  userProfile,
  canAccessAdminWorkspace = false,
  onSelectFeature,
  onGoHome,
  onOpenOrder,
  onOpenLookup,
  onOpenChecker,
  onOpenFormatter,
  onOpenSamples,
  onOpenClientPortal,
  onOpenAuth,
  onOpenAccountSettings,
  onOpenWalletSettings,
  onOpenSavedOrders,
  onSelectAdmin,
  onToast,
}: PublicTopNavProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [drawerLoggingOut, setDrawerLoggingOut] = useState(false);
  const [passcodeDraft, setPasscodeDraft] = useState('');
  const [recentCodes, setRecentCodes] = useState<string[]>([]);
  const [scrolled, setScrolled] = useState(false);
  const [activeSectionId, setActiveSectionId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const hash = window.location.hash.slice(1);
    return SECTION_IDS.includes(hash) ? hash : null;
  });

  const navWrapRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
  const popoverInputRef = useRef<HTMLInputElement | null>(null);
  const lookupTriggerRef = useRef<HTMLButtonElement | null>(null);
  const toolsMenuRef = useRef<HTMLDivElement | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const drawerCloseRef = useRef<HTMLButtonElement | null>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  const activeSectionIdRef = useRef<string | null>(activeSectionId);
  const onSelectFeatureRef = useRef(onSelectFeature);

  const navId = useId();
  const drawerId = `${navId}-nav-menu`;
  const lookupPopoverId = `${navId}-lookup-popover`;
  const toolsMenuId = `${navId}-tools-menu`;

  const isHome = activeNav === 'home';

  // Balanced 3-zone desktop header works cleanly from 1024px (lg) upward whether signed in or out.
  const desktopNavVisibility = 'hidden lg:flex';
  const hideOnDesktop = 'lg:hidden';
  const compactHomeVisibility = 'hidden sm:inline-flex lg:hidden!';
  const headerMaxWidth = 'max-w-[1320px]';
  const drawerCloseDesktopMinWidth = 1024;

  useEffect(() => {
    activeSectionIdRef.current = activeSectionId;
  }, [activeSectionId]);

  useEffect(() => {
    onSelectFeatureRef.current = onSelectFeature;
  }, [onSelectFeature]);

  useEffect(() => {
    if (!popoverOpen) return;
    setRecentCodes(readSavedPasscodes());
  }, [popoverOpen]);

  // Track the header shadow on scroll.
  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 8);
    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  // Close the quick-lookup popover when the desktop trigger disappears.
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const handleChange = () => {
      if (!mq.matches) setPopoverOpen(false);
    };
    mq.addEventListener?.('change', handleChange);
    return () => mq.removeEventListener?.('change', handleChange);
  }, []);

  // Close the mobile drawer when the desktop navigation takes over.
  useEffect(() => {
    const mq = window.matchMedia(`(min-width: ${drawerCloseDesktopMinWidth}px)`);
    const handleChange = () => {
      if (mq.matches) setMobileMenuOpen(false);
    };
    mq.addEventListener?.('change', handleChange);
    return () => mq.removeEventListener?.('change', handleChange);
  }, [drawerCloseDesktopMinWidth]);

  // Close the tools dropdown on outside click or Escape.
  useEffect(() => {
    if (!toolsMenuOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (toolsMenuRef.current && !toolsMenuRef.current.contains(event.target as Node)) {
        setToolsMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setToolsMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [toolsMenuOpen]);

  // Quick lookup: focus the input on open, close on outside click / Escape,
  // and return focus to the trigger when Escape is used.
  useEffect(() => {
    if (!popoverOpen) return;
    const focusTimer = window.setTimeout(() => popoverInputRef.current?.focus(), 60);
    const handleOutside = (event: MouseEvent) => {
      if (navWrapRef.current && !navWrapRef.current.contains(event.target as Node)) {
        setPopoverOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPopoverOpen(false);
        lookupTriggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [popoverOpen]);

  // Mobile drawer: scroll lock, focus trap, Escape close, and focus restoration.
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const drawerEl = drawerRef.current;

    lastFocusedRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const focusTimer = window.setTimeout(() => drawerCloseRef.current?.focus(), 60);

    const getFocusableElements = () => {
      if (!drawerEl) return [];
      return Array.from(drawerEl.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (element) =>
          !element.hasAttribute('disabled') &&
          element.getAttribute('aria-hidden') !== 'true' &&
          element.getClientRects().length > 0
      );
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMobileMenuOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = getFocusableElements();
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !drawerEl?.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !drawerEl?.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    const previousOverflow = document.body.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }

    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
      const target = lastFocusedRef.current;
      if (target && document.contains(target) && target.getClientRects().length > 0) {
        target.focus({ preventScroll: true });
      }
    };
  }, [mobileMenuOpen]);

  // Scroll spy: keep the active section linked to the section crossing the header.
  useEffect(() => {
    if (!isHome) return;
    let rafId = 0;

    const updateActiveSection = () => {
      rafId = 0;
      const headerBottom = headerRef.current?.getBoundingClientRect().bottom ?? 72;
      // Sections use scroll-margin-top: 6rem (96px). Keep the marker just below
      // that line so a programmatic scroll (which lands the section at 96px)
      // still activates the matching navigation item.
      const marker = Math.max(headerBottom + 24, 96) + 12;
      let next: string | null = null;
      for (const id of SECTION_IDS) {
        const element = document.getElementById(id);
        if (!element) continue;
        const rect = element.getBoundingClientRect();
        if (rect.top <= marker && rect.bottom > marker) {
          next = id;
          break;
        }
      }
      if (activeSectionIdRef.current !== next) {
        activeSectionIdRef.current = next;
        setActiveSectionId(next);
        const featureIdx = next ? SECTION_TO_FEATURE_IDX[next] : undefined;
        if (featureIdx !== undefined) {
          onSelectFeatureRef.current?.(featureIdx);
        }
      }
    };

    const scheduleUpdate = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(updateActiveSection);
    };

    updateActiveSection();
    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
    };
  }, [isHome]);

  // Keep the section highlight in sync with deep links and browser history.
  useEffect(() => {
    if (!isHome) return;
    const syncFromHash = () => {
      const hash = window.location.hash.slice(1);
      if (!hash || !SECTION_IDS.includes(hash)) return;
      if (activeSectionIdRef.current !== hash) {
        activeSectionIdRef.current = hash;
        setActiveSectionId(hash);
      }
      const featureIdx = SECTION_TO_FEATURE_IDX[hash];
      if (featureIdx !== undefined) {
        onSelectFeatureRef.current?.(featureIdx);
      }
    };
    syncFromHash();
    window.addEventListener('hashchange', syncFromHash);
    return () => window.removeEventListener('hashchange', syncFromHash);
  }, [isHome]);

  const closeOverlays = () => {
    setPopoverOpen(false);
    setToolsMenuOpen(false);
    setMobileMenuOpen(false);
  };

  const handleHomeClick = (event: ReactMouseEvent<HTMLAnchorElement>) => {
    if (isModifiedClick(event)) return;
    event.preventDefault();
    closeOverlays();
    onGoHome();
  };

  const handleSectionClick = (event: ReactMouseEvent<Element>, sectionId: string) => {
    if (isModifiedClick(event)) return;
    event.preventDefault();
    closeOverlays();
    activeSectionIdRef.current = sectionId;
    setActiveSectionId(sectionId);
    const featureIdx = SECTION_TO_FEATURE_IDX[sectionId];
    if (featureIdx !== undefined) onSelectFeature?.(featureIdx);
    scrollToHomeSection(sectionId, onGoHome, isHome);
  };

  const handleRouteClick = (
    event: ReactMouseEvent<HTMLAnchorElement>,
    route: RouteKey
  ) => {
    if (isModifiedClick(event)) return;
    event.preventDefault();
    closeOverlays();
    if (route === 'lookup') onOpenLookup();
    else if (route === 'checker') onOpenChecker();
    else if (route === 'formatter') onOpenFormatter?.();
    else onOpenSamples();
  };

  const handlePasscodeSubmit = (event: FormEvent) => {
    event.preventDefault();
    const cleaned = normalizeOrderCode(passcodeDraft.trim());
    setPopoverOpen(false);
    setMobileMenuOpen(false);
    if (cleaned) {
      onOpenLookup(cleaned);
    } else {
      onOpenLookup();
    }
  };

  const isSectionActive = (sectionId?: string, matchSections?: string[]) => {
    if (!isHome || !activeSectionId) return false;
    if (matchSections && matchSections.length > 0) {
      return matchSections.includes(activeSectionId);
    }
    return Boolean(sectionId) && activeSectionId === sectionId;
  };

  const isRouteActive = (route?: RouteKey) => {
    if (!route) return false;
    if (route === 'lookup') return activeNav === 'lookup';
    if (route === 'checker') return activeNav === 'checker';
    if (route === 'formatter') return activeNav === 'formatter';
    return activeNav === 'samples';
  };

  const drawerLinkClass = (active: boolean) =>
    `am-focus-ring flex min-h-[48px] items-center justify-between gap-3 rounded-xl px-3 text-[15px] font-semibold transition-colors ${
      active ? 'bg-[#EBF2FE] text-[#0B2559]' : 'text-[#33425E] active:bg-[#F4F8FE]'
    }`;

  const signedInDisplayName =
    userProfile?.displayName ||
    currentUser?.displayName ||
    currentUser?.email?.split('@')[0] ||
    'Tài khoản';

  const signedInRoleLabel =
    userProfile?.role === 'owner'
      ? 'Chủ hệ thống'
      : userProfile?.role === 'admin'
        ? 'Quản trị viên'
        : userProfile?.role === 'staff'
          ? 'CTV nội bộ'
          : 'Khách hàng';

  const signedInInitials = (() => {
    const parts = signedInDisplayName.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'AM';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
  })();

  const handleDrawerLogout = async () => {
    setDrawerLoggingOut(true);
    try {
      await signOut(auth);
      setMobileMenuOpen(false);
      onToast?.('Đã đăng xuất tài khoản.');
    } finally {
      setDrawerLoggingOut(false);
    }
  };

  return (
    <div
      ref={navWrapRef}
      className={`sticky top-0 z-50 border-b border-[#E3ECFA] bg-white/95 backdrop-blur-xl transition-shadow duration-200 motion-reduce:transition-none ${
        scrolled ? 'shadow-[0_10px_28px_rgba(11,37,89,0.07)]' : ''
      }`}
    >
      <div className={`relative mx-auto ${headerMaxWidth}`}>
        <header
          ref={headerRef}
          className="flex h-16 items-center gap-3 px-4 sm:px-6 lg:grid lg:h-[68px] lg:grid-cols-[auto_1fr_auto] xl:grid-cols-[1fr_auto_1fr] lg:px-8"
        >
          <div className="flex shrink-0 items-center justify-self-start gap-2">
            <a
              href="/"
              onClick={handleHomeClick}
              title="Về Trang chủ AssignMart"
              aria-label="AssignMart Trang chủ"
              className="btn-press am-focus-ring inline-flex min-h-[44px] shrink-0 items-center rounded-lg pr-1"
            >
              <BrandLogo size="xs" theme="light" />
            </a>

            {!isHome && (
              <a
                href="/"
                onClick={handleHomeClick}
                className={`am-focus-ring ${compactHomeVisibility} h-9 shrink-0 whitespace-nowrap items-center rounded-full border border-[#DCE6F7] bg-[#F2F6FD] px-3 text-[12px] font-semibold text-[#12489B]`}
              >
                Trang chủ
              </a>
            )}
          </div>

          <nav
            aria-label="Điều hướng chính"
            className={`${desktopNavVisibility} min-w-0 items-center justify-center gap-0.5 xl:gap-1`}
          >
            {DESKTOP_NAV_ITEMS.map((item) => {
              if (item.children && item.children.length > 0) {
                const anyChildActive = item.children.some((child) => isRouteActive(child.route));
                return (
                  <div
                    key={item.label}
                    ref={toolsMenuRef}
                    className="relative"
                    onMouseEnter={() => setToolsMenuOpen(true)}
                    onMouseLeave={() => setToolsMenuOpen(false)}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setPopoverOpen(false);
                        setToolsMenuOpen((v) => !v);
                      }}
                      aria-expanded={toolsMenuOpen}
                      aria-haspopup="menu"
                      aria-controls={toolsMenuId}
                      aria-current={anyChildActive ? 'page' : undefined}
                      className="am-nav-link am-focus-ring gap-1 cursor-pointer"
                    >
                      <span>{item.label}</span>
                      <svg
                        viewBox="0 0 12 12"
                        className={`h-3 w-3 shrink-0 transition-transform duration-150 ${
                          toolsMenuOpen ? 'rotate-180' : ''
                        }`}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M2.5 4.5L6 8l3.5-3.5" />
                      </svg>
                    </button>

                    {toolsMenuOpen && (
                      <div
                        id={toolsMenuId}
                        role="menu"
                        className="popover-enter absolute left-1/2 top-full z-50 w-[308px] -translate-x-1/2 pt-1.5"
                      >
                        <div className="rounded-2xl border border-[#DCE6F7] bg-white p-1.5 shadow-[0_18px_40px_rgba(11,37,89,0.12)]">
                          {item.children.map((sub) => {
                            const subActive = isRouteActive(sub.route);
                            return (
                              <a
                                key={sub.route}
                                role="menuitem"
                                href={sub.href}
                                onClick={(event) => handleRouteClick(event, sub.route)}
                                className={`am-focus-ring flex items-start gap-2.5 rounded-xl px-3 py-2.5 transition-colors ${
                                  subActive
                                    ? 'bg-[#EBF2FE] text-[#0B2559]'
                                    : 'text-[#0A162E] hover:bg-[#F4F8FE]'
                                }`}
                              >
                                <span
                                  className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                                    sub.route === 'formatter'
                                      ? 'bg-emerald-50 text-emerald-600'
                                      : 'bg-[#EEF4FF] text-[#12489B]'
                                  }`}
                                >
                                  {sub.route === 'formatter' ? (
                                    <Sparkles className="h-3.5 w-3.5" />
                                  ) : (
                                    <FileCheck2 className="h-3.5 w-3.5" />
                                  )}
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="flex items-center justify-between gap-2">
                                    <span className="text-[13px] font-semibold">{sub.label}</span>
                                    {sub.badge && (
                                      <span className="rounded-full bg-[#E6F7F2] px-2 py-0.5 text-[10px] font-bold text-[#0F766E]">
                                        {sub.badge}
                                      </span>
                                    )}
                                  </span>
                                  <span className="mt-0.5 block text-[11.5px] font-normal leading-snug text-[#586882]">
                                    {sub.description}
                                  </span>
                                </span>
                              </a>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              }

              const active = item.sectionId
                ? isSectionActive(item.sectionId, item.matchSections)
                : isRouteActive(item.route);
              return (
                <a
                  key={item.label}
                  href={item.href}
                  onClick={(event) =>
                    item.sectionId
                      ? handleSectionClick(event, item.sectionId)
                      : handleRouteClick(event, item.route as RouteKey)
                  }
                  aria-current={active ? (item.sectionId ? 'location' : 'page') : undefined}
                  className="am-nav-link am-focus-ring"
                >
                  {item.label}
                </a>
              );
            })}
          </nav>

          <div className="ml-auto flex shrink-0 items-center justify-self-end gap-1.5 sm:gap-2 lg:ml-0">
            <button
              ref={lookupTriggerRef}
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setToolsMenuOpen(false);
                setPopoverOpen((value) => !value);
              }}
              aria-expanded={popoverOpen}
              aria-haspopup="dialog"
              aria-controls={lookupPopoverId}
              title="Tra cứu đơn hàng"
              aria-label="Tra cứu đơn hàng"
              className={`am-focus-ring btn-press hidden lg:inline-flex h-9 items-center justify-center gap-1.5 rounded-full text-[13px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                currentUser ? 'w-9 2xl:w-auto 2xl:px-3' : 'w-9 xl:w-auto xl:px-3'
              } ${
                popoverOpen || activeNav === 'lookup'
                  ? 'bg-[#EBF2FE] text-[#12489B]'
                  : 'text-[#475874] hover:bg-[#F2F6FD] hover:text-[#0B2559]'
              }`}
            >
              <PasscodeKeySvg className="h-3.5 w-3.5 shrink-0" />
              <span className={currentUser ? 'hidden 2xl:inline' : 'hidden xl:inline'}>
                Tra cứu
              </span>
            </button>

            <span aria-hidden="true" className="hidden lg:block h-5 w-px bg-[#E3ECFA]" />

            {currentUser ? (
              <>
                {canAccessAdminWorkspace ? (
                  <button
                    type="button"
                    onClick={() => {
                      closeOverlays();
                      onSelectAdmin();
                    }}
                    className="am-focus-ring btn-press hidden lg:inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full bg-[#EEF4FF] px-3 text-[13px] font-semibold text-[#12489B] transition-colors hover:bg-[#E0ECFF] hover:text-[#0B2559] cursor-pointer"
                  >
                    <Briefcase className="h-3.5 w-3.5 shrink-0" />
                    <span>Khu làm việc</span>
                  </button>
                ) : onOpenClientPortal ? (
                  <button
                    type="button"
                    onClick={() => {
                      closeOverlays();
                      onOpenClientPortal();
                    }}
                    className="am-focus-ring btn-press hidden lg:inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full bg-[#EEF4FF] px-3 text-[13px] font-semibold text-[#12489B] transition-colors hover:bg-[#E0ECFF] hover:text-[#0B2559] cursor-pointer"
                  >
                    <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
                    <span>Cổng KH</span>
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={() => {
                    closeOverlays();
                    onOpenOrder();
                  }}
                  className="am-focus-ring btn-press inline-flex h-9 items-center gap-1.5 rounded-full bg-[#0B2559] px-3.5 text-[13px] font-semibold text-white whitespace-nowrap shadow-[0_2px_8px_rgba(11,37,89,0.18)] transition-[background-color,transform,box-shadow] duration-150 hover:-translate-y-px hover:bg-[#12489B] hover:shadow-[0_4px_12px_rgba(11,37,89,0.24)] active:translate-y-0 cursor-pointer sm:px-4"
                >
                  <span>Đặt bài</span>
                  <ArrowUpRightHairlineSvg className="h-3 w-3 shrink-0" />
                </button>

                <div className="hidden lg:block">
                  <AccountDropdownPill
                    user={currentUser}
                    profile={userProfile ?? null}
                    showWalletInTrigger={false}
                    compactAtLg={true}
                    canAccessAdminWorkspace={canAccessAdminWorkspace}
                    onOpenProfile={() => {
                      closeOverlays();
                      onOpenAccountSettings?.();
                    }}
                    onOpenWallet={() => {
                      closeOverlays();
                      (onOpenWalletSettings ?? onOpenAccountSettings)?.();
                    }}
                    onOpenSavedOrders={() => {
                      closeOverlays();
                      (onOpenSavedOrders ?? onOpenAccountSettings)?.();
                    }}
                    onOpenClientPortal={
                      onOpenClientPortal
                        ? () => {
                            closeOverlays();
                            onOpenClientPortal();
                          }
                        : undefined
                    }
                    onSwitchToAdmin={
                      canAccessAdminWorkspace
                        ? () => {
                            closeOverlays();
                            onSelectAdmin();
                          }
                        : undefined
                    }
                    onToast={onToast}
                  />
                </div>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    closeOverlays();
                    if (onOpenAuth) onOpenAuth();
                    else onSelectAdmin();
                  }}
                  className="am-focus-ring btn-press hidden lg:inline-flex h-9 items-center rounded-full border border-[#D3E0F4] bg-white px-3.5 text-[13px] font-semibold text-[#0A162E] whitespace-nowrap transition-colors hover:border-[#12489B] hover:bg-[#F8FAFF] cursor-pointer"
                >
                  Đăng nhập
                </button>

                <button
                  type="button"
                  onClick={() => {
                    closeOverlays();
                    onOpenOrder();
                  }}
                  className="am-focus-ring btn-press inline-flex h-9 items-center gap-1.5 rounded-full bg-[#0B2559] px-3.5 text-[13px] font-semibold text-white whitespace-nowrap shadow-[0_2px_8px_rgba(11,37,89,0.18)] transition-[background-color,transform,box-shadow] duration-150 hover:-translate-y-px hover:bg-[#12489B] hover:shadow-[0_4px_12px_rgba(11,37,89,0.24)] active:translate-y-0 cursor-pointer sm:px-4"
                >
                  <span>Đặt bài</span>
                  <ArrowUpRightHairlineSvg className="h-3 w-3 shrink-0" />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => {
                setPopoverOpen(false);
                setToolsMenuOpen(false);
                setMobileMenuOpen((value) => !value);
              }}
              aria-expanded={mobileMenuOpen}
              aria-controls={drawerId}
              aria-haspopup="dialog"
              aria-label={mobileMenuOpen ? 'Đóng menu điều hướng' : 'Mở menu điều hướng'}
              className={`am-focus-ring btn-press ${hideOnDesktop} inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#DCE6F7] bg-[#F4F8FE] text-[#0A162E] transition-colors hover:bg-[#EBF2FE]`}
            >
              {mobileMenuOpen ? (
                <CloseXHairlineSvg className="h-4 w-4" />
              ) : (
                <MenuBarsHairlineSvg className="h-4 w-4" />
              )}
            </button>
          </div>
        </header>

        {popoverOpen && (
          <div
            id={lookupPopoverId}
            role="dialog"
            aria-label="Tra cứu nhanh mã đơn Passcode"
            className="popover-enter absolute right-4 top-[calc(100%+8px)] z-50 w-[min(340px,calc(100vw-24px))] space-y-2.5 rounded-2xl border border-[#C4D5F0] bg-white/98 p-3.5 shadow-[0_18px_40px_rgba(11,37,89,0.13)] backdrop-blur-md sm:right-6 xl:right-8"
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
                ref={popoverInputRef}
                type="text"
                value={passcodeDraft}
                onChange={(event) => setPasscodeDraft(event.target.value)}
                placeholder="VD: ASG-2026-001"
                aria-label="Nhập mã đơn Passcode"
                className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[#DCE6F7] bg-white px-3 py-1.5 font-mono text-[16px] text-[#0A162E] outline-none focus:border-[#12489B] focus:ring-2 focus:ring-[#12489B]/20 sm:min-h-[40px] sm:text-xs"
              />
              <button
                type="submit"
                className="btn-press am-focus-ring min-h-[44px] shrink-0 rounded-xl bg-[#0B2559] px-3.5 py-1.5 text-xs font-semibold text-white sm:min-h-[40px]"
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
                      className="btn-press am-focus-ring rounded-lg border border-[#D5E4FA] bg-[#F2F7FF] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#0B2559] hover:bg-[#EBF2FE]"
                    >
                      {code}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 border-t border-[#E6EEF8] pt-2 text-[11.5px]">
              <button
                type="button"
                onClick={() => {
                  setPopoverOpen(false);
                  onOpenLookup();
                }}
                className="am-focus-ring inline-flex items-center gap-1 font-semibold text-[#12489B] hover:text-[#0B2559]"
              >
                <span>Mở Cổng tra cứu đầy đủ</span>
                <ArrowUpRightHairlineSvg className="h-2.5 w-2.5" />
              </button>
              <button
                type="button"
                onClick={(event) => handleSectionClick(event, 'faq')}
                className="am-focus-ring font-medium text-[#586882] hover:text-[#0A162E]"
              >
                Hỏi đáp #FAQ
              </button>
            </div>
          </div>
        )}
      </div>

      {mobileMenuOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className={`fixed inset-0 z-[140] ${hideOnDesktop}`}>
            <div
              aria-hidden="true"
              onClick={() => setMobileMenuOpen(false)}
              className="am-nav-scrim absolute inset-0 bg-[#071636]/55 backdrop-blur-[2px]"
            />

            <div
              ref={drawerRef}
              id={drawerId}
              role="dialog"
              aria-modal="true"
              aria-label="Menu điều hướng"
              className="am-nav-panel absolute right-0 top-0 flex h-full w-[min(420px,100%)] flex-col border-l border-[#E3ECFA] bg-white shadow-[-24px_0_60px_rgba(7,22,54,0.18)]"
            >
              <div className="flex h-16 shrink-0 items-center justify-between border-b border-[#E8F0FB] px-4">
                <span aria-hidden="true">
                  <BrandLogo size="xs" theme="light" />
                </span>
                <button
                  ref={drawerCloseRef}
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Đóng menu điều hướng"
                  className="am-focus-ring btn-press inline-flex h-11 w-11 items-center justify-center rounded-full border border-[#DCE6F7] bg-white text-[#0A162E] transition-colors hover:bg-[#F2F6FD]"
                >
                  <CloseXHairlineSvg className="h-4 w-4" />
                </button>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 pt-3">
                {currentUser && (
                  <div className="mb-4 rounded-2xl border border-[#DCE6F7] bg-[#F8FAFF] p-3.5">
                    <div className="flex items-center gap-3">
                      <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#0B2559] text-xs font-bold text-white">
                        {signedInInitials}
                        <span
                          aria-hidden="true"
                          className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-[#10B981] ring-2 ring-[#F8FAFF]"
                        />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[14px] font-bold text-[#0A162E]">
                            {signedInDisplayName}
                          </span>
                          <span className="shrink-0 rounded-full bg-[#E6EFFD] px-2 py-0.5 text-[10px] font-bold text-[#12489B]">
                            {signedInRoleLabel}
                          </span>
                        </div>
                        {currentUser.email && (
                          <div className="mt-0.5 truncate font-mono text-[11px] text-[#586882]">
                            {currentUser.email}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 flex flex-col gap-2">
                      {canAccessAdminWorkspace ? (
                        <button
                          type="button"
                          onClick={() => {
                            setMobileMenuOpen(false);
                            onSelectAdmin();
                          }}
                          className="am-focus-ring btn-press flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[#0B2559] px-3 text-[13px] font-semibold text-white hover:bg-[#12489B]"
                        >
                          <Briefcase className="h-4 w-4 shrink-0" />
                          <span>Mở Khu làm việc nội bộ</span>
                        </button>
                      ) : onOpenClientPortal ? (
                        <button
                          type="button"
                          onClick={() => {
                            setMobileMenuOpen(false);
                            onOpenClientPortal();
                          }}
                          className="am-focus-ring btn-press flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[#0B2559] px-3 text-[13px] font-semibold text-white hover:bg-[#12489B]"
                        >
                          <LayoutGrid className="h-4 w-4 shrink-0" />
                          <span>Mở Cổng Khách hàng</span>
                        </button>
                      ) : null}

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setMobileMenuOpen(false);
                            onOpenAccountSettings?.();
                          }}
                          className="am-focus-ring btn-press flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[#D3E0F4] bg-white px-3 text-[12.5px] font-semibold text-[#0A162E]"
                        >
                          <Settings className="h-3.5 w-3.5 text-[#586882]" />
                          <span>Tài khoản</span>
                        </button>
                        <button
                          type="button"
                          disabled={drawerLoggingOut}
                          onClick={() => void handleDrawerLogout()}
                          className="am-focus-ring btn-press flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3 text-[12.5px] font-semibold text-rose-700 disabled:opacity-50"
                        >
                          <LogOut className="h-3.5 w-3.5" />
                          <span>{drawerLoggingOut ? 'Đang thoát...' : 'Đăng xuất'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <nav aria-label="Menu điều hướng" className="space-y-1">
                  {DRAWER_PRIMARY_ITEMS.map((item) => {
                    const active = item.home
                      ? activeNav === 'home' && activeSectionId === null
                      : isRouteActive(item.route);
                    return (
                      <a
                        key={item.label}
                        href={item.href}
                        onClick={(event) =>
                          item.home
                            ? handleHomeClick(event)
                            : handleRouteClick(event, item.route as RouteKey)
                        }
                        aria-current={active ? 'page' : undefined}
                        className={drawerLinkClass(active)}
                      >
                        <span>{item.label}</span>
                      </a>
                    );
                  })}

                  <div className="my-3 h-px bg-[#E8F0FB]" aria-hidden="true" />

                  {DRAWER_SECTION_ITEMS.map((item) => {
                    const active = isSectionActive(item.sectionId, item.matchSections);
                    return (
                      <a
                        key={item.label}
                        href={item.href}
                        onClick={(event) =>
                          handleSectionClick(event, item.sectionId as string)
                        }
                        aria-current={active ? 'location' : undefined}
                        className={drawerLinkClass(active)}
                      >
                        <span>{item.label}</span>
                      </a>
                    );
                  })}
                </nav>

                <div className="mt-4 rounded-2xl border border-[#DCE6F7] bg-[#F8FAFF] p-3.5">
                  <div className="font-mono text-[10px] font-semibold uppercase tracking-wide text-[#12489B]">
                    TRA CỨU NHANH ĐƠN HÀNG (#PASSCODE)
                  </div>
                  <form onSubmit={handlePasscodeSubmit} className="mt-1.5 flex items-center gap-1.5">
                    <input
                      type="text"
                      value={passcodeDraft}
                      onChange={(event) => setPasscodeDraft(event.target.value)}
                      placeholder="Nhập mã đơn (VD: ASG-2026-001)"
                      aria-label="Mã đơn Passcode"
                      className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[#DCE6F7] bg-white px-3 py-2 font-mono text-[16px] text-[#0A162E] outline-none focus:border-[#12489B] focus:ring-2 focus:ring-[#12489B]/20"
                    />
                    <button
                      type="submit"
                      className="btn-press am-focus-ring min-h-[44px] shrink-0 rounded-xl bg-[#0B2559] px-4 text-xs font-semibold text-white"
                    >
                      Xem đơn
                    </button>
                  </form>
                </div>

                {!currentUser && (
                  <div className="mt-4 border-t border-[#E8F0FB] pt-4">
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        if (onOpenAuth) onOpenAuth();
                        else onSelectAdmin();
                      }}
                      className="am-focus-ring btn-press flex min-h-[48px] w-full items-center justify-center rounded-xl border border-[#BBD0EE] bg-[#EBF2FE] px-3 text-[14px] font-semibold text-[#0B2559]"
                    >
                      Đăng nhập / Đăng ký
                    </button>
                  </div>
                )}
              </div>

              <div className="shrink-0 border-t border-[#E8F0FB] bg-white px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenOrder();
                  }}
                  className="pill-cta-primary am-focus-ring inline-flex min-h-[48px] w-full items-center justify-center gap-2 px-4 text-[14px] font-semibold"
                >
                  <span>Đặt bài</span>
                  <ArrowUpRightHairlineSvg className="h-3.5 w-3.5 shrink-0" />
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
