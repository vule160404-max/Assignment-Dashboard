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
    <section className="mx-auto max-w-4xl rounded-2xl border border-slate-200 bg-white p-6 text-slate-800 shadow-sm space-y-4">
      <h2 className="text-xl font-semibold">Trợ lý tri thức</h2>
      <p className="text-sm text-slate-600">{info}</p>
      <div className="flex gap-3 flex-wrap text-blue-800">
        {[
          ["Kho kiến thức", "/kho"],
          ["Đã ẩn", "/da_an"],
          ["Cách dùng", "/help"],
        ].map(([title, c]) => (
          <button disabled={busy} key={c} onClick={() => send(c)}>
            {title}
          </button>
        ))}
      </div>
      <p
        role="status"
        className="rounded-xl bg-slate-50 p-4 whitespace-pre-wrap break-words max-h-96 overflow-auto"
      >
        {busy
          ? "Đang xử lý…"
          : reply ||
            "Bạn muốn tìm gì trong kho? Dùng /luu tiêu đề | nội dung để thêm ghi chú. AI Writer sẽ chọn theo từng bài."}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(text.trim());
        }}
        className="flex gap-2 items-end"
      >
        <textarea
          aria-label="Hỏi trợ lý"
          className="flex-1 min-w-0 rounded-lg border p-3"
          rows={2}
          maxLength={4096}
          value={text}
          disabled={busy}
          onChange={(e) => set(e.target.value)}
          placeholder="Ví dụ, kiểm tra độ tin cậy thang đo thế nào?"
        />
        <button
          className="bg-blue-800 text-white rounded-lg py-3 px-5 disabled:opacity-50"
          disabled={busy || !text.trim()}
        >
          Gửi
        </button>
      </form>
      <details>
        <summary className="cursor-pointer text-sm font-medium">
          Telegram riêng
        </summary>
        <p className="text-sm py-2">
          Dùng @Assign11_bot. Chỉ tài khoản Telegram của chủ kho có thể
          đọc và lưu ghi chú.
        </p>
        <div className="flex gap-4 text-blue-800">
          <button disabled={busy} onClick={() => send("", undefined, "check")}>
            Kiểm tra bot
          </button>
          <button
            disabled={busy}
            onClick={() => send("", undefined, "connect")}
          >
            Đăng ký webhook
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
            className="p-2 text-blue-800"
            onClick={() => send("", vault)}
          >
            Đồng bộ {vault.notes.length} ghi chú từ {vault.vaultName}
          </button>
        )}
      </details>
    </section>
  );
}
