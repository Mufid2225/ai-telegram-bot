# Integrasi 9Router untuk Nerissa

## Tujuan dan cakupan

Nerissa dapat menjawab pertanyaan tentang penggunaan 9Router dan menyediakan submenu 9Router di `/menu`. Tahap pertama bersifat read-only; tes model dan perubahan konfigurasi tidak termasuk.

## Sumber data dan keamanan

- Baca database lokal 9Router dengan koneksi SQLite read-only, tanpa membuat mirror data di database bot. Lokasi dikonfigurasi di environment; jangan menyimpan path personal dalam repository. Jika tidak dikonfigurasi atau database tidak dapat dibaca, tampilkan pesan yang jelas.
- Akses tabel dan kolom yang diperlukan melalui query terparameterisasi dan hasil terbatasi. Jangan membaca atau mengirim API key, token, isi prompt, respons, atau detail sensitif lain ke AI maupun Telegram.
- Cek status 9Router melalui health endpoint lokal yang terkonfigurasi; bedakan layanan merespons dari provider berfungsi. Jangan menganggap port yang mendengarkan saja membuktikan kesehatan layanan.
- Pertahankan pembatasan pengguna yang sudah ada. Jangan memberi AI akses SQL, filesystem, atau shell umum.
- Tangani database terkunci, file hilang, skema berubah, layanan tidak tersedia, dan rentang tanpa data tanpa mengarang hasil.

## Menu dan percakapan

Tambahkan tombol 9Router di menu utama, dengan navigasi in-place mengikuti Info & Riset serta tombol kembali dan tutup. Sediakan status 9Router, daftar provider aktif, model terpakai, serta Usage & Cost. Status aktif provider hanya menyatakan konfigurasi, bukan kesehatan koneksi.

Usage & Cost menyediakan Hari Ini, 24 Jam, 7 Hari, 30 Hari, 60 Hari, Semua, dan Tanggal / Rentang Khusus. Input khusus menerima `DD-MM-YYYY` atau `DD-MM-YYYY sampai DD-MM-YYYY`; kedua tanggal inklusif. Validasi tanggal dan urutan, serta sediakan pembatalan. Hari Ini mengikuti Asia/Jakarta dari tengah malam hingga waktu sekarang; pilihan jam/hari lain adalah waktu bergulir. Konversi batas waktu ke UTC sebelum query.

Tampilkan rentang dan zona waktu, jumlah request, token input/output, cached token hanya bila tersedia dan maknanya terverifikasi, serta estimasi cost yang tercatat. Tampilkan rincian provider/model secara terbatasi dengan navigasi yang sesuai batas Telegram. Jangan menganggap nilai cost kosong sama dengan biaya nol; jangan menyebut estimasi sebagai tagihan aktual. Gunakan mata uang hanya jika sumbernya terverifikasi.

Pertanyaan natural-language menggunakan tool terarah yang sama dengan menu. Bedakan usage 9Router dari tab Usage MoneyTracker. Model terpakai berasal dari riwayat, bukan klaim bahwa model tersedia sekarang.

## Pengujian dan operasional

Gunakan fixture SQLite sementara dan tes offline untuk agregasi, batas hari WIB dan periode bergulir, validasi rentang, data kosong, nilai biaya yang tidak tersedia, provider, skema tidak sesuai, dan akses gagal. Uji navigasi menu, otorisasi, pembatalan input, output terbatasi, serta routing tool chat. Jalankan `npm test` dan `node --check` untuk file JavaScript yang diubah. Jangan mengubah atau me-restart proses bot yang sedang berjalan tanpa persetujuan.
