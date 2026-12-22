import { readFile } from 'node:fs/promises';
import { inspectChannel } from '../services/channel.js';
import { makeRouterTemplate, ROUTER_FIELDS } from '../services/router-publication.js';
import { statusDateRange } from '../utils/schedule-status.js';
import { parseReport, readObject } from '../utils/command-input.js';

const displayTime = (value) => new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value)).replace(/\./g, ':') + ' WIB';

export async function prepareRouterDraft(text, callAI, now = new Date()) {
  const direct = parseReport(text, now);
  const [core, persona] = await Promise.all([readFile(new URL('../../channel-core.md', import.meta.url), 'utf8'), readFile(new URL('../../9router.md', import.meta.url), 'utf8')]);
  if (direct) {
    let prose;
    try {
      prose = readObject(await callAI([
        { role: 'system', content: `${core}\n\n${persona}\nTulis hanya JSON berisi opening dan closing orisinal untuk satu laporan. Beri aksen Unicode pada kata kunci. Tanpa angka, placeholder, atau ornamen tambahan.` },
        { role: 'user', content: 'Buat pembuka dan penutup laporan ruang kerja hari ini.' },
      ], undefined, { timeoutMs: 8000, maxAttempts: 1, structured: true }));
    } catch { /* The schedule and selected metrics are already known. */ }
    let template;
    try { template = makeRouterTemplate(direct.fields, prose?.opening, prose?.closing); }
    catch {
      template = makeRouterTemplate(direct.fields, 'beberapa 𝐥𝐚𝐧𝐠𝐤𝐚𝐡 𝐤𝐞𝐜𝐢𝐥 telah tersimpan di ruang kerja hari ini.', '𝑙𝑖𝑡𝑡𝑙𝑒 𝑏𝑦 𝑙𝑖𝑡𝑡𝑙𝑒, 𝑝𝑟𝑜𝑔𝑟𝑒𝑠𝑠 𝑢𝑛𝑓𝑜𝑙𝑑𝑠.');
    }
    return { ...direct, template };
  }
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const raw = await callAI([
    { role: 'system', content: `${core}\n\n${persona}\nHari ini di WIB: ${today}. Baca permintaan publikasi. Keluarkan JSON saja dengan dueAt (YYYY-MM-DDTHH:mm:00+07:00), fields (array nilai requests, input, model, cost), opening dan closing (teks orisinal). Jika pemilik tidak menyebut pilihan data, sertakan semua empat. Jika menyebut subset, hanya sertakan yang diminta. Tanggal pengiriman boleh besok atau tanggal mendatang yang disebut pemilik; data laporan selalu untuk hari kalender WIB pada tanggal pengiriman. Jika tanggal tidak disebut gunakan hari ini; jika jam tidak jelas, ambigu, atau meminta laporan berulang atau periode data selain hari pengiriman, keluarkan {"error":"jadwal tidak jelas"}.\n\nUntuk opening dan closing, ikuti suasana dan contoh di channel-core.md dan 9router.md: hangat, dreamy, puitis tapi tetap natural dan relevan dengan workspace. Opening boleh satu atau dua kalimat pendek, dan berikan aksen font Unicode bold atau italic pada satu atau dua kata penting di tengah kalimat, seperti 𝐥𝐚𝐧𝐠𝐤𝐚𝐡 𝐤𝐞𝐜𝐢𝐥 atau 𝑝𝑒𝑙𝑎𝑛. Closing dapat memakai frasa bahasa Inggris pendek jika cocok. Variasikan kata dan jangan salin contoh. Aplikasi menambahkan ornamen; jangan tulis emoji atau simbol hias. Jangan mengarang angka, nama model, URL, data usage, judul, atau janji; jangan tulis kurung kurawal. Jangan isi angka atau placeholder sendiri.` },
    { role: 'user', content: String(text).slice(0, 1000) },
  ], undefined, { timeoutMs: 20000, maxAttempts: 1, structured: true });
  const result = readObject(raw);
  if (!result || result.error || typeof result.dueAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\+07:00$/.test(result.dueAt)) throw new Error('Waktu laporan belum jelas. Sertakan tanggal dan jam WIB.');
  const due = new Date(result.dueAt);
  if (!Number.isFinite(due.getTime()) || new Date(due.getTime() + 7 * 3600000).toISOString().slice(0, 19) !== result.dueAt.slice(0, 19) || due <= now) throw new Error('Waktu laporan harus valid dan masih akan datang.');
  const fields = result.fields;
  if (!Array.isArray(fields) || !fields.length || fields.some((field) => !ROUTER_FIELDS.includes(field))) throw new Error('Data laporan belum jelas.');
  return { dueAt: due.toISOString(), fields, template: makeRouterTemplate(fields, result.opening, result.closing) };
}

export function registerRouterPublicationHandlers(bot, { allowedUserId, channelId, pendingStore, publicationStore, callAI }) {
  const allowed = (ctx) => ctx.chat?.type === 'private' && String(ctx.from?.id) === String(allowedUserId);
  bot.command(['9router', '9routerstatus'], async (ctx) => {
    if (!allowed(ctx)) return;
    const text = String(ctx.message?.text || '');
    const alias = /^\/9routerstatus(?:@\S+)?(?:\s|$)/i.test(text);
    const input = text.replace(/^\/(?:9routerstatus|9router)(?:@\S+)?\s*/i, '').trim();
    if (alias || !input || /^(?:status|cek|lihat|apakah|sudah ada)\b/i.test(input)) {
      let range;
      try { range = statusDateRange(input); } catch (error) { return ctx.reply(`⚠️ ${error.message}`); }
      const rows = publicationStore.list(ctx.from.id, range);
      if (!rows.length) return ctx.reply(range ? 'Tidak ada jadwal laporan 9Router untuk tanggal tersebut.' : 'Belum ada jadwal laporan 9Router. Contoh: /9router publikasikan ringkasan hari ini pukul 13.00 WIB.');
      if (rows.length === 20) await ctx.reply('Menampilkan maksimal 20 laporan.');
      const statuses = { pending: 'menunggu', processing: 'menyiapkan data', sending: 'mengirim; hasil belum pasti', sent: 'terkirim', unknown: 'hasil belum pasti; periksa channel', skipped: 'jadwal terlewat', failed: 'data tidak tersedia atau jadwal terlewat', cancelled: 'dibatalkan' };
      for (const row of rows) await ctx.reply(`📊 Laporan #${row.id}\n${displayTime(row.due_at)}\nStatus: ${statuses[row.status] || 'tidak diketahui'}`, row.status === 'pending' ? { reply_markup: { inline_keyboard: [[{ text: '❌ Batalkan jadwal', callback_data: `routerpub:stop:${row.id}` }]] } } : undefined);
      return;
    }
    try {
      if (/setiap\s+hari|tiap\s+hari|berulang|mingguan|bulanan|kemarin|bulan\s+lalu|\b24\s*jam\b/i.test(input)) return ctx.reply('⚠️ Laporan channel saat ini hanya mendukung satu jadwal untuk hari kalender WIB saat pengiriman.');
      if (!/^-100\d+$/.test(String(channelId || ''))) throw new Error('Channel belum dikonfigurasi.');
      await ctx.telegram.sendChatAction(ctx.chat.id, 'typing').catch(() => {});
      const draft = await prepareRouterDraft(input, callAI);
      await inspectChannel(bot.telegram, channelId);
      const summary = reportSummary(draft);
      const pending = await pendingStore.create({ userId: ctx.from.id, kind: 'router_publication', payload: { ...draft, channelId: String(channelId) }, summaryText: summary });
      return ctx.reply(summary, { reply_markup: { inline_keyboard: [[{ text: '✅ Simpan', callback_data: `routerpub:confirm:${pending.id}` }, { text: '❌ Batal', callback_data: `routerpub:cancel:${pending.id}` }]] } });
    } catch (error) {
      const safe = /Waktu|waktu|Channel|Data laporan/i.test(String(error.message)) ? error.message : 'Draft belum dapat dibuat. Periksa channel dan AI, lalu coba lagi.';
      return ctx.reply(`⚠️ ${safe}`);
    }
  });
  bot.action(/^routerpub:(confirm|cancel|stop):([a-f0-9]+)$/, async (ctx) => {
    if (!allowed(ctx)) return ctx.answerCbQuery('Akses ditolak.');
    const [, action, id] = ctx.match;
    try {
      if (action === 'stop') {
        const ok = publicationStore.cancel(Number(id), ctx.from.id);
        await ctx.answerCbQuery(ok ? 'Jadwal dibatalkan.' : 'Jadwal sudah tidak aktif.');
        if (ok) await ctx.editMessageText('❌ Jadwal laporan dibatalkan.');
      } else if (action === 'cancel') {
        const draft = await pendingStore.getById(id, ctx.from.id);
        if (draft?.kind !== 'router_publication') return ctx.answerCbQuery('Draft tidak aktif.');
        const ok = await pendingStore.transition(id, ctx.from.id, 'pending', 'cancelled');
        await ctx.answerCbQuery(ok ? 'Draft dibatalkan.' : 'Draft tidak aktif.');
        if (ok) await ctx.editMessageText('❌ Draft laporan 9Router dibatalkan.');
      } else {
        const jobId = publicationStore.confirmDraft({ id, userId: ctx.from.id, channelId });
        await ctx.answerCbQuery(jobId ? 'Jadwal disimpan.' : 'Draft tidak aktif.');
        if (jobId) await ctx.editMessageText(`✅ Laporan #${jobId} dijadwalkan. Ketik /9router untuk melihat status.`);
      }
    } catch (error) {
      const message = error?.message === 'Teks laporan rusak. Buat draft baru lewat /9router.'
        ? error.message : 'Jadwal belum disimpan. Periksa waktu dan channel, lalu buat draft baru.';
      await ctx.answerCbQuery(message, { show_alert: true }).catch(() => {});
    }
  });
}

export function reportSummary(draft) {
  const summary = `📊 Draft laporan 9Router\nKirim: ${displayTime(draft.dueAt)}\nPeriode: hari kalender WIB pukul 00.00 sampai waktu laporan diambil.\nSumber: request yang tercatat, termasuk error; input mengikuti promptTokens dan cache tidak dirinci.${draft.fields.includes('cost') ? ' Biaya adalah estimasi tercatat dalam USD; nol tidak berarti gratis.' : ''}\n\nPreview channel:\n${draft.template}\n\n${draft.fields.includes('model') ? 'Jika data model teratas tidak tersedia, baris model dilewati.\n' : ''}Jika data utama yang dipilih tidak tersedia, laporan dibatalkan. Jika bot offline saat jadwal, laporan dilewati. Hasil kirim yang tidak pasti tidak diulang otomatis.`;
  return summary;
}
