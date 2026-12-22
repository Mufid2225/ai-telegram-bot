import { randomBytes } from 'node:crypto';
import { tools, executeTool } from '../tools.js';
import { buildConfirmExtra } from '../utils/telegram.js';
import { safeText } from './chat-context.js';
import { redactSecrets } from '../utils/errors.js';

const reads = new Set(['get_current_time','calculate','money_get_summary','money_list_expenses',
  'money_list_targets','money_list_target_logs','money_check_surplus','money_get_income_overview',
  'money_get_usage','calendar_list_events','calendar_list_calendars','router_get_usage',
  'list_reminders','web_search','news_search','weather_forecast','exchange_rate']);
const icons = { queued:'○', running:'⏳', done:'✅', failed:'⚠️', draft:'✏️', clarify:'💬' };

export async function runPart(text, deps, created, timeout = 55000) {
  const allowed = new Set(reads);
  const wantsReminder = /\b(?:ingatkan|ingetin|(?:buat(?:kan|in)?\s+(?:draft\s+)?)?(?:reminder|pengingat))\b/i.test(text) && !/^(?:cek|lihat|tampilkan|berapa|apa)\b/i.test(text);
  if (wantsReminder) allowed.add('save_reminder');
  // Stage proposals in memory. Even a late tool call cannot create a second draft.
  const context = { ...deps, privateChat:true, channelId:'', pendingStore:{ create: async data => data } };
  const sources = new Set();
  let failed = false, expired = false;
  const options = {
    tools: tools.filter(t => allowed.has(t.function.name)), toolContext: context,
    deadlineMs: timeout, maxSteps: 6, maxAttempts: 1, timeoutMs: 18000, strict: true,
    executeTool: async (name,args) => {
      if (expired || !allowed.has(name) || context.pendingAction) {
        failed = true;
        throw Error('Tidak tersedia');
      }
      const result = await executeTool(name, args, context);
      if (/^(Error:|Unknown tool:)/i.test(result)) failed = true;
      if (!failed) sources.add(name);
      return result;
    },
  };
  let timer;
  try {
    const result = await Promise.race([
      deps.callAI([
        { role:'system', content:'Kerjakan satu tugas dalam bahasa Indonesia. Waktu permintaan ' + created + ' (konversi ke WIB). Gunakan tool untuk data aktual. Jangan mengarang. Hanya baca atau usulkan draft reminder pribadi. Tanyakan detail yang belum jelas. Jawab ringkas tanpa JSON.' },
        { role:'user', content:text },
      ], undefined, options),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error('timeout')), timeout); }),
    ]);
    if (failed || !result || /^(⚠️|⏳|Maaf, respon AI kosong|Error:)/.test(result)) throw Error('gagal');
    if (wantsReminder && !context.pendingAction) {
      return { clarify:true, result:'Draft belum dibuat. Kirim pesan baru dengan isi, tanggal, dan jam reminder.' };
    }
    if (!context.pendingAction) {
      if (/\b(?:tidak|belum|gagal|tak)\s+(?:dapat|berhasil|tersedia|bisa|mengakses|membaca|mengambil)|(?:data|layanan) (?:tidak|belum) tersedia/i.test(result)) throw Error('Sumber tidak tersedia');
      if (/\b(?:agenda|kalender|jadwal)\b/i.test(text) && !sources.has('calendar_list_events')) throw Error('Agenda belum diperiksa');
      if (/\b(?:pengeluaran|saldo|tabungan|keuangan|budget)\b/i.test(text) && ![...sources].some(name=>name.startsWith('money_'))) throw Error('Keuangan belum diperiksa');
    }
    return { result:redactSecrets(result).split('RAW_JSON:')[0].replace(/^([\s\S]{2950})[\s\S]+$/, '$1… (hasil dipersingkat)'), proposal:context.pendingAction };
  } finally { expired = true; clearTimeout(timer); }
}

function panel(id, steps) {
  const active = steps.some(s => ['queued','running'].includes(s.state));
  const buttons = [{ text:'📄 Detail', callback_data:'jobs:detail:'+id }];
  if (!active) {
    if (steps.some(s => s.state === 'failed')) buttons.push({text:'🔄 Ulangi yang gagal',callback_data:'jobs:retry:'+id});
    buttons.push({text:'Tutup',callback_data:'jobs:close:'+id});
  }
  const finished = steps.filter(s => ['draft','done'].includes(s.state)).length;
  const lines = steps.map(s => icons[s.state]+' '+s.text.slice(0,75)+(s.result ? '\n'+s.result.slice(0,280)+(s.result.length>280?'…':'') : ''));
  return ['📋 Tugas · '+finished+'/'+steps.length+' selesai'+(steps.some(s=>s.state==='clarify')?' · perlu detail':'')+'\n\n'+lines.join('\n\n'), {reply_markup:{inline_keyboard:[buttons]}}];
}

export function createChatJobs(bot, deps) {
  const { pool, userId, pendingStore } = deps;
  const uid = String(userId);
  const rows = () => pool.query('SELECT * FROM chat_jobs WHERE user_id=$1 AND created_at>$2 ORDER BY created_at',[uid,new Date(Date.now()-86400000).toISOString()]).rows;
  const save = (job,steps) => pool.query('UPDATE chat_jobs SET steps=$1 WHERE id=$2 AND user_id=$3',[JSON.stringify(steps),job.id,uid]);
  // A persisted dirty flag survives a crash between saving progress and editing Telegram.
  async function render(job, steps) {
    const snapshot = JSON.stringify(steps);
    const params = [job.id, snapshot];
    const unchanged = 'job_id=$1 AND EXISTS (SELECT 1 FROM chat_jobs WHERE id=$1 AND steps=$2)';
    try {
      await bot.telegram.editMessageText(uid,job.message_id,undefined,...panel(job.id,steps));
    } catch (error) {
      const reason = error?.response?.description || error?.message || '';
      if (!/message is not modified|message to edit not found/i.test(reason)) {
        const delay = Math.max(5, Number(error?.response?.parameters?.retry_after) || 0);
        pool.query('UPDATE job_panel_updates SET attempts=attempts+1,retry_at=$3 WHERE '+unchanged,
          [...params,Date.now()+delay*1000]);
        return;
      }
    }
    pool.query('DELETE FROM job_panel_updates WHERE '+unchanged,params);
  }
  function recover() {
    pool.query('DELETE FROM chat_jobs WHERE created_at<$1',[new Date(Date.now()-86400000).toISOString()]);
    for (const job of rows()) {
      const steps = JSON.parse(job.steps);
      if (!steps.some(s=>s.state==='running')) continue;
      for (const s of steps) if (s.state==='running') s.state='failed';
      save(job,steps);
    }
  }
  async function enqueue(ctx,parts) {
    if (parts.some(text=>!safeText(text))) return false;
    pool.query('DELETE FROM chat_jobs WHERE created_at<$1',[new Date(Date.now()-86400000).toISOString()]);
    const id = randomBytes(6).toString('hex');
    const steps = parts.map(text=>({text:redactSecrets(text),state:'queued'}));
    const sent = await ctx.reply(...panel(id,steps));
    pool.query('INSERT INTO chat_jobs VALUES ($1,$2,$3,$4,$5)',[id,uid,sent.message_id,JSON.stringify(steps),new Date().toISOString()]);
    return true;
  }
  async function tick() {
    const pending = pool.query(`SELECT j.* FROM chat_jobs j JOIN job_panel_updates p ON j.id=p.job_id
      WHERE j.user_id=$1 AND p.retry_at<=$2 AND p.attempts<5 ORDER BY p.retry_at LIMIT 1`, [uid,Date.now()]).rows[0];
    if (pending) await render(pending,JSON.parse(pending.steps));
    for (const job of rows()) {
      const steps = JSON.parse(job.steps);
      const step = steps.find(s=>s.state==='queued');
      if (!step || steps.some(s=>s.state==='running')) continue;
      step.state='running';
      save(job,steps);
      await render(job,steps);
      try {
        const { result, proposal, clarify } = await runPart(step.text,deps,job.created_at);
        if (proposal) {
          const draft = await pendingStore.create({ ...proposal, onCreated(id) {
            step.draftId=id;
            step.state="draft";
            step.result="Buka Detail untuk melihat draft.";
            save(job,steps);
          } });
          step.state='draft';
          step.result='Draft pribadi menunggu konfirmasi. Buka Detail jika tombol belum muncul.';
          step.draftId=draft.id;
          save(job,steps);
          try {
            const sent = await bot.telegram.sendMessage(uid,draft.summaryText,buildConfirmExtra(draft));
            pendingStore.bindMessage(draft.id,uid,sent.message_id);
          } catch { /* Detail can reopen the same draft. */ }
        } else {
          step.state=clarify ? 'clarify' : 'done';
          step.result=result;
          deps.repository?.saveConversation({userId:uid, role:'assistant',content:'Hasil tugas · '+step.text.slice(0,120)+'\n'+result});
        }
      } catch { step.state='failed'; step.result='Belum berhasil. Coba ulangi bagian ini.'; }
      save(job,steps);
      await render(job,steps);
      return;
    }
  }
  bot.action(/^jobs:(retry|close|detail):([a-f0-9]+)$/,async ctx=>{
    const [,action,id] = ctx.match;
    const job = rows().find(j=>j.id===id && j.message_id===ctx.callbackQuery.message.message_id);
    if (String(ctx.from.id)!==uid || !job) return ctx.answerCbQuery('Tugas tidak tersedia.');
    const steps = JSON.parse(job.steps);
    if (action!=='detail' && steps.some(s=>['queued','running'].includes(s.state))) return ctx.answerCbQuery('Masih diproses.');
    if (action==='retry') {
      for (const s of steps) if (s.state==='failed') { s.state='queued'; delete s.result; }
      save(job,steps);
    }
    await ctx.answerCbQuery();
    if (action==='close') return ctx.deleteMessage();
    if (action==='retry') return;
    for (const step of steps) {
      if (step.draftId) {
        const draft = await pendingStore.getById(step.draftId,uid);
        if (draft?.status==='pending' && Date.parse(draft.expires_at)>Date.now()) {
          await ctx.reply(draft.summary_text,buildConfirmExtra(draft));
        } else await ctx.reply('Draft sudah tidak aktif.');
      } else await ctx.reply(icons[step.state]+' '+step.text.slice(0,200)+'\n'+(step.result || (step.state==='failed'?'Belum berhasil.':'Sedang diproses.')));
    }
  });
  return { enqueue, tick, recover };
}
