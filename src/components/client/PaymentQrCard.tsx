import { useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, Copy, QrCode, RefreshCw, ShieldCheck, Unlock } from 'lucide-react';
import { buildVietQrUrl, copyTextToClipboard, formatVnd, resolveVietQrBankBin } from '../../lib/utils';
import { PaymentStatus, TrackingPortalRecord } from '../../types/domain';

interface PaymentQrCardProps {
  orderCode: string;
  totalAmount: number;
  depositAmount: number;
  paidAmount: number;
  paymentStatus: PaymentStatus;
  bankSnapshot: TrackingPortalRecord['bankSnapshot'];
  isHandoverReady?: boolean;
  checkingPayment?: boolean;
  manualCheckFeedback?: { tone: 'info' | 'partial'; text: string } | null;
  onCheckPaymentNow?: () => void;
  confirmedAt?: string | null;
  latestTx?: {
    amount: number;
    gateway: string;
    transactionDate?: string;
  } | null;
  onToast?: (msg: string) => void;
}

export function PaymentQrCard({
  orderCode,
  totalAmount,
  depositAmount,
  paidAmount,
  paymentStatus,
  bankSnapshot,
  isHandoverReady = false,
  checkingPayment = false,
  manualCheckFeedback = null,
  onCheckPaymentNow,
  confirmedAt,
  latestTx,
  onToast,
}: PaymentQrCardProps) {
  const [copiedKey, setCopiedKey] = useState<string>('');
  const [imgError, setImgError] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const remainingTotal = Math.max(0, totalAmount - paidAmount);
  const depositRemaining = Math.max(0, depositAmount - paidAmount);
  const canOfferDeposit =
    !isHandoverReady &&
    paymentStatus === 'unpaid' &&
    depositAmount > 0 &&
    depositAmount < totalAmount &&
    depositRemaining > 0;
  const [payMode, setPayMode] = useState<'deposit' | 'full'>(() =>
    canOfferDeposit ? 'deposit' : 'full'
  );

  useEffect(() => {
    if (!canOfferDeposit) {
      setPayMode('full');
    }
  }, [canOfferDeposit]);

  const isDepositMode = canOfferDeposit && payMode === 'deposit';
  const amountToPayNow = isDepositMode ? depositRemaining : remainingTotal;

  const memoPrefix = isDepositMode ? 'COC' : 'THANH TOAN';
  const transferMemo = `${memoPrefix} ${orderCode.replace(/-/g, '')}`;

  const resolvedBin = resolveVietQrBankBin(
    bankSnapshot.vietqrBankBin || bankSnapshot.bankName || ''
  );
  const vietQrUrl =
    resolvedBin && bankSnapshot.accountNumber?.trim()
      ? buildVietQrUrl({
          bankBin: resolvedBin,
          accountNumber: bankSnapshot.accountNumber,
          template: bankSnapshot.vietqrTemplate || 'compact2',
          amount: amountToPayNow,
          addInfo: transferMemo,
          accountName: bankSnapshot.accountName || '',
        })
      : '';
  const uploadedQrUrl = bankSnapshot.uploadedQrUrl?.trim() || '';
  const useUploadedDefault =
    bankSnapshot.qrMode === 'uploaded_default' && Boolean(uploadedQrUrl);
  const qrImageSrc = useUploadedDefault
    ? uploadedQrUrl
    : vietQrUrl || uploadedQrUrl;

  useEffect(() => {
    setImgError(false);
  }, [qrImageSrc]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const copyValue = async (key: string, value: string, label: string) => {
    if (!value) return;
    const ok = await copyTextToClipboard(value);
    if (!ok) {
      onToast?.(`Không thể sao chép ${label}`);
      return;
    }
    setCopiedKey(key);
    onToast?.(`Đã sao chép ${label}`);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => setCopiedKey(''), 1800);
  };

  const statusTextMap: Record<PaymentStatus, string> = {
    fully_paid: 'Đã thanh toán đủ',
    deposit_paid: `Đã cọc ${formatVnd(paidAmount)}`,
    unpaid: 'Chưa cọc',
  };

  const statusColorMap: Record<PaymentStatus, string> = {
    fully_paid: 'text-[#16A34A] bg-emerald-50 border-emerald-200',
    deposit_paid: 'text-[#D97706] bg-amber-50 border-amber-200',
    unpaid: 'text-[#DC2626] bg-red-50 border-red-200',
  };

  const statusText = statusTextMap[paymentStatus];
  const statusColor = statusColorMap[paymentStatus];

  const renderCopyIcon = (key: string, accent = false) => {
    if (copiedKey === key) {
      return <Check key="check" className="icon-morph w-3.5 h-3.5 text-[#16A34A] shrink-0" />;
    }
    return (
      <Copy
        key="copy"
        className={`icon-morph w-3.5 h-3.5 shrink-0 ${
          accent ? 'text-[#12489B]' : 'text-zinc-400'
        }`}
      />
    );
  };

  return (
    <section className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-slate-900">
          Thanh toán & Công nợ
        </h3>
        <span
          className={`px-2.5 py-0.5 text-xs font-medium border rounded-md whitespace-nowrap ${statusColor}`}
        >
          {statusText}
        </span>
      </div>

      <div className="grid grid-cols-3 divide-x divide-zinc-100 py-3 border-y border-zinc-100 text-sm">
        <div className="pr-2">
          <p className="text-[11px] text-zinc-500">Tổng giá trị</p>
          <p className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5 text-xs sm:text-sm">
            {formatVnd(totalAmount)}
          </p>
        </div>
        <div className="px-2">
          <p className="text-[11px] text-zinc-500">Đã thanh toán</p>
          <p className="font-mono font-semibold text-[#16A34A] tabular-nums mt-0.5 text-xs sm:text-sm">
            {formatVnd(paidAmount)}
          </p>
        </div>
        <div className="pl-2">
          <p className="text-[11px] text-zinc-500">Còn lại</p>
          <p className="font-mono font-semibold text-[#DC2626] tabular-nums mt-0.5 text-xs sm:text-sm">
            {formatVnd(remainingTotal)}
          </p>
        </div>
      </div>

      {paymentStatus === 'fully_paid' ? (
        <div className="payment-success-enter bg-gradient-to-b from-emerald-50/90 to-white border border-emerald-200 rounded-xl p-5 flex flex-col items-center text-center gap-3.5">
          <div className="relative flex items-center justify-center w-14 h-14">
            <span
              aria-hidden="true"
              className="payment-ring-pulse absolute inset-0 rounded-full bg-emerald-400/25"
            />
            <div className="payment-check-pop relative w-14 h-14 rounded-full bg-[#16A34A] text-white flex items-center justify-center shadow-sm">
              <CheckCircle2 className="w-7 h-7" />
            </div>
          </div>

          <div className="space-y-1">
            <p className="text-base font-bold text-emerald-950">
              Thanh toán hoàn tất 100%
            </p>
            <p className="text-xs text-emerald-700 leading-relaxed max-w-xs">
              Đơn #{orderCode} đã hết công nợ. Toàn bộ tài liệu &amp; bài làm đã được mở khóa tải xuống.
            </p>
          </div>

          <div className="w-full bg-white border border-emerald-200/80 rounded-lg p-3 space-y-2 text-xs text-left">
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-500">Trạng thái</span>
              <span className="inline-flex items-center gap-1 font-semibold text-[#16A34A]">
                <Unlock className="w-3.5 h-3.5" />
                Đã mở khóa tải xuống
              </span>
            </div>
            {latestTx && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-500">Giao dịch gần nhất</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  +{formatVnd(latestTx.amount)} · {latestTx.gateway}
                </span>
              </div>
            )}
            {confirmedAt && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-500">Thời gian xác nhận</span>
                <span className="font-mono text-slate-700 tabular-nums">
                  {new Date(confirmedAt).toLocaleString('vi-VN')}
                </span>
              </div>
            )}
            <div className="pt-1.5 border-t border-emerald-100 flex items-center gap-1.5 text-[11px] text-emerald-800">
              <ShieldCheck className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
              <span>Cảm ơn bạn đã tin tưởng sử dụng AssignMart.</span>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-zinc-50/90 border border-zinc-200/80 rounded-xl p-4 flex flex-col items-center gap-4">
          {canOfferDeposit && (
            <div className="w-full grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-zinc-200/70 text-[11.5px] font-semibold">
              <button
                type="button"
                onClick={() => setPayMode('deposit')}
                className={`py-1.5 px-2 rounded-lg transition-colors ${
                  payMode === 'deposit'
                    ? 'bg-white text-[#12489B] shadow-2xs'
                    : 'text-zinc-600 hover:text-slate-900'
                }`}
              >
                Đặt cọc ({formatVnd(depositRemaining)})
              </button>
              <button
                type="button"
                onClick={() => setPayMode('full')}
                className={`py-1.5 px-2 rounded-lg transition-colors ${
                  payMode === 'full'
                    ? 'bg-white text-[#16A34A] shadow-2xs'
                    : 'text-zinc-600 hover:text-slate-900'
                }`}
              >
                Tất toán 100% ({formatVnd(remainingTotal)})
              </button>
            </div>
          )}

          {paidAmount > 0 && remainingTotal > 0 && (
            <div className="w-full rounded-lg bg-amber-50 border border-amber-200/90 px-3 py-2 text-[11.5px] text-amber-900 leading-relaxed">
              Đã ghi nhận <strong>{formatVnd(paidAmount)}</strong>. Vui lòng chuyển nốt{' '}
              <strong>{formatVnd(remainingTotal)}</strong> theo mã QR bên dưới để hệ thống tự động mở khóa tải bài.
            </div>
          )}

          <div className="flex flex-col items-center gap-2 text-center">
            <div className="w-56 h-56 sm:w-64 sm:h-64 bg-white border border-zinc-200 rounded-xl flex items-center justify-center overflow-hidden shadow-2xs">
              {qrImageSrc && !imgError ? (
                <img
                  src={qrImageSrc}
                  alt="Mã QR chuyển khoản ngân hàng"
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                  className="w-full h-full object-contain p-1"
                />
              ) : (
                <div className="text-center p-4 text-zinc-500 space-y-2">
                  <QrCode className="w-8 h-8 mx-auto text-zinc-400" />
                  {bankSnapshot.accountNumber?.trim() ? (
                    <div className="space-y-1">
                      <p className="text-xs font-semibold text-slate-700">
                        Chuyển khoản thủ công theo STK bên dưới
                      </p>
                      <p className="text-[11px] leading-snug text-zinc-500">
                        {imgError
                          ? 'Không tải được ảnh mã QR. Bạn vui lòng sao chép số tài khoản và nội dung chuyển khoản bên dưới.'
                          : 'Sao chép chính xác Ngân hàng, Số tài khoản và Nội dung CK bên dưới để chuyển khoản.'}
                      </p>
                    </div>
                  ) : (
                    <p className="text-[11px] leading-snug text-zinc-500">
                      Chưa cấu hình Số tài khoản / Mã ngân hàng VietQR
                    </p>
                  )}
                </div>
              )}
            </div>
            <div>
              <span className="text-[11px] text-zinc-500 block">
                Số tiền cần chuyển đợt này
              </span>
              <p className="text-xl font-mono font-bold text-[#12489B] tabular-nums">
                {formatVnd(amountToPayNow)}
              </p>
            </div>
          </div>

          <div className="w-full space-y-2 pt-3 border-t border-zinc-200/80 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="text-zinc-500 shrink-0">Ngân hàng</span>
              <span className="font-semibold text-slate-900 text-right">
                {bankSnapshot.bankName || 'Chưa cấu hình'}
              </span>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-zinc-500 shrink-0">Số tài khoản</span>
              <button
                type="button"
                onClick={() =>
                  copyValue('acc', bankSnapshot.accountNumber, 'số tài khoản')
                }
                className="btn-press inline-flex items-center gap-1.5 font-mono font-semibold text-slate-900 hover:text-[#12489B] tabular-nums"
              >
                <span>{bankSnapshot.accountNumber || '-'}</span>
                {bankSnapshot.accountNumber && renderCopyIcon('acc')}
              </button>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-zinc-500 shrink-0">Chủ tài khoản</span>
              <span className="font-semibold text-slate-900 uppercase text-right">
                {bankSnapshot.accountName || '-'}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-zinc-500 shrink-0">Nội dung CK</span>
              <button
                type="button"
                onClick={() =>
                  copyValue('memo', transferMemo, 'nội dung chuyển khoản')
                }
                className="btn-press inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-200/80 font-mono text-[11.5px] font-semibold text-[#12489B] hover:bg-blue-100/70"
              >
                <span className="break-all text-left">{transferMemo}</span>
                {renderCopyIcon('memo', true)}
              </button>
            </div>
          </div>

          {onCheckPaymentNow && (
            <div className="w-full pt-3 border-t border-zinc-200/80 space-y-2.5">
              <button
                type="button"
                disabled={checkingPayment}
                onClick={onCheckPaymentNow}
                className="btn-press w-full py-2.5 px-3.5 text-xs font-semibold bg-[#12489B] hover:bg-[#0B2559] text-white rounded-xl inline-flex items-center justify-center gap-2 disabled:opacity-60 transition-colors shadow-2xs"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${checkingPayment ? 'animate-spin' : ''}`}
                />
                <span>
                  {checkingPayment
                    ? 'Đang đối soát giao dịch ngân hàng...'
                    : 'Tôi đã chuyển khoản · Kiểm tra mở khóa ngay'}
                </span>
              </button>

              <p className="text-[11px] text-zinc-500 text-center leading-snug">
                Hệ thống tự động mở khóa sau 15–60 giây khi nhận chuyển khoản đúng Nội dung CK.
              </p>

              {manualCheckFeedback && (
                <div
                  role="status"
                  className={`rounded-xl px-3 py-2.5 text-[11.5px] leading-relaxed border ${
                    manualCheckFeedback.tone === 'partial'
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-blue-50/90 border-blue-200 text-slate-800'
                  }`}
                >
                  <p>{manualCheckFeedback.text}</p>
                  <p className="mt-1.5 text-[11px] text-zinc-600">
                    Cần hỗ trợ mở khóa gấp? Nhắn Zalo{' '}
                    <a
                      href="https://zalo.me/0916045202"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-[#12489B] hover:underline"
                    >
                      0916.045.202
                    </a>{' '}
                    kèm ảnh biên lai và mã đơn <strong>#{orderCode}</strong>.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
