import { startPoller } from '../utils/poller.js';
export function normalizeDueAt(input) {
  const raw = String(input ?? "").trim();
  if (!raw) throw new Error("Waktu reminder (dueAt) wajib diisi.");
  const candidate = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T08:00:00` : raw;
  const parsed = new Date(candidate);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Format waktu reminder tidak valid: "${input}". Gunakan format ISO seperti 2026-11-18T08:00:00+07:00.`);
  }
  return parsed.toISOString();
}

export function formatReminderStatus(row) {
  const lines = [];
  if (row.private_status === 'sending' || row.private_status === 'unknown') lines.push('Pribadi: pengiriman belum dapat dipastikan, periksa chat.');
  if (row.channel_status === 'sending' || row.channel_status === 'unknown') lines.push('Channel: pengiriman belum dapat dipastikan, periksa channel.');
  if (row.channel_status === 'pending') lines.push('Channel: menunggu jadwal.');
  if (row.channel_status === 'sent') lines.push('Channel: terkirim.');
  return lines.length ? `\n${lines.join('\n')}` : '';
}

export function createReminderStore(pool) {
  return {
    async create({ userId, message, dueAt }) {
      const text = String(message ?? "").trim();
      if (!text) throw new Error("Pesan reminder wajib diisi.");
      const dueIso = normalizeDueAt(dueAt);
      const nowIso = new Date().toISOString();
      const res = await pool.query(
        `INSERT INTO reminders (user_id, message, due_at, created_at)
         VALUES ($1, $2, $3, $4)`,
        [String(userId), text, dueIso, nowIso]
      );
      return { id: res.lastInsertRowid, userId: String(userId), message: text, dueAt: dueIso };
    },

    confirmDraft({ actionId, userId, channelId, publish }) {
      return pool.transaction(() => {
        const now = new Date().toISOString();
        const action = pool.query("SELECT * FROM pending_actions WHERE id = $1 AND user_id = $2 AND kind = 'reminder_create' AND status = 'pending' AND expires_at > $3", [actionId, String(userId), now]).rows[0];
        if (!action) return null;
        const payload = JSON.parse(action.payload_json);
        if (new Date(payload.dueAt).getTime() <= Date.now()) throw new Error('Waktu reminder sudah lewat. Buat draft baru.');
        if (publish && (!payload.publicMessage || !/^-100\d+$/.test(String(channelId || '')) || payload.channelId !== String(channelId))) throw new Error('Preview publik atau tujuan channel tidak tersedia. Buat draft baru.');
        const inserted = pool.query('INSERT INTO reminders (user_id, message, due_at, created_at) VALUES ($1, $2, $3, $4)', [String(userId), payload.message, payload.dueAt, now]);
        pool.query('INSERT INTO reminder_private_delivery (reminder_id) VALUES ($1)', [inserted.lastInsertRowid]);
        if (publish) pool.query('INSERT INTO reminder_channel_delivery (reminder_id, channel_id, public_message) VALUES ($1, $2, $3)', [inserted.lastInsertRowid, channelId, payload.publicMessage]);
        pool.query("UPDATE pending_actions SET status = 'confirmed' WHERE id = $1 AND user_id = $2 AND status = 'pending'", [actionId, String(userId)]);
        return inserted.lastInsertRowid;
      });
    },

    async listPending(userId) {
      const { rows } = await pool.query(
        `SELECT r.id, r.user_id, r.message, r.due_at, r.created_at, r.sent_at,
                p.status AS private_status, d.status AS channel_status
         FROM reminders r
         LEFT JOIN reminder_private_delivery p ON p.reminder_id = r.id
         LEFT JOIN reminder_channel_delivery d ON d.reminder_id = r.id
         WHERE r.user_id = $1 AND (r.sent_at IS NULL OR d.status IN ('pending', 'sending', 'unknown'))
         ORDER BY r.due_at ASC`,
        [String(userId)]
      );
      return rows;
    },

    async listDue(now = new Date()) {
      const { rows } = await pool.query(
        `SELECT r.id, r.user_id, r.message, r.due_at, p.status AS private_status
         FROM reminders r LEFT JOIN reminder_private_delivery p ON p.reminder_id = r.id
         WHERE r.sent_at IS NULL AND r.due_at <= $1 AND (p.status IS NULL OR p.status = 'pending')
         ORDER BY r.due_at ASC`,
        [now.toISOString()]
      );
      return rows;
    },

    async markSent(id, sentAt = new Date()) {
      const res = await pool.query(
        `UPDATE reminders SET sent_at = $1 WHERE id = $2 AND sent_at IS NULL`,
        [sentAt.toISOString(), id]
      );
      return res.rowCount > 0;
    },

    async claimPrivate(id) {
      return pool.transaction(() => {
        pool.query(`INSERT OR IGNORE INTO reminder_private_delivery (reminder_id)
          SELECT id FROM reminders WHERE id = $1 AND sent_at IS NULL`, [id]);
        return pool.query("UPDATE reminder_private_delivery SET status = 'sending' WHERE reminder_id = $1 AND status = 'pending'", [id]).rowCount > 0;
      });
    },

    completePrivate(id, now) {
      pool.transaction(() => {
        const result = pool.query("UPDATE reminder_private_delivery SET status='sent' WHERE reminder_id=$1 AND status='sending'", [id]);
        if (result.rowCount) pool.query('UPDATE reminders SET sent_at=$1 WHERE id=$2', [now.toISOString(), id]);
      });
    },

    async markPrivate(id, status) {
      if (!['sent', 'unknown'].includes(status)) throw new Error('Status tidak valid.');
      return (await pool.query("UPDATE reminder_private_delivery SET status = $1 WHERE reminder_id = $2 AND status = 'sending'", [status, id])).rowCount > 0;
    },

    async claimChannel(id) {
      const result = await pool.query("UPDATE reminder_channel_delivery SET status = 'sending' WHERE reminder_id = $1 AND status = 'pending'", [id]);
      return result.rowCount > 0;
    },

    async listDueChannels(now = new Date()) {
      return (await pool.query(`SELECT d.reminder_id, d.channel_id, d.public_message, r.user_id
        FROM reminder_channel_delivery d JOIN reminders r ON r.id = d.reminder_id
        WHERE d.status = 'pending' AND r.due_at <= $1 ORDER BY r.due_at`, [now.toISOString()])).rows;
    },

    async markChannelSent(id, now = new Date()) {
      return (await pool.query("UPDATE reminder_channel_delivery SET status = 'sent', sent_at = $1 WHERE reminder_id = $2 AND status = 'sending'", [now.toISOString(), id])).rowCount > 0;
    },

    async markChannelUnknown(id) {
      const result = await pool.query("UPDATE reminder_channel_delivery SET status = 'unknown' WHERE reminder_id = $1 AND status = 'sending'", [id]);
      return result.rowCount > 0;
    },

    async remove(id, userId) {
      return pool.transaction(() => {
        const reminder = pool.query('SELECT id FROM reminders WHERE id = $1 AND user_id = $2', [id, String(userId)]).rows[0];
        if (!reminder) return false;
        pool.query('DELETE FROM reminder_channel_delivery WHERE reminder_id = $1', [id]);
        pool.query('DELETE FROM reminder_private_delivery WHERE reminder_id = $1', [id]);
        return pool.query('DELETE FROM reminders WHERE id = $1 AND user_id = $2', [id, String(userId)]).rowCount > 0;
      });
    },
  };
}

export async function processDueReminders(store, sendMessage, now = new Date(), channelId = '') {
  const due = await store.listDue(now);
  let sentCount = 0;
  for (const item of due) {
    if (!await store.claimPrivate(item.id)) continue;
    try {
      await sendMessage(item.user_id, `Reminder: ${item.message}`);
      await store.completePrivate(item.id, now);
      sentCount++;
    } catch {
      try { await store.markPrivate(item.id, 'unknown'); } catch {}
      console.error("[REMINDER] pengiriman pribadi belum dapat dipastikan.");
    }
  }
  const channels = await store.listDueChannels(now);
  for (const item of channels) {
    if (!await store.claimChannel(item.reminder_id)) continue;
    try {
      if (!/^-100\d+$/.test(String(channelId)) || item.channel_id !== String(channelId)) throw new Error('channel changed');
      await sendMessage(item.channel_id, item.public_message);
      await store.markChannelSent(item.reminder_id, now);
    } catch {
      try { await store.markChannelUnknown(item.reminder_id); } catch {}
      try { await sendMessage(item.user_id, `⚠️ Pengiriman reminder #${item.reminder_id} ke channel belum dapat dipastikan. Periksa channel; bot tidak mengirim ulang otomatis.`); } catch {}
    }
  }
  return sentCount;
}

export function startReminderPoller({ pool, sendMessage, channelId, intervalMs = 30000 }) {
  const store = createReminderStore(pool);
  return startPoller('REMINDER', intervalMs, () => processDueReminders(store, sendMessage, new Date(), channelId));
}
