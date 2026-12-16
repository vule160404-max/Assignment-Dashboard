import { useEffect, useRef, useState } from 'react';
import { signOut, User } from 'firebase/auth';
import {
  Bookmark,
  Briefcase,
  ChevronDown,
  LogOut,
  Settings,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { UserProfile } from '../../types/domain';

interface AccountDropdownPillProps {
  user: User;
  profile: UserProfile | null;
  walletBalance: number | null;
  canAccessAdminWorkspace?: boolean;
  onOpenProfile: () => void;
  onOpenWallet: () => void;
  onOpenSavedOrders: () => void;
  onSwitchToAdmin?: () => void;
  onToast?: (msg: string) => void;
}

const ROLE_LABELS: Record<string, string> = {
  owner: 'Chủ hệ thống',
  admin: 'Quản trị viên',
  staff: 'CTV nội bộ',
  client: 'Khách hàng',
};

function formatVndCompact(val: number | null): string {
  if (val === null) return 'Ví';
  return `${new Intl.NumberFormat('vi-VN').format(Math.trunc(val))}đ`;
}

export function AccountDropdownPill({
  user,
  profile,
  walletBalance,
  canAccessAdminWorkspace = false,
  onOpenProfile,
  onOpenWallet,
  onOpenSavedOrders,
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
  const roleLabel = ROLE_LABELS[profile?.role || 'client'] || 'Khách hàng';
  const savedCount = profile?.savedOrderCodes?.length ?? 0;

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
        onClick={() => setOpen((prev) => !prev)}
        className="btn-press inline-flex h-9 shrink-0 cursor-pointer select-none items-center gap-2 whitespace-nowrap rounded-full border border-[#12489B]/20 bg-[#F3F7FE] px-3 text-xs font-bold text-[#0B2559] transition-[background-color,border-color,box-shadow] duration-150 hover:border-[#12489B]/45 hover:bg-[#E8F1FE]"
      >
        <UserCheck className="h-3.5 w-3.5 shrink-0 text-[#12489B]" />
        <span className="max-w-[115px] truncate sm:max-w-[150px]">{displayName}</span>
        <span aria-hidden="true" className="text-slate-300">
          |
        </span>
        {walletBalance === null ? (
          <span
            aria-label="Đang tải số dư ví"
            className="inline-block h-3 w-11 rounded bg-slate-200/90 animate-pulse"
          />
        ) : (
          <span className="font-mono tabular-nums text-[#059669]">
            {formatVndCompact(walletBalance)}
          </span>
        )}
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-slate-500 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="menu"
          className="am-popover-enter absolute right-0 top-full z-50 mt-2.5 w-[268px] origin-top-right overflow-hidden rounded-2xl border border-[#0B1528]/14 bg-white text-[#0B1528] shadow-[0_18px_42px_-12px_rgba(11,37,89,0.2)]"
        >
          <div className="border-b border-slate-100 bg-[#FAFBFD] px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <span className="rounded-full bg-[#E8F1FE] px-2 py-0.5 text-[10.5px] font-bold text-[#12489B]">
                {roleLabel}
              </span>
              <span className="inline-flex items-center gap-1 font-mono text-xs font-bold tabular-nums text-[#059669]">
                <Wallet className="h-3.5 w-3.5" />
                {formatVndCompact(walletBalance)}
              </span>
            </div>
            <div className="mt-1.5 truncate text-xs font-bold text-[#06162D]">
              {displayName}
            </div>
            {user.email && (
              <div className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                {user.email}
              </div>
            )}
          </div>

          <div className="p-1.5 space-y-0.5">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onOpenProfile();
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#06162D] transition-colors hover:bg-[#F3F7FE] hover:text-[#1D4ED8]"
            >
              <Settings className="h-4 w-4 shrink-0 text-slate-500" />
              <span>Cài đặt tài khoản</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onOpenWallet();
              }}
              className="flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#06162D] transition-colors hover:bg-[#F3F7FE] hover:text-[#1D4ED8]"
            >
              <span className="flex items-center gap-2.5">
                <Wallet className="h-4 w-4 shrink-0 text-slate-500" />
                <span>Ví dịch vụ &amp; Nạp VietQR</span>
              </span>
              {walletBalance !== null && (
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-700">
                  {formatVndCompact(walletBalance)}
                </span>
              )}
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onOpenSavedOrders();
              }}
              className="flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#06162D] transition-colors hover:bg-[#F3F7FE] hover:text-[#1D4ED8]"
            >
              <span className="flex items-center gap-2.5">
                <Bookmark className="h-4 w-4 shrink-0 text-slate-500" />
                <span>Đơn đã lưu</span>
              </span>
              {savedCount > 0 && (
                <span className="rounded-full bg-blue-50 px-2 py-0.5 font-mono text-[10px] font-bold text-[#12489B]">
                  {savedCount}
                </span>
              )}
            </button>

            {canAccessAdminWorkspace && onSwitchToAdmin && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onSwitchToAdmin();
                }}
                className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#0B2559] transition-colors hover:bg-[#F3F7FE] hover:text-[#1D4ED8]"
              >
                <Briefcase className="h-4 w-4 shrink-0 text-[#12489B]" />
                <span>Khu làm việc nội bộ</span>
              </button>
            )}

            <div className="my-1 border-t border-slate-100" />

            <button
              type="button"
              role="menuitem"
              disabled={loggingOut}
              onClick={() => void handleLogout()}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50 disabled:opacity-50"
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
