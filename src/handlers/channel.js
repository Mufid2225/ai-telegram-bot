import { randomBytes } from "node:crypto";
import { inspectChannel } from "../services/channel.js";

export function registerChannelHandlers(bot, { allowedUserId, channelId }) {
  const drafts = new Map();
  const allowed = (ctx) => ctx.chat?.type === "private" && String(ctx.from?.id) === String(allowedUserId);
  bot.command("channel", async (ctx) => {
    if (!allowed(ctx)) return;
    const text = String(ctx.message?.text || "").replace(/^\/channel(?:@\S+)?\s*/i, "").trim();
    const identify = /^identify\s+(@[A-Za-z0-9_]{5,32})$/i.exec(text);
    if (identify) {
      try {
        const chat = await bot.telegram.getChat(identify[1]);
        if (chat.type !== "channel") throw new Error();
        return await ctx.reply(`Channel: ${chat.title}\nID: ${chat.id}\nPeriksa identitas channel, lalu atur CHANNEL_ID secara lokal.`);
      } catch { return await ctx.reply("Channel tidak dapat diperiksa. Pastikan username dan izin bot benar."); }
    }
    try {
      const channel = await inspectChannel(bot.telegram, channelId);
      if (text !== "test") return await ctx.reply(`Channel: ${channel.title}\nIzin posting: tersedia.\nGunakan /channel test untuk membuat preview pesan uji.`);
      const id = randomBytes(6).toString("hex");
      drafts.set(id, { userId: String(ctx.from.id), channelId: channel.id, expires: Date.now() + 300000 });
      return await ctx.reply(`Preview pesan untuk channel ${channel.title}:\n\n☁️ Halo dari Nerissa. Ini pesan uji koneksi channel. ♡\n\nKirim hanya setelah kamu menyetujui.`, { reply_markup: { inline_keyboard: [[{ text: "✅ Kirim", callback_data: `channel:send:${id}` }, { text: "❌ Batal", callback_data: `channel:cancel:${id}` }]] } });
    } catch { return await ctx.reply("Channel tidak tersedia atau bot belum memiliki izin posting. Periksa CHANNEL_ID dan izin admin."); }
  });
  bot.action(/^channel:(send|cancel):([a-f0-9]+)$/, async (ctx) => {
    if (!allowed(ctx)) return ctx.answerCbQuery("Akses ditolak.");
    const [, action, id] = ctx.match;
    const draft = drafts.get(id);
    if (!draft || draft.userId !== String(ctx.from.id) || draft.expires <= Date.now()) return ctx.answerCbQuery("Preview tidak aktif; buat ulang dengan /channel test.");
    drafts.delete(id);
    await ctx.answerCbQuery();
    if (action === "cancel") return ctx.editMessageText("Pesan uji dibatalkan.");
    try {
      await inspectChannel(bot.telegram, draft.channelId);
      await bot.telegram.sendMessage(draft.channelId, "☁️ Halo dari Nerissa. Ini pesan uji koneksi channel. ♡");
      return await ctx.editMessageText("✅ Pesan uji dikirim ke channel.");
    } catch {
      return await ctx.editMessageText("⚠️ Pengiriman belum dapat dipastikan. Periksa channel sebelum mencoba lagi agar tidak membuat duplikat.");
    }
  });
}
