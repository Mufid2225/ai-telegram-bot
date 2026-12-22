# Notifikasi kegagalan Nerissa

## Perilaku

Nerissa memberi tahu pemilik melalui chat pribadi saat Routine, laporan 9Router, atau publikasi voucher (termasuk daftar stok) gagal, ditolak, terlewat tanpa disengaja, atau hasil kirimnya belum pasti. Hanya akun yang diizinkan dapat menerima dan membuka notifikasi. Berhasil, pembatalan manual, draft kedaluwarsa, dan perubahan status antara tidak memicu pesan. Penyimpanan voucher ke Sheets berada di luar cakupan ini.

Peringatan menyebut aktivitas, tanggal dan waktu WIB, status, serta langkah berikutnya. Bedakan waktu kejadian dari jadwal bila kegagalan baru diketahui setelah restart. Gunakan alasan dari daftar kode aman seperti jadwal lewat atau aset tidak tersedia. Jika penyebab tidak diketahui, cukup tampilkan status. Jangan tampilkan error mentah, isi draft, identitas pembeli, kode voucher, atau kredensial. Untuk hasil belum pasti, arahkan pemilik memeriksa channel. Bot tidak mengulang publikasi.

Tombol Lihat Riwayat membuka riwayat kategori dan rentang yang sesuai. Tutup hanya menutup pesan. `/notifikasi` menampilkan kejadian terbaru lebih dulu, awalnya 7 hari termasuk hari ini, dengan pilihan Hari Ini, 7 Hari, 30 Hari, Refresh dan Tutup. Ikuti pola `/riwayat`: satu pesan yang diperbarui, maksimal 10 kejadian per halaman, batas tanggal WIB, keadaan kosong dan kegagalan baca yang berbeda. Kejadian tetap terlihat meski peringatan pribadi gagal dikirim.

## Pencatatan dan pengiriman

Gunakan `activity_history` sebagai sumber kejadian. Mengirim langsung dari setiap handler lebih sederhana tetapi menyulitkan pemulihan setelah restart. Membaca seluruh riwayat setiap putaran berisiko mengirim peringatan lama. Pilihan yang dipakai: simpan antrean lokal dengan referensi unik ke ID kejadian, kode alasan aman dan status pengiriman pribadi. Hindari menyalin isi transaksi atau pesan.

- Catat antrean bersama event baru yang memenuhi syarat dalam transaksi lokal. Hanya transisi yang benar-benar terjadi boleh menghasilkan event. Pisahkan penyebab pembatalan pengguna dari jadwal terlewat. Jangan mengantrekan data lama atau hasil backfill. `/riwayat` tetap memuat data lama.
- Aktifkan pencatatan sebelum pemulihan startup. Jadwal yang ditemukan terlewat saat bot kembali aktif menghasilkan notifikasi baru. Proses pula antrean yang belum sempat diklaim sebelum restart.
- Ganti panggilan peringatan langsung Routine dan 9Router untuk kejadian yang sama. Untuk voucher, pertahankan hasil transaksi di pesan konfirmasi dan gunakan satu peringatan untuk masalah publikasi. Jangan menyatakan penyimpanan gagal jika hanya publikasinya bermasalah.
- Klaim atomik sebelum mengirim ke pemilik. Setelah sukses tandai terkirim. Bila Telegram menolak sementara secara pasti, coba lagi maksimal dua kali dengan jeda mengikuti batas Telegram. Penolakan permanen dicatat sebagai gagal. Timeout dengan hasil tidak pasti atau klaim yang terputus saat restart ditandai belum pasti dan tidak dikirim ulang otomatis. Ini mengurangi risiko duplikasi dengan konsekuensi sebagian peringatan mungkin hanya terlihat lewat `/notifikasi`.
- Kegagalan peringatan tidak membuat peringatan baru dan tidak mengubah status publikasi. Membuka daftar, memuat ulang dan menutup pesan tidak memicu pengiriman.

## Verifikasi offline

Uji dengan SQLite sementara dan Telegram tiruan: ketiga kategori, pembatalan, backfill, jadwal terlewat saat restart, dua pemroses bersamaan, penolakan sementara dan permanen, timeout, serta pemulihan klaim. Pastikan hasil tidak pasti tidak mengulang publikasi. Periksa akses privat pada command dan callback, batas tengah malam WIB, navigasi, halaman kosong, data sensitif dan panjang pesan. Jalankan `npm test`, `node --check` pada berkas JavaScript terkait dan `git diff --check`.
