import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRouterDateRange, getRouterUsage, getRouterProviders, routerPeriod, formatRouterUsage } from "../src/services/router.js";
import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

test("tanggal 9Router memakai batas hari WIB inklusif", () => {
  assert.deepEqual(parseRouterDateRange("01-12-2026 sampai 02-12-2026"), {
    start: "2026-11-30T17:00:00.000Z",
    end: "2026-12-02T17:00:00.000Z",
  });
  assert.equal(parseRouterDateRange("31-02-2026"), null);
  assert.equal(parseRouterDateRange("02-12-2026 sampai 01-12-2026"), null);
});

test("usage memformat token dan estimasi USD", () => {
  const result = formatRouterUsage({ start: "a", end: "b" }, { total: { requests: 2145, input: 226372755, output: 776438, cost: 29.943605, missingCost: 0 }, models: [] });
  assert.match(result, /226[.,]372[.,]755/);
  assert.match(result, /\$29[.,]94/);
  assert.doesNotMatch(result, /mata uang belum diverifikasi/);
  assert.match(result, /📈 Ringkasan\n━/);
  assert.match(result, /🤖 Rincian model\n━/);
});

test("periode hari ini WIB berbeda dari 24 jam bergulir", () => {
  const now = new Date("2026-12-16T10:00:00.000Z");
  assert.equal(routerPeriod("today", now).start, "2026-12-15T17:00:00.000Z");
  assert.equal(routerPeriod("24h", now).start, "2026-12-15T10:00:00.000Z");
  assert.throws(() => routerPeriod("invalid", now));
});

test("database yang hilang tidak dibuat", () => {
  assert.throws(() => getRouterProviders(join(tmpdir(), "missing-router-db-test.sqlite")), /tidak tersedia/);
});

test("membaca agregat dan provider tanpa membuka rahasia", () => {
  const dir = mkdtempSync(join(tmpdir(), "router-test-"));
  const path = join(dir, "router.sqlite");
  const db = new Database(path);
  db.exec(`CREATE TABLE usageHistory (timestamp TEXT, provider TEXT, model TEXT, promptTokens INTEGER, completionTokens INTEGER, cost REAL, status TEXT);
    CREATE TABLE providerConnections (provider TEXT, name TEXT, isActive INTEGER);
    INSERT INTO usageHistory VALUES ('2026-12-01T00:00:00.000Z','p','m',10,2,0.5,'ok');
    INSERT INTO usageHistory VALUES ('2026-12-01T01:00:00.000Z','p','m',20,3,NULL,'error');
    INSERT INTO providerConnections VALUES ('p','Provider',1);`);
  db.close();
  try {
    const usage = getRouterUsage(path, { start: "2026-11-30T17:00:00.000Z", end: "2026-12-01T17:00:00.000Z" });
    assert.equal(usage.total.requests, 2);
    assert.equal(usage.total.input, 30);
    assert.equal(usage.total.output, 5);
    assert.equal(usage.total.cost, 0.5);
    assert.equal(usage.total.missingCost, 1);
    assert.deepEqual(getRouterProviders(path), [{ provider: "p", name: "Provider" }]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
