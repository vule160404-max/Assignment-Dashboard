import { FormEvent, useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { User, sendEmailVerification, sendPasswordResetEmail, signOut, updateProfile } from 'firebase/auth';
import {
  Bookmark,
  Briefcase,
  CheckCircle2,
  KeyRound,
  LogOut,
  Mail,
  Phone,
  ShieldCheck,
  Trash2,
  User as UserIcon,
  Wallet,
  X,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { removeClientOrderBookmark, updateOwnAccountProfile } from '../../services/teamService';
import { BankSettings, UserProfile } from '../../types/domain';
import { ClientWalletView } from '../client/ClientWalletView';

export type AccountSettingsTab = 'profile' | 'wallet' | 'orders';

interface AccountSettingsModalProps {
  isOpen: boolean;
  user: User | null;
  profile: UserProfile | null;
  canAccessAdminWorkspace: boolean;
  initialTab?: AccountSettingsTab;
  bankSettings?: BankSettings | null;
  onClose: () => void;
  onRefreshProfile: () => Promise<void>;
  onSwitchToAdminWorkspace: () => void;
  onSelectOrderCode?: (code: string) => void;
  onOpenChecker?: () => void;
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
  initialTab = 'profile',
  bankSettings = null,
  onClose,
  onRefreshProfile,
  onSwitchToAdminWorkspace,
  onSelectOrderCode,
  onOpenChecker,
  onToast,
}: AccountSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<AccountSettingsTab>(initialTab);
  const [displayName, setDisplayName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [saving, setSaving] = useState(false);
  const [removingCode, setRemovingCode] = useState<string | null>(null);

  const initialDisplayName = profile?.displayName || user?.displayName || '';
  const initialPhoneNumber = profile?.phoneNumber || '';
  const isProfileDirty =
    displayName.trim() !== initialDisplayName.trim() ||
    phoneNumber.trim() !== initialPhoneNumber.trim();

  const requestClose = useCallback(() => {
    if (activeTab === 'profile' && isProfileDirty && !saving) {
      const ok = window.confirm('Bạn có thay đổi chưa lưu trong hồ sơ. Vẫn muốn đóng?');
      if (!ok) return;
    }
    onClose();
  }, [activeTab, isProfileDirty, saving, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab);
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (!isOpen) return;
    setDisplayName(profile?.displayName || user?.displayName || '');
    setPhoneNumber(profile?.phoneNumber || '');
  }, [isOpen, profile, user]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') requestClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, requestClose]);

  if (!isOpen || !user || typeof document === 'undefined') return null;

  const roleLabel = ROLE_LABELS[profile?.role || 'client'] || 'Khách hàng';
  const savedCodes = profile?.savedOrderCodes || [];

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

  const handleRemoveOrderCode = async (code: string) => {
    setRemovingCode(code);
    try {
      await removeClientOrderBookmark(user.uid, savedCodes, code);
      await onRefreshProfile();
      onToast(`Đã bỏ lưu mã đơn #${code}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể bỏ lưu mã đơn.');
    } finally {
      setRemovingCode(null);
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
      onClick={requestClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`modal-panel w-full ${
          activeTab === 'wallet' ? 'max-w-3xl' : 'max-w-lg'
        } bg-white rounded-3xl border border-slate-200 shadow-2xl overflow-hidden transition-all`}
      >
        <div className="px-6 py-4 bg-[#0B2559] text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-sky-400/20 border border-sky-300/30 text-sky-300 flex items-center justify-center shrink-0">
              <UserIcon className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-bold truncate">Tài khoản &amp; Ví dịch vụ</h2>
              <p className="text-[11px] text-sky-200/80 truncate">
                {user.email} · {roleLabel}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={requestClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-white/75 hover:text-white hover:bg-white/10 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal tabs */}
        <div className="px-6 pt-3 pb-2 bg-slate-50/90 border-b border-slate-200 flex items-center gap-1.5 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('profile')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors shrink-0 ${
              activeTab === 'profile'
                ? 'bg-[#0B2559] text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-200/70'
            }`}
          >
            <UserIcon className="w-3.5 h-3.5" />
            <span>Hồ sơ &amp; Bảo mật</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('wallet')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors shrink-0 ${
              activeTab === 'wallet'
                ? 'bg-[#0B2559] text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-200/70'
            }`}
          >
            <Wallet className="w-3.5 h-3.5" />
            <span>Ví dịch vụ</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('orders')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors shrink-0 ${
              activeTab === 'orders'
                ? 'bg-[#0B2559] text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-200/70'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5" />
            <span>Đơn đã lưu</span>
            {savedCodes.length > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
                  activeTab === 'orders' ? 'bg-white/20 text-white' : 'bg-blue-100 text-[#12489B]'
                }`}
              >
                {savedCodes.length}
              </span>
            )}
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[78vh] overflow-y-auto">
          {activeTab === 'profile' && (
            <>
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
            </>
          )}

          {activeTab === 'wallet' && (
            <ClientWalletView
              currentUser={user}
              bankSettings={bankSettings}
              onOpenAuth={onClose}
              onOpenChecker={() => {
                onClose();
                onOpenChecker?.();
              }}
            />
          )}

          {activeTab === 'orders' && (
            <div className="space-y-4">
              <div className="text-xs text-slate-600">
                Các mã đơn hàng bạn đã ghim để tra cứu nhanh tiến độ và tải bản giao.
              </div>
              {savedCodes.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-8 text-center space-y-2">
                  <Bookmark className="w-6 h-6 text-slate-400 mx-auto" />
                  <p className="text-xs font-semibold text-slate-700">Chưa có mã đơn nào được lưu</p>
                  <p className="text-[11px] text-slate-500">
                    Tra cứu đơn bằng Mã đơn + Passcode trong Cổng Khách hàng để ghim tự động vào đây.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {savedCodes.map((code) => (
                    <div
                      key={code}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5"
                    >
                      {onSelectOrderCode ? (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onSelectOrderCode(code);
                          }}
                          className="text-xs font-mono font-bold text-[#12489B] hover:underline text-left"
                        >
                          #{code}
                        </button>
                      ) : (
                        <a
                          href={`/tra-cuu?code=${encodeURIComponent(code)}`}
                          onClick={onClose}
                          className="text-xs font-mono font-bold text-[#12489B] hover:underline"
                        >
                          #{code}
                        </a>
                      )}
                      <button
                        type="button"
                        disabled={removingCode === code}
                        onClick={() => void handleRemoveOrderCode(code)}
                        aria-label={`Bỏ lưu mã đơn ${code}`}
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Bỏ lưu</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
