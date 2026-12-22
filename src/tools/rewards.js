import { getRates } from "../services/fx.js";
import { formatDraftPreview } from "../services/money.js";
import { voucherCaption, voucherImage, generateVoucherLine } from "../services/voucher-channel.js";

function fnTool(name, description, properties, required = []) {
  const parameters = { type: "object", properties };
  if (required.length) parameters.required = required;
  return { type: "function", function: { name, description, parameters } };
}

export const rewardsTools = [
  fnTool("rewards_help", "Explain the Microsoft RewardsAccounts and RewardsSales columns and how to use them.", {}),
  fnTool("rewards_accounts_list", "Read all Microsoft Rewards accounts, current points, individual targets, remaining points, and estimated target dates.", {}),
  fnTool("rewards_propose_add_account", "Create confirmation draft for a Microsoft Rewards account with initial points and its target.", {
    alias: { type: "string" }, currentPoints: { type: "integer" }, targetPoints: { type: "integer" }, note: { type: "string" },
  }, ["alias", "currentPoints", "targetPoints"]),
  fnTool("rewards_propose_update_account", "Create confirmation draft to update an account's points, its target, or optional note. Daily earning is fixed at 120 points.", {
    alias: { type: "string" }, currentPoints: { type: "integer" }, targetPoints: { type: "integer" }, note: { type: "string" },
  }, ["alias"]),
  fnTool("rewards_list", "List voucher Microsoft Rewards. Kode wajib disamarkan.", {
    status: { type: "string", enum: ["tersedia", "terjual"] },
    paymentStatus: { type: "string", enum: ["pending", "paid", "canceled"] },
    limit: { type: "integer" },
  }),
  fnTool("rewards_summary", "Read Microsoft Rewards sales summary. Total terkumpul hanya pembayaran paid.", {}),
  fnTool("rewards_propose_create", "Create confirmation draft for one new voucher. Never writes without confirmation.", {
    product: { type: "string" }, denomination: { type: "number" }, code: { type: "string", description: "Full voucher code; never include in the bot preview or list output." },
    accountAlias: { type: "string" }, redeemedAt: { type: "string", description: "YYYY-MM-DD" }, note: { type: "string" },
  }, ["product", "code", "accountAlias"]),
  fnTool("rewards_propose_sell", "Create confirmation draft to sell an available voucher. Bot fetches current USD/IDR rate automatically.", {
    id: { type: "string" }, soldAt: { type: "string", description: "YYYY-MM-DD, date of sale" }, priceUsd: { type: "number" }, buyer: { type: "string", description: "Buyer name or alias" }, platform: { type: "string" }, note: { type: "string" },
  }, ["id", "priceUsd", "buyer"]),
  fnTool("rewards_propose_payment", "Create confirmation draft to change payment status of a sold voucher to pending, paid, or canceled.", {
    id: { type: "string" }, paymentStatus: { type: "string", enum: ["pending", "paid", "canceled"] }, buyer: { type: "string" }, note: { type: "string" },
  }, ["id", "paymentStatus"]),
];

function maskCode(code) {
  const value = String(code || "");
  if (value.length <= 4) return "••••";
  const visible = Math.min(4, Math.ceil(value.length / 4));
  return `${value.slice(0, visible)}••••${value.slice(-visible)}`;
}

function moneyUsd(amount) {
  return `$${Number(amount || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatItem(item) {
  return `#${item.id} | ${item.product}${item.denomination ? ` ${item.denomination}` : ""} | kode ${maskCode(item.code)} | akun ${item.accountAlias} | redeem ${item.redeemedAt || "-"} | ${item.voucherStatus}` +
    (item.voucherStatus === "terjual" ? ` | buyer ${item.buyer || "-"} | jual ${item.soldAt || "-"} ${moneyUsd(item.priceUsd)} (Rp ${Math.round(item.amountIdr).toLocaleString("id-ID")}, kurs ${Number(item.fxRate).toLocaleString("id-ID")}) | ${item.paymentStatus}` : "");
}

export async function propose(context, kind, payload) {
  if (!context?.pendingStore) throw new Error("Penyimpanan draft konfirmasi tidak tersedia.");
  let previewWarning;
  if (["rewards_create", "rewards_sell"].includes(kind) && context.privateChat && /^-100\d+$/.test(String(context.channelId || ""))) {
    try {
      let product = payload.product;
      let denomination = payload.denomination;
      if (kind === "rewards_sell") {
        const list = await context.sheetsService.listRewards({ status: "tersedia", limit: 50 });
        const item = (list?.items || []).find((entry) => String(entry.id).toLowerCase() === payload.id.toLowerCase());
        product = item?.product;
        denomination = item?.denomination;
      }
      const line = await generateVoucherLine(context.callAI, kind);
      const caption = voucherCaption(kind, product, payload.amountIdr, line, denomination);
      if (caption) {
        const image = await voucherImage();
        payload.channelPreview = { caption, hash: image.hash, channelId: String(context.channelId) };
      } else previewWarning = "Jenis voucher belum dapat dipastikan untuk preview channel. Simpan biasa tetap tersedia.";
    } catch { previewWarning = "Preview channel belum siap: AI, data voucher, atau foto tidak tersedia. Buat draft baru untuk mencobanya lagi."; }
  }
  const summaryText = formatDraftPreview(kind, payload);
  const action = await context.pendingStore.create({ userId: context.userId, kind, payload, summaryText });
  action.pendingStore = context.pendingStore;
  action.previewWarning = previewWarning;
  context.pendingAction = action;
  return `Draft berhasil dibuat. Belum tersimpan; konfirmasi lewat tombol Simpan atau Batal.\n\n${summaryText}`;
}

function parseRewardPoints(value) {
  if (typeof value === "number") return value;
  return typeof value === "string" && value.trim() ? Number(value) : NaN;
}

export async function executeRewardsTool(name, args = {}, context = {}) {
  if (name === "rewards_help") {
    return "Tab RewardsAccounts menyimpan alias akun, poin saat ini, target poin per akun, sisa poin, estimasi target, tanggal update, status, dan catatan opsional. Semua akun memakai laju 120 poin/hari; targetnya bisa berbeda. Tambah atau update akun lewat perintah dan konfirmasi. Tab RewardsSales mencatat voucher, akun penukar, tanggal redeem, status tersedia/terjual, buyer, tanggal/harga jual, kurs, status pembayaran, platform, dan catatan opsional.";
  }
  if (!["rewards_accounts_list", "rewards_propose_add_account", "rewards_propose_update_account", "rewards_list", "rewards_summary", "rewards_propose_create", "rewards_propose_sell", "rewards_propose_payment"].includes(name)) return null;
  const sheets = context?.sheetsService;
  if (!sheets) throw new Error("Layanan Google Sheets tidak tersedia.");
  if (name === "rewards_accounts_list") {
    const result = await sheets.listRewardsAccounts();
    const accounts = result?.accounts || [];
    if (!accounts.length) return "Belum ada akun Rewards. Tambahkan dengan rewards_propose_add_account.";
    return `Akun Microsoft Rewards (${accounts.length}) — semua bertambah 120 poin/hari:\n${accounts.map((a) => {
      const percent = a.targetPoints > 0 ? Math.min(100, Math.round((a.currentPoints / a.targetPoints) * 100)) : 0;
      return `- ${a.alias}: ${Number(a.currentPoints).toLocaleString("id-ID")}/${Number(a.targetPoints).toLocaleString("id-ID")} (${percent}%) | sisa ${Number(a.remainingPoints).toLocaleString("id-ID")} | estimasi ${a.estimatedTargetAt || "target tercapai"} | update ${a.updatedAt || "-"}${a.note ? ` | catatan: ${a.note}` : ""}`;
    }).join("\n")}`;
  }
  if (name === "rewards_propose_add_account") {
    const payload = { alias: String(args.alias || "").trim(), currentPoints: parseRewardPoints(args.currentPoints), targetPoints: parseRewardPoints(args.targetPoints), note: String(args.note || "").trim() };
    if (!payload.alias || !Number.isInteger(payload.currentPoints) || payload.currentPoints < 0 || !Number.isInteger(payload.targetPoints) || payload.targetPoints < 1) return "Isi alias dan gunakan bilangan bulat untuk poin saat ini (minimal 0) dan target (minimal 1).";
    const existing = await sheets.listRewardsAccounts();
    if ((existing?.accounts || []).some((a) => a.alias.toLowerCase() === payload.alias.toLowerCase())) return `Akun ${payload.alias} sudah tercatat. Gunakan rewards_propose_update_account untuk mengubah progres atau target.`;
    return propose(context, "rewards_account_create", payload);
  }
  if (name === "rewards_propose_update_account") {
    const alias = String(args.alias || "").trim();
    if (!alias) return "Alias akun wajib disebutkan.";
    const result = await sheets.listRewardsAccounts();
    const account = (result?.accounts || []).find((a) => a.alias.toLowerCase() === alias.toLowerCase());
    if (!account) return `Akun ${alias} tidak ditemukan. Tambahkan dulu dengan rewards_propose_add_account.`;
    const payload = { alias: account.alias };
    if (args.currentPoints !== undefined) payload.currentPoints = parseRewardPoints(args.currentPoints);
    if (args.targetPoints !== undefined) payload.targetPoints = parseRewardPoints(args.targetPoints);
    if (args.note !== undefined) payload.note = String(args.note);
    if (payload.currentPoints === undefined && payload.targetPoints === undefined && payload.note === undefined) return "Sebutkan poin baru, target baru, atau catatan yang ingin diubah.";
    if (payload.currentPoints !== undefined && (!Number.isInteger(payload.currentPoints) || payload.currentPoints < 0)) return "Poin saat ini harus berupa bilangan bulat 0 atau lebih.";
    if (payload.targetPoints !== undefined && (!Number.isInteger(payload.targetPoints) || payload.targetPoints < 1)) return "Target harus berupa bilangan bulat minimal 1.";
    return propose(context, "rewards_account_update", payload);
  }
  if (name === "rewards_list") {
    const result = await sheets.listRewards({ status: args.status, paymentStatus: args.paymentStatus, limit: args.limit || 20 });
    const items = result?.items || [];
    return `${items.length ? items.map(formatItem).join("\n") : "Belum ada voucher."}\n\nRAW_JSON (kode disamarkan):\n${JSON.stringify(items.map((item) => ({ ...item, code: maskCode(item.code) })))}`;
  }
  if (name === "rewards_summary") {
    const result = await sheets.getRewardsSummary({});
    const s = result?.summary || {};
    const sales = result?.sales || [];
    return `📊 Ringkasan Microsoft Rewards\n- Tersedia: ${s.availableCount || 0}\n- Terjual: ${s.soldCount || 0}\n- Pending: ${s.pendingCount || 0}\n- Paid: ${s.paidCount || 0}\n- Canceled: ${s.canceledCount || 0}\n- Terkumpul paid: ${moneyUsd(s.paidUsd)} / Rp ${Math.round(s.paidIdr || 0).toLocaleString("id-ID")}\n\nPenjualan terbaru:\n${sales.length ? sales.map(formatItem).join("\n") : "Belum ada penjualan."}`;
  }
  if (name === "rewards_propose_create") {
    const payload = {
      product: String(args.product || "").trim(), denomination: Number(args.denomination) || 0,
      code: String(args.code || "").trim(), accountAlias: String(args.accountAlias || "").trim(),
      redeemedAt: /^\d{4}-\d{2}-\d{2}$/.test(args.redeemedAt || "") ? args.redeemedAt : new Date().toISOString().slice(0, 10), note: String(args.note || "").trim(),
    };
    if (!payload.product || !payload.accountAlias || !/^[A-Za-z0-9][A-Za-z0-9-]{0,255}$/.test(payload.code)) return "Produk, alias akun, atau format kode voucher tidak valid.";
    return propose(context, "rewards_create", payload);
  }
  if (name === "rewards_propose_sell") {
    const priceUsd = Number(args.priceUsd);
    if (!(priceUsd > 0) || !String(args.id || "").trim() || !String(args.buyer || "").trim()) return "ID voucher, buyer, dan harga USD positif wajib diisi.";
    const fx = await getRates("USD");
    const rate = Number(fx?.rates?.IDR);
    if (!(rate > 0)) throw new Error("Kurs USD/IDR tidak tersedia saat ini; penjualan belum dibuat. Coba lagi nanti.");
    const payload = { id: String(args.id).trim(), soldAt: /^\d{4}-\d{2}-\d{2}$/.test(args.soldAt || "") ? args.soldAt : new Date().toISOString().slice(0, 10), priceUsd, buyer: String(args.buyer || "").trim(), fxRate: rate, amountIdr: Math.round(priceUsd * rate), fxSource: fx.source, fxDate: fx.date, platform: String(args.platform || "Binance").trim(), note: String(args.note || "").trim() };
    return propose(context, "rewards_sell", payload);
  }
  if (name === "rewards_propose_payment") {
    const id = String(args.id || "").trim();
    const paymentStatus = String(args.paymentStatus || "").toLowerCase();
    if (!id || !["pending", "paid", "canceled"].includes(paymentStatus)) return "ID voucher atau status pembayaran tidak valid.";
    const listed = await sheets.listRewards({ limit: 50 });
    const item = (listed?.items || []).find((x) => String(x.id).toLowerCase() === id.toLowerCase());
    if (!item) return `Voucher ${id} tidak ditemukan.`;
    if (item.voucherStatus !== "terjual") return "Voucher harus berstatus terjual sebelum status pembayaran diubah.";
    const payload = { id: item.id, paymentStatus, expectedPaymentStatus: item.paymentStatus, paidAt: paymentStatus === "paid" ? new Date().toISOString().slice(0, 10) : "", buyer: args.buyer === undefined ? undefined : String(args.buyer), note: args.note === undefined ? undefined : String(args.note) };
    return propose(context, "rewards_update", payload);
  }
  return null;
}
