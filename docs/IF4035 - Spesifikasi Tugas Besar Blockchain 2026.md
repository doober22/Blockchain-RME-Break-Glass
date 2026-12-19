# Spesifikasi Tugas Besar

# IF4035 \- Blockchain

**Semester Ganjil Tahun 2026/2027**

**Deadline : 20 Desember 2026 21.00**

Daftar isi :

[**Changelogs	2**](#changelogs)

[**Tujuan	3**](#tujuan)

[**Pembuatan Kelompok	3**](#pembuatan-kelompok)

[**Pengajuan Topik	3**](#pengajuan-topik)

[**Requirement	5**](#requirement)

[Requirement wajib	5](#requirement-wajib)

[1\. Menentukan Platform Blockchain	5](#menentukan-platform-blockchain)

[2\. Struktur repository	5](#struktur-repository)

[3\. Membangun Frontend	5](#membangun-frontend)

[4\. Integrasi dengan Wallet	5](#integrasi-dengan-wallet)

[5\. Membangun Smart Contract	6](#membangun-smart-contract)

[6\. Offchain Information Gathering (Oracle)	6](#offchain-information-gathering-\(oracle\))

[Requirement bonus	7](#requirement-bonus)

[7\. (BONUS) Mengimplementasikan Token	7](#\(bonus\)-mengimplementasikan-token)

[8\. (BONUS) Integrasi dengan IPFS	7](#\(bonus\)-integrasi-dengan-ipfs)

[9\. (BONUS) Optimasi gas dan keamanan	7](#\(bonus\)-optimasi-gas-dan-keamanan)

[10\. (BONUS) Deployment Otomatis	7](#\(bonus\)-deployment-otomatis)

[**Deliverables	8**](#deliverables)

[Codebase	8](#codebase)

[Laporan	8](#laporan)

[Struktur paper IEEE	8](#struktur-paper-ieee)

[Video presentasi \+ demo	9](#video-presentasi-+-demo)

[User Guide	9](#user-guide)

[**Pendaftaran Hak Cipta	9**](#pendaftaran-hak-cipta)

[**Lampiran	10**](#lampiran)

[Spesifikasi README.MD	10](#spesifikasi-readme.md)

[Pengunaan AI	10](#pengunaan-ai)

# 

# Changelogs {#changelogs}

17/09/2026 \- Rilis tubes  
22/09/2026 \- Penyesuaian anggota kelompok (khususnya kelompok 6 dan 10(now 9\) karena ada perubahan peserta kelas)  
10/12/2026 \- Perubahan deadline; Perubahan max halaman paper

# Tujuan {#tujuan}

**Tugas besar ini bertujuan agar mahasiswa dapat :**

1. Mengembangkan kemampuan dalam mengimplementasikan berbasis blockchain (dApps).  
2. Melatih kemampuan dalam mendesain arsitektur aplikasi berbasis blockchain.  
3. Membekalkan mahasiswa dengan *soft-skills* untuk mengembangkan karya ilmiah.

**Learning Outcomes**

1. Mendesain dan mengimplementasikan sistem dApps yang berjalan di atas private blockchain.  
2. Mengintegrasikan komponen on-chain dan off-chain secara aman.  
3. Mengidentifikasi potensi celah keamanan dan menerapkan mitigasinya sesuai [OWASP Smart Contract Top 10](https://scs.owasp.org/sctop10/)

# Pembuatan Kelompok {#pembuatan-kelompok}

Kelompok terdiri dari 3 anggota dan didaftarkan pada [Kelompok Tubes 2026.xlsx](https://itbdsti.sharepoint.com/:x:/r/sites/IF4035BlockchainSem120262027/Shared%20Documents/General/Tugas%20Besar%20tahun%202026/Kelompok%20Tubes%202026.xlsx?d=wce002eac354b4cc49064e924e6cd8b7b&csf=1&web=1&e=0IpPs1)

# Pengajuan Topik {#pengajuan-topik}

Setiap kelompoknya serta mengajukan topik berbeda serta keterangan dApps yang akan dikembangkan pada file “[Kelompok Tubes 2026.xlsx](https://itbdsti.sharepoint.com/:x:/r/sites/IF4035BlockchainSem120262027/Shared%20Documents/General/Tugas%20Besar%20tahun%202026/Kelompok%20Tubes%202026.xlsx?d=wce002eac354b4cc49064e924e6cd8b7b&csf=1&web=1&e=0IpPs1)” untuk diperiksa dan mendapat persetujuan oleh dosen pengampu. 

Pengajuan topik dan keterangan dilakukan dengan mengisi kolom-kolom pada file excel yang sama. Kolom-kolom dibuat sedemikian untuk mengarahkan proses berpikir mahasiswa agar mendekati suatu masalah secara ilmiah :

**Studi Literatur → Analisis Masalah → Perancangan Sistem → Implementasi → Evaluasi**

**Perlu diperhatikan bahwa terdapat beberapa syarat/requirement wajib** yang dijelaskan pada bagian [requirement](#requirement).

| Judul kolom | Keterangan |
| :---- | :---- |
| Area | Domain lingkup masalah yang akan dibahas, misal : ticketing, asuransi, dsb. Boleh luas boleh spesifik. |
| Short Description | Deskripsi singkat terkait ide yang akan diimplementasikan. |
| Title | Judul yang menggambarkan masalah dalam area yang ingin dijawab. |
| Reference papers | Minimal 3 papers terkait topik yang diangkat. Gunakan untuk melakukan analisis dan memahami terkait realita/keadaan/*state* lingkup area yang anda pilih. |
| Analisis masalah | Berdasarkan studi papers yang dilakukan, jelaskan masalah yang ditemukan (Proses/hal apa yang bermasalah? Siapa dan apa saja yang terlibat? Bagaimana mereka terlibat? Apa dampak dari masalah itu? Kenapa masalah itu terjadi? Bagaimana solusi yang sudah tersedia? Mengapa solusi masih kurang? etc.). |
| Problem statement | Jelaskan bagaimana business process terkait masalah yang ada; alur kejadian suatu kegiatan, dan di mana masalah “ada/terjadi” dalam business process yang dijelaskan. |
| Blockchain Use Case | Jelaskan bagaimana menggunakan blockchain dapat kemudian menjawab masalah yang ditemukan pada bagian problem statement; properti apa dari blockchain sehingga dapat menjawab. |
| Functional & Non functional | Kebutuhan fungsional dan non-fungsional yang akan diimplementasikan, diturunkan dari use case. |
| Blockchain platform selection and justification | Platform blockchain yang akan digunakan beserta jenis blockchain tersebut, dan alasan solusi anda membutuhkan platform dan jenis tersebut. |
| Technology stack | Solusi dan library yang akan digunakan untuk mengembangkan dan menjalankan sistem. |
| System architecture | Arsitektur dari sistem yang akan dibuat. Dapat berbentuk penjelasan singkat terkait komponen/layer yang ada dan/atau melalui gambar diagram. |
| Smart Contract | Property, Method, dan Events yang akan dikembangkan. |
| Oracle & Off-chain integration | Tugas dari oracle dalam sistem beserta data apa yang digunakan dan bagaimana oracle akan memperoleh data tersebut. |
| Implementation & Evaluation | Rencana deployment yang akan dilakukan serta bagaimana keberhasilan dari sistem di evaluasi. |
| Team contribution | Rencana pembagian kerja dalam kelompok. |

# Requirement {#requirement}

Setelah kelompok mendapatkan persetujuan, pengembangan dApps harus memenuhi beberapa persyaratan wajib dan dapat memenuhi persyaratan opsional sebagai berikut :

## Requirement wajib {#requirement-wajib}

1. ### Menentukan Platform Blockchain {#menentukan-platform-blockchain}

Mahasiswa diperbolehkan memilih platform apapun yang sesuai dengan masalah yang diangkat. Implementasi tugas dilakukan pada **private blockchain**. Platform yang direkomendasikan :

* Private Ethereum: [https\://geth.ethereum.org/](https://geth.ethereum.org/)  
* Hyperledger Fabric: [https\://hyperledger-fabric.readthedocs.io/en/release-2.5/](https://hyperledger-fabric.readthedocs.io/en/release-2.5/)  
* (Opsional) Quorum atau Polygon Edge untuk use case enterprise. 

2. ### Struktur repository {#struktur-repository}

Repository untuk proyek wajib menyertakan beberapa file serta menggunakan struktur sebagai berikut :

* frontend/  
* smart-contract/  
* oracle/  
* docs/

File yang wajib disertakan :

* LICENSE  
* README.md (Lihat lampiran terkait spesifikasi README.md)  
* Konfigurasi Hardhat/Truffle

3. ### Membangun Frontend {#membangun-frontend}

Solusi yang dibuat wajib memiliki frontend yang setidaknya :

* Menampilkan status transaksi dan hasil query blockchain.  
* Memfasilitasi interaksi pengguna dengan smart contract.

Pilihan target front-end (web, mobile, atau desktop) dan framework/library yang digunakan dibebaskan kepada mahasiswa.

4. ### Integrasi dengan Wallet {#integrasi-dengan-wallet}

Aplikasi yang dibuat wajib terintegrasi dengan wallet sesuai platform :

* Metamask untuk Ethereum  
* WalletConnect untuk use-case mobile

Proses integrasi ini harus dilakukan agar pengguna tidak mengalami kesulitan berbagai transaksi yang berkaitan dengan blockchain

5. ### Membangun Smart Contract {#membangun-smart-contract}

Smart contract harus :

* Mengimplementasikan proses bisnis dari aplikasi yang dibangun  
* Diperbolehkan menggunakan framework seperti Hardhat atau Truffle.  
* Memperhatikan aspek keamanan berdasarkan [OWASP Smart Contract Top 10](https://scs.owasp.org/sctop10/)

Contoh: Dalam sistem voting, smart contract menangani pendaftaran pemilih, pencatatan suara, dan perhitungan hasil.

6. ### Offchain Information Gathering (Oracle) {#offchain-information-gathering-(oracle)}

dApps yang dibuat wajib melibatkan **transaksi dengan data off-chain**. Gunakan oracle untuk mengambil data eksternal.

* Framework dan bahasa pemrograman yang digunakan untuk mengimplementasikan oracle dibebaskan.  
* Sebutkan API endpoint dan struktur data JSON di laporan.  
* Implementasikan error handling (mis. fallback atau retry mechanism).  
* Pertimbangkan serangan oracle manipulation  
  (lihat [https\://scsfg.io/hackers/oracle-manipulation/](https://scsfg.io/hackers/oracle-manipulation/)).  
* Contoh implementasi oracle: [Medium \- Implementing a Blockchain Oracle](https://medium.com/@pedrodc/implementing-a-blockchain-oracle-on-ethereum-cedc7e26b49e) 

Sebagai ilustrasi, Bob akan membeli sebuah properti kepada Alice dengan menggunakan smart contract. Untuk membeli properti ini, tentu akan melibatkan informasi perpajakan yang berlaku pada daerah tersebut. Oleh karena itu, Smart Contract perlu mengambil informasi ini dari eksternal. Hal ini dapat dicapai dengan menggunakan oracle.

## 

## Requirement bonus {#requirement-bonus}

Mahasiswa dapat mengerjakan persyaratan bonus untuk mendapatkan nilai bonus dengan maksimal \+10%. Perlu diperhatikan bahwa **nilai bonus hanya berlaku jika seluruh deliverables utama telah terpenuhi.** Nilai bonus yang didapatkan tidak hanya dihitung dari “jumlah bonus yang diimplementasikan”, melainkan dari kreatifitas dan kecocokan dengan solusi (khususnya untuk poin 7 dan 8).

7. ## (BONUS) Mengimplementasikan Token {#(bonus)-mengimplementasikan-token}

* Fungible Token (ERC-20) atau Non-Fungible Token (ERC-721/ERC-1155).  
* Gunakan OpenZeppelin: [https\://docs.openzeppelin.com/contracts/4.x/](https://docs.openzeppelin.com/contracts/4.x/) 

8. ## (BONUS) Integrasi dengan IPFS {#(bonus)-integrasi-dengan-ipfs}

Anda dapat memanfaatkan IPFS untuk menyimpan file seperti gambar, video, atau file lainnya. Ingat bahwa IPFS bersifat publik dan dapat diakses oleh siapapun.

* Layanan yang disarankan: [https\://web3.storage/](https://web3.storage/)   
* Perhatikan aspek keamanan dan privasi karena IPFS bersifat publik.

9. ## (BONUS) Optimasi gas dan keamanan {#(bonus)-optimasi-gas-dan-keamanan}

Implementasi yang memperhatikan optimasi gas fee dan keamanan akan mendapatkan nilai tambahan

10. ## (BONUS) Deployment Otomatis {#(bonus)-deployment-otomatis}

Media deployment dibebaskan (mis. Script ataupun docker-compose)

## 

# Deliverables {#deliverables}

Deliverables yang akan dikumpulkan untuk tugas besar ini terdiri dari 4 item :

1. Codebase  
2. Laporan format IEEE  
3. Video presentasi \+ demo  
4. User Guide

## Codebase {#codebase}

Mahasiswa mengumpulkan codebase proyeknya berdasarkan spesifikasi yang dijelaskan poin 2 requirement. **Jangan lupa untuk membuat repository public** setelah pengumpulan.  
Disarankan untuk tidak terlalu banyak gonta ganti codebase agar sejarah commit terlihat.

## Laporan {#laporan}

Laporan tugas besar dibuat sebagai paper ilmiah yang mengikuti format IEEE (tersedia di [https\://www\.ieee.org/conferences/publishing/templates.html](https://www.ieee.org/conferences/publishing/templates.html) ). Paper maximal 8 halaman (tidak menghitung referensi).

Konten dari paper yang dibuat tidak hanya membahas proses pengembangan, namun juga melibatkan analisis dan metodologi layaknya suatu paper ilmiah.

### Struktur paper IEEE {#struktur-paper-ieee}

1. **Abstract** – Ringkasan singkat (maks. 200 kata) yang mencakup tujuan, metode, dan hasil utama proyek.  
2. **Keywords** – 3–5 kata kunci terkait blockchain, smart contract, oracle, dan dApps.  
3. **Introduction** – Jelaskan latar belakang masalah, motivasi penggunaan blockchain, serta gap yang diselesaikan oleh proyek.  
4. **Related Work** – Paparkan karya atau sistem sejenis yang relevan dan tunjukkan perbedaan atau keunggulan proyek Anda.  
5. **Methodology / System Design** – Sajikan arsitektur sistem, komponen utama (frontend, smart contract, oracle, wallet integration), serta diagram pendukung.  
6. **Implementation and Evaluation** – Jelaskan implementasi teknis, hasil uji coba, serta analisis performa atau keamanan sistem.  
7. **Discussion** – Bahas tantangan, solusi teknis, serta keterbatasan proyek.  
8. **Conclusion and Future Work** – Simpulkan hasil, kontribusi utama, dan arah pengembangan selanjutnya.  
9. **References** – Gunakan gaya sitasi IEEE (mis. bibliographystyle{IEEEtran}). Minimal 5 referensi akademik 

**Saran :** Jangan langsung buat laporan dalam template IEEE, buat terlebih dahulu di tempat lain seperti google docs untuk memudahkan kolaborasi dalam penulisan laporan.  
Contoh paper :

* [https\://openjournal.unpam.ac.id/index.php/JTSI/article/view/64986/30538](https://openjournal.unpam.ac.id/index.php/JTSI/article/view/64986/30538)   
* [https\://openjournal.unpam.ac.id/index.php/JTSI/article/view/59100/28653](https://openjournal.unpam.ac.id/index.php/JTSI/article/view/59100/28653)   
* [https\://openjournal.unpam.ac.id/index.php/JTSI/article/view/59043/29429](https://openjournal.unpam.ac.id/index.php/JTSI/article/view/59043/29429)   
* [https\://openjournal.unpam.ac.id/index.php/JTSI/article/view/57825/29465](https://openjournal.unpam.ac.id/index.php/JTSI/article/view/57825/29465) 

## Video presentasi \+ demo {#video-presentasi-+-demo}

Setiap kelompok mengumpulkan video dengan **durasi maksimal 25 menit** yang terdiri dari bagian **presentasi** dan **demonstrasi** dengan **format bebas** selama penyampaian nya jelas dan dapat dipahami. Video ini akan digunakan untuk menilai pemahaman sekaligus partisipasi dari setiap mahasiswa terhadap proyek dApps yang dikembangkan.

* Bagian presentasi menjelaskan riset yang telah dilakukan dan kontribusinya. Urutan konten pada bagian ini dapat mengambil inspirasi dari urutan kolom pada **bagian pengajuan topik**. Presentasi yang baik menceritakan perjalan kelompok dalam mendefinisikan dan menyelesaikan masalah melalui :  
  * Proses analisis yang dilakukan hingga menghasilkan problem statement dan use case.  
  * Desain komponen-komponen blockchain dengan rasionalisasi nya.  
  * Keputusan-keputusan penting selama proses desain ataupun implementasi yang berpengaruh secara signifikan kepada pendekatan yang dilakukan  
  * Kesimpulan dan Evaluasi.  
* Bagian demonstrasi mencakup fitur utama dari sistem dan harus menunjukkan :  
  * interaksi pengguna  
  * hasil transaksi  
  * log di blockchain 

## User Guide {#user-guide}

Dokumen ini akan menjelaskan bagaimana cara menggunakan aplikasi. Hal ini mencakup

1. Proses instalasi  
2. Cara deploy smart contract, oracle, dan front-end  
3. Use cases untuk setiap user/role pengguna sistem

# Pendaftaran Hak Cipta {#pendaftaran-hak-cipta}

Bagi kelompok yang tertarik untuk mendaftarkan hasil karya ilmiah mereka, maka dapat mempersiapkan surat pengalihan hak cipta (contoh dapat dilihat pada [\[Template\] Surat Pengalihan Hak Cipta.docx](https://itbdsti.sharepoint.com/:w:/r/sites/IF4035BlockchainSem120262027/Shared%20Documents/General/Tugas%20Besar%20tahun%202025/%5BTemplate%5D%20Surat%20Pengalihan%20Hak%20Cipta.docx?d=w0f5d3f1872c54eaf8235d7858e59067e&csf=1&web=1&e=QGMhjY) ). Pengumpulan surat ini dilakukan terpisah dan langsung ke dosen.

\<keterangan lebih lanjut akan menyusul\>

# 

# Lampiran {#lampiran}

## Spesifikasi README.MD {#spesifikasi-readme.md}

README.MD harus memuat :

* Deskripsi aplikasi  
* System requirement untuk deployment dApps dan menjalankan private chain.  
* Langkah menjalankan private chain  
* Cara melakukan deployment smart contract pada private chain  
* Cara melakukan deployment dan integrasi oracle  
* Link/Snippet video demonstrasi cara menggunakan aplikasi 

## Pengunaan AI {#pengunaan-ai}

Penggunaan AI dalam tugas besar ini mengikuti standar STEI yang dapat dilihat pada :  
[Draft Kebijakan AI ITB \- edisi 1 \- November 2024.pdf \- Google Drive](https://drive.google.com/file/d/1Ip5uwfvQghlV9PpNAABp5xSz_E0XdZ4i/view) 