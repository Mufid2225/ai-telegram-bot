import { startPoller } from '../utils/poller.js';
import { routerPeriod, getRouterPublicUsage, routerDbPath, safePublicModel } from './router.js';

export const ROUTER_FIELDS = ['requests', 'input', 'model', 'cost'];
const placeholders = { requests: '{jumlah_request}', input: '{total_input_token}', model: '{model_teratas}', cost: '{estimasi_biaya}' };

function decorateOpening(value) {
  if (/[\u{1D400}-\u{1D7FF}]/u.test(value)) return value;
  const skip = new Set(['yang', 'dari', 'hari', 'dalam', 'untuk', 'dengan', 'beberapa', 'sebuah', 'telah', 'sudah', 'satu', 'pada', 'ruang']);
  let done = false;
  return value.replace(/[a-zA-Z]{4,}/g, (word) => {
    if (done || skip.has(word.toLowerCase())) return word;
    done = true;
    return [...word].map((c) => String.fromCodePoint((c <= 'Z' ? 0x1d400 - 65 : 0x1d41a - 97) + c.charCodeAt(0))).join('');
  });
}

function checkCaption(value) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\uFFFD')) {
    throw new Error('Teks laporan rusak. Buat draft baru lewat /9router.');
  }
}

export function makeRouterTemplate(fields, opening, closing) {
  if (!Array.isArray(fields) || !fields.length || new Set(fields).size !== fields.length || fields.some((f) => !ROUTER_FIELDS.includes(f))) throw new Error('Pilihan data tidak valid.');
  const clean = (s) => {
    checkCaption(s);
    const str = s.replace(/୨ৎ|𐙚|𓂃|𓆝|𓆟|࣪|˖|[♡\uFE0E\uFE0F\u200D\p{Extended_Pictographic}]/gu, '').replace(/\s+/g, ' ').trim();
    if (!str || str.length > 200 || /[\d@#{}<>\r\n]|https?:|www\.|\b(?:error|maaf|gagal|token|request|model|biaya|gratis|usd)\b/i.test(str.normalize('NFKC'))) throw new Error('Teks caption tidak tersedia.');
    return str;
  };
  const rows = { requests: '𐙚 requests: {jumlah_request}', input: '𐙚 input tokens: {total_input_token}', model: '𐙚 top model · berdasarkan request: {model_teratas}', cost: '𐙚 estimasi biaya: {estimasi_biaya}' };
  return `📊 ‧₊˚ 𝒕𝒐𝒅𝒂𝒚’𝒔 𝒘𝒐𝒓𝒌𝒔𝒑𝒂𝒄𝒆 ☁️\n\n𓂃 ࣪˖ 𓆝 ${decorateOpening(clean(opening))} ♡\n\n𐙚 periode: {tanggal_laporan}, 00.00–{waktu_laporan} WIB\n${ROUTER_FIELDS.filter((f) => fields.includes(f)).map((f) => rows[f]).join('\n')}\n\n୨ৎ ${clean(closing)} 🕊️${fields.includes('cost') ? '\n\nEstimasi, bukan tagihan aktual.' : ''}`;
}

export function formatRouterPublication(template, fields, usage, now) {
  checkCaption(template);
  if (!Array.isArray(fields) || !fields.length || new Set(fields).size !== fields.length || fields.some((f) => !ROUTER_FIELDS.includes(f))) throw new Error('Data yang disetujui tidak valid.');
  if (!Number.isSafeInteger(usage.requests) || usage.requests < 0) throw new Error('Jumlah request tidak tersedia.');
  if (fields.includes('input') && (usage.invalidInput || !Number.isSafeInteger(usage.input) || usage.input < 0)) throw new Error('Data input token tidak tersedia.');
  if (fields.includes('cost') && (usage.invalidCost || !Number.isFinite(usage.cost) || usage.cost < 0)) throw new Error('Estimasi biaya tidak tersedia.');
  const date = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric' }).format(now);
  const time = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(now).replace(/\./g, ':');
  const model = safePublicModel(usage.topModel);
  const values = { '{tanggal_laporan}': date, '{waktu_laporan}': time, '{jumlah_request}': usage.requests.toLocaleString('id-ID'), '{total_input_token}': Number(usage.input).toLocaleString('id-ID'), '{model_teratas}': model || '', '{estimasi_biaya}': Number(usage.cost).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }) };
  let lines = String(template).split('\n');
  if (fields.includes('model') && !model) lines = lines.filter((line) => !line.includes(placeholders.model));
  let result = lines.join('\n').replace(/\{[^{}]+\}/g, (key) => {
    if (!(key in values)) throw new Error('Placeholder tidak dikenal.');
    return values[key];
  });
  if (/\{[^{}]+\}/.test(result) || result.length > 4000) throw new Error('Caption tidak valid.');
  return result;
}

export function createRouterPublicationStore(pool, historyStore = null) {
  return {
    confirmDraft({ id, userId, channelId, now = new Date() }) {
      return pool.transaction(() => {
        const row = pool.query("SELECT * FROM pending_actions WHERE id = $1 AND user_id = $2 AND kind = 'router_publication' AND status = 'pending' AND expires_at > $3", [id, String(userId), now.toISOString()]).rows[0];
        if (!row) return null;
        const p = JSON.parse(row.payload_json);
        checkCaption(p.template);
        if (p.channelId !== String(channelId) || !/^-100\d+$/.test(String(channelId)) || Date.parse(p.dueAt) <= now.getTime()) throw new Error('Jadwal atau channel tidak valid.');
        const created = pool.query('INSERT INTO router_publications (user_id, channel_id, due_at, template, fields_json, created_at) VALUES ($1,$2,$3,$4,$5,$6)', [String(userId), String(channelId), p.dueAt, p.template, JSON.stringify(p.fields), now.toISOString()]).lastInsertRowid;
        pool.query("UPDATE pending_actions SET status = 'confirmed' WHERE id = $1 AND user_id = $2 AND status = 'pending'", [id, String(userId)]);
        historyStore?.record({ userId, category: '9router', action: 'schedule_created', status: 'scheduled', occurredAt: now.toISOString(), timeBasis: 'event', source: 'router_publications', sourceId: String(created), label: 'Laporan 9Router' });
        return created;
      });
    },
    list(userId, range = null, requestedLimit = 20) {
      const limit = Number.isInteger(requestedLimit) ? Math.max(1, Math.min(100, requestedLimit)) : 20;
      if (range) return pool.query("SELECT id, due_at, status FROM router_publications WHERE user_id = $1 AND due_at >= $2 AND due_at < $3 ORDER BY due_at DESC LIMIT $4", [String(userId), range.start, range.end, limit]).rows;
      return pool.query("SELECT id, due_at, status FROM router_publications WHERE user_id = $1 ORDER BY due_at DESC LIMIT $2", [String(userId), limit]).rows;
    },
    cancel(id, userId) {
      return pool.transaction(() => {
        const row = pool.query("SELECT user_id FROM router_publications WHERE id = $1 AND user_id = $2 AND status = 'pending'", [id, String(userId)]).rows[0];
        const changed = pool.query("UPDATE router_publications SET status = 'cancelled' WHERE id = $1 AND user_id = $2 AND status = 'pending'", [id, String(userId)]).rowCount > 0;
        if (changed && row) historyStore?.record({ userId: row.user_id, category: '9router', action: 'schedule_cancelled', status: 'cancelled', occurredAt: new Date().toISOString(), timeBasis: 'event', source: 'router_publications', sourceId: String(id), label: 'Laporan 9Router' });
        return changed;
      });
    },
    due(now) { return pool.query("SELECT * FROM router_publications WHERE status = 'pending' AND due_at <= $1 ORDER BY due_at,id", [now.toISOString()]).rows; },
    transition(id, from, to, now = new Date(), reason) {
      return pool.transaction(() => {
        const row = pool.query('SELECT user_id FROM router_publications WHERE id = $1', [id]).rows[0];
        const changed = pool.query("UPDATE router_publications SET status = $1, sent_at = $2 WHERE id = $3 AND status = $4", [to, to === 'sent' ? now.toISOString() : null, id, from]).rowCount > 0;
        if (changed && row) historyStore?.record({ userId: row.user_id, category: '9router', action: `report_${to}`, status: to, reason, occurredAt: now.toISOString(), timeBasis: 'event', source: 'router_publications', sourceId: String(id), label: 'Laporan 9Router' });
        return changed;
      });
    },
    recover() {
      for (const row of pool.query("SELECT id FROM router_publications WHERE status = 'processing'").rows) this.transition(row.id, 'processing', 'skipped');
      for (const row of pool.query("SELECT id FROM router_publications WHERE status = 'sending'").rows) this.transition(row.id, 'sending', 'unknown');
    },
  };
}

export async function processRouterPublications({ store, channelId, startedAt, now = new Date(), clock = () => new Date(), readUsage = (range) => getRouterPublicUsage(routerDbPath(), range), sendMessage, notify }) {
  for (const job of store.due(now)) {
    const due = Date.parse(job.due_at);
    if (due < startedAt.getTime() || now.getTime() - due > 60000) { store.transition(job.id, 'pending', 'skipped', now, 'late'); continue; }
    if (!store.transition(job.id, 'pending', 'processing', now)) continue;
    let text;
    try {
      if (job.channel_id !== String(channelId)) throw new Error('Channel berubah.');
      const snapshotAt = clock();
      if (snapshotAt.getTime() - due > 60000 || routerPeriod('today', snapshotAt).start !== routerPeriod('today', new Date(due)).start) throw new Error('Jadwal sudah lewat.');
      const usage = await readUsage(routerPeriod('today', snapshotAt));
      text = formatRouterPublication(job.template, JSON.parse(job.fields_json), usage, snapshotAt);
      if (clock().getTime() - due > 60000) throw new Error('Jadwal sudah lewat.');
    } catch {
      store.transition(job.id, 'processing', 'failed', now);
      await notify?.(job.user_id, 'Laporan 9Router gagal disiapkan.').catch(() => {});
      continue;
    }
    if (!store.transition(job.id, 'processing', 'sending', now)) continue;
    try {
      await sendMessage(job.channel_id, text);
      store.transition(job.id, 'sending', 'sent', clock());
    } catch (error) {
      const rejected = error?.response?.error_code >= 400 && error.response.error_code < 500;
      store.transition(job.id, 'sending', rejected ? 'failed' : 'unknown', now, rejected ? 'rejected' : undefined);
      await notify?.(job.user_id, rejected ? 'Telegram menolak laporan.' : 'Periksa channel sebelum mengirim ulang.').catch(() => {});
    }
  }
}

export function startRouterPublicationPoller(deps) {
  const startedAt = new Date();
  return startPoller('9ROUTER', 15000, () => processRouterPublications({ ...deps, startedAt }));
}
