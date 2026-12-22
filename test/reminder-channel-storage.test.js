import test from "node:test";
import assert from "node:assert/strict";
import { createDatabase } from "../src/database.js";
import { createReminderStore } from "../src/services/reminder.js";

test("penyimpanan pengiriman channel tidak mengubah reminder lama", () => {
  const db = createDatabase(":memory:", { quiet: true });
  try {
    const reminder = db.query("INSERT INTO reminders (user_id, message, due_at, created_at) VALUES ($1, $2, $3, $4)", ["1", "private", "2026-12-18T01:00:00Z", "2026-12-17T01:00:00Z"]);
    db.query("INSERT INTO reminder_channel_delivery (reminder_id, channel_id, public_message, status) VALUES ($1, $2, $3, $4)", [reminder.lastInsertRowid, "-100123", "public", "pending"]);
    const rows = db.query("SELECT reminder_id, channel_id, public_message, status FROM reminder_channel_delivery WHERE reminder_id = $1", [reminder.lastInsertRowid]).rows;
    assert.deepEqual(rows[0], { reminder_id: reminder.lastInsertRowid, channel_id: "-100123", public_message: "public", status: "pending" });
    assert.equal(db.query("SELECT sent_at FROM reminders WHERE id = $1", [reminder.lastInsertRowid]).rows[0].sent_at, null);
  } finally { db.end(); }
});

test("klaim channel hanya sekali dan hasil tidak pasti tidak diulang otomatis", async () => {
  const db = createDatabase(":memory:", { quiet: true });
  try {
    const store = createReminderStore(db);
    const reminder = await store.create({ userId: "1", message: "private", dueAt: "2026-12-18T01:00:00Z" });
    db.query("INSERT INTO reminder_channel_delivery (reminder_id, channel_id, public_message) VALUES ($1, $2, $3)", [reminder.id, "-100123", "public"]);
    assert.equal(await store.claimChannel(reminder.id), true);
    assert.equal(await store.claimChannel(reminder.id), false);
    await store.markChannelUnknown(reminder.id);
    assert.equal(await store.claimChannel(reminder.id), false);
    assert.equal(db.query("SELECT status FROM reminder_channel_delivery WHERE reminder_id = $1", [reminder.id]).rows[0].status, "unknown");
  } finally { db.end(); }
});
