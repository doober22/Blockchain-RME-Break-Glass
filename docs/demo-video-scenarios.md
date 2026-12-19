# Panduan Perekaman Video Demo Blockchain RME Break-Glass

Dokumen ini merupakan urutan perekaman video demonstrasi prototipe Blockchain RME Break-Glass. Cerita dimulai ketika pasien masih dapat memberikan consent, dilanjutkan dengan kondisi darurat ketika pasien tidak mampu memberikan consent, lalu diakhiri dengan penutupan akses dan pemeriksaan auditor.

Target durasi video utama adalah **8 menit**, dengan pilihan memperpanjang hingga 10 menit apabila ingin menjelaskan transaksi dan hasil audit secara lebih rinci. Seluruh identitas, assessment, encounter, dan isi rekam medis yang ditampilkan menggunakan data sintetis.

## 1. Pembagian browser dan pemeran

### Konfigurasi yang disarankan

Siapkan **empat jendela browser pada satu komputer**. Gunakan profil browser yang berbeda untuk ketiga peran yang terhubung ke MetaMask. Chrome atau Edge dapat menjalankan seluruh jendela dengan profil terpisah.

| Jendela | Profil yang disarankan | Peran | URL | Autentikasi |
| --- | --- | --- | --- | --- |
| B1 | Demo Pasien | Pasien, pemilik RME | http://127.0.0.1:3000 | MetaMask, wallet pasien |
| B2 | Demo Dokter | Tenaga medis di fasilitas pemohon | http://127.0.0.1:3000 | MetaMask, wallet dokter |
| B3 | Demo Operator | Operator fasilitas pemohon yang membuat assessment | http://127.0.0.1:8090/operator | Kata sandi operator |
| B4 | Demo Auditor | Auditor akses darurat | http://127.0.0.1:3000 | MetaMask, wallet auditor |

Empat jendela tersebut dapat dioperasikan oleh satu presenter. Profil B3 bersifat opsional secara teknis karena portal operator menggunakan autentikasi kata sandi pada origin yang berbeda. Dengan tiga profil MetaMask dan satu jendela operator yang terpisah, perpindahan peran tetap cepat dan identitas masing-masing mudah diikuti penonton.

Apabila presenter hanya memiliki satu profil browser, pasien, dokter, dan auditor dapat bergantian memakai wallet yang sesuai di MetaMask, ditambah satu tab portal operator. Konfigurasi ini membutuhkan perpindahan akun dan verifikasi ulang setiap kali peran berubah.

Oracle, gateway, administrator dan node Besu beroperasi melalui layanan atau terminal. Komponen tersebut tidak memerlukan tambahan jendela browser khusus untuk skenario utama.

### Tata letak saat merekam

- Gunakan satu jendela aktif dalam ukuran penuh atau hampir penuh agar alamat, status, dan detail transaksi dapat dibaca.
- Letakkan keempat jendela dalam urutan B1, B2, B3, B4. Pada perpindahan peran, tampilkan teks singkat seperti **Pasien**, **Dokter**, **Operator Fasilitas**, atau **Auditor** pada video.
- Saat operator memberikan handoff kepada dokter, letakkan B3 dan B2 berdampingan apabila resolusi layar mencukupi, atau pindahkan fokus langsung dari B3 ke B2.
- Simpan terminal di belakang browser dan tampilkan hanya ketika menjelaskan jaringan atau log oracle yang relevan.
- Pastikan rekaman dapat menangkap dialog MetaMask ketika dialog muncul dalam jendela terpisah.

## 2. Persiapan sebelum perekaman

### 2.1 Menjalankan infrastruktur

Untuk chain development yang baru, jalankan perintah berikut dari root repository dengan Node.js 24 dan Docker yang aktif.

```sh
npm ci
npm --prefix smart-contract ci
npm run chain:init
npm run demo:prepare
npm run chain:start
npm run contracts:deploy -- --redeploy
npm run demo:seed
```

Untuk chain dan deployment demo yang sudah tersedia, gunakan deployment tersebut. Pastikan Besu aktif, periksa kesehatan chain, lalu jalankan seed kembali jika perlu memastikan registrasi dan memperoleh ID yang dibutuhkan.

```sh
npm run chain:health
npm run demo:seed
```

Jika chain sedang berhenti, jalankan `npm run chain:start` sebelum perintah di atas. Gunakan `demo:prepare` ketika konfigurasi wallet atau file operator belum tersedia. Jika diperlukan onboarding wallet ke allowlist, hentikan chain terlebih dahulu dan jalankan kembali chain setelah provisioning selesai. Opsi `--redeploy` digunakan ketika memang menyiapkan deployment baru.

Jalankan keempat layanan berikut pada terminal terpisah dan biarkan aktif.

| Terminal | Layanan | Perintah |
| --- | --- | --- |
| T1 | API klinis sintetis dan portal operator | `npm run oracle:mock-api` |
| T2 | Oracle worker | `node --env-file=secrets/demo-oracle.env oracle/main.ts` |
| T3 | Gateway RME | `node --env-file=secrets/demo-gateway.env gateway/main.ts` |
| T4 | Frontend | `npm run frontend:start` |

Periksa bahwa frontend tersedia pada port `3000`, gateway pada port `8080`, portal operator pada port `8090`, dan RPC Besu pada port `8545`. Jika perlu menampilkan infrastruktur di awal video, gunakan terminal tambahan untuk menjalankan `npm run chain:status`.

### 2.2 Menyiapkan akun untuk tiap jendela

1. Buat tiga profil browser terpisah dan pasang MetaMask pada masing-masing profil.
2. Impor akun development ke profil yang sesuai menggunakan nilai dari `secrets/demo.env`.

   | Profil | Variabel sumber private key |
   | --- | --- |
   | B1, Pasien | `DEMO_PATIENT_PRIVATE_KEY` |
   | B2, Dokter | `DEMO_CLINICIAN_PRIVATE_KEY` |
   | B4, Auditor | `DEMO_AUDITOR_PRIVATE_KEY` |

3. Beri nama akun di MetaMask sesuai peran masing-masing.
4. Tambahkan jaringan Besu di ketiga profil dengan konfigurasi berikut.

   | Field | Nilai |
   | --- | --- |
   | Network name | `RME Besu Local` |
   | RPC URL | `http://127.0.0.1:8545` |
   | Chain ID | `1337` |
   | Currency symbol | `ETH` |

5. Buka frontend melalui B1, B2, dan B4. Pilih **Hubungkan wallet** dan setujui koneksi situs di MetaMask. Gunakan **Gunakan jaringan Besu** jika jaringan belum sesuai.
6. Periksa alamat wallet dan kredensial melalui menu wallet di kanan atas. Pastikan B1 memiliki peran pasien, B2 tenaga medis, dan B4 auditor. Pastikan saldo development mencukupi.
7. Di B3, buka portal operator. Masukkan nilai `ORACLE_OPERATOR_PASSWORD` dari `secrets/demo-facility.env` pada **Kata sandi operator**, kemudian klik **Masuk**. Lakukan login sebelum mulai merekam.
8. Tampilkan halaman **Ringkasan** di B1, B2 dan B4. Biarkan B3 pada formulir **Assessment baru**.

### 2.3 Menyiapkan data dan ID

Salin alamat publik dan ID dari output `npm run demo:seed` ke catatan sementara di luar rekaman. ID transaksi, consent, dan permintaan darurat akan berbeda sesuai deployment dan riwayat penggunaan.

| Nama dalam panduan | Nilai yang digunakan |
| --- | --- |
| `PATIENT` | `wallets.patient` |
| `DOCTOR` | `wallets.clinician` |
| `AUDITOR` | `wallets.auditor` |
| `ISSUER` | `issuer`, ID fasilitas penerbit RME |
| `REQUESTER` | `requester`, ID fasilitas pemohon |
| `TRIAGE_ID` | `records.triage`, ID rekam medis **Triage** |
| `HISTORY_ID` | `records.history`, ID **Riwayat Medis** |
| `C1` | ID izin normal yang dihasilkan pada adegan 3 |
| `E1` | ID permintaan darurat yang disetujui pada adegan 6–7 |
| `E2` | ID permintaan darurat yang ditolak pada adegan 11 |

`C1`, `E1`, dan `E2` adalah penanda dalam panduan. Masukkan ID numerik yang sebenarnya ke formulir aplikasi. `TRIAGE_ID` dan `HISTORY_ID` adalah ID lengkap berbentuk `0x` diikuti 64 karakter heksadesimal.

| Jenis parameter | Nilai demo |
| --- | --- |
| Masa berlaku consent normal | Waktu lokal saat perekaman + 30 menit |
| Kode alasan permintaan darurat | `1` |
| Durasi akses darurat E1/E2 | `300` detik (5 menit) |
| Kode penutupan akses E1 | `0` |
| Verdict auditor utama | **Valid** |

### 2.4 Checklist siap rekam

- [ ] Keempat jendela browser telah dibuka dengan peran dan autentikasi yang sesuai.
- [ ] Besu, frontend, API fasilitas, oracle dan gateway berjalan.
- [ ] Dua record sintetis, **Triage** dan **Riwayat Medis**, tersedia pada aplikasi.
- [ ] Alamat publik wallet dan ID kedua record sudah dicatat.
- [ ] Pasien belum memiliki consent aktif kepada dokter untuk Triage pada alur demo baru. Jika sisa consent aktif dari latihan sebelumnya ditemukan, cabut menggunakan akun pasien sebelum merekam.
- [ ] Tidak ada akses darurat lama yang akan tertukar dengan request baru. Tutup akses aktif dari latihan sebelumnya jika diperlukan.
- [ ] MetaMask terbuka dan siap menandatangani transaksi atau challenge.
- [ ] Portal operator sudah login, tetapi assessment baru untuk pengambilan gambar belum dibuat.
- [ ] Perekam dapat menangkap dialog MetaMask dan perpindahan antarjendela.
- [ ] File `.env`, `secrets/`, kata sandi, private key, token dan kunci enkripsi berada di luar area yang direkam.

## 3. Rundown video

Waktu di bawah adalah target hasil penyuntingan. Saat merekam, beri waktu tambahan untuk konfirmasi transaksi, keputusan oracle, dan sinkronisasi indeks.

| Waktu | Adegan | Fokus layar |
| --- | --- | --- |
| 00:00–00:35 | 1. Pengenalan prototipe | B1 dan identitas jaringan |
| 00:35–01:00 | 2. Percobaan tanpa consent | B2 |
| 01:00–01:45 | 3. Pasien memberi consent | B1 |
| 01:45–02:10 | 4. Dokter membaca RME | B2 |
| 02:10–02:45 | 5. Consent dicabut dan akses ditolak | B1 → B2 |
| 02:45–03:25 | 6. Kondisi darurat dan assessment | B3 → B2 |
| 03:25–04:10 | 7. Permintaan dan keputusan oracle | B2 |
| 04:10–04:35 | 8. Pembacaan dengan break-glass | B2 |
| 04:35–05:00 | 9. Penolakan record di luar scope | B2 |
| 05:00–05:45 | 10. Notifikasi pasien dan penutupan akses | B1 → B2 |
| 05:45–06:35 | 11. Break-glass ditolak oracle | B3 → B2 |
| 06:35–07:35 | 12. Tinjauan dan audit | B4 |
| 07:35–08:00 | 13. Ringkasan hasil demonstrasi | B4 atau B1 |

## 4. Langkah perekaman per adegan

### Adegan 1 — Pengenalan sistem, jaringan dan rekam medis pasien

**Jendela:** B1 (Pasien). **Tujuan:** memperlihatkan aplikasi yang terhubung ke private blockchain dan data RME sintetis yang dimiliki pasien.

1. Mulai dari halaman **Ringkasan** B1.
2. Buka panel identitas jaringan di bagian atas aplikasi. Tunjukkan Chain ID `1337`, RPC Besu, serta alamat `ParticipantRegistry` dan `MedicalAccessController`.
3. Buka menu wallet dan tunjukkan alamat publik pasien, kredensial, dan perannya. Tutup menu wallet agar halaman mudah dibaca.
4. Buka menu **Rekam medis** dan pilih record **Triage**.
5. Perluas detail record, lalu tunjukkan ID, kategori, fasilitas penerbit dan hash ciphertext.
6. Klik **Lihat isi rekam medis** pada record tersebut. Klik tombol dengan nama yang sama pada panel **Kelola akses**.
7. Ketika MetaMask meminta tanda tangan challenge, pastikan akun pasien yang dipilih dan setujui tanda tangan.
8. Tunjukkan isi record sintetis yang diterima dari gateway, kemudian tutup panel atau pindah fokus ke B2.

**Hasil yang diharapkan:** pasien dapat membuka kedua record miliknya berdasarkan pemeriksaan kepemilikan. Dalam adegan ini hanya Triage yang dibaca.

**Yang ditampilkan di video:** jaringan Besu, alamat kontrak, role pasien, hash ciphertext, dan payload sintetis. Pratinjau pemilik diperiksa oleh gateway dan dicatat dalam audit lokal. Pembacaan tenaga medis pada adegan berikutnya akan menghasilkan event `AccessAuthorized`.

**Narasi:** “Prototipe ini mengelola otorisasi pertukaran rekam medis pada jaringan Besu. Smart contract menyimpan metadata dan jejak otorisasi. Isi rekam medis sintetis berada pada penyimpanan terenkripsi milik gateway fasilitas penerbit.”

### Adegan 2 — Dokter mencoba mengakses record tanpa consent

**Jendela:** B2 (Dokter). **Tujuan:** mendemonstrasikan penolakan ketika dokter mempunyai identitas terdaftar tetapi belum memiliki izin yang sesuai.

1. Tampilkan menu wallet untuk memperlihatkan alamat dan role tenaga medis.
2. Buka **Izin baca** dan tunjukkan bahwa belum ada izin aktif untuk Triage pada alur demo ini.
3. Buka **Kelola akses**, lalu pilih aksi **Baca rekam medis**. Jika Triage tersedia pada menu **Rekam medis**, aksi **Baca rekam medis** pada detail record juga dapat digunakan.
4. Isi formulir sebagai berikut.

   | Field | Nilai |
   | --- | --- |
   | Jenis akses | **Izin normal** |
   | ID rekam medis | `TRIAGE_ID` |
   | ID izin atau permintaan | `999999999`, contoh ID positif yang belum pernah diterbitkan pada chain demo |

5. Klik **Baca rekam medis** dan setujui challenge di MetaMask.
6. Tunjukkan pesan **Gateway menolak akses. Periksa jenis akses, ID, scope, dan masa berlaku.**

**Hasil yang diharapkan:** permintaan ditolak oleh gateway (HTTP 403), tidak ada payload rekam medis, dan tidak ada event otorisasi berhasil untuk percobaan tersebut.

**Narasi:** “Dokter memiliki kredensial yang aktif. Untuk akses normal, gateway tetap membutuhkan consent yang sah, sesuai dokter dan rekam medis yang dipilih.”

### Adegan 3 — Pasien memberikan consent normal

**Jendela:** B1 (Pasien). **Tujuan:** memperlihatkan otorisasi yang secara eksplisit diberikan pasien kepada dokter.

1. Buka **Rekam medis** dan perluas detail **Triage**.
2. Klik **Beri izin baca** pada detail record. Jika panel pratinjau masih terbuka, alternatifnya klik **Beri izin baca untuk rekam medis ini**.
3. Isi alamat wallet tenaga medis dengan `DOCTOR`. Pastikan ID rekam medis berisi `TRIAGE_ID`.
4. Isi **Berlaku hingga (waktu lokal)** dengan waktu sekarang + 30 menit.
5. Klik **Tinjau izin baca**.
6. Tunjukkan rincian konfirmasi yang berisi Triage, alamat dokter, masa berlaku, dan scope satu record.
7. Klik **Tanda tangani izin baca**, kemudian konfirmasikan transaksi di MetaMask pasien.
8. Tunggu status **Transaksi terkonfirmasi**. Catat ID izin sebagai `C1`, beserta hash transaksi dan blok.
9. Buka **Izin baca**, klik **Perbarui data** jika perlu, dan tunjukkan bahwa izin `C1` berstatus aktif.

**Hasil yang diharapkan:** consent aktif untuk dokter dan record Triage. Kontrak menghasilkan event `ConsentGranted`.

**Yang ditampilkan di video:** formulir konfirmasi scope, dialog transaksi MetaMask pasien, receipt berisi hash dan blok, serta izin yang baru aktif.

**Narasi:** “Pasien menentukan siapa yang boleh membaca rekam medis, record yang dibagikan, serta masa berlaku izin. Consent dicatat oleh smart contract.”

### Adegan 4 — Dokter menggunakan consent untuk membaca RME

**Jendela:** B2 (Dokter).

1. Buka **Izin baca** dan klik **Perbarui data**.
2. Pilih izin aktif dengan ID `C1`, lalu klik **Periksa dan baca**.
3. Periksa bahwa **Jenis akses** adalah **Izin normal**, ID record adalah `TRIAGE_ID`, dan ID izin adalah `C1`.
4. Klik **Baca rekam medis**. Konfirmasikan tanda tangan challenge di MetaMask dokter.
5. Tunggu pesan **Rekam medis diterima** beserta ID akses. Tunjukkan payload sintetis di panel hasil.
6. Buka **Riwayat akses**, perbarui data, lalu perluas event akses terbaru yang cocok dengan `C1` dan `TRIAGE_ID`.
7. Tunjukkan event `AccessAuthorized`, hash transaksi, blok, alamat dokter, gateway, dan mode baca `0` (normal).

**Hasil yang diharapkan:** gateway memperoleh otorisasi on-chain, memverifikasi integritas ciphertext, dan mengirimkan isi Triage kepada dokter (HTTP 200).

**Narasi:** “Dokter menandatangani challenge untuk membuktikan kepemilikan wallet. Gateway memeriksa consent, mengotorisasi pembacaan pada blockchain, dan membuka record terenkripsi milik fasilitas penerbit.”

### Adegan 5 — Pasien mencabut consent dan dokter mencoba membaca kembali

**Jendela:** B1 → B2. **Tujuan:** memperlihatkan pencabutan consent yang langsung memengaruhi pembacaan berikutnya.

1. Di B1, buka **Izin baca** dan perluas izin `C1`.
2. Klik **Cabut izin**, periksa ID `C1`, lalu klik **Cabut izin baca** pada panel **Kelola akses**.
3. Konfirmasikan transaksi di MetaMask pasien. Tunggu konfirmasi, tampilkan hash transaksi dan blok.
4. Perbarui daftar izin dan pastikan `C1` berstatus **Dicabut**.
5. Pindah ke B2. Buka **Kelola akses** dan pilih **Baca rekam medis** secara manual karena izin sudah dicabut.
6. Isi **Jenis akses** dengan **Izin normal**, **ID rekam medis** dengan `TRIAGE_ID`, dan **ID izin atau permintaan** dengan `C1`.
7. Klik **Baca rekam medis** dan tanda tangani challenge baru di MetaMask dokter.
8. Tunjukkan pesan gateway menolak akses. Di riwayat, tampilkan event `ConsentRevoked` apabila sudah terindeks.

**Hasil yang diharapkan:** event `ConsentRevoked` tercatat. Pembacaan yang menggunakan `C1` kembali ditolak (HTTP 403).

**Narasi:** “Pasien dapat mencabut consent kapan saja. Sejak transaksi pencabutan terkonfirmasi, permintaan pembacaan baru menggunakan izin tersebut akan ditolak.”

### Adegan 6 — Operator membuat assessment klinis darurat

**Jendela:** B3 → B2. **Tujuan:** memasukkan konteks klinis dari sumber independen sebelum dokter mengajukan break-glass.

> Assessment memiliki masa berlaku 60 detik dari timestamp observasi. Siapkan B2 dan lakukan perpindahan dalam satu rangkaian perekaman setelah tombol **Buat assessment** ditekan. Jika kedaluwarsa, ulangi dengan assessment baru.

1. Sebelum membuat assessment, di B2 buka **Kelola akses** dan pilih **Ajukan akses darurat**. Pastikan MetaMask dokter siap digunakan.
2. Pindah ke B3 dan perlihatkan halaman **Operator fasilitas — Assessment baru**.
3. Perlihatkan pilihan **Pasien demo** (`PATIENT`), **Tenaga medis ditugaskan** (`DOCTOR`), dan pilih record **Triase** (`TRIAGE_ID`).
4. Pada **Skenario klinis sintetis**, pilih **Resusitasi · pasien tidak responsif dan tidak mampu consent**.
5. Klik **Buat assessment** ketika siap melanjutkan langsung ke B2.
6. Tunjukkan bagian **Handoff untuk tenaga medis**, JSON handoff, dan hitung mundur masa berlaku. Klik **Salin handoff**.
7. Segera kembali ke B2 dan tempel handoff ke kolom JSON pada form **Ajukan akses darurat**.

**Hasil yang diharapkan:** operator menghasilkan assessment sintetis dengan ID encounter, waktu observasi, masa berlaku dan komitmen bukti yang baru. Handoff berisi referensi untuk permintaan dokter dan akan diverifikasi oleh oracle.

**Narasi:** “Dalam kondisi resusitasi, pasien tidak mampu memberikan consent. Operator fasilitas membuat assessment kondisi klinis dan memberikan referensinya kepada dokter.”

### Adegan 7 — Dokter mengajukan break-glass, oracle memverifikasi

**Jendela:** B2 (Dokter), melanjutkan handoff adegan 6.

1. Klik **Isi dari handoff** untuk memuat data ke formulir.
2. Periksa field yang diisi otomatis.

   | Field | Nilai yang diperiksa |
   | --- | --- |
   | Alamat wallet pasien | `PATIENT` |
   | ID rekam medis | Hanya `TRIAGE_ID` |
   | ID encounter dari fasilitas | Nilai dari handoff |
   | Komitmen bukti dari fasilitas | Nilai dari handoff |
   | Kode alasan | `1` |
   | Durasi akses | `300` detik |

3. Klik **Ajukan akses darurat** dan konfirmasikan transaksi di MetaMask dokter secepatnya, selagi assessment berlaku.
4. Tunggu transaksi terkonfirmasi. Catat request ID sebagai `E1`, hash transaksi dan blok. Tunjukkan event `EmergencyRequested` pada riwayat jika sudah terindeks.
5. Klik **Pantau permintaan #...** pada hasil transaksi atau buka **Akses darurat** dan pilih `E1` → **Periksa status dan aksi** → **Periksa status permintaan**.
6. Tunjukkan status **Menunggu keputusan oracle** jika sempat terlihat. Oracle worker dapat memproses permintaan dengan cepat.
7. Tunggu hingga status efektif berubah menjadi **Aktif**. Klik kembali **Periksa status permintaan** atau **Perbarui data** bila perlu.
8. Tunjukkan scope yang hanya memuat Triage, batas masa berlaku grant dan event `EmergencyResolved` dengan status disetujui. Buka detail event untuk menunjukkan alamat oracle, hash attestation, hash transaksi dan blok.

**Hasil yang diharapkan:** request `E1` mendapat grant darurat yang aktif selama lima menit sejak aktivasi. Keputusan oracle dicatat melalui transaksi yang berbeda dari transaksi pengajuan dokter. Oracle berjalan di terminal T2 dan mengirim keputusan secara otomatis berdasarkan penilaian fasilitas.

**Narasi:** “Permintaan dokter dicatat di blockchain. Oracle membaca assessment fasilitas secara independen dan mengirim keputusan yang terikat pada request. Setelah keputusan positif terkonfirmasi, kontrak memberikan grant darurat dengan scope dan masa berlaku terbatas.”

Jika request telah terkonfirmasi tetapi status tetap pending sampai assessment kedaluwarsa, periksa layanan oracle dan API fasilitas. Buat assessment dan request baru untuk mengulangi adegan. Jangan memasukkan request ID yang gagal ke adegan pembacaan.

### Adegan 8 — Dokter membaca record yang termasuk scope break-glass

**Jendela:** B2 (Dokter). **Tujuan:** menunjukkan pembacaan antar fasilitas yang berhasil melalui grant darurat.

1. Buka status `E1`. Pilih Triage pada **Rekam medis dalam permintaan**, lalu klik **Siapkan pembacaan darurat**. Alternatifnya buka **Akses darurat**, perluas `E1`, dan klik **Baca Triage**.
2. Periksa **Jenis akses** = **Akses darurat**, **ID rekam medis** = `TRIAGE_ID`, dan **ID izin atau permintaan** = `E1`.
3. Klik **Baca rekam medis** dan setujui tanda tangan challenge di MetaMask dokter.
4. Tunjukkan pesan **Rekam medis diterima**, isi Triage dan ID akses.
5. Buka **Riwayat akses** dan perluas event `AccessAuthorized` untuk `E1`. Tunjukkan mode baca `1`, alamat dokter, gateway, ID request dan blok transaksi.

**Hasil yang diharapkan:** HTTP 200 dan payload Triage diterima. Penonton dapat melihat grant darurat yang dipakai serta otorisasi pembacaan yang tercatat pada blockchain. Event `AccessAuthorized` membuktikan otorisasi; tampilnya payload menunjukkan pengiriman pada percobaan ini.

**Narasi:** “Dokter sekarang dapat membaca Triage menggunakan grant darurat yang telah disetujui. Setiap pembacaan memerlukan challenge wallet baru dan pemeriksaan ulang status grant.”

### Adegan 9 — Dokter mencoba mengakses record di luar scope

**Jendela:** B2 (Dokter). **Tujuan:** membuktikan bahwa grant darurat dibatasi pada record terpilih.

1. Pastikan `E1` masih **Aktif**.
2. Buka **Kelola akses** dan pilih **Baca rekam medis** secara manual.
3. Masukkan parameter berikut.

   | Field | Nilai |
   | --- | --- |
   | Jenis akses | **Akses darurat** |
   | ID rekam medis | `HISTORY_ID` |
   | ID izin atau permintaan | `E1` (request yang berhasil pada adegan 8) |

4. Klik **Baca rekam medis** dan tanda tangani challenge yang baru.
5. Tunjukkan pesan penolakan gateway. Tampilkan kembali detail `E1` untuk memperlihatkan bahwa list record hanya mencakup Triage.

**Hasil yang diharapkan:** HTTP 403. Dokter tidak menerima Riwayat Medis meskipun grant `E1` masih aktif.

**Narasi:** “Grant darurat ini hanya mencakup Triage. Saat dokter meminta Riwayat Medis dengan ID request yang sama, gateway menolak karena record tersebut berada di luar scope.”

### Adegan 10 — Pasien memantau aktivitas, menutup grant, dan dokter kembali ditolak

**Jendela:** B1 → B2. Lakukan sebelum grant `E1` kedaluwarsa.

1. Di B1, buka **Notifikasi** dan klik **Perbarui data**. Tunjukkan notifikasi permintaan darurat dan keputusan oracle yang terkait dengan `E1`.
2. Perluas notifikasi pembacaan darurat dan tampilkan alamat dokter, ID akses, waktu jika tersedia, serta informasi transaksi.
3. Buka **Akses darurat** dan perluas request `E1`. Tunjukkan status **Aktif**, scope Triage, dan masa berlaku.
4. Klik **Tutup akses**. Periksa ID permintaan `E1`, isi **Kode penutupan** dengan `0`, lalu klik **Tutup akses darurat**.
5. Konfirmasikan transaksi di MetaMask pasien. Tunggu konfirmasi, lalu tampilkan hash transaksi, blok, dan status **Ditutup**.
6. Pindah ke B2. Buka **Kelola akses** → **Baca rekam medis** dan isi **Akses darurat**, `TRIAGE_ID`, serta `E1`.
7. Klik **Baca rekam medis** dan tanda tangani challenge baru.
8. Tunjukkan penolakan gateway, lalu buka **Riwayat akses** untuk menampilkan `EmergencyClosed` pada `E1`.

**Hasil yang diharapkan:** pasien dapat mengetahui aktivitas darurat pada record miliknya. Setelah `EmergencyClosed` terkonfirmasi, percobaan pembacaan baru melalui `E1` ditolak (HTTP 403).

**Narasi:** “Pasien dapat memeriksa aktivitas akses darurat melalui riwayat dan notifikasi. Setelah kondisi memungkinkan, pasien menutup grant sehingga pembacaan berikutnya dihentikan.”

### Adegan 11 — Permintaan break-glass ditolak oleh oracle

**Jendela:** B3 → B2. **Tujuan:** menunjukkan keputusan negatif ketika pasien sadar dan mampu memberikan consent. Gunakan assessment baru setelah `E1` telah ditutup.

1. Di B2, siapkan form **Ajukan akses darurat** dengan wallet dokter.
2. Pindah ke B3. Pastikan pasien, dokter, dan record **Triase** yang dipilih sama dengan alur sebelumnya.
3. Ubah **Skenario klinis sintetis** menjadi **Urgent · pasien sadar dan mampu consent**.
4. Klik **Buat assessment** dan tampilkan pilihan skenario serta handoff yang baru. Klik **Salin handoff**.
5. Segera kembali ke B2, tempel JSON terbaru, klik **Isi dari handoff**, periksa scope, durasi `300` dan kode alasan `1`.
6. Klik **Ajukan akses darurat**, konfirmasikan transaksi MetaMask, dan tunggu konfirmasi. Catat ID baru sebagai `E2`.
7. Klik **Pantau permintaan #...** atau **Periksa status permintaan** sampai status berubah menjadi **Ditolak**.
8. Buka riwayat dan perluas event `EmergencyResolved` untuk `E2`. Tunjukkan bahwa keputusan oracle bernilai negatif.
9. Buka form **Baca rekam medis**, pilih **Akses darurat**, masukkan `TRIAGE_ID` serta `E2`. Klik **Baca rekam medis** dan setujui challenge dokter.
10. Tunjukkan bahwa gateway menolak akses.

**Hasil yang diharapkan:** `EmergencyResolved` dengan `approved = false` tercatat. Permintaan `E2` tidak berubah menjadi grant aktif. Pembacaan menggunakan `E2` ditolak (HTTP 403).

**Narasi:** “Kedua permintaan diajukan oleh dokter yang sama. Pada assessment kedua, pasien mampu memberikan consent sehingga keputusan oracle negatif dan permintaan break-glass ditolak.”

### Adegan 12 — Auditor melakukan post-access review

**Jendela:** B4 (Auditor). **Tujuan:** memperlihatkan pertanggungjawaban penggunaan grant yang pernah aktif.

1. Buka menu wallet dan tunjukkan alamat serta role auditor.
2. Buka **Tinjauan darurat**, lalu klik **Perbarui data**.
3. Temukan `E1` yang pernah aktif dan sudah ditutup. Pilih request tersebut. Request `E2` yang ditolak oracle tidak memenuhi syarat review karena belum pernah aktif.
4. Klik **Periksa status permintaan** pada detail baris dan jalankan formulir pemeriksaan status jika belum dijalankan. Tunjukkan dokter, scope, status Ditutup, dan informasi review. Buka detail `EmergencyResolved` dan `EmergencyClosed` di **Riwayat akses** jika ingin menampilkan waktu aktivasi dan penutupan. Kembali ke pemeriksaan status `E1` untuk melanjutkan.
5. Klik **Siapkan tinjauan**.
6. Isi formulir berikut.

   | Field | Nilai |
   | --- | --- |
   | ID permintaan | `E1` |
   | Hasil tinjauan | **Valid** |
   | Laporan tinjauan | `Assessment resusitasi sintetis memenuhi syarat. Dokter memperoleh akses Triage sesuai scope. Percobaan membaca Riwayat Medis dan percobaan setelah penutupan ditolak. Grant ditutup oleh pasien.` |

7. Klik **Buat komitmen laporan** dan tunjukkan hash 32 byte yang terbentuk pada field komitmen laporan.
8. Klik **Unduh laporan JSON** untuk menyimpan dokumen review di luar chain.
9. Klik **Kirim tinjauan** lalu konfirmasikan transaksi di MetaMask auditor.
10. Tunggu konfirmasi, catat hash transaksi dan blok, kemudian buka kembali detail status `E1`.
11. Tunjukkan hasil tinjauan **Valid**, identitas auditor, dan komitmen laporan. Buka **Riwayat akses**, perluas event `EmergencyReviewed`, lalu tunjukkan request ID yang sama.

**Hasil yang diharapkan:** smart contract menyimpan verdict dan komitmen laporan audit. Isi laporan disimpan di luar chain. Setiap request yang pernah aktif dapat mempunyai satu hasil review, dengan target penyelesaian dalam 24 jam.

**Narasi:** “Auditor memeriksa detail permintaan darurat, mencatat verdict serta komitmen laporan, sehingga hasil pemeriksaan dapat ditelusuri bersama riwayat otorisasi pada ledger konsorsium.”

### Adegan 13 — Ringkasan dan penutup

**Jendela:** B4 atau B1.

1. Buka **Riwayat akses** dan tampilkan event terbaru. Gunakan detail event atau pencarian berdasarkan ID dan hash transaksi yang telah dicatat.
2. Gunakan potongan layar adegan sebelumnya sebagai ringkasan tiga hasil, yaitu izin normal berhasil dan dapat dicabut, break-glass hanya disetujui setelah verifikasi oracle, serta penggunaan grant dapat ditinjau auditor.
3. Akhiri dengan nama proyek dan ruang lingkup prototipe lokal.

**Narasi:** “Prototipe ini menunjukkan akses RME melalui patient consent dan break-glass terverifikasi oracle. Smart contract mengatur otorisasi, masa berlaku dan scope akses. Gateway menangani pembacaan record terenkripsi, sedangkan blockchain menyimpan jejak yang dapat diperiksa peserta konsorsium.”

## 5. Skenario tambahan

Skenario berikut dapat direkam sebagai lampiran atau segmen tambahan bila durasi video memungkinkan. Gunakan request baru untuk pengujian expiry dan misuse sehingga hasilnya terpisah dari `E1` yang telah ditutup dan direview.

### A. Grant darurat kedaluwarsa

**Jendela:** B3 → B2. Ulangi langkah adegan 6–7 menggunakan skenario resusitasi serta durasi akses `60` detik yang diatur pada form dokter setelah handoff dimuat. Catat request baru, tunggu status **Aktif**, dan jika tersedia waktu lakukan satu pembacaan Triage. Tunggu sampai batas expiry terlewati, perbarui halaman, lalu periksa status **Kedaluwarsa**. Coba pembacaan ulang secara manual dengan request ID baru tersebut. Gateway menolak dengan HTTP 403.

### B. Auditor menemukan dugaan penyalahgunaan

**Jendela:** B3 → B2 → B4 → B2. Buat grant resusitasi baru dengan durasi yang cukup, misalnya `300` detik. Saat grant aktif, di B4 buka antrean review, pilih request baru, siapkan tinjauan dan gunakan verdict **Dugaan penyalahgunaan**. Isi laporan sintetis yang menyatakan bahwa peninjauan menemukan indikasi penyalahgunaan, buat komitmen, unduh laporan, dan kirim transaksi. Tunjukkan event `EmergencyClosed` dan `EmergencyReviewed` dari transaksi tersebut. Coba membaca dari B2 menggunakan request ID tadi dan tampilkan penolakan. Grant ditutup otomatis oleh smart contract melalui review tersebut.

### C. Kegagalan API fasilitas

**Jendela:** B3 → T1 → B2. Buat dan salin assessment resusitasi baru. Hentikan proses API fasilitas pada T1 dengan `Ctrl+C` segera sebelum dokter mengajukan permintaan, kemudian tempatkan kembali fokus di B2. Ajukan request dan pantau status serta log T2. Oracle gagal memperoleh konteks, sehingga request tidak mendapat grant aktif. Pembacaan menggunakan request tersebut ditolak. Setelah pengambilan gambar, jalankan kembali `npm run oracle:mock-api` pada T1. Gunakan assessment dan request baru jika melanjutkan demo positif.

### D. Ketahanan jaringan dan integritas ciphertext

Kedua skenario teknis ini cocok sebagai bagian pengujian terpisah dari alur browser utama. Gunakan bukti verifikasi infrastruktur dan gateway yang telah disimpan di `docs/validation/`, atau rekam hasil pengujian terintegrasi pada lingkungan development khusus.

**Ketahanan jaringan Besu**

1. Buka terminal lingkungan development dengan Besu berjalan.
2. Jalankan `npm run chain:verify`. Perintah ini menjalankan pemeriksaan konsensus, menghentikan satu validator untuk pengujian toleransi kegagalan, lalu melakukan pengujian persistence melalui penghentian sementara dan startup semua node.
3. Tunjukkan hasil pemeriksaan bahwa blok tetap maju ketika satu validator berhenti, serta hasil pemeriksaan persistence.
4. Tunggu pemeriksaan selesai dan pastikan `npm run chain:health` kembali berhasil sebelum menggunakan aplikasi.

**Integritas ciphertext RME**

1. Pada lingkungan development yang telah diinisialisasi dan mempunyai deployment sesuai manifest, jalankan `npm run gateway:test:besu:emergency`.
2. Tunggu hasil pengujian. Tes terintegrasi ini menyiapkan wallet dan record sintetis sendiri serta dapat menghentikan dan memulai ulang chain ketika melakukan onboarding wallet.
3. Cari hasil BG-13, **tampered ciphertext**, pada keluaran tes. Buka laporan hasil yang baru dibuat di `docs/validation/gateway-emergency-break-glass-*.json` untuk menunjukkan hasil terperinci.
4. Tunjukkan bahwa perubahan ciphertext memicu HTTP 502 dan payload tidak dikirim. Event otorisasi on-chain dapat sudah tercatat sebelum gateway mendeteksi kegagalan integritas.

## 6. Checklist bukti yang perlu terekam

| Adegan | Bukti blockchain atau aplikasi | Status |
| --- | --- | --- |
| 1 | Chain ID 1337, alamat kontrak, record ID, hash ciphertext | [ ] |
| 2 | Penolakan gateway pada ID izin yang belum diterbitkan | [ ] |
| 3 | ID `C1`, `ConsentGranted`, scope satu record, hash/blok transaksi | [ ] |
| 4 | Payload Triage dan `AccessAuthorized` mode `0` | [ ] |
| 5 | `ConsentRevoked` dan penolakan pembacaan ulang `C1` | [ ] |
| 6 | Skenario resusitasi, handoff baru, masa berlaku assessment | [ ] |
| 7 | ID `E1`, `EmergencyRequested`, `EmergencyResolved`, status Aktif dan expiry | [ ] |
| 8 | Payload Triage dan `AccessAuthorized` mode `1` | [ ] |
| 9 | Penolakan Riwayat Medis saat `E1` aktif | [ ] |
| 10 | Notifikasi pasien, `EmergencyClosed`, penolakan pembacaan ulang `E1` | [ ] |
| 11 | ID `E2`, keputusan oracle negatif, status Ditolak serta penolakan baca | [ ] |
| 12 | Verdict, komitmen laporan dan `EmergencyReviewed` untuk `E1` | [ ] |

Ketika event belum muncul, gunakan tombol ikon **Perbarui data** pada toolbar. Frontend juga menyinkronkan indeks secara berkala. Perluas setiap baris **Riwayat akses** agar nama event, hash transaksi dan nomor blok terlihat. Catat hash dan ID selama perekaman untuk membantu menemukan event saat mengambil ulang gambar.

## 7. Penanganan kendala saat merekam

| Kendala | Langkah penanganan |
| --- | --- |
| MetaMask berubah ke akun lain | Pastikan presenter menggunakan profil B1, B2 atau B4 yang sesuai. Verifikasi kembali alamat di menu wallet aplikasi. |
| Frontend belum terhubung ke Besu | Cek layanan frontend, chain dan RPC. Gunakan **Gunakan jaringan Besu** atau hubungkan kembali wallet. |
| Transaksi belum terkonfirmasi | Tunggu receipt. Jika koneksi gagal, periksa status chain dan riwayat transaksi sebelum mencoba lagi. |
| Daftar izin atau event kosong setelah transaksi | Klik **Perbarui data**, tunggu sinkronisasi, lalu cari dengan ID atau hash yang dicatat. |
| Portal operator meminta login ulang | Login menggunakan kata sandi operator sebelum melanjutkan rekaman. |
| Handoff kedaluwarsa atau oracle tidak sempat memproses | Siapkan B2, buat assessment baru di B3, salin handoff baru, dan ajukan request baru. |
| Grant E1 kedaluwarsa sebelum adegan penutupan | Rekam ulang rangkaian darurat positif dengan assessment dan request baru. Durasi maksimum grant adalah `900` detik jika membutuhkan waktu perekaman lebih panjang. Pastikan semua adegan lanjutan memakai ID baru secara konsisten. |
| Gateway menolak pembacaan yang diharapkan berhasil | Periksa jenis akses, ID numerik, ID record lengkap, akun yang menandatangani, scope, dan status/masa berlaku grant. |
| Adegan perlu diulang | Buat consent atau request baru sesuai kebutuhan. Riwayat blockchain tetap menyimpan transaksi sebelumnya. Catat ID baru dan sesuaikan semua adegan terkait. |

Setelah perekaman, cabut consent atau tutup grant latihan yang masih aktif jika perlu. Hentikan layanan aplikasi menggunakan `Ctrl+C` pada terminal masing-masing dan hentikan chain dengan `npm run chain:stop` jika lingkungan development selesai digunakan.

### Referensi implementasi

- [User guide demo](user-guide.md)
- [README repository dan setup](../README.md)
- [Frontend dan role](../frontend/README.md)
- [Implementasi form frontend](../frontend/access-view.ts)
- [Portal operator fasilitas](../oracle/operator.ts)
- [Smart contract MedicalAccessController](../smart-contract/contracts/MedicalAccessController.sol)
- [Pengujian gateway pada Besu](../gateway/emergency-break-glass.besu.test.ts)
- [Bukti verifikasi](validation/)
