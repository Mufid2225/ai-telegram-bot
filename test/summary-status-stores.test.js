import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../src/database.js';
import { createRoutineStore } from '../src/services/routine.js';
import { createRouterPublicationStore } from '../src/services/router-publication.js';

test('routineStore keeps its default list size and supports a higher bounded limit', () => {
  const db = createDatabase(':memory:', { quiet: true });
  const store = createRoutineStore(db);
  for (let i = 0; i < 30; i++) db.query('INSERT INTO routines (user_id, channel_id, start_at, end_at, created_at) VALUES ($1,$2,$3,$4,$5)', ['1', '-100123', `2030-01-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`, `2030-01-${String(i + 1).padStart(2, '0')}T01:00:00.000Z`, '2029-01-01T00:00:00.000Z']);
  assert.equal(store.list('1').length, 20);
  assert.equal(store.list('1', null, 25).length, 25);
  assert.equal(store.list('1', null, 101).length, 30);
  db.end();
});

test('publicationStore keeps its default list size and supports bounded range queries', () => {
  const db = createDatabase(':memory:', { quiet: true });
  const store = createRouterPublicationStore(db);
  for (let i = 0; i < 30; i++) db.query('INSERT INTO router_publications (user_id, channel_id, due_at, template, fields_json, created_at) VALUES ($1,$2,$3,$4,$5,$6)', ['1', '-100123', new Date(Date.UTC(2030, 0, 1 + i, 8)).toISOString(), 'template', '[]', '2029-01-01T00:00:00.000Z']);
  const range = { start: '2030-01-07T00:00:00.000Z', end: '2030-01-14T00:00:00.000Z' };
  assert.equal(store.list('1').length, 20);
  assert.equal(store.list('1', range, 100).length, 7);
  assert.equal(store.list('1', null, 101).length, 30);
  db.end();
});
