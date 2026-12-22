import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Script } from "node:vm";
import { executeRewardsTool } from "../src/tools/rewards.js";

const alias = "Test account";
const firstUpdate = "2026-01-05";
const nextUpdate = "2026-01-12";
const points = { currentPoints: 240, targetPoints: 1200 };
const bridge = new Script(readFileSync(new URL("../apps-script/MoneyTracker.gs", import.meta.url), "utf8"), {
  filename: "apps-script/MoneyTracker.gs",
});

function toolContext(existing) {
  const drafts = [];
  const context = {
    userId: "test-user",
    sheetsService: { listRewardsAccounts: async () => ({ accounts: existing ? [{ alias, ...points }] : [] }) },
    pendingStore: { create: async (draft) => { drafts.push(draft); return draft; } },
  };
  return { context, drafts };
}

function accountBridge(existing) {
  const rows = [[]];
  if (existing) rows.push([
    alias, 240, 1200, 120, 960, new Date("2026-01-13T12:00:00"),
    new Date(`${firstUpdate}T12:00:00`), "mengumpulkan", "Old note",
  ]);
  const writes = [];
  const accounts = {
    getLastRow: () => rows.length,
    getRange(row, col, height = 1, width = 1) {
      function setValues(values) {
        writes.push([row, col, height, width]);
        values.forEach((cells, i) => {
          const target = rows[row + i - 1] ??= [];
          cells.forEach((value, j) => { target[col + j - 1] = value; });
        });
      }
      return {
        getValues: () => rows.slice(row - 1, row - 1 + height).map((r) => r.slice(col - 1, col - 1 + width)),
        setValues,
        setValue: (value) => setValues([[value]]),
        setBackground() {},
        setBorder() {},
        setVerticalAlignment() {},
      };
    },
  };
  const ss = {
    getSheetByName(name) {
      assert.equal(name, "RewardsAccounts");
      return accounts;
    },
  };
  const sandbox = {
    Date,
    SpreadsheetApp: { flush() {}, BorderStyle: { SOLID: "SOLID" } },
    Session: { getScriptTimeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone },
    Utilities: { formatDate: (value, timeZone) => value.toLocaleDateString("sv-SE", { timeZone }) },
  };
  bridge.runInNewContext(sandbox);
  sandbox.ensureRewardsSheets = () => {};
  return {
    rows,
    writes,
    run: (action, fields) => sandbox.handleRewardsAction(ss, action, { alias, updatedAt: nextUpdate, ...fields }),
  };
}

for (const [operation, tool, existing] of [
  ["create", "rewards_propose_add_account", false],
  ["update", "rewards_propose_update_account", true],
]) {
  const action = `rewards_account_${operation}`;
  for (const field of ["currentPoints", "targetPoints"]) {
    for (const value of [null, "", " \t "]) {
      const invalid = { ...points, [field]: value };
      const label = `${operation} rejects ${field}=${JSON.stringify(value)}`;
      test(`Rewards tool ${label} without creating a draft`, async () => {
        const { context, drafts } = toolContext(existing);
        const result = await executeRewardsTool(tool, { alias, ...invalid }, context);
        assert.deepEqual(drafts, []);
        assert.equal(context.pendingAction, undefined);
        assert.match(result, /poin|target/i);
      });
      test(`Rewards bridge ${label} before an account write`, () => {
        const { run, writes } = accountBridge(existing);
        assert.throws(() => run(action, invalid), /poin|target/i);
        assert.deepEqual(writes, []);
      });
    }
  }
  for (const value of [0, "0"]) {
    test(`Rewards tool ${operation} drafts currentPoints=${JSON.stringify(value)} as numeric zero`, async () => {
      const { context, drafts } = toolContext(existing);
      await executeRewardsTool(tool, { alias, ...points, currentPoints: value }, context);
      assert.equal(drafts.length, 1);
      assert.equal(drafts[0].kind, action);
      assert.equal(drafts[0].payload.currentPoints, 0);
    });
    test(`Rewards bridge ${operation} stores currentPoints=${JSON.stringify(value)} as numeric zero`, () => {
      const { run, rows } = accountBridge(existing);
      const result = run(action, { ...points, currentPoints: value });
      assert.equal(rows[1][1], 0);
      assert.equal(result.currentPoints, 0);
    });
  }
}

for (const note of ["New note", ""]) {
  test(`Rewards tool drafts note=${JSON.stringify(note)} without adding omitted points`, async () => {
    const { context, drafts } = toolContext(true);
    await executeRewardsTool("rewards_propose_update_account", { alias, note }, context);
    assert.deepEqual(drafts.map((draft) => draft.payload), [{ alias, note }]);
  });
  test(`Rewards bridge writes only column I for note=${JSON.stringify(note)} and preserves dates`, () => {
    const { run, rows, writes } = accountBridge(true);
    const progress = structuredClone(rows[1].slice(1, 8));
    const result = run("rewards_account_update", { note });
    assert.equal(rows[1][8], note);
    assert.equal(result.note, note);
    assert.equal(result.updatedAt, firstUpdate);
    assert.equal(result.estimatedTargetAt, "2026-01-13");
    assert.deepEqual(rows[1].slice(1, 8), progress);
    assert.deepEqual(writes, [[2, 9, 1, 1]]);
  });
}

test("Rewards bridge recomputes ETA and update date when progress changes", () => {
  const { run, rows } = accountBridge(true);
  const result = run("rewards_account_update", { currentPoints: 600 });
  assert.deepEqual(rows[1].slice(1, 7), [
    600, 1200, 120, 600, new Date("2026-01-17T12:00:00"), new Date(`${nextUpdate}T12:00:00`),
  ]);
  assert.equal(result.updatedAt, nextUpdate);
  assert.equal(result.estimatedTargetAt, "2026-01-17");
});

test("Rewards bridge floors stored fractional current points when only the target changes", () => {
  const { run, rows, writes } = accountBridge(true);
  rows[1][1] = 240.5;
  assert.throws(() => run("rewards_account_update", { currentPoints: 240.5 }), /bilangan bulat/i);
  assert.deepEqual(writes, []);

  run("rewards_account_update", { targetPoints: 1201 });
  assert.deepEqual(rows[1].slice(1, 5), [240, 1201, 120, 961]);
});

test("Rewards bridge floors a stored fractional target when only current points change", () => {
  const { run, rows, writes } = accountBridge(true);
  rows[1][2] = 1200.5;
  assert.throws(() => run("rewards_account_update", { targetPoints: 1200.5 }), /bilangan bulat/i);
  assert.deepEqual(writes, []);

  run("rewards_account_update", { currentPoints: 601 });
  assert.deepEqual(rows[1].slice(1, 5), [601, 1200, 120, 599]);
});
