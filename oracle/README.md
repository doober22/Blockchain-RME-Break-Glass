# Oracle dan API fasilitas sintetis

Worker memeriksa event final `EmergencyRequested`, mengambil konteks darurat melalui API fasilitas, lalu mengirim `resolveEmergency` dengan signer oracle yang terdaftar. Worker memvalidasi autentikasi, kecocokan request dan fasilitas, serta batas waktu assessment. Timeout dan respons yang tidak valid tidak menghasilkan grant.

Setelah provisioning sesuai [User Guide](../docs/user-guide.md), jalankan dari root di terminal terpisah:

```sh
npm run oracle:mock-api
node --env-file=secrets/demo-oracle.env oracle/main.ts
```

API mendengarkan pada `127.0.0.1:8090` secara default. Endpoint `GET /api/v1/encounters/{encounterId}/emergency-context` memerlukan token Bearer `ORACLE_SERVICE_TOKEN`. Untuk membuat data assessment bagi request baru, gunakan `npm run demo:encounter -- approve` atau `npm run demo:encounter -- deny`. Pembacaan ulang tidak mengubah waktu assessment.

Checkpoint dan log keputusan tersimpan di `oracle/.runtime/`. Simpan token, kunci signer, dan konfigurasi demo lokal di luar Git.
