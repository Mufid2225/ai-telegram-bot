import { buildRoutinePlan } from '../services/routine-plan.js';
import { routineSticker } from '../services/routine-media.js';
import { inspectChannel } from '../services/channel.js';
import { statusDateRange } from '../utils/schedule-status.js';
import { clockMinutes, readObject } from '../utils/command-input.js';

const wib = (date) => new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(date)).replace(/\./g, ':') + ' WIB';

function explicitPoetryCount(text) {
  const match = /\b(?:(maksimal|maksimum|max|paling\s+banyak)\s+)?(\d+|nol|satu|dua|tiga|empat)\s*(?:buah\s+)?(?:pesan\s+)?(?:puitis|puisi)\b/i.exec(text);
  if (!match) return null;
  const words = { nol: 0, satu: 1, dua: 2, tiga: 3, empat: 4 };
  const count = words[match[2].toLowerCase()] ?? Number(match[2]);
  if (count > 3) throw new Error('Routine mendukung paling banyak 3 pesan puitis.');
  return { poetryMax: count, poetryExact: !match[1] };
}

function parseClearRoutineTimes(text, now) {
  const times = /\b(\d{1,2})(?:[.:](\d{2}))?\s*(pagi|siang|sore|malam)?\s*(?:sampai|sampe|sampai dengan|hingga|s\/d|–|—)\s*(?:pukul\s+|jam\s+)?(\d{1,2})(?:[.:](\d{2}))?\s*(pagi|siang|sore|malam)?\b/i.exec(text);
  if (!times) return null;
  if ((!times[2] && !times[3] && Number(times[1]) <= 12) ||
      (!times[5] && !times[6] && Number(times[4]) <= 12)) return null;
  const startMinutes = clockMinutes(times[1], times[2], times[3]);
  const endMinutes = clockMinutes(times[4], times[5], times[6]);
  const explicitDate = /\b(?:tanggal\s*)?(\d{1,2})[-/](\d{1,2})[-/](\d{4})\b/i.exec(text);
  const isoDate = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);
  const localNow = new Date(now.getTime() + 7 * 3600000);
  let day;
  if (explicitDate || isoDate) {
    const d = Number(explicitDate?.[1] || isoDate?.[3]), m = Number(explicitDate?.[2] || isoDate?.[2]), y = Number(explicitDate?.[3] || isoDate?.[1]);
    day = new Date(Date.UTC(y, m - 1, d));
    if (day.getUTCFullYear() !== y || day.getUTCMonth() !== m - 1 || day.getUTCDate() !== d) throw new Error('Tanggal tidak valid.');
  } else {
    if (/\b(?:tanggal|senin|selasa|rabu|kamis|jumat|jum'at|sabtu|minggu|pekan|bulan|januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember|jan|feb|mar|apr|jun|jul|agu|sep|okt|nov|des)\b/i.test(text)) return null;
    const offset = /\blusa\b/i.test(text) ? 2 : /\bbesok\b/i.test(text) ? 1 : /\bkemarin\b/i.test(text) ? -1 : 0;
    day = new Date(Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate() + offset));
  }
  const asWib = (date, totalMinutes) => `${date.toISOString().slice(0, 10)}T${String(Math.floor(totalMinutes / 60)).padStart(2, '0')}:${String(totalMinutes % 60).padStart(2, '0')}:00+07:00`;
  const endDate = new Date(day.getTime() + (endMinutes < startMinutes ? 86400000 : 0));
  return { start: asWib(day, startMinutes), end: asWib(endDate, endMinutes) };
}

export async function extractRoutineInput(text, callAI, now = new Date()) {
  const noPoetry = /\b(?:tanpa|jangan|tidak perlu|ga usah|gausah)\s+(?:pesan\s+)?(?:puitis|puisi)\b/i.test(text);
  const count = noPoetry ? { poetryMax: 0, poetryExact: false } : explicitPoetryCount(text);
  const directTimes = parseClearRoutineTimes(text, now);
  if (directTimes && (count || !/puitis|puisi/i.test(text))) return { ...directTimes, poetryMax: count?.poetryMax ?? 0, poetryExact: count?.poetryExact ?? false };
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const response = await callAI([
    { role: 'system', content: `Baca permintaan jadwal channel. Hari ini di WIB: ${today}. Balas JSON saja dengan start dan end berupa YYYY-MM-DDTHH:mm:00+07:00, poetryMax bilangan 0 sampai 3, dan poetryExact boolean. Jika hari tidak disebut gunakan hari ini. Jika jam akhir lebih awal dari jam mulai, akhir hari berikutnya. Jam sama, tanggal/waktu ambigu, atau permintaan melebihi tiga puisi: keluarkan {"error":"penjelasan singkat"}. Puisi hanya jika diminta eksplisit; "maksimal 3 pesan puitis" berarti poetryMax 3 dan poetryExact false, "3 pesan puitis" berarti poetryMax 3 dan poetryExact true. Jam 12 siang adalah 12. Jangan menebak waktu yang tidak jelas.` },
    { role: 'user', content: text },
  ], undefined, { timeoutMs: 20000, maxAttempts: 1, structured: true });
  const result = readObject(response);
  if (!result) throw new Error('Waktu belum dapat dipahami. Sertakan tanggal, jam mulai dan selesai dengan pagi, siang, sore, atau malam.');
  if (result.error) throw new Error('Waktu atau jumlah pesan belum jelas. Sertakan tanggal, jam mulai, jam selesai, dan jumlah puisi.');
  if (count) Object.assign(result, count);
  if (directTimes) Object.assign(result, directTimes);
  if (!/puitis|puisi/i.test(text)) result.poetryMax = 0;
  if (typeof result.poetryExact !== 'boolean') result.poetryExact = false;
  return result;
}

export function registerRoutineHandlers(bot, { allowedUserId, channelId, pendingStore, routineStore, callAI }) {
  const allowed = (ctx) => ctx.chat?.type === 'private' && String(ctx.from?.id) === String(allowedUserId);
  bot.command(['routine', 'routinestatus'], async (ctx) => {
    if (!allowed(ctx)) return;
    const text = String(ctx.message?.text || '');
    const alias = /^\/routinestatus(?:@\S+)?(?:\s|$)/i.test(text);
    const input = text.replace(/^\/(?:routinestatus|routine)(?:@\S+)?\s*/i, '').trim();
    if (alias || !input || /^(?:status|cek|lihat|apakah|sudah ada)\b/i.test(input)) {
      let range;
      try { range = statusDateRange(input); } catch (error) { return ctx.reply(`⚠️ ${error.message}`); }
      const rows = routineStore.list(ctx.from.id, range);
      if (!rows.length) return ctx.reply(range ? 'Tidak ada jadwal Routine yang tersimpan untuk tanggal tersebut.' : 'Belum ada rutinitas aktif atau pengiriman yang perlu diperiksa.\nContoh: /routine besok 07.00 pagi sampai 20.00 malam, maksimal 2 pesan puitis');
      if (rows.length === 20) await ctx.reply('Menampilkan maksimal 20 jadwal.');
      for (const row of rows) {
        const events = routineStore.events(row.id, ctx.from.id);
        const labels = { open: 'Open', close: 'Close', poetry: 'Puitis' };
        const status = { failed: 'gagal', pending: 'menunggu', sending: 'sedang dikirim; hasil belum pasti', unknown: 'hasil belum pasti; periksa channel', sent: 'terkirim', skipped: 'dilewati' };
        const overall = { active: 'aktif', completed: 'selesai', cancelled: 'dibatalkan' }[row.status] || 'tidak diketahui';
        await ctx.reply(`☁️ Routine #${row.id} · ${overall}\n${wib(row.start_at)} – ${wib(row.end_at)}\n${events.map((e) => `${labels[e.kind]} · ${wib(e.due_at)} · ${status[e.status] || 'status belum dikenali'}`).join('\n')}`, row.status === 'active' ? { reply_markup: { inline_keyboard: [[{ text: '❌ Batalkan jadwal', callback_data: `routine:stop:${row.id}` }]] } } : undefined);
      }
      return;
    }
    try {
      if (/setiap\s+hari|berulang|tiap\s+hari|jeda\s+\d+\s+hari|(?:teks|pesan|caption)\s+pendamping|tanpa\s+(?:open|close)|(?:open|close)\s+saja/i.test(input)) {
        return ctx.reply('⚠️ Routine saat ini mendukung satu rentang Open–Close, dengan maksimal tiga pesan puitis opsional. Jadwal berulang, jeda antarhari, dan teks pendamping sticker belum tersedia.');
      }
      if (!/^-100\d+$/.test(String(channelId || ''))) throw new Error('Channel belum dikonfigurasi.');
      await ctx.telegram.sendChatAction(ctx.chat.id, 'typing').catch(() => {});
      const [data, open, close] = await Promise.all([extractRoutineInput(input, callAI), routineSticker('open'), routineSticker('close')]);
      const plan = buildRoutinePlan(data);
      if (Date.parse(plan.start) <= Date.now()) throw new Error('Waktu Open sudah lewat. Gunakan jam mulai yang masih akan datang, lalu buat draft baru.');
      await inspectChannel(bot.telegram, channelId);
      const payload = { ...plan, channelId: String(channelId), assetHashes: { open: open.hash, close: close.hash } };
      const summaryText = routineSummary(plan);
      const draft = await pendingStore.create({ userId: ctx.from.id, kind: 'routine_create', payload, summaryText });
      return ctx.reply(summaryText, { reply_markup: { inline_keyboard: [[{ text: '✅ Simpan', callback_data: `routine:confirm:${draft.id}` }, { text: '❌ Batal', callback_data: `routine:cancel:${draft.id}` }]] } });
    } catch (error) {
      const text = /Waktu|tanggal|rentang|jumlah|channel|Channel|terlalu pendek|Routine mendukung/i.test(String(error.message)) ? error.message : 'Draft belum dapat dibuat. Periksa channel dan aset sticker, lalu coba lagi.';
      return ctx.reply(`⚠️ ${text}`);
    }
  });
  bot.action(/^routine:(confirm|cancel|stop):([a-f0-9]+)$/, async (ctx) => {
    if (!allowed(ctx)) return ctx.answerCbQuery('Akses ditolak.');
    const [, action, id] = ctx.match;
    try {
      if (action === 'stop') {
        const ok = routineStore.cancel(Number(id), ctx.from.id);
        await ctx.answerCbQuery(ok ? 'Jadwal dibatalkan.' : 'Jadwal sudah tidak aktif.');
        if (ok) await ctx.editMessageText('❌ Jadwal rutin dibatalkan. Pengiriman yang sudah berjalan mungkin tetap sampai.');
      } else if (action === 'cancel') {
        const draft = await pendingStore.getById(id, ctx.from.id);
        if (draft?.kind !== 'routine_create') return ctx.answerCbQuery('Draft tidak aktif.');
        const ok = await pendingStore.transition(id, ctx.from.id, 'pending', 'cancelled');
        await ctx.answerCbQuery(ok ? 'Draft dibatalkan.' : 'Draft sudah tidak aktif.');
        if (ok) await ctx.editMessageText('❌ Draft Routine dibatalkan.');
      } else {
        const routineId = routineStore.confirmDraft({ id, userId: ctx.from.id, channelId });
        await ctx.answerCbQuery(routineId ? 'Routine disimpan.' : 'Draft sudah tidak aktif.');
        if (routineId) await ctx.editMessageText(`✅ Routine #${routineId} disimpan. Ketik /routine untuk melihat status.`);
      }
    } catch { await ctx.answerCbQuery('Jadwal belum disimpan. Periksa waktu dan jadwal aktif, lalu buat draft baru.').catch(() => {}); }
  });
}

export function routineSummary(plan) {
  const lines = [`☁️ Draft Routine`, `Open: ${wib(plan.start)} · sticker`, `Close: ${wib(plan.end)} · sticker`, plan.poetryTimes.length ? `Pesan puitis: ${plan.poetryTimes.length}\n${plan.poetryTimes.map(wib).join('\n')}` : 'Pesan puitis: tidak ada', '', 'Open yang terlewat dikirim saat bot menyala jika masih dalam jam aktif. Close dan pesan puitis yang terlewat dilewati.', 'Pesan puitis dibuat saat jadwal tiba. Hasil pengiriman yang tidak pasti tidak diulang otomatis.'];
  const summaryText = lines.join('\n');
  return summaryText;
}
