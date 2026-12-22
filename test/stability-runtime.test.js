import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../src/database.js';
import { createPendingActionsStore } from '../src/services/pending.js';
import { runPendingConfirmation } from '../src/handlers/actions.js';
import { createReminderStore, processDueReminders } from '../src/services/reminder.js';

test('expired callback acknowledgement cannot strand an accepted confirmation', async t => {
  const db = createDatabase(':memory:', { quiet: true });
  t.after(() => db.end());
  const pendingStore = createPendingActionsStore(db);
  const draft = await pendingStore.create({ userId: '1', kind: 'calendar_create_event', payload: {}, summaryText: 'event' });
  let writes = 0;
  const ctx = { from: { id: 1 }, answerCbQuery: async () => { throw new Error('query is too old'); }, editMessageText: async () => {} };
  const confirm = () => runPendingConfirmation({ ctx, actionType: 'confirm', actionId: draft.id, allowedUserId: '1', pendingStore,
    stepMs: 0, executeAction: async () => { writes++; return 'OK'; } });
  await confirm();
  assert.equal(writes, 1);
  assert.equal((await pendingStore.getById(draft.id, '1')).status, 'confirmed');
});

test('concurrent checks claim even legacy private reminders once', async t => {
  const db = createDatabase(':memory:', { quiet: true });
  t.after(() => db.end());
  const store = createReminderStore(db);
  await store.create({ userId: '1', dueAt: '2020-01-01', message: 'test' });
  let sends = 0;
  const check = () => processDueReminders(store, async () => { sends++; });
  await Promise.all([check(), check()]);
  assert.equal(sends, 1);
});

test('a failed replacement leaves the original draft available', async t => {
  const db = createDatabase(':memory:', { quiet: true });
  t.after(() => db.end());
  const pending = createPendingActionsStore(db);
  const input = { userId: '1', kind: 'add_expenses', payload: {}, summaryText: 'draft' };
  const original = await pending.create(input);
  await assert.rejects(pending.create({ ...input, summaryText: null }));
  assert.equal((await pending.getById(original.id, '1')).status, 'pending');
});

test('poller stops taking work and drains the current tick', async () => {
  const { startPoller } = await import('../src/utils/poller.js');
  let release, runs = 0;
  const gate = new Promise(resolve => { release = resolve; });
  const worker = startPoller('test', 60000, async () => { runs++; await gate; });
  try {
    const overlap = worker.tick();
    const stopped = worker.stop();
    release();
    await Promise.all([overlap, stopped]);
    await worker.tick();
    assert.equal(runs, 1);
  } finally { release(); await worker.stop(); }
});
