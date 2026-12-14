import { FormEvent, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  LogIn,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { auth, mapFirebaseAuthError } from '../../lib/firebase';
import { ensureClientOrTeamProfile } from '../../services/teamService';
import { UserProfile } from '../../types/domain';
import { BrandLogo } from './BrandLogo';

interface UnifiedAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (profile: UserProfile | null) => void;
  onSwitchToTeamInvite?: () => void;
  onToast: (msg: string) => void;
  noticeText?: string | null;
}

function GoogleGIcon() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

export function UnifiedAuthModal({
  isOpen,
  onClose,
  onSuccess,
  onSwitchToTeamInvite,
  onToast,
  noticeText,
}: UnifiedAuthModalProps) {
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const handleGoogleSignIn = async () => {
    setErrorMsg('');
    setBusy(true);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const cred = await signInWithPopup(auth, provider);
      const profile = await ensureClientOrTeamProfile(cred.user);
      onToast('Đăng nhập Google thành công.');
      onSuccess(profile);
      onClose();
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      setErrorMsg(mapped.message);
    } finally {
      setBusy(false);
    }
  };

  const handleEmailLogin = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setErrorMsg('Vui lòng nhập đầy đủ Email và Mật khẩu.');
      return;
    }
    setBusy(true);
    try {
      const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
      const profile = await ensureClientOrTeamProfile(cred.user);
      onToast('Đăng nhập tài khoản thành công.');
      onSuccess(profile);
      onClose();
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      setErrorMsg(mapped.message);
    } finally {
      setBusy(false);
    }
  };

  const handleClientRegister = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = displayName.trim();
    if (!cleanName || !cleanEmail || !password) {
      setErrorMsg('Vui lòng nhập đầy đủ Họ tên, Email và Mật khẩu.');
      return;
    }
    if (password.length < 6) {
      setErrorMsg('Mật khẩu cần tối thiểu 6 ký tự.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg('Mật khẩu nhập lại không khớp.');
      return;
    }
    setBusy(true);
    try {
      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
      await updateProfile(cred.user, { displayName: cleanName }).catch(() => undefined);
      await sendEmailVerification(cred.user).catch(() => undefined);
      const profile = await ensureClientOrTeamProfile(cred.user, {
        displayName: cleanName,
        phoneNumber,
      });
      onToast('Đăng ký tài khoản thành công. Vui lòng kiểm tra email để xác minh.');
      onSuccess(profile);
      onClose();
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      setErrorMsg(mapped.message);
    } finally {
      setBusy(false);
    }
  };

  const handleForgotPassword = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMsg('Nhập Email hợp lệ ở ô phía trên trước khi bấm Quên mật khẩu.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      onToast(`Đã gửi liên kết đặt lại mật khẩu tới ${cleanEmail}.`);
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      setErrorMsg(mapped.message);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Đăng nhập tài khoản AssignTrack"
      className="modal-backdrop fixed inset-0 z-[115] bg-[#071636]/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="modal-panel w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-2xl overflow-hidden"
      >
        <div className="px-6 py-4 bg-[#0B2559] text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <BrandLogo size="sm" theme="dark" />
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
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#F3F7FE] px-3 py-1 text-[11px] font-bold text-[#12489B] ring-1 ring-[#12489B]/20">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>CỔNG ĐĂNG NHẬP HỢP NHẤT · KHÁCH HÀNG &amp; ĐỘI NGŨ</span>
            </div>
            <h2 className="text-xl font-bold text-slate-900">
              {tab === 'login' ? 'Đăng nhập AssignTrack' : 'Tạo tài khoản Khách hàng'}
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              {noticeText ||
                'Đăng nhập để quét toàn bài chuẩn Turnitin (không giới hạn 250 từ), xuất 2 báo cáo PDF và đồng bộ lịch sử đơn hàng.'}
            </p>
          </div>

          {/* Google 1-Tap CTA */}
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleGoogleSignIn()}
            className="btn-press flex min-h-[46px] w-full items-center justify-center gap-2.5 rounded-xl border border-[#12489B]/30 bg-white px-4 py-2.5 text-sm font-bold text-[#0A162E] shadow-[0_2px_0_#DCE5FA] hover:border-[#12489B] hover:bg-[#F3F7FE] disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <GoogleGIcon />}
            <span>Tiếp tục với tài khoản Google</span>
          </button>

          <div className="relative flex items-center py-0.5">
            <div className="flex-grow border-t border-slate-200" />
            <span className="mx-3 shrink text-[11px] font-medium uppercase tracking-wider text-slate-400">
              Hoặc dùng Email
            </span>
            <div className="flex-grow border-t border-slate-200" />
          </div>

          {/* Login / Register Tab Switcher */}
          <div className="grid grid-cols-2 rounded-xl bg-slate-100 p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setTab('login');
                setErrorMsg('');
              }}
              className={`rounded-lg py-1.5 inline-flex items-center justify-center gap-1.5 transition-colors ${
                tab === 'login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Đăng nhập</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('register');
                setErrorMsg('');
              }}
              className={`rounded-lg py-1.5 inline-flex items-center justify-center gap-1.5 transition-colors ${
                tab === 'register' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Đăng ký mới</span>
            </button>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {tab === 'login' ? (
            <form onSubmit={(e) => void handleEmailLogin(e)} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#12489B] focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-slate-700">Mật khẩu</label>
                  <button
                    type="button"
                    onClick={() => void handleForgotPassword()}
                    className="text-[11px] font-medium text-[#12489B] hover:underline"
                  >
                    Quên mật khẩu?
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-xl border border-slate-200 pl-3.5 pr-10 py-2.5 text-sm text-slate-900 focus:border-[#12489B] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label="Hiện/ẩn mật khẩu"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="btn-oxford w-full rounded-xl py-2.5 text-sm font-bold disabled:opacity-60"
              >
                {busy ? 'Đang đăng nhập...' : 'Đăng nhập ngay'}
              </button>
            </form>
          ) : (
            <form onSubmit={(e) => void handleClientRegister(e)} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Họ tên / Biệt danh
                  </label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="VD: Minh Anh"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#12489B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    SĐT / Zalo (tùy chọn)
                  </label>
                  <input
                    type="tel"
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder="09xx..."
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#12489B] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm text-slate-900 focus:border-[#12489B] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Mật khẩu
                  </label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Tối thiểu 6 ký tự"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#12489B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nhập lại mật khẩu
                  </label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#12489B] focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="btn-oxford w-full rounded-xl py-2.5 text-sm font-bold disabled:opacity-60"
              >
                {busy ? 'Đang tạo tài khoản...' : 'Tạo tài khoản Khách hàng'}
              </button>
            </form>
          )}

          <div className="rounded-2xl bg-[#F7FAFF] p-3.5 text-[11.5px] text-slate-600 ring-1 ring-[#E2ECFC] space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-[#0B2559]">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>Quyền lợi sau khi đăng nhập:</span>
            </div>
            <p className="leading-relaxed">
              Mở khóa tải file (.docx, .pdf, .txt) kiểm tra AI &amp; Đạo văn chuẩn Turnitin toàn bài,
              xuất 2 file PDF báo cáo gốc và lưu mã đơn hàng theo dõi trực tuyến.
            </p>
            {onSwitchToTeamInvite && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSwitchToTeamInvite();
                }}
                className="text-[11px] font-semibold text-[#12489B] hover:underline pt-0.5"
              >
                Thành viên đội ngũ có mã mời nội bộ? Kích hoạt tại đây →
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
