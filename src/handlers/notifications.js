import { editView, updateMenu } from '../utils/telegram.js';
import { activityRange } from '../services/activity-history.js';
import { formatIncident, listNotifications } from '../services/notifications.js';

const periods = { today: 'Hari Ini', '7d': '7 Hari', '30d': '30 Hari' };

function keyboard(key, page, pages) {
  const button = (text, range, index) => ({ text, callback_data: `notice:${range}:${index}` });
  const rows = [Object.entries(periods).map(([value, title]) => button(value === key ? `• ${title}` : title, value, 0))];
  const nav = [];
  if (page) nav.push(button('‹ Lebih baru', key, page - 1));
  if (page + 1 < pages) nav.push(button('Lebih lama ›', key, page + 1));
  if (nav.length) rows.push(nav);
  rows.push([button('🔄 Refresh', key, page), { text: '✖️ Tutup', callback_data: 'notice:close' }]);
  return { reply_markup: { inline_keyboard: rows } };
}

export function registerNotificationHandlers(bot, { pool, allowedUserId, now = () => new Date() }) {
  const allowed = ctx => ctx.chat?.type === 'private' && ctx.from?.id != null && String(ctx.from.id) === String(allowedUserId);
  function view(ctx, key, index, edit) {
    let text, extra;
    try {
      const { rows, page, pages, total } = listNotifications(pool, allowedUserId, activityRange(key, now()), index);
      const body = rows.map(formatIncident).join('\n\n') || 'Tidak ada notifikasi pada periode ini.';
      text = `🔔 Notifikasi Nerissa · ${periods[key]}\n\n${body}\n\nHalaman ${page + 1}/${pages} · ${total} notifikasi`;
      extra = keyboard(key, page, pages);
    } catch {
      text = '⚠️ Notifikasi belum dapat dibuka. Tekan Refresh untuk mencoba lagi.';
      extra = keyboard(key, index, 1);
    }
    if (!edit) return ctx.reply(text, extra);
    return updateMenu(ctx, text, extra, 'Memuat notifikasi...');
  }
  bot.command('notifikasi', ctx => {
    if (allowed(ctx)) return view(ctx, '7d', 0, false);
  });
  bot.action(/^notice:(?:close|(today|7d|30d):(\d{1,9}))$/, async ctx => {
    if (!allowed(ctx)) return ctx.answerCbQuery('Akses ditolak.');
    const [, key, page] = ctx.match;
    if (!key) await ctx.answerCbQuery('Notifikasi ditutup.');
    if (!key) return editView(ctx, 'Notifikasi ditutup. Ketik /notifikasi untuk membukanya kembali.');
    return view(ctx, key, Number(page), true);
  });
}
