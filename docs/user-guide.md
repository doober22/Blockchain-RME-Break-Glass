# User Guide Demo RME Break-Glass

Gunakan chain development lokal dan data sintetis. Mulai dengan urutan pertama kali di [README](../README.md#setup).

## Administrator dan petugas fasilitas

1. **Siapkan wallet.** Jalankan `npm run demo:prepare` setelah `chain:init`, sebelum menjalankan Besu. Perintah ini membuat wallet pasien, dokter, auditor, gateway, dan oracle serta menyimpan key, token, dan kunci enkripsi di `secrets/demo.env`. Wallet yang sudah ada dipakai kembali. Jika ada wallet yang masih perlu masuk allowlist, hentikan Besu dengan `npm run chain:stop` dan ulangi perintah.
2. **Seed data pada deployment yang aktif.** Setelah Besu berjalan dan kedua kontrak ter-deploy, jalankan `npm run demo:seed`. Script memeriksa manifest dan bytecode, mendanai wallet yang saldonya rendah, meregistrasikan fasilitas penerbit dan fasilitas pemohon, serta memberikan peran ke tiap wallet. Gateway menyimpan dua record terenkripsi, `triage` dan `history`, dan mendaftarkan hash keduanya di kontrak.
3. **Simpan ID demo.** Output `demo:seed` memuat alamat wallet, ID fasilitas, dan ID record yang boleh dipakai untuk demonstrasi. Jika perlu, jalankan kembali perintah untuk melihat ID yang sama dan melanjutkan provisioning yang terhenti. Script mempertahankan ciphertext yang ada dan menolak ketidakcocokan dengan hash atau metadata on-chain.

Gunakan file `secrets/demo.env` secara lokal. Impor `DEMO_PATIENT_PRIVATE_KEY`, `DEMO_CLINICIAN_PRIVATE_KEY`, dan `DEMO_AUDITOR_PRIVATE_KEY` ke MetaMask pada profil development. Gunakan RPC `http://127.0.0.1:8545` dengan chain ID `1337`. Provisioning menghasilkan file environment terpisah di `secrets/` untuk API fasilitas, worker oracle, dan gateway. Jalankan setiap layanan dengan file khususnya sesuai README.

Jalankan `npm run demo:prepare` kembali untuk deployment lama agar file `secrets/demo-facility.env` juga berisi `ORACLE_OPERATOR_PASSWORD` dan pilihan record sintetis. Jangan bagikan file environment atau private key dalam video. Restart API fasilitas setelah konfigurasi berubah.

## Demonstrasi browser

1. Buka [frontend RME](http://127.0.0.1:3000). Pilih **Hubungkan wallet** dan setujui MetaMask. Jika belum menggunakan Besu, pilih **Gunakan jaringan Besu** lalu setujui perubahan jaringan. Untuk konfigurasi jaringan manual, gunakan nama `RME Besu Local`, RPC `http://127.0.0.1:8545`, chain ID 1337, dan simbol `ETH`. Gunakan akun sintetis yang telah diimpor sesuai role.
2. **Pasien:** pilih **Rekam medis** dan buka **Triage**. ID lengkap, kategori, fasilitas, dan hash ciphertext tersedia pada detail. Pilih **Lihat isi rekam medis** dan konfirmasikan tanda tangan wallet untuk membaca record milik sendiri. Setelah melihat catatan klinis, pilih **Beri izin baca untuk rekam medis ini** atau buka aksi grant pada detail record. Masukkan alamat tenaga medis, pilih waktu berakhir, dan pilih **Tinjau izin baca**. Pastikan judul, ID, penerima, masa berlaku, dan scope satu record sesuai. Pilih **Tanda tangani izin baca** lalu konfirmasi di MetaMask. Konfirmasi transaksi menampilkan hash, blok dan ID izin. Daftar **Izin baca** menampilkan status consent saat ini.
3. **Tenaga medis:** ganti akun melalui MetaMask. Buka **Izin baca**, pilih izin aktif lalu **Periksa dan baca**. Konfirmasikan tanda tangan challenge. Gateway memeriksa izin dan hanya mengirim data sintetis yang dapat dibaca. Tampilkan event `AccessAuthorized` melalui **Riwayat akses**.
4. **Pasien:** ganti kembali akun, buka izin tersebut dan pilih **Cabut izin**. Tampilkan transaksi yang terkonfirmasi. Ganti ke dokter dan ulangi pembacaan menggunakan ID lama untuk memperlihatkan penolakan gateway.
5. **Operator fasilitas:** buka [portal operator](http://127.0.0.1:8090/operator), login dengan `ORACLE_OPERATOR_PASSWORD` dari `secrets/demo-facility.env`, pilih record triase, pasien, tenaga medis dan skenario resusitasi. Pilih **Buat assessment**, kemudian **Salin handoff**. Handoff berlaku 60 detik sejak timestamp blok observasi. Siapkan wallet tenaga medis sebelum membuat assessment.
6. **Tenaga medis:** pilih **Ajukan akses darurat**, tempel JSON handoff dan pilih **Isi dari handoff**. Periksa scope dan durasi, lalu kirim transaksi di MetaMask. Pantau permintaan berdasarkan ID pada **Akses darurat**. Oracle membaca konteks fasilitas dan mengirim transaksi keputusan secara independen. Buka status permintaan untuk menampilkan keputusan, batas grant, dan aksi pembacaan. Baca record triase, lalu coba record riwayat menggunakan mode darurat dan request ID yang sama untuk memperlihatkan penolakan di luar scope.
7. **Pasien:** buka **Notifikasi** atau **Akses darurat**, periksa kejadian dan tutup grant jika masih aktif. Operator dapat mengulang langkah 5 dengan skenario urgent dan pasien sadar untuk mendemonstrasikan keputusan negatif. Jika assessment atau request kedaluwarsa, buat assessment baru dan kirim permintaan baru.
8. **Auditor:** buka **Tinjauan darurat**, pilih permintaan yang pernah aktif, periksa detail dan pilih **Siapkan tinjauan**. Pilih verdict, isi laporan, pilih **Buat komitmen laporan** dan unduh laporan JSON jika perlu. Kirim transaksi. Tampilkan `EmergencyReviewed` dan hasil review melalui status permintaan.

Untuk video, tampilkan interaksi setiap role, konfirmasi MetaMask, hash dan blok transaksi, serta event kontrak dalam riwayat. Kegagalan oracle tidak memberikan grant. Bila MetaMask melaporkan jaringan yang benar tetapi genesis berbeda, periksa alamat RPC jaringan MetaMask dan deployment lokal.

Pratinjau pasien menggunakan pemeriksaan kepemilikan dan eligibilitas wallet pada blockchain, tanda tangan sekali pakai, dan verifikasi integritas ciphertext oleh gateway fasilitas penerbit. Hasil pratinjau dicatat secara lokal pada `gateway/.runtime/patient-preview.jsonl` tanpa isi klinis. Otorisasi baca oleh tenaga medis tetap menggunakan transaksi dan event `AccessAuthorized` pada blockchain.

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
