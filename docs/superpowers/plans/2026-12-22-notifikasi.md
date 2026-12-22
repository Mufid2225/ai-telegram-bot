# Notifikasi Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans inline. Steps use checkbox syntax for tracking.

**Goal:** Peringatan pribadi dan daftar `/notifikasi` sesuai spesifikasi 22 Desember.

**Architecture:** Satu baris antrean per kejadian riwayat dalam transaksi yang sama. Pengirim pribadi hanya membaca antrean pemilik dan tidak memanggil publikasi.

**Tech Stack:** Node.js, SQLite, Telegraf, node:test.

## Global Constraints

Privat, WIB, 10 entri per halaman, tanpa data sensitif, maksimal dua percobaan tambahan untuk penolakan sementara. Tanpa commit atau push.

- [ ] Tambah `test/notifications.test.js`, jalankan `node --test test/notifications.test.js` untuk memeriksa kegagalan awal, lalu uji ulang setiap tahap.
- [ ] `src/database.js`, `src/services/activity-history.js`: simpan `event_id` unik, alasan aman dan status; abaikan backfill serta pembatalan manual.
- [ ] `src/services/pending.js`, `src/handlers/voucher-channel.js`, `src/handlers/voucher-inventory.js`: bedakan gagal posting, simpan, dan hasil tidak pasti. `src/services/routine.js` dan `src/services/router-publication.js`: tandai alasan dan waktu jadwal.
- [ ] `src/services/notifications.js`: uji `deliverNotifications` paralel, pemulihan klaim, timeout, penolakan dan jeda. `src/handlers/notifications.js`: uji akses, rentang, tombol, dan kegagalan baca.
- [ ] `src/index.js` dan `src/handlers/menu.js`: daftarkan perintah dan siklus pengirim; verifikasi `npm test`, `node --check` dan `git diff --check`.
