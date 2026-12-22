# Panduan Pesan Nerissa

Dokumen ini adalah panduan untuk pengembang dan coding agent saat membuat atau mengubah semua pesan yang dikirim Nerissa, termasuk menu, hasil tool, jawaban chat, loading, konfirmasi, dan error. `SOUL.md` tetap menjadi sumber utama kepribadian dan gaya bicara bot.

**Penerapan:** dokumen ini adalah panduan pengembangan, bukan template yang otomatis dibaca bot. Pesan menu disusun oleh kode; perubahan di sini saja tidak mengubah menu atau jawaban AI yang sedang berjalan. Terapkan saat mengerjakan pesan terkait, tanpa mengubah semua menu sekaligus.

## Prinsip umum

- Tulis dalam bahasa Indonesia yang alami, singkat, ramah, dan mudah dipindai. Hindari penjelasan panjang jika satu kalimat sudah cukup.
- Utamakan data yang relevan dan benar. Jangan mengarang angka, nama, status, tanggal, sumber, atau keberhasilan tindakan.
- Gunakan teks polos sesuai `SOUL.md`; jangan mengandalkan Markdown atau tabel dengan kolom sejajar yang dapat berantakan di layar ponsel.
- Emoji boleh digunakan secukupnya untuk membantu mengenali bagian, bukan di setiap baris.
- Data panjang harus dibatasi atau dipaginasi. Jangan memotong data penting secara diam-diam; beri tahu pengguna bila daftar dibatasi.
- Jangan tampilkan API key, token autentikasi, password, URL berisi kredensial, atau data pribadi yang tidak diperlukan.

## Struktur pesan

Gunakan struktur sesuai kebutuhan, bukan sebagai kewajiban untuk setiap pesan pendek:

1. Judul yang jelas dan, jika relevan, periode atau konteks.
2. Ringkasan terpenting terlebih dahulu.
3. Bagian rincian di bawah ringkasan, dengan pemisah `━━━━━━━━━━━━━━━━━━━━` bila membantu.
4. Catatan penting: sumber, keterbatasan, estimasi, atau langkah berikutnya.

Hindari tabel lebar dan deretan ID internal panjang. Tampilkan nama yang dapat dibaca bila tersedia; jika identitas tidak dapat dipetakan, jangan menebak.

## Angka dan waktu

- Gunakan pemisah ribuan Indonesia untuk jumlah, misalnya `1.944` dan `212.070.282 token`.
- Sertakan satuan dan mata uang. Untuk estimasi biaya 9Router, gunakan `USD` atau simbol `$` dan jelaskan bahwa nilainya bukan tagihan aktual.
- Jangan menyamakan nilai kosong dengan nol. Jika biaya tercatat nol, jangan otomatis menyimpulkan bahwa layanan gratis.
- Tampilkan tanggal, waktu, rentang, dan zona waktu secara jelas. Gunakan WIB untuk data 9Router sesuai perilaku yang didukung; bedakan hari kalender dari periode bergulir.

## Menu dan interaksi

- Ikuti pola menu yang sudah ada: perbarui pesan menu yang sama bila alurnya mendukung, pertahankan navigasi dan tombol yang relevan, dan jangan menumpuk pesan baru tanpa alasan.
- Saat operasi membutuhkan waktu, gunakan mekanisme loading proyek; pada hasil maupun error sediakan jalan kembali atau tombol relevan.
- Pesan kosong harus mengatakan bahwa data tidak ditemukan pada konteks atau periode tersebut. Pesan error harus menyebut masalah secara aman dan memberi langkah berikutnya bila ada.
- Untuk tindakan yang mengubah data, tampilkan ringkasan tindakan dan ikuti mekanisme konfirmasi yang berlaku. Jangan menyatakan berhasil sebelum tindakan benar-benar berhasil.

## Contoh: ringkasan 9Router

Angka di bawah hanya contoh, bukan data nyata atau hasil live.

```text
📊 9Router · Usage & Cost
📅 16 Des 2026, 00.00–23.59 WIB

📈 Ringkasan
━━━━━━━━━━━━━━━━━━━━
Request: 1.944
Input: 212.070.282 token
Output: 613.433 token
Estimasi: $30.0718

🤖 Rincian model
━━━━━━━━━━━━━━━━━━━━
ht/gpt-6.2-sol
1.511 request · $27.832773

ℹ️ Estimasi, bukan tagihan aktual.
```

Jika data cache, nama koneksi, atau mata uang tidak tersedia atau belum dapat diverifikasi, sampaikan keterbatasannya dan jangan membuat nilai pengganti.
