import { readFile } from "node:fs/promises";
import { createHash, randomInt } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createCanvas, loadImage } from "canvas";

const asset = fileURLToPath(new URL("../../local-assets/style2-voucher-update.png", import.meta.url));
export async function voucherImage() {
  const original = await readFile(asset);
  const image = await loadImage(original);
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext("2d").drawImage(image, 0, 0);
  const bytes = canvas.toBuffer("image/jpeg", { quality: 0.9 });
  return { bytes, hash: createHash("sha256").update(original).digest("hex") };
}

export async function generateVoucherLine(callAI, kind) {
  if (typeof callAI !== "function") throw new Error("AI caption tidak tersedia");
  const [core, persona] = await Promise.all([
    readFile(new URL("../../channel-core.md", import.meta.url), "utf8"),
    readFile(new URL("../../voucher.md", import.meta.url), "utf8"),
  ]);
  const line = String(await callAI([
    { role: "system", content: `${core}\n\n${persona}\n\nTugas: tulis dua bagian orisinal: kalimat pembuka lembut dan kalimat penutup singkat, dipisahkan persis dengan |||. Gunakan gaya seperti contoh persona: beri aksen Unicode bold atau italic pada satu atau dua kata penting di tengah kalimat, misalnya 𝐭𝐢𝐭𝐢𝐩𝐚𝐧 𝐦𝐚𝐧𝐢𝐬 atau 𝑝𝑒𝑙𝑎𝑛. Tulis bahasa Indonesia yang natural, hangat dan relevan dengan kabar; hindari metafora yang janggal atau terlalu abstrak. Variasikan kata-kata; jangan menyalin contoh. Aplikasi akan menambahkan ornamen, jadi jangan menulis emoji atau simbol hias. Jangan tulis judul, informasi voucher, angka, harga, tautan, nama, kutipan tokoh, klaim stok atau pembayaran. Keluarkan hanya kedua bagian tersebut, maksimal 240 karakter.` },
    { role: "user", content: kind === "rewards_sell" ? "Konteks: satu titipan telah terjual. Sampaikan terima kasih dan harapan hangat." : "Konteks: ada titipan baru. Sambut kabar itu dengan hangat dan undang pembaca untuk bertanya kepada owner tanpa memberi klaim tambahan." },
  ], undefined, { timeoutMs: 15000, maxAttempts: 1 })).trim();
  const normalized = line.normalize("NFKC");
  if (!line || line.length > 360 || /[\d@#{}<>]|https?:|www\.|\b(?:ai|error|maaf|gagal|sibuk|respons|timeout|stok|sold|tersedia|terjual|harga|gratis|voucher|pembayaran|pembeli|rp|usd|promo|diskon)\b/i.test(normalized)) throw new Error("AI belum menghasilkan caption yang dapat digunakan");
  return line;
}

function accentProse(value) {
  if (/[\u{1D400}-\u{1D7FF}]/u.test(value)) return value;
  return value.replace(/[a-zA-Z]{3,}/, (word) => [...word].map((c) => String.fromCodePoint((c <= "Z" ? 0x1d400 - 65 : 0x1d41a - 97) + c.charCodeAt(0))).join(""));
}

function cleanOrnaments(value) {
  return value.replace(/୨ৎ|𐙚|𓂃|𓆝|𓆟|࣪|˖|[♡☁︎☁️]|[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "").replace(/\s+/g, " ").trim();
}

export function voucherCaption(kind, product, amount, line, denomination) {
  const type = String(product || "").trim();
  // Avoid turning arbitrary internal fields into channel content.
  if (!type || type.length > 80 || !/^[\p{L}\p{N} .&()+/-]+$/u.test(type)) return null;
  const sold = kind === "rewards_sell";
  const phrases = sold
    ? ["satu titipan kecil telah menemukan rumahnya. ♡", "terima kasih sudah menemani perjalanan titipan kecil ini. ♡"]
    : ["ada titipan manis yang baru singgah di antara awan merah muda. ♡", "sebuah titipan kecil siap menemukan rumah barunya. ♡"];
  const masked = sold && Number.isFinite(amount) && amount >= 1000 ? `${Math.floor(amount / 1000).toLocaleString("id-ID")}.xxx` : null;
  const [rawOpening, rawClosing] = String(line || phrases[randomInt(phrases.length)]).split("|||").map(cleanOrnaments);
  const opening = rawOpening || "sebuah titipan kecil baru saja singgah.";
  const ending = rawClosing || (sold ? "terima kasih telah menemani titipan kecil ini." : "hubungi owner jika ingin bertanya, ya.");
  const nominal = Number(denomination);
  const trailingNumber = type.match(/(?:^|\s)(\d[\d.,]*)$/)?.[1]?.replace(/[.,]/g, "");
  const alreadyIncluded = trailingNumber && Number(trailingNumber) === nominal;
  const publicType = Number.isFinite(nominal) && nominal > 0 && !alreadyIncluded ? `${type} ${nominal}` : type;
  return `🎀 ‧₊˚ ⋅ ${sold ? "𝒗𝒐𝒖𝒄𝒉𝒆𝒓 𝒔𝒐𝒍𝒅" : "𝒂 𝒍𝒊𝒕𝒕𝒍𝒆 𝒗𝒐𝒖𝒄𝒉𝒆𝒓 𝒖𝒑𝒅𝒂𝒕𝒆"} ⋅ ˚₊‧ ☁️\n\n𓂃 ࣪˖ 𓆝 ${accentProse(opening)} ♡\n\n𐙚 jenis : ${publicType}\n𐙚 status : ${sold ? "terjual" : "tersedia"}${masked ? `\n𐙚 nilai : ${masked}` : ""}\n\n୨ৎ ${ending} 🕊️`;
}
