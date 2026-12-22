import { startPoller } from '../utils/poller.js';
const sources = `notifications n JOIN activity_history h ON h.id=n.event_id`;
const details = `SELECT n.event_id,n.reason,n.attempts,h.category,h.action,h.status,h.occurred_at,h.label,
  COALESCE(e.due_at,r.due_at) AS due_at FROM ${sources}
  LEFT JOIN routine_events e ON h.source='routine_events' AND e.id=h.source_id
  LEFT JOIN router_publications r ON h.source='router_publications' AND r.id=h.source_id AND r.user_id=h.user_id`;

const date = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const reasons = new Map([
  ['late', 'Jadwal sudah lewat.'], ['asset', 'Media atau akses channel perlu diperiksa.'],
  ['channel', 'Channel tujuan berubah.'], ['poetry', 'Teks puitis tidak tersedia.'], ['rejected', 'Telegram menolak kiriman.'],
]);

export function formatIncident(row) {
  const routine = ['Open', 'Close', 'Pesan puitis'].includes(row.label) ? `Routine · ${row.label}` : 'Routine';
  const title = { routine, '9router': 'Laporan 9Router', voucher: row.action === 'inventory_publication' ? 'Daftar stok voucher' : 'Posting voucher' }[row.category];
  const status = { failed: 'Gagal', skipped: 'Dilewati', rejected: 'Ditolak Telegram', unknown: 'Hasil kirim belum pasti' }[row.status];
  const lines = [`${title} · ${status}`, `Terdeteksi: ${date.format(new Date(row.occurred_at))} WIB`];
  if (row.due_at) lines.push(`Jadwal: ${date.format(new Date(row.due_at))} WIB`);
  if (reasons.has(row.reason)) lines.push(reasons.get(row.reason));
  if (row.status === 'unknown') lines.push('Periksa channel sebelum mengirim lagi.');
  else if (row.category === 'voucher') lines.push(row.action === 'inventory_publication' ? 'Buat preview baru lewat /voucher.' : 'Voucher tersimpan. Periksa foto dan akses channel.');
  else lines.push('Periksa jadwal lewat /summarystatus.');
  return lines.join('\n');
}

export function listNotifications(pool, userId, { start, end }, page) {
  const where = 'WHERE h.user_id=$1 AND h.occurred_at >= $2 AND h.occurred_at < $3';
  const args = [String(userId), start, end];
  const { total } = pool.query(`SELECT COUNT(*) AS total FROM ${sources} ${where}`, args).rows[0];
  const pages = Math.max(1, Math.ceil(total / 10));
  page = Math.min(page, pages - 1);
  const rows = pool.query(`${details} ${where} ORDER BY h.occurred_at DESC,h.id DESC LIMIT 10 OFFSET $4`, [...args, page * 10]).rows;
  return { rows, page, pages, total };
}

export function recoverNotifications(pool, userId) {
  pool.query(`UPDATE notifications SET state='unknown' WHERE state='sending'
    AND event_id IN (SELECT id FROM activity_history WHERE user_id=$1)`, [String(userId)]);
}

export async function deliverNotifications({ pool, allowedUserId, sendMessage, clock = Date.now }) {
  const uid = String(allowedUserId);
  const row = pool.transaction(() => {
    const next = pool.query(`${details} WHERE h.user_id=$1 AND n.state='pending'
      AND NOT EXISTS (SELECT 1 FROM ${sources} WHERE h.user_id=$1 AND n.state IN ('pending','failed') AND n.retry_at > $2)
      ORDER BY n.retry_at,n.event_id LIMIT 1`, [uid, clock()]).rows[0];
    if (next) pool.query("UPDATE notifications SET state='sending',attempts=attempts+1 WHERE event_id=$1", [next.event_id]);
    return next;
  });
  if (!row) return;
  let state = 'sent', retryAt = 0;
  try {
    await sendMessage(uid, `⚠️ Nerissa · Perlu perhatian\n\n${formatIncident(row)}`, {
      reply_markup: { inline_keyboard: [[
        { text: '📋 Lihat Riwayat', callback_data: `history:range:30d:${row.category}:0` },
        { text: '✖️ Tutup', callback_data: 'notice:close' },
      ]] },
    });
  } catch (error) {
    const code = Number(error?.response?.error_code);
    if (code === 429) {
      state = row.attempts < 2 ? 'pending' : 'failed';
      retryAt = clock() + Math.max(1, Number(error.response.parameters?.retry_after) || 30) * 1000;
    } else state = code >= 400 && code < 500 ? 'failed' : 'unknown';
  }
  pool.query("UPDATE notifications SET state=$1,retry_at=$2 WHERE event_id=$3 AND state='sending'", [state, retryAt, row.event_id]);
}

export function startNotificationPoller(deps) {
  return startPoller('NOTIFIKASI', 3000, () => deliverNotifications(deps));
}
