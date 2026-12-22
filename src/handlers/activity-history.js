import { editView, updateMenu } from '../utils/telegram.js';
import { activityRange, createActivityHistoryStore, formatActivityPage } from '../services/activity-history.js';

const PERIODS = [
  { key: 'today', text: 'Hari Ini' },
  { key: '7d', text: '7 Hari' },
  { key: '30d', text: '30 Hari' },
];
const CATEGORIES = [
  { key: 'all', text: 'Semua' },
  { key: 'voucher', text: 'Voucher' },
  { key: 'routine', text: 'Routine' },
  { key: '9router', text: '9Router' },
];

function keyboard(key, category, page, total) {
  const lastPage = Math.max(0, Math.ceil(total / 10) - 1);
  const rows = [
    PERIODS.map(({ key: value, text }) => ({ text: value === key ? `• ${text}` : text, callback_data: `history:range:${value}:${category}:0` })),
    CATEGORIES.map(({ key: value, text }) => ({ text: value === category ? `• ${text}` : text, callback_data: `history:category:${value}:${key}:0` })),
  ];
  const navigation = [];
  if (page > 0) navigation.push({ text: '‹ Lebih baru', callback_data: `history:page:${key}:${category}:${page - 1}` });
  if (page < lastPage) navigation.push({ text: 'Lebih lama ›', callback_data: `history:page:${key}:${category}:${page + 1}` });
  if (navigation.length) rows.push(navigation);
  rows.push([
    { text: '🔄 Refresh', callback_data: `history:refresh:${key}:${category}:${page}` },
    { text: '✖️ Tutup', callback_data: 'history:close' },
  ]);
  return { reply_markup: { inline_keyboard: rows } };
}

function requestedRange(text) {
  const value = String(text || '').replace(/^\/riwayat(?:@\S+)?\s*/i, '').trim().toLowerCase();
  if (!value) return '7d';
  if (/^(?:hari ini|today)$/.test(value)) return 'today';
  if (/^(?:7 hari|7hari|7d)$/.test(value)) return '7d';
  if (/^(?:30 hari|30hari|30d)$/.test(value)) return '30d';
  throw new Error('Gunakan /riwayat, /riwayat hari ini, atau /riwayat 30hari.');
}

export function registerActivityHistoryHandlers(bot, { allowedUserId, historyStore, pool, now = () => new Date(), backfillFailures = [] }) {
  const store = historyStore || createActivityHistoryStore(pool);
  const allowed = (ctx) => ctx.chat?.type === 'private' && String(ctx.from?.id) === String(allowedUserId);

  function view(ctx, key, category, page, edit = false) {
    const timestamp = now();
    const range = activityRange(key, timestamp);
    const result = store.list({ userId: ctx.from.id, start: range.start, end: range.end, category, limit: 10, offset: page * 10 });
    const safePage = page * 10 >= result.total ? Math.max(0, Math.ceil(result.total / 10) - 1) : page;
    const current = safePage === page ? result : store.list({ userId: ctx.from.id, start: range.start, end: range.end, category, limit: 10, offset: safePage * 10 });
    const text = formatActivityPage({ key, category, page: safePage, now: timestamp, rows: current.rows, total: current.total, backfillFailures });
    const extra = keyboard(key, category, safePage, current.total);
    if (edit) return updateMenu(ctx, text, extra, 'Memuat riwayat...');
    return ctx.reply(text, extra);
  }

  bot.command('riwayat', async (ctx) => {
    if (!allowed(ctx)) return;
    try { return await view(ctx, requestedRange(ctx.message?.text), 'all', 0); }
    catch (error) { return ctx.reply(error?.message?.startsWith('Gunakan /riwayat') ? error.message : 'Riwayat belum dapat dibuka. Coba lagi lewat /riwayat.'); }
  });

  bot.action(/^history:(range|category|page|refresh|close)(?::(today|7d|30d|all|voucher|routine|9router|\d+))?(?::(today|7d|30d|all|voucher|routine|9router|\d+))?(?::(\d{1,9}))?$/, async (ctx) => {
    if (!allowed(ctx)) return ctx.answerCbQuery('Akses ditolak.');
    const [, action, first, second, third] = ctx.match;
    if (action === 'close') {
      await ctx.answerCbQuery('Riwayat ditutup.');
      return editView(ctx, 'Riwayat ditutup. Ketik /riwayat kapan saja untuk membukanya kembali.');
    }
    let key = '7d';
    let category = 'all';
    let page = 0;
    if (action === 'range') { key = first; category = second; page = Number(third || 0); }
    if (action === 'category') { category = first; key = second; page = Number(third || 0); }
    if (action === 'page' || action === 'refresh') { key = first; category = second; page = Number(third || 0); }
    if (!['today', '7d', '30d'].includes(key) || !['all', 'voucher', 'routine', '9router'].includes(category) || !Number.isSafeInteger(page) || page < 0) return ctx.answerCbQuery('Filter riwayat tidak valid.');
    try { return view(ctx, key, category, page, true); }
    catch {
      return updateMenu(ctx, '⚠️ Riwayat belum dapat dibuka. Tekan Refresh untuk mencoba lagi.', keyboard(key, category, page, 0), 'Riwayat belum tersedia.');
    }
  });
}
