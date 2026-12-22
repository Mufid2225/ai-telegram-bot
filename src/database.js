import Database from "better-sqlite3";
import { fileURLToPath } from "url";

function prepareSqlAndParams(sql, params = []) {
  const expanded = [];
  let hasNumbered = false;
  const converted = sql
    .replace(/\bILIKE\b/gi, "LIKE")
    .replace(/\$(\d+)/g, (_, idx) => {
      hasNumbered = true;
      expanded.push(params[Number(idx) - 1]);
      return "?";
    });
  return { sql: converted, params: hasNumbered ? expanded : params };
}

function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT,
      type TEXT,
      subject TEXT,
      deadline TEXT,
      content TEXT,
      file_id TEXT,
      file_type TEXT,
      created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT,
      role TEXT,
      content TEXT,
      created_at TEXT
    );
    CREATE INDEX IF NOT EXISTS conversation_user ON conversations(user_id,id);
    CREATE TABLE IF NOT EXISTS context_exclusions (
      conversation_id INTEGER PRIMARY KEY
    );
    CREATE TRIGGER IF NOT EXISTS cleanup_context_exclusions AFTER DELETE ON conversations
    BEGIN DELETE FROM context_exclusions WHERE conversation_id=OLD.id; END;
    CREATE VIEW IF NOT EXISTS visible_conversations AS
      SELECT * FROM conversations WHERE id NOT IN (SELECT conversation_id FROM context_exclusions);
    CREATE TABLE IF NOT EXISTS context_versions (user_id TEXT PRIMARY KEY, revision INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS chat_summary (
      user_id TEXT PRIMARY KEY, through_id INTEGER, content TEXT, oldest_at TEXT
    );
    CREATE TABLE IF NOT EXISTS knowledge (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT,
      entity TEXT,
      attribute TEXT,
      value TEXT,
      category TEXT,
      created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS pending_actions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      summary_text TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS chat_jobs (
      id TEXT PRIMARY KEY, user_id TEXT, message_id INTEGER, steps TEXT, created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS job_panel_updates (
      job_id TEXT PRIMARY KEY, retry_at INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0
    );
    CREATE TRIGGER IF NOT EXISTS mark_panel_dirty AFTER UPDATE OF steps ON chat_jobs
    BEGIN INSERT OR REPLACE INTO job_panel_updates(job_id) VALUES (NEW.id); END;
    CREATE TRIGGER IF NOT EXISTS cleanup_job_panel AFTER DELETE ON chat_jobs
    BEGIN DELETE FROM job_panel_updates WHERE job_id=OLD.id; END;
    CREATE TABLE IF NOT EXISTS draft_messages (
      user_id TEXT, message_id INTEGER, draft_id TEXT, PRIMARY KEY(user_id,message_id)
    );
    CREATE INDEX IF NOT EXISTS draft_by_user ON pending_actions(user_id,status,expires_at);
    CREATE TABLE IF NOT EXISTS reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      message TEXT NOT NULL,
      due_at TEXT NOT NULL,
      sent_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reminder_private_delivery (
      reminder_id INTEGER PRIMARY KEY REFERENCES reminders(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'unknown'))
    );
    CREATE TABLE IF NOT EXISTS reminder_channel_delivery (
      reminder_id INTEGER PRIMARY KEY REFERENCES reminders(id) ON DELETE CASCADE,
      channel_id TEXT NOT NULL,
      public_message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'unknown')),
      sent_at TEXT
    );
    CREATE TABLE IF NOT EXISTS active_context (
      user_id TEXT PRIMARY KEY,
      platform TEXT NOT NULL,
      source_id TEXT NOT NULL,
      source_name TEXT NOT NULL,
      extra_json TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS callback_refs (
      ref TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS input_requests (
      user_id TEXT PRIMARY KEY,
      tool TEXT NOT NULL,
      prompt_message_id INTEGER,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS routines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      start_at TEXT NOT NULL,
      end_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active'
    );
    CREATE TABLE IF NOT EXISTS routine_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      routine_id INTEGER NOT NULL REFERENCES routines(id),
      kind TEXT NOT NULL,
      due_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      sent_at TEXT,
      asset_hash TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_routine_events_due ON routine_events(status, due_at);
    CREATE TABLE IF NOT EXISTS router_publications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      due_at TEXT NOT NULL,
      template TEXT NOT NULL,
      fields_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      sent_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_router_publications_due ON router_publications(status, due_at);
    CREATE TABLE IF NOT EXISTS activity_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN ('voucher', 'routine', '9router')),
      action TEXT NOT NULL,
      status TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      time_basis TEXT NOT NULL CHECK (time_basis IN ('event', 'draft', 'schedule')),
      source TEXT NOT NULL,
      source_id TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      legacy INTEGER NOT NULL DEFAULT 0 CHECK (legacy IN (0, 1))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_activity_history_legacy_identity
      ON activity_history(user_id, category, source, source_id, action) WHERE legacy = 1;
    CREATE INDEX IF NOT EXISTS idx_activity_history_user_time
      ON activity_history(user_id, occurred_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_activity_category_time
      ON activity_history(user_id, category, occurred_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_activity_source
      ON activity_history(user_id, category, source, source_id);
    CREATE INDEX IF NOT EXISTS idx_routine_events_parent
      ON routine_events(routine_id, due_at);
    CREATE TABLE IF NOT EXISTS notifications (
      event_id INTEGER PRIMARY KEY REFERENCES activity_history(id),
      reason TEXT,
      state TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      retry_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_due ON notifications(state, retry_at);
    CREATE INDEX IF NOT EXISTS idx_conversations_user_id_id ON conversations(user_id, id);
    CREATE INDEX IF NOT EXISTS idx_memories_user_id_type_id ON memories(user_id, type, id);
    CREATE INDEX IF NOT EXISTS idx_knowledge_user_id_id ON knowledge(user_id, id);
    CREATE INDEX IF NOT EXISTS idx_pending_actions_user_status ON pending_actions(user_id, status);
    CREATE INDEX IF NOT EXISTS idx_reminders_due ON reminders(sent_at, due_at);
    CREATE INDEX IF NOT EXISTS idx_callback_refs_created ON callback_refs(created_at);
  `);
}

export function createDatabase(dbPath, { quiet = false } = {}) {
  const db = new Database(dbPath);
  if (dbPath !== ":memory:") db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  initSchema(db);
  if (!quiet) console.log("Database SQLite siap.");
  let closed = false;

  return {
    query(sql, params = []) {
      const prepared = prepareSqlAndParams(sql, params);
      const statement = db.prepare(prepared.sql);
      if (statement.reader) {
        const rows = statement.all(...prepared.params);
        return { rows, rowCount: rows.length };
      }
      const info = statement.run(...prepared.params);
      return { rowCount: info.changes, lastInsertRowid: Number(info.lastInsertRowid) };
    },
    transaction(fn) {
      return db.transaction(fn).immediate();
    },
    end() {
      if (!closed) {
        db.close();
        closed = true;
      }
    },
  };
}

let defaultPool = null;
function getDefaultPool() {
  if (!defaultPool) {
    defaultPool = createDatabase(fileURLToPath(new URL("../data.db", import.meta.url)));
  }
  return defaultPool;
}

const pool = {
  query(sql, params = []) {
    return getDefaultPool().query(sql, params);
  },
  transaction(fn) {
    return getDefaultPool().transaction(fn);
  },
  end() {
    if (defaultPool) {
      defaultPool.end();
      defaultPool = null;
    }
  },
};

export function cleanupConversations(retentionDays = 90) {
  const cutoff = new Date(Date.now() - retentionDays * 86400000).toISOString();
  pool.query("DELETE FROM chat_summary WHERE oldest_at < $1", [cutoff]);
  pool.query("DELETE FROM draft_messages WHERE draft_id NOT IN (SELECT id FROM pending_actions WHERE status='pending' AND expires_at>$1)", [new Date().toISOString()]);
  return pool.query("DELETE FROM conversations WHERE created_at < $1", [
    new Date(Date.now() - retentionDays * 86400000).toISOString(),
  ]).rowCount;
}

export default pool;
