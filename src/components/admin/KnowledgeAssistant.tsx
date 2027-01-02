import { ArrowUp, BookOpenText } from "lucide-react";
import { EmptyState, WorkspaceHeader } from "./shared/AdminWorkspacePrimitives";
import { useEffect, useState } from "react";
import { getAdminAuthHeaders } from "../../services/apiClient";
import { ingestVaultFromFileList } from "../../lib/secondBrain/vaultConnector";
import type { SecondBrainIndexSnapshot } from "../../lib/secondBrain/types";
async function call(payload: object) {
  const response = await fetch("/api/assistant/assistant", {
    method: "POST",
    headers: {
      ...(await getAdminAuthHeaders()),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok)
    throw Error(
      (
        await response
          .clone()
          .json()
          .catch(() => ({}))
      ).error ||
        (response.status === 403
          ? "Chỉ chủ tài khoản có quyền mở kho riêng."
          : "Không thể kết nối kho. Kiểm tra R2 hoặc thử lại."),
    );
  return response.json();
}
export default function KnowledgeAssistant() {
  const [info, status] = useState("Đang kiểm tra kết nối…"),
    [text, set] = useState(""),
    [reply, show] = useState(""),
    [busy, wait] = useState(false),
    [vault, prepare] = useState<SecondBrainIndexSnapshot>();
  function refresh() {
    return call({ action: "status" })
      .then((s) =>
        status(
          `${s.personal ? "Kho riêng" : "Kho mặc định"} · ${s.name} · ${s.count} ghi chú · ${s.privateCount} bản riêng · Telegram ${s.telegram ? "đã cấu hình" : "chưa cấu hình"}`,
        ),
      )
      .catch((e) => status(e.message));
  }
  useEffect(() => {
    void refresh();
  }, []);
  async function send(
    value: string,
    index?: SecondBrainIndexSnapshot,
    action = "ask",
  ) {
    if (busy) return;
    wait(true);
    try {
      const result = await call({
        action: index ? "sync" : action,
        index,
        text: value,
        id: crypto.randomUUID(),
      });
      show(result.reply);
      if (index) prepare(undefined);
      if (value === text) set("");
      await refresh();
    } catch (e) {
      show(String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <section className="mx-auto max-w-4xl space-y-5 text-slate-800 tabular-nums">
      <WorkspaceHeader title="Trợ lý tri thức" />
      <div className="workspace-surface rounded-2xl border border-slate-200/80 bg-white">
        <nav aria-label="Tra cứu nhanh" className="flex flex-wrap gap-1 border-b border-slate-100 px-3 py-2 sm:px-5">
          {[
            ["Kho kiến thức", "/kho"],
            ["Đã ẩn", "/da_an"],
            ["Cách dùng", "/help"],
          ].map(([title, c]) => (
            <button className="rounded-lg px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-950 disabled:opacity-50" disabled={busy} key={c} onClick={() => send(c)}>
              {title}
            </button>
          ))}
        </nav>
        <div role="status" aria-live="polite" className="max-h-[55dvh] overflow-auto px-4 py-6 text-sm leading-7 sm:px-8">
          {busy ? (
            <p className="py-12 text-center text-slate-500">Đang xử lý…</p>
          ) : reply ? (
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{reply}</p>
          ) : (
            <EmptyState
              icon={BookOpenText}
              title="Bạn muốn tìm gì trong kho?"
              description="Để thêm ghi chú, nhập /luu tiêu đề | nội dung"
            />
          )}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send(text.trim());
          }}
          className="mx-3 mb-3 flex items-end gap-2 rounded-xl border border-slate-200 p-2 focus-within:border-[#12489B] focus-within:ring-2 focus-within:ring-blue-50 sm:mx-6 sm:mb-6"
        >
          <textarea
            aria-label="Hỏi trợ lý"
            className="min-w-0 flex-1 resize-y bg-transparent px-2 py-1 text-sm leading-6 outline-none"
            rows={2}
            maxLength={4096}
            value={text}
            disabled={busy}
            onChange={(e) => set(e.target.value)}
            placeholder="Ví dụ, kiểm tra độ tin cậy thang đo thế nào?"
          />
          <button
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#12489B] px-3 py-2.5 text-sm font-medium text-white hover:bg-[#0B2559] disabled:opacity-40"
            disabled={busy || !text.trim()}
          >
            <ArrowUp className="size-4" /> Gửi
          </button>
        </form>
      </div>
      <p className="text-xs leading-5 text-slate-500 [overflow-wrap:anywhere]">{info}</p>
      <div className="grid gap-4 border-t border-slate-200/80 pt-4 text-slate-600 sm:grid-cols-2">
        <details>
          <summary className="cursor-pointer text-sm font-medium">
            Telegram riêng
          </summary>
          <p className="text-sm py-2">
            Dùng @Assign11_bot. Chỉ tài khoản Telegram của chủ kho có thể
            đọc và lưu ghi chú.
          </p>
          <div className="flex flex-wrap gap-4 text-sm font-medium text-[#12489B]">
            <button disabled={busy} onClick={() => send("", undefined, "check")}>
              Kiểm tra bot
            </button>
            <button
              disabled={busy}
              onClick={() => send("", undefined, "connect")}
            >
              Kết nối bot
            </button>
          </div>
        </details>
        <details>
          <summary className="cursor-pointer text-sm font-medium">
            Kết nối thư mục Obsidian
          </summary>
          <p className="text-sm my-3">
            Chọn thư mục gốc. Đồng bộ thay thế bản chỉ mục riêng trên máy chủ và
            giữ ghi chú tạo qua trợ lý. Tệp trên máy không thay đổi.
          </p>
          <input
            type="file"
            className="max-w-full text-xs file:mr-2 file:rounded-lg file:bg-slate-100 file:px-3 file:py-2"
            multiple
            {...{ webkitdirectory: "" }}
            disabled={busy}
            onChange={async (e) => {
              const files = Array.from(e.target.files || []);
              wait(true);
              prepare(undefined);
              try {
                prepare(await ingestVaultFromFileList(files, null, false));
              } catch {
                show("Không đọc được thư mục.");
              } finally {
                wait(false);
              }
            }}
          />
          {vault && (
            <button
              disabled={busy || !vault.notes.length}
              className="p-2 text-sm font-medium text-[#12489B] [overflow-wrap:anywhere]"
              onClick={() => send("", vault)}
            >
              Đồng bộ {vault.notes.length} ghi chú từ {vault.vaultName}
            </button>
          )}
        </details>
      </div>
    </section>
  );
}
