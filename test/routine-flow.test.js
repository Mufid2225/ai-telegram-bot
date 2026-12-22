import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../src/database.js';
import { createPendingActionsStore } from '../src/services/pending.js';
import { createRoutineStore, processRoutineEvents } from '../src/services/routine.js';
import { extractRoutineInput, registerRoutineHandlers } from '../src/handlers/routine.js';

const start = '2030-01-01T00:00:00.000Z';
const end = '2030-01-01T05:00:00.000Z';
async function setup() {
  const db = createDatabase(':memory:', { quiet: true });
  const pending = createPendingActionsStore(db);
  const store = createRoutineStore(db);
  const draft = await pending.create({ userId: '1', kind: 'routine_create', summaryText: 'draft', ttlHours: 100000, payload: { start, end, poetryTimes: ['2030-01-01T02:00:00.000Z'], channelId: '-100123', assetHashes: { open: 'a', close: 'b' } } });
  const id = store.confirmDraft({ id: draft.id, userId: '1', channelId: '-100123', now: new Date('2029-12-31T23:00:00Z') });
  return { db, pending, store, draft, id };
}

test('routine confirmation is atomic, checks ownership, and rejects overlap', async () => {
  const { db, pending, store, draft, id } = await setup();
  assert.equal(store.confirmDraft({ id: draft.id, userId: '1', channelId: '-100123', now: new Date('2029-12-31T23:00:00Z') }), null);
  assert.equal(store.cancel(id, 'other'), false);
  const other = await pending.create({ userId: '1', kind: 'routine_create', summaryText: 'draft', ttlHours: 100000, payload: { start, end, poetryTimes: [], channelId: '-100123' } });
  assert.throws(() => store.confirmDraft({ id: other.id, userId: '1', channelId: '-100123', now: new Date('2029-12-31T23:00:00Z') }), /bertabrakan/);
  assert.equal(store.cancel(id, '1'), true);
  assert.ok(store.events(id, '1').every((event) => event.status === 'skipped'));
  db.end();
});

test('restart during hours sends open once and skips missed poetry', async () => {
  const { db, store, id } = await setup();
  const sent = [];
  const now = new Date('2030-01-01T03:00:00Z');
  const deps = { store, now, startedAt: now, channelId: '-100123', sendSticker: async (_id, kind) => sent.push(kind), sendMessage: async () => sent.push('poetry'), generatePoetry: async () => 'puisi', notify: async () => {}, clock: () => now.getTime() };
  await processRoutineEvents(deps);
  await processRoutineEvents(deps);
  assert.deepEqual(sent, ['open']);
  assert.deepEqual(store.events(id, '1').map((e) => e.status), ['sent', 'skipped', 'pending']);
  db.end();
});

test('restart after close skips all events; uncertain sends are never retried', async () => {
  const a = await setup();
  let sends = 0;
  const now = new Date('2030-01-01T06:00:00Z');
  const deps = { store: a.store, now, startedAt: now, channelId: '-100123', sendSticker: async () => { sends++; }, sendMessage: async () => { sends++; }, generatePoetry: async () => 'puisi', notify: async () => {} };
  await processRoutineEvents(deps);
  assert.equal(sends, 0);
  assert.ok(a.store.events(a.id, '1').every((e) => e.status === 'skipped'));
  a.db.end();
  const b = await setup();
  const open = new Date(start);
  const second = { ...deps, store: b.store, now: open, startedAt: open, sendSticker: async () => { sends++; throw new Error('timeout'); } };
  await processRoutineEvents(second);
  await processRoutineEvents(second);
  assert.equal(sends, 1);
  assert.equal(b.store.events(b.id, '1')[0].status, 'unknown');
  b.db.end();
});

test('online routine sends each scheduled event once and recovers interrupted sends conservatively', async () => {
  const { db, store, id } = await setup();
  const output = [];
  const startedAt = new Date('2029-12-31T23:59:00Z');
  const deps = { store, startedAt, channelId: '-100123', sendSticker: async (_id, kind) => output.push(kind), sendMessage: async () => output.push('poetry'), generatePoetry: async () => 'baris satu\nbaris dua', notify: async () => {} };
  for (const when of [start, '2030-01-01T02:00:00.000Z', end]) {
    const now = new Date(when);
    await processRoutineEvents({ ...deps, now, clock: () => now.getTime() });
  }
  assert.deepEqual(output, ['open', 'poetry', 'close']);
  assert.ok(store.events(id, '1').every((event) => event.status === 'sent'));
  db.end();
  const b = await setup();
  const event = b.store.due(new Date(start))[0];
  assert.equal(b.store.transition(event.id, 'pending', 'sending'), true);
  b.store.recover();
  assert.equal(b.store.events(b.id, '1')[0].status, 'unknown');
  b.db.end();
});

test('AI cannot silently add poetry when user did not ask', async () => {
  const parsed = await extractRoutineInput('besok buka jam 7 sampai jam 8 malam', async () => JSON.stringify({ start: '2030-01-01T07:00:00+07:00', end: '2030-01-01T20:00:00+07:00', poetryMax: 2, poetryExact: false }), new Date('2029-12-31T00:00:00Z'));
  assert.equal(parsed.poetryMax, 0);
});

test('explicit times and three poems are identified without depending on AI', async () => {
  const noAI = async () => { throw new Error('unexpected AI call'); };
  const now = new Date('2026-12-19T01:00:00Z');
  const input = await extractRoutineInput('hari ini 08.10 pagi sampai 22.00 malam, 3 pesan puitis', noAI, now);
  assert.deepEqual(input, { start: '2026-12-19T08:10:00+07:00', end: '2026-12-19T22:00:00+07:00', poetryMax: 3, poetryExact: true });
  const explicit = await extractRoutineInput('siapkan tanggal 19-12-2026 pukul 08.10 pagi sampai 22.00 malam, maksimal 3 pesan puitis', noAI, now);
  assert.equal(explicit.start, input.start);
  assert.equal(explicit.poetryMax, 3);
  assert.equal(explicit.poetryExact, false);
  const iso = await extractRoutineInput('tanggal 2026-12-20 pukul 01.00 siang sampai 22.00 malam, 3 pesan puitis', noAI, now);
  assert.equal(iso.start, '2026-12-20T13:00:00+07:00');
  let aiCalled = false;
  await extractRoutineInput('20 desember 2026 pukul 08.10 pagi sampai 22.00 malam, 3 pesan puitis', async () => { aiCalled = true; return JSON.stringify({ start: '2026-12-20T08:10:00+07:00', end: '2026-12-20T22:00:00+07:00', poetryMax: 3, poetryExact: true }); }, now);
  assert.equal(aiCalled, true);
  await assert.rejects(extractRoutineInput('hari ini 08.10 pagi sampai 22.00 malam, 4 pesan puitis', noAI, now), /paling banyak 3/);
});

test('routine command presents a draft and only confirmation activates the schedule', async (t) => {
  const { routineSticker } = await import('../src/services/routine-media.js');
  try { await routineSticker('open'); await routineSticker('close'); } catch { return t.skip('Aset lokal tidak tersedia'); }
  const db = createDatabase(':memory:', { quiet: true });
  t.after(() => db.end());
  const store = createRoutineStore(db);
  const pending = createPendingActionsStore(db);
  let command, action, reply;
  const api = { getChat: async () => ({ type: 'channel', id: '-100123' }), getMe: async () => ({ id: 2 }), getChatMember: async () => ({ status: 'creator' }), sendChatAction: async () => {} };
  const bot = { telegram: api, command: (_name, fn) => { command = fn; }, action: (_regex, fn) => { action = fn; } };
  registerRoutineHandlers(bot, { allowedUserId: '1', channelId: '-100123', pendingStore: pending, routineStore: store, callAI: async () => JSON.stringify({ start: '2099-01-01T07:00:00+07:00', end: '2099-01-01T20:00:00+07:00', poetryMax: 0, poetryExact: false }) });
  const ctx = { from: { id: 1 }, chat: { id: 1, type: 'private' }, telegram: api, message: { text: '/routine 1 januari 2099 jam 7 pagi sampai 8 malam' }, reply: async (text, extra) => { reply = { text, extra }; }, answerCbQuery: async () => {}, editMessageText: async () => {} };
  await command(ctx);
  assert.match(reply.text, /Open:.*sticker/);
  assert.match(reply.text, /Pesan puitis: tidak ada/);
  assert.equal(store.list('1').length, 0);
  const cb = reply.extra.reply_markup.inline_keyboard[0][0].callback_data;
  ctx.match = cb.match(/^routine:(confirm|cancel|stop):([a-f0-9]+)$/);
  await action(ctx);
  await action(ctx);
  assert.equal(store.list('1').length, 1);
});
