export function registerReminderHandlers(bot, { allowedUserId, channelId, reminderStore, pendingStore }) {
  bot.action(/^reminder:(channel|private|cancel):([a-f0-9]+)$/, async (ctx) => {
    if (ctx.chat?.type !== 'private' || String(ctx.from?.id) !== String(allowedUserId)) return ctx.answerCbQuery('Akses ditolak.');
    const [, action, id] = ctx.match;
    const userId = String(ctx.from.id);
    try {
      if (action === 'cancel') {
        const result = await pendingStore.cancelReminder(id, userId);
        await ctx.answerCbQuery(result ? 'Dibatalkan.' : 'Draft tidak aktif.');
        if (result) await ctx.editMessageText('❌ Draft reminder dibatalkan.');
        return;
      }
      const reminderId = reminderStore.confirmDraft({ actionId: id, userId, channelId, publish: action === 'channel' });
      await ctx.answerCbQuery(reminderId ? 'Reminder disimpan.' : 'Draft tidak aktif.');
      if (reminderId) await ctx.editMessageText(`✅ Reminder #${reminderId} disimpan untuk ${action === 'channel' ? 'chat pribadi dan channel' : 'chat pribadi'}.`);
    } catch {
      await ctx.answerCbQuery('Gagal menyimpan. Periksa waktu dan channel, lalu buat draft baru.');
    }
  });
}
