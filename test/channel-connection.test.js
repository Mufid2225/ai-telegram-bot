import { test } from "node:test";
import assert from "node:assert/strict";
import { inspectChannel } from "../src/services/channel.js";
import { registerChannelHandlers } from "../src/handlers/channel.js";

test("hanya channel yang diizinkan dan bot dengan izin posting dinyatakan siap", async () => {
  const api = { getChat: async () => ({ id: -100123, type: "channel", title: "Test" }), getMe: async () => ({ id: 123 }), getChatMember: async () => ({ status: "administrator", can_post_messages: true }) };
  assert.deepEqual(await inspectChannel(api, "-100123"), { id: "-100123", title: "Test", canPost: true });
  await assert.rejects(() => inspectChannel(api, "@other"), /ID channel/);
  await assert.rejects(() => inspectChannel({ ...api, getChatMember: async () => ({ status: "administrator", can_post_messages: false }) }, "-100123"), /izin/);
});

test("preview hanya di chat pribadi dan posting memerlukan konfirmasi sekali", async () => {
  let command, callback, count = 0, reply;
  const bot = { command: (_name, fn) => { command = fn; }, action: (_pattern, fn) => { callback = fn; }, telegram: { getChat: async () => ({ id: -100123, type: "channel", title: "Test" }), getMe: async () => ({ id: 123 }), getChatMember: async () => ({ status: "administrator", can_post_messages: true }), sendMessage: async () => { count++; } } };
  registerChannelHandlers(bot, { allowedUserId: "1", channelId: "-100123" });
  const ctx = { from: { id: 1 }, chat: { type: "private" }, message: { text: "/channel test" }, reply: async (text, extra) => { reply = { text, extra }; } };
  await command(ctx);
  assert.equal(count, 0);
  const data = reply.extra.reply_markup.inline_keyboard[0][0].callback_data;
  const click = { ...ctx, match: data.match(/^channel:(send|cancel):([a-f0-9]+)$/), answerCbQuery: async () => {}, editMessageText: async () => {} };
  await callback(click);
  await callback(click);
  assert.equal(count, 1);
});

test("channel menolak pesan grup dan pengguna yang tidak diizinkan", async () => {
  let command, calls = 0;
  const bot = { command: (_name, fn) => { command = fn; }, action: () => {}, telegram: { getChat: async () => { calls++; } } };
  registerChannelHandlers(bot, { allowedUserId: "1", channelId: "-100123" });
  await command({ from: { id: 1 }, chat: { type: "group" }, message: { text: "/channel test" } });
  await command({ from: { id: 2 }, chat: { type: "private" }, message: { text: "/channel test" } });
  assert.equal(calls, 0);
});
