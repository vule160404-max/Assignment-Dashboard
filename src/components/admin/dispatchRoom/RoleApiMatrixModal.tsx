import { useState } from 'react';
import { CheckCircle2, Cpu, KeyRound, RotateCcw, Sparkles, X } from 'lucide-react';
import {
  AI_PROVIDER_SUGGESTED_MODELS,
  type AiProviderType,
} from '../writer/types';
import {
  OFFICE_ROLES_ORDERED,
  OFFICE_ROSTER,
  RECOMMENDED_ROLE_APIS,
  type DispatchAgentRole,
  type RoleModelRoutingMap,
} from '../../../lib/dispatchRoom/types';

interface RoleApiMatrixModalProps {
  isOpen: boolean;
  routing: RoleModelRoutingMap;
  serverKeysConfigured: Record<AiProviderType, boolean>;
  activeDefaultProvider: AiProviderType;
  activeDefaultModel: string;
  onSaveRouting: (next: RoleModelRoutingMap) => void;
  onOpenApiKeysModal: () => void;
  onClose: () => void;
}

const PROVIDER_LABELS: Record<AiProviderType, string> = {
  openai: 'OpenAI (GPT-4.1 / o3)',
  anthropic: 'Anthropic (Claude Sonnet 4)',
  gemini: 'Google Gemini (2.5 Pro/Flash)',
  perplexity: 'Perplexity (sonar-pro / Pro Search)',
  custom_openai: 'Custom OpenAI (OpenRouter/DeepSeek)',
};

export function RoleApiMatrixModal({
  isOpen,
  routing,
  serverKeysConfigured,
  activeDefaultProvider,
  activeDefaultModel,
  onSaveRouting,
  onOpenApiKeysModal,
  onClose,
}: RoleApiMatrixModalProps) {
  const [draft, setDraft] = useState<RoleModelRoutingMap>(() => ({ ...routing }));

  if (!isOpen) return null;

  const applyRecommendedPreset = () => {
    const next: RoleModelRoutingMap = {};
    for (const role of OFFICE_ROLES_ORDERED) {
      const rec = RECOMMENDED_ROLE_APIS[role];
      if (rec.primaryProvider !== 'built_in_free') {
        next[role] = {
          provider: rec.primaryProvider,
          model: rec.primaryModel,
        };
      }
    }
    setDraft(next);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-zinc-200 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-100 bg-[#F8FAFC] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#0B2559] text-white flex items-center justify-center">
              <Cpu className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#0B2559]">
                Phân bổ API &amp; Model riêng cho từng Chức vụ Nhân viên
              </h2>
              <p className="text-[11px] text-zinc-500">
                Mặc định toàn phòng dùng{' '}
                <strong className="text-slate-700">
                  {activeDefaultProvider.toUpperCase()} ({activeDefaultModel})
                </strong>
                . Nếu bạn gán nhà cung cấp riêng cho một vai trò mà chưa nạp API Key, hệ thống sẽ{' '}
                <strong className="text-rose-700">báo lỗi rõ ràng (không tự fallback im lặng)</strong> để tránh âm thầm dùng nhầm model.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-slate-700 hover:bg-zinc-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Provider Key Status Strip */}
        <div className="px-5 py-2.5 bg-blue-50/60 border-b border-blue-100 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-bold text-[#0B2559] mr-1">Trạng thái API Key máy chủ:</span>
            {(['openai', 'anthropic', 'gemini', 'perplexity', 'custom_openai'] as AiProviderType[]).map(
              (prov) => {
                const ok = Boolean(serverKeysConfigured[prov]);
                return (
                  <span
                    key={prov}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold border ${
                      ok
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-white border-zinc-200 text-zinc-500'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        ok ? 'bg-emerald-500' : 'bg-zinc-300'
                      }`}
                    />
                    {prov.toUpperCase()}
                  </span>
                );
              }
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={applyRecommendedPreset}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-blue-200 text-[#12489B] hover:bg-blue-50 font-bold"
            >
              <Sparkles className="w-3 h-3" /> Gợi ý tối ưu
            </button>
            <button
              type="button"
              onClick={onOpenApiKeysModal}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0B2559] text-white font-bold"
            >
              <KeyRound className="w-3 h-3" /> Nạp API Key
            </button>
          </div>
        </div>

        {/* 10-Role Routing Table */}
        <div className="p-5 overflow-y-auto space-y-2.5">
          {OFFICE_ROLES_ORDERED.map((role) => {
            const seat = OFFICE_ROSTER[role];
            const rec = RECOMMENDED_ROLE_APIS[role];
            const current = draft[role];
            const isBuiltInOnly = !rec.requiresLlm && rec.primaryProvider === 'built_in_free';
            const chosenProvider = current?.provider || activeDefaultProvider;
            const suggestedModels = AI_PROVIDER_SUGGESTED_MODELS[chosenProvider] || [];
            const keyReady = Boolean(serverKeysConfigured[chosenProvider]);

            return (
              <div
                key={role}
                className="rounded-xl border border-zinc-200/90 p-3 bg-white flex flex-col lg:flex-row lg:items-center justify-between gap-3"
              >
                <div className="space-y-0.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="px-2 py-0.5 rounded-md text-white text-[10px] font-bold"
                      style={{ backgroundColor: seat.primaryColor }}
                    >
                      {seat.roomCode}
                    </span>
                    <span className="text-xs font-bold text-slate-900">
                      {seat.displayName} · {seat.shortTitle}
                    </span>
                    <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold">
                      Đề xuất: {rec.primaryProvider === 'built_in_free' ? 'Nội bộ 0đ' : `${rec.primaryProvider.toUpperCase()} ${rec.primaryModel}`}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-500 leading-snug">
                    {rec.why} <span className="text-zinc-400">({rec.alternativeLabel})</span>
                  </p>
                </div>

                {isBuiltInOnly ? (
                  <div className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-800">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Chạy nội bộ miễn phí (0 API Key)</span>
                  </div>
                ) : (
                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
                    <select
                      value={current?.provider || ''}
                      onChange={(e) => {
                        const val = e.target.value as AiProviderType | '';
                        if (!val) {
                          setDraft((prev) => {
                            const copy = { ...prev };
                            delete copy[role];
                            return copy;
                          });
                        } else {
                          const defaultMod =
                            AI_PROVIDER_SUGGESTED_MODELS[val]?.[0] || '';
                          setDraft((prev) => ({
                            ...prev,
                            [role]: { provider: val, model: defaultMod },
                          }));
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-zinc-200 text-xs bg-slate-50 text-slate-800 font-semibold focus:outline-none focus:border-[#12489B]"
                    >
                      <option value="">
                        Mặc định ({activeDefaultProvider.toUpperCase()})
                      </option>
                      {(['openai', 'anthropic', 'gemini', 'perplexity', 'custom_openai'] as AiProviderType[]).map(
                        (p) => (
                          <option key={p} value={p}>
                            {PROVIDER_LABELS[p]}{' '}
                            {serverKeysConfigured[p] ? '✓' : '(chưa nạp key)'}
                          </option>
                        )
                      )}
                    </select>

                    {current && (
                      <select
                        value={current.model}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            [role]: {
                              provider: current.provider,
                              model: e.target.value,
                            },
                          }))
                        }
                        className="px-2.5 py-1.5 rounded-lg border border-zinc-200 text-xs bg-white text-slate-800 font-mono max-w-[200px] focus:outline-none focus:border-[#12489B]"
                      >
                        {suggestedModels.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    )}

                    {current && !keyReady && (
                      <span className="text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-1 rounded">
                        Thiếu key {current.provider.toUpperCase()} (sẽ chặn chạy)
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-zinc-100 bg-[#F8FAFC] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setDraft({})}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-zinc-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Đặt lại mặc định
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-xl bg-white border border-zinc-200 text-xs font-semibold text-slate-700"
            >
              Đóng
            </button>
            <button
              type="button"
              onClick={() => {
                onSaveRouting(draft);
                onClose();
              }}
              className="btn-press px-4 py-1.5 rounded-xl bg-[#0B2559] hover:bg-[#12489B] text-white text-xs font-bold"
            >
              Lưu phân bổ API nhân viên
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
