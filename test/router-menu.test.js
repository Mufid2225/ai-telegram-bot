import { test } from "node:test";
import assert from "node:assert/strict";
import { routerKeyboard, routerPeriodsKeyboard, tryHandleRouterInput, handleRouterMenu } from "../src/handlers/router-menu.js";

test("menu 9Router memiliki navigasi dan seluruh pilihan periode", () => {
  const actions = routerPeriodsKeyboard().flat().map((button) => button.callback_data);
  for (const name of ["today", "24h", "7d", "30d", "60d", "all", "custom"]) {
    assert.ok(actions.includes(`menu:router:${name}`));
  }
  assert.ok(routerKeyboard().flat().some((button) => button.callback_data === "menu:page:home"));
});

test("tombol status mengedit pesan menu dengan loading dan tombol tetap ada", async () => {
  const edits = [];
  const ctx = { answerCbQuery: async () => {}, editMessageText: async (text, extra) => edits.push({ text, extra }), reply: async () => { throw new Error("tidak boleh membuat pesan baru"); } };
  await handleRouterMenu({ ctx, action: "status", userId: "1", status: async () => "Status tersedia", stepMs: 0 });
  for (const pct of [0, 25, 50, 75, 100]) assert.ok(edits.some((edit) => edit.text.includes(`${pct}%`)));
  assert.equal(edits.at(-1).text, "Status tersedia");
  assert.deepEqual(edits.at(-1).extra.reply_markup.inline_keyboard, routerKeyboard());
});

test("tanggal salah mempertahankan state, batal menghapus state", async () => {
  let state = { tool: "router-date", promptMessageId: 7 };
  const inputStore = { get: async () => state, clear: async () => { state = null; } };
  const ctx = { message: { reply_to_message: { message_id: 7 } } };
  assert.match(await tryHandleRouterInput({ ctx, text: "31-02-2026", userId: "1", inputStore }), /tidak valid/);
  assert.ok(state);
  assert.match(await tryHandleRouterInput({ ctx, text: "batal", userId: "1", inputStore }), /dibatalkan/);
  assert.equal(state, null);
});

test("tanggal khusus menggunakan pesan menu yang sama dan tidak mengirim chat baru", async () => {
  let state;
  const edits = [];
  const inputStore = { set: async (_userId, tool, promptMessageId) => { state = { tool, promptMessageId }; }, get: async () => state, clear: async () => { state = null; } };
  const ctx = { callbackQuery: { message: { message_id: 7 } }, answerCbQuery: async () => {}, editMessageText: async (...args) => edits.push(args), reply: async () => { throw new Error("pesan baru"); } };
  await handleRouterMenu({ ctx, action: "custom", userId: "1", inputStore });
  assert.equal(state.promptMessageId, 7);
  const textCtx = { chat: { id: 1 }, message: {}, telegram: { editMessageText: async (...args) => edits.push(args) } };
  assert.deepEqual(await tryHandleRouterInput({ ctx: textCtx, text: "batal", userId: "1", inputStore }), { handled: true });
  assert.equal(edits.at(-1)[1], 7);
  assert.equal(state, null);
});
