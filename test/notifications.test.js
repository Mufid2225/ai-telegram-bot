import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../src/database.js';
import { createActivityHistoryStore } from '../src/services/activity-history.js';
import { createPendingActionsStore } from '../src/services/pending.js';
import { deliverNotifications, recoverNotifications } from '../src/services/notifications.js';
import { registerNotificationHandlers } from '../src/handlers/notifications.js';
import { createRoutineStore, processRoutineEvents } from '../src/services/routine.js';
import { createRouterPublicationStore, processRouterPublications } from '../src/services/router-publication.js';

const now = new Date('2030-01-01T17:00:00Z');
function setup(t) {
  const pool = createDatabase(':memory:', { quiet: true });
  t.after(() => pool.end());
  const history = createActivityHistoryStore(pool);
  const add = (fields = {}) => history.record({ userId: '1', category: 'routine', action: 'event_skipped', status: 'skipped', occurredAt: now.toISOString(), source: 'routine_events', sourceId: '1', timeBasis: 'event', label: 'private detail', ...fields });
  const rows = () => pool.query('SELECT * FROM notifications ORDER BY event_id').rows;
  const send = (sendMessage, clock = now.getTime()) => deliverNotifications({ pool, allowedUserId: '1', sendMessage, clock: () => clock });
  return { pool, history, add, rows, send };
}

test('only new incidents reach the owner once, even with concurrent workers', async t => {
  const { add, rows, send } = setup(t);
  add({ legacy: true }); add({ status: 'cancelled' }); add({ status: 'sent' }); add({ userId: '2' }); add();
  add({ category: '9router', status: 'unknown', action: 'report_unknown' });
  const messages = [];
  const push = async (uid, text, extra) => { messages.push({ uid, text, extra }); };
  await Promise.all([send(push), send(push)]);
  assert.equal(rows().length, 3);
  assert.equal(messages.length, 2);
  assert.ok(messages.every(m => m.uid === '1' && !m.text.includes('private detail')));
  assert.match(messages.find(m => m.text.includes('9Router')).text, /Periksa channel/);
  assert.equal(messages[0].extra.reply_markup.inline_keyboard[0][0].callback_data, 'history:range:30d:routine:0');
});

test('restart detects missed schedules once, with separate due and detection times', async t => {
  const { pool, history, rows, send } = setup(t);
  const due = new Date(+now - 120000).toISOString();
  pool.query("INSERT INTO routines(user_id,channel_id,start_at,end_at,created_at) VALUES ('1','channel',$1,$1,$1)", [due]);
  pool.query("INSERT INTO routine_events(routine_id,kind,due_at) VALUES (1,'close',$1)", [due]);
  pool.query("INSERT INTO router_publications(user_id,channel_id,due_at,template,fields_json,created_at) VALUES ('1','channel',$1,'private','[]',$1)", [due]);
  const routine = createRoutineStore(pool, history);
  const router = createRouterPublicationStore(pool, history);
  for (let run = 0; run < 2; run++) {
    routine.recover(); router.recover();
    await processRoutineEvents({ store: routine, startedAt: now, now });
    await processRouterPublications({ store: router, startedAt: now, now });
  }
  assert.equal(rows().length, 2);
  const messages = [];
  for (let i = 0; i < 2; i++) await send(async (_, text) => messages.push(text));
  assert.equal(messages.length, 2);
  for (const text of messages) {
    assert.match(text, /Terdeteksi: .*00\.00 WIB/);
    assert.match(text, /Jadwal: .*23\.58 WIB/);
    assert.match(text, /Jadwal sudah lewat/);
  }
});

test('a Telegram cooldown applies to other queued notifications for the owner', async t => {
  const { add, send, rows } = setup(t);
  add(); add();
  await send(async () => { throw { response: { error_code: 429, parameters: { retry_after: 60 } } }; });
  await send(async () => {}, +now + 59000);
  assert.equal(rows()[1].attempts, 0);
  await send(async () => {}, +now + 60000);
  assert.equal(rows()[1].attempts, 1);
});

test('rate limits defer two retries; timeout, permanent refusal and interrupted claims stop', async t => {
  const { add, rows, send, pool } = setup(t);
  add();
  const limit = async () => { throw { response: { error_code: 429, parameters: { retry_after: 20 } } }; };
  for (const seconds of [0, 19, 20, 40]) await send(limit, +now + seconds * 1000);
  assert.equal(rows()[0].attempts, 3);
  add(); await send(async () => { throw new Error('timeout'); }, +now + 61000);
  add(); await send(async () => { throw { response: { error_code: 403 } }; }, +now + 62000);
  add(); pool.query("UPDATE notifications SET state='sending' WHERE state='pending'");
  recoverNotifications(pool, '1');
  await send(async () => {}, +now + 63000);
  assert.deepEqual(rows().map(r => r.state), ['failed', 'unknown', 'failed', 'unknown']);
});

test('voucher save uncertainty and manual cancellation stay silent; posting incidents persist', async t => {
  const { pool, history, rows } = setup(t);
  const store = createPendingActionsStore(pool, history);
  for (const [kind, from, to] of [['rewards_sell','processing_channel','voucher_save_unknown'], ['voucher_inventory','pending','cancelled'], ['voucher_inventory','inventory_sending','inventory_unknown'], ['rewards_create','voucher_sending','voucher_saved'], ['rewards_sell','voucher_sending','voucher_unknown']]) {
    const { id } = await store.create({ userId: '1', kind, payload: {}, summaryText: 'private' });
    if (from !== 'pending') await store.transition(id, '1', 'pending', from);
    await store.transition(id, '1', from, to);
    await store.transition(id, '1', from, to);
  }
  assert.equal(rows().length, 3);
});

test('private list uses WIB, paging, refresh and close without exposing errors', async t => {
  const { add, pool } = setup(t);
  for (let i = 0; i < 11; i++) add();
  add({ occurredAt: new Date(+now - 1).toISOString() });
  let command, action, pattern, text, extra;
  registerNotificationHandlers({ command(_, fn) { command = fn; }, action(re, fn) { pattern = re; action = fn; } }, { pool, allowedUserId: '1', now: () => now });
  const reply = async (s, e) => { text = s; extra = e; };
  const ctx = { chat: { type: 'private' }, from: { id: 1 }, reply, editMessageText: reply, answerCbQuery: async () => {} };
  const click = label => action({ ...ctx, match: extra.reply_markup.inline_keyboard.flat().find(b => b.text.includes(label)).callback_data.match(pattern) });
  await command({ ...ctx, chat: { type: 'group' } }); assert.equal(text, undefined);
  await command(ctx); assert.match(text, /12 notifikasi/);
  ctx.from.id = 2; await click('Hari Ini'); assert.match(text, /12 notifikasi/);
  ctx.from.id = 1; await click('Hari Ini'); assert.match(text, /11 notifikasi/);
  await click('Lebih lama'); assert.match(text, /2\/2/);
  await click('30 Hari'); assert.match(text, /12 notifikasi/);
  assert.ok(text.length < 4096);
  pool.query('DELETE FROM notifications'); await click('Refresh'); assert.match(text, /Tidak ada notifikasi/);
  pool.query('DROP TABLE notifications'); await click('Refresh'); assert.match(text, /belum dapat/);
  await click('Tutup'); assert.match(text, /ditutup/);
});
