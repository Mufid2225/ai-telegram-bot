const intent = /^(?:tolong\s+|aku mau\s+|bisa\s+|terus\s+|sekalian\s+|juga\s+|bantu\s+)*(?:cek|lihat|cari|bandingkan|bandingin|perbandingan|tampilkan|hitung|ringkas|periksa|buat(?:kan|in)?|ingatkan|ingetin|jadwal|agenda|kalender|reminder|progres|progress|pengeluaran|saldo|berapa|apa)\b/i;

// Keep original wording, particularly dates, comparisons and constraints.
export function planTasks(text) {
  if (/^\s*\/|\b(?:password|token api|api key|kode voucher|otp|jika|kalau|hasilnya|setelah itu)\b/i.test(text)) return [];
  // Dependent clauses need the shared tool loop and its previous results.
  if (/\b(?:sebelumnya|sesudahnya|setelahnya|waktu itu|jam itu|tadi|tersebut|berdasarkan|dari hasil|sisanya|selisihnya|acara itu|jadwalnya|hasil tadi|kemudian gunakan|yang pertama|yang kedua|kalau|bila|apabila|lalu pakai)\b/i.test(text)) return [];
  text = text.trim().replace(/^(?:[-•]|\d+[.)])\s*/, '');
  const parts = [];
  let start = 0;
  for (const match of text.matchAll(/(?:\r?\n+|[;,.!?]\s+|[ \t]+(?:dan|(?<!\b(?:bulan|tahun|hari|minggu|pekan|jam) )lalu|kemudian|terus|serta|sekalian)[ \t]+)(?:(?:dan|lalu|kemudian|serta)\s+|[-•]\s*|\d+[.)]\s*)*/gi)) {
    const next = match.index + match[0].length;
    if (!intent.test(text.slice(next))) continue;
    const current = text.slice(start, match.index).trim();
    // A second noun phrase may be the other operand of a comparison.
    if (/\b(?:bandingkan|bandingin|perbandingan|selisih|beda)\b/i.test(current) &&
        /^(?:pengeluaran|saldo|agenda|kalender|progress?|reminder|jadwal)\b/i.test(text.slice(next)) &&
        !/\b(?:dan|dengan|vs|dibanding|terhadap|sama)\b/i.test(current)) continue;
    parts.push(current);
    start = next;
  }
  parts.push(text.slice(start).trim());
  if (parts.length < 2 || parts.length > 8) return [];
  for (const part of parts) {
    if (!intent.test(part) || /\b(?:hapus|arsipkan|pindahkan|simpan|catat|ubah|ganti|kirim|publikasikan|channel|jangan|kecuali)\b/i.test(part)) return [];
    if (/\b(?:buat|buatkan|buatin)\b/i.test(part) && !/\b(?:reminder|pengingat)\b/i.test(part)) return [];
  }
  return parts;
}
