import test from 'node:test';
import assert from 'node:assert/strict';
import { statusDateRange } from '../src/utils/schedule-status.js';
import { createDatabase } from '../src/database.js';
import { createRoutineStore } from '../src/services/routine.js';
import { createRouterPublicationStore } from '../src/services/router-publication.js';
import { registerRoutineHandlers } from '../src/handlers/routine.js';
import { registerRouterPublicationHandlers } from '../src/handlers/router-publication.js';

test('status dates use WIB and validate dates', () => {
  const now = new Date('2026-12-18T18:00:00Z');
  assert.deepEqual(statusDateRange('status hari ini', now), { start: '2026-12-18T17:00:00.000Z', end: '2026-12-19T17:00:00.000Z' });
  assert.deepEqual(statusDateRange('status besok', now), { start: '2026-12-19T17:00:00.000Z', end: '2026-12-20T17:00:00.000Z' });
  assert.deepEqual(statusDateRange('tanggal 20 desember 2026', now), { start: '2026-12-19T17:00:00.000Z', end: '2026-12-20T17:00:00.000Z' });
  assert.throws(() => statusDateRange('tanggal 31-02-2026', now), /tidak valid/);
  assert.throws(() => statusDateRange('tanggal 20', now), /tanggal lengkap/);
});

test('filtered status includes completed overnight routines and isolates users', () => {
  const db = createDatabase(':memory:', { quiet: true });
  const routine = createRoutineStore(db);
  const reports = createRouterPublicationStore(db);
  db.query("INSERT INTO routines (user_id,channel_id,start_at,end_at,created_at,status) VALUES ($1,$2,$3,$4,$5,$6)", ['1', '-1001', '2026-12-18T15:00:00.000Z', '2026-12-18T20:00:00.000Z', '2026-12-01T00:00:00.000Z', 'completed']);
  db.query("INSERT INTO router_publications (user_id,channel_id,due_at,template,fields_json,created_at,status) VALUES ($1,$2,$3,$4,$5,$6,$7)", ['1', '-1001', '2026-12-18T18:00:00.000Z', 'x', '[]', '2026-12-01T00:00:00.000Z', 'sent']);
  const range = statusDateRange('19-12-2026');
  assert.equal(routine.list('1', range)[0].status, 'completed');
  assert.equal(routine.list('2', range).length, 0);
  assert.equal(reports.list('1', range)[0].status, 'sent');
  assert.equal(reports.list('2', range).length, 0);
  db.end();
});

test('natural status questions and aliases do not invoke AI or create drafts', async () => {
  const db = createDatabase(':memory:', { quiet: true });
  const commands = [];
  const bot = { command: (names, fn) => commands.push({ names, fn }), action() {} };
  const callAI = async () => { throw new Error('AI should not be used'); };
  registerRoutineHandlers(bot, { allowedUserId: '1', routineStore: createRoutineStore(db), callAI });
  registerRouterPublicationHandlers(bot, { allowedUserId: '1', publicationStore: createRouterPublicationStore(db), callAI });
  let output = '';
  const ctx = { from: { id: 1 }, chat: { type: 'private' }, message: {}, reply: async (text) => { output = text; } };
  for (const [cmd, message] of [[0, '/routine status besok apakah sudah ada buka dan tutup?'], [0, '/routinestatus besok'], [1, '/9router status besok'], [1, '/9routerstatus besok']]) {
    ctx.message.text = message;
    await commands[cmd].fn(ctx);
    assert.match(output, /Tidak ada jadwal/);
  }
  db.end();
});
