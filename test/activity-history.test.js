import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../src/database.js';
import { activityRange, createActivityHistoryStore, formatActivityPage } from '../src/services/activity-history.js';
import { createRoutineStore } from '../src/services/routine.js';
import { createRouterPublicationStore } from '../src/services/router-publication.js';
import { createPendingActionsStore } from '../src/services/pending.js';

function dbWithStore() {
  const pool = createDatabase(':memory:', { quiet: true });
  return { pool, store: createActivityHistoryStore(pool) };
}

test('activity history validates event fields, cleans labels, and scopes reads by user', () => {
  const { pool, store } = dbWithStore();
  store.record({ userId: '1', category: 'voucher', action: 'voucher_saved', status: 'saved', occurredAt: '2026-12-21T03:00:00.000Z', source: 'pending_actions', sourceId: 'a1', label: 'Overwatch 1000\nprivate detail', timeBasis: 'event' });
  store.record({ userId: '2', category: 'voucher', action: 'voucher_saved', status: 'saved', occurredAt: '2026-12-21T03:00:00.000Z', source: 'pending_actions', sourceId: 'b1', label: 'Roblox 840', timeBasis: 'event' });
  assert.equal(store.list({ userId: '1', start: '2026-12-21T00:00:00Z', end: '2026-12-22T00:00:00Z' }).total, 1);
  assert.equal(store.list({ userId: '1', start: '2026-12-21T00:00:00Z', end: '2026-12-22T00:00:00Z' }).rows[0].label, 'Overwatch 1000 private detail');
  assert.throws(() => store.record({ userId: '1', category: 'money', action: 'x', status: 'sent', occurredAt: 'bad', source: 'x', sourceId: '1', label: 'x', timeBasis: 'event' }), /tidak valid/i);
  pool.end();
});

test('activity history filters category and paginates newest first with ten items', () => {
  const { pool, store } = dbWithStore();
  for (let i = 0; i < 12; i++) store.record({ userId: '1', category: i === 0 ? 'routine' : 'voucher', action: 'voucher_saved', status: 'saved', occurredAt: new Date(Date.UTC(2026, 11, 21, 0, i)).toISOString(), source: 'test', sourceId: String(i), label: `Voucher ${i}`, timeBasis: 'event' });
  const first = store.list({ userId: '1', start: '2026-12-20T00:00:00Z', end: '2026-12-22T00:00:00Z', limit: 10, offset: 0 });
  assert.equal(first.total, 12);
  assert.equal(first.rows.length, 10);
  assert.equal(first.rows[0].source_id, '11');
  assert.equal(store.list({ userId: '1', start: '2026-12-20T00:00:00Z', end: '2026-12-22T00:00:00Z', category: 'routine' }).total, 1);
  assert.equal(store.list({ userId: '1', start: '2026-12-20T00:00:00Z', end: '2026-12-22T00:00:00Z', limit: 100 }).rows.length, 10);
  pool.end();
});

test('legacy backfill is idempotent and never infers voucher channel delivery', async () => {
  const { pool, store } = dbWithStore();
  const past = '2026-12-20T10:00:00.000Z';
  await pool.query("INSERT INTO pending_actions (id,user_id,kind,payload_json,summary_text,status,created_at,expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", ['v1', '1', 'rewards_sell', JSON.stringify({ product: 'Roblox', denomination: 840, code: 'PRIVATE-CODE', buyer: 'Private Buyer' }), 'private summary', 'confirmed', past, past]);
  await pool.query('INSERT INTO routines (id,user_id,channel_id,start_at,end_at,created_at,status) VALUES ($1,$2,$3,$4,$5,$6,$7)', [4, '1', '-100123', past, past, past, 'completed']);
  await pool.query('INSERT INTO routine_events (id,routine_id,kind,due_at,status) VALUES ($1,$2,$3,$4,$5)', [8, 4, 'open', past, 'sent']);
  await pool.query('INSERT INTO router_publications (id,user_id,channel_id,due_at,template,fields_json,status,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [9, '1', '-100123', past, 'private caption', '[]', 'sent', past]);
  assert.ok((await store.backfillLegacy()).inserted > 0);
  const count = store.list({ userId: '1', start: '2026-12-19T00:00:00Z', end: '2026-12-22T00:00:00Z' }).total;
  await store.backfillLegacy();
  assert.equal(store.list({ userId: '1', start: '2026-12-19T00:00:00Z', end: '2026-12-22T00:00:00Z' }).total, count);
  const voucher = store.list({ userId: '1', start: '2026-12-19T00:00:00Z', end: '2026-12-22T00:00:00Z', category: 'voucher' }).rows[0];
  assert.equal(voucher.status, 'saved');
  assert.equal(voucher.time_basis, 'draft');
  assert.match(voucher.label, /posting lama tidak tercatat/i);
  assert.doesNotMatch(JSON.stringify(voucher), /PRIVATE-CODE|Private Buyer/);
  pool.end();
});

test('activityRange uses backward-looking WIB calendar days', () => {
  const now = new Date('2026-12-21T17:30:00.000Z');
  assert.deepEqual(activityRange('today', now), { key: 'today', start: '2026-12-21T17:00:00.000Z', end: '2026-12-22T17:00:00.000Z' });
  const week = activityRange('7d', now);
  assert.equal(week.start, '2026-12-15T17:00:00.000Z');
  assert.equal(week.end, '2026-12-22T17:00:00.000Z');
});

test('formatActivityPage distinguishes legacy creation time from real event time and status', () => {
  const result = formatActivityPage({ key: '7d', category: 'voucher', page: 0, now: new Date('2026-12-21T17:30:00.000Z'), rows: [
    { category: 'voucher', action: 'legacy_snapshot', status: 'saved', occurred_at: '2026-12-20T03:00:00.000Z', time_basis: 'draft', label: 'Roblox 840 · status posting lama tidak tercatat', legacy: 1 },
    { category: 'voucher', action: 'channel_post', status: 'sent', occurred_at: '2026-12-20T04:00:00.000Z', time_basis: 'event', label: 'Overwatch 1000', legacy: 0 },
  ], total: 2 });
  assert.match(result, /Riwayat Nerissa · 7 Hari/);
  assert.match(result, /channel terkirim/);
  assert.match(result, /draft dibuat 10\.00 WIB/);
  assert.match(result, /status terakhir diketahui/);
});

test('routine and 9Router schedule changes append safe timestamped history events', async () => {
  const pool = createDatabase(':memory:', { quiet: true });
  const history = createActivityHistoryStore(pool);
  const pending = createPendingActionsStore(pool);
  const routine = createRoutineStore(pool, history);
  const reports = createRouterPublicationStore(pool, history);
  const from = '2029-12-31T23:00:00.000Z';
  const expires = '2030-01-10T00:00:00.000Z';
  await pool.query("INSERT INTO pending_actions (id,user_id,kind,payload_json,summary_text,status,created_at,expires_at) VALUES ($1,$2,$3,$4,$5,'pending',$6,$7)", ['routine-draft', '1', 'routine_create', JSON.stringify({ start: '2030-01-01T00:00:00.000Z', end: '2030-01-01T05:00:00.000Z', poetryTimes: [], channelId: '-100123' }), 'private', from, expires]);
  const routineId = routine.confirmDraft({ id: 'routine-draft', userId: '1', channelId: '-100123', now: new Date(from) });
  assert.ok(routineId);
  assert.equal(history.list({ userId: '1', start: from, end: expires, category: 'routine' }).total, 1);
  const routineEventId = pool.query('SELECT id FROM routine_events WHERE routine_id = $1 LIMIT 1', [routineId]).rows[0].id;
  assert.equal(routine.transition(routineEventId, 'pending', 'sending', new Date(from)), true);
  assert.equal(routine.transition(routineEventId, 'sending', 'sent', new Date('2030-01-01T00:01:00.000Z')), true);
  assert.ok(history.list({ userId: '1', start: from, end: expires, category: 'routine' }).rows.some((row) => row.status === 'sent'));
  assert.equal(routine.cancel(routineId, '1'), true);
  assert.ok(history.list({ userId: '1', start: '2000-01-01T00:00:00Z', end: '2100-01-01T00:00:00Z', category: 'routine' }).rows.some((row) => row.status === 'cancelled'));
  const reportDraft = await pending.create({ userId: '1', kind: 'router_publication', summaryText: 'private', ttlHours: 100000, payload: { dueAt: '2030-01-01T06:00:00.000Z', channelId: '-100123', fields: ['requests'], template: 'private caption' } });
  const reportId = reports.confirmDraft({ id: reportDraft.id, userId: '1', channelId: '-100123', now: new Date(from) });
  assert.ok(reportId);
  assert.equal(history.list({ userId: '1', start: from, end: expires, category: '9router' }).rows[0].status, 'scheduled');
  assert.equal(reports.transition(reportId, 'pending', 'processing', new Date(from)), true);
  assert.equal(reports.transition(reportId, 'processing', 'sending', new Date(from)), true);
  assert.equal(reports.transition(reportId, 'sending', 'unknown', new Date('2030-01-01T00:02:00.000Z')), true);
  assert.ok(history.list({ userId: '1', start: from, end: expires, category: '9router' }).rows.some((row) => row.status === 'unknown'));
  const cancelDraft = await pending.create({ userId: '1', kind: 'router_publication', summaryText: 'private', ttlHours: 100000, payload: { dueAt: '2030-01-01T06:30:00.000Z', channelId: '-100123', fields: ['requests'], template: 'private caption' } });
  const cancelId = reports.confirmDraft({ id: cancelDraft.id, userId: '1', channelId: '-100123', now: new Date(from) });
  assert.equal(reports.cancel(cancelId, '1'), true);
  assert.ok(history.list({ userId: '1', start: '2000-01-01T00:00:00Z', end: '2100-01-01T00:00:00Z', category: '9router' }).rows.some((row) => row.status === 'cancelled'));
  pool.end();
});

test('voucher transitions record saved and uncertain outcomes without private payload data', async () => {
  const pool = createDatabase(':memory:', { quiet: true });
  const history = createActivityHistoryStore(pool);
  const pending = createPendingActionsStore(pool, history);
  const draft = await pending.create({ userId: '1', kind: 'rewards_sell', summaryText: 'private summary', payload: { product: 'Roblox', denomination: 840, code: 'SECRET-CODE', buyer: 'Private Buyer', note: 'private note' } });
  assert.equal(await pending.transition(draft.id, '1', 'pending', 'processing_channel'), true);
  assert.equal(await pending.transition(draft.id, '1', 'processing_channel', 'voucher_saved'), true);
  assert.equal(await pending.transition(draft.id, '1', 'voucher_saved', 'voucher_sending'), true);
  assert.equal(await pending.transition(draft.id, '1', 'voucher_sending', 'voucher_unknown'), true);
  const result = history.list({ userId: '1', start: '2000-01-01T00:00:00.000Z', end: '2100-01-01T00:00:00.000Z', category: 'voucher' });
  assert.deepEqual(result.rows.map((row) => row.status), ['unknown', 'sending', 'saved']);
  assert.doesNotMatch(JSON.stringify(result.rows), /SECRET-CODE|Private Buyer|private note/);
  pool.end();
});
