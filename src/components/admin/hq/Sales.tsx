import { useRef, useState } from "react";
import type { ClientRecord, OrderRecord } from "../../../types/domain";
import { decision, parseSale, type Sale } from "./state";
import { recordSale } from "./ledger";
export const money = (n: number) => n.toLocaleString("vi-VN") + " ₫";
export function Sales({
  clients,
  signal,
  orders,
}: {
  clients: ClientRecord[];
  signal: (a: string, b: string) => void;
  orders: OrderRecord[];
}) {
  const [text, T] = useState(""),
    [msg, M] = useState(""),
    [draft, D] = useState<(Sale & { code: string }) | null>(null),
    [paid, P] = useState(false),
    [id, I] = useState(""),
    [busy, B] = useState(false),
    lock = useRef(false);
  async function submit(s: string) {
    if (lock.current) return;
    const action = decision(s, !!draft);
    if (action === "draft") {
      const sale = parseSale(s);
      if (!sale)
        return M("Nhập một đơn kèm số tiền, ví dụ “xong đơn Marketing 800k”.");
      signal("waiting_user", "idle");
      D({
        ...sale,
        code:
          "HQ" +
          crypto.randomUUID().replaceAll("-", "").slice(0, 18).toUpperCase(),
      });
      P(false);
      T("");
      M("");
      return;
    }
    if (!draft) return;
    if (action === "wait") return M("Nhập OK hoặc Hủy.");
    if (action === "cancel") {
      D(null);
      signal("idle", "idle");
      M("Đã bỏ phiếu.");
      T("");
      return;
    }
    lock.current = true;
    signal("completed", "running");
    B(true);
    try {
      const client = clients.find((c) => c.id === id);
      if (id && !client) throw Error();
      await recordSale(draft, paid, draft.code, client);
      signal("completed", "completed");
      M(`Đã lưu ${draft.code} · +${money(draft.amount)}`);
      D(null);
      T("");
      I("");
    } catch {
      signal("waiting_user", "failed");
      M(
        "Chưa xác nhận được giao dịch. Kiểm tra đơn trước khi thử lại với cùng mã.",
      );
    } finally {
      lock.current = false;
      B(false);
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit(text);
      }}
    >
      <fieldset disabled={busy} className="grid gap-3">
        {draft ? (
          <>
            <strong>
              Tạo đơn mới đã hoàn thành cho “{draft.subject}” và cộng{" "}
              {money(draft.amount)} vào doanh thu?
            </strong>
            {orders.some(
              (o) =>
                o.subject.toLowerCase() === draft.subject.toLowerCase() &&
                o.totalAmount === draft.amount &&
                o.orderStatus !== "cancelled",
            ) && (
              <b className="text-amber-700">
                Đã có đơn cùng tên và giá. OK sẽ tạo thêm đơn.
              </b>
            )}
            <select
              aria-label="Khách hàng"
              value={id}
              onChange={(e) => I(e.target.value)}
            >
              <option value="">Khách lẻ · Văn phòng</option>
              {clients
                .filter((c) => c.id !== "hq_walkin")
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.displayName}
                  </option>
                ))}
            </select>
            <label>
              <input
                type="checkbox"
                checked={paid}
                onChange={(e) => P(e.target.checked)}
              />{" "}
              Đã thu đủ tiền
            </label>
          </>
        ) : (
          <p>Vừa xong 1 đơn thương mại quốc tế 1tr5</p>
        )}
        <input
          aria-label="Lệnh kinh doanh"
          value={text}
          onChange={(e) => {
            T(e.target.value);
            if (!draft) signal(e.target.value ? "running" : "idle", "idle");
          }}
          placeholder={draft ? "OK hoặc Hủy" : "Nhập lệnh ghi đơn…"}
        />
        {draft ? (
          <>
            <button type="submit" className="sr-only">
              Gửi phản hồi
            </button>
            <button type="button" onClick={() => submit("OK")}>
              {busy ? "Đang lưu…" : "OK · Ghi đơn mới"}
            </button>
            <button type="button" onClick={() => submit("hủy")}>
              Hủy
            </button>
          </>
        ) : (
          <button>Xem phiếu xác nhận</button>
        )}
      </fieldset>
      <p role="status">{msg}</p>
    </form>
  );
}
