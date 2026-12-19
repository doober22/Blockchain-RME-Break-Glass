const icon = (paths: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const icons = {
  overview: icon('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'),
  records: icon('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>'),
  history: icon('<path d="M3 11a9 9 0 1 1 2.6 7M3 4v7h7"/><path d="M12 7v5l3 2"/>'),
  bell: icon('<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>'),
  chevron: icon('<path d="m8 10 4 4 4-4"/>'),
  wallet: icon('<rect x="3" y="5" width="18" height="15" rx="3"/><path d="M16 11h5v5h-5a2.5 2.5 0 0 1 0-5zM3 8V6a3 3 0 0 1 3-3h11"/>'),
  network: icon('<rect x="8" y="2" width="8" height="6" rx="1.5"/><rect x="2" y="16" width="8" height="6" rx="1.5"/><rect x="14" y="16" width="8" height="6" rx="1.5"/><path d="M12 8v4M6 16v-4h12v4"/>'),
  refresh: icon('<path d="M20 7v5h-5M4 17v-5h5M6.1 7a7 7 0 0 1 11.5-2L20 8M4 16l2.4 3A7 7 0 0 0 18 17"/>'),
  search: icon('<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>'),
};

export function renderWorkspaceHtml() {
  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="dark" />
  <title>RME — Ruang kerja</title>
  <link rel="stylesheet" href="/assets/workspace.css" />
</head>
<body>
  <a class="skip-link" href="#workspace-main">Lewati navigasi</a>
  <div class="app-shell">
    <aside class="sidebar" aria-label="Navigasi utama">
      <a class="brand" href="#overview" aria-label="RME — Ringkasan">
        <span class="brand-mark">${icons.records}</span><span><strong>RME</strong><small>Akses rekam medis</small></span>
      </a>
      <nav class="main-nav" id="main-nav">
        <button type="button" data-view="overview" aria-current="page">${icons.overview}<span>Ringkasan</span></button>
        <button type="button" data-view="records">${icons.records}<span>Rekam medis</span></button>
        <button type="button" data-view="consents" id="consent-nav" hidden>${icons.records}<span>Izin baca</span></button>
        <button type="button" data-view="emergencies" id="emergency-nav" hidden>${icons.history}<span>Akses darurat</span></button>
        <button type="button" data-view="history">${icons.history}<span>Riwayat akses</span></button>
        <button type="button" data-view="reviews" id="review-nav" hidden>${icons.records}<span>Tinjauan darurat</span></button>
        <button type="button" data-view="notifications">${icons.bell}<span>Notifikasi</span><span class="nav-count" id="nav-unread" hidden>0</span></button>
      </nav>
      <div class="sidebar-foot"><span class="connection-dot"></span><span>Besu Lokal<small>Jaringan konsorsium · 1337</small></span></div>
    </aside>
    <div class="workspace-shell">
      <header class="topbar">
        <div class="breadcrumb">Ruang kerja<span aria-hidden="true">/</span><strong id="current-section">Ringkasan</strong></div>
        <div class="topbar-actions">
          <details class="popover" id="network-menu">
            <summary class="network-trigger" aria-label="Identitas jaringan">${icons.network}<span>Besu Lokal</span>${icons.chevron}</summary>
            <div class="popover-body network-popover">
              <h2>Identitas jaringan</h2><p>Detail teknis deployment yang digunakan.</p>
              <dl class="technical-list">
                <dt>RPC</dt><dd id="rpc-url">—</dd><dt>Gateway</dt><dd id="gateway-url">—</dd>
                <dt>Chain ID</dt><dd id="wallet-chain">1337</dd><dt>Genesis</dt><dd id="genesis-hash">—</dd>
                <dt>Registry</dt><dd id="registry-address">—</dd><dt>Controller</dt><dd id="controller-address">—</dd>
              </dl>
            </div>
          </details>
          <button type="button" class="icon-button notification-trigger" id="open-notifications" aria-label="Buka notifikasi">${icons.bell}<span class="notification-dot" id="header-unread" hidden></span></button>
          <a id="facility-operator" class="button button-secondary" href="http://127.0.0.1:8090/operator" target="_blank" rel="noopener noreferrer">Operator fasilitas</a>
          <button id="connect-wallet" class="button button-primary" type="button" disabled>${icons.wallet}<span>Hubungkan wallet</span></button>
          <details class="popover" id="wallet-menu" hidden>
            <summary class="wallet-trigger">${icons.wallet}<span id="wallet-short">Wallet</span>${icons.chevron}</summary>
            <div class="popover-body">
              <h2>Wallet terhubung</h2><dl class="technical-list"><dt>Alamat</dt><dd id="wallet-account">—</dd><dt>Saldo</dt><dd id="wallet-balance">—</dd><dt>Kredensial</dt><dd id="wallet-credential">—</dd><dt>Role eligible</dt><dd id="wallet-roles">—</dd></dl>
              <button type="button" class="button button-secondary full-width" id="disconnect-wallet">Putuskan tampilan</button>
            </div>
          </details>
        </div>
      </header>
      <main id="workspace-main" tabindex="-1">
        <div class="page-heading">
          <div><h1 id="page-title">Ringkasan</h1><p id="page-description">Metadata, izin, dan riwayat dalam satu ruang kerja.</p></div>
          <label class="role-control">Tampilan<select id="role-select" disabled><option value="observer">Umum</option></select></label>
        </div>
        <div class="wallet-status" role="status" aria-live="polite"><span id="network-blocked">Memuat koneksi…</span><span id="network-ok" hidden></span>
          <button id="switch-network" type="button" class="button button-secondary" hidden>Gunakan jaringan Besu</button>
          <a id="install-wallet" href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer" hidden>Pasang MetaMask</a>
          <button id="retry-wallet" type="button" class="button button-secondary" hidden>Coba lagi</button>
        </div>
        <section id="role-actions" class="role-actions" aria-label="Aksi utama" hidden></section>
        <details id="access-panel" class="panel access-panel" hidden>
          <summary>Kelola akses ${icons.chevron}</summary>
          <div class="access-body">
            <label>Aksi<select id="access-action"></select></label>
            <form id="access-form" autocomplete="off">
              <p id="access-help" hidden></p>
              <div id="access-fields" class="access-fields"></div>
              <div class="access-buttons">
                <button id="access-submit" class="button button-primary" type="submit"></button>
                <button id="access-receipt" class="button button-secondary" type="button" hidden>Periksa konfirmasi</button>
              </div>
            </form>
            <p id="access-result" role="status" aria-live="polite" hidden></p>
            <div id="access-next"></div>
            <div id="access-payload" hidden></div>
          </div>
        </details>
        <section class="summary-strip" id="summary-strip" aria-label="Ringkasan metadata">
          <div><span>Rekam medis</span><strong id="stat-records">—</strong><small>Metadata tercatat</small></div>
          <div><span>Permintaan darurat</span><strong id="stat-requests">—</strong><small id="stat-active">Menunggu data</small></div>
          <div><span>Peristiwa</span><strong id="stat-events">—</strong><small>Jejak aktivitas on-chain</small></div>
        </section>
        <div class="workspace-toolbar">
          <label class="search-field">${icons.search}<span class="sr-only">Cari metadata atau transaksi</span><input id="workspace-search" type="search" placeholder="Cari ID, fasilitas, atau transaksi…" maxlength="160" autocomplete="off" /></label>
          <span class="index-state" id="index-state" role="status">Memuat indeks…</span>
          <button id="refresh-data" type="button" class="icon-button" aria-label="Perbarui data">${icons.refresh}</button>
        </div>
        <div id="data-error" class="notice" role="alert" hidden></div>
        <div id="workspace-content" aria-busy="true"><div class="loading-state">Memuat metadata konsorsium…</div></div>
        <div class="pagination" id="page-controls" hidden><span id="page-label"></span><div><button id="previous-page" class="button button-secondary" type="button">Sebelumnya</button><button id="next-page" class="button button-secondary" type="button">Berikutnya</button></div></div>
        <footer class="workspace-footer"><span>Metadata sintetis · Isi rekam medis tetap di fasilitas.</span><span id="index-detail">Indeks lokal</span></footer>
      </main>
    </div>
  </div>
  <div class="toast" id="transaction-status" role="status" aria-live="polite" hidden></div>
  <script src="/assets/browser.js" defer></script>
</body>
</html>`;
}
