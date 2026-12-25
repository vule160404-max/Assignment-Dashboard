import type { RequestHandler } from "express";
export function telegramConfig(e: NodeJS.ProcessEnv = process.env) {
  const token = (e.ASSISTANT_BOT_TOKEN || e.TELEGRAM_BOT_TOKEN || "")
    .trim()
    .replace(/^bot(?=\d+:)/i, "");
  const owner = (e.ASSISTANT_OWNER_ID || e.TELEGRAM_CHAT_ID || "").trim();
  return {
    token,
    uid: /^[1-9]\d+$/.test(owner) ? owner : "",
    secret: e.ASSISTANT_WEBHOOK_SECRET?.trim() || "",
    APP_URL: e.APP_URL || "https://assignmart.forum",
  };
}
export function telegramReady() {
  const { token, uid, secret } = telegramConfig();
  return Boolean(token && uid && /^[\w-]{32,256}$/.test(secret));
}
export const connectTelegram: RequestHandler = async (req, res) => {
  const { token, secret, APP_URL, uid } = telegramConfig();
  if (!telegramReady() || !APP_URL) {
    res.status(422).json({
      error: "Cần cấu hình APP_URL và ba biến Telegram trên máy chủ.",
    });
    return;
  }
  try {
    const origin = new URL(APP_URL);
    if (origin.protocol !== "https:") throw Error();
    const url = origin.origin + "/api/assistant/brain";
    const call = async (method: string, body = {}) => {
      const response = await fetch(
        `https://api.telegram.org/bot${token}/${method}`,
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(7000),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) throw Error();
      const data = await response.json();
      if (!data.ok) throw Error();
      return data.result;
    };
    const bot = await call("getMe");
    if (!process.env.ASSISTANT_BOT_TOKEN) {
      if (bot.username?.toLowerCase() !== "assign11_bot") {
        res.status(409).json({ error: "Sai bot", bot: bot.username });
        return;
      }
      const chat = await call("getChat", { chat_id: uid });
      if (chat.type !== "private" || String(chat.id) !== uid) throw Error();
    }
    let info = await call("getWebhookInfo");
    if (req.body.action === "connect") {
      if (info.url && info.url !== url) {
        res
          .status(409)
          .json({ error: "Bot đã gắn với webhook khác. Hãy dùng bot riêng." });
        return;
      }
      await call("setWebhook", {
        url,
        secret_token: secret,
        allowed_updates: ["message"],
        drop_pending_updates: false,
      });
      info = await call("getWebhookInfo");
    }
    res.json({
      reply: `@${bot.username} · ${info.url === url ? "Webhook đã đăng ký. Nhắn /kho để kiểm tra." : "Chưa kết nối với trang này."} · ${info.pending_update_count} tin chờ.${info.last_error_date ? " Lỗi gần nhất lúc " + new Date(info.last_error_date * 1000).toISOString() : ""}`,
    });
  } catch {
    res.status(502).json({
      error:
        "Chưa xác nhận được kết nối Telegram. Kiểm tra APP_URL và token bot.",
    });
  }
};
