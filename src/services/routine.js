import { startPoller } from '../utils/poller.js';
import { readFile } from "node:fs/promises";

export function createRoutineStore(pool, historyStore = null) {
  return {
    confirmDraft({ id, userId, channelId, now = new Date() }) {
      return pool.transaction(() => {
        const action = pool.query("SELECT * FROM pending_actions WHERE id = $1 AND user_id = $2 AND kind = 'routine_create' AND status = 'pending' AND expires_at > $3", [id, String(userId), now.toISOString()]).rows[0];
        if (!action) return null;
        const plan = JSON.parse(action.payload_json);
        if (plan.channelId !== String(channelId) || !/^-100\d+$/.test(String(channelId)) || Date.parse(plan.start) <= now.getTime()) throw new Error("Jadwal sudah lewat atau channel berubah.");
        const overlapping = pool.query("SELECT id FROM routines WHERE user_id = $1 AND status = 'active' AND start_at < $2 AND end_at > $3 LIMIT 1", [String(userId), plan.end, plan.start]).rows[0];
        if (overlapping) throw new Error("Jadwal bertabrakan dengan rutinitas aktif.");
        const idNew = pool.query("INSERT INTO routines (user_id, channel_id, start_at, end_at, created_at) VALUES ($1, $2, $3, $4, $5)", [String(userId), String(channelId), plan.start, plan.end, now.toISOString()]).lastInsertRowid;
        for (const [kind, due] of [["open", plan.start], ...plan.poetryTimes.map((t) => ["poetry", t]), ["close", plan.end]]) pool.query("INSERT INTO routine_events (routine_id, kind, due_at, asset_hash) VALUES ($1, $2, $3, $4)", [idNew, kind, due, plan.assetHashes?.[kind] || null]);
        pool.query("UPDATE pending_actions SET status = 'confirmed' WHERE id = $1 AND user_id = $2 AND status = 'pending'", [id, String(userId)]);
        historyStore?.record({ userId, category: 'routine', action: 'schedule_created', status: 'active', occurredAt: now.toISOString(), timeBasis: 'event', source: 'routines', sourceId: String(idNew), label: 'Jadwal Routine' });
        return idNew;
      });
    },
    list(userId, range = null, requestedLimit = 20) {
      const limit = Number.isInteger(requestedLimit) ? Math.max(1, Math.min(100, requestedLimit)) : 20;
      if (range) return pool.query("SELECT * FROM routines WHERE user_id = $1 AND start_at < $2 AND end_at >= $3 ORDER BY start_at DESC LIMIT $4", [String(userId), range.end, range.start, limit]).rows;
      return pool.query("SELECT * FROM routines WHERE user_id = $1 AND (status = 'active' OR id IN (SELECT routine_id FROM routine_events WHERE status IN ('unknown','sending','failed'))) ORDER BY start_at DESC LIMIT $2", [String(userId), limit]).rows;
    },
    events(id, userId) {
      return pool.query("SELECT e.kind, e.due_at, e.status FROM routine_events e JOIN routines r ON r.id = e.routine_id WHERE r.id = $1 AND r.user_id = $2 ORDER BY e.due_at", [id, String(userId)]).rows;
    },
    cancel(id, userId) {
      return pool.transaction(() => {
        const changed = pool.query("UPDATE routines SET status = 'cancelled' WHERE id = $1 AND user_id = $2 AND status = 'active'", [id, String(userId)]).rowCount;
        if (changed) historyStore?.record({ userId, category: 'routine', action: 'schedule_cancelled', status: 'cancelled', occurredAt: new Date().toISOString(), timeBasis: 'event', source: 'routines', sourceId: String(id), label: 'Jadwal Routine' });
        if (changed) pool.query("UPDATE routine_events SET status = 'skipped' WHERE routine_id = $1 AND status = 'pending'", [id]);
        return Boolean(changed);
      });
    },
    due(now) {
      return pool.query("SELECT e.id, e.kind, e.due_at, e.asset_hash, r.id AS routine_id, r.user_id, r.channel_id, r.end_at FROM routine_events e JOIN routines r ON r.id = e.routine_id WHERE e.status = 'pending' AND r.status = 'active' AND e.due_at <= $1 ORDER BY e.due_at, e.id", [now.toISOString()]).rows;
    },
    transition(id, from, to, now = new Date(), reason) {
      return pool.transaction(() => {
        const event = pool.query('SELECT e.kind,r.user_id FROM routine_events e JOIN routines r ON r.id = e.routine_id WHERE e.id = $1', [id]).rows[0];
        const changed = pool.query("UPDATE routine_events SET status = $1, sent_at = $2 WHERE id = $3 AND status = $4", [to, to === 'sent' ? now.toISOString() : null, id, from]).rowCount > 0;
        if (changed && event) historyStore?.record({ userId: event.user_id, category: 'routine', action: `event_${to}`, status: to, reason, occurredAt: now.toISOString(), timeBasis: 'event', source: 'routine_events', sourceId: String(id), label: { open: 'Open', close: 'Close', poetry: 'Pesan puitis' }[event.kind] || 'Routine' });
        return changed;
      });
    },
    recover() {
      const rows = pool.query("SELECT id FROM routine_events WHERE status = 'sending'").rows;
      for (const row of rows) this.transition(row.id, 'sending', 'unknown');
    },
    finish() { pool.query("UPDATE routines SET status = 'completed' WHERE status = 'active' AND NOT EXISTS (SELECT 1 FROM routine_events WHERE routine_id = routines.id AND status IN ('pending','sending'))"); },
  };
}

export async function generateRoutinePoetry(callAI) {
  const [core, poetry] = await Promise.all([readFile(new URL('../../channel-core.md', import.meta.url), 'utf8'), readFile(new URL('../../poetry.md', import.meta.url), 'utf8')]);
  const result = String(await callAI([{ role: 'system', content: `${core}\n\n${poetry}\nTulis pesan puitis orisinal singkat untuk channel, 2–4 baris. Tanpa nama tokoh, kutipan, tautan, fakta atau data pribadi. Keluarkan hanya pesan.` }, { role: 'user', content: 'Buat satu pesan lembut yang orisinal.' }], undefined, { timeoutMs: 15000, maxAttempts: 1 })).trim();
  if (!result || result.length > 500 || result.split(/\r?\n/).filter((line) => line.trim()).length < 2 || /https?:|www\.|@|[“”\uFFFD"]|\b(?:maaf|error|gagal|sibuk|timeout|ai)\b/i.test(result.normalize('NFKC'))) throw new Error('Puisi tidak tersedia.');
  return result;
}

export async function processRoutineEvents({ store, now = new Date(), startedAt, channelId, sendSticker, sendMessage, generatePoetry, clock = Date.now }) {
  for (const event of store.due(now)) {
    const due = Date.parse(event.due_at);
    const expired = event.kind === 'open' ? now.getTime() >= Date.parse(event.end_at) : due < startedAt.getTime() || now.getTime() - due > 60000;
    if (expired) { store.transition(event.id, 'pending', 'skipped', now, 'late'); continue; }
    if (!store.transition(event.id, 'pending', 'sending', now)) continue;
    if (event.channel_id !== String(channelId)) {
      store.transition(event.id, 'sending', 'skipped', now, 'channel');
      continue;
    }
    let text;
    if (event.kind === 'poetry') {
      try { text = await generatePoetry(); } catch { store.transition(event.id, 'sending', 'skipped', now, 'poetry'); continue; }
      if (clock() >= Date.parse(event.end_at) || clock() - due > 60000) { store.transition(event.id, 'sending', 'skipped', now); continue; }
    }
    if (event.kind === 'open' && clock() >= Date.parse(event.end_at)) { store.transition(event.id, 'sending', 'skipped', now); continue; }
    try {
      if (event.kind === 'poetry') await sendMessage(event.channel_id, text);
      else await sendSticker(event.channel_id, event.kind, event.asset_hash);
      store.transition(event.id, 'sending', 'sent', new Date());
    } catch (error) {
      const notSent = error?.code === 'ROUTINE_ASSET_CHANGED';
      const rejected = error?.response?.error_code >= 400 && error.response.error_code < 500;
      store.transition(event.id, 'sending', notSent ? 'skipped' : rejected ? 'failed' : 'unknown', now, notSent ? 'asset' : rejected ? 'rejected' : undefined);
    }
  }
  store.finish();
}

export function startRoutinePoller({ intervalMs = 15000, ...deps }) {
  const startedAt = new Date();
  return startPoller('ROUTINE', intervalMs, () => processRoutineEvents({ ...deps, startedAt }));
}
