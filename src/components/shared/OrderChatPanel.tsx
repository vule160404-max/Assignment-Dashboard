import { useEffect, useRef, useState } from 'react';
import { Clock, MessageSquare, Send } from 'lucide-react';
import { sendOrderMessage, subscribeOrderMessages } from '../../services/firestoreService';
import { FIELD_LIMITS, OrderMessage } from '../../types/domain';

interface OrderChatPanelProps {
  orderCode: string;
  senderRole: 'admin' | 'client';
  senderName: string;
  privateAccess?: boolean;
  canSend?: boolean;
  onSignIn?: () => void;
}

export function OrderChatPanel({
  orderCode,
  senderRole,
  senderName,
  privateAccess = true,
  canSend = senderRole === 'admin',
  onSignIn,
}: OrderChatPanelProps) {
  const [messages, setMessages] = useState<OrderMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const scrollBoxRef = useRef<HTMLDivElement>(null);
  const prevMsgCountRef = useRef<number>(0);

  useEffect(() => {
    if (!orderCode || !privateAccess) {
      setMessages([]);
      return;
    }
    prevMsgCountRef.current = 0;
    const unsub = subscribeOrderMessages(
      orderCode,
      senderRole === 'admin',
      (list) => setMessages(list)
    );
    return () => unsub();
  }, [orderCode, senderRole, privateAccess]);

  useEffect(() => {
    const box = scrollBoxRef.current;
    if (!box || messages.length === 0) {
      prevMsgCountRef.current = messages.length;
      return;
    }
    const isInitialLoad = prevMsgCountRef.current === 0;
    prevMsgCountRef.current = messages.length;
    if (isInitialLoad) {
      box.scrollTop = box.scrollHeight;
    } else {
      box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
    }
  }, [messages.length]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || sending || !privateAccess || !canSend) return;
    setSending(true);
    setError('');
    try {
      await sendOrderMessage({
        orderCode,
        senderRole,
        senderName,
        body: trimmed,
      });
      setDraft('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể gửi tin nhắn.');
    } finally {
      setSending(false);
    }
  };

  const formatRemainingHours = (expiresAtMs: number) => {
    const remMs = expiresAtMs - Date.now();
    if (remMs <= 0) return 'Sắp hết hạn';
    const hrs = Math.ceil(remMs / (1000 * 60 * 60));
    return `Còn ${hrs}h`;
  };

  return (
    <section aria-labelledby="order-chat-heading" className="bg-white border border-zinc-200 rounded-xl flex flex-col overflow-hidden">
      <div className="px-4 py-3 border-b border-zinc-200/80 bg-zinc-50/70 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <MessageSquare className="w-4 h-4 text-[#12489B] shrink-0" />
          <h3 id="order-chat-heading" className="text-sm font-semibold text-slate-900 truncate">
            Trao đổi trực tiếp theo đơn
          </h3>
        </div>
        <span className="inline-flex max-w-36 items-center gap-1 text-right text-[11px] leading-tight text-zinc-600 shrink-0">
          <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
          Hiển thị tin nhắn trong 48 giờ
        </span>
      </div>

      <div
        ref={scrollBoxRef}
        className="p-4 space-y-3 max-h-72 min-h-[120px] overflow-y-auto bg-[#FAFAFA]"
      >
        {!privateAccess ? (
          <div className="py-5 px-4 text-center text-xs text-zinc-600 max-w-sm mx-auto leading-relaxed">
            Chat theo đơn chỉ hiển thị sau khi Admin cấp quyền cho tài khoản này.
          </div>
        ) : messages.length === 0 ? (
          <div className="py-5 px-4 text-center text-xs text-zinc-500 max-w-sm mx-auto leading-relaxed">
            Chưa có tin nhắn nào trong 48 giờ qua.
          </div>
        ) : (
          messages.map((m) => {
            const isMine = m.senderRole === senderRole;
            return (
              <div
                key={m.id}
                className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                <div className="flex items-center gap-1.5 text-[11px] text-zinc-500 mb-1">
                  <span className="font-medium text-zinc-700">{m.senderName}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {new Date(m.createdAtMs).toLocaleTimeString('vi-VN', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-slate-500">
                    {formatRemainingHours(m.expiresAtMs)}
                  </span>
                </div>
                <div
                  className={`max-w-[85%] rounded-xl px-3.5 py-2 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                    isMine
                      ? 'bg-[#0F172A] text-white'
                      : 'bg-white border border-zinc-200 text-slate-900'
                  }`}
                >
                  {m.body}
                </div>
              </div>
            );
          })
        )}
      </div>

      {error && (
        <div className="px-4 py-2 text-xs text-[#DC2626] bg-red-50 border-t border-red-200">
          {error}
        </div>
      )}

      {privateAccess && !canSend && (
        <div className="border-t border-zinc-200 px-4 py-3 text-sm">
          {onSignIn ? (
            <button type="button" onClick={onSignIn} className="font-medium text-[#12489B] hover:underline">
              Đăng nhập để gửi tin nhắn
            </button>
          ) : <p className="text-zinc-600">Đăng nhập để gửi tin nhắn</p>}
        </div>
      )}
      {privateAccess && canSend && (
        <form
          onSubmit={handleSend}
          className="p-3 border-t border-zinc-200/80 bg-white flex items-center gap-2"
        >
          <input
            type="text"
            aria-label="Tin nhắn"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={FIELD_LIMITS.messageBodyMax}
            placeholder="Nhập tin nhắn…"
            className="flex-1 min-w-0 px-3 py-2 text-sm bg-zinc-50 border border-zinc-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B] transition-colors"
          />
          <button
            type="submit"
            disabled={!draft.trim() || sending}
            className="btn-press inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#12489B] text-white rounded-lg hover:bg-[#0B2559] disabled:opacity-45 whitespace-nowrap shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            Gửi
          </button>
        </form>
      )}
    </section>
  );
}
