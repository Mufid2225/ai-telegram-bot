import test from 'node:test';
import assert from 'node:assert/strict';
import { registerActivityHistoryHandlers } from '../src/handlers/activity-history.js';
import { BOT_COMMANDS } from '../src/handlers/menu.js';

function setup(overrides = {}) {
  const handlers = {};
  const bot = { command: (name, fn) => { handlers.command = fn; }, action: (pattern, fn) => { handlers.action = { pattern, fn }; } };
  const historyStore = { list: () => ({ rows: [], total: 0 }) };
  registerActivityHistoryHandlers(bot, { allowedUserId: '1', historyStore, now: () => new Date('2026-12-21T03:00:00Z'), ...overrides });
  return handlers;
}

function ctx({ userId = 1, chatType = 'private', text = '/riwayat' } = {}) {
  const value = { chat: { id: userId, type: chatType }, from: { id: userId }, message: { text } };
  value.reply = async (text, extra) => { value.replyResult = { text, extra }; };
  value.answerCbQuery = async (text) => { value.ack = text; };
  value.editMessageText = async (text, extra) => { value.editResult = { text, extra }; };
  return value;
}

test('/riwayat starts at 7 days and offers period, category, refresh, and close controls', async () => {
  assert.ok(BOT_COMMANDS.some((item) => item.command === 'riwayat'));
  const h = setup();
  const c = ctx();
  await h.command(c);
  assert.match(c.replyResult.text, /Riwayat Nerissa · 7 Hari/);
  const buttons = c.replyResult.extra.reply_markup.inline_keyboard.flat().map((item) => item.callback_data);
  assert.ok(buttons.includes('history:range:today:all:0'));
  assert.ok(buttons.includes('history:category:voucher:7d:0'));
  assert.ok(buttons.includes('history:refresh:7d:all:0'));
  assert.ok(buttons.includes('history:close'));
});

test('/riwayat filters in place and denies unauthorized callbacks', async () => {
  const h = setup();
  const c = ctx();
  c.match = ['history:category:routine:7d:0', 'category', 'routine', '7d', '0'];
  await h.action.fn(c);
  assert.match(c.editResult.text, /7 Hari · Routine/);
  const denied = ctx({ userId: 2 });
  denied.match = c.match;
  await h.action.fn(denied);
  assert.equal(denied.ack, 'Akses ditolak.');
  assert.equal(denied.editResult, undefined);
});

test('/riwayat paginates newest and closes by removing buttons', async () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ category: 'voucher', label: `Voucher ${i}`, status: 'saved', occurred_at: `2026-12-21T02:${String(59 - i).padStart(2, '0')}:00.000Z`, time_basis: 'event', legacy: 0 }));
  const h = setup({ historyStore: { list: ({ offset }) => ({ rows: offset ? [] : rows, total: 11 }) } });
  const c = ctx();
  c.match = ['history:range:today:all:0', 'range', 'today', 'all', '0'];
  await h.action.fn(c);
  assert.match(c.editResult.text, /11 aktivitas/);
  assert.ok(c.editResult.extra.reply_markup.inline_keyboard.flat().some((item) => item.callback_data.endsWith(':1')));
  const close = ctx();
  close.match = ['history:close', 'close'];
  await h.action.fn(close);
  assert.match(close.editResult.text, /ditutup/);
  assert.equal(close.editResult.extra, undefined);
});
