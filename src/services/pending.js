import crypto from "crypto";
import { voucherActivityLabel } from './activity-history.js';

function parsePendingRow(row) {
  if (!row) return null;
  return { ...row, payload: JSON.parse(row.payload_json) };
}

/**
 * Shared SQLite store for user-confirmed drafts across MoneyTracker and workspaces.
 */
function recordVoucherTransition(historyStore, row, from, to, reason) {
  if (!historyStore || !row) return;
  const isVoucher = ['rewards_create', 'rewards_sell', 'rewards_update', 'voucher_inventory'].includes(row.kind);
  if (!isVoucher) return;
  let status;
  if (to === 'confirmed') status = from === 'voucher_sending' || from === 'voucher_unknown' || from === 'inventory_sending' || from === 'inventory_unknown' ? 'sent' : row.kind === 'rewards_update' ? 'updated' : 'saved';
  else if (to === 'voucher_saved') status = from === 'voucher_sending' ? (reason === 'asset' ? 'failed' : 'rejected') : 'saved';
  else if (from === 'inventory_validating' && to === 'cancelled') status = 'failed';
  else if (to === 'inventory_rejected') status = 'rejected';
  else if (to === 'voucher_sending' || to === 'inventory_sending') status = 'sending';
  else if (['unknown', 'voucher_save_unknown', 'voucher_unknown', 'inventory_unknown'].includes(to)) status = 'unknown';
  else if (to === 'cancelled') status = 'cancelled';
  else return;
  let payload = {};
  try { payload = JSON.parse(row.payload_json || '{}'); } catch {}
  let action = row.kind === 'voucher_inventory' ? 'inventory_publication' : row.kind === 'rewards_update' ? 'voucher_updated' : `voucher_${status}`;
  if (from === 'voucher_sending' && status !== 'sent') action = `voucher_post_${status}`;
  historyStore.record({ userId: row.user_id, category: 'voucher', action, status, reason, occurredAt: new Date().toISOString(), timeBasis: 'event', source: 'pending_actions', sourceId: row.id, label: row.kind === 'voucher_inventory' ? 'Daftar stok voucher' : row.kind === 'rewards_update' ? 'Status voucher diperbarui' : voucherActivityLabel(payload) });
}

export function createPendingActionsStore(pool, historyStore = null) {
  return {
    bindMessage(id, userId, messageId) {
      if (messageId) pool.query('INSERT OR IGNORE INTO draft_messages SELECT user_id,$1,id FROM pending_actions WHERE id=$2 AND user_id=$3', [messageId, id, String(userId)]);
    },

    active(userId) {
      return pool.query("SELECT id,kind FROM pending_actions WHERE user_id=$1 AND status='pending' AND expires_at>$2 ORDER BY created_at DESC", [String(userId), new Date().toISOString()]).rows;
    },

    resolve(userId, replyId, kinds) {
      const uid = String(userId);
      const target = replyId == null ? null : pool.query('SELECT draft_id FROM draft_messages WHERE user_id=$1 AND message_id=$2', [uid, replyId]).rows[0]?.draft_id;
      const matches = this.active(uid).filter(row => (replyId == null || row.id === target) && (!kinds || kinds.includes(row.kind)));
      if (matches.length > 1) return { ambiguous: true };
      return matches.length ? parsePendingRow(pool.query('SELECT * FROM pending_actions WHERE id=$1 AND user_id=$2', [matches[0].id, uid]).rows[0]) : null;
    },

    async create({ userId, replacesId, onCreated, kind, payload, summaryText, ttlHours = 24 }) {
      const uid = String(userId);
      const id = crypto.randomBytes(4).toString("hex");
      const now = new Date();
      const expiresAt = new Date(now.getTime() + ttlHours * 3600000).toISOString();

      pool.transaction(() => {
        if (replacesId && !pool.query(
          "UPDATE pending_actions SET status='superseded' WHERE id=$1 AND user_id=$2 AND kind=$3 AND status='pending' AND expires_at>$4",
          [replacesId, uid, kind, now.toISOString()]
        ).rowCount) throw new Error('Draft sudah berubah atau kedaluwarsa.');
        pool.query(
          `INSERT INTO pending_actions (id, user_id, kind, payload_json, summary_text, status, created_at, expires_at)
           VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7)`,
          [id, uid, kind, JSON.stringify(payload), summaryText, now.toISOString(), expiresAt]
        );
        onCreated?.(id);
      });
      return { id, userId: uid, kind, payload, summaryText, status: "pending", expiresAt };
    },

    async getById(id, userId) {
      const { rows } = await pool.query(
        "SELECT * FROM pending_actions WHERE id = $1 AND user_id = $2",
        [id, String(userId)]
      );
      return parsePendingRow(rows[0]);
    },

    async claimForExecution(id, userId, processingStatus = "processing") {
      const nowIso = new Date().toISOString();
      const res = await pool.query(
        `UPDATE pending_actions
         SET status = $4
         WHERE id = $1 AND user_id = $2 AND status = 'pending' AND expires_at > $3`,
        [id, String(userId), nowIso, processingStatus]
      );
      if (!res.rowCount) return null;
      return this.getById(id, userId);
    },

    async cancelReminder(id, userId) {
      const result = await pool.query("UPDATE pending_actions SET status = 'cancelled' WHERE id = $1 AND user_id = $2 AND kind = 'reminder_create' AND status = 'pending' AND expires_at > $3", [id, String(userId), new Date().toISOString()]);
      return result.rowCount > 0;
    },

    async transition(id, userId, from, to, reason) {
      return pool.transaction(() => {
        const row = pool.query('SELECT * FROM pending_actions WHERE id = $1 AND user_id = $2 AND status = $3', [id, String(userId), from]).rows[0];
        const result = pool.query("UPDATE pending_actions SET status = $1 WHERE id = $2 AND user_id = $3 AND status = $4", [to, id, String(userId), from]);
        if (result.rowCount) recordVoucherTransition(historyStore, row, from, to, reason);
        return result.rowCount > 0;
      });
    },

    async updatePendingPayload(id, userId, payload) {
      const result = await pool.query("UPDATE pending_actions SET payload_json = $1 WHERE id = $2 AND user_id = $3 AND status = 'pending'", [JSON.stringify(payload), id, String(userId)]);
      return result.rowCount > 0;
    },

    async recoverInterruptedVouchers() {
      for (const row of pool.query("SELECT id,user_id,status FROM pending_actions WHERE kind IN ('rewards_create','rewards_sell') AND status IN ('processing','processing_channel','voucher_sending')").rows) {
        const to = row.status === 'processing' ? 'unknown' : row.status === 'processing_channel' ? 'voucher_save_unknown' : 'voucher_unknown';
        await this.transition(row.id, row.user_id, row.status, to);
      }
      for (const row of pool.query("SELECT id,user_id,status FROM pending_actions WHERE kind = 'voucher_inventory' AND status IN ('inventory_validating','inventory_sending')").rows) {
        await this.transition(row.id, row.user_id, row.status, row.status === 'inventory_validating' ? 'cancelled' : 'inventory_unknown');
      }
    },

    async listInventoryStatus(userId) {
      const result = await pool.query("SELECT id, status, created_at FROM pending_actions WHERE user_id = $1 AND kind = 'voucher_inventory' AND status IN ('inventory_validating', 'inventory_sending', 'inventory_unknown', 'inventory_rejected', 'confirmed') ORDER BY created_at DESC LIMIT 10", [String(userId)]);
      return result.rows;
    },

    async listUnresolvedVouchers(userId) {
      const result = await pool.query("SELECT * FROM pending_actions WHERE user_id = $1 AND kind IN ('rewards_create', 'rewards_sell') AND status IN ('unknown', 'voucher_save_unknown', 'voucher_saved', 'voucher_unknown') ORDER BY created_at DESC LIMIT 10", [String(userId)]);
      return result.rows.map(parsePendingRow);
    },

    async markStatus(id, status) {
      return pool.transaction(() => {
        const row = pool.query('SELECT * FROM pending_actions WHERE id = $1', [id]).rows[0];
        const result = pool.query("UPDATE pending_actions SET status = $1 WHERE id = $2", [status, id]);
        if (result.rowCount) recordVoucherTransition(historyStore, row, row?.status, status);
        return result.rowCount > 0;
      });
    },
  };
}
