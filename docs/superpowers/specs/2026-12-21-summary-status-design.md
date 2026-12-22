# Desain `/summarystatus` — Ringkasan Aktivitas Terjadwal

**Tanggal:** 21 Desember 2026
**Status:** Disetujui user

## Tujuan

Sediakan satu command pribadi untuk melihat status seluruh aktivitas channel yang sudah dikonfirmasi: Routine (Open, pesan puitis, Close) dan publikasi 9Router. User bisa berpindah antara hari ini, 7 hari, dan 30 hari memakai tombol inline, seperti menu rentang Google Calendar yang sudah ada.

## Perintah dan akses

- Tambahkan `/summarystatus` ke daftar command Telegram dan deskripsi `/menu`/panduan yang relevan.
- Command hanya bekerja di private chat milik `ALLOWED_USER_ID`, mengikuti batas akses command Routine dan 9Router.
- Tanpa argumen, command membuka tampilan **Hari Ini**. Input `7hari` atau `30hari` boleh didukung sebagai jalan pintas; tombol tetap menjadi navigasi utama.
- Setiap tampilan memiliki tombol `Hari Ini`, `7 Hari`, `30 Hari`, `Refresh`, dan `Tutup`. Tombol rentang dan refresh memperbarui pesan yang sama; `Tutup` mengganti pesan dengan konfirmasi singkat dan menghapus keyboard.

## Periode

- **Hari Ini:** hari kalender WIB saat ini, dari 00.00 sampai sebelum 00.00 hari berikutnya.
- **7 Hari:** hari ini dan enam hari kalender berikutnya.
- **30 Hari:** hari ini dan 29 hari kalender berikutnya.
- Batas periode dihitung dalam `Asia/Jakarta`, bukan zona waktu OS.
- Hanya jadwal/publikasi yang telah dikonfirmasi masuk. Draft yang belum disimpan tidak tampil.

## Sumber data dan status

Baca SQLite lokal yang sama melalui store terstruktur; tidak membaca Google Sheets atau 9Router usage DB saat menampilkan status.

- Routine: jadwal dan event dari `routineStore`; event Open, setiap pesan puitis, dan Close ditampilkan dengan jam WIB.
- 9Router: publikasi terjadwal dari `publicationStore`; tampilkan jam WIB dan status.
- Status Routine: `pending` → menunggu, `sending` → sedang dikirim, `sent` → terkirim, `skipped` → dilewati, `unknown` → hasil belum pasti; perlu cek channel.
- Status 9Router: `pending` → menunggu, `processing` → menyiapkan, `sending` → sedang dikirim, `sent` → terkirim, `failed` → gagal, `skipped` → dilewati, `unknown` → hasil belum pasti; perlu cek channel, `cancelled` → dibatalkan.
- Routine yang dibatalkan ditandai sebagai dibatalkan; jangan tampilkan event pending-nya sebagai jadwal yang masih menunggu.
- Jangan menganggap status tidak dikenal sebagai berhasil. Tampilkan label aman `status belum dikenali`.

## Format pesan

Ringkas, mudah dipindai di ponsel, teks polos sesuai `MESSAGE.md`; tidak memakai tabel lebar. Gunakan satu pesan yang diperbarui oleh tombol. Contoh:

```text
☁️ Aktivitas Nerissa · Hari Ini
Senin, 21 Desember · WIB

🌤 Routine
07.00 Open · terkirim
12.20 Pesan puitis · menunggu
20.00 Close · menunggu

📊 Laporan 9Router
13.00 · menunggu
```

Status memakai label teks selain ikon agar maknanya tetap jelas. Urutkan aktivitas berdasarkan waktu; tampilkan tanggal per kelompok untuk rentang 7/30 hari. Lewati tanggal tanpa aktivitas. Jika periode kosong, tampilkan `Tidak ada aktivitas terjadwal pada rentang ini.` Header selalu menyatakan rentang dan zona waktu.

Gunakan layout ringkas per tanggal agar 30 hari tetap terbaca. Jika hasil melewati batas aman Telegram, potong hanya setelah satu kelompok tanggal utuh dan tambahkan keterangan jumlah yang tidak ditampilkan. Jangan memotong baris aktivitas secara diam-diam.

## Error dan konsistensi

- Kegagalan baca salah satu store tidak boleh disamarkan sebagai periode kosong. Tampilkan sumber mana yang gagal dibaca dan sediakan tombol `Coba Lagi`.
- Kalau salah satu sumber gagal tetapi yang lain tersedia, tampilkan data yang tersedia serta peringatan eksplisit bahwa ringkasan belum lengkap.
- Lindungi handler command dan callback dengan pemeriksaan private chat serta user ID yang sama.
- `Refresh` membaca ulang data SQLite; tidak menjalankan atau mengubah jadwal.
- `Tutup` menghilangkan keyboard dan memberi tahu cara membuka ringkasan lagi dengan `/summarystatus`.
- Tindakan batal/ubah jadwal tetap dilakukan lewat command Routine/9Router yang sudah ada, bukan dari ringkasan ini.

## Implementasi yang direncanakan setelah spesifikasi disetujui

- Tambah handler terpisah untuk `/summarystatus` dan callback rentang.
- Tambah kemampuan query rentang/limit yang cukup pada routine dan publication store, tanpa mengubah sumber data atau perilaku poller.
- Tambah command ke sinkronisasi command Telegram.
- Tulis tes offline untuk batas tanggal WIB, pemetaan status, gabungan sumber, akses user, callback tombol, hasil kosong, dan kegagalan parsial.

## Pemeriksaan desain

- Scope hanya tampilan status gabungan; tidak menambah notifikasi, riwayat aksi, atau manajemen stok voucher.
- Tidak ada draft belum terkonfirmasi yang ikut ditampilkan.
- Status `unknown` tetap memerlukan pemeriksaan manual dan tidak menawarkan kirim ulang otomatis.
- Batas isi Telegram menyertakan indikator truncation yang eksplisit.
