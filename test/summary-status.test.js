import test from 'node:test';
import assert from 'node:assert/strict';
import { summaryRange, formatSummaryStatus } from '../src/services/summary-status.js';

test('summaryRange uses WIB calendar boundaries for each range', () => {
  const now = new Date('2026-12-21T17:30:00.000Z');
  assert.deepEqual(summaryRange('today', now), { key: 'today', start: '2026-12-21T17:00:00.000Z', end: '2026-12-22T17:00:00.000Z' });
  assert.equal(Date.parse(summaryRange('7d', now).end) - Date.parse(summaryRange('7d', now).start), 7 * 86400000);
  assert.equal(Date.parse(summaryRange('30d', now).end) - Date.parse(summaryRange('30d', now).start), 30 * 86400000);
  assert.throws(() => summaryRange('week', now), /rentang/i);
});

test('summary combines routine and 9Router in date/time order with clear status labels', () => {
  const result = formatSummaryStatus({
    key: 'today', now: new Date('2026-12-21T03:00:00.000Z'),
    routineRows: [{ id: 4, status: 'active' }],
    routineEvents: new Map([[4, [
      { kind: 'close', due_at: '2026-12-21T13:00:00.000Z', status: 'pending' },
      { kind: 'open', due_at: '2026-12-21T00:00:00.000Z', status: 'sent' },
      { kind: 'poetry', due_at: '2026-12-21T05:00:00.000Z', status: 'unknown' },
    ]]]),
    routerRows: [{ due_at: '2026-12-21T06:00:00.000Z', status: 'failed' }],
  });
  assert.match(result.text, /Aktivitas Nerissa · Hari Ini/);
  assert.ok(result.text.indexOf('07.00 Open · terkirim') < result.text.indexOf('12.00 Pesan puitis · hasil belum pasti; cek channel'));
  assert.match(result.text, /13.00 Laporan 9Router · gagal/);
  assert.match(result.text, /20.00 Close · menunggu/);
});

test('summary reports empty range and partial source failures distinctly', () => {
  const empty = formatSummaryStatus({ key: 'today', now: new Date('2026-12-21T03:00:00Z'), routineRows: [], routineEvents: new Map(), routerRows: [] });
  assert.match(empty.text, /Tidak ada aktivitas terjadwal/);
  const partial = formatSummaryStatus({ key: 'today', now: new Date('2026-12-21T03:00:00Z'), routineRows: [], routineEvents: new Map(), routerRows: [], sourceErrors: ['Routine'] });
  assert.match(partial.text, /belum lengkap/i);
  assert.match(partial.text, /Routine tidak terbaca/);
});

test('cancelled routine is shown as cancelled without listing its skipped events as active work', () => {
  const result = formatSummaryStatus({ key: 'today', now: new Date('2026-12-21T03:00:00Z'), routineRows: [{ id: 5, status: 'cancelled', start_at: '2026-12-21T01:00:00Z' }], routineEvents: new Map([[5, [{ kind: 'open', due_at: '2026-12-21T01:00:00Z', status: 'skipped' }]]]), routerRows: [] });
  assert.match(result.text, /Routine · dibatalkan/);
  assert.doesNotMatch(result.text, /Open · dilewati/);
});

test('summary truncates only whole date groups and reports omitted activities', () => {
  const routineRows = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, status: 'active' }));
  const routineEvents = new Map(routineRows.map((row, i) => [row.id, Array.from({ length: 10 }, (_, j) => ({ kind: 'poetry', due_at: new Date(Date.UTC(2026, 11, 21 + i, 1 + j)).toISOString(), status: 'pending' }))]));
  const result = formatSummaryStatus({ key: '30d', now: new Date('2026-12-21T03:00:00Z'), routineRows, routineEvents, routerRows: [] });
  assert.ok(result.text.length <= 4000);
  assert.ok(result.omittedCount > 0);
  assert.match(result.text, /aktivitas lainnya tidak ditampilkan/);
});
