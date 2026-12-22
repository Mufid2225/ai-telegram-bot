import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareRouterDraft } from '../src/handlers/router-publication.js';
import { extractRoutineInput } from '../src/handlers/routine.js';
import { createAIService } from '../src/services/ai.js';
import { registerMoneyHandlers } from '../src/handlers/money.js';
import { registerMessageHandlers } from '../src/handlers/messages.js';
import { createDatabase } from '../src/database.js';
import { createPendingActionsStore } from '../src/services/pending.js';
import { createRepository } from '../src/repository.js';

const now = new Date('2030-01-01T03:00:00Z');
const unavailable = async () => { throw new Error('timeout'); };

test('a private reminder with a clear time creates only a draft while AI is offline', async t => {
  const pool = createDatabase(':memory:', { quiet: true });
  t.after(() => pool.end());
  const bot = { on(_, fn) { this.handle = fn; } };
  registerMessageHandlers(bot, { pool, repository: createRepository(pool), pendingStore: createPendingActionsStore(pool), reminderStore: {}, callAI: unavailable });
  let output;
  await bot.handle({ from: { id: 1 }, chat: { type: 'private', id: 1 }, message: { text: 'ingatkan aku besok jam 7 pagi untuk bayar listrik' },
    reply: async (text, extra) => { output = { text, extra }; } });
  assert.match(output.text, /bayar listrik/);
  assert.match(output.extra.reply_markup.inline_keyboard[0][0].callback_data, /^reminder:private:/);
  assert.equal(pool.query('SELECT COUNT(*) AS n FROM reminders').rows[0].n, 0);
});

test('Rewards summary shortcut uses the sheet without an AI request', async () => {
  const bot = { command(name, fn) { this[name] = fn; }, action() {} };
  registerMoneyHandlers(bot, { callAI: unavailable, sheetsService: { getRewardsSummary: async () => ({ summary: { availableCount: 3 } }) } });
  let output;
  await bot.rewards({ from: { id: 1 }, chat: { type: 'private', id: 1 }, message: { text: '/rewards cek ringkasan' }, reply: async text => { output = text; } });
  assert.match(output, /Tersedia: 3/);
});

test('clear WIB reports keep user time and metrics even when AI fails', async () => {
  for (const text of ['nanti jam 3 sore ya', 'rekap hari ini pukul 15.00', 'set ringkasan untuk hari ini pukul 15.00']) {
    const draft = await prepareRouterDraft(text, unavailable, now);
    assert.equal(draft.dueAt, '2030-01-01T08:00:00.000Z');
    assert.equal(draft.fields.length, 4);
    assert.match(draft.template, /𐙚 requests/);
  }
  for (const response of ['', 'rusak', '{"fields":["model"],"dueAt":"2099-01-01T12:00:00+07:00"}']) {
    const draft = await prepareRouterDraft('besok siang jam 12, request sama cost aja', async () => response, now);
    assert.equal(draft.dueAt, '2030-01-02T05:00:00.000Z');
    assert.deepEqual(draft.fields, ['requests', 'cost']);
    assert.doesNotMatch(draft.template, /input tokens|top model/);
  }
});

test('ambiguous, unsupported and expired reports never default to a different schedule', async () => {
  const guesses = async () => JSON.stringify({ dueAt: '2030-01-01T15:00:00+07:00', fields: ['requests'], opening: 'langit tenang.', closing: 'sampai jumpa.' });
  for (const text of ['jam 3', 'jam 15.90', 'jam 15.00 atau jam 16.00', 'jam 09.00', 'besok jam 15.00 dan lusa', 'jam 15.00 setiap hari']) {
    await assert.rejects(prepareRouterDraft(text, guesses, now));
  }
  await assert.rejects(prepareRouterDraft('jumat depan jam 15.00', unavailable, now));
});

test('routine supports whole hours, overnight and explicit opt-out without AI', async () => {
  const r = await extractRoutineInput('besok jam 7 pagi sampai jam 3 sore tanpa puisi', unavailable, now);
  assert.equal(r.start, '2030-01-02T07:00:00+07:00');
  assert.equal(r.end, '2030-01-02T15:00:00+07:00');
  assert.equal(r.poetryMax, 0);
  const night = await extractRoutineInput('jam 8 malam sampai 3 pagi, maksimal dua puisi', unavailable, now);
  assert.equal(night.end, '2030-01-02T03:00:00+07:00');
  assert.equal(night.poetryMax, 2);
  await assert.rejects(extractRoutineInput('jam 9 sore sampai jam 11 malam', unavailable, now), /Waktu/);
});

test('typing failure cannot block a request or cause another tool to replace a draft', async () => {
  for (const kind of ['reminder_create', 'rewards_update', 'rewards_account_create']) {
    let calls = 0;
    const toolContext = {};
    const tool = { function: { name: 'draft', arguments: '{}' } };
    const ai = createAIService({}, async () => new Response(JSON.stringify({ choices: [{ message: { tool_calls: [tool, tool] } }] })));
    const output = await ai([], { chat: { id: 1 }, telegram: { sendChatAction: unavailable } }, { tools: [{}], toolContext,
      executeTool: async () => { calls++; toolContext.pendingAction = { kind }; return 'Draft siap'; } });
    assert.equal(output, 'Draft siap');
    assert.equal(calls, 1);
  }
});
