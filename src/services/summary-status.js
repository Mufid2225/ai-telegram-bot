const DAY_MS = 86400000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const RANGE_DAYS = { today: 1, '7d': 7, '30d': 30 };

function localDayKey(value) {
  const shifted = new Date(new Date(value).getTime() + WIB_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`;
}

function dateLabel(value, options) {
  return new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', ...options }).format(new Date(value));
}

function formatTime(value) {
  return new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value)).replace('.', '.');
}

export function summaryRange(key, now = new Date()) {
  const days = RANGE_DAYS[key];
  if (!days) throw new Error('Rentang harus today, 7d, atau 30d.');
  const shifted = new Date(now.getTime() + WIB_OFFSET_MS);
  const midnightUtc = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - WIB_OFFSET_MS;
  return { key, start: new Date(midnightUtc).toISOString(), end: new Date(midnightUtc + days * DAY_MS).toISOString() };
}

function rangeTitle(key) {
  return key === 'today' ? 'Hari Ini' : key === '7d' ? '7 Hari ke Depan' : '30 Hari ke Depan';
}

function rangeDates(range) {
  const first = range.start;
  const last = new Date(Date.parse(range.end) - DAY_MS);
  const fmt = (date, options) => dateLabel(date, options);
  if (range.key === 'today') return `${fmt(first, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · WIB`;
  const sameMonth = fmt(first, { month: 'long', year: 'numeric' }) === fmt(last, { month: 'long', year: 'numeric' });
  const start = fmt(first, { day: 'numeric' });
  const end = fmt(last, { day: 'numeric' });
  return `${start}–${end} ${sameMonth ? fmt(first, { month: 'long', year: 'numeric' }) : `${fmt(first, { month: 'short' })}–${fmt(last, { month: 'short', year: 'numeric' })}`} · WIB`;
}

const ROUTINE_KINDS = { open: 'Open', close: 'Close', poetry: 'Pesan puitis' };
const ROUTINE_STATUS = { failed: 'gagal', pending: 'menunggu', sending: 'sedang dikirim', sent: 'terkirim', skipped: 'dilewati', unknown: 'hasil belum pasti; cek channel' };
const ROUTER_STATUS = { pending: 'menunggu', processing: 'menyiapkan', sending: 'sedang dikirim', sent: 'terkirim', failed: 'gagal', skipped: 'dilewati', unknown: 'hasil belum pasti; cek channel', cancelled: 'dibatalkan' };

function activityStatus(status, labels) {
  return labels[status] || 'status belum dikenali';
}

function fitGroups(header, groups, omittedCount, maxLength) {
  const joinGroups = (accepted, omitted) => [header, ...accepted, ...(omitted ? [`… ${omitted} aktivitas lainnya tidak ditampilkan.`] : [])].join('\n\n');
  let text = joinGroups(groups, 0);
  if (text.length <= maxLength) return { text, omittedCount: 0 };
  const accepted = [];
  let shown = 0;
  for (const group of groups) {
    const groupCount = group.split('\n').length - 1;
    const candidate = [...accepted, group];
    const remaining = omittedCount - shown - groupCount;
    const candidateText = joinGroups(candidate, remaining);
    if (candidateText.length > maxLength) break;
    accepted.push(group);
    shown += groupCount;
  }
  const omitted = Math.max(omittedCount - shown, 0);
  text = joinGroups(accepted, omitted);
  return { text: text.length <= maxLength ? text : text.slice(0, maxLength - 1), omittedCount: omitted };
}

export function formatSummaryStatus({ key, now = new Date(), routineRows = [], routineEvents = new Map(), routerRows = [], sourceErrors = [] }) {
  const range = summaryRange(key, now);
  const groups = new Map();
  const add = (dueAt, line) => {
    const time = Date.parse(dueAt);
    if (!Number.isFinite(time) || time < Date.parse(range.start) || time >= Date.parse(range.end)) return;
    const day = localDayKey(time);
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push({ time, line });
  };

  for (const routine of routineRows) {
    if (routine.status === 'cancelled') {
      add(routine.start_at, `• Routine · dibatalkan`);
      continue;
    }
    const events = routineEvents instanceof Map ? routineEvents.get(routine.id) ?? routineEvents.get(String(routine.id)) ?? [] : routineEvents?.[routine.id] ?? [];
    for (const event of events) {
      const kind = ROUTINE_KINDS[event.kind] || 'Aktivitas Routine';
      add(event.due_at, `• ${formatTime(event.due_at)} ${kind} · ${activityStatus(event.status, ROUTINE_STATUS)}`);
    }
  }
  for (const row of routerRows) add(row.due_at, `• ${formatTime(row.due_at)} Laporan 9Router · ${activityStatus(row.status, ROUTER_STATUS)}`);

  const header = `☁️ Aktivitas Nerissa · ${rangeTitle(key)}\n${rangeDates(range)}`;
  const sourceNames = [...new Set(sourceErrors)].filter((name) => ['Routine', '9Router'].includes(name));
  const warning = sourceNames.length ? `⚠️ Ringkasan belum lengkap: ${sourceNames.join(' dan ')} ${sourceNames.length === 1 ? 'tidak terbaca' : 'tidak terbaca'}.` : '';
  const sortedDays = [...groups.keys()].sort();
  const formattedGroups = sortedDays.map((day) => {
    const entries = groups.get(day).sort((a, b) => a.time - b.time).map((entry) => entry.line);
    const date = dateLabel(`${day}T12:00:00+07:00`, { weekday: 'short', day: 'numeric', month: 'short' });
    return `📅 ${date}\n${entries.join('\n')}`;
  });
  const activityCount = [...groups.values()].reduce((total, entries) => total + entries.length, 0);
  if (!activityCount && !warning) formattedGroups.push('Tidak ada aktivitas terjadwal pada rentang ini.');
  if (warning) formattedGroups.unshift(warning);
  const result = fitGroups(header, formattedGroups, activityCount, 3500);
  return result;
}
