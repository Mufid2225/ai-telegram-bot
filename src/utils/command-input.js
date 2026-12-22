import { statusDateRange } from './schedule-status.js';

export function readObject(raw) {
  const text = String(raw ?? '').trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(text);
  try {
    const value = JSON.parse(fenced?.[1] ?? text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch { return null; }
}

export function clockMinutes(h, m, period) {
  let hour = Number(h);
  const part = period?.toLowerCase();
  if (hour > 23 || Number(m) > 59) throw new Error('Waktu tidak valid. Gunakan format 24 jam, misalnya 15.00 WIB.');
  if (part && hour >= 1 && hour <= 11 && part !== 'pagi' && !(part === 'siang' && hour >= 10)) hour += 12;
  const limits = { pagi: [0, 11], siang: [10, 15], sore: [15, 18], malam: [18, 23] };
  if (part && (hour < limits[part][0] || hour > limits[part][1])) throw new Error('Waktu dan keterangan pagi/siang/sore/malam belum cocok.');
  return hour * 60 + Number(m || 0);
}

export function parsePrivateReminder(text, now = new Date()) {
  const match = /^(?:tolong\s+)?(?:ingatkan|ingetin|ingatin)(?:\s+(?:aku|saya))?\s+(hari ini|besok|lusa)\s+(?:jam|pukul)\s+(\d{1,2})(?:[.:](\d{2}))?(?:\s+(pagi|siang|sore|malam))?(?:\s+wib)?[,:]?\s+(?:untuk\s+)?(.+)$/i.exec(text.trim());
  if (!match) return null;
  const [, day, hour, minute, period, message] = match;
  if (!period && !minute && Number(hour) <= 12) return null;
  if (/\b(?:channel|publik|setiap|tiap|berulang|jam|pukul|besok|lusa|wita|wit|utc|atau|kecuali|pagi|siang|sore|malam)\b|\d[.:]\d{2}/i.test(message)) return null;
  const offset = clockMinutes(hour, minute, period);
  const dueAt = new Date(Date.parse(statusDateRange(day, now).start) + offset * 60000);
  if (dueAt <= now) throw new Error('Waktu reminder sudah lewat. Sebutkan waktu yang masih akan datang.');
  return { message, dueAt: dueAt.toISOString() };
}

const metrics = {
  requests: /\b(?:requests?|permintaan)\b/g,
  input: /\b(?:input(?:\s+tokens?)?|tokens?\s+input)\b/g,
  model: /\b(?:top\s+model|model(?:\s+teratas)?)\b/g,
  cost: /\b(?:cost|biaya|estimasi biaya)\b/g,
};

export function parseReport(text, now) {
  const input = text.toLowerCase().replace(/\s+/g, ' ').trim();
  const unclear = () => { throw new Error('Waktu laporan belum jelas. Tulis satu jadwal, misalnya besok pukul 15.00 WIB.'); };
  if (/\b(?:setiap|tiap|berulang|kemarin|mingguan|bulanan|harian|wita|wit|utc)\b/.test(input)) unclear();
  const dates = input.match(/\b(?:hari ini|besok|lusa|\d{4}-\d{2}-\d{2}|\d{1,2}[-/]\d{1,2}[-/]\d{4}|\d{1,2} [a-z]+ \d{4})\b/g) || [];
  if (dates.length > 1) unclear();
  const rest = dates.length ? input.replace(dates[0], ' ') : input;
  const times = [...rest.matchAll(/\b(?:(pagi|siang|sore|malam) )?(?:(?:jam|pukul) )?(\d{1,2})(?:[.:](\d{2}))?(?: (pagi|siang|sore|malam))?\b/g)];
  if (times.length > 1) unclear();
  if (!times.length) return null;
  const [whole, before, hour, minute, after] = times[0];
  if (before && after && before !== after) unclear();
  if (!before && !after && !minute && Number(hour) <= 12) unclear();
  const minutes = clockMinutes(hour, minute, before || after);
  let words = rest.replace(whole, ' ');
  const fields = [];
  for (const [field, pattern] of Object.entries(metrics)) {
    words = words.replace(pattern, () => { if (!fields.includes(field)) fields.push(field); return ' '; });
  }
  words = words.replace(/\b(?:set|jadwalkan|kirim|kirimkan|laporan|ringkasan|rekap|publikasikan|di|ke|channel|untuk|nanti|ya|wib|sama|aja|saja|dan|total|jumlah|hanya|tanggal|tolong|buat|buatkan|usage|sertakan)\b/g, '');
  if (words.replace(/[\s,.!&+]/g, '')) return null;
  const day = statusDateRange(dates[0] || 'hari ini', now);
  if (!day) unclear();
  const due = new Date(Date.parse(day.start) + minutes * 60000);
  if (due <= now) throw new Error('Waktu laporan harus valid dan masih akan datang.');
  return { dueAt: due.toISOString(), fields: fields.length ? fields : Object.keys(metrics) };
}
