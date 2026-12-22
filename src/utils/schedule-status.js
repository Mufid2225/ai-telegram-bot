const dayMs = 86400000;
const months = { jan: 1, januari: 1, feb: 2, februari: 2, mar: 3, maret: 3, apr: 4, april: 4, mei: 5, jun: 6, juni: 6, jul: 7, juli: 7, agu: 8, agustus: 8, sep: 9, september: 9, okt: 10, oktober: 10, nov: 11, november: 11, des: 12, desember: 12 };

export function statusDateRange(input, now = new Date()) {
  const text = String(input || '').toLowerCase();
  const local = new Date(now.getTime() + 7 * 3600000);
  let timestamp;
  if (/\b(hari ini|sekarang|besok|lusa|kemarin)\b/.test(text)) {
    const delta = /\blusa\b/.test(text) ? 2 : /\bbesok\b/.test(text) ? 1 : /\bkemarin\b/.test(text) ? -1 : 0;
    timestamp = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + delta);
  } else {
    const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);
    const numeric = /\b(\d{1,2})[-/](\d{1,2})[-/](\d{4})\b/.exec(text);
    const named = /\b(\d{1,2})\s+(januari|jan|februari|feb|maret|mar|april|apr|mei|juni|jun|juli|jul|agustus|agu|september|sep|oktober|okt|november|nov|desember|des)\s+(\d{4})\b/.exec(text);
    if (!iso && !numeric && !named) {
      if (/\d|tanggal|minggu|bulan|tahun|pekan/i.test(text)) throw new Error('Sebutkan tanggal lengkap, misalnya 19-12-2026, atau gunakan hari ini/besok.');
      return null;
    }
    const year = Number(iso?.[1] || numeric?.[3] || named?.[3]);
    const month = Number(iso?.[2] || numeric?.[2] || months[named?.[2]]);
    const day = Number(iso?.[3] || numeric?.[1] || named?.[1]);
    timestamp = Date.UTC(year, month - 1, day);
    const check = new Date(timestamp);
    if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day) throw new Error('Tanggal tidak valid.');
  }
  return { start: new Date(timestamp - 7 * 3600000).toISOString(), end: new Date(timestamp - 7 * 3600000 + dayMs).toISOString() };
}
