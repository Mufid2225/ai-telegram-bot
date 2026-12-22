import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../src/database.js';
import { createPendingActionsStore } from '../src/services/pending.js';

function setup(t) {
  const db = createDatabase(':memory:', { quiet: true });
  t.after(() => db.end());
  const store = createPendingActionsStore(db);
  const create = (kind, payload = {}, replacesId) => store.create({ userId: '1', kind, payload, replacesId, summaryText: 'draft' });
  return { db, store, create };
}

test('drafts coexist, Reply takes priority and a stale revision cannot supersede another draft', async t => {
  const { store, create } = setup(t);
  const a = await create('routine_create');
  const b = await create('reminder_create');
  const c = await create('reminder_create');
  assert.equal((await store.getById(a.id, '1')).status, 'pending');
  store.bindMessage(b.id, '1', 123);
  assert.equal(store.resolve('1', 123).id, b.id);
  assert.equal(store.resolve('2', 123), null);
  assert.equal(store.resolve('1', null, ['reminder_create']).ambiguous, true);
  await create('reminder_create', {}, b.id);
  assert.equal(store.resolve('1', 123), null);
  await assert.rejects(create('reminder_create', {}, b.id));
  assert.equal((await store.getById(c.id, '1')).status, 'pending');
});

import { reviseDraft } from '../src/handlers/revise.js';
import { makeRouterTemplate } from '../src/services/router-publication.js';

test('ordinary chat revises a report twice without losing the schedule', async t => {
  const { store, create } = setup(t);
  const fields = ['requests','cost','model'];
  await create('router_publication', { dueAt:'2099-01-01T06:00:00Z', fields, template:makeRouterTemplate(fields,'langit cerah','sampai jumpa') });
  const ctx = { userId:'1', pendingStore:store };
  assert.match(await reviseDraft('ganti jadi jam 3 sore', null, ctx), /15:00/);
  await reviseDraft('request sama cost aja', null, ctx);
  assert.deepEqual(ctx.pendingAction.payload.fields,['requests','cost']);
  assert.equal(ctx.pendingAction.payload.dueAt,'2099-01-01T08:00:00.000Z');
  assert.doesNotMatch(ctx.pendingAction.payload.template,/model/);
});

test('routine edits keep the channel and enforce spacing', async t => {
  const { store, create } = setup(t);
  await create('routine_create', { start:'2099-01-01T00:00:00Z', end:'2099-01-01T13:00:00Z', poetryTimes:[], channelId:'test' });
  const ctx = { userId:'1', pendingStore:store };
  await reviseDraft('tambahin dua pesan puitis dong', null, ctx);
  assert.equal(ctx.pendingAction.payload.poetryTimes.length,2);
  await reviseDraft('tutupnya jam 10 malam aja', null, ctx);
  assert.equal(ctx.pendingAction.payload.end,'2099-01-01T15:00:00.000Z');
  assert.equal(ctx.pendingAction.payload.channelId,'test');
  assert.match(await reviseDraft('puisi yang kedua jam 7 pagi', null, ctx),/belum jelas/);
});

import { planTasks } from '../src/services/task-plan.js';

test('mixed request keeps the month comparison together', () => {
  const tasks = planTasks('bandingkan pengeluaran bulan ini dan bulan lalu, cek progres tabungan, kalender besok dan buat reminder bayar internet tanggal 25');
  assert.equal(tasks.length,4);
  assert.match(tasks[0],/bulan lalu/);
  assert.deepEqual(planTasks('cek agenda dan kalau kosong buat reminder'),[]);
});

import { createChatJobs, runPart } from '../src/services/chat-jobs.js';

test('failed jobs retry separately, a reminder draft is never replayed', async t => {
  const { db, store } = setup(t);
  let callback, calls = 0;
  const bot = { action(_, fn) { callback=fn; }, telegram: {
    async editMessageText(){}, async sendMessage(){ throw Error('unknown'); }
  }};
  const jobs = createChatJobs(bot, {pool:db, userId:'1', pendingStore:store, reminderStore:{}, calendarService:{listEvents:async()=>[]},
    async callAI(_,__,opts) {
      calls++;
      if (calls===1) throw Error('timeout');
      if (calls===2) return opts.executeTool('save_reminder',{message:'internet',dueAt:'2099-01-01T12:00:00Z'});
      return opts.executeTool('calendar_list_events',{});
    }
  });
  await jobs.enqueue({reply:async()=>({message_id:123})},['cek agenda','buat reminder']);
  await jobs.tick();
  await jobs.tick();
  const job = () => db.query('SELECT * FROM chat_jobs').rows[0];
  assert.deepEqual(JSON.parse(job().steps).map(s=>s.state),['failed','draft']);
  await callback({from:{id:1},callbackQuery:{message:{message_id:123}},match:['','retry',job().id],answerCbQuery:async()=>{}});
  jobs.recover();
  await jobs.tick();
  assert.deepEqual(JSON.parse(job().steps).map(s=>s.state),['done','draft']);
  assert.equal(store.active('1').length,1);
  assert.equal(calls,3);
});

test('late subtask blocked, forbidden tools unavailable', async () => {
  await assert.rejects(runPart('cek agenda',{callAI:()=>new Promise(()=>{})},'',5), /timeout/);
  await assert.rejects(runPart('cek agenda',{callAI:(_,__,o)=>o.executeTool('delete_note',{})},''), /tersedia/);
});

import { compact, summaryFor, recent, estimateTokens, clipped } from '../src/services/chat-context.js';
import { createRepository } from '../src/repository.js';

test('compact excludes sensitive rows and never advances on invalid AI output', async t => {
  const { db } = setup(t);
  const repo = createRepository(db);
  for (let i=0; i<41; i++) repo.saveConversation({userId:'1',role:'user',content:i===2?'kode voucher RAHASIA':'agenda kerja '.repeat(60)});
  assert.equal(await compact(db,'1',async()=> 'invalid'),false);
  assert.equal(summaryFor(db,'1'),undefined);
  const before = JSON.stringify(recent(db,'1'));
  assert.ok(await compact(db,'1',async messages=>{
    assert.doesNotMatch(messages[1].content,/RAHASIA/);
    return '{"summary":"Tujuan agenda kerja"}';
  }));
  assert.equal(summaryFor(db,'1').through_id,24);
  assert.equal(summaryFor(db,'2'),undefined);
  assert.equal(JSON.stringify(recent(db,'1')),before);
  assert.ok(estimateTokens(clipped('🌙'.repeat(2000),750))<=750);
});

import { storeFact, getFacts } from '../src/memory.js';

test('facts update per user and sensitive facts are refused', async t=>{
  const {db} = setup(t);
  await storeFact('1','Tema','warna','merah','umum',db);
  await storeFact('1','tema','Warna','biru','umum',db);
  await storeFact('2','tema','warna','hijau','umum',db);
  assert.deepEqual((await getFacts('1','warna',db)).map(r=>r.value),['biru']);
  await assert.rejects(storeFact('1','akun','password','contoh','umum',db));
});

import { archived, safeText } from '../src/services/chat-context.js';

test('older snippets are ranked, bounded, isolated and exclude OCR and codes', t=>{
  const {db}=setup(t);
  const repo = createRepository(db);
  function add(content,userId='1'){repo.saveConversation({userId,role:'user',content});}
  add('agenda investasi mingguan');
  add('agenda investasi asing','2');
  for(let i=0;i<10;i++) add('agenda '+i);
  add('agenda kode voucher ABC');
  add('Hasil OCR: agenda');
  for(let i=0;i<16;i++) add('agenda terkini');
  const hits=archived(db,'1','agenda investasi');
  assert.equal(hits.length,5);
  assert.equal(hits[0].text,'agenda investasi mingguan');
  assert.doesNotMatch(JSON.stringify(hits),/terkini|asing|ABC|OCR/);
  assert.equal(safeText('Bearer dummy'),'');
});

import { createAIService } from '../src/services/ai.js';
import { tools } from '../src/tools.js';

test('Reply revises a single expense and leaves a sibling actionable', async t=>{
  const {store,create}=setup(t);
  const item={uraian:'Kopi',nilai:10000,kategori:'Makan',bank:'Cash',transaksi:'Cash',date:'2099-01-01'};
  const original=await create('add_expenses',{items:[item]});
  const other=await create('add_expenses',{items:[item]});
  store.bindMessage(original.id,'1',42);
  const ctx={userId:'1',pendingStore:store,sheetsService:{getContext:async()=>({banks:['Cash'],categories:['Makan']})}};
  await reviseDraft('ganti jadi Rp 15.000',42,ctx);
  assert.equal(ctx.pendingAction.payload.items[0].nilai,15000);
  assert.equal((await store.getById(other.id,'1')).status,'pending');
  assert.equal(await store.claimForExecution(original.id,'1'),null);
});

test('voucher revision rebuilds preview and keeps the private draft code masked',async t=>{
  const {store,create}=setup(t);
  const old=await create('rewards_create',{accountAlias:'A',code:'FAKE-EXAMPLE',channelPreview:{shown:true}});
  const ctx={userId:'1',pendingStore:store};
  const result=await reviseDraft('ubah akunnya jadi B',null,ctx);
  assert.doesNotMatch(result,/FAKE-EXAMPLE/);
  assert.equal(ctx.pendingAction.payload.accountAlias,'B');
  assert.equal(ctx.pendingAction.payload.channelPreview,undefined);
  assert.equal((await store.getById(old.id,'1')).status,'superseded');
});

test('task tool budget, capped history and actual usage reporting',async t=>{
  const {db}=setup(t);
  const repo=createRepository(db);
  const content='catatan agenda '.repeat(250);
  for(let i=0;i<20;i++) repo.saveConversation({userId:'1',role:'user',content});
  const history=recent(db,'1').reduce((n,m)=>n+estimateTokens(m.content),0);
  assert.ok(history<=3600);
  let small;
  await runPart('cek kalender',{calendarService:{listEvents:async()=>[]},callAI:async (_,__,opts)=>{
    small=estimateTokens(JSON.stringify(opts.tools));
    return opts.executeTool('calendar_list_events',{});
  }},'');
  const full=estimateTokens(JSON.stringify(tools));
  assert.ok(small<full);
  t.diagnostic(JSON.stringify({full,small,oldHistory:10*estimateTokens(content),history}));
  const usage=[];
  const ai=createAIService({},async()=>new Response(JSON.stringify({usage:{prompt_tokens:17},choices:[{message:{content:'ok'}}]})));
  await ai([{role:'user',content:'tes'}],undefined,{onUsage:r=>usage.push(r)});
  assert.equal(usage.at(-1).actual.prompt_tokens,17);
});

test('expired drafts are excluded and a failed replacement rolls back', async t=>{
  const {store,create}=setup(t);
  const a=await create('routine_create');
  await assert.rejects(store.create({userId:'1',kind:'routine_create',payload:{},summaryText:'x',replacesId:a.id,onCreated(){throw Error('failed');}}));
  await store.create({userId:'1',kind:'routine_create',payload:{},summaryText:'x',ttlHours:-1});
  assert.equal(store.resolve('1').id,a.id);
});

test('missing reminder details cannot be shown as a completed draft', async ()=>{
  const result=await runPart('buat reminder bayar internet',{callAI:async()=> 'Jam berapa?'},'');
  assert.equal(result.clarify,true);
  assert.equal(result.proposal,undefined);
  assert.match(result.result,/belum dibuat/);
});

test('numbered instructions split without breaking decimals or a comparison',()=>{
  assert.deepEqual(planTasks('1. cek saldo\n2. bandingkan pengeluaran bulan ini dan bulan lalu\n3. buat reminder jam 15.30'),[
    'cek saldo','bandingkan pengeluaran bulan ini dan bulan lalu','buat reminder jam 15.30'
  ]);
  assert.deepEqual(planTasks('cek kalender dan hapus reminder'),[]);
});

import { deleteFacts } from '../src/memory.js';
import { conversationContext } from '../src/services/chat-context.js';

test('a new reminder in Reply cannot replace the original, explicit time edits can', async t=>{
  const {store,create}=setup(t);
  const original=await create('reminder_create',{message:'bayar internet',dueAt:'2099-01-01T05:00:00Z'});
  store.bindMessage(original.id,'1',17);
  const ctx={userId:'1',pendingStore:store,privateChat:true,reminderStore:{}};
  assert.equal(await reviseDraft('ingatkan aku beli susu jam 3 sore',17,ctx),null);
  assert.match(await reviseDraft('ubah jadi jam 9:5 pagi',17,ctx),/belum jelas/);
  assert.match(await reviseDraft('ubah jadi beli susu jam 3 sore',17,ctx),/belum jelas/);
  assert.equal(store.resolve('1',17).id,original.id);
  await reviseDraft('ganti jadi jam 3 sore',17,ctx);
  assert.equal(ctx.pendingAction.payload.message,'bayar internet');
  assert.equal(ctx.pendingAction.payload.dueAt,'2099-01-01T08:00:00.000Z');
});

test('private inputs and generated summaries are both filtered',async t=>{
  const {db}=setup(t);
  const repo=createRepository(db);
  for(const content of ['sandi saya apel','nomor telepon 0812 3456 7890','san\u200bdi saya apel',...Array(40).fill('agenda '.repeat(240))]){
    repo.saveConversation({userId:'1',role:'user',content});
  }
  let called=false;
  assert.equal(await compact(db,'1',async messages=>{
    called=true;
    assert.doesNotMatch(messages[1].content,/apel|0812/);
    return '{"summary":"sandi saya apel"}';
  }),false);
  assert.ok(called);
  assert.equal(summaryFor(db,'1'),undefined);
});

test('forget excludes old context and invalidates even a pending summary, scoped to one user',async t=>{
  const {db}=setup(t);
  const repo=createRepository(db);
  await storeFact('1','tema','warna','biru','umum',db);
  for(const userId of ['1','2']) repo.saveConversation({userId,role:'user',content:'warna favoritku biru'});
  for(let i=0;i<40;i++)repo.saveConversation({userId:'1',role:'user',content:'agenda '.repeat(240)});
  repo.saveConversation({userId:'1',role:'user',content:'warna biru'});
  db.query("INSERT INTO chat_summary VALUES ('1',0,'warna biru','2026-01-01')");
  assert.equal(await compact(db,'1',async()=>{
    await deleteFacts('1','tema','warna',db);
    return '{"summary":"warna biru"}';
  }),false);
  assert.equal(summaryFor(db,'1'),undefined);
  assert.deepEqual(await getFacts('1','warna',db),[]);
  assert.doesNotMatch(JSON.stringify(conversationContext(db,'1','warna')),/biru/);
  assert.match(JSON.stringify(recent(db,'2')),/biru/);
});

test('comparisons and dependent steps retain their source context',()=>{
  const compare='bandingkan pengeluaran bulan ini dan pengeluaran bulan lalu';
  assert.deepEqual(planTasks(compare),[]);
  assert.deepEqual(planTasks(compare+', cek agenda'),[compare,'cek agenda']);
  assert.deepEqual(planTasks('cek agenda besok, lalu ingatkan aku satu jam sebelumnya'),[]);
});

test('unavailable or unverified source is not success',async()=>{
  for(const answer of ['Maaf, data belum tersedia.','Saldo hari ini cukup.']){
    await assert.rejects(runPart('cek saldo',{callAI:async()=>answer},''));
  }
});

test('a slow tool prevents a second invocation beyond the deadline',async()=>{
  let calls=0;
  const tool_calls=['a','b'].map(id=>({id,function:{name:'slow',arguments:'{}'}}));
  const ai=createAIService({},async()=>new Response(JSON.stringify({choices:[{message:{tool_calls}}]})));
  const reply=await ai([],undefined,{tools:[{}],deadlineMs:100,executeTool:async()=>{
    calls++;
    await new Promise(resolve=>setTimeout(resolve,120));
    return 'ok';
  }});
  assert.equal(calls,1);
  assert.match(reply,/Batas waktu/);
});

test('failed final edit is retried after restart without rerunning the task',async t=>{
  const {db}=setup(t);
  let calls=0, edits=0;
  const bot={action(){},telegram:{async editMessageText(){
    edits++;
    if(edits===2) throw Error('timeout');
  }}};
  const deps={pool:db,userId:'1',callAI:async()=>{calls++;return 'empat';}};
  const first=createChatJobs(bot,deps);
  await first.enqueue({reply:async()=>({message_id:3})},['hitung dua tambah dua']);
  await first.tick();
  assert.equal(db.query('SELECT attempts FROM job_panel_updates').rows[0].attempts,1);
  db.query('UPDATE job_panel_updates SET retry_at=0');
  const restarted=createChatJobs(bot,deps);
  restarted.recover();
  await restarted.tick();
  assert.equal(calls,1);
  assert.equal(edits,3);
  assert.equal(db.query('SELECT * FROM job_panel_updates').rowCount,0);
});

test('long recent rows do not trigger compaction of one old line or hide displaced context',async t=>{
  const {db}=setup(t);
  const repo=createRepository(db);
  for(let i=0;i<17;i++)repo.saveConversation({userId:'1',role:'user',content:(i===5?'kompas ':'')+'agenda '.repeat(400)});
  assert.equal(recent(db,'1').length,4);
  assert.match(JSON.stringify(archived(db,'1','kompas')),/kompas/);
  assert.equal(await compact(db,'1',()=>assert.fail('premature compact')),false);
});

import { handleTargetCommand } from '../src/handlers/money.js';

test('slash target receives the same older references and recent turns as chat', async t=>{
  const {db}=setup(t);
  const repo=createRepository(db);
  repo.saveConversation({userId:'1',role:'user',content:'tabungan kompas'});
  for(let i=0;i<16;i++) repo.saveConversation({userId:'1',role:'assistant',content:'diskusi '+i});
  db.query("INSERT INTO chat_summary VALUES ('1',1,'rencana pendakian','2026-01-01')");
  const ctx={from:{id:1},message:{text:'/target cek kompas'},reply:async()=>{},chat:{id:1},telegram:{sendChatAction:async()=>{}}};
  let captured;
  await handleTargetCommand({ctx,pool:db,callAI:async messages=>{captured=messages;return 'ok';}});
  assert.deepEqual(captured.slice(1,-1),conversationContext(db,'1','cek kompas'));
  assert.match(captured[1].content,/rencana pendakian/);
  assert.match(captured[1].content,/tabungan kompas/);
  assert.equal(captured.at(-1).content,'cek kompas');
});
