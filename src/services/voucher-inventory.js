import { createHash, randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';

function safeProduct(item) {
  const name = String(item.product || '').trim().replace(/\s+/g, ' ');
  if (!name || name.length > 80 || !/[\p{L}]/u.test(name) || !/^[\p{L}\p{N} .&()+/-]+$/u.test(name) || /(?:^|\s)(?:sk-|ntn_|secret_|ATTA)[A-Za-z0-9_-]{12,}/i.test(name) || /[A-Za-z0-9]{24,}/.test(name)) throw new Error('Nama jenis voucher perlu diperiksa sebelum dibagikan.');
  const code = String(item.code || '').trim();
  if (code.length >= 4 && name.toLowerCase().includes(code.toLowerCase())) throw new Error('Nama jenis voucher perlu diperiksa sebelum dibagikan.');
  const denomination = Number(item.denomination);
  if (!Number.isFinite(denomination) || denomination < 0) throw new Error('Nominal voucher tidak dapat dipastikan.');
  const ending = name.match(/(?:^|\s)(\d[\d.,]*)$/)?.[1]?.replace(/[.,]/g, '');
  return denomination > 0 && Number(ending) !== denomination ? `${name} ${denomination}` : name;
}

export async function readVoucherInventory(sheets) {
  const result = await sheets.listRewards({ status: 'tersedia', limit: 50 });
  const items = result?.items;
  const total = result?.total;
  if (!Array.isArray(items) || !Number.isSafeInteger(total) || total < 0 || items.length !== total || items.some((x) => x.voucherStatus !== 'tersedia')) throw new Error('Daftar stok belum lengkap; preview tidak dibuat.');
  const counts = new Map();
  for (const item of items) {
    const label = safeProduct(item);
    const lowered = label.toLowerCase();
    for (const entry of items) {
      const code = String(entry.code || '').trim().toLowerCase();
      const alias = String(entry.accountAlias || '').trim().toLowerCase();
      if (code.length >= 4 && lowered.includes(code)) throw new Error('Nama jenis voucher perlu diperiksa sebelum dibagikan.');
      const escapedAlias = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (alias.length >= 3 && new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapedAlias}(?=$|[^\\p{L}\\p{N}])`, 'u').test(lowered)) throw new Error('Nama jenis voucher perlu diperiksa sebelum dibagikan.');
    }
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  const groups = [...counts.entries()].sort(([a], [b]) => a.localeCompare(b, 'id')).map(([label, count]) => ({ label, count }));
  return { total, groups, fingerprint: createHash('sha256').update(JSON.stringify(groups)).digest('hex') };
}

export async function generateInventoryProse(callAI) {
  const [core, voucher] = await Promise.all([readFile(new URL('../../channel-core.md', import.meta.url), 'utf8'), readFile(new URL('../../voucher.md', import.meta.url), 'utf8')]);
  const text = String(await callAI([{ role: 'system', content: `${core}\n\n${voucher}\nTulis dua bagian orisinal singkat untuk daftar jenis voucher yang tersedia: pembuka dan penutup dipisah |||. Gaya lembut khas persona, bahasa natural, aksen Unicode pada kata penting. Jangan buat judul, ornamen, angka, jenis, harga, tautan, nama, kode, atau klaim stok. Aplikasi menambahkan daftar faktual. Maksimal 240 karakter.` }, { role: 'user', content: 'Konteks: bagikan daftar titipan yang masih tersedia.' }], undefined, { timeoutMs: 15000, maxAttempts: 1 })).trim();
  if (!text || text.length > 360 || /[\d@#{}<>]|https?:|www\.|\b(?:ai|error|maaf|gagal|sibuk|timeout|stok|harga|gratis|voucher|sold|terjual|pembeli|diskon)\b/i.test(text.normalize('NFKC'))) throw new Error('Caption belum tersedia.');
  return text;
}

export function inventoryCaption(inventory, prose) {
  const clean = (s) => String(s || '').replace(/୨ৎ|𐙚|𓂃|𓆝|𓆟|࣪|˖|[♡☁︎☁️]|[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '').replace(/\s+/g, ' ').trim();
  const [a, b] = String(prose || '').split('|||').map(clean);
  const fallback = ['ada titipan kecil yang masih menanti rumah barunya.', 'beberapa titipan manis masih ada di sudut awan ini.'][randomInt(2)];
  let opening = a || fallback;
  if (!/[\u{1D400}-\u{1D7FF}]/u.test(opening)) opening = opening.replace(/[a-zA-Z]{4,}/, (word) => [...word].map((c) => String.fromCodePoint((c <= 'Z' ? 0x1d400 - 65 : 0x1d41a - 97) + c.charCodeAt(0))).join(''));
  const closing = b || 'hubungi owner jika ada yang ingin ditanyakan.';
  const lines = inventory.groups.map((g) => `𐙚 ${g.label} · ${g.count} tersedia`).join('\n');
  const caption = `🎀 ‧₊˚ 𝒗𝒐𝒖𝒄𝒉𝒆𝒓 𝒍𝒊𝒔𝒕 ☁️\n\n𓂃 ࣪˖ 𓆝 ${opening} ♡\n\n${lines || '𐙚 belum ada voucher tersedia.'}\n\n୨ৎ ${closing} 🕊️`;
  if (caption.length > 1024) throw new Error('Daftar terlalu panjang untuk satu caption Telegram.');
  return caption;
}
