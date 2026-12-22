const CATEGORIES = new Set(['voucher', 'routine', '9router']);
const TIME_BASES = new Set(['event', 'draft', 'schedule']);
const DAY_MS = 86400000;
const WIB_MS = 7 * 3600000;
const NOTIFICATION_REASONS = new Set(['late', 'channel', 'poetry', 'asset', 'rejected']);

function cleanLabel(value) {
  return String(value ?? '').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

function safeKey(value, label) {
  const key = String(value ?? '');
  if (!/^[a-z0-9][a-z0-9_-]{0,79}$/i.test(key)) throw new Error(`${label} tidak valid.`);
  return key;
}

export function voucherActivityLabel(payload = {}) {
  let product = cleanLabel(payload.product || 'Voucher').replace(/[^\p{L}\p{N} .&()+/-]/gu, '').trim().slice(0, 64);
  if (!product) product = 'Voucher';
  const denomination = Number(payload.denomination);
  const suffix = Number.isSafeInteger(denomination) && denomination > 0 && !new RegExp(`(?:^|\\s)${denomination}$`).test(product) ? ` ${denomination}` : '';
  return `${product}${suffix}`.slice(0, 80);
}

export function activityRange(key, now = new Date()) {
  const days = { today: 1, '7d': 7, '30d': 30 }[key];
  if (!days) throw new Error('Rentang riwayat tidak valid.');
  const shifted = new Date(now.getTime() + WIB_MS);
  const todayStart = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - WIB_MS;
  return { key, start: new Date(todayStart - (days - 1) * DAY_MS).toISOString(), end: new Date(todayStart + DAY_MS).toISOString() };
}

const rangeTitle = (key) => ({ today: 'Hari Ini', '7d': '7 Hari', '30d': '30 Hari' }[key]);
const categoryTitle = (category) => ({ all: 'Semua', voucher: 'Voucher', routine: 'Routine', '9router': '9Router' }[category]);
const categoryIcon = (category) => ({ voucher: '🎀', routine: '🌤', '9router': '📊' }[category] || '🗂');

function displayStatus(row) {
  const uncertainSave = row.category === 'voucher' && (row.action === 'voucher_unknown' ||
    (row.legacy && row.label.includes('hasil penyimpanan belum pasti')));
  const states = {
    saved: 'tersimpan', updated: 'diperbarui', cancelled: 'dibatalkan', sent: row.category === 'voucher' ? 'channel terkirim' : 'terkirim',
    rejected: 'ditolak', failed: 'gagal', skipped: 'dilewati', unknown: uncertainSave ? 'hasil belum pasti; cek Google Sheets' : 'hasil belum pasti; cek channel', pending: 'menunggu',
    sending: 'sedang dikirim', processing: 'sedang disiapkan', scheduled: 'terjadwal', active: 'aktif', completed: 'selesai',
  };
  return `${states[row.status] || 'status belum dikenali'}${row.legacy ? ' · status terakhir diketahui' : ''}`;
}

function formatClock(value) {
  return new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value)).replace(':', '.');
}

function localDay(value) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));
}

export function formatActivityPage({ key, category = 'all', page = 0, now = new Date(), rows = [], total = rows.length, backfillFailures = [] }) {
  const range = activityRange(key, now);
  const first = new Date(range.start);
  const last = new Date(Date.parse(range.end) - DAY_MS);
  const dateText = key === 'today'
    ? new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(first)
    : `${new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short' }).format(first)}–${new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric' }).format(last)}`;
  const lines = [`🗂 Riwayat Nerissa · ${rangeTitle(key)} · ${categoryTitle(category)}`, `${dateText} · WIB`];
  if (backfillFailures.length) lines.push(`⚠️ Data lama belum lengkap untuk: ${[...new Set(backfillFailures)].join(', ')}.`);
  if (!rows.length) lines.push(`Tidak ada aktivitas pada filter ${categoryTitle(category)} dan rentang ini.`);
  let previousDay = '';
  for (const row of rows) {
    const day = localDay(row.occurred_at);
    if (day !== previousDay) {
      lines.push('', `📅 ${new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(row.occurred_at))}`);
      previousDay = day;
    }
    const prefix = row.legacy
      ? `${row.time_basis === 'draft' ? 'draft dibuat' : 'jadwal dibuat'} ${formatClock(row.occurred_at)} WIB`
      : formatClock(row.occurred_at);
    lines.push(`${categoryIcon(row.category)} ${prefix} · ${row.label} · ${displayStatus(row)}`);
  }
  const pages = Math.max(1, Math.ceil(total / 10));
  lines.push('', `Halaman ${page + 1}/${pages} · ${total} aktivitas`);
  return lines.join('\n').slice(0, 3900);
}

function legacyVoucherStatus(row, payload) {
  const title = voucherActivityLabel(payload);
  if (row.status === 'cancelled') return { status: 'cancelled', label: `${title} · draft dibatalkan` };
  if (row.status === 'voucher_saved') return { status: 'saved', label: `${title} · voucher tersimpan; status posting lama tidak tercatat` };
  if (row.status === 'voucher_unknown') return { status: 'unknown', label: `${title} · hasil posting belum pasti` };
  if (row.status === 'voucher_save_unknown' || row.status === 'unknown') return { status: 'unknown', label: `${title} · hasil penyimpanan belum pasti` };
  if (row.status === 'confirmed') return { status: 'saved', label: `${title} · tersimpan; status posting lama tidak tercatat` };
  return null;
}

const eventName = (kind) => ({ open: 'Open', close: 'Close', poetry: 'Pesan puitis' }[kind] || 'Aktivitas Routine');

export function createActivityHistoryStore(pool) {
  function record(event) {
    const userId = String(event?.userId ?? '');
    const occurredAt = String(event?.occurredAt ?? '');
    if (!userId || userId.length > 64 || !CATEGORIES.has(event?.category) || !/^[a-z][a-z0-9_]{0,39}$/.test(String(event?.action || '')) || !/^[a-z][a-z0-9_]{0,39}$/.test(String(event?.status || '')) || !Number.isFinite(Date.parse(occurredAt)) || !TIME_BASES.has(event?.timeBasis)) throw new Error('Event riwayat tidak valid.');
    const source = safeKey(event.source, 'Sumber');
    const sourceId = safeKey(event.sourceId, 'ID sumber');
    const label = cleanLabel(event.label);
    const legacy = event.legacy === true ? 1 : 0;
    const sql = legacy
      ? 'INSERT OR IGNORE INTO activity_history (user_id,category,action,status,occurred_at,time_basis,source,source_id,label,legacy) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,1)'
      : 'INSERT INTO activity_history (user_id,category,action,status,occurred_at,time_basis,source,source_id,label,legacy) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0)';
    const insert = () => pool.query(sql, [userId, event.category, event.action, event.status, new Date(occurredAt).toISOString(), event.timeBasis, source, sourceId, label]);
    const incident = !legacy && ['failed', 'rejected', 'skipped', 'unknown'].includes(event.status)
      && (event.category !== 'voucher' || ['inventory_publication', 'voucher_post_rejected', 'voucher_post_failed', 'voucher_post_unknown'].includes(event.action));
    if (!incident) return insert().rowCount > 0;
    return pool.transaction(() => {
      const result = insert();
      const reason = NOTIFICATION_REASONS.has(event.reason) ? event.reason : null;
      pool.query('INSERT INTO notifications(event_id,reason) VALUES ($1,$2)', [result.lastInsertRowid, reason]);
      return true;
    });
  }

  function list({ userId, start, end, category = 'all', limit = 10, offset = 0 }) {
    const uid = String(userId ?? '');
    if (!uid || !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) || Date.parse(start) >= Date.parse(end)) throw new Error('Rentang riwayat tidak valid.');
    if (category !== 'all' && !CATEGORIES.has(category)) throw new Error('Filter riwayat tidak valid.');
    const pageSize = Number.isInteger(limit) ? Math.max(1, Math.min(10, limit)) : 10;
    const pageOffset = Number.isInteger(offset) ? Math.max(0, offset) : 0;
    const where = category === 'all'
      ? 'user_id = $1 AND occurred_at >= $2 AND occurred_at < $3'
      : 'user_id = $1 AND occurred_at >= $2 AND occurred_at < $3 AND category = $4';
    const params = category === 'all' ? [uid, start, end] : [uid, start, end, category];
    const total = pool.query(`SELECT COUNT(*) AS total FROM activity_history WHERE ${where}`, params).rows[0]?.total || 0;
    const rows = pool.query(`SELECT id,user_id,category,action,status,occurred_at,time_basis,source_id,label,legacy FROM activity_history WHERE ${where} ORDER BY occurred_at DESC,id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, pageSize, pageOffset]).rows;
    return { rows, total: Number(total), limit: pageSize, offset: pageOffset };
  }

  async function backfillLegacy() {
    let inserted = 0;
    const failedCategories = [];
    try {
      const voucherRows = pool.query("SELECT id,user_id,kind,payload_json,status,created_at FROM pending_actions p WHERE kind IN ('rewards_create','rewards_sell','rewards_update') AND status NOT IN ('pending','superseded','processing','processing_channel','voucher_sending') AND NOT EXISTS (SELECT 1 FROM activity_history h WHERE h.user_id=p.user_id AND h.category='voucher' AND h.source='pending_actions' AND h.source_id=p.id)").rows;
      for (const row of voucherRows) {
        let payload = {};
        try { payload = JSON.parse(row.payload_json || '{}'); } catch {}
        const state = row.kind === 'rewards_update'
          ? (row.status === 'confirmed' ? { status: 'updated', label: 'Status pembayaran voucher diperbarui' } : null)
          : legacyVoucherStatus(row, payload);
        if (state) inserted += Number(record({ userId: row.user_id, category: 'voucher', action: 'legacy_snapshot', status: state.status, occurredAt: row.created_at, timeBasis: 'draft', source: 'pending_actions', sourceId: row.id, label: state.label, legacy: true }));
      }
    } catch { failedCategories.push('Voucher'); }
    try {
      const routineRows = pool.query(`SELECT r.id,r.user_id,r.created_at,r.status,e.id AS event_id,e.kind,e.status AS event_status FROM routines r LEFT JOIN routine_events e ON e.routine_id = r.id
        WHERE NOT EXISTS (SELECT 1 FROM activity_history h WHERE h.user_id=r.user_id AND h.category='routine'
          AND h.source='routines' AND h.source_id=CAST(r.id AS TEXT) AND h.action='schedule_created' AND h.legacy=0)
          AND NOT EXISTS (SELECT 1 FROM activity_history h WHERE h.user_id=r.user_id AND h.category='routine'
            AND h.source=CASE WHEN e.id IS NULL THEN 'routines' ELSE 'routine_events' END
            AND h.source_id=CAST(COALESCE(e.id,r.id) AS TEXT))
        ORDER BY r.id,e.due_at`).rows;
      for (const row of routineRows) {
        if (row.event_id == null) inserted += Number(record({ userId: row.user_id, category: 'routine', action: 'legacy_snapshot', status: row.status, occurredAt: row.created_at, timeBasis: 'schedule', source: 'routines', sourceId: String(row.id), label: 'Jadwal Routine', legacy: true }));
        else inserted += Number(record({ userId: row.user_id, category: 'routine', action: 'legacy_snapshot', status: row.event_status, occurredAt: row.created_at, timeBasis: 'schedule', source: 'routine_events', sourceId: String(row.event_id), label: eventName(row.kind), legacy: true }));
      }
    } catch { failedCategories.push('Routine'); }
    try {
      const routerRows = pool.query(`SELECT id,user_id,status,created_at FROM router_publications r
        WHERE NOT EXISTS (SELECT 1 FROM activity_history h WHERE h.user_id=r.user_id AND h.category='9router'
          AND h.source='router_publications' AND h.source_id=CAST(r.id AS TEXT))`).rows;
      for (const row of routerRows) inserted += Number(record({ userId: row.user_id, category: '9router', action: 'legacy_snapshot', status: row.status, occurredAt: row.created_at, timeBasis: 'schedule', source: 'router_publications', sourceId: String(row.id), label: 'Laporan 9Router', legacy: true }));
    } catch { failedCategories.push('9Router'); }
    return { inserted, failedCategories };
  }

  return { record, list, backfillLegacy };
}
