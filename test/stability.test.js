import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../src/database.js';
import { createPendingActionsStore } from '../src/services/pending.js';
import { createActivityHistoryStore, formatActivityPage } from '../src/services/activity-history.js';
import { registerActivityHistoryHandlers } from '../src/handlers/activity-history.js';
import { registerSummaryStatusHandlers } from '../src/handlers/summary-status.js';

test('rejected inventory remains visible and uncertain saves point to Sheets', async t => {
  const db = createDatabase(':memory:', { quiet: true });
  t.after(() => db.end());
  const pending = createPendingActionsStore(db, createActivityHistoryStore(db));
  const draft = await pending.create({ userId: '1', kind: 'voucher_inventory', payload: {}, summaryText: 'stok' });
  await pending.claimForExecution(draft.id, '1', 'inventory_validating');
  await pending.transition(draft.id, '1', 'inventory_validating', 'inventory_sending');
  await pending.transition(draft.id, '1', 'inventory_sending', 'inventory_rejected');
  assert.equal((await pending.listInventoryStatus('1'))[0]?.status, 'inventory_rejected');
  const row = { category: 'voucher', action: 'voucher_unknown', status: 'unknown', label: 'Voucher', occurred_at: new Date().toISOString() };
  assert.match(formatActivityPage({ key: 'today', rows: [row] }), /Sheets/);
  assert.match(formatActivityPage({ key: 'today', rows: [{ ...row, action: 'voucher_post_unknown' }] }), /cek channel/);
});

test('restart excludes pending events of a newly recorded routine from legacy import', async t => {
  const db = createDatabase(':memory:', { quiet: true });
  t.after(() => db.end());
  const history = createActivityHistoryStore(db);
  const at = new Date().toISOString();
  db.query("INSERT INTO routines(user_id,channel_id,start_at,end_at,created_at) VALUES ('1','x',$1,$1,$1)", [at]);
  db.query("INSERT INTO routine_events(routine_id,kind,due_at) VALUES (1,'close',$1)", [at]);
  history.record({ userId: '1', category: 'routine', action: 'schedule_created', status: 'active', occurredAt: at, timeBasis: 'event', source: 'routines', sourceId: '1', label: 'Routine' });
  assert.deepEqual(await history.backfillLegacy(), { inserted: 0, failedCategories: [] });
});

for (const [register, data] of [[registerActivityHistoryHandlers, 'history:refresh:7d:all:0'], [registerSummaryStatusHandlers, 'summary:refresh:today']]) {
  test(data + ' keeps the existing view when Telegram reports no change', async () => {
    let edits = 0;
    const empty = { list: () => [] };
    const bot = { command() {}, action(pattern, fn) { this.run = fn; this.match = data.match(pattern); } };
    register(bot, { allowedUserId: '1', routineStore: empty, publicationStore: empty, historyStore: { list: () => ({ rows: [], total: 0 }) } });
    await bot.run({ from: { id: 1 }, chat: { type: 'private' }, match: bot.match, answerCbQuery: async () => {},
      editMessageText: async () => { edits++; throw new Error('Bad Request: message is not modified'); } });
    assert.equal(edits, 1);
  });
}

test('refresh acknowledges unchanged content without editing the message', async () => {
  const bot = { command(_, fn) { this.open = fn; }, action(pattern, fn) { this.run = fn; this.match = 'history:refresh:7d:all:0'.match(pattern); } };
  registerActivityHistoryHandlers(bot, { allowedUserId: '1', historyStore: { list: () => ({ rows: [], total: 0 }) } });
  const ctx = { from: { id: 1 }, chat: { type: 'private' }, match: bot.match,
    reply: async (text, extra) => { ctx.callbackQuery = { message: { text, ...extra } }; },
    answerCbQuery: async text => { ctx.ack = text; }, editMessageText: async () => { ctx.edited = true; } };
  await bot.open(ctx);
  await bot.run(ctx);
  assert.equal(ctx.ack, 'Data masih sama.');
  assert.equal(ctx.edited, undefined);
});
