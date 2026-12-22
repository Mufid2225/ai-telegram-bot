import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../src/database.js';
import { createPendingActionsStore } from '../src/services/pending.js';
import { createReminderStore, processDueReminders } from '../src/services/reminder.js';
import { executeTool } from '../src/tools.js';
import { buildConfirmExtra, replyMaybeWithConfirm } from '../src/utils/telegram.js';
import { registerReminderHandlers } from '../src/handlers/reminder.js';

const future = '2099-01-01T10:00:00+07:00';
function setup() {
  const db = createDatabase(':memory:', { quiet: true });
  const store = createReminderStore(db);
  const pendingStore = createPendingActionsStore(db);
  const context = { userId: '1', reminderStore: store, pendingStore, channelId: '-100123', privateChat: true };
  return { db, store, pendingStore, context };
}

async function draft(context) {
  return executeTool('save_reminder', { message: 'Rahasia pribadi', dueAt: future, publicMessage: 'Waktunya istirahat' }, context);
}

test('draft menolak waktu tanpa zona eksplisit', async () => {
  const { db, context } = setup();
  try {
    await executeTool('save_reminder', { message: 'Tes', dueAt: '2099-01-01T10:00:00' }, context);
    assert.equal(context.pendingAction, undefined);
  } finally { db.end(); }
});

test('daftar reminder menolak akses dari grup', async () => {
  const { db, store, context } = setup();
  try {
    await store.create({ userId: '1', message: 'isi rahasia', dueAt: future });
    context.privateChat = false;
    const reply = await executeTool('list_reminders', {}, context);
    assert.doesNotMatch(reply, /isi rahasia/);
  } finally { db.end(); }
});

test('draft hanya dapat dibuat di chat pribadi dan channel tanpa versi publik tidak ditawarkan', async () => {
  const { db, store, context } = setup();
  try {
    context.privateChat = false;
    await draft(context);
    assert.equal(context.pendingAction, undefined);
    context.privateChat = true;
    await executeTool('save_reminder', { message: 'Pribadi', dueAt: future }, context);
    const buttons = buildConfirmExtra(context.pendingAction).reply_markup.inline_keyboard.flat();
    assert.ok(!buttons.some(button => button.callback_data.includes(':channel:')));
    assert.equal((await store.listPending('1')).length, 0);
  } finally { db.end(); }
});

test('draft menunjukkan konten pasti dan tidak menyimpan sebelum konfirmasi', async () => {
  const { db, store, context } = setup();
  try {
    await draft(context);
    assert.equal((await store.listPending('1')).length, 0);
    assert.equal(context.pendingAction.kind, 'reminder_create');
    let shown;
    await replyMaybeWithConfirm({ reply: async (text, extra) => { shown = { text, extra }; } }, 'AI says anything', context.pendingAction);
    assert.match(shown.text, /Rahasia pribadi/);
    assert.match(shown.text, /Waktunya istirahat/);
    assert.doesNotMatch(shown.text, /AI says anything/);
    assert.equal(buildConfirmExtra(context.pendingAction).reply_markup.inline_keyboard.flat().length, 3);
  } finally { db.end(); }
});

test('konfirmasi private plus channel atomik dan klik berulang tidak menggandakan', async () => {
  const { db, store, pendingStore, context } = setup();
  try {
    await draft(context);
    let handler;
    registerReminderHandlers({ action: (_pattern, fn) => { handler = fn; } }, { allowedUserId: '1', channelId: '-100123', reminderStore: store, pendingStore });
    const ctx = { from: { id: 1 }, chat: { type: 'private' }, match: [null, 'channel', context.pendingAction.id], answerCbQuery: async () => {}, editMessageText: async () => {} };
    await Promise.all([handler(ctx), handler(ctx)]);
    assert.equal((await store.listPending('1')).length, 1);
    const rows = db.query('SELECT * FROM reminder_channel_delivery').rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].public_message, 'Waktunya istirahat');
  } finally { db.end(); }
});

test('pembatalan, klik tanpa hak, channel berubah, dan draft kedaluwarsa tidak menyimpan', async () => {
  const { db, store, pendingStore, context } = setup();
  try {
    let handler;
    registerReminderHandlers({ action: (_pattern, fn) => { handler = fn; } }, { allowedUserId: '1', channelId: '-100999', reminderStore: store, pendingStore });
    const click = (action, id, from = 1, type = 'private') => ({ from: { id: from }, chat: { type }, match: [null, action, id], answerCbQuery: async () => {}, editMessageText: async () => {} });
    await draft(context);
    const id = context.pendingAction.id;
    await handler(click('channel', id, 2));
    await handler(click('private', id, 1, 'group'));
    await handler(click('channel', id));
    assert.equal((await store.listPending('1')).length, 0);
    await handler(click('cancel', id));
    await handler(click('private', id));
    assert.equal((await store.listPending('1')).length, 0);
    await draft(context);
    db.query("UPDATE pending_actions SET expires_at = $1 WHERE id = $2", ['2000-01-01T00:00:00.000Z', context.pendingAction.id]);
    await handler(click('private', context.pendingAction.id));
    assert.equal((await store.listPending('1')).length, 0);
  } finally { db.end(); }
});

test('penghapusan reminder juga membersihkan status pengiriman', async () => {
  const { db, store, pendingStore, context } = setup();
  try {
    await draft(context);
    let handler;
    registerReminderHandlers({ action: (_pattern, fn) => { handler = fn; } }, { allowedUserId: '1', channelId: '-100123', reminderStore: store, pendingStore });
    await handler({ from: { id: 1 }, chat: { type: 'private' }, match: [null, 'channel', context.pendingAction.id], answerCbQuery: async () => {}, editMessageText: async () => {} });
    const id = (await store.listPending('1'))[0].id;
    assert.equal(await store.remove(id, '2'), false);
    assert.equal(await store.remove(id, '1'), true);
    assert.equal(db.query('SELECT * FROM reminder_channel_delivery').rows.length, 0);
    assert.equal(db.query('SELECT * FROM reminder_private_delivery').rows.length, 0);
  } finally { db.end(); }
});

test('status macet ditampilkan di daftar agar pengguna dapat memeriksa hasil', async () => {
  const { db, store, pendingStore, context } = setup();
  try {
    await draft(context);
    let handler;
    registerReminderHandlers({ action: (_pattern, fn) => { handler = fn; } }, { allowedUserId: '1', channelId: '-100123', reminderStore: store, pendingStore });
    await handler({ from: { id: 1 }, chat: { type: 'private' }, match: [null, 'channel', context.pendingAction.id], answerCbQuery: async () => {}, editMessageText: async () => {} });
    const id = (await store.listPending('1'))[0].id;
    await store.claimPrivate(id);
    await store.claimChannel(id);
    const result = await executeTool('list_reminders', {}, context);
    assert.match(result, /belum dapat dipastikan/i);
    assert.match(result, /channel/i);
  } finally { db.end(); }
});

test('reminder baru tidak mengulang kirim pribadi setelah hasil tidak pasti', async () => {
  const { db, store, pendingStore, context } = setup();
  try {
    await draft(context);
    let handler;
    registerReminderHandlers({ action: (_pattern, fn) => { handler = fn; } }, { allowedUserId: '1', channelId: '-100123', reminderStore: store, pendingStore });
    await handler({ from: { id: 1 }, chat: { type: 'private' }, match: [null, 'private', context.pendingAction.id], answerCbQuery: async () => {}, editMessageText: async () => {} });
    let attempts = 0;
    const send = async () => { attempts++; throw new Error('timeout'); };
    await processDueReminders(store, send, new Date('2099-01-02T00:00:00Z'));
    await processDueReminders(store, send, new Date('2099-01-02T00:01:00Z'));
    assert.equal(attempts, 1);
    assert.equal(db.query('SELECT status FROM reminder_private_delivery').rows[0].status, 'unknown');
  } finally { db.end(); }
});

test('restart setelah klaim tidak mengirim ulang pesan dan status tetap terlihat', async () => {
  const { db, store, pendingStore, context } = setup();
  try {
    await draft(context);
    let handler;
    registerReminderHandlers({ action: (_pattern, fn) => { handler = fn; } }, { allowedUserId: '1', channelId: '-100123', reminderStore: store, pendingStore });
    await handler({ from: { id: 1 }, chat: { type: 'private' }, match: [null, 'channel', context.pendingAction.id], answerCbQuery: async () => {}, editMessageText: async () => {} });
    const id = (await store.listPending('1'))[0].id;
    await store.claimPrivate(id);
    await store.claimChannel(id);
    let count = 0;
    await processDueReminders(createReminderStore(db), async () => { count++; }, new Date('2099-01-02T00:00:00Z'), '-100123');
    assert.equal(count, 0);
    assert.match(await executeTool('list_reminders', {}, context), /belum dapat dipastikan/);
  } finally { db.end(); }
});

test('kedua tujuan terkirim sekali dengan konten terpisah', async () => {
  const { db, store, pendingStore, context } = setup();
  try {
    await draft(context);
    let handler;
    registerReminderHandlers({ action: (_pattern, fn) => { handler = fn; } }, { allowedUserId: '1', channelId: '-100123', reminderStore: store, pendingStore });
    await handler({ from: { id: 1 }, chat: { type: 'private' }, match: [null, 'channel', context.pendingAction.id], answerCbQuery: async () => {}, editMessageText: async () => {} });
    const calls = [];
    const send = async (id, text) => calls.push({ id, text });
    await processDueReminders(store, send, new Date('2099-01-02T00:00:00Z'), '-100123');
    await processDueReminders(store, send, new Date('2099-01-02T00:01:00Z'), '-100123');
    assert.deepEqual(calls, [{ id: '1', text: 'Reminder: Rahasia pribadi' }, { id: '-100123', text: 'Waktunya istirahat' }]);
    assert.equal(db.query('SELECT status FROM reminder_private_delivery').rows[0].status, 'sent');
    assert.equal(db.query('SELECT status FROM reminder_channel_delivery').rows[0].status, 'sent');
  } finally { db.end(); }
});

test('dua tujuan terpisah dan kegagalan channel tidak dicoba ulang otomatis', async () => {
  const { db, store, pendingStore, context } = setup();
  try {
    await draft(context);
    let handler;
    registerReminderHandlers({ action: (_pattern, fn) => { handler = fn; } }, { allowedUserId: '1', channelId: '-100123', reminderStore: store, pendingStore });
    await handler({ from: { id: 1 }, chat: { type: 'private' }, match: [null, 'channel', context.pendingAction.id], answerCbQuery: async () => {}, editMessageText: async () => {} });
    const calls = [];
    const send = async (id, text) => { calls.push({ id, text }); if (id === '-100123') throw new Error('timeout'); };
    await processDueReminders(store, send, new Date('2099-01-02T00:00:00Z'), '-100123');
    await processDueReminders(store, send, new Date('2099-01-02T00:01:00Z'), '-100123');
    assert.equal(calls.filter(x => x.id === '1' && x.text.startsWith('Reminder:')).length, 1);
    assert.equal(calls.filter(x => x.id === '1' && x.text.includes('belum dapat dipastikan')).length, 1);
    assert.equal(calls.filter(x => x.id === '-100123').length, 1);
    assert.equal(calls.find(x => x.id === '-100123').text, 'Waktunya istirahat');
    assert.equal(db.query('SELECT status FROM reminder_channel_delivery').rows[0].status, 'unknown');
  } finally { db.end(); }
});
