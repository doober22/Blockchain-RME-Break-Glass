# Blockchain RME Break-Glass

Proyek IF4035 Blockchain — Kelompok 6. Prototipe ini mengembangkan access control RME dengan dua jalur: akses normal melalui patient consent dan akses darurat melalui break-glass yang diverifikasi oracle. Semua pasien, encounter, dan record menggunakan data sintetis; tidak ada koneksi ke SATUSEHAT produksi.

SATUSEHAT sudah menyediakan emergency consent. Kontribusi yang diusulkan adalah otorisasi terdesentralisasi dan audit trail bersama antaranggota konsorsium. Belum ada pengukuran yang membuktikan peningkatan security atau latency terhadap SATUSEHAT.

## Status milestone

Status didasarkan pada implementasi dan [bukti verifikasi yang tersimpan](docs/validation/).

| Bagian | Status | Bukti dan batasan |
| --- | --- | --- |
| Struktur repository, MIT, dan scaffold integrasi | Implemented and verified | Direktori wajib, lisensi, helper frontend, tipe oracle, dan dokumen tersedia. |
| Tooling private chain | Implemented and verified | Compose lima node, init, permission files, lifecycle, onboarding, dan tes safeguard tersedia di `infrastructure/`. |
| Jaringan Besu QBFT lokal | Implemented and verified | Chain ID 1337, blok maju, empat validator, account permissioning, satu validator berhenti, dan persistence lulus pada 13 November 2026. |
| Konfigurasi MetaMask development | Implemented but unverified | Parameter jaringan/origin tersedia; interaksi browser dan UI belum diuji secara manual. |
| ParticipantRegistry | Implemented and verified | Role, fasilitas, kredensial, expiry, dan pemisahan role diimplementasikan; lihat tes di panduan kontrak. |
| Controller skeleton dan tooling deployment | Implemented and verified | Constructor/getter metadata, ABI arrays, 21 tes Solidity dan 8 tes deployment lulus; kedua kontrak berhasil di-deploy dan diverifikasi pada Besu. |
| Consent, break-glass, authorization, dan review | Implemented | Lihat kontrak dan laporan verifikasi Besu di `docs/validation/`. |
| Frontend, worker oracle, mock API, gateway, penyimpanan terenkripsi, dan indexer | Implemented | Lihat langkah menjalankan demo di bawah. Evaluasi seluruh alur melalui MetaMask masih menjadi bagian dari W12. |
| Panduan dan video demo | In progress | Langkah provisioning tersedia di [User Guide](docs/user-guide.md). |

## Masalah, kontribusi, dan alur target

Pertukaran RME membutuhkan kewenangan tenaga medis yang dapat diverifikasi, scope akses yang jelas, dan pertanggungjawaban ketika pasien tidak mampu memberi consent. Private consortium blockchain memungkinkan fasilitas yang dikenal berbagi verifikasi kebijakan serta ledger audit. Permissioning jaringan membatasi node dan pengirim transaksi; access control aplikasi tetap menjadi lapisan terpisah.

Alur aplikasi:

1. **Normal:** pasien memberi consent kepada dokter untuk record dan expiry tertentu. Gateway membuktikan wallet dan memeriksa otorisasi final sebelum melayani baca; pasien dapat mencabut consent.
2. **Darurat:** dokter aktif meminta record terpilih untuk encounter tertentu. Request saja tidak membuka data. Oracle mengambil konteks dari API fasilitas sintetis yang dikelola independen dari form dokter, lalu mengirim keputusan yang terikat pada request. Kontrak memberi akses baca dengan expiry; gateway memeriksa ulang scope, kredensial, dan status setiap kali digunakan.
3. **Setelah akses:** pasien memperoleh riwayat/notifikasi dan auditor melakukan review. Penutupan atau expiry menghentikan akses berikutnya; data yang sudah diterima tidak dapat ditarik kembali.

Prinsip least privilege memisahkan pasien, dokter, admin, oracle, gateway, dan auditor. Metadata minimum dan audit trail berada dalam rancangan on-chain; ciphertext, kunci, pemetaan identitas, dan fakta klinis tetap off-chain. Hash mendukung integrity ciphertext, bukan kebenaran diagnosis.

Konstanta controller menetapkan batas prototipe: maksimal 15 menit akses darurat, 60 detik usia attestation, deadline request 120 detik, 20 record/request, dan review 24 jam.

## Struktur dan ownership

```text
infrastructure/                # Role 1: Compose, init, lifecycle, permissioning, tes
frontend/                      # Role 3: antarmuka MetaMask dan audit
smart-contract/                # Role 2: kontrak, Hardhat, tests, deployment
  contracts/
  scripts/
  test/
  abi/                         # ABI arrays publik
  deployments/                 # Output publik 1337.json setelah deployment
oracle/                        # Role 3: API sintetis dan worker oracle
gateway/                       # Otorisasi akses dan record terenkripsi
audit/                         # Indexer event blockchain
demo/                          # Provisioning dan encounter sintetis
docs/user-guide.md             # Panduan operator demo
docs/validation/               # Bukti verifikasi
.env.example                  # Role 1: template tanpa secret
package.json, package-lock.json # Role 1: orchestration, tanpa workspace
LICENSE
README.md                     # Role 3
```

Role 1 memiliki infrastruktur, root scripts, environment template, dan .gitignore. Role 2 memiliki smart-contract/ dan panduan kontrak. Role 3 memiliki frontend, oracle, dan dokumentasi aplikasi.

## Setup

Prasyarat: **Node.js 24.x**, npm, Docker dengan Linux containers/Compose, serta browser dengan MetaMask. Versi dependensi dikunci di lockfile root dan `smart-contract/`.

Untuk chain demo baru, jalankan dari root dengan Node 24:

```sh
npm ci
npm --prefix smart-contract ci
npm run chain:init
npm run demo:prepare
npm run chain:start
npm run contracts:deploy -- --redeploy
npm run demo:seed
```

`chain:init` membuat `.env` lokal dan key deployer untuk development. `demo:prepare` membuat konfigurasi di `secrets/` dan menambahkan wallet demo ke allowlist saat chain berhenti. `demo:seed` mendanai wallet yang saldonya rendah dan menyiapkan peran serta record terenkripsi. Simpan file environment dan key demo di luar Git.

Host RPC: **http://127.0.0.1:8545**, chain ID **1337**. Container aplikasi yang bergabung ke network proyek memakai **http://rpc:8545**. MetaMask: network **RME Besu Local**, chain ID 1337, symbol **ETH** untuk mata uang development.

Jalankan setiap layanan di terminal terpisah dari root:

```sh
npm run oracle:mock-api
node --env-file=secrets/demo-oracle.env oracle/main.ts
node --env-file=secrets/demo-gateway.env gateway/main.ts
npm run frontend:start
```

Frontend tersedia di `http://127.0.0.1:3000`. Portal operator fasilitas tersedia di `http://127.0.0.1:8090/operator`. Jalankan `demo:prepare` untuk menyiapkan kredensial operator di `secrets/demo-facility.env`, lalu mulai API fasilitas dengan file environment tersebut. Operator membuat assessment sintetis dan menyalin handoff ke form tenaga medis sebelum batas waktu. CLI `npm run demo:encounter -- approve` atau `npm run demo:encounter -- deny` tetap tersedia. Gunakan kembali deployment yang sama saat mengulang demo. Lihat [User Guide](docs/user-guide.md) untuk langkah semua role dan detail input.

Manifest hasil deployment tersimpan di `smart-contract/deployments/1337.json`. Opsi `--redeploy` membuat deployment baru dan mengganti manifest lokal. Gunakan ketika menyiapkan chain demo baru. Untuk berhenti, hentikan layanan lalu jalankan `npm run chain:stop`.

## Lisensi

MIT, sesuai [LICENSE](LICENSE).
