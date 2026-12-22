import { safeText, compact } from './services/chat-context.js';
import { createChatJobs } from './services/chat-jobs.js';
import { startPoller } from './utils/poller.js';
import { logFailure } from './utils/diagnostics.js';
import http from "http";
import https from "https";
import { Telegraf } from "telegraf";
import { loadConfig } from "./config.js";
import pool, { cleanupConversations } from "./database.js";
import { createRepository } from "./repository.js";
import { createAIService } from "./services/ai.js";
import { createSheetsService } from "./services/sheets.js";
import { createCalendarService } from "./services/calendar.js";
import { createPendingActionsStore } from "./services/pending.js";
import { createWorkspaceStore } from "./services/workspace.js";
import { createTrelloService } from "./services/trello.js";
import { createNotionService } from "./services/notion.js";
import { createSuperhumanService } from "./services/superhuman.js";
import { createKBService } from "./services/kb.js";
import { createReminderStore, startReminderPoller } from "./services/reminder.js";
import { createInputRequestStore } from "./services/inputRequest.js";
import { registerTaskHandlers } from "./handlers/tasks.js";
import { registerMarketHandlers } from "./handlers/market.js";
import { registerMoneyHandlers } from "./handlers/money.js";
import { registerActionHandlers } from "./handlers/actions.js";
import { registerMenuHandlers, BOT_COMMANDS } from "./handlers/menu.js";
import { registerInfoInputGuard } from "./handlers/info-menu.js";
import { registerFileHandlers } from "./handlers/files.js";
import { registerMessageHandlers } from "./handlers/messages.js";
import { routerStatus } from "./handlers/router-menu.js";
import { registerChannelHandlers } from "./handlers/channel.js";
import { registerReminderHandlers } from "./handlers/reminder.js";
import { registerVoucherChannelHandlers } from "./handlers/voucher-channel.js";
import { registerRoutineHandlers } from "./handlers/routine.js";
import { createRoutineStore, startRoutinePoller, generateRoutinePoetry } from "./services/routine.js";
import { routineSticker } from "./services/routine-media.js";
import { uploadRoutineSticker } from "./services/telegram-photo.js";
import { syncBotCommands } from "./services/commands-sync.js";
import { registerRouterPublicationHandlers } from "./handlers/router-publication.js";
import { registerVoucherInventoryHandlers } from "./handlers/voucher-inventory.js";
import { createRouterPublicationStore, startRouterPublicationPoller } from "./services/router-publication.js";
import { registerSummaryStatusHandlers } from "./handlers/summary-status.js";
import { registerActivityHistoryHandlers } from "./handlers/activity-history.js";
import { createActivityHistoryStore } from "./services/activity-history.js";
import { registerNotificationHandlers } from "./handlers/notifications.js";
import { recoverNotifications, startNotificationPoller } from "./services/notifications.js";

const config = loadConfig();

const months = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const today = new Date();
const dateStr = `${today.getDate()} ${months[today.getMonth()]} ${today.getFullYear()}`;
const bot = new Telegraf(config.botToken, {
  telegram: { agent: new https.Agent({ keepAlive: false, family: 4 }) },
  handlerTimeout: 180000,
});
bot.catch(async (error, ctx) => {
  logFailure('telegram.handler', error);
  await ctx.reply('Permintaan belum selesai. Periksa status tindakan sebelum mencoba lagi.').catch(() => {});
});
const repository = createRepository(pool);
const callAI = createAIService(config);
const sheetsService = createSheetsService(config);
const calendarService = createCalendarService(config);
const activityHistoryStore = createActivityHistoryStore(pool);
const pendingStore = createPendingActionsStore(pool, activityHistoryStore);
const routineStore = createRoutineStore(pool, activityHistoryStore);
const routerPublicationStore = createRouterPublicationStore(pool, activityHistoryStore);
const workspaceStore = createWorkspaceStore(pool);
const trelloService = createTrelloService(config);
const notionService = createNotionService(config);
const superhumanService = createSuperhumanService(config);
const kbService = createKBService(config);
const reminderStore = createReminderStore(pool);
const inputStore = createInputRequestStore(pool);
const activityHistoryBackfillFailures = [];

bot.use(async (ctx, next) => {
  if (String(ctx.from?.id) !== config.allowedUserId) {
    console.warn('Akses Telegram ditolak.');
    return;
  }
  if (ctx.chat?.type !== 'private') return;
  let draftKind;
  const reply = ctx.reply.bind(ctx);
  ctx.reply = async (text, extra) => {
    const sent = await reply(text, extra);
    const cancel = extra?.reply_markup?.inline_keyboard?.flat().find(b => /^(money|action|routine|routerpub|reminder):cancel:[a-f0-9]{8}$/.test(b.callback_data));
    if (cancel) {
      const id = cancel.callback_data.split(':')[2];
      pendingStore.bindMessage(id, ctx.from.id, sent.message_id);
      draftKind = pendingStore.active(ctx.from.id).find(d => d.id === id)?.kind;
    }
    return sent;
  };
  const command = ctx.message?.text?.match(/^\/(routine|routinestatus|9router|9routerstatus|rewards|catat|target|remind|voucher|voucherstatus|calendar|keuangan|pengeluaran|cari|saham|ekonomi|tugas|catatan|hapus|update|channel|riwayat|notifikasi|summarystatus)\b/i);
  const result = await next();
  if (command) {
    const topic = command[1].toLowerCase();
    const content = (['rewards','voucher','hapus','update'].includes(topic) ? '' : safeText(ctx.message.text)) || 'Topik perintah /' + topic;
    repository.saveConversation({userId:String(ctx.from.id),role:'user',content});
    if (draftKind) repository.saveConversation({userId:String(ctx.from.id),role:'assistant',content:'Draft menunggu konfirmasi · '+draftKind});
  }
  return result;
});

// Guard state input info: command apa pun membatalkan prompt yang sedang hidup.
registerInfoInputGuard(bot, inputStore);

const workspaceDeps = { workspaceStore, trelloService, notionService, superhumanService, kbService, calendarService };
registerTaskHandlers(bot, { pool, reminderStore });
registerMarketHandlers(bot, { pool, config, callAI, dateStr });
registerMoneyHandlers(bot, { config, callAI, pool, sheetsService, pendingStore, reminderStore, dateStr });
registerVoucherChannelHandlers(bot, { allowedUserId: config.allowedUserId, pendingStore, sheetsService });
registerVoucherInventoryHandlers(bot, { allowedUserId: config.allowedUserId, channelId: process.env.CHANNEL_ID, pendingStore, sheetsService, callAI });
registerActionHandlers(bot, { config, pendingStore, trelloService, notionService, superhumanService, calendarService });
registerMenuHandlers(bot, { config, pool, sheetsService, reminderStore, inputStore, routerHealth: routerStatus, ...workspaceDeps });
registerChannelHandlers(bot, { allowedUserId: config.allowedUserId, channelId: process.env.CHANNEL_ID });
registerReminderHandlers(bot, { allowedUserId: config.allowedUserId, channelId: process.env.CHANNEL_ID, reminderStore, pendingStore });
registerRoutineHandlers(bot, { allowedUserId: config.allowedUserId, channelId: process.env.CHANNEL_ID, pendingStore, routineStore, callAI });
registerRouterPublicationHandlers(bot, { allowedUserId: config.allowedUserId, channelId: process.env.CHANNEL_ID, pendingStore, publicationStore: routerPublicationStore, callAI });
registerSummaryStatusHandlers(bot, { allowedUserId: config.allowedUserId, routineStore, publicationStore: routerPublicationStore });
registerActivityHistoryHandlers(bot, { allowedUserId: config.allowedUserId, historyStore: activityHistoryStore, backfillFailures: activityHistoryBackfillFailures });
registerNotificationHandlers(bot, { allowedUserId: config.allowedUserId, pool });
registerFileHandlers(bot, { callAI, repository, pool, sheetsService, pendingStore, reminderStore, ...workspaceDeps, dateStr });
const jobs = createChatJobs(bot, { pool, repository, userId:config.allowedUserId, callAI, sheetsService, reminderStore, pendingStore, ...workspaceDeps });
registerMessageHandlers(bot, { jobs, pool, callAI, repository, sheetsService, pendingStore, reminderStore, inputStore, ...workspaceDeps, dateStr });

let reminderPoller;

process.on("unhandledRejection", (error) => logFailure('unhandledRejection', error));
process.once('uncaughtException', error => {
  logFailure('uncaughtException', error);
  void shutdown('uncaughtException', 1).catch(() => process.exit(1));
});

let ready = false;
let routinePoller;
let routerPublicationPoller;
let notificationPoller, jobPoller, compactPoller;
const server = http.createServer((request, response) => {
  response.writeHead(ready ? 200 : 503);
  response.end(ready ? "OK" : "STARTING");
});

let stopping = false;
async function shutdown(signal, code = 0) {
  if (stopping) return;
  stopping = true;
  ready = false;
  const draining = [reminderPoller, routinePoller, routerPublicationPoller, notificationPoller, jobPoller, compactPoller]
    .map(worker => worker?.stop());
  try {
    bot.stop(signal);
  } catch {}
  const deadline = setTimeout(() => process.exit(1), 30000);
  deadline.unref();
  await Promise.allSettled(draining);
  if (server.listening) {
    await new Promise((resolve) => server.close(resolve));
  }
  pool.end();
  process.exit(code);
}

for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => shutdown(signal));

try {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, resolve);
  });
  cleanupConversations(config.retentionDays);
  recoverNotifications(pool, config.allowedUserId);
  await pendingStore.recoverInterruptedVouchers();
  routineStore.recover();
  routerPublicationStore.recover();
  try { activityHistoryBackfillFailures.push(...(await activityHistoryStore.backfillLegacy()).failedCategories); }
  catch { activityHistoryBackfillFailures.push('Voucher', 'Routine', '9Router'); }
  await syncBotCommands(bot.telegram, BOT_COMMANDS, config.allowedUserId);
  await bot.launch(() => {
    if (stopping) return;
    reminderPoller = startReminderPoller({
      pool, channelId: process.env.CHANNEL_ID,
      sendMessage: (id, text) => bot.telegram.sendMessage(id, text),
    });
    compactPoller = startPoller("chat-compact", 300000, () => compact(pool, config.allowedUserId, callAI));
    jobs.recover();
    jobPoller = startPoller("chat-jobs", 1500, jobs.tick);
    ready = true;
    routinePoller = startRoutinePoller({
      store: routineStore,
      channelId: process.env.CHANNEL_ID,
      generatePoetry: () => generateRoutinePoetry(callAI),
      sendMessage: (id, text) => bot.telegram.sendMessage(id, text),
      sendSticker: async (id, kind, expectedHash) => {
        let sticker;
        try {
          sticker = await routineSticker(kind);
          if (!expectedHash || sticker.hash !== expectedHash) throw new Error('Sticker berubah.');
        } catch {
          const error = new Error('Sticker tidak tersedia atau berubah.');
          error.code = 'ROUTINE_ASSET_CHANGED';
          throw error;
        }
        await uploadRoutineSticker(bot.telegram, id, sticker.bytes);
      },
    });
    routerPublicationPoller = startRouterPublicationPoller({
      store: routerPublicationStore,
      channelId: process.env.CHANNEL_ID,
      sendMessage: (id, text) => bot.telegram.sendMessage(id, text),
    });
    notificationPoller = startNotificationPoller({
      pool, allowedUserId: config.allowedUserId,
      sendMessage: (id, text, extra) => bot.telegram.sendMessage(id, text, extra),
    });
    console.log(`Bot berjalan; health check port ${config.port}`);
  });
} catch (error) {
  logFailure('startup', error);
  await shutdown("launch failure", 1);
}
