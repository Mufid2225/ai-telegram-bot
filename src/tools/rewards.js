import { getRates } from "../services/fx.js";
import { formatDraftPreview } from "../services/money.js";

function fnTool(name, description, properties, required = []) {
  const parameters = { type: "object", properties };
  if (required.length) parameters.required = required;
  return { type: "function", function: { name, description, parameters } };
}

export const rewardsTools = [
  fnTool("rewards_help", "Explain the columns in RewardsSales and what the user can enter.", {}),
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

async function propose(context, kind, payload) {
  if (!context?.pendingStore) throw new Error("Penyimpanan draft konfirmasi tidak tersedia.");
  const summaryText = formatDraftPreview(kind, payload);
  const action = await context.pendingStore.create({ userId: context.userId, kind, payload, summaryText });
  context.pendingAction = action;
  return `Draft berhasil dibuat. Belum tersimpan; konfirmasi lewat tombol Simpan atau Batal.\n\n${summaryText}`;
}

export async function executeRewardsTool(name, args = {}, context = {}) {
  if (name === "rewards_help") {
    return "Tab RewardsSales (satu baris per voucher): ID otomatis; Produk dan Nominal Voucher; Kode Voucher; Akun Microsoft (alias); Tanggal Redeem; Status Voucher (tersedia/terjual); Tanggal Jual; Harga USD; Buyer (nama/alias pembeli); Kurs USD-IDR otomatis saat dijual; Nilai IDR otomatis; Status Pembayaran (pending/paid/canceled); Tanggal Dibayar otomatis saat ditandai paid; Platform (mis. Binance); Catatan (opsional untuk referensi/transaksi); Sumber Kurs dan Tanggal Kurs otomatis. Saat dicatat awal, isi produk, kode, alias akun, tanggal redeem; nominal dan catatan opsional. Saat dijual, isi ID voucher, harga USD, dan Buyer; tanggal jual, platform, dan catatan juga bisa disertakan.";
  }
  if (!["rewards_list", "rewards_summary", "rewards_propose_create", "rewards_propose_sell", "rewards_propose_payment"].includes(name)) return null;
  const sheets = context?.sheetsService;
  if (!sheets) throw new Error("Layanan Google Sheets tidak tersedia.");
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
