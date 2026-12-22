import Database from "better-sqlite3";
import { join } from "node:path";

export function routerDbPath() {
  return process.env.ROUTER_DB_PATH || (process.env.APPDATA ? join(process.env.APPDATA, "9router", "db", "data.sqlite") : "");
}

function withDatabase(path, fn) {
  if (!path) throw new Error("Lokasi database 9Router belum dikonfigurasi.");
  let db;
  try {
    db = new Database(path, { readonly: true, fileMustExist: true, timeout: 1000 });
    return fn(db);
  } catch {
    throw new Error("Data 9Router tidak tersedia atau format database tidak sesuai.");
  } finally { db?.close(); }
}

export function safePublicModel(value) {
  const model = String(value || '').trim();
  if (!model || model.length > 80 || !/^[A-Za-z0-9][A-Za-z0-9._/+-]*$/.test(model)) return null;
  if (/(?:^|\/)(?:sk-|ntn_|secret_|ATTA)[A-Za-z0-9_-]{12,}/i.test(model)) return null;
  return model;
}

export function getRouterUsage(path, { start, end }) {
  return withDatabase(path, (db) => {
    const where = "WHERE timestamp >= ? AND timestamp < ?";
    const totals = "count(*) AS requests, coalesce(sum(promptTokens),0) AS input, coalesce(sum(completionTokens),0) AS output, sum(cost) AS cost, sum(CASE WHEN cost IS NULL THEN 1 ELSE 0 END) AS missingCost";
    return {
      total: db.prepare(`SELECT ${totals} FROM usageHistory ${where}`).get(start, end),
      models: db.prepare(`SELECT provider, model, ${totals} FROM usageHistory ${where} GROUP BY provider, model ORDER BY requests DESC LIMIT 20`).all(start, end),
    };
  });
}

export function getRouterPublicUsage(path, { start, end }) {
  return withDatabase(path, (db) => {
    const malformed = db.prepare("SELECT count(*) AS n FROM usageHistory WHERE timestamp IS NULL OR timestamp NOT GLOB '????-??-??T??:??:??*Z' OR julianday(timestamp) IS NULL").get().n;
    if (malformed) throw new Error('Periode data 9Router tidak dapat dipastikan.');
    const where = 'WHERE julianday(timestamp) >= julianday(?) AND julianday(timestamp) < julianday(?)';
    const total = db.prepare(`SELECT count(*) AS requests,
      sum(CASE WHEN typeof(promptTokens) NOT IN ('integer','real') OR promptTokens < 0 OR promptTokens != CAST(promptTokens AS INTEGER) THEN 1 ELSE 0 END) AS invalidInput,
      sum(CASE WHEN typeof(cost) NOT IN ('integer','real') OR cost < 0 THEN 1 ELSE 0 END) AS invalidCost,
      sum(CASE WHEN model IS NULL OR trim(model) = '' THEN 1 ELSE 0 END) AS missingModel,
      sum(promptTokens) AS input, sum(cost) AS cost FROM usageHistory ${where}`).get(start, end);
    let topModel = null;
    if (total.requests && !total.missingModel) {
      const row = db.prepare(`SELECT model, count(*) AS requests FROM usageHistory ${where} GROUP BY model ORDER BY requests DESC, model ASC LIMIT 1`).get(start, end);
      topModel = safePublicModel(row?.model);
    }
    return { requests: total.requests, input: total.requests ? total.input : 0, cost: total.cost, invalidInput: total.invalidInput || 0, invalidCost: total.invalidCost || 0, topModel };
  });
}

export function getRouterProviders(path) {
  return withDatabase(path, (db) => db.prepare("SELECT provider, name FROM providerConnections WHERE isActive = 1 ORDER BY provider, name LIMIT 50").all());
}

export function routerPeriod(period, now = new Date()) {
  const end = now.toISOString();
  if (period === "all") return { start: "0000-01-01T00:00:00.000Z", end };
  if (period === "today") {
    const local = new Date(now.getTime() + 7 * 3600000);
    const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - 7 * 3600000;
    return { start: new Date(midnight).toISOString(), end };
  }
  const days = { "24h": 1, "7d": 7, "30d": 30, "60d": 60 }[period];
  if (!days) throw new Error("Periode tidak valid.");
  return { start: new Date(now.getTime() - days * 86400000).toISOString(), end };
}

export function formatRouterUsage(range, usage) {
  const t = usage.total;
  const number = (value) => Number(value).toLocaleString("id-ID");
  const usd = (value) => value == null ? "tidak tersedia" : `$${Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 })}`;
  const clean = (value) => String(value || "unknown").replace(/[\r\n]/g, " ").slice(0, 80);
  const wib = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : `${new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short" }).format(date)} WIB`;
  };
  const rows = usage.models.map((r) => `• ${clean(r.model)}\n  ${number(r.requests)} request · ${usd(r.cost)}\n  Provider: ${clean(r.provider)}`).join("\n\n");
  const summary = `📊 9Router · Usage & Cost\n📅 ${wib(range.start)} sampai sebelum ${wib(range.end)}\n\n📈 Ringkasan\n━━━━━━━━━━━━━━━━━━━━\nRequest: ${number(t.requests)}\nInput: ${number(t.input)} token\nOutput: ${number(t.output)} token\nEstimasi: ${usd(t.cost)}\nCached token: belum tersedia\n\n🤖 Rincian model\n━━━━━━━━━━━━━━━━━━━━\n`;
  const note = `\n\nℹ️ Maks. 20 rincian. Estimasi, bukan tagihan aktual. Cost kosong: ${number(t.missingCost || 0)} request; cost $0 belum tentu gratis.`;
  const body = rows || "Tidak ada data pada periode ini.";
  const available = 4000 - summary.length - note.length;
  const visible = body.length > available ? `${body.slice(0, Math.max(0, available - 25))}\n… rincian terpotong.` : body;
  return `${summary}${visible}${note}`;
}

export function parseRouterDateRange(input) {
  const match = /^\s*(\d{2})-(\d{2})-(\d{4})(?:\s+sampai\s+(\d{2})-(\d{2})-(\d{4}))?\s*$/i.exec(input);
  if (!match) return null;
  const parse = (day, month, year) => {
    const d = new Date(Date.UTC(+year, +month - 1, +day));
    return d.getUTCFullYear() === +year && d.getUTCMonth() === +month - 1 && d.getUTCDate() === +day ? d.getTime() : null;
  };
  const first = parse(match[1], match[2], match[3]);
  const last = match[4] ? parse(match[4], match[5], match[6]) : first;
  if (first === null || last === null || first > last) return null;
  return { start: new Date(first - 7 * 3600000).toISOString(), end: new Date(last + 17 * 3600000).toISOString() };
}
