import test from 'node:test';
import assert from 'node:assert/strict';
import { registerSummaryStatusHandlers } from '../src/handlers/summary-status.js';
import { BOT_COMMANDS } from '../src/handlers/menu.js';

function harness(overrides = {}) {
  let command;
  let action;
  const bot = { command: (name, fn) => { command = fn; }, action: (pattern, fn) => { action = { pattern, fn }; } };
  const routineStore = { list: () => [{ id: 3, status: 'active' }], events: () => [{ kind: 'open', due_at: '2026-12-21T00:00:00.000Z', status: 'sent' }] };
  const publicationStore = { list: () => [{ due_at: '2026-12-21T06:00:00.000Z', status: 'pending' }] };
  registerSummaryStatusHandlers(bot, { allowedUserId: '1', routineStore, publicationStore, now: () => new Date('2026-12-21T03:00:00.000Z'), ...overrides });
  return { command, action, routineStore, publicationStore };
}

function ctx({ chatType = 'private', userId = 1, text = '/summarystatus' } = {}) {
  const value = { chat: { id: userId, type: chatType }, from: { id: userId }, message: { text } };
  value.reply = async (textValue, extra) => { value.replyResult = { value: textValue, extra }; };
  value.answerCbQuery = async (message) => { value.ack = message; };
  value.editMessageText = async (textValue, extra) => { value.editResult = { value: textValue, extra }; };
  return value;
}
test('summarystatus command renders today and the inline date-range buttons', async () => {
  assert.ok(BOT_COMMANDS.some((item) => item.command === 'summarystatus'));
  const h = harness();
  const c = ctx();
  await h.command(c);
  assert.match(c.replyResult.value, /Hari Ini/);
  assert.match(c.replyResult.value, /07\.00 Open · terkirim/);
  assert.match(c.replyResult.value, /13\.00 Laporan 9Router · menunggu/);
  const buttons = c.replyResult.extra.reply_markup.inline_keyboard.flat().map((button) => button.callback_data);
  assert.deepEqual(buttons, ['summary:today', 'summary:7d', 'summary:30d', 'summary:refresh:today', 'summary:close']);
});

test('summarystatus accepts 7hari and callback changes the same message', async () => {
  const h = harness();
  const c = ctx({ text: '/summarystatus 7hari' });
  await h.command(c);
  assert.match(c.replyResult.value, /7 Hari ke Depan/);
  const buttonCtx = ctx();
  buttonCtx.match = ['summary:30d', '30d'];
  await h.action.fn(buttonCtx);
  assert.equal(buttonCtx.ack, 'Memuat rentang...');
  assert.match(buttonCtx.editResult.value, /30 Hari ke Depan/);
  assert.ok(buttonCtx.editResult.extra.reply_markup.inline_keyboard.flat().some((button) => button.callback_data === 'summary:refresh:30d'));
});

test('summarystatus rejects other users and group chats', async () => {
  const h = harness();
  for (const c of [ctx({ userId: 2 }), ctx({ chatType: 'group' })]) {
    await h.command(c);
    assert.equal(c.replyResult, undefined);
  }
});

test('summarystatus callback also enforces private allowed-user access', async () => {
  const h = harness();
  const c = ctx({ userId: 2 });
  c.match = ['summary:7d', '7d'];
  await h.action.fn(c);
  assert.equal(c.ack, 'Akses ditolak.');
  assert.equal(c.editResult, undefined);
});

test('summarystatus close callback removes the summary and its buttons', async () => {
  const h = harness();
  const c = ctx();
  c.match = ['summary:close', 'close'];
  await h.action.fn(c);
  assert.match(c.editResult.value, /Ringkasan aktivitas ditutup/);
  assert.equal(c.editResult.extra, undefined);
});

test('summarystatus reports one unavailable source while preserving the other', async () => {
  const h = harness({ routineStore: { list: () => { throw new Error('private details'); } } });
  const c = ctx();
  await h.command(c);
  assert.match(c.replyResult.value, /belum lengkap/i);
  assert.match(c.replyResult.value, /Routine tidak terbaca/);
  assert.match(c.replyResult.value, /Laporan 9Router/);
  assert.doesNotMatch(c.replyResult.value, /private details/);
});
