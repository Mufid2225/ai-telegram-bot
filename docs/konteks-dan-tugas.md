# Konteks percakapan dan pemulihan tugas

## Memilih draft

Beberapa draft dapat aktif selama 24 jam. Pakai Reply pada pesan konfirmasi atau preview voucher untuk memilih satu draft. Tanpa Reply, bot mencari draft aktif yang cocok dengan jenis revisi. Kalau ada beberapa kandidat, balas pesan draft yang ingin diubah.

Revisi yang didukung mencakup jam reminder, waktu dan metrik laporan 9Router, jadwal Routine, alias akun atau harga jual voucher dalam USD, dan nominal satu pengeluaran. Sebutkan waktu WIB secara jelas, misalnya “ubah jadi jam 15.30”. Selalu periksa isi draft baru. Tombol lama tidak dapat menyimpan draft yang sudah diganti.

## Memori dan privasi

- Chat biasa serta perintah AI MoneyTracker dan riset memakai konteks bersama. Perintah lain dapat dicatat sebagai topik saja. Data aktual tetap dibaca dari sumber terkait.
- Bot memilih hingga 16 pesan terbaru dengan anggaran sekitar 3.600 token. Pesan yang tersisih dapat dicari di antara 1.000 pesan sebelumnya. Maksimal lima cuplikan dan sepuluh fakta relevan dapat disertakan.
- Setiap lima menit bot memeriksa apakah ada cukup riwayat lama untuk diringkas. Ambangnya sekitar 6.000 token yang layak diringkas atau satu kumpulan 120 pesan. Sebanyak 16 pesan terbaru tetap di luar ringkasan. Hasil ringkasan dibatasi sekitar 750 token. Angka ini perkiraan berdasarkan ukuran UTF-8.
- Saat fakta diubah atau dilupakan, bot mengecualikan pesan lama yang memuat nilai tersebut dari konteks dan membatalkan ringkasan lama. Pencocokan teks bisa melewatkan parafrasa atau mengecualikan pesan lain dengan nilai yang sama.
- Tindakan lupa tidak menghapus riwayat asli, cadangan, catatan terpisah, atau salinan pada penyedia AI. Pembersihan riwayat mengikuti pengaturan retensi saat startup. Jangan memasukkan informasi pribadi atau kredensial dalam pengujian.

## Saat tugas terhenti

Panel menangani dua sampai delapan bagian independen yang dikenali. Jalur latar belakang menyediakan tool baca terbatas dan draft reminder pribadi. Perbandingan dan tugas yang memerlukan jawaban langkah sebelumnya sebaiknya ditulis sebagai satu kalimat dengan acuan yang jelas.

1. Buka **Detail** untuk melihat hasil atau membuka kembali draft yang masih aktif. Status draft berarti masih perlu konfirmasi.
2. Jika satu bagian gagal, pilih **Ulangi yang gagal**. Batas tunggu tiap bagian sekitar 55 detik. Operasi yang sudah dimulai dapat selesai setelah batas waktu.
3. Setelah restart, pekerjaan yang sedang diproses ditandai gagal dan antrean yang belum dimulai dapat berlanjut. Pembaruan panel yang gagal dicoba kembali secara terbatas tanpa mengulangi pekerjaan.
4. Panel tersedia selama 24 jam. Jika status pengiriman ke channel tidak pasti, cek channel dan riwayat sebelum mencoba lagi.

## Verifikasi lokal

Jalankan dari root proyek dengan Node.js 22 atau lebih baru.

```sh
node --test test/context-flow.test.js
npm test
node --check src/index.js
```

Tes konteks memakai SQLite sementara dan simulasi layanan. Untuk pemeriksaan sebelum publikasi, tinjau daftar file tracked, staged dan untracked, lalu pindai kandidat commit dan riwayat Git dengan redaksi penuh. Jangan menyertakan laporan scanner, file lingkungan lokal, data OCR, database, log, atau gambar pribadi.
