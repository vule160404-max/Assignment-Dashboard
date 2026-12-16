import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Copy,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { BankSettings } from '../../types/domain';
import { buildVietQrUrl, copyTextToClipboard, formatVnd } from '../../lib/utils';
import {
  fetchMyWallet,
  TURNITIN_CHECK_PRICE_VND,
  WalletMeResponse,
} from '../../services/walletClient';

interface ClientWalletViewProps {
  currentUser: User | null;
  bankSettings: BankSettings | null;
  onOpenAuth: () => void;
  onOpenChecker: () => void;
}

const TOPUP_PRESETS = [20_000, 50_000, 100_000, 200_000];

export function ClientWalletView({
  currentUser,
  bankSettings,
  onOpenAuth,
  onOpenChecker,
}: ClientWalletViewProps) {
  const [wallet, setWallet] = useState<WalletMeResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedAmount, setSelectedAmount] = useState<number>(50_000);
  const [amountInput, setAmountInput] = useState<string>('50000');
  const [qrImgError, setQrImgError] = useState(false);
  const [copiedField, setCopiedField] = useState<string>('');

  const loadWallet = useCallback(async (silent = false) => {
    if (!currentUser) {
      setWallet(null);
      return;
    }
    if (!silent) setLoading(true);
    setError('');
    try {
      const data = await fetchMyWallet();
      setWallet(data);
      window.dispatchEvent(
        new CustomEvent('assignmart:wallet-updated', { detail: { balance: data.balance } })
      );
    } catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : 'Không thể tải dữ liệu Ví.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [currentUser]);

  useEffect(() => {
    void loadWallet(false);
  }, [loadWallet]);

  // Poll balance every 8s while viewing Wallet tab so VietQR top-up reflects automatically
  useEffect(() => {
    if (!currentUser) return;
    const id = window.setInterval(() => {
      void loadWallet(true);
    }, 8000);
    return () => window.clearInterval(id);
  }, [currentUser, loadWallet]);

  const handleCopy = async (key: string, val: string) => {
    if (!val) return;
    const ok = await copyTextToClipboard(val);
    if (ok) {
      setCopiedField(key);
      window.setTimeout(() => setCopiedField(''), 1800);
    }
  };

  if (!currentUser) {
    return (
      <div className="max-w-2xl mx-auto bg-white border border-zinc-200/90 rounded-2xl p-8 text-center space-y-4 shadow-xs">
        <div className="w-12 h-12 rounded-2xl bg-blue-50 border border-blue-100 flex items-center justify-center mx-auto text-[#12489B]">
          <Wallet className="w-6 h-6" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-lg font-bold text-slate-900">Ví dịch vụ AssignMart</h2>
          <p className="text-xs text-zinc-600 leading-relaxed max-w-md mx-auto">
            Đăng nhập tài khoản để xem số dư ví, nạp tiền VietQR tự động 24/7 và sử dụng{' '}
            <strong className="text-slate-900">
              Check AI &amp; Đạo văn Turnitin ({formatVnd(TURNITIN_CHECK_PRICE_VND)}/lượt)
            </strong>{' '}
            cùng các dịch vụ sắp ra mắt.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenAuth}
          className="btn-press inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold bg-[#12489B] hover:bg-[#0B2559] text-white rounded-xl shadow-xs"
        >
          Đăng nhập / Tạo tài khoản
        </button>
      </div>
    );
  }

  const dynamicQrUrl =
    wallet && bankSettings
      ? buildVietQrUrl({
          bankBin: bankSettings.vietqrBankBin || bankSettings.bankName,
          accountNumber: bankSettings.accountNumber,
          accountName: bankSettings.accountName,
          amount: Math.max(10_000, selectedAmount),
          addInfo: wallet.topupCode,
          template: bankSettings.vietqrTemplate || 'compact2',
        })
      : '';
  const qrUrl =
    bankSettings?.qrMode === 'uploaded_default' && bankSettings?.uploadedQrUrl
      ? bankSettings.uploadedQrUrl
      : dynamicQrUrl || bankSettings?.uploadedQrUrl || '';

  useEffect(() => {
    setQrImgError(false);
  }, [qrUrl]);

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      {/* Top Balance Banner */}
      <div className="bg-gradient-to-br from-[#0B2559] via-[#12489B] to-[#1D4ED8] text-white rounded-2xl p-5 sm:p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-blue-200">
              <Wallet className="w-3.5 h-3.5" />
              <span>Số dư Ví khách hàng</span>
            </div>
            <div className="text-3xl font-bold font-mono tabular-nums tracking-tight">
              {wallet ? formatVnd(wallet.balance) : loading ? '...' : '0 đ'}
            </div>
            <p className="text-xs text-blue-100/90">
              {wallet?.isInternalFree
                ? 'Tài khoản nội bộ (Admin/Staff) · Check Turnitin miễn phí nội bộ.'
                : `Phí Check AI & Đạo văn Turnitin: ${formatVnd(TURNITIN_CHECK_PRICE_VND)} / lượt (kèm 2 báo cáo PDF).`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadWallet(false)}
              disabled={loading}
              className="btn-press inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-white/15 hover:bg-white/25 text-white border border-white/20 rounded-xl"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Làm mới</span>
            </button>
            <button
              type="button"
              onClick={onOpenChecker}
              className="btn-press inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white text-[#0B2559] hover:bg-blue-50 rounded-xl shadow-xs"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#12489B]" />
              <span>Check AI &amp; Đạo văn (20k)</span>
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {error}
        </div>
      )}

      {/* VietQR Top-Up Card (2x Large QR + Controls) */}
      <div className="bg-white border border-[#DCE5FA] rounded-2xl p-5 sm:p-6 shadow-[0_6px_22px_-14px_rgba(11,37,89,0.12)] space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3.5">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              Nạp tiền vào Ví (VietQR tự động 24/7)
            </h3>
            <p className="text-xs text-zinc-500 mt-0.5">
              Quét mã QR hoặc chuyển khoản đúng <strong>Nội dung CK</strong> để hệ thống tự động cộng số dư trong 10–30 giây.
            </p>
          </div>
        </div>

        {bankSettings && bankSettings.bankName.trim() && bankSettings.accountNumber.trim() && wallet ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
            {qrUrl && !qrImgError && (
              <div className="lg:col-span-6 flex flex-col items-center justify-center min-w-0">
                <div className="p-3 bg-white border-2 border-[#DCE5FA] rounded-3xl shadow-[0_12px_32px_-14px_rgba(11,37,89,0.18)] w-full max-w-[290px] sm:max-w-[320px]">
                  <img
                    src={qrUrl}
                    alt="Mã VietQR nạp ví AssignMart"
                    onError={() => setQrImgError(true)}
                    className="w-full aspect-square object-contain rounded-xl"
                  />
                </div>
                <span className="text-[11px] font-medium text-slate-600 mt-2.5 text-center">
                  Quét bằng App Ngân hàng bất kỳ · Đã điền sẵn số tiền &amp; mã nạp
                </span>
              </div>
            )}

            <div className={`${qrUrl && !qrImgError ? 'lg:col-span-6' : 'lg:col-span-12'} space-y-3.5 min-w-0`}>
              <div className="space-y-2">
                <label
                  htmlFor="wallet-custom-amount"
                  className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 block"
                >
                  Chọn mệnh giá nạp
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {TOPUP_PRESETS.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => {
                        setSelectedAmount(amt);
                        setAmountInput(String(amt));
                      }}
                      className={`btn-press py-2 px-2 rounded-xl text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                        selectedAmount === amt
                          ? 'bg-[#12489B] text-white border-[#12489B] shadow-2xs'
                          : 'bg-zinc-50 text-slate-800 border-zinc-200 hover:border-blue-300'
                      }`}
                    >
                      {(amt / 1000).toLocaleString('vi-VN')}k
                    </button>
                  ))}
                </div>
                <input
                  id="wallet-custom-amount"
                  type="text"
                  inputMode="numeric"
                  value={amountInput}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 8);
                    setAmountInput(digits);
                    const n = Number(digits);
                    if (Number.isFinite(n) && n >= 10_000) {
                      setSelectedAmount(n);
                    }
                  }}
                  onBlur={() => {
                    const n = Math.max(10_000, Number(amountInput) || 10_000);
                    setSelectedAmount(n);
                    setAmountInput(String(n));
                  }}
                  className="w-full px-3.5 py-2 text-xs font-mono font-semibold bg-white border border-zinc-200 rounded-xl focus:border-[#12489B] focus-visible:ring-2 focus-visible:ring-[#12489B]/20 focus:outline-none"
                  placeholder="Hoặc nhập số tiền khác (tối thiểu 10.000đ)..."
                />
              </div>

              <div className="space-y-2 text-xs pt-1">
                <div className="p-2.5 rounded-xl bg-zinc-50 border border-zinc-200/80 flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[10.5px] text-zinc-500 block">Ngân hàng</span>
                    <span className="font-semibold text-slate-900">{bankSettings.bankName}</span>
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-zinc-50 border border-zinc-200/80 flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[10.5px] text-zinc-500 block">Số tài khoản</span>
                    <span className="font-mono font-bold text-slate-900">
                      {bankSettings.accountNumber}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopy('stk', bankSettings.accountNumber)}
                    className="btn-press px-2.5 py-1 rounded-lg bg-white border border-zinc-200 text-[11px] font-semibold text-slate-700 hover:bg-zinc-100 inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedField === 'stk' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedField === 'stk' ? 'Đã chép' : 'Chép'}</span>
                  </button>
                </div>

                <div className="p-2.5 rounded-xl bg-zinc-50 border border-zinc-200/80">
                  <span className="text-[10.5px] text-zinc-500 block">Chủ tài khoản</span>
                  <span className="font-semibold text-slate-900 uppercase">
                    {bankSettings.accountName}
                  </span>
                </div>

                <div className="p-3 rounded-xl bg-blue-50/85 border border-blue-200 flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[10.5px] text-[#12489B] font-semibold block">
                      Nội dung CK bắt buộc (Mã nạp ví)
                    </span>
                    <span className="font-mono font-bold text-sm text-[#0B2559]">
                      {wallet.topupCode}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopy('memo', wallet.topupCode)}
                    className="btn-press px-3 py-1.5 rounded-lg bg-[#12489B] text-white text-[11px] font-semibold hover:bg-[#0B2559] inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedField === 'memo' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedField === 'memo' ? 'Đã chép' : 'Chép mã'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : loading ? (
          <p className="text-xs text-slate-600 py-4">
            Đang tải cấu hình ngân hàng VietQR...
          </p>
        ) : (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
            Hệ thống chưa nhận được thông tin tài khoản ngân hàng VietQR. Vui lòng nhấn{' '}
            <strong>Làm mới</strong> hoặc liên hệ Zalo hỗ trợ <strong>0916.045.202</strong> để được cộng số dư nhanh.
          </div>
        )}
      </div>

      {/* Transaction History (Full-Width Card Below) */}
      <div className="bg-white border border-[#DCE5FA] rounded-2xl p-5 flex flex-col shadow-[0_6px_22px_-14px_rgba(11,37,89,0.08)]">
        <h3 className="text-sm font-bold text-slate-900 mb-3">Lịch sử giao dịch Ví</h3>
        {!wallet || wallet.transactions.length === 0 ? (
          <div className="flex flex-col items-center justify-center text-center py-8 text-xs text-slate-500">
            <Wallet className="w-6 h-6 mb-2 opacity-60" />
            Chưa có giao dịch nào trong Ví của bạn.
          </div>
        ) : (
          <div className="divide-y divide-zinc-100 max-h-[280px] overflow-y-auto pr-1">
            {wallet.transactions.map((tx) => {
              const isCredit = tx.amount > 0;
              return (
                <div key={tx.id} className="py-2.5 flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2 min-w-0">
                    <div
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                        isCredit
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-700'
                      }`}
                    >
                      {isCredit ? (
                        <ArrowDownLeft className="w-3.5 h-3.5" />
                      ) : (
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900 leading-snug break-words">
                        {tx.description}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {new Date(tx.createdAt).toLocaleString('vi-VN')}
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className={`text-xs font-mono font-bold tabular-nums ${
                        isCredit ? 'text-emerald-700' : 'text-rose-600'
                      }`}
                    >
                      {isCredit ? '+' : '-'}
                      {formatVnd(Math.abs(tx.amount))}
                    </span>
                    <span className="block text-[10.5px] font-mono text-slate-500 tabular-nums">
                      Còn {formatVnd(tx.balanceAfter)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
