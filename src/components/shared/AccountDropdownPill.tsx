import { useEffect, useRef, useState } from 'react';
import { signOut, User } from 'firebase/auth';
import {
  ArrowUpRight,
  Bookmark,
  Briefcase,
  ChevronDown,
  LayoutGrid,
  LogOut,
  Settings,
  Wallet,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { UserProfile } from '../../types/domain';

interface AccountDropdownPillProps {
  user: User;
  profile: UserProfile | null;
  walletBalance?: number | null;
  showWalletInTrigger?: boolean;
  compactAtLg?: boolean;
  canAccessAdminWorkspace?: boolean;
  onOpenProfile: () => void;
  onOpenWallet?: () => void;
  onOpenSavedOrders?: () => void;
  onOpenClientPortal?: () => void;
  onSwitchToAdmin?: () => void;
  onToast?: (msg: string) => void;
}

const ROLE_LABELS: Record<string, string> = {
  owner: 'Chủ hệ thống',
  admin: 'Quản trị viên',
  staff: 'CTV nội bộ',
  client: 'Khách hàng',
};

function formatVndCompact(val: number | null | undefined): string {
  if (val === null || val === undefined) return 'Ví';
  return `${new Intl.NumberFormat('vi-VN').format(Math.trunc(val))}đ`;
}

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'AM';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

export function AccountDropdownPill({
  user,
  profile,
  walletBalance,
  showWalletInTrigger = true,
  compactAtLg = false,
  canAccessAdminWorkspace = false,
  onOpenProfile,
  onOpenWallet,
  onOpenSavedOrders,
  onOpenClientPortal,
  onSwitchToAdmin,
  onToast,
}: AccountDropdownPillProps) {
  const [open, setOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  const displayName =
    profile?.displayName ||
    user.displayName ||
    (user.email ? user.email.split('@')[0] : 'Tài khoản');
  const initials = getInitials(displayName);
  const roleLabel = ROLE_LABELS[profile?.role || 'client'] || 'Khách hàng';
  const savedCount = profile?.savedOrderCodes?.length ?? 0;
  const hasWalletProp = walletBalance !== undefined;
  const handleWallet = onOpenWallet ?? onOpenProfile;
  const handleSavedOrders = onOpenSavedOrders ?? onOpenProfile;

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await signOut(auth);
      setOpen(false);
      onToast?.('Đã đăng xuất tài khoản.');
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`Tài khoản ${displayName}`}
        onClick={() => setOpen((prev) => !prev)}
        className={`am-focus-ring btn-press inline-flex h-9 shrink-0 cursor-pointer select-none items-center gap-2 whitespace-nowrap rounded-full border pl-1.5 pr-2.5 text-[13px] font-semibold text-[#0A162E] transition-[background-color,border-color,box-shadow] duration-150 ${
          open
            ? 'border-[#12489B]/40 bg-[#F3F7FE] shadow-[0_2px_10px_rgba(11,37,89,0.08)]'
            : 'border-[#DCE6F7] bg-white hover:border-[#B6CCEC] hover:bg-[#F8FAFF]'
        }`}
      >
        <span className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0B2559] text-[10.5px] font-bold tracking-tight text-white">
          {initials}
          <span
            aria-hidden="true"
            className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full bg-[#10B981] ring-[1.5px] ring-white"
          />
        </span>

        <span
          className={`truncate ${
            compactAtLg
              ? 'hidden xl:inline max-w-[104px] 2xl:max-w-[136px]'
              : 'max-w-[104px] sm:max-w-[144px]'
          }`}
        >
          {displayName}
        </span>

        {showWalletInTrigger && hasWalletProp && (
          <>
            <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-[#D3E0F4]" />
            {walletBalance === null ? (
              <span
                aria-label="Đang tải số dư ví"
                className="inline-block h-3 w-11 rounded bg-slate-200/90 animate-pulse"
              />
            ) : (
              <span className="font-mono text-[12px] font-bold tabular-nums text-[#059669]">
                {formatVndCompact(walletBalance)}
              </span>
            )}
          </>
        )}

        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[#586882] transition-transform duration-150 ${
            open ? 'rotate-180 text-[#0B2559]' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="menu"
          className="am-popover-enter absolute right-0 top-full z-50 mt-2 w-[280px] origin-top-right overflow-hidden rounded-2xl border border-[#DCE6F7] bg-white text-[#0A162E] shadow-[0_20px_48px_-12px_rgba(11,37,89,0.18)]"
        >
          <div className="border-b border-[#EDF3FC] bg-[#F8FAFF] px-4 py-3.5">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0B2559] text-xs font-bold text-white shadow-xs">
                {initials}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[13px] font-bold text-[#0A162E]">
                    {displayName}
                  </span>
                  <span className="shrink-0 rounded-full bg-[#E6EFFD] px-2 py-0.5 text-[10px] font-bold text-[#12489B]">
                    {roleLabel}
                  </span>
                </div>
                {user.email && (
                  <div className="mt-0.5 truncate font-mono text-[11px] text-[#586882]">
                    {user.email}
                  </div>
                )}
              </div>
            </div>

            {hasWalletProp && (
              <div className="mt-2.5 flex items-center justify-between rounded-xl border border-[#DCE6F7]/80 bg-white px-3 py-1.5">
                <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[#475874]">
                  <Wallet className="h-3.5 w-3.5 text-[#12489B]" />
                  <span>Số dư ví</span>
                </span>
                {walletBalance === null ? (
                  <span className="inline-block h-3.5 w-14 rounded bg-slate-200 animate-pulse" />
                ) : (
                  <span className="font-mono text-xs font-bold tabular-nums text-[#059669]">
                    {formatVndCompact(walletBalance)}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="p-1.5 space-y-0.5">
            {canAccessAdminWorkspace && onSwitchToAdmin ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onSwitchToAdmin();
                }}
                className="am-focus-ring flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl bg-[#EEF4FF] px-3 py-2.5 text-left text-[12.5px] font-bold text-[#0B2559] transition-colors hover:bg-[#E0ECFF]"
              >
                <span className="flex items-center gap-2.5">
                  <Briefcase className="h-4 w-4 shrink-0 text-[#12489B]" />
                  <span>Khu làm việc nội bộ</span>
                </span>
                <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[#12489B]" />
              </button>
            ) : onOpenClientPortal ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onOpenClientPortal();
                }}
                className="am-focus-ring flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl bg-[#EEF4FF] px-3 py-2.5 text-left text-[12.5px] font-bold text-[#0B2559] transition-colors hover:bg-[#E0ECFF]"
              >
                <span className="flex items-center gap-2.5">
                  <LayoutGrid className="h-4 w-4 shrink-0 text-[#12489B]" />
                  <span>Cổng Khách hàng</span>
                </span>
                <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[#12489B]" />
              </button>
            ) : null}

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onOpenProfile();
              }}
              className="am-focus-ring flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[12.5px] font-semibold text-[#0A162E] transition-colors hover:bg-[#F3F7FE] hover:text-[#12489B]"
            >
              <Settings className="h-4 w-4 shrink-0 text-[#586882]" />
              <span>Cài đặt tài khoản</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                handleWallet();
              }}
              className="am-focus-ring flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-[12.5px] font-semibold text-[#0A162E] transition-colors hover:bg-[#F3F7FE] hover:text-[#12489B]"
            >
              <span className="flex items-center gap-2.5">
                <Wallet className="h-4 w-4 shrink-0 text-[#586882]" />
                <span>Ví dịch vụ &amp; Nạp VietQR</span>
              </span>
              {hasWalletProp && walletBalance !== null && (
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums text-emerald-700">
                  {formatVndCompact(walletBalance)}
                </span>
              )}
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                handleSavedOrders();
              }}
              className="am-focus-ring flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-[12.5px] font-semibold text-[#0A162E] transition-colors hover:bg-[#F3F7FE] hover:text-[#12489B]"
            >
              <span className="flex items-center gap-2.5">
                <Bookmark className="h-4 w-4 shrink-0 text-[#586882]" />
                <span>Đơn đã lưu</span>
              </span>
              {savedCount > 0 && (
                <span className="rounded-full bg-[#EBF2FE] px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums text-[#12489B]">
                  {savedCount}
                </span>
              )}
            </button>

            <div className="my-1 border-t border-[#EDF3FC]" />

            <button
              type="button"
              role="menuitem"
              disabled={loggingOut}
              onClick={() => void handleLogout()}
              className="am-focus-ring flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[12.5px] font-semibold text-rose-700 transition-colors hover:bg-rose-50 disabled:opacity-50"
            >
              <LogOut className="h-4 w-4 shrink-0" />
              <span>{loggingOut ? 'Đang thoát...' : 'Đăng xuất'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
