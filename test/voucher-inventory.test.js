import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../src/database.js';
import { createPendingActionsStore } from '../src/services/pending.js';
import { createSheetsService } from '../src/services/sheets.js';
import { readVoucherInventory, inventoryCaption } from '../src/services/voucher-inventory.js';
import { listPrivateVouchers, registerVoucherInventoryHandlers } from '../src/handlers/voucher-inventory.js';

function fixture() {
  return [
    { id: 'RWD-1', product: 'Game A', denomination: 1000, code: 'TEST-CODE-ONE', accountAlias: 'Akun Satu', voucherStatus: 'tersedia' },
    { id: 'RWD-2', product: 'Game A 1000', denomination: 1000, code: 'TEST-CODE-TWO', accountAlias: 'Akun Dua', voucherStatus: 'tersedia' },
    { id: 'RWD-3', product: 'Game B', denomination: 500, code: 'TEST-CODE-THREE', accountAlias: 'Akun Tiga', voucherStatus: 'terjual', buyer: 'Pembeli Contoh', priceUsd: 2, paymentStatus: 'paid' },
  ];
}

function createHarness() {
  const db = createDatabase(':memory:', { quiet: true });
  const pendingStore = createPendingActionsStore(db);
  const state = { items: fixture(), uploads: [], sent: [], responses: [], progress: [], requests: [], failSend: false, failPreview: false, hash: 'image-hash' };
  const sheetsService = createSheetsService({ sheetWebhookUrl: 'https://example.invalid/bridge', sheetApiSecret: 'dummy' }, async (_url, request) => {
    const body = JSON.parse(request.body);
    state.requests.push(body.action);
    assert.equal(body.action, 'rewards_list');
    const rows = state.items.filter((v) => v.voucherStatus === body.status);
    return new Response(JSON.stringify({ ok: true, data: { items: rows.slice(0, 50), total: rows.length } }), { status: 200 });
  });
  let command, callback;
  const telegram = { getChat: async () => ({ type: 'channel', id: '-100123' }), getMe: async () => ({ id: 2 }), getChatMember: async () => ({ status: 'creator' }), editMessageText: async (_chat, _message, _inline, text) => { state.progress.push(text); }, sendPhoto: async (...args) => { state.sent.push(args); if (state.failSend) throw new Error('timeout'); } };
  const bot = { telegram, command: (_name, fn) => { command = fn; }, action: (_regex, fn) => { callback = fn; } };
  const readImage = async () => ({ bytes: Buffer.from('image'), hash: state.hash });
  const uploadPhoto = async (_api, _chat, image, caption) => { state.uploads.push({ image, caption }); if (state.failPreview) throw new Error('timeout'); return { photo: [{ file_id: 'preview-file' }] }; };
  const callAI = async () => 'ada 𝐭𝐢𝐭𝐢𝐩𝐚𝐧 kecil menunggu rumahnya. ||| silakan bertanya kepada owner.';
  registerVoucherInventoryHandlers(bot, { allowedUserId: '1', channelId: '-100123', pendingStore, sheetsService, callAI, readImage, uploadPhoto });
  const ctx = { from: { id: 1 }, chat: { id: 1, type: 'private' }, telegram, message: { text: '/voucher' }, reply: async (text, extra) => { state.responses.push({ text, extra }); return { message_id: state.responses.length, chat: { id: 1 } }; }, answerCbQuery: async () => {}, editMessageText: async (text, extra) => { state.responses.push({ text, extra }); } };
  return { db, pendingStore, sheetsService, state, command, callback, ctx };
}

test('private list masks codes, shows available and sold, and public snapshot excludes private fields', async () => {
  const h = createHarness();
  const list = await listPrivateVouchers(h.sheetsService);
  assert.match(list, /Tersedia: 2/);
  assert.match(list, /Terjual: 1/);
  assert.match(list, /pembeli Pembeli Contoh/);
  assert.doesNotMatch(list, /Game A 1000 1000/);
  assert.doesNotMatch(list, /TEST-CODE-ONE|TEST-CODE-THREE/);
  const snapshot = await readVoucherInventory(h.sheetsService);
  assert.deepEqual(snapshot.groups, [{ label: 'Game A 1000', count: 2 }]);
  const caption = inventoryCaption(snapshot, 'titipan kecil singgah ||| sampai jumpa');
  assert.match(caption, /Game A 1000 · 2 tersedia/);
  assert.doesNotMatch(caption, /TEST-CODE|Akun|RWD-|Game B|Pembeli Contoh/);
  assert.ok(h.state.requests.every((action) => action === 'rewards_list'));
  h.db.end();
});

test('preview requires explicit confirmation and publishes same photo and caption once', async () => {
  const h = createHarness();
  await h.command(h.ctx);
  assert.match(h.state.responses[0].text, /Tersedia: 2/);
  h.ctx.match = ['vinv:preview', 'preview', undefined];
  await h.callback(h.ctx);
  assert.equal(h.state.uploads.length, 1);
  assert.equal(h.state.sent.length, 0);
  assert.match(h.state.responses[1].text, /0%.*\nMembaca stok/);
  assert.deepEqual(h.state.progress.map((text) => text.match(/\d+%/)?.[0]), ['25%', '50%', '75%', '100%']);
  assert.match(h.state.progress.at(-1), /Preview siap/);
  const buttons = h.state.responses.at(-1).extra.reply_markup.inline_keyboard[0];
  h.ctx.match = buttons[0].callback_data.match(/^vinv:(preview|send|cancel)(?::([a-f0-9]+))?$/);
  await Promise.all([h.callback(h.ctx), h.callback(h.ctx)]);
  assert.equal(h.state.sent.length, 1);
  assert.equal(h.state.sent[0][1], 'preview-file');
  assert.equal(h.state.sent[0][2].caption, h.state.uploads[0].caption);
  h.db.end();
});

test('preview failure replaces progress with error and never offers a send button', async () => {
  const h = createHarness();
  h.state.failPreview = true;
  h.ctx.message.text = '/voucher bagikan';
  await h.command(h.ctx);
  assert.match(h.state.progress.at(-1), /Preview belum dapat dibuat/);
  assert.ok(h.state.progress.every((text) => !text.includes('100%')));
  assert.ok(h.state.responses.every((response) => !response.extra?.reply_markup));
  assert.equal(h.state.sent.length, 0);
  h.db.end();
});

test('changed stock or image, incomplete data, cancellation and uncertain delivery stay safe', async () => {
  const h = createHarness();
  h.ctx.message.text = '/voucher bagikan di channel';
  await h.command(h.ctx);
  let button = h.state.responses.at(-1).extra.reply_markup.inline_keyboard[0][0].callback_data;
  h.state.items[0].voucherStatus = 'terjual';
  h.ctx.match = button.match(/^vinv:(preview|send|cancel)(?::([a-f0-9]+))?$/);
  await h.callback(h.ctx);
  assert.equal(h.state.sent.length, 0);
  assert.match(h.state.responses.at(-1).text, /belum dikirim/);
  await h.command(h.ctx);
  button = h.state.responses.at(-1).extra.reply_markup.inline_keyboard[0][1].callback_data;
  h.ctx.match = button.match(/^vinv:(preview|send|cancel)(?::([a-f0-9]+))?$/);
  await h.callback(h.ctx);
  assert.equal(h.state.sent.length, 0);
  await h.command(h.ctx);
  button = h.state.responses.at(-1).extra.reply_markup.inline_keyboard[0][0].callback_data;
  h.state.failSend = true;
  h.ctx.match = button.match(/^vinv:(preview|send|cancel)(?::([a-f0-9]+))?$/);
  await h.callback(h.ctx);
  await h.callback(h.ctx);
  assert.equal(h.state.sent.length, 1);
  assert.match(h.state.responses.at(-1).text, /belum pasti/);
  assert.equal((await h.pendingStore.listInventoryStatus('1'))[0].status, 'inventory_unknown');
  await assert.rejects(readVoucherInventory({ listRewards: async () => ({ items: [], total: 51 }) }), /belum lengkap/);
  await assert.rejects(readVoucherInventory({ listRewards: async () => ({ items: [], total: null }) }), /belum lengkap/);
  await assert.rejects(readVoucherInventory({ listRewards: async () => ({ items: [{ product: 'Akun Satu', denomination: 0, code: 'TEST-CODE', accountAlias: 'Akun Satu', voucherStatus: 'tersedia' }], total: 1 }) }), /perlu diperiksa/);
  h.db.end();
});

test('changed image and interrupted sends cannot publish a stale preview', async () => {
  const h = createHarness();
  h.ctx.message.text = '/voucher bagikan';
  await h.command(h.ctx);
  const button = h.state.responses.at(-1).extra.reply_markup.inline_keyboard[0][0].callback_data;
  h.ctx.match = button.match(/^vinv:(preview|send|cancel)(?::([a-f0-9]+))?$/);
  h.state.hash = 'changed';
  await h.callback(h.ctx);
  assert.equal(h.state.sent.length, 0);
  assert.match(h.state.responses.at(-1).text, /belum dikirim/);
  const draft = await h.pendingStore.create({ userId: '1', kind: 'voucher_inventory', payload: {}, summaryText: 'dummy' });
  await h.pendingStore.claimForExecution(draft.id, '1', 'inventory_validating');
  await h.pendingStore.transition(draft.id, '1', 'inventory_validating', 'inventory_sending');
  await h.pendingStore.recoverInterruptedVouchers();
  assert.equal((await h.pendingStore.getById(draft.id, '1')).status, 'inventory_unknown');
  h.db.end();
});
