# Frontend RME Break-Glass

Frontend web TypeScript menggunakan viem dan MetaMask untuk membaca jaringan Besu Lokal (chain ID 1337), memeriksa deployment dan mengirim transaksi yang ditandatangani wallet. Jalankan dari root repository dengan Node.js 24, setelah chain dan layanan demo tersedia.

```sh
npm run frontend:start
```

Buka http://127.0.0.1:3000 dan pilih **Hubungkan wallet**. Jika jaringan berbeda, gunakan **Gunakan jaringan Besu** untuk menambahkan atau memilih jaringan development. Wallet yang memiliki izin situs dapat tersambung kembali secara otomatis. Periksa role dan kredensial pada menu wallet.

- **Pasien** mengenali rekam medis berdasarkan judul kategori, memeriksa isi record milik sendiri melalui tanda tangan wallet, meninjau scope satu record sebelum memberi izin, mencabut izin, serta memantau akses darurat.
- **Tenaga medis** melihat izin, membaca rekam medis melalui challenge gateway, mengimpor handoff assessment dan mengajukan permintaan darurat.
- **Auditor** memantau antrean review, membuat komitmen laporan dan mengirim hasil review.
- **Operator fasilitas** menggunakan [portal terpisah](http://127.0.0.1:8090/operator) dan login lokal untuk membuat assessment sintetis yang diverifikasi oracle secara independen.

Status transaksi, hash, blok dan ID objek dari event kontrak ditampilkan setelah konfirmasi. Metadata ledger diperbarui melalui indeks audit. Akses ke isi rekam medis tetap diputuskan oleh gateway dan smart contract. Isi rekam medis tidak disimpan pada browser dan dibersihkan ketika wallet berubah.

Pratinjau oleh pemilik record menggunakan pemeriksaan blockchain langsung dan audit lokal gateway (`patient-preview.jsonl`). Isi rekam medis hanya dikirim oleh gateway setelah tanda tangan pemilik terverifikasi. Transaksi dan event kontrak `AccessAuthorized` tetap digunakan untuk pembacaan oleh tenaga medis dengan izin normal atau darurat.

Lihat [panduan demo](../docs/user-guide.md) untuk konfigurasi, role, dan langkah verifikasi. Konfigurasi browser tidak memuat private key, token layanan atau kunci enkripsi.

```sh
npm run frontend:typecheck
npm run frontend:test
```
