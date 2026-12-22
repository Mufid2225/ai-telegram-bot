import { voucherImage } from "../services/voucher-channel.js";
import { uploadVoucherPreview } from "../services/telegram-photo.js";

export async function editView(ctx, text, extra) {
  try {
    return await ctx.editMessageText(text, extra);
  } catch (error) {
    const description = error?.response?.description || error?.message || '';
    if (!/message is not modified/i.test(description)) throw error;
    return false;
  }
}

export async function updateMenu(ctx, text, extra, feedback) {
  const previous = ctx.callbackQuery?.message;
  const unchanged = previous?.text === text &&
    JSON.stringify(previous.reply_markup) === JSON.stringify(extra?.reply_markup);
  await ctx.answerCbQuery(unchanged ? 'Data masih sama.' : feedback).catch(() => {});
  if (!unchanged) return editView(ctx, text, extra);
}

export function splitTelegramText(text, limit = 4000) {
  const value = String(text ?? "");
  if (!value) return [];
  const chunks = [];
  let remaining = value;
  while (remaining.length > limit) {
    let cut = remaining.lastIndexOf("\n", limit);
    if (cut < limit / 2) cut = remaining.lastIndexOf(" ", limit);
    if (cut < limit / 2) cut = limit;
    chunks.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut).replace(/^\s+/, "");
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

export function truncateCaption(text) {
  const value = String(text ?? "");
  return value.length <= 1024 ? value : `${value.slice(0, 1021)}...`;
}

export async function replyText(ctx, text) {
  for (const chunk of splitTelegramText(text)) await ctx.reply(chunk);
}

const MONEY_PENDING_KINDS = new Set([
  "add_expenses",
  "update_expense",
  "delete_expense",
  "upsert_income",
  "create_target",
  "add_target_deposit",
  "update_target",
  "delete_target_log",
  "update_allocations",
  "rewards_create",
  "rewards_sell",
  "rewards_update",
  "rewards_account_create",
  "rewards_account_update",
]);

export function buildConfirmExtra(pendingAction) {
  if (!pendingAction?.id) return undefined;
  if (pendingAction.kind === 'reminder_create') {
    const buttons = [];
    if (pendingAction.payload?.publicMessage && pendingAction.payload?.channelId) buttons.push({ text: '✅ Simpan & Channel', callback_data: `reminder:channel:${pendingAction.id}` });
    buttons.push({ text: '✅ Simpan', callback_data: `reminder:private:${pendingAction.id}` }, { text: '❌ Batal', callback_data: `reminder:cancel:${pendingAction.id}` });
    return { reply_markup: { inline_keyboard: [buttons] } };
  }
  const prefix = pendingAction.kind === "routine_create" ? "routine" : pendingAction.kind === "router_publication" ? "routerpub" : !pendingAction.kind || MONEY_PENDING_KINDS.has(pendingAction.kind) ? "money" : "action";
  return {
    reply_markup: {
      inline_keyboard: [[
        { text: "✅ Simpan", callback_data: `${prefix}:confirm:${pendingAction.id}` },
        { text: "❌ Batal", callback_data: `${prefix}:cancel:${pendingAction.id}` },
      ]],
    },
  };
}

export async function replyMaybeWithConfirm(ctx, text, pendingAction, uploadPhoto = uploadVoucherPreview) {
  const chunks = splitTelegramText(pendingAction?.kind === 'reminder_create' ? pendingAction.summaryText : text);
  let extra = buildConfirmExtra(pendingAction);
  if (pendingAction?.previewWarning) await ctx.reply(pendingAction.previewWarning);
  const preview = pendingAction?.payload?.channelPreview;
  if (preview) {
    let stage = "baca gambar";
    try {
      const image = await voucherImage();
      if (image.hash !== preview.hash) throw new Error("Gambar berubah");
      stage = "kirim foto Telegram";
      const sent = await uploadPhoto(ctx.telegram, ctx.chat.id, image.bytes, preview.caption);
      const fileId = sent?.photo?.at(-1)?.file_id;
      if (!fileId) throw new Error("Telegram tidak mengembalikan identitas foto");
      stage = "simpan status preview";
      pendingAction.pendingStore.bindMessage?.(pendingAction.id, pendingAction.userId, sent.message_id);
      preview.shown = true;
      preview.fileId = fileId;
      if (!await pendingAction.pendingStore.updatePendingPayload(pendingAction.id, pendingAction.userId, pendingAction.payload)) throw new Error("Draft tidak aktif");
      extra.reply_markup.inline_keyboard.unshift([{ text: "✅ Simpan & Channel", callback_data: `voucher:channel:${pendingAction.id}` }]);
    } catch (error) {
      const rawCode = error?.code || error?.cause?.code;
      const code = typeof rawCode === "string" && /^(?:ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EPIPE|ENOENT)$/.test(rawCode) ? rawCode : "tidak tersedia";
      const http = Number(error?.response?.error_code);
      console.error(`Preview voucher gagal: tahap=${stage}; kode=${code}; telegram=${http >= 400 && http <= 599 ? http : "tidak tersedia"}`);
      await ctx.reply(stage === "simpan status preview"
        ? "Foto preview terkirim, tetapi draft tidak dapat disiapkan untuk channel. Buat draft baru untuk mencoba lagi."
        : "Preview foto tidak tersedia. Simpan biasa tetap bisa; buat draft baru untuk mencoba preview channel lagi.");
    }
  }
  for (let i = 0; i < chunks.length; i++) {
    const isLast = i === chunks.length - 1;
    await ctx.reply(chunks[i], isLast && extra ? extra : undefined);
  }
}

export function formatLoadingBar(percent, width = 20) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const filled = Math.round((clamped / 100) * width);
  return `Loading ${"█".repeat(filled)}${"▒".repeat(width - filled)} ${clamped}%`;
}

const sleep = (ms) => (ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve());

async function tryEdit(editFn, text, extra) {
  try {
    await editFn(text, extra);
  } catch (err) {
    if (String(err?.message || "").includes("message is not modified")) return;
  }
}

async function deliverFinal(ctx, editFn, mode, text, extra) {
  if (mode === "edit") {
    try {
      await editFn(String(text).slice(0, 4000), extra);
    } catch (err) {
      if (!String(err?.message || "").includes("message is not modified")) throw err;
    }
    return;
  }

  const chunks = splitTelegramText(text);
  if (!chunks.length) {
    await tryEdit(editFn, "Selesai.", extra);
    return;
  }
  await editFn(chunks[0], chunks.length === 1 ? extra : undefined);
  for (let i = 1; i < chunks.length; i++) {
    await ctx.reply(chunks[i], i === chunks.length - 1 ? extra : undefined);
  }
}

export async function runWithProgress({
  ctx,
  mode = "reply",
  stepMs = 100,
  finishDelayMs = 0,
  task,
  formatResult = (value) => ({ text: String(value ?? "") }),
  formatError,
}) {
  let editFn;
  if (mode === "edit") {
    editFn = (text, extra) => ctx.editMessageText(text, extra);
    await tryEdit(editFn, formatLoadingBar(0));
  } else {
    const sent = await ctx.reply(formatLoadingBar(0));
    editFn = (text, extra) => ctx.telegram.editMessageText(sent.chat.id, sent.message_id, undefined, text, extra);
  }

  let taskDone = false;
  const taskPromise = Promise.resolve()
    .then(() => task())
    .finally(() => { taskDone = true; });
  taskPromise.catch(() => {});

  for (const pct of [25, 50, 75]) {
    if (!taskDone) await sleep(stepMs);
    await tryEdit(editFn, formatLoadingBar(pct));
  }

  let result;
  try {
    result = await taskPromise;
  } catch (error) {
    if (formatError) {
      const errOut = formatError(error);
      await deliverFinal(ctx, editFn, mode, errOut.text, errOut.extra);
      return null;
    }
    throw error;
  }

  await tryEdit(editFn, formatLoadingBar(100));
  if (finishDelayMs > 0) await sleep(finishDelayMs);

  const formatted = formatResult(result);
  if (formatted?.text !== undefined) {
    await deliverFinal(ctx, editFn, mode, formatted.text, formatted.extra);
  }
  return result;
}

export async function runWithTyping({
  ctx,
  task,
  formatText = (value) => String(value ?? ""),
  getPendingAction = () => undefined,
  onError,
}) {
  const sendTyping = () => Promise.resolve(ctx.telegram?.sendChatAction(ctx.chat.id, "typing")).catch(() => {});
  await sendTyping();
  const timer = setInterval(sendTyping, 4000);
  timer.unref?.();

  try {
    const result = await task();
    const text = formatText(result);
    const pendingAction = getPendingAction();
    if (text || pendingAction?.kind === 'reminder_create') {
      await replyMaybeWithConfirm(ctx, text, pendingAction);
    }
    return result;
  } catch (error) {
    if (onError) {
      const errText = onError(error);
      if (errText) await replyText(ctx, errText);
      return null;
    }
    throw error;
  } finally {
    clearInterval(timer);
  }
}
