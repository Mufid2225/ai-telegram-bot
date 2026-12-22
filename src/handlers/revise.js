import { routineSummary } from './routine.js';
import { reportSummary } from './router-publication.js';
import { buildRoutinePlan } from '../services/routine-plan.js';
import { makeRouterTemplate } from '../services/router-publication.js';
import { clockMinutes } from '../utils/command-input.js';
import { propose } from '../tools/rewards.js';
import { executeTool } from '../tools.js';

const local = iso => new Date(Date.parse(iso) + 25200000).toISOString().slice(0, 19) + '+07:00';
const at = (iso, minutes) => new Date(local(iso).slice(0, 10) + 'T00:00:00+07:00').getTime() + minutes * 60000;
const unclear = '✏️ Perubahannya belum jelas. Balas draft dengan satu perubahan, misalnya “ganti jadi jam 15.00”. Draft lama tetap aktif.';
const numbers = { satu: 1, dua: 2, tiga: 3, pertama: 1, kedua: 2, ketiga: 3 };

function changeRoutine(p, text, minutes) {
  const which = /(?:puisi|puitis)\s+(?:yang\s+)?(pertama|kedua|ketiga|[123])\b/i.exec(text)?.[1];
  const count = /\b(satu|dua|tiga|\d+)\s+(?:pesan\s+)?(?:puisi|puitis)/i.exec(text)?.[1];
  const n = numbers[count] || Number(count);
  if (which) {
    const i = (numbers[which] || Number(which)) - 1;
    if (!p.poetryTimes[i]) return false;
    const time = minutes ?? (/\bsore\b/.test(text) ? 960 : null);
    if (time == null) return false;
    p.poetryTimes[i] = new Date(at(p.poetryTimes[i], time)).toISOString();
  } else if (count && minutes == null) {
    const poetryMax = /^tambah/.test(text) ? p.poetryTimes.length + n : n;
    Object.assign(p, buildRoutinePlan({ start: local(p.start), end: local(p.end), poetryMax, poetryExact: true }));
  } else if (minutes != null && /buka|open|mulai|tutup|close|selesai/.test(text)) {
    const key = /tutup|close|selesai/.test(text) ? 'end' : 'start';
    p[key] = new Date(at(p[key], minutes)).toISOString();
  } else return false;
  buildRoutinePlan({ start: local(p.start), end: local(p.end) });
  const times = [p.start, ...p.poetryTimes, p.end].map(Date.parse);
  return times[0] > Date.now() && times.every((v, i) => !i || v - times[i-1] >= (times.length > 2 ? 3600000 : 60000));
}

export async function reviseDraft(input, replyId, context) {
  const text = input.trim().toLowerCase();
  const clock = /\b(?:jam|pukul)\s*(\d{1,2})(?:[.:](\d\d))?\b\s*(pagi|siang|sore|malam)?/.exec(text);
  const fields = Object.entries({ requests: /\brequests?\b/, input: /\b(input|tokens?)\b/, model: /\bmodel\b/, cost: /\b(cost|biaya)\b/ })
    .filter(([,pattern]) => pattern.test(text)).map(([key]) => key);
  // Reply identifies a target, but does not by itself express intent to edit.
  if (/^(?:(?:tolong|coba|bantu)\s+)*(?:ingatkan|ingetin|ingatin|buat(?:kan|in)?\s+(?!ulang)|cek|lihat|jadwalkan|catat|kapan|apakah|berapa)\b/.test(text)) return null;
  const clockOnly = replyId && /^(?:jadi\s+)?(?:jam|pukul)\s*\d{1,2}(?:[.:]\d{2})?(?:\s+(?:pagi|siang|sore|malam|wib|aja|saja|ya))*[.!]?$/.test(text);
  const metrics = !/\b(?:cek|lihat|berapa|tampilkan|jelaskan)\b/.test(text) && fields.length && /\b(aja|saja|hanya)\b/.test(text);
  if (!metrics && !/^(?:tambah|tambahkan) .*(?:puitis|puisi)/.test(text) && !/^(?:(?:tolong|yang tadi|coba)\s+)*(?:revisi|ganti|ubah|koreksi|tambahin|regenerate|buat ulang|tutupnya|bukanya|jamnya|puisi|akunnya|harganya|captionnya)\b/.test(text) && !clockOnly) return null;
  if (!replyId && !metrics && !clock && !/draft|puitis|puisi|caption|akun|harga|nominal|\bjadi\b|\brp\s*\d|\$|usd/i.test(text)) return null;
  const kinds = /nominal|pengeluaran|rupiah|\brp\s*\d/.test(text) ? ["add_expenses"] : /puisi|puitis|tutup|buka|routine/.test(text) ? ['routine_create']
    : metrics || /9router/.test(text) ? ['router_publication']
    : /akun|harga|voucher|caption/.test(text) ? ['rewards_create','rewards_sell']
    : /reminder/.test(text) ? ['reminder_create'] : undefined;
  const { pendingStore, userId } = context;
  const row = pendingStore.resolve(userId, replyId, kinds);
  if (!row) return replyId ? 'Draft yang dibalas tidak aktif atau tidak cocok. Balas pesan konfirmasi yang masih aktif.' : null;
  if (row.ambiguous) return 'Ada beberapa draft aktif. Gunakan Reply pada draft yang ingin diubah.';
  const { kind, payload: p } = row;
  const scoped = { ...context, pendingStore: { ...pendingStore, create: data => pendingStore.create({ ...data, replacesId: row.id }) } };
  try {
    if (/\b(besok|lusa|hari ini|tanggal|jangan|bukan|kecuali)\b/.test(text) || (text.match(/\b(jam|pukul)\b/g) || []).length > 1) return unclear;
    if (clock && (/\b(?:atau|wita|wit|utc|sebelum|setelah|mundur|maju)\b/.test(text) ||
        /(?:jam|pukul)\s*\d{1,2}[.:]\d(?!\d)/.test(text) ||
        (clock[2] == null && !clock[3] && Number(clock[1]) <= 12))) return unclear;
    if (kind === 'reminder_create' && clock && !clockOnly) {
      const remainder = text.replace(clock[0], ' ').replace(/\b(?:tolong|coba|revisi|yang|tadi|ubah|ganti|koreksi|jadi|ke|jamnya|waktu|waktunya|reminder|remindernya|draft|aja|saja|ya|wib)\b/g,'');
      if (/[^\s.!]/.test(remainder)) return unclear;
    }
    const minutes = clock ? clockMinutes(...clock.slice(1)) : null;
    let summaryText;
    if (kind === 'add_expenses') {
      const amount = /(?:jadi|ke|nominal(?:nya)?)\s+(?:rp\s*)?(\d{1,3}(?:\.\d{3})+|\d+)\s*(ribu|rb|k)?(?:\s+aja)?$/i.exec(text);
      if (!amount || p.items.length !== 1) return unclear;
      const nilai = Number(amount[1].replaceAll('.', '')) * (amount[2] ? 1000 : 1);
      if (!Number.isSafeInteger(nilai) || nilai <= 0) return unclear;
      p.items[0].nilai = nilai;
      await executeTool('money_propose_add_expenses', p, scoped);
      context.pendingAction = scoped.pendingAction;
      return context.pendingAction?.summaryText || unclear;
    } else if (kind === 'routine_create') {
      if (!changeRoutine(p, text, minutes)) return unclear;
      summaryText = routineSummary(p);
    } else if (kind === 'router_publication') {
      if (minutes == null && !metrics) return unclear;
      if (minutes != null) p.dueAt = new Date(at(p.dueAt, minutes)).toISOString();
      if (Date.parse(p.dueAt) <= Date.now()) return unclear;
      if (metrics) {
        p.fields = fields;
        p.template = makeRouterTemplate(fields, p.template.match(/𓆝 (.+) ♡/)?.[1], p.template.match(/୨ৎ (.+) 🕊/)?.[1]);
      }
      summaryText = reportSummary(p);
    } else if (kind === 'reminder_create' && minutes != null) {
      p.dueAt = new Date(at(p.dueAt, minutes)).toISOString();
      if (p.channelId && p.channelId !== context.channelId) return unclear;
      const result = await executeTool('save_reminder', p, scoped);
      context.pendingAction = scoped.pendingAction;
      return context.pendingAction ? result : unclear;
    } else if (['rewards_create','rewards_sell'].includes(kind)) {
      const alias = /\bakun(?:nya)?\s+(?:(?:ke|jadi)\s+)?([\w.-]+)\s*$/i.exec(input);
      const price = /(?:usd\s*|\$)(\d+(?:[.,]\d{1,2})?)\s*$/i.exec(input);
      if (alias && kind === 'rewards_create') p.accountAlias = alias[1];
      else if (price && kind === 'rewards_sell') {
        p.priceUsd = Number(price[1].replace(',', '.'));
        p.amountIdr = Math.round(p.priceUsd * p.fxRate);
        if (!Number.isSafeInteger(p.amountIdr) || p.amountIdr <= 0) return unclear;
      } else if (!/caption/.test(text)) return unclear;
      delete p.channelPreview;
      const result = await propose(scoped, kind, p);
      context.pendingAction = scoped.pendingAction;
      return result;
    } else return 'Jenis revisi ini belum didukung. Draft sebelumnya tetap aktif.';
    context.pendingAction = await scoped.pendingStore.create({ userId, kind, payload: p, summaryText });
    return summaryText;
  } catch { return unclear; }
}
