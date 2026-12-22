# Desain `/riwayat` — Kronologi Aktivitas Nerissa

**Tanggal:** 21 Desember 2026
**Status:** Disetujui user

## Tujuan

Menyediakan satu command pribadi untuk membaca aksi voucher, Routine, dan publikasi 9Router secara kronologis. Riwayat aksi baru harus mencatat kapan aksi/status terjadi; data lama ditampilkan dari status terakhir yang tersedia dengan label waktu yang jujur.

## Perintah, akses, dan navigasi

- Tambahkan `/riwayat` ke command Telegram dan panduan menu.
- Hanya dapat digunakan di private chat oleh `ALLOWED_USER_ID`.
- Tampilan awal adalah **7 Hari**, dihitung dari hari ini sampai enam hari sebelumnya dalam kalender WIB. **Hari Ini** memakai hari kalender saat ini; **30 Hari** berarti hari ini dan 29 hari sebelumnya.
- Tombol rentang: `Hari Ini`, `7 Hari`, `30 Hari`.
- Tombol kategori: `Semua`, `Voucher`, `Routine`, `9Router`.
- Tombol navigasi hasil: `‹ Lebih baru`, `Lebih lama ›`, `Refresh`, dan `Tutup`. Tombol filter/rentang memperbarui pesan yang sama. Pagination berisi maksimal 10 aktivitas per halaman dan tidak menampilkan tombol ke halaman yang tidak ada.
- Callback hanya dapat digunakan oleh pemilik yang sama di private chat. `Tutup` menghapus keyboard dan memberi petunjuk untuk membuka `/riwayat` kembali.

## Sumber riwayat baru

Tambahkan tabel SQLite lokal yang append-only untuk event aktivitas. Tabel mencatat user, kategori, jenis aksi, waktu event, sumber/ID entitas bila diperlukan, ringkasan aman untuk ditampilkan, dan penanda apakah baris merupakan data legacy. Setiap query riwayat dibatasi ke user pemiliknya.

Catat event penting berikut:

- Voucher: draft disimpan, draft dibatalkan, voucher tersimpan, posting channel terkirim, posting ditolak/gagal, hasil posting belum pasti, serta publikasi daftar stok terkirim atau hasilnya belum pasti.
- Routine: jadwal dibuat/dibatalkan, dan event Open, setiap pesan puitis, atau Close terkirim, dilewati, atau hasil kirim belum pasti.
- 9Router: laporan dijadwalkan/dibatalkan, lalu terkirim, gagal, dilewati, atau hasil kirim belum pasti.

Untuk pengiriman eksternal, catat event `sending` sebelum request, lalu catat hasil yang diketahui (`sent`, `rejected/failed`, atau `unknown`) sesudahnya. Jangan pernah menandai sukses hanya karena request dimulai. Transisi lokal yang kritis dan insert event dilakukan dalam transaksi SQLite yang sama. Jika proses restart menemukan status kirim sedang berlangsung, event pemulihannya harus mencatat hasil `unknown`, selaras dengan store sumber.

## Data lama

Backfill idempotent dari tabel yang sudah ada, tanpa memanggil Google Sheets atau database usage 9Router:

- Voucher: baca `pending_actions` untuk `rewards_create` dan `rewards_sell`, memakai `created_at` dan status terkini.
- Routine: baca jadwal dan status event dari `routines` serta `routine_events`; waktu legacy adalah `routines.created_at`.
- 9Router: baca publikasi, memakai `router_publications.created_at` dan status terkini.
- Baris legacy diberi penanda `legacy`. UI menggunakan label waktu `draft dibuat` atau `jadwal dibuat`, dan teks status `status terakhir diketahui`.
- Jangan menyimpulkan bahwa posting channel voucher lama berhasil jika basis data lama tidak menyimpan status posting secara terpisah. Tampilkan keterbatasan itu secara singkat pada detail legacy voucher.
- Backfill aman dijalankan berulang kali tanpa membuat duplikat. Event baru tidak ikut dibuat ulang sebagai legacy.
- Jalankan backfill lokal secara idempotent saat startup sebelum poller berjalan. Backfill tidak membuat request ke Sheets atau 9Router.

## Privasi dan isi pesan

- Jangan menyimpan atau menampilkan kode voucher lengkap, buyer, catatan privat, channel ID, token, caption penuh, atau raw payload.
- Ringkasan aman dibuat dari field kategori yang diizinkan saja, misalnya nama jenis/nominal voucher, label event, waktu, dan status. Teks kategori dibersihkan dari newline/control characters dan dibatasi panjangnya sebelum disimpan.
- Waktu event baru ditampilkan sebagai waktu aksi aktual dalam WIB. Waktu legacy secara eksplisit ditulis sebagai waktu draft/jadwal.
- Status `unknown` ditulis `hasil belum pasti · cek channel` dan tidak dianggap sukses.
- Jangan mengulang atau menawarkan pengiriman ulang dari halaman riwayat.

## Format tampilan

Ringkas, berkelompok per tanggal, teks polos sesuai `MESSAGE.md`, urutan terbaru dahulu. Contoh:

```text
🗂 Riwayat Nerissa · 7 Hari
21 Desember · WIB

🎀 Voucher
10.29 · Roblox 840 · tersimpan · status terakhir diketahui
(draft dibuat 10.26 WIB; status posting lama tidak tercatat)

🌤 Routine
20.00 · Close · terkirim

📊 9Router
13.00 · laporan · hasil belum pasti; cek channel
```

Untuk event baru, waktu setelah bullet adalah waktu aksi sebenarnya. Untuk legacy, gunakan dua baris ringkas agar waktu draft/jadwal tidak keliru dibaca sebagai waktu aksi.

Jika tidak ada event sesuai rentang/filter/halaman, tampilkan pesan kosong yang menyebut filter aktif. Jika backfill atau pembacaan salah satu kategori gagal, tampilkan kategori yang gagal secara eksplisit; data kategori lain tetap dapat dilihat. Jangan menyamarkan kegagalan sebagai hasil kosong.

## Batas, pengurutan, dan persistensi

- Maksimal 10 event per halaman; query berurutan `occurred_at DESC, id DESC`.
- Rentang hari memakai batas kalender `Asia/Jakarta`, bukan zona waktu OS.
- Event aktivitas baru disimpan di SQLite lokal dan bertahan setelah restart. Tidak ada pengiriman channel ketika membuka riwayat.
- Backfill diberi unique key sumber/record/kategori agar idempotent.
- Riwayat tidak mengubah status sumber; status Routine, voucher, dan 9Router tetap dikelola lewat command masing-masing.

## Implementasi setelah spesifikasi disetujui

- Tambahkan schema/store aktivitas dengan insert event tervalidasi, query rentang/filter/pagination, dan backfill idempotent.
- Tambahkan titik pencatatan pada handler/store transisi voucher, Routine, dan 9Router.
- Tambahkan handler `/riwayat` dan tombol navigasi.
- Tulis tes offline untuk backfill idempotent, user scoping, batas WIB, filter, pagination, transisi status, redaksi data privat, hasil kosong, dan kegagalan parsial.

## Pemeriksaan desain

- Scope mencakup Voucher, Routine, dan publikasi 9Router saja.
- Draft yang sekadar dibuat lalu belum diputuskan tidak dianggap aksi selesai dan tidak masuk riwayat. Draft yang dibatalkan hanya masuk bila status pembatalannya tersimpan.
- Data lama selalu ditandai dan tidak menyatakan waktu aksi yang tidak pernah dicatat.
- Status tidak dikenal atau belum pasti tidak boleh tampil sebagai sukses.
