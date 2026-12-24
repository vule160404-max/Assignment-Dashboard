import { crew } from "./motion";
import { useRef, useState, useEffect, type ReactNode } from "react";
import { rooms, campaign } from "./state";
import { Sales, money } from "./Sales";
import type { ClientRecord, OrderRecord } from "../../../types/domain";
import "./office.css";
export default function Office({
  children,
  orders,
  clients,
  go,
}: {
  children: ReactNode;
  orders: OrderRecord[];
  clients: ClientRecord[];
  go: (s: "calendar" | "clients" | "revenue" | "ai_writer" | "orders") => void;
}) {
  const [room, R] = useState(0),
    [writing, W] = useState(false),
    [topic, T] = useState(""),
    [post, P] = useState(""),
    [channel, C] = useState("Facebook"),
    [fallback, F] = useState(false);
  const selected = useRef(0),
    view = useRef<HTMLDivElement>(null);
  selected.current = room;
  const [tasks, setTasks] = useState(() => rooms.map(() => ["idle", "idle"]));
  const live = useRef(tasks);
  live.current = tasks;
  function signal(index: number, a: string, b: string) {
    setTasks((old) => old.map((v, i) => (i === index ? [a, b] : v)));
  }
  function select(n: number) {
    if (n === 1) {
      W(true);
      return;
    }
    show("");
    R(n);
  }
  const [report, show] = useState("");
  const labels: Record<string, string> = {
    idle: "Sẵn sàng",
    running: "Đang xử lý",
    waiting_user: "Chờ bạn",
    completed: "Hoàn tất",
    failed: "Cần kiểm tra",
  };
  useEffect(() => {
    let ended = false,
      stop: () => void;
    import("./camera")
      .then((m) => {
        if (!ended)
          stop = m.mount(
            view.current!,
            () => selected.current,
            select,
            () => live.current,
          );
      })
      .catch(() => F(true));
    return () => {
      ended = true;
      stop?.();
    };
  }, []);
  const valid = orders.filter((o) => o.orderStatus !== "cancelled"),
    due = valid
      .filter((o) => o.orderStatus === "active")
      .sort((a, b) => a.deadlineAt - b.deadlineAt);
  return (
    <>
      <div hidden={writing}>
        <section className="am-office">
          <div>
            <div ref={view} className="am-floor">
              {fallback && "WebGL không khả dụng. Chọn phòng bên dưới."}
            </div>
            <nav>
              {rooms.map((r, i) => (
                <button
                  key={i === 1 ? "Chuyên môn · 10" : r.name}
                  aria-pressed={room === i}
                  onClick={() => select(i)}
                >
                  <span style={{ color: "#" + r.color.toString(16) }}>● </span>
                  {i === 1 ? "Chuyên môn · 10" : r.name}
                </button>
              ))}
            </nav>
          </div>
          <aside>
            <small>ASSIGNMART　/　0{room + 1}</small>
            <h2>{rooms[room].name}</h2>
            {crew[room].map((name, j) => (
              <p key={name}>
                {name} · <b role="status">{labels[tasks[room][j]]}</b>
              </p>
            ))}
            <div hidden={room !== 0}>
              <Sales
                signal={(a, b) => signal(0, a, b)}
                clients={clients}
                orders={orders}
              />
            </div>
            {room === 1 && (
              <>
                <button onClick={() => W(true)}>
                  Mở phòng viết và nghiên cứu
                </button>
                <button onClick={() => go("ai_writer")}>Soạn bài với AI</button>
              </>
            )}
            {room === 2 && (
              <>
                <input
                  placeholder="Chủ đề chiến dịch"
                  value={topic}
                  onChange={(e) => {
                    T(e.target.value);
                    signal(2, e.target.value ? "running" : "idle", "idle");
                  }}
                />
                <select value={channel} onChange={(e) => C(e.target.value)}>
                  <option>Facebook</option>
                  <option>Zalo</option>
                </select>
                <button
                  disabled={!topic.trim()}
                  onClick={() => {
                    P(campaign(topic, channel));
                    signal(2, "completed", "waiting_user");
                  }}
                >
                  Tạo bài theo mẫu
                </button>
                <textarea
                  rows={7}
                  value={post}
                  onChange={(e) => P(e.target.value)}
                />
                <button
                  disabled={!post}
                  onClick={async () => {
                    signal(2, "completed", "running");
                    try {
                      await navigator.clipboard.writeText(post);
                      signal(2, "completed", "completed");
                    } catch {
                      signal(2, "completed", "failed");
                    }
                  }}
                >
                  Sao chép bài viết
                </button>
              </>
            )}
            {room >= 3 && (
              <>
                <button
                  onClick={() => {
                    const n = room;
                    signal(n, "completed", "waiting_user");
                    show(
                      n === 3
                        ? `Còn phải thu ${money(valid.reduce((a, o) => a + Math.max(0, o.totalAmount - o.paidAmount), 0))}`
                        : n === 4
                          ? `Quá hạn ${due.filter((o) => o.deadlineAt < Date.now()).length} đơn`
                          : `${clients.filter((c) => c.tier === "vip").length} khách VIP`,
                    );
                  }}
                >
                  Giao việc ·{" "}
                  {room === 3
                    ? "Đối soát"
                    : room === 4
                      ? "Rà hạn giao"
                      : "Lọc VIP"}
                </button>
                {report && (
                  <>
                    <p>{report}</p>
                    <button
                      onClick={() => {
                        signal(room, "completed", "completed");
                        show(
                          report +
                            " · " +
                            (room === 3
                              ? valid.filter(
                                  (o) => o.paidAmount < o.totalAmount,
                                )
                              : room === 4
                                ? due.filter((o) => o.deadlineAt < Date.now())
                                : clients.filter((c) => c.tier === "vip")
                            )
                              .slice(0, 8)
                              .map((o) =>
                                "subject" in o ? o.subject : o.displayName,
                              )
                              .join(", "),
                        );
                      }}
                      disabled={tasks[room][1] === "completed"}
                    >
                      Lập danh sách · tối đa 8
                    </button>
                  </>
                )}
              </>
            )}
            {room === 3 && (
              <>
                <p>
                  Giá trị đơn chưa hủy ·{" "}
                  {money(valid.reduce((n, o) => n + o.totalAmount, 0))}
                </p>
                <p>
                  Đã thu · {money(valid.reduce((n, o) => n + o.paidAmount, 0))}
                </p>
                <button onClick={() => go("revenue")}>Xem doanh thu</button>
              </>
            )}
            {room === 4 && (
              <>
                <p>{due.length} đơn đang xử lý</p>
                {due.slice(0, 4).map((o) => (
                  <p key={o.id}>
                    {o.subject} ·{" "}
                    {new Date(o.deadlineAt).toLocaleDateString("vi-VN")}
                  </p>
                ))}
                <button onClick={() => go("calendar")}>Mở lịch</button>
                <button onClick={() => go("orders")}>Quản lý đơn</button>
              </>
            )}
            {room === 5 && (
              <>
                <p>
                  {clients.length} hồ sơ ·{" "}
                  {clients.filter((c) => c.tier === "vip").length} VIP
                </p>
                <button onClick={() => go("clients")}>Mở danh bạ CRM</button>
              </>
            )}
          </aside>
        </section>
      </div>
      <div hidden={!writing}>
        {writing && (
          <button className="p-3 font-bold" onClick={() => W(false)}>
            ← Trụ sở 3D
          </button>
        )}
        {children}
      </div>
    </>
  );
}
