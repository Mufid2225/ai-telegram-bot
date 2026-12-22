import { conversationContext } from '../services/chat-context.js';
import { logFailure } from '../utils/diagnostics.js';
import {
  normalizeMonthName,
  formatSummaryText,
  formatExpensesList,
  formatTargetsList,
  executeConfirmedAction,
} from "../services/money.js";
import { getFinanceChartImage } from "../services/chart.js";
import { tools, executeTool } from "../tools.js";
import { formatFriendlyError } from "../utils/errors.js";
import { buildSystemPrompt } from "../utils/soul.js";
import { runWithTyping } from "../utils/telegram.js";
import { runPendingConfirmation } from "./actions.js";

const MONEY_TOOL_NAMES = new Set([
  "rewards_help",
  "rewards_accounts_list",
  "rewards_propose_add_account",
  "rewards_propose_update_account",
  "get_current_time",
  "calculate",
  "money_get_options",
  "money_get_summary",
  "money_list_expenses",
  "money_propose_add_expenses",
  "money_propose_update_expense",
  "money_propose_delete_expense",
  "money_propose_upsert_income",
  "money_list_targets",
  "money_list_target_logs",
  "money_check_surplus",
  "money_propose_create_target",
  "money_propose_add_target_deposit",
  "money_propose_update_target",
  "money_propose_delete_target_log",
  "money_get_income_overview",
  "money_propose_update_allocations",
  "money_get_usage",
  "rewards_list",
  "rewards_help",
  "rewards_summary",
  "rewards_propose_create",
  "rewards_propose_sell",
  "rewards_propose_payment",
]);

const moneyTools = tools.filter((t) => MONEY_TOOL_NAMES.has(t.function.name));
const rewardsTools = moneyTools.filter(({ function: fn }) => fn.name.startsWith('rewards_') || ['get_current_time', 'calculate'].includes(fn.name));

export async function handleMoneyCallback({
  ctx,
  actionType,
  actionId,
  allowedUserId,
  pendingStore,
  sheetsService,
  stepMs = 100,
  finishDelayMs = 0,
}) {
  return runPendingConfirmation({
    ctx,
    actionType,
    actionId,
    allowedUserId,
    pendingStore,
    progressText: "Menyimpan ke Google Sheets...",
    executeAction: (claimed) => executeConfirmedAction(claimed, sheetsService),
    stepMs,
    finishDelayMs,
  });
}

function parseMonthYearArgs(text) {
  const parts = String(text ?? "").trim().split(/\s+/).slice(1);
  let monthArg;
  let yearArg;
  for (const part of parts) {
    if (/^\d{4}$/.test(part)) yearArg = Number(part);
    else if (!monthArg) monthArg = part;
  }
  return {
    month: normalizeMonthName(monthArg),
    year: yearArg || new Date().getFullYear(),
  };
}

export async function sendFinanceChart(ctx, chart, caption) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await ctx.telegram.sendChatAction(ctx.chat.id, "upload_photo");
      await ctx.replyWithPhoto({ source: chart, filename: "moneytracker.png" }, { caption });
      return true;
    } catch (error) {
      logFailure('keuangan.chart.' + (attempt + 1), error);
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  return false;
}

export async function handleTargetCommand({ ctx, callAI, pool, sheetsService, pendingStore, reminderStore, dateStr }) {
  const input = String(ctx.message?.text || "").replace(/^\/target(?:@\S+)?\s*/i, "").trim();
  if (!input) {
    return runWithTyping({
      ctx,
      task: () => sheetsService.listTargets(),
      formatText: (res) =>
        `${formatTargetsList(res?.targets || [])}\n\n` +
        `Tips: /target beli SSD 1.5jt • /target nabung SSD 300rb • atau chat "cek sisa uang bulan kemarin"`,
      onError: (error) => {
        logFailure('/target', error);
        return formatFriendlyError(error, "membaca daftar target tabungan");
      },
    });
  }

  const toolContext = { userId: String(ctx.from.id), pool, sheetsService, pendingStore, reminderStore };
  return runWithTyping({
    ctx,
    task: () => callAI(
      [
        {
          role: "system",
          content: buildSystemPrompt(
            `Mode: /target Tabungan MoneyTracker.\nHari ini: ${dateStr}.\n` +
            `Aturan:\n` +
            `- Panggil money_list_targets / money_list_target_logs / money_check_surplus terlebih dahulu sesuai kebutuhan user.\n` +
            `- Untuk menambah target baru, mencatat setoran, mengubah target, atau menghapus log setoran, WAJIB buat draft lewat money_propose_create_target / money_propose_add_target_deposit / money_propose_update_target / money_propose_delete_target_log.\n` +
            `- Jika user ingin mengalokasikan sisa uang bulan kemarin, panggil money_check_surplus dulu lalu sertakan sourcePeriod (YYYY-MM) dan catatan "Sisa uang bulan <Bulan>" saat membuat draft setoran.\n` +
            `- Jika target ambigu atau nominal belum jelas, tanyakan ramah tanpa membuat draft.`
          ),
        },
        ...conversationContext(pool, ctx.from.id, input),
        { role: "user", content: input },
      ],
      ctx,
      { tools: moneyTools, executeTool, toolContext }
    ),
    getPendingAction: () => toolContext.pendingAction,
    onError: (error) => {
      logFailure('/target', error);
      return formatFriendlyError(error, "memproses /target");
    },
  });
}

export function registerMoneyHandlers(bot, { config, callAI, pool, sheetsService, pendingStore, reminderStore, dateStr }) {
  bot.command("rewards", async (ctx) => {
    const input = String(ctx.message?.text || "").replace(/^\/rewards(?:@\S+)?\s*/i, "").trim();
    const summaryOnly = !input || /^(?:(?:cek|lihat|tampilkan)\s+)?(?:ringkasan|summary|rekap)(?:\s+rewards)?[.!?]?$/i.test(input);
    const dateStr = new Date().toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'long' });
    const toolContext = { userId: String(ctx.from.id), pool, sheetsService, pendingStore, reminderStore, privateChat: ctx.chat?.type === "private", channelId: process.env.CHANNEL_ID, callAI };
    await runWithTyping({
      ctx,
      task: () => !summaryOnly
        ? callAI([
            { role: "system", content: buildSystemPrompt(
              `Mode: /rewards Microsoft Rewards. Hari ini: ${dateStr}. Jika ditanya kolom atau cara mengisi, gunakan rewards_help. Untuk progres poin gunakan rewards_accounts_list; semua akun naik 120 poin/hari, sedangkan target berbeda per akun. Tambah akun dengan rewards_propose_add_account dan update poin/target/catatan dengan rewards_propose_update_account. Untuk voucher gunakan rewards_list/rewards_summary. Semua perubahan wajib lewat rewards_propose_* untuk konfirmasi Simpan/Batal. Kode lengkap hanya boleh ada dalam draft internal/tool, jangan tampilkan ke user; daftar menampilkan kode tersamarkan. Untuk menjual voucher, cari ID dengan rewards_list dahulu, lalu rewards_propose_sell dengan harga USD, nama/alias buyer, dan tanggal jual yang disebut user; kurs USD/IDR otomatis. Untuk status pembayaran, rewards_propose_payment. Jangan berasumsi user meminta perubahan bila hanya bertanya.`
            ) },
            ...conversationContext(pool, ctx.from.id, input),
            { role: "user", content: input },
          ], ctx, { tools: rewardsTools, executeTool, toolContext })
        : sheetsService.getRewardsSummary({}).then((result) => {
            const s = result?.summary || {};
            return `📊 Ringkasan Microsoft Rewards\n- Tersedia: ${s.availableCount || 0}\n- Terjual: ${s.soldCount || 0}\n- Pending: ${s.pendingCount || 0}\n- Paid: ${s.paidCount || 0}\n- Canceled: ${s.canceledCount || 0}\n- Terkumpul paid: $${Number(s.paidUsd || 0).toFixed(2)} / Rp ${Math.round(s.paidIdr || 0).toLocaleString("id-ID")}`;
          }),
      onError: (error) => {
        logFailure('/rewards', error);
        return formatFriendlyError(error, "membaca atau mengelola Rewards");
      },
      getPendingAction: () => toolContext.pendingAction,
    });
  });
  bot.command("target", (ctx) =>
    handleTargetCommand({ ctx, callAI, pool, sheetsService, pendingStore, reminderStore, dateStr })
  );
  bot.command("catat", async (ctx) => {
    const input = ctx.message.text.replace(/^\/catat(?:@\S+)?\s*/i, "").trim();
    if (!input) {
      return ctx.reply(
        "📝 Contoh pemakaian /catat:\n" +
        "• /catat bensin 25rb cash\n" +
        "• /catat makan siang 20rb, kopi 15rb seabank\n" +
        "• /catat income bonus 100rb bulan november\n" +
        "• /catat hapus pengeluaran baris 18"
      );
    }

    const toolContext = { userId: String(ctx.from.id), pool, sheetsService, pendingStore, reminderStore };
    await runWithTyping({
      ctx,
      task: () => callAI(
        [
          {
            role: "system",
            content: buildSystemPrompt(
              `Mode: /catat MoneyTracker.\nHari ini: ${dateStr}.\n` +
              `Aturan:\n` +
              `- Panggil money_get_options dulu untuk melihat daftar Bank dan Kategori valid di spreadsheet.\n` +
              `- Jika user mengedit atau menghapus pengeluaran, panggil money_list_expenses dulu untuk mencari rowNumber yang tepat.\n` +
              `- Jika user ingin melihat/mengubah persentase alokasi di tab Income, panggil money_get_income_overview lalu buat draft lewat money_propose_update_allocations.\n` +
              `- Buat draft dengan money_propose_add_expenses / money_propose_update_expense / money_propose_delete_expense / money_propose_upsert_income / money_propose_update_allocations.\n` +
              `- Jika ada data wajib yang benar-benar kurang atau ambigu (misal nominal tidak ada), tanyakan ramah dan singkat tanpa membuat draft.`
            ),
          },
          ...conversationContext(pool, ctx.from.id, input),
          { role: "user", content: input },
        ],
        ctx,
        { tools: moneyTools, executeTool, toolContext }
      ),
      getPendingAction: () => toolContext.pendingAction,
      onError: (error) => {
        logFailure('/catat', error);
        return formatFriendlyError(error, "memproses /catat");
      },
    });
  });

  bot.command("keuangan", async (ctx) => {
    const { month, year } = parseMonthYearArgs(ctx.message.text);
    const summary = await runWithTyping({
      ctx,
      task: () => sheetsService.getSummary({ month, year }),
      formatText: (data) => formatSummaryText(data),
      onError: (error) => {
        logFailure('/keuangan', error);
        return formatFriendlyError(error, "membaca ringkasan keuangan");
      },
    });
    if (!summary) return;
    const chart = await getFinanceChartImage(summary);
    if (chart) {
      const sent = await sendFinanceChart(ctx, chart, `MoneyTracker — ${summary.month} ${summary.year}`);
      if (!sent) {
        await ctx.reply("⚠️ Grafik belum bisa dikirim karena gangguan koneksi Telegram, tapi ringkasan di atas sudah data terbaru.");
      }
    }
  });

  bot.command("pengeluaran", async (ctx) => {
    const { month, year } = parseMonthYearArgs(ctx.message.text);
    await runWithTyping({
      ctx,
      task: () => sheetsService.listExpenses({ month, year, limit: 15 }),
      formatText: (rows) => formatExpensesList(rows, `${month} ${year}`),
      onError: (error) => {
        logFailure('/pengeluaran', error);
        return formatFriendlyError(error, "membaca daftar pengeluaran");
      },
    });
  });

  bot.action(/^money:(confirm|cancel):([a-f0-9]+)$/, async (ctx) => {
    const [, actionType, actionId] = ctx.match;
    try {
      await handleMoneyCallback({
        ctx,
        actionType,
        actionId,
        allowedUserId: config.allowedUserId,
        pendingStore,
        sheetsService,
      });
    } catch (error) {
      logFailure('Money callback', error);
      await ctx.answerCbQuery('Permintaan gagal. Periksa status sebelum mencoba lagi.').catch(() => {});
    }
  });
}
