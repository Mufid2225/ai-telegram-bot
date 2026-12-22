import { formatRouterUsage, getRouterProviders, getRouterUsage, parseRouterDateRange, routerDbPath, routerPeriod } from "../services/router.js";
import { runWithProgress } from "../utils/telegram.js";

const button = (text, action) => ({ text, callback_data: `menu:${action}` });
export function routerKeyboard() {
  return [
    [button("📊 Usage & Cost", "router:periods"), button("🟢 Status 9Router", "router:status")],
    [button("🧩 Provider Aktif", "router:providers"), button("🤖 Model Terpakai", "router:models")],
    [button("⬅️ Kembali", "page:home"), button("✖️ Tutup", "close")],
  ];
}

export function routerPeriodsKeyboard() {
  return [
    [button("Hari Ini", "router:today"), button("24 Jam", "router:24h")],
    [button("7 Hari", "router:7d"), button("30 Hari", "router:30d")],
    [button("60 Hari", "router:60d"), button("Semua", "router:all")],
    [button("📅 Tanggal / Rentang Khusus", "router:custom")],
    [button("⬅️ Kembali", "page:router"), button("✖️ Tutup", "close")],
  ];
}

export async function routerStatus() {
  try {
    const url = new URL(process.env.ROUTER_HEALTH_URL || "http://127.0.0.1:20128/api/health");
    if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw new Error("Alamat tidak lokal");
    const response = await fetch(url, { signal: AbortSignal.timeout(3000), redirect: "error" });
    return `9Router: endpoint lokal merespons HTTP ${response.status}. Ini tidak menjamin provider berfungsi.`;
  } catch { return "9Router: endpoint lokal tidak dapat dihubungi atau belum dikonfigurasi."; }
}

export function routerResult(action, range) {
  if (action === "providers") {
    const rows = getRouterProviders(routerDbPath());
    return `🧩 Provider aktif (maks. 50; status konfigurasi, bukan tes koneksi):\n${rows.map((r) => `• ${String(r.provider || "unknown").replace(/[\r\n]/g, " ").slice(0, 80)}: ${String(r.name || "tanpa nama").replace(/[\r\n]/g, " ").slice(0, 80)}`).join("\n") || "Tidak ada."}`.slice(0, 3900);
  }
  const period = range || routerPeriod(action === "models" ? "30d" : action);
  return formatRouterUsage(period, getRouterUsage(routerDbPath(), period));
}

export async function handleRouterMenu({ ctx, action, userId, inputStore, status = routerStatus, stepMs = 100, finishDelayMs = 0 }) {
  await ctx.answerCbQuery();
  if (action === "periods") return ctx.editMessageReplyMarkup({ inline_keyboard: routerPeriodsKeyboard() });
  if (action === "custom") {
    const extra = { reply_markup: { inline_keyboard: routerPeriodsKeyboard() } };
    if (!inputStore) return ctx.editMessageText("Input tanggal tidak tersedia.", extra);
    const messageId = ctx.callbackQuery?.message?.message_id;
    if (!messageId) return ctx.editMessageText("Pesan menu tidak tersedia. Buka kembali /menu.", extra);
    await ctx.editMessageText("📅 Ketik DD-MM-YYYY atau DD-MM-YYYY sampai DD-MM-YYYY. Ketik batal untuk membatalkan.", extra);
    return inputStore.set(userId, "router-date", messageId);
  }
  const keyboard = ["today", "24h", "7d", "30d", "60d", "all"].includes(action) ? routerPeriodsKeyboard() : routerKeyboard();
  const extra = { reply_markup: { inline_keyboard: keyboard } };
  return runWithProgress({ ctx, mode: "edit", stepMs, finishDelayMs,
    task: () => action === "status" ? status() : routerResult(action),
    formatResult: (text) => ({ text, extra }),
    formatError: (error) => ({ text: `⚠️ ${error.message}`, extra }),
  });
}

export async function tryHandleRouterInput({ ctx, text, userId, inputStore }) {
  const state = await inputStore?.get(userId);
  if (!state || state.tool !== "router-date") return null;
  const replyId = ctx.message?.reply_to_message?.message_id;
  if (replyId != null && replyId !== state.promptMessageId) return null;
  const edit = ctx.telegram?.editMessageText && ctx.chat?.id != null
    ? (value, extra) => ctx.telegram.editMessageText(ctx.chat.id, state.promptMessageId, undefined, value, extra)
    : null;
  const extra = { reply_markup: { inline_keyboard: routerPeriodsKeyboard() } };
  if (/^batal$/i.test(text.trim())) {
    await inputStore.clear(userId);
    if (edit) { await edit("Permintaan tanggal 9Router dibatalkan.", extra); return { handled: true }; }
    return "Permintaan tanggal 9Router dibatalkan.";
  }
  const range = parseRouterDateRange(text);
  if (!range) {
    const message = "Tanggal tidak valid. Gunakan DD-MM-YYYY atau DD-MM-YYYY sampai DD-MM-YYYY, atau ketik batal.";
    if (edit) { await edit(message, extra); return { handled: true }; }
    return message;
  }
  const claimed = await inputStore.consume(userId);
  if (!claimed || claimed.tool !== "router-date") return null;
  if (edit) {
    await runWithProgress({ ctx: { editMessageText: edit }, mode: "edit",
      task: () => routerResult("custom", range),
      formatResult: (value) => ({ text: value, extra }),
      formatError: (error) => ({ text: `⚠️ ${error.message}`, extra }),
    });
    return { handled: true };
  }
  try { return routerResult("custom", range); } catch (error) { return `⚠️ ${error.message}`; }
}
