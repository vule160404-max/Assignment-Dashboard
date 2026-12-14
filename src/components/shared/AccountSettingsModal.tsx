import { FormEvent, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { User, sendEmailVerification, sendPasswordResetEmail, signOut, updateProfile } from 'firebase/auth';
import {
  Briefcase,
  CheckCircle2,
  KeyRound,
  LogOut,
  Mail,
  Phone,
  ShieldCheck,
  User as UserIcon,
  X,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { updateOwnAccountProfile } from '../../services/teamService';
import { UserProfile } from '../../types/domain';

interface AccountSettingsModalProps {
  isOpen: boolean;
  user: User | null;
  profile: UserProfile | null;
  canAccessAdminWorkspace: boolean;
  onClose: () => void;
  onRefreshProfile: () => Promise<void>;
  onSwitchToAdminWorkspace: () => void;
  onToast: (msg: string) => void;
}

const ROLE_LABELS: Record<string, string> = {
  owner: 'Chủ hệ thống',
  admin: 'Quản trị viên',
  staff: 'CTV nội bộ',
  client: 'Khách hàng',
};

export function AccountSettingsModal({
  isOpen,
  user,
  profile,
  canAccessAdminWorkspace,
  onClose,
  onRefreshProfile,
  onSwitchToAdminWorkspace,
  onToast,
}: AccountSettingsModalProps) {
  const [displayName, setDisplayName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setDisplayName(profile?.displayName || user?.displayName || '');
    setPhoneNumber(profile?.phoneNumber || '');
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, profile, user, onClose]);

  if (!isOpen || !user || typeof document === 'undefined') return null;

  const roleLabel = ROLE_LABELS[profile?.role || 'client'] || 'Khách hàng';

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) {
      onToast('Tên hiển thị không được để trống.');
      return;
    }
    setSaving(true);
    try {
      await updateProfile(user, { displayName: displayName.trim() }).catch(() => undefined);
      await updateOwnAccountProfile(user.uid, {
        displayName: displayName.trim(),
        phoneNumber: phoneNumber.trim(),
      });
      await onRefreshProfile();
      onToast('Đã cập nhật thông tin tài khoản cá nhân.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể lưu thay đổi.');
    } finally {
      setSaving(false);
    }
  };

  const handleSendReset = async () => {
    if (!user.email) return;
    try {
      await sendPasswordResetEmail(auth, user.email);
      onToast(`Đã gửi liên kết đổi mật khẩu tới ${user.email}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể gửi email đổi mật khẩu.');
    }
  };

  const handleVerifyEmail = async () => {
    try {
      await sendEmailVerification(user);
      onToast('Đã gửi lại email xác minh tài khoản.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể gửi email xác minh.');
    }
  };

  const handleLogout = async () => {
    await signOut(auth);
    onToast('Đã đăng xuất tài khoản.');
    onClose();
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Cài đặt tài khoản cá nhân"
      className="modal-backdrop fixed inset-0 z-[115] bg-[#071636]/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="modal-panel w-full max-w-lg bg-white rounded-3xl border border-slate-200 shadow-2xl overflow-hidden"
      >
        <div className="px-6 py-4 bg-[#0B2559] text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-sky-400/20 border border-sky-300/30 text-sky-300 flex items-center justify-center">
              <UserIcon className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-base font-bold">Cài đặt tài khoản cá nhân</h2>
              <p className="text-[11px] text-sky-200/80">
                {user.email} · {roleLabel}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-white/75 hover:text-white hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          {canAccessAdminWorkspace && (
            <div className="rounded-2xl border border-[#12489B]/25 bg-[#F4F8FE] p-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#0B2559]">
                  Quyền truy cập Khu làm việc nội bộ ({roleLabel})
                </div>
                <p className="text-[11.5px] text-slate-600 mt-0.5">
                  Chuyển sang giao diện xử lý đơn hàng, cài đặt ngân hàng và công cụ nội bộ.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSwitchToAdminWorkspace();
                }}
                className="btn-oxford shrink-0 inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold"
              >
                <Briefcase className="w-3.5 h-3.5" />
                <span>Mở Khu làm việc</span>
              </button>
            </div>
          )}

          <form onSubmit={(e) => void handleSave(e)} className="space-y-3.5">
            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1">
                <UserIcon className="w-3.5 h-3.5 text-slate-400" />
                <span>Tên hiển thị</span>
              </label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm text-slate-900 focus:border-[#12489B] focus:outline-none"
              />
            </div>

            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1">
                <Phone className="w-3.5 h-3.5 text-slate-400" />
                <span>Số điện thoại / Zalo liên hệ</span>
              </label>
              <input
                type="tel"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="09xx..."
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm text-slate-900 focus:border-[#12489B] focus:outline-none"
              />
            </div>

            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1">
                <Mail className="w-3.5 h-3.5 text-slate-400" />
                <span>Email tài khoản</span>
              </label>
              <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-600">
                <span className="truncate">{user.email}</span>
                {user.emailVerified ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 shrink-0">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Đã xác minh
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleVerifyEmail()}
                    className="font-semibold text-amber-700 hover:underline shrink-0"
                  >
                    Gửi email xác minh
                  </button>
                )}
              </div>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="btn-oxford w-full rounded-xl py-2.5 text-sm font-bold disabled:opacity-60"
            >
              {saving ? 'Đang lưu...' : 'Lưu thông tin tài khoản'}
            </button>
          </form>

          {profile?.savedOrderCodes && profile.savedOrderCodes.length > 0 && (
            <div className="pt-3 border-t border-slate-200 space-y-2">
              <div className="text-xs font-semibold text-slate-700">
                Mã đơn hàng đã lưu ({profile.savedOrderCodes.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {profile.savedOrderCodes.map((code) => (
                  <a
                    key={code}
                    href={`/tra-cuu?code=${encodeURIComponent(code)}`}
                    onClick={onClose}
                    className="inline-flex items-center px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-200 text-[11px] font-mono font-semibold text-[#12489B] hover:bg-blue-100"
                  >
                    #{code}
                  </a>
                ))}
              </div>
            </div>
          )}

          <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => void handleSendReset()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <KeyRound className="w-3.5 h-3.5 text-slate-500" />
              <span>Đổi mật khẩu qua Email</span>
            </button>

            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Đăng xuất</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>Dữ liệu tài khoản được bảo mật và chỉ phục vụ xác thực, tra cứu đơn hàng của bạn.</span>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
