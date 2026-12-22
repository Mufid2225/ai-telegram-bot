import { readVoucherInventory, generateInventoryProse, inventoryCaption } from '../services/voucher-inventory.js';
import { voucherImage } from '../services/voucher-channel.js';
import { uploadVoucherPreview } from '../services/telegram-photo.js';
import { inspectChannel } from '../services/channel.js';
import { formatLoadingBar, splitTelegramText } from '../utils/telegram.js';

const plain = (v, limit = 80) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, limit);
const mask = (v) => { const s = String(v || ''); return s.length > 8 ? `${s.slice(0, 2)}••••${s.slice(-2)}` : '••••'; };

export async function listPrivateVouchers(sheets) {
  const results = await Promise.all(['tersedia', 'terjual'].map((status) => sheets.listRewards({ status, limit: 50 })));
  const codes = results.flatMap((r) => Array.isArray(r?.items) ? r.items.map((v) => String(v.code || '').trim()).filter((c) => c.length >= 4) : []);
  const scrub = (value, limit) => {
    let text = plain(value, limit);
    for (const code of codes) text = text.replace(new RegExp(code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '••••');
    return text;
  };
  const titles = ['Tersedia', 'Terjual'];
  const sections = results.map((r, i) => {
    if (!Array.isArray(r?.items) || !Number.isSafeInteger(r?.total) || r.total < r.items.length) throw new Error('Daftar voucher tidak dapat dibaca.');
    const items = r.items.map((v) => {
      const product = scrub(v.product);
      const nominal = Number(v.denomination);
      const ending = product.match(/(?:^|\s)(\d[\d.,]*)$/)?.[1]?.replace(/[.,]/g, '');
      const suffix = Number.isFinite(nominal) && nominal > 0 && Number(ending) !== nominal ? ` ${nominal}` : '';
      const base = `• ${scrub(v.id, 30)} · ${product}${suffix}\n  Kode ${mask(v.code)} · akun ${scrub(v.accountAlias) || '-'}`;
      if (i === 0) return base;
      const details = [v.buyer ? `pembeli ${scrub(v.buyer)}` : '', v.soldAt ? `tanggal ${scrub(v.soldAt, 20)}` : '', Number(v.priceUsd) > 0 ? `$${Number(v.priceUsd).toFixed(2)}` : '', v.paymentStatus ? `pembayaran ${scrub(v.paymentStatus, 20)}` : ''].filter(Boolean);
      return details.length ? `${base}\n  ${details.join(' · ')}` : base;
    });
    return `${titles[i]}: ${r.total}\n${items.length ? items.join('\n') : 'Tidak ada.'}${r.total > r.items.length ? `\nMenampilkan ${r.items.length} dari ${r.total}.` : ''}`;
  });
  return `🎟 Voucher Rewards\n\n${sections.join('\n\n')}\n\nKode disamarkan. Daftar channel hanya memuat jenis dan jumlah yang tersedia.`;
}

export function registerVoucherInventoryHandlers(bot, { allowedUserId, channelId, pendingStore, sheetsService, callAI, readImage = voucherImage, uploadPhoto = uploadVoucherPreview }) {
  const allowed = (ctx) => ctx.chat?.type === 'private' && String(ctx.from?.id) === String(allowedUserId);
  async function prepare(ctx) {
    let draft;
    let progress;
    const updateProgress = async (text) => {
      if (!progress?.message_id || !ctx.telegram?.editMessageText) return false;
      try {
        await ctx.telegram.editMessageText(progress.chat?.id ?? ctx.chat.id, progress.message_id, undefined, text);
        return true;
      } catch { return false; }
    };
    try {
      progress = await ctx.reply(`${formatLoadingBar(0)}\nMembaca stok voucher...`);
      if (!/^-100\d+$/.test(String(channelId || ''))) throw new Error('Channel belum dikonfigurasi.');
      const inventory = await readVoucherInventory(sheetsService);
      await updateProgress(`${formatLoadingBar(25)}\nMemeriksa foto dan channel...`);
      const [image] = await Promise.all([readImage(), inspectChannel(bot.telegram, channelId)]);
      await updateProgress(`${formatLoadingBar(50)}\nMenyiapkan caption...`);
      let prose;
      try { prose = await generateInventoryProse(callAI); } catch { prose = ''; }
      const caption = inventoryCaption(inventory, prose);
      const payload = { channelId: String(channelId), caption, hash: image.hash, inventoryFingerprint: inventory.fingerprint, shown: false };
      draft = await pendingStore.create({ userId: ctx.from.id, kind: 'voucher_inventory', payload, summaryText: 'Preview daftar voucher untuk channel' });
      await updateProgress(`${formatLoadingBar(75)}\nMengirim foto preview...`);
      const sent = await uploadPhoto(ctx.telegram, ctx.chat.id, image.bytes, caption);
      const fileId = sent?.photo?.at(-1)?.file_id;
      if (!fileId) throw new Error('Foto preview belum tersedia.');
      payload.fileId = fileId;
      payload.shown = true;
      if (!await pendingStore.updatePendingPayload(draft.id, ctx.from.id, payload)) throw new Error('Draft sudah tidak aktif.');
      await updateProgress(`${formatLoadingBar(100)}\n✅ Preview siap.`);
      await ctx.reply('Preview daftar tersedia di atas. Stok diperiksa lagi saat kamu menekan Kirim; jika berubah, buat preview baru.', { reply_markup: { inline_keyboard: [[{ text: '✅ Kirim ke Channel', callback_data: `vinv:send:${draft.id}` }, { text: '❌ Batal', callback_data: `vinv:cancel:${draft.id}` }]] } });
    } catch (error) {
      if (draft) await pendingStore.transition(draft.id, ctx.from.id, 'pending', 'cancelled').catch(() => {});
      const safe = /stok belum lengkap|Nama jenis|Nominal voucher|terlalu panjang|Channel belum/i.test(String(error.message)) ? error.message : 'Preview belum dapat dibuat. Periksa akses channel, gambar, dan koneksi, lalu coba lagi.';
      if (!await updateProgress(`⚠️ ${safe}`)) await ctx.reply(`⚠️ ${safe}`);
    }
  }
  bot.command('voucher', async (ctx) => {
    if (!allowed(ctx)) return;
    const input = String(ctx.message?.text || '').replace(/^\/voucher(?:@\S+)?\s*/i, '').trim();
    if (/^status$/i.test(input)) {
      const rows = await pendingStore.listInventoryStatus(ctx.from.id);
      if (!rows.length) return ctx.reply('Belum ada riwayat publikasi daftar voucher.');
      const labels = { inventory_rejected: 'ditolak Telegram', inventory_validating: 'memeriksa stok', inventory_sending: 'mengirim; hasil belum pasti', inventory_unknown: 'hasil belum pasti; periksa channel', confirmed: 'terkirim' };
      return ctx.reply(`🎟 Status daftar voucher\n${rows.map((r) => `${new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(r.created_at))} WIB · ${labels[r.status]}`).join('\n')}`);
    }
    if (!/\bjangan\b/i.test(input) && /\b(?:bagikan|share|posting|publikasikan)\b/i.test(input)) return prepare(ctx);
    try {
      const text = await listPrivateVouchers(sheetsService);
      const chunks = splitTelegramText(text);
      for (let i = 0; i < chunks.length; i++) await ctx.reply(chunks[i], i === chunks.length - 1 && /^-100\d+$/.test(String(channelId || '')) ? { reply_markup: { inline_keyboard: [[{ text: '📣 Preview untuk Channel', callback_data: 'vinv:preview' }]] } } : undefined);
    } catch { await ctx.reply('⚠️ Daftar voucher belum dapat dibaca. Periksa koneksi Google Sheets dan coba lagi.'); }
  });
  bot.action(/^vinv:(preview|send|cancel)(?::([a-f0-9]+))?$/, async (ctx) => {
    if (!allowed(ctx)) return ctx.answerCbQuery('Akses ditolak.');
    const [, action, id] = ctx.match;
    if (action === 'preview') { await ctx.answerCbQuery('Menyiapkan preview...'); return prepare(ctx); }
    const uid = String(ctx.from.id);
    const draft = id && await pendingStore.getById(id, uid);
    if (!draft || draft.kind !== 'voucher_inventory') return ctx.answerCbQuery('Draft tidak tersedia.');
    if (action === 'cancel') {
      const ok = await pendingStore.transition(id, uid, 'pending', 'cancelled');
      await ctx.answerCbQuery(ok ? 'Dibatalkan.' : 'Draft sudah tidak aktif.');
      if (ok) await ctx.editMessageText('❌ Preview daftar voucher dibatalkan.');
      return;
    }
    const claimed = await pendingStore.claimForExecution(id, uid, 'inventory_validating');
    if (!claimed) return ctx.answerCbQuery('Draft sudah tidak aktif atau sedang diproses.');
    await ctx.answerCbQuery('Memeriksa stok...').catch(() => {});
    await ctx.editMessageText('⏳ Memeriksa stok sebelum mengirim...').catch(() => {});
    const p = claimed.payload;
    try {
      if (!p.shown || !p.fileId || p.channelId !== String(channelId)) throw new Error('Preview tidak valid');
      const [current, image] = await Promise.all([readVoucherInventory(sheetsService), readImage(), inspectChannel(bot.telegram, channelId)]);
      if (current.fingerprint !== p.inventoryFingerprint || image.hash !== p.hash) throw new Error('Preview berubah');
    } catch {
      await pendingStore.transition(id, uid, 'inventory_validating', 'cancelled');
      return ctx.editMessageText('⚠️ Stok, foto, atau akses channel berubah/tidak tersedia. Daftar belum dikirim; buat preview baru lewat /voucher.');
    }
    if (!await pendingStore.transition(id, uid, 'inventory_validating', 'inventory_sending')) return;
    await ctx.editMessageText('⏳ Mengirim daftar ke channel...').catch(() => {});
    try {
      await bot.telegram.sendPhoto(p.channelId, p.fileId, { caption: p.caption });
    } catch (error) {
      const code = Number(error?.response?.error_code);
      if (code >= 400 && code < 500) {
        await pendingStore.transition(id, uid, 'inventory_sending', 'inventory_rejected');
        return ctx.editMessageText('Telegram menolak daftar voucher. Periksa akses channel dan buat preview baru lewat /voucher.');
      }
      await pendingStore.transition(id, uid, 'inventory_sending', 'inventory_unknown');
      return ctx.editMessageText('⚠️ Hasil pengiriman belum pasti. Periksa channel sebelum membuat pengiriman baru; status dapat dilihat di /voucher status.');
    }
    await pendingStore.transition(id, uid, 'inventory_sending', 'confirmed');
    await ctx.editMessageText('✅ Daftar voucher terkirim ke channel.');
  });
}
