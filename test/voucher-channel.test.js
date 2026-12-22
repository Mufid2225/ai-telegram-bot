import test from "node:test";
import assert from "node:assert/strict";
import { createDatabase } from "../src/database.js";
import { createPendingActionsStore } from "../src/services/pending.js";
import { voucherCaption, generateVoucherLine } from "../src/services/voucher-channel.js";
import { handleVoucherChannel, registerVoucherChannelHandlers } from "../src/handlers/voucher-channel.js";
import { replyMaybeWithConfirm } from "../src/utils/telegram.js";

test("AI receives persona and generic occasion only; invalid responses are rejected", async () => {
  let messages;
  const line = await generateVoucherLine(async (input) => { messages = input; return "awan kecil membawa 𝐤𝐚𝐛𝐚𝐫 𝐥𝐞𝐦𝐛𝐮𝐭. ♡ ||| sampai jumpa lagi di balik awan."; }, "rewards_sell");
  assert.match(line, /awan/);
  assert.match(messages[0].content, /Voucher Persona/);
  assert.doesNotMatch(JSON.stringify(messages), /private-buyer|142500|private-code/);
  await assert.rejects(generateVoucherLine(async () => "Harga 142500", "rewards_sell"));
  await assert.rejects(generateVoucherLine(async () => "𝐬𝐨𝐥𝐝 𝐨𝐮𝐭", "rewards_sell"));
  const caption = voucherCaption("rewards_create", "Overwatch", 0, line, 1000);
  assert.match(caption, /𝐤𝐚𝐛𝐚𝐫 𝐥𝐞𝐦𝐛𝐮𝐭/);
  assert.match(caption, /jenis : Overwatch 1000/);
  assert.match(voucherCaption("rewards_create", "Overwatch 1000", 0, line, 1000), /jenis : Overwatch 1000\n/);
  assert.match(voucherCaption("rewards_create", "Overwatch 1.000", 0, line, 1000), /jenis : Overwatch 1\.000\n/);
  assert.match(caption, /sampai jumpa lagi/);
  assert.doesNotMatch(caption, /\|\|\|/);
  assert.match(voucherCaption("rewards_create", "Test", 0, "titipan kecil singgah."), /𝐭𝐢𝐭𝐢𝐩𝐚𝐧/);
  const decorated = voucherCaption("rewards_create", "Test", 0, "𓂃 ࣪˖ ☁️ titipan kecil singgah ♡ ||| ୨ৎ silakan bertanya 🕊️");
  assert.equal((decorated.match(/୨ৎ/g) || []).length, 1);
  assert.equal((decorated.match(/🕊️/g) || []).length, 1);
  assert.equal((decorated.match(/𓂃/g) || []).length, 1);
});

test("interrupted voucher stages survive restart and recovery requires explicit checks", async () => {
  const db = createDatabase(":memory:");
  const store = createPendingActionsStore(db);
  const make = () => store.create({ userId: "1", kind: "rewards_create", summaryText: "Voucher contoh", payload: { channelPreview: { shown: true, fileId: "photo-id", hash: "hash", caption: "caption", channelId: "-100123" } } });
  const saving = await make();
  await store.claimForExecution(saving.id, "1", "processing_channel");
  const sending = await make();
  await store.claimForExecution(sending.id, "1", "processing_channel");
  await store.transition(sending.id, "1", "processing_channel", "voucher_sending");
  await store.recoverInterruptedVouchers();
  assert.equal((await store.getById(saving.id, "1")).status, "voucher_save_unknown");
  assert.equal((await store.getById(sending.id, "1")).status, "voucher_unknown");
  const actions = [];
  const bot = { command() {}, action(regex, fn) { actions.push({ regex, fn }); }, telegram: {} };
  registerVoucherChannelHandlers(bot, { allowedUserId: "1", pendingStore: store });
  const recovery = actions.find((a) => a.regex.test(`vrec:saved:${saving.id}`)).fn;
  const ctx = { from: { id: 1 }, chat: { type: "private" }, match: [null, "saved", saving.id], answerCbQuery: async () => {}, editMessageText: async () => {} };
  await recovery(ctx);
  assert.equal((await store.getById(saving.id, "1")).status, "voucher_saved");
  assert.equal((await store.getById(sending.id, "1")).status, "voucher_unknown");
  ctx.match = [null, "absent", sending.id];
  await recovery(ctx);
  assert.equal((await store.getById(sending.id, "1")).status, "voucher_saved");
  db.end();
});

test("preview must be displayed and recorded before channel button is offered", async () => {
  // Use the local asset only when present; deployed installations may omit it.
  const { voucherImage } = await import("../src/services/voucher-channel.js");
  let image;
  try { image = await voucherImage(); } catch { return; }
  const db = createDatabase(":memory:");
  const store = createPendingActionsStore(db);
  const draft = await store.create({ userId: "1", kind: "rewards_create", summaryText: "draft", payload: { channelPreview: { caption: "caption", hash: image.hash, channelId: "-100123" } } });
  draft.pendingStore = store;
  const replies = [];
  const ctx = { telegram: {}, chat: { id: 1 }, reply: async (text, extra) => replies.push({ text, extra }) };
  await replyMaybeWithConfirm(ctx, "draft", draft, async (_api, _id, bytes, caption) => { replies.push({ bytes, caption }); return { photo: [{ file_id: "photo-id" }] }; });
  assert.deepEqual(replies[0].bytes, image.bytes);
  assert.equal(replies[0].caption, "caption");
  assert.match(replies[1].extra.reply_markup.inline_keyboard[0][0].callback_data, /^voucher:channel:/);
  assert.equal((await store.getById(draft.id, "1")).payload.channelPreview.shown, true);
  assert.equal((await store.getById(draft.id, "1")).payload.channelPreview.fileId, "photo-id");
  db.end();
});

test("failed photo upload logs only safe diagnostics and does not offer publishing", async () => {
  const { voucherImage } = await import("../src/services/voucher-channel.js");
  let image;
  try { image = await voucherImage(); } catch { return; }
  const draft = { id: "1234abcd", userId: "1", kind: "rewards_create", payload: { channelPreview: { hash: image.hash, caption: "caption" } } };
  let replyExtra, logged;
  const original = console.error;
  console.error = (value) => { logged = value; };
  try {
    await replyMaybeWithConfirm({ telegram: {}, chat: { id: 1 }, reply: async (_text, extra) => { if (extra) replyExtra = extra; } }, "draft", draft, async () => { const e = new Error("private-value"); e.code = "ECONNRESET"; throw e; });
  } finally { console.error = original; }
  assert.match(logged, /kirim foto Telegram.*ECONNRESET/);
  assert.doesNotMatch(logged, /private-value/);
  assert.ok(replyExtra.reply_markup.inline_keyboard.flat().every((button) => !button.callback_data.startsWith("voucher:channel:")));
});

test("voucher channel keeps preview, saves once and retries only a rejected posting", async () => {
  const db = createDatabase(":memory:");
  const store = createPendingActionsStore(db);
  const caption = voucherCaption("rewards_sell", "Voucher Contoh", 142500);
  assert.match(caption, /142\.xxx/);
  assert.doesNotMatch(caption, /142\.500|Rp/);
  const draft = await store.create({ userId: "1", kind: "rewards_sell", summaryText: "draft", payload: { id: "A", buyer: "private", priceUsd: 1, amountIdr: 142500, channelPreview: { caption, hash: "hash", channelId: "-100123", shown: true, fileId: "photo-id" } } });
  let saves = 0, sends = 0, posted;
  const updates = [];
  const ctx = { from: { id: 1 }, chat: { type: "private" }, answerCbQuery: async () => {}, editMessageText: async (text) => { updates.push(text); } };
  const api = { getChat: async () => ({ type: "channel", id: "-100123" }), getMe: async () => ({ id: 2 }), getChatMember: async () => ({ status: "creator" }), sendPhoto: async (id, image, opts) => { sends++; if (sends === 1) throw { response: { error_code: 400 } }; posted = { id, image, opts }; } };
  const deps = { ctx, id: draft.id, allowedUserId: "1", pendingStore: store, sheetsService: { sellReward: async () => { saves++; } }, api, readImage: async () => ({ bytes: Buffer.from("image"), hash: "hash" }) };
  await handleVoucherChannel({ ...deps, action: "channel" });
  assert.ok(updates.some((text) => text.includes("Menyimpan voucher")));
  assert.ok(updates.some((text) => text.includes("Mengirim foto")));
  assert.equal((await store.getById(draft.id, "1")).status, "voucher_saved");
  await Promise.all([handleVoucherChannel({ ...deps, action: "retry" }), handleVoucherChannel({ ...deps, action: "retry" })]);
  assert.equal(saves, 1);
  assert.equal(sends, 2);
  assert.equal(posted.opts.caption, caption);
  assert.equal(posted.image, "photo-id");
  assert.equal((await store.getById(draft.id, "1")).status, "confirmed");
  db.end();
});

test("changed preview prevents saving and uncertain delivery cannot be retried", async () => {
  const db = createDatabase(":memory:");
  const store = createPendingActionsStore(db);
  const make = () => store.create({ userId: "1", kind: "rewards_create", summaryText: "draft", payload: { product: "Test", code: "TEST", channelPreview: { caption: "preview", hash: "hash", channelId: "-100123", shown: true, fileId: "photo-id" } } });
  let saves = 0, sends = 0;
  const ctx = { from: { id: 1 }, chat: { type: "private" }, answerCbQuery: async () => {}, editMessageText: async () => {} };
  const api = { getChat: async () => ({ type: "channel", id: "-100123" }), getMe: async () => ({ id: 2 }), getChatMember: async () => ({ status: "creator" }), sendPhoto: async () => { sends++; throw new Error("timeout"); } };
  const deps = { ctx, allowedUserId: "1", pendingStore: store, sheetsService: { createReward: async () => { saves++; return { id: "A" }; } }, api };
  const first = await make();
  await handleVoucherChannel({ ...deps, id: first.id, action: "channel", readImage: async () => ({ hash: "changed" }) });
  assert.equal(saves, 0);
  const second = await make();
  const args = { ...deps, id: second.id, readImage: async () => ({ hash: "hash", bytes: Buffer.from("image") }) };
  await handleVoucherChannel({ ...args, action: "channel" });
  await handleVoucherChannel({ ...args, action: "retry" });
  assert.equal(saves, 1);
  assert.equal(sends, 1);
  assert.equal((await store.getById(second.id, "1")).status, "voucher_unknown");
  db.end();
});
