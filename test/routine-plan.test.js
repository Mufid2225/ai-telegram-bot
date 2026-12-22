import test from "node:test";
import assert from "node:assert/strict";
import { buildRoutinePlan } from "../src/services/routine-plan.js";

test("routine planning respects WIB dates, midnight and all one-hour gaps", () => {
  const plan = buildRoutinePlan({ start: "2026-12-18T21:00:00+07:00", end: "2026-12-19T03:00:00+07:00", poetryMax: 2 }, (n) => n - 1);
  const [first, second] = plan.poetryTimes.map(Date.parse);
  assert.equal(plan.poetryTimes.length, 2);
  assert.ok(first - Date.parse(plan.start) >= 3600000);
  assert.ok(second - first >= 3600000);
  assert.ok(Date.parse(plan.end) - second >= 3600000);
});

test("routine planning rejects ambiguous, invalid and too-short ranges", () => {
  const start = "2026-12-18T07:00:00+07:00";
  assert.throws(() => buildRoutinePlan({ start, end: start }));
  assert.throws(() => buildRoutinePlan({ start, end: '2026-12-19T07:00:00+07:00' }));
  assert.throws(() => buildRoutinePlan({ start, end: "2026-12-18T09:00:00+07:00", poetryMax: 2 }));
  assert.throws(() => buildRoutinePlan({ start, end: "2026-02-30T10:00:00+07:00" }));
  assert.deepEqual(buildRoutinePlan({ start, end: "2026-12-18T08:00:00+07:00" }).poetryTimes, []);
});

test('three explicit poems fit within the interval and keep each sixty-minute gap', () => {
  const input = { start: '2026-12-19T08:10:00+07:00', end: '2026-12-19T22:00:00+07:00', poetryMax: 3, poetryExact: true };
  for (const pick of [(n) => 0, (n) => n - 1]) {
    const plan = buildRoutinePlan(input, pick);
    const times = plan.poetryTimes.map(Date.parse);
    assert.equal(times.length, 3);
    assert.ok(times[0] - Date.parse(plan.start) >= 3600000);
    assert.ok(times[1] - times[0] >= 3600000);
    assert.ok(times[2] - times[1] >= 3600000);
    assert.ok(Date.parse(plan.end) - times[2] >= 3600000);
  }
  assert.throws(() => buildRoutinePlan({ ...input, end: '2026-12-19T11:00:00+07:00' }), /terlalu pendek/);
  assert.throws(() => buildRoutinePlan({ ...input, poetryMax: 4 }), /paling banyak 3/);
});
