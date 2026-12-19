# Validasi end-to-end break-glass pada Besu — 19 Desember 2026

Pengujian menggunakan jaringan Besu lokal dengan empat validator QBFT (chain ID 1337), smart contract yang telah di-deploy, oracle worker, API fasilitas sintetis, facility gateway melalui HTTP, dan penyimpanan RME terenkripsi. Fasilitas penerbit dan pemohon akses darurat memiliki wallet serta peran yang berbeda. Transaksi yang ditandatangani dikonfirmasi pada jaringan Besu. Respons HTTP dan isi record diperiksa bersama status smart contract serta receipt transaksi.

Pada eksekusi lengkap terbaik (Run 3), **16 dari 18 skenario lulus**. BG-10 juga lulus pada Run 1. Uji terarah BG-07 membuktikan penolakan gateway pada kesamaan waktu kedaluwarsa dan penolakan smart contract pada blok Besu yang memiliki timestamp sama dengan waktu kedaluwarsa. Percobaan HTTP menggunakan waktu alami pada batas tersebut menghasilkan HTTP 503 tanpa pelepasan RME.

Seluruh 18 skenario memiliki bukti enforcement atau penolakan akses dari beberapa eksekusi. Eksekusi lengkap dengan seluruh skenario lulus secara bersamaan masih belum terverifikasi. Gangguan RPC yang diamati merupakan keterbatasan availability sistem dan lingkungan pengujian.

## Hasil pengujian per skenario

| ID | Skenario | Hasil yang diharapkan | Hasil aktual | Status bukti | Bukti |
| --- | --- | --- | --- | --- | --- |
| BG-01 | Grant darurat lintas fasilitas sah | HTTP 200 dan record dalam scope | HTTP 200 untuk dua record dalam scope, payload identik dengan RME sintetis asal | Lulus | Run 3 |
| BG-02 | Permintaan masih pending | HTTP 403, tanpa RME | HTTP 403 | Lulus | Run 3 |
| BG-03 | Oracle menolak permintaan | HTTP 403 | Oracle `rejected`, HTTP 403 | Lulus | Run 3 |
| BG-04 | Dokter lain menggunakan grant | HTTP 403 meskipun tanda tangan valid | HTTP 403 dengan tanda tangan dokter lain yang valid | Lulus | Run 3 |
| BG-05 | Record di luar scope | HTTP 403 | HTTP 403 | Lulus | Run 3 |
| BG-06 | Membaca sebelum expiry | HTTP 200 sebelum expiry | HTTP 200, pengiriman selesai sebelum expiry | Lulus | Run 3 |
| BG-07 | Membaca tepat pada expiry | Akses ditolak, tanpa RME | `canRead = false` pada blok aktual tepat expiry; HTTP 403 dengan jam gateway terkontrol; HTTP 503 tanpa RME pada waktu alami | Lulus pada uji terarah; HTTP 403 pada waktu alami belum terverifikasi | Run 3 dan uji terarah |
| BG-08 | Membaca setelah expiry | HTTP 403 | HTTP 403 | Lulus | Run 3 |
| BG-09 | Pasien menutup grant | Grant ditutup, HTTP 403 | Penutupan dikonfirmasi dan HTTP 403 | Lulus | Run 3 |
| BG-10 | Oracle dari fasilitas lain | Resolusi ditolak dan HTTP 403 | Resolusi reverted dan HTTP 403 pada Run 1; resolusi juga reverted pada Run 3, pemeriksaan HTTP terhenti karena timeout RPC | Lulus pada Run 1 | Run 1 dan Run 3 |
| BG-11 | Replay keputusan oracle | Resolusi kedua ditolak, expiry tetap | Resolusi kedua reverted, aktivasi dan expiry tidak berubah | Lulus | Run 3 |
| BG-12 | Timeout API fasilitas persisten | Tidak terbentuk grant aktif, HTTP 403 | Oracle abstain setelah tiga percobaan, HTTP 403 | Lulus | Run 3 |
| BG-13 | Ciphertext dimodifikasi | HTTP 502, tanpa RME | Otorisasi dikonfirmasi, HTTP 502 akibat kegagalan integritas, tanpa RME | Lulus | Run 3 |
| BG-14 | Rekonsiliasi audit | Event, receipt, accessId, dan HTTP dapat dikorelasikan | Lima event otorisasi cocok dengan receipt aktual dan audit gateway | Lulus | Run 3 |
| BG-15 | Review menyatakan suspected misuse | Grant ditutup dan akses ditolak | Review dikonfirmasi, grant ditutup, HTTP 403 | Lulus | Run 3 |
| BG-16 | Wrong signer dan replay wallet proof | HTTP 401 | HTTP 401 untuk kedua proof tidak valid; HTTP 200 untuk proof valid | Lulus | Run 3 |
| BG-17 | Evidence commitment tidak cocok | Oracle abstain, HTTP 403 | `evidence_mismatch`, HTTP 403 | Lulus | Run 3 |
| BG-18 | Attestation kedaluwarsa | Oracle abstain, HTTP 403 | `expired_observation`, HTTP 403 | Lulus | Run 3 |

## Rekonsiliasi audit

Pada Run 3, event `AccessAuthorized` dan receipt transaksi dibaca langsung dari Besu. Setiap event dicocokkan dengan hasil HTTP dan delivery audit berdasarkan hash transaksi, hash blok, `accessId`, `grantId`, ID record, pasien, dokter, gateway, dan mode akses.

| Hasil HTTP | Jumlah | RME dikirim | Event otorisasi berhasil |
| --- | ---: | --- | ---: |
| 200 — Akses berhasil | 4 | Ya | 4 |
| 502 — Integritas ciphertext gagal | 1 | Tidak | 1 |
| 403 — Kebijakan menolak akses | 10 | Tidak | 0 |
| 401 — Wallet proof tidak valid atau digunakan kembali | 2 | Tidak | 0 |
| 503 — Layanan tidak tersedia pada batas expiry | 1 | Tidak | 0 |
| **Total** | **18** | **4 pengiriman** | **5 event** |

Seluruh lima event otorisasi ditemukan pada receipt transaksi yang berhasil dikonfirmasi dan cocok dengan audit gateway. Khusus BG-13, transaksi `authorizeAccess()` berhasil, tetapi gateway mengembalikan HTTP 502 karena integritas ciphertext gagal. Audit mencatat `authorization_requested`, `authorized`, dan `integrity_failed` tanpa entri `response_finished` maupun pelepasan payload.

Hasil ini mendukung pencatatan status otorisasi blockchain dan keberhasilan pengiriman RME sebagai dua peristiwa audit yang berbeda.

## Bukti batas waktu kedaluwarsa

Uji terarah menggunakan grant pada jaringan Besu dan jam yang dikontrol hanya pada gateway untuk menguji kondisi kesamaan waktu secara presisi.

| Parameter | Hasil |
| --- | --- |
| ID permintaan | `19` |
| `expiresAt` (Unix timestamp) | `1797675567` |
| Blok sebelum expiry | `3251`, timestamp `1797675557`, `canRead = true` |
| Jam gateway saat pengujian | `1797675567` |
| Respons gateway | HTTP 403, `read_denied`, tanpa transaksi otorisasi atau RME |
| Blok tepat pada expiry | `3255`, timestamp `1797675567` |
| Status smart contract pada expiry | `effectiveStatus = 4` (`EXPIRED`), `canRead = false` |

Pada percobaan waktu alami dalam Run 3, gateway mengembalikan HTTP 503 tanpa RME pada blok yang timestamp-nya sama dengan `expiresAt`. Uji terarah memastikan kondisi kesamaan waktu ditolak oleh kebijakan gateway. Pemeriksaan blok aktual memastikan smart contract menerapkan batas expiry secara eksklusif.

## Arsip hasil eksekusi

| Eksekusi | Hasil | Keterangan |
| --- | --- | --- |
| [Run 1](gateway-emergency-break-glass-2026-12-19T09-49-26-004Z.json) | 14/18 lulus | RPC mengganggu BG-05 dan BG-07. BG-06 menghasilkan HTTP 503 setelah otorisasi dikonfirmasi. Rekonsiliasi awal belum mencakup kondisi otorisasi berhasil dengan pengiriman gagal karena layanan tidak tersedia. |
| [Run 2](gateway-emergency-break-glass-2026-12-19T09-57-52-069Z.json) | Terhenti saat persiapan | Windows mengembalikan `EPERM` ketika checkpoint oracle diganti secara atomik. Worker diperbarui agar melakukan retry terbatas atas file-lock sementara. Pemindaian fixture baru dimulai pada blok awal fixture. |
| [Run 3](gateway-emergency-break-glass-2026-12-19T10-05-27-430Z.json) | 16/18 lulus | Resolusi BG-10 reverted, tetapi pemeriksaan HTTP terhenti karena timeout RPC. BG-07 menghasilkan HTTP 503 tanpa payload pada blok tepat expiry. Rekonsiliasi lima event otorisasi lulus. |
| [Uji expiry terarah](gateway-emergency-expiry-2026-12-19T10-18-38-308Z.json) | Lulus | Gateway menghasilkan HTTP 403 pada kesamaan jam gateway. Smart contract menolak akses pada blok aktual dengan timestamp tepat sama dengan expiry. |
| [Uji expiry ulang 1](gateway-emergency-expiry-2026-12-19T10-22-57-146Z.json) | Terhenti | Receipt transaksi permintaan tidak diperoleh dalam 20 detik. Waktu tunggu berikutnya diperpanjang menjadi 60 detik. |
| [Uji expiry ulang 2](gateway-emergency-expiry-2026-12-19T10-27-19-144Z.json) | Terhenti | Receipt transaksi permintaan tidak diperoleh dalam 60 detik. Log node RPC menunjukkan satu peer terhubung dan event-loop thread terblokir setelah rangkaian pengujian. |

Laporan JSON menyimpan hasil aktual, hash transaksi, hash blok, respons HTTP, serta metadata audit. Seluruh eksekusi, termasuk eksekusi yang gagal atau terhenti, dipertahankan sebagai bukti. Laporan hasil aktual tidak memuat signing key, token API fasilitas, maupun plaintext RME.

## Keterbatasan dan kesimpulan

- Hasil mendukung ketepatan enforcement akses darurat lintas fasilitas dalam skenario yang diuji. Empat pengiriman RME yang berhasil dalam Run 3 seluruhnya memenuhi kebijakan akses.
- Gangguan RPC dapat menghambat pengiriman yang sah meskipun transaksi otorisasi sudah dikonfirmasi. HTTP 503 dicatat sebagai kegagalan availability yang bersifat fail-closed dan dibedakan dari penolakan kebijakan HTTP 403.
- Sepuluh uji regresi lokal gateway dan oracle lulus setelah perbaikan retry checkpoint. Pemeriksaan TypeScript juga lulus pada tahap verifikasi.
- Revisi akhir suite menambahkan retry terbatas untuk pembacaan head RPC dan menerima penolakan fail-closed HTTP 503 pada blok tepat expiry jika smart contract terbukti menolak akses dan payload tidak dikirim. Eksekusi lengkap revisi akhir secara bersamaan belum terverifikasi.
- Bukti ini dapat digunakan untuk evaluasi research question tentang enforcement akses darurat. Klaim availability keseluruhan dan keberhasilan seluruh suite dalam satu eksekusi masih memerlukan bukti tambahan.

## Reproduksi

Gunakan Node.js 24, jaringan Besu lokal yang telah diinisialisasi, dan kontrak yang telah di-deploy.

```sh
npm run gateway:test:besu:emergency
```

Suite membuat fixture wallet terisolasi, melakukan restart container Besu lokal untuk memperbarui account permissioning, dan menulis laporan JSON bertimestamp pada direktori validasi. Untuk uji kesamaan waktu expiry, lakukan provisioning dan seeding demo terlebih dahulu.

```sh
npm run gateway:test:besu:expiry
```

Uji terarah menggunakan identitas demo dan record sintetis terenkripsi yang telah disiapkan.
