import { editView, updateMenu } from '../utils/telegram.js';
﻿import { formatSummaryStatus, summaryRange } from '../services/summary-status.js';

const RANGE_BUTTONS = [
  { text: '📌 Hari Ini', callback_data: 'summary:today' },
  { text: '🗓 7 Hari', callback_data: 'summary:7d' },
  { text: '🗓 30 Hari', callback_data: 'summary:30d' },
];

function summaryKeyboard(key) {
  return { reply_markup: { inline_keyboard: [RANGE_BUTTONS, [
    { text: '🔄 Refresh', callback_data: `summary:refresh:${key}` },
    { text: '✖️ Tutup', callback_data: 'summary:close' },
  ]] } };
}

function requestedRange(text) {
  const input = String(text || '').replace(/^\/summarystatus(?:@\S+)?\s*/i, '').trim().toLowerCase();
  if (!input) return 'today';
  if (/^(?:7hari|7 hari|7d)$/.test(input)) return '7d';
  if (/^(?:30hari|30 hari|30d)$/.test(input)) return '30d';
  if (/^(?:hari ini|today)$/.test(input)) return 'today';
  throw new Error('Gunakan /summarystatus, /summarystatus 7hari, atau /summarystatus 30hari.');
}

async function loadSummary({ userId, key, now, routineStore, publicationStore }) {
  const range = summaryRange(key, now);
  let routineRows = [];
  let routineEvents = new Map();
  let routerRows = [];
  const sourceErrors = [];

  try {
    routineRows = routineStore.list(userId, range, 100);
    routineEvents = new Map(routineRows.map((row) => [row.id, routineStore.events(row.id, userId)]));
  } catch {
    routineRows = [];
    routineEvents = new Map();
    sourceErrors.push('Routine');
  }
  try {
    routerRows = publicationStore.list(userId, range, 100);
  } catch {
    routerRows = [];
    sourceErrors.push('9Router');
  }
  return formatSummaryStatus({ key, now, routineRows, routineEvents, routerRows, sourceErrors });
}

export function registerSummaryStatusHandlers(bot, { allowedUserId, routineStore, publicationStore, now = () => new Date() }) {
  const allowed = (ctx) => ctx.chat?.type === 'private' && String(ctx.from?.id) === String(allowedUserId);

  const command = async (ctx) => {
    if (!allowed(ctx)) return;
    let key;
    try {
      key = requestedRange(ctx.message?.text);
      const result = await loadSummary({ userId: ctx.from.id, key, now: now(), routineStore, publicationStore });
      return ctx.reply(result.text, summaryKeyboard(key));
    } catch (error) {
      return ctx.reply(error?.message || 'Ringkasan aktivitas belum dapat dibuka.');
    }
  };
  bot.command('summarystatus', command);

  bot.action(/^summary:(today|7d|30d|close|refresh:(?:today|7d|30d))$/, async (ctx) => {
    if (!allowed(ctx)) return ctx.answerCbQuery('Akses ditolak.');
    const action = ctx.match?.[1] || 'today';
    if (action === 'close') {
      await ctx.answerCbQuery('Ringkasan ditutup.');
      return editView(ctx, 'Ringkasan aktivitas ditutup. Ketik /summarystatus kapan saja untuk membukanya kembali.');
    }
    const key = action.startsWith('refresh:') ? action.slice('refresh:'.length) : action;
    try {
      const result = await loadSummary({ userId: ctx.from.id, key, now: now(), routineStore, publicationStore });
      return updateMenu(ctx, result.text, summaryKeyboard(key), 'Memuat rentang...');
    } catch {
      return updateMenu(ctx, '⚠️ Ringkasan belum dapat dibuka. Tekan Refresh untuk mencoba lagi.', summaryKeyboard(key), 'Ringkasan belum tersedia.');
    }
  });
}
