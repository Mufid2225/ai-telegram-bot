import { test } from "node:test";
import assert from "node:assert/strict";
import { formatSummaryText, formatExpensesList, formatIncomeOverviewText, formatUsageText, formatSurplusSummary } from "../src/services/money.js";

test("ringkasan membedakan realisasi dari alokasi dan mempertahankan overbudget", () => {
  const text = formatSummaryText({ month: "Desember", year: 2026, totalIncome: 300000, totalAlokasi: 300000, totalRealisasi: 210000, saldo: 90000, percentUsed: 70, categories: [{ kategori: "Jajan", alokasi: 15000, realisasi: 57000, progressPercent: 380, overbudget: true }] });
  assert.match(text, /70\.0% dari alokasi/);
  assert.match(text, /380\.0% dari alokasi/);
  assert.match(text, /OVERBUDGET/);
});

test("format transaksi dan ringkasan lain memakai bagian yang mudah dipindai", () => {
  assert.match(formatExpensesList([{ rowNumber: 2, date: "2026-12-01", uraian: "Bensin", nilai: 22000, kategori: "Transportasi", bank: "Cash", transaksi: "Cash" }]), /Bensin\n/);
  assert.match(formatIncomeOverviewText({ incomeSources: [], allocations: [] }), /━━━━━━━━/);
  assert.match(formatUsageText({ structured: true, title: "2026", month: "Desember", total: 100, items: [{ kategori: "Makan", amount: 50 }] }), /dari total pengeluaran/);
  assert.match(formatSurplusSummary({ month: "November", year: 2026, sourcePeriod: "2026-11", totalIncome: 0, totalRealisasi: 0, saldo: 0, allocatedAmount: 0, availableSurplus: 0 }), /━━━━━━━━/);
});
