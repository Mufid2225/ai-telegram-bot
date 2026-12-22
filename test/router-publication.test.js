import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database.js';
import { createPendingActionsStore } from '../src/services/pending.js';
import { getRouterPublicUsage, routerPeriod } from '../src/services/router.js';
import { makeRouterTemplate, formatRouterPublication, createRouterPublicationStore, processRouterPublications } from '../src/services/router-publication.js';
import { prepareRouterDraft, registerRouterPublicationHandlers } from '../src/handlers/router-publication.js';

const fields = ['requests', 'input', 'model', 'cost'];
const template = makeRouterTemplate(fields, 'jejak kecil hari ini tersimpan dengan lembut. ♡', 'terima kasih sudah singgah.');
const due = '2030-01-01T06:00:00.000Z';

test('9Router preserves persona ornaments and blocks damaged templates', () => {
  assert.ok(template.startsWith('📊 ‧₊˚ 𝒕𝒐𝒅𝒂𝒚’𝒔 𝒘𝒐𝒓𝒌𝒔𝒑𝒂𝒄𝒆 ☁️'));
  assert.equal(template.match(/^𐙚 /gm)?.length, 5);
  assert.match(template, /𓂃 ࣪˖ 𓆝 /);
  assert.match(template, /🕊️/);
  assert.doesNotMatch(template, /\uFFFD/);
  assert.throws(() => formatRouterPublication('rusak\uFFFD', ['requests'], { requests: 1 }, new Date(due)), /rusak/);
  assert.throws(() => makeRouterTemplate(fields, 'rusak\uFFFD', 'sampai jumpa.'), /rusak/);
});

test('draft accepts a single JSON code block from the AI', async () => {
  const data = { dueAt: '2030-01-01T13:00:00+07:00', fields, opening: 'hari ini terasa tenang.', closing: 'sampai jumpa.' };
  const draft = await prepareRouterDraft('hari ini pukul 13.00', async () => '```json\n' + JSON.stringify(data) + '\n```', new Date('2030-01-01T01:00:00Z'));
  assert.equal(draft.dueAt, due);
});

test('persona accents survive and decorative symbols are not duplicated', () => {
  const draft = makeRouterTemplate(fields, '𓂃 ࣪˖ 𓆝 beberapa 𝐥𝐚𝐧𝐠𝐤𝐚𝐡 kecil tersimpan. ♡', '୨ৎ semoga harimu lembut. 🕊️');
  assert.match(draft, /𝐥𝐚𝐧𝐠𝐤𝐚𝐡/);
  assert.equal((draft.match(/𓂃/g) || []).length, 1);
  assert.equal((draft.match(/୨ৎ/g) || []).length, 1);
  assert.equal((draft.match(/🕊️/g) || []).length, 1);
  assert.match(makeRouterTemplate(['requests'], 'beberapa jejak kecil tersimpan.', 'sampai jumpa.'), /𝐣𝐞𝐣𝐚𝐤/);
  assert.match(draft, /\{jumlah_request\}/);
});

test('9Router aggregation uses WIB boundaries, combines same model, checks null and preserves zero', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'router-public-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'test.sqlite');
  const db = new Database(path);
  db.exec(`CREATE TABLE usageHistory (timestamp TEXT, provider TEXT, model TEXT, promptTokens INTEGER, cost REAL);
    INSERT INTO usageHistory VALUES ('2029-12-31T16:59:59.000Z','a','old',999,3);
    INSERT INTO usageHistory VALUES ('2029-12-31T17:00:00Z','a','shared',10,0);
    INSERT INTO usageHistory VALUES ('2030-01-01T01:00:00.000Z','b','shared',20,0);
    INSERT INTO usageHistory VALUES ('2030-01-01T02:00:00.000Z','a','other',5,0);`);
  const now = new Date(due);
  let data = getRouterPublicUsage(path, routerPeriod('today', now));
  assert.equal(data.requests, 3);
  assert.equal(data.input, 35);
  assert.equal(data.cost, 0);
  assert.equal(data.topModel, 'shared');
  assert.match(formatRouterPublication(template, fields, data, now), /estimasi biaya: \$0\.00/);
  db.exec("INSERT INTO usageHistory VALUES ('2030-01-01T03:00:00.000Z','a',NULL,NULL,NULL)");
  data = getRouterPublicUsage(path, routerPeriod('today', now));
  assert.equal(data.topModel, null);
  assert.throws(() => formatRouterPublication(template, fields, data, now), /input token/);
  db.close();
});

test('only approved placeholders change, missing top model is omitted, missing cost cancels', () => {
  const usage = { requests: 2, input: 30, cost: 0.05, invalidInput: 0, invalidCost: 0, topModel: null };
  const text = formatRouterPublication(template, fields, usage, new Date(due));
  assert.doesNotMatch(text, /top model|\{.*\}/);
  assert.doesNotMatch(formatRouterPublication(template, fields, { ...usage, topModel: 'sk-0123456789abcdef0123' }, new Date(due)), /sk-|top model/);
  assert.match(text, /00\.00–13:00:00 WIB/);
  assert.match(text, /requests: 2/);
  assert.match(formatRouterPublication(template, fields, { ...usage, cost: 1.724086 }, new Date(due)), /estimasi biaya: \$1\.72(?:\n|$)/);
  assert.match(formatRouterPublication(template, fields, { ...usage, cost: 1.726 }, new Date(due)), /estimasi biaya: \$1\.73(?:\n|$)/);
  assert.throws(() => formatRouterPublication(template, fields, { ...usage, cost: null }, new Date(due)), /biaya/);
  assert.throws(() => formatRouterPublication(template, fields, { ...usage, invalidCost: 1 }, new Date(due)), /biaya/);
});

async function setup() {
  const db = createDatabase(':memory:', { quiet: true });
  const pending = createPendingActionsStore(db);
  const store = createRouterPublicationStore(db);
  const draft = await pending.create({ userId: '1', kind: 'router_publication', summaryText: 'preview', ttlHours: 100000, payload: { dueAt: due, channelId: '-100123', fields, template } });
  const id = store.confirmDraft({ id: draft.id, userId: '1', channelId: '-100123', now: new Date('2029-12-31T23:00:00Z') });
  return { db, pending, store, draft, id };
}

test('confirmation and sending are once-only; values are read when due', async () => {
  const { db, store, draft } = await setup();
  assert.equal(store.confirmDraft({ id: draft.id, userId: '1', channelId: '-100123', now: new Date('2029-12-31T23:00:00Z') }), null);
  let sends = 0, reads = 0, output;
  const now = new Date(due);
  const deps = { store, now, startedAt: new Date('2030-01-01T05:59:00Z'), channelId: '-100123', clock: () => now, readUsage: async (range) => { reads++; assert.equal(range.end, due); return { requests: 42, input: 100, cost: 0, topModel: 'model-a' }; }, sendMessage: async (_id, text) => { sends++; output = text; }, notify: async () => {} };
  await Promise.all([processRouterPublications(deps), processRouterPublications(deps)]);
  assert.equal(reads, 1);
  assert.equal(sends, 1);
  assert.match(output, /requests: 42/);
  assert.match(output, /model-a/);
  assert.equal(store.list('1')[0].status, 'sent');
  db.end();
});

test('offline, missing data and uncertain sends never cause duplicate posting', async () => {
  let x = await setup();
  const now = new Date(due);
  let sends = 0, notices = 0;
  const common = { now, startedAt: now, channelId: '-100123', clock: () => now, sendMessage: async () => { sends++; throw new Error('timeout'); }, notify: async () => { notices++; } };
  await processRouterPublications({ ...common, store: x.store, readUsage: async () => ({ requests: 1, input: 10, cost: null }) });
  assert.equal(x.store.list('1')[0].status, 'failed');
  assert.equal(sends, 0);
  assert.equal(notices, 1);
  x.db.end();
  x = await setup();
  await processRouterPublications({ ...common, store: x.store, readUsage: async () => ({ requests: 1, input: 10, cost: 0 }) });
  x.store.recover();
  await processRouterPublications({ ...common, store: x.store, readUsage: async () => { throw new Error('should not read'); } });
  assert.equal(x.store.list('1')[0].status, 'unknown');
  assert.equal(sends, 1);
  x.db.end();
  x = await setup();
  await processRouterPublications({ ...common, store: x.store, now: new Date('2030-01-01T07:00:00Z'), startedAt: new Date('2030-01-01T07:00:00Z'), readUsage: async () => { throw new Error('should not read'); } });
  assert.equal(x.store.list('1')[0].status, 'skipped');
  x.db.end();
});

test('restart marks in-progress sends uncertain and does not send an interrupted preparation', async () => {
  const beforeSend = await setup();
  assert.equal(beforeSend.store.transition(beforeSend.id, 'pending', 'processing'), true);
  beforeSend.store.recover();
  assert.equal(beforeSend.store.list('1')[0].status, 'skipped');
  beforeSend.db.end();
  const duringSend = await setup();
  assert.equal(duringSend.store.transition(duringSend.id, 'pending', 'processing'), true);
  assert.equal(duringSend.store.transition(duringSend.id, 'processing', 'sending'), true);
  duringSend.store.recover();
  assert.equal(duringSend.store.list('1')[0].status, 'unknown');
  duringSend.db.end();
});

test('draft parser includes only selected fields and rejects past dates', async () => {
  const callAI = async () => JSON.stringify({ dueAt: '2030-01-01T13:00:00+07:00', fields: ['requests', 'input'], opening: 'jejak kecil hari ini.', closing: 'sampai jumpa lagi.' });
  const draft = await prepareRouterDraft('request dan input jam 13', callAI, new Date('2030-01-01T01:00:00Z'));
  assert.deepEqual(draft.fields, ['requests', 'input']);
  assert.doesNotMatch(draft.template, /estimasi biaya|top model/);
  await assert.rejects(prepareRouterDraft('jam 13', callAI, new Date('2030-01-01T07:00:00Z')), /akan datang/);
});

test('command preview is approved before schedule is stored; cancel has no delivery', async () => {
  const db = createDatabase(':memory:', { quiet: true });
  const pendingStore = createPendingActionsStore(db);
  const publicationStore = createRouterPublicationStore(db);
  let command, action, lastReply;
  const api = { getChat: async () => ({ type: 'channel', id: '-100123' }), getMe: async () => ({ id: 2 }), getChatMember: async () => ({ status: 'creator' }), sendChatAction: async () => {} };
  const bot = { telegram: api, command: (_name, fn) => { command = fn; }, action: (_regex, fn) => { action = fn; } };
  const callAI = async () => JSON.stringify({ dueAt: '2099-01-01T13:00:00+07:00', fields, opening: 'jejak kecil hari ini.', closing: 'sampai jumpa lagi.' });
  registerRouterPublicationHandlers(bot, { allowedUserId: '1', channelId: '-100123', pendingStore, publicationStore, callAI });
  const ctx = { from: { id: 1 }, chat: { id: 1, type: 'private' }, telegram: api, message: { text: '/9router laporan 1 januari 2099 jam 13 WIB' }, reply: async (text, extra) => { lastReply = { text, extra }; }, answerCbQuery: async () => {}, editMessageText: async () => {} };
  await command(ctx);
  assert.match(lastReply.text, /\{jumlah_request\}/);
  assert.match(lastReply.text, /baris model dilewati/);
  assert.equal(publicationStore.list('1').length, 0);
  const cancel = lastReply.extra.reply_markup.inline_keyboard[0][1].callback_data;
  ctx.match = cancel.match(/^routerpub:(confirm|cancel|stop):([a-f0-9]+)$/);
  await action(ctx);
  assert.equal(publicationStore.list('1').length, 0);
  await command(ctx);
  const confirm = lastReply.extra.reply_markup.inline_keyboard[0][0].callback_data;
  ctx.match = confirm.match(/^routerpub:(confirm|cancel|stop):([a-f0-9]+)$/);
  await action(ctx);
  await action(ctx);
  assert.equal(publicationStore.list('1').length, 1);
  assert.equal(publicationStore.list('1')[0].status, 'pending');
  db.end();
});
