import { logFailure } from '../utils/diagnostics.js';
import { voucherImage } from "../services/voucher-channel.js";
import { inspectChannel } from "../services/channel.js";
import { executeConfirmedAction } from "../services/money.js";

export async function handleVoucherChannel({ ctx, action, id, allowedUserId, pendingStore, sheetsService, api, readImage = voucherImage }) {
  if (ctx.chat?.type !== "private" || String(ctx.from?.id) !== String(allowedUserId)) return ctx.answerCbQuery("Akses ditolak.");
  const uid = String(ctx.from.id);
  const existing = await pendingStore.getById(id, uid);
  if (!existing || !["rewards_create", "rewards_sell"].includes(existing.kind) || !existing.payload.channelPreview?.shown || !existing.payload.channelPreview.fileId) return ctx.answerCbQuery("Preview tidak tersedia; buat draft baru.");
  const preview = existing.payload.channelPreview;
  if (action === "channel") {
    const claimed = await pendingStore.claimForExecution(id, uid, "processing_channel");
    if (!claimed) return ctx.answerCbQuery("Draft sudah tidak aktif atau sedang diproses.");
    await ctx.answerCbQuery("Menyimpan voucher...").catch(() => {});
    await ctx.editMessageText("⏳ Menyimpan voucher dan menyiapkan posting channel...").catch(() => {});
    try {
      // Validate before writing, so an invalid preview never causes a surprise save.
      const image = await readImage();
      if (image.hash !== preview.hash) throw new Error("Gambar preview berubah.");
      await inspectChannel(api, preview.channelId);
    } catch {
      await pendingStore.transition(id, uid, "processing_channel", "pending");
      return ctx.editMessageText("⚠️ Foto berubah atau channel tidak tersedia. Voucher belum disimpan; buat draft baru atau pilih Simpan biasa.", { reply_markup: { inline_keyboard: [[{ text: "✅ Simpan", callback_data: `money:confirm:${id}` }, { text: "❌ Batal", callback_data: `money:cancel:${id}` }]] } });
    }
    try {
      await executeConfirmedAction(claimed, sheetsService);
    } catch {
      await pendingStore.transition(id, uid, "processing_channel", "voucher_save_unknown");
      return ctx.editMessageText("⚠️ Hasil penyimpanan belum pasti. Periksa Google Sheets sebelum membuat draft baru.");
    }
    await pendingStore.transition(id, uid, "processing_channel", "voucher_saved");
  } else {
    if (existing.status !== "voucher_saved") return ctx.answerCbQuery("Posting tidak tersedia untuk dicoba ulang.");
    await ctx.answerCbQuery("Menyiapkan posting...");
    await ctx.editMessageText("⏳ Menyiapkan posting channel...").catch(() => {});
  }
  if (!await pendingStore.transition(id, uid, "voucher_saved", "voucher_sending")) return;
  await ctx.editMessageText("⏳ Voucher tersimpan. Mengirim foto dan caption ke channel...").catch(() => {});
  let image;
  try {
    image = await readImage();
    if (image.hash !== preview.hash) throw new Error("Gambar berubah");
    await inspectChannel(api, preview.channelId);
  } catch {
    await pendingStore.transition(id, uid, "voucher_sending", "voucher_saved", 'asset');
    return ctx.editMessageText("✅ Voucher tersimpan. Foto atau channel belum siap; posting belum dikirim. Pulihkan foto preview dan izin channel, lalu coba posting lagi.", { reply_markup: { inline_keyboard: [[{ text: "🔁 Coba posting lagi", callback_data: `voucher:retry:${id}` }]] } });
  }
  try {
    await api.sendPhoto(preview.channelId, preview.fileId, { caption: preview.caption });
  } catch (error) {
    const code = Number(error?.response?.error_code);
    if (code >= 400 && code < 500) {
      await pendingStore.transition(id, uid, "voucher_sending", "voucher_saved");
      return ctx.editMessageText("✅ Voucher tersimpan. Telegram menolak posting; setelah masalah diperbaiki, coba kirim posting lagi.", { reply_markup: { inline_keyboard: [[{ text: "🔁 Coba posting lagi", callback_data: `voucher:retry:${id}` }]] } });
    }
    await pendingStore.transition(id, uid, "voucher_sending", "voucher_unknown");
    return ctx.editMessageText("✅ Voucher tersimpan. ⚠️ Hasil posting belum pasti; periksa channel sebelum mencoba lagi agar tidak terjadi duplikat.");
  }
  await pendingStore.transition(id, uid, "voucher_sending", "confirmed");
  return ctx.editMessageText("✅ Voucher tersimpan dan posting terkirim ke channel.");
}

export function registerVoucherChannelHandlers(bot, deps) {
  const allowed = (ctx) => ctx.chat?.type === "private" && String(ctx.from?.id) === String(deps.allowedUserId);
  bot.command("voucherstatus", async (ctx) => {
    if (!allowed(ctx)) return;
    const items = await deps.pendingStore.listUnresolvedVouchers(ctx.from.id);
    if (!items.length) return ctx.reply("Tidak ada proses voucher yang perlu diperiksa.");
    await ctx.reply("Proses voucher yang perlu diperiksa (maksimal 10):");
    for (const item of items) {
      let instruction, buttons;
      if (item.status === "voucher_saved") {
        instruction = "Voucher sudah tersimpan; posting belum dikirim atau ditolak. Periksa preview sebelumnya sebelum melanjutkan.";
        buttons = [{ text: "🔁 Kirim posting", callback_data: `voucher:retry:${item.id}` }];
      } else if (item.status === "voucher_unknown") {
        instruction = "Hasil posting belum pasti. Periksa channel secara langsung, lalu pilih hasilnya.";
        buttons = [{ text: "Sudah ada di channel", callback_data: `vrec:sent:${item.id}` }, { text: "Tidak ada di channel", callback_data: `vrec:absent:${item.id}` }];
      } else {
        instruction = "Hasil penyimpanan belum pasti. Periksa Google Sheets secara langsung, lalu pilih hasilnya.";
        buttons = [{ text: "Ada di Sheets", callback_data: `vrec:saved:${item.id}` }, { text: "Tidak ada di Sheets", callback_data: `vrec:missing:${item.id}` }];
      }
      await ctx.reply(`${item.summary_text}\n\n${instruction}`, { reply_markup: { inline_keyboard: [buttons] } });
    }
  });
  bot.action(/^vrec:(sent|absent|saved|missing):([a-f0-9]+)$/, async (ctx) => {
    if (!allowed(ctx)) return ctx.answerCbQuery("Akses ditolak.");
    const [, choice, id] = ctx.match;
    const uid = String(ctx.from.id);
    const item = await deps.pendingStore.getById(id, uid);
    let from, to;
    if (item?.status === "voucher_unknown" && ["sent", "absent"].includes(choice)) {
      from = "voucher_unknown"; to = choice === "sent" ? "confirmed" : "voucher_saved";
    } else if (["unknown", "voucher_save_unknown"].includes(item?.status) && ["saved", "missing"].includes(choice)) {
      from = item.status;
      to = choice === "missing" ? "cancelled" : from === "voucher_save_unknown" && item.payload.channelPreview?.shown ? "voucher_saved" : "confirmed";
    } else return ctx.answerCbQuery("Status sudah berubah. Buka /voucherstatus lagi.");
    if (!await deps.pendingStore.transition(id, uid, from, to)) return ctx.answerCbQuery("Status sudah berubah. Buka /voucherstatus lagi.");
    await ctx.answerCbQuery("Status diperbarui.");
    if (to === "voucher_saved") return ctx.editMessageText("Hasil pemeriksaan dicatat. Posting belum dikirim pada langkah ini; periksa preview sebelumnya dan pilih tombol bila ingin mengirim.", { reply_markup: { inline_keyboard: [[{ text: "🔁 Kirim posting", callback_data: `voucher:retry:${id}` }]] } });
    return ctx.editMessageText(choice === "missing" ? "Pemeriksaan dicatat. Buat draft baru jika ingin mencatat voucher." : "Pemeriksaan dicatat; proses ini ditutup.");
  });
  bot.action(/^voucher:(channel|retry):([a-f0-9]+)$/, async (ctx) => {
    try { await handleVoucherChannel({ ctx, action: ctx.match[1], id: ctx.match[2], api: bot.telegram, ...deps }); }
    catch (error) { logFailure('Voucher channel', error); await ctx.answerCbQuery("Terjadi gangguan. Periksa status sebelum mencoba lagi.").catch(() => {}); }
  });
}
