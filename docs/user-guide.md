# User Guide Demo RME Break-Glass

Gunakan chain development lokal dan data sintetis. Mulai dengan urutan pertama kali di [README](../README.md#setup).

## Administrator dan petugas fasilitas

1. **Siapkan wallet.** Jalankan `npm run demo:prepare` setelah `chain:init`, sebelum menjalankan Besu. Perintah ini membuat wallet pasien, dokter, auditor, gateway, dan oracle serta menyimpan key, token, dan kunci enkripsi di `secrets/demo.env`. Wallet yang sudah ada dipakai kembali. Jika ada wallet yang masih perlu masuk allowlist, hentikan Besu dengan `npm run chain:stop` dan ulangi perintah.
2. **Seed data pada deployment yang aktif.** Setelah Besu berjalan dan kedua kontrak ter-deploy, jalankan `npm run demo:seed`. Script memeriksa manifest dan bytecode, mendanai wallet yang saldonya rendah, meregistrasikan fasilitas penerbit dan fasilitas pemohon, serta memberikan peran ke tiap wallet. Gateway menyimpan dua record terenkripsi, `triage` dan `history`, dan mendaftarkan hash keduanya di kontrak.
3. **Simpan ID demo.** Output `demo:seed` memuat alamat wallet, ID fasilitas, dan ID record yang boleh dipakai untuk demonstrasi. Jika perlu, jalankan kembali perintah untuk melihat ID yang sama dan melanjutkan provisioning yang terhenti. Script mempertahankan ciphertext yang ada dan menolak ketidakcocokan dengan hash atau metadata on-chain.

Gunakan file `secrets/demo.env` secara lokal. Impor `DEMO_PATIENT_PRIVATE_KEY`, `DEMO_CLINICIAN_PRIVATE_KEY`, dan `DEMO_AUDITOR_PRIVATE_KEY` ke MetaMask pada profil development. Gunakan RPC `http://127.0.0.1:8545` dengan chain ID `1337`. Provisioning menghasilkan file environment terpisah di `secrets/` untuk API fasilitas, worker oracle, dan gateway. Jalankan setiap layanan dengan file khususnya sesuai README.

## Oracle, gateway, dan API fasilitas

| Pengaturan | Pemakaian |
| --- | --- |
| `ORACLE_MOCK_FACILITY_ID` | ID fasilitas pemohon yang dilayani API sintetis. Dibuat oleh `demo:prepare`. |
| `ORACLE_SERVICE_TOKEN` | Token Bearer bersama antara oracle dan API. |
| `ORACLE_API_BASE_URL` | URL yang dihubungi oracle. Default demo `http://127.0.0.1:8090`. |
| `ORACLE_MOCK_PORT` | Port listener API pada `127.0.0.1`. Default `8090`. Untuk mengubah port, set nilai ini dan `ORACLE_API_BASE_URL` di `secrets/demo.env`, lalu jalankan ulang `demo:prepare` dan restart API serta worker. |
| `ORACLE_PRIVATE_KEY` | Penanda tangan keputusan oracle di Besu. |
| `GATEWAY_PRIVATE_KEY` | Penanda tangan transaksi otorisasi baca. |
| `GATEWAY_RECORD_KEY` | Kunci AES 32 byte dalam format hex untuk record demo. Pertahankan kunci ini selama record digunakan. |

`npm run oracle:mock-api` melayani `GET /api/v1/encounters/{encounterId}/emergency-context` dengan autentikasi Bearer. Layanan membaca assessment lokal dari `oracle/.runtime/encounters/`. Operator dapat membuat encounter baru saat layanan berjalan.

## Membuat encounter untuk dokter

1. Pastikan API, oracle, gateway, dan frontend sudah berjalan. Siapkan form break-glass dengan wallet dokter di MetaMask.
2. Dari terminal operator, jalankan `npm run demo:encounter -- approve` untuk assessment yang memenuhi syarat, atau `npm run demo:encounter -- deny` untuk pasien yang masih bisa memberi consent.
3. Berikan nilai `patient`, `recordId`, `encounterId`, dan `evidenceCommitment` dari output kepada dokter. Untuk request demo, gunakan kode alasan `1` dan durasi `300` detik.
4. Kirim request sebelum waktu `validUntil`. Assessment berlaku 60 detik dari timestamp blok yang dicatat saat pembuatannya. Jika kedaluwarsa, buat encounter baru dan gunakan ID serta komitmen yang baru.

Record `history` bisa dipakai untuk memeriksa penolakan pembacaan di luar scope ketika request hanya mencakup `triage`. Tunggu hasil oracle sebelum mencoba pembacaan darurat.
