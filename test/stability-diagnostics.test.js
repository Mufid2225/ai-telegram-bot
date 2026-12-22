import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../src/database.js';

test('diagnostics include known codes without raw messages or request data', async () => {
  const { diagnostic } = await import('../src/utils/diagnostics.js');
  const value = diagnostic('telegram', { message: 'private text', cause: { code: 'ECONNRESET' }, response: { error_code: 429, description: 'private' } });
  assert.match(value, /ECONNRESET/);
  assert.match(value, /429/);
  assert.doesNotMatch(value, /private/);
  assert.doesNotMatch(diagnostic('test', { code: 'PRIVATE_CODE' }), /PRIVATE_CODE/);
});

test('history category and source lookups use dedicated indexes', t => {
  const db = createDatabase(':memory:', { quiet: true });
  t.after(() => db.end());
  const plan = sql => db.query('EXPLAIN QUERY PLAN ' + sql).rows.map(r => r.detail).join(' ');
  assert.match(plan("SELECT id FROM activity_history WHERE user_id='1' AND category='voucher' AND occurred_at>'2020' ORDER BY occurred_at DESC,id DESC LIMIT 10"), /idx_activity_category_time/);
  assert.match(plan("SELECT id FROM activity_history WHERE user_id='1' AND category='routine' AND source='routines' AND source_id='1'"), /idx_activity_source/);
});
