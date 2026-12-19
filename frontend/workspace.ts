import type { AuditEvent, AuditReviewItem, AuditRole, IndexedRecord, IndexedConsent, RequestSummary, Workspace } from "../audit/types.ts";
import type { WalletParticipantStatus } from "./integration.ts";
import type { AccessAction } from "./access.ts";
import { recordCategoryLabel } from "./record-label.ts";

type View = "overview" | "records" | "history" | "notifications" | "reviews" | "consents" | "emergencies";
const views: Record<View, { title: string; description: string }> = {
  overview: { title: "Ringkasan", description: "Metadata, izin, dan riwayat dalam satu ruang kerja." },
  records: { title: "Rekam medis", description: "Telusuri metadata rekam medis. Buka baris untuk detail." },
  consents: { title: "Izin baca", description: "Kelola consent aktif, dicabut, dan kedaluwarsa." },
  emergencies: { title: "Akses darurat", description: "Pantau keputusan oracle, scope, dan masa berlaku akses." },
  history: { title: "Riwayat akses", description: "Jejak aktivitas yang dicatat oleh kontrak konsorsium." },
  notifications: { title: "Notifikasi", description: "Pembaruan permintaan dan penggunaan akses darurat." },
  reviews: { title: "Tinjauan darurat", description: "Periksa permintaan yang pernah aktif dan prioritaskan tinjauan yang terlambat." },
};
const reviewLabels = { overdue: "Terlambat", pending: "Belum ditinjau", reviewed: "Sudah ditinjau" };
const roleNames = { observer: "Umum", patient: "Pasien", clinician: "Tenaga medis", auditor: "Auditor" };
const roleIds = { patient: "PATIENT_ROLE", clinician: "CLINICIAN_ROLE", auditor: "AUDITOR_ROLE" } as const;
const labels: Record<string, string> = {
  RecordRegistered: "Rekam medis didaftarkan", RecordDeactivated: "Rekam medis dinonaktifkan",
  ConsentGranted: "Consent diberikan", ConsentRevoked: "Consent dicabut",
  EmergencyRequested: "Akses darurat diminta", EmergencyResolved: "Keputusan oracle tercatat",
  EmergencyClosed: "Akses darurat ditutup", EmergencyReviewed: "Review auditor tercatat",
  AccessAuthorized: "Otorisasi baca tercatat", FacilityRegistered: "Fasilitas didaftarkan",
  FacilityStatusChanged: "Status fasilitas diperbarui", ParticipantRegistered: "Peserta didaftarkan",
  ParticipantUpdated: "Kredensial diperbarui", RoleGranted: "Role diberikan", RoleRevoked: "Role dicabut",
};
const fieldNames: Record<string, string> = {
  patient: "Pasien", clinician: "Tenaga medis", facilityId: "Fasilitas", actor: "Pelaksana", account: "Akun",
  recordId: "ID rekam medis", consentId: "ID consent", requestId: "ID permintaan", gateway: "Gateway",
  oracle: "Oracle", auditor: "Auditor", approved: "Disetujui", activatedAt: "Waktu aktivasi", expiresAt: "Batas waktu",
  requestHash: "Hash permintaan", attestationHash: "Hash attestation", accessId: "ID akses", mode: "Mode baca",
  grantId: "ID grant", verdict: "Hasil review", reportCommitment: "Komitmen laporan", ciphertextHash: "Hash ciphertext",
  closureCode: "Kode penutupan", timestamp: "Timestamp", validUntil: "Batas kredensial", role: "Role", sender: "Pengirim",
};
const paths = {
  record: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h5"/>',
  chevron: '<path d="m8 10 4 4 4-4"/>',
  activity: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
};

export function shortId(value: string) { return value.length > 16 ? `${value.slice(0, 7)}…${value.slice(-5)}` : value; }

export function createWorkspaceView(config: {
  document: Document; fetchImpl: typeof fetch; storage?: Pick<Storage, "getItem" | "setItem">; pollMs?: number;
  onProfile?: (profile: WalletParticipantStatus | undefined, role: AuditRole) => void;
  onAccess?: (action: AccessAction, fields: Record<string, string>) => void;
  onSuggestions?: (records: IndexedRecord[], clinicians: NonNullable<Workspace["clinicians"]>) => void;
}) {
  const { document, fetchImpl } = config;
  const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const content = get("workspace-content");
  let profile: WalletParticipantStatus | undefined;
  let role: AuditRole = "observer";
  let view: View = "overview";
  let page = 1;
  let search = "";
  let epoch = 0;
  let destroyed = false;
  let data: Workspace | undefined;
  let debounce: ReturnType<typeof setTimeout>;
  let previousRows = new Map<string, HTMLDetailsElement>();

  function retainRow(row: HTMLDetailsElement, key: string, value: string) {
    row.dataset.rowKey = key;
    row.dataset.rowValue = value;
    const previous = previousRows.get(key);
    if (!previous) return row;
    if (previous.dataset.rowValue === value) return previous;
    row.open = previous.open;
    return row;
  }

  function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string) {
    const element = document.createElement(tag);
    element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }
  function icon(name: keyof typeof paths, className = "") {
    const wrapper = document.createElement("span");
    wrapper.innerHTML = `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
    return wrapper.firstElementChild!;
  }
  function empty(title: string, description: string) {
    const box = node("div", "empty-state");
    box.append(icon("record"), node("strong", "", title), node("p", "", description));
    return box;
  }
  function details(fields: [string, string][]) {
    const list = node("dl", "detail-grid");
    for (const [label, value] of fields) list.append(node("dt", "", label), node("dd", "", value));
    return list;
  }
  function recordRow(record: IndexedRecord) {
    const row = node("details", "record-row");
    const summary = node("summary", "record-summary");
    const identity = node("span", "record-identity");
    const name = node("span");
    name.append(node("span", "primary-text", recordCategoryLabel(record.categoryCode)), node("span", "secondary-text", shortId(record.recordId)));
    identity.append(icon("record"), name);
    summary.append(identity, node("span", "secondary-column secondary-text data-value", shortId(record.facilityId)),
      node("span", record.active ? "tag" : "tag tag-muted", record.active ? "Aktif" : "Nonaktif"), icon("chevron", "expand-icon"));
    row.append(summary, details([
      ["ID rekam medis", record.recordId], ["Pasien", record.patient], ["Fasilitas penerbit", record.facilityId],
      ["Kategori", `${recordCategoryLabel(record.categoryCode)} (${record.categoryCode})`], ["Hash ciphertext", record.ciphertextHash],
    ]));
    if (record.active && role === "patient") {
      rowAction(row, "preview", "Lihat isi rekam medis", { recordId: record.recordId });
      rowAction(row, "grant", "Beri izin baca", { recordId: record.recordId });
    }
    if (record.active && role === "clinician") rowAction(row, "read", "Baca rekam medis", { recordId: record.recordId });
    return retainRow(row, `record:${record.recordId}`, JSON.stringify(record));
  }
  function rowAction(row: HTMLDetailsElement, action: AccessAction, label: string, fields: Record<string, string>) {
    const button = node("button", "button button-secondary row-action", label);
    button.type = "button";
    button.addEventListener("click", () => config.onAccess?.(action, fields));
    row.append(button);
  }
  function readKey() {
    return profile && data ? `rme:read:${data.domain.genesisHash}:${data.domain.controller}:${profile.account.toLowerCase()}` : undefined;
  }
  function readIds() {
    try {
      const key = readKey();
      const parsed: unknown = key ? JSON.parse(config.storage?.getItem(key) ?? "[]") : [];
      return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string").slice(-1_000) : []);
    } catch { return new Set<string>(); }
  }
  function markRead(ids: string[]) {
    const key = readKey();
    if (!key) return;
    const next = [...new Set([...readIds(), ...ids])].slice(-1_000);
    try { config.storage?.setItem(key, JSON.stringify(next)); } catch { /* Read metadata remains available when browser storage is disabled. */ }
    updateUnread();
  }
  function updateUnread() {
    const read = readIds();
    const count = profile && data ? data.notifications.items.filter((event) => !read.has(event.id)).length : 0;
    get("nav-unread").textContent = String(count);
    get("nav-unread").hidden = count === 0;
    get("header-unread").hidden = count === 0;
    get("open-notifications").setAttribute("aria-label", count ? `Buka notifikasi, ${count} belum dibaca` : "Buka notifikasi");
  }
  function activityRow(event: AuditEvent, notification = false) {
    const unread = notification && !readIds().has(event.id);
    const row = node("details", `activity-row${unread ? " unread" : ""}`);
    const summary = node("summary", "activity-summary");
    const copy = node("span", "activity-copy");
    let title = labels[event.name] ?? event.name;
    if (event.name === "EmergencyResolved") title = event.args.approved ? "Akses darurat disetujui" : "Akses darurat ditolak";
    copy.append(node("span", "primary-text", title));
    const subject = event.args.recordId ? `Rekam medis ${shortId(String(event.args.recordId))}`
      : event.args.requestId ? `Permintaan #${event.args.requestId}` : `Transaksi ${shortId(event.transactionHash)}`;
    copy.append(node("span", "secondary-text", subject));
    const time = node("time", "", new Intl.DateTimeFormat("id-ID", {
      day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok",
    }).format(new Date(event.timestamp * 1_000)));
    time.dateTime = new Date(event.timestamp * 1_000).toISOString();
    copy.append(time);
    const badge = node("span", "tag", "Belum dibaca");
    if (unread) copy.append(badge);
    summary.append(icon("activity"), copy, icon("chevron", "expand-icon"));
    const fields: [string, string][] = [["Transaksi", event.transactionHash], ["Blok", event.blockNumber], ["Peristiwa", event.name]];
    for (const [key, value] of Object.entries(event.args)) fields.push([
      fieldNames[key] ?? key, typeof value === "boolean" ? value ? "Ya" : "Tidak" : typeof value === "object" ? JSON.stringify(value) : String(value),
    ]);
    if (event.name === "AccessAuthorized") fields.push(["Makna", "Otorisasi on-chain; bukan bukti pengiriman rekam medis."]);
    row.append(summary, details(fields));
    const { consentId, recordId, requestId, clinician, patient } = event.args;
    if (event.name === "ConsentGranted" && !data?.consents && role === "patient" && patient === profile?.account.toLowerCase()) {
      rowAction(row, "revoke", "Cabut izin baca", { id: String(consentId) });
    }
    if (event.name === "ConsentGranted" && !data?.consents && role === "clinician" && clinician === profile?.account.toLowerCase()) {
      rowAction(row, "read", "Baca dengan izin ini", { id: String(consentId), recordId: String(recordId), mode: "0" });
    }
    if (requestId && (role === "patient" || role === "clinician")) {
      rowAction(row, "status", "Periksa status permintaan", { id: String(requestId) });
    }
    const emergencyId = requestId ?? (event.name === "AccessAuthorized" && event.args.mode === 1 ? event.args.grantId : undefined);
    if (emergencyId && role === "auditor") {
      rowAction(row, "status", "Periksa status permintaan", { id: String(emergencyId) });
    }
    row.addEventListener("toggle", () => {
      if (row.open && notification) {
        markRead([event.id]);
        row.classList.remove("unread");
        badge.remove();
      }
    });
    return retainRow(row, `${notification ? "notification" : "event"}:${event.id}`, JSON.stringify([event, unread]));
  }
  function panel(title: string, caption: string, action?: { label: string; run: () => void }) {
    const section = node("section", "panel");
    const header = node("div", "panel-heading");
    const heading = node("div");
    heading.append(node("h2", "", title));
    if (caption) heading.append(node("p", "", caption));
    header.append(heading);
    if (action) {
      const button = node("button", "button button-plain", action.label);
      button.type = "button";
      button.dataset.panelAction = title;
      button.addEventListener("click", action.run);
      header.append(button);
    }
    section.append(header);
    return section;
  }
  function reviewRow(item: AuditReviewItem) {
    const row = node("details", "activity-row");
    const summary = node("summary", "activity-summary");
    const label = node("span", "activity-copy");
    label.append(node("strong", "primary-text", `Permintaan #${item.requestId}`),
      node("span", "secondary-text", `${item.recordIds.length} rekam medis · ${item.authorizations} otorisasi baca tercatat`));
    summary.append(label, node("span", "tag", reviewLabels[item.status]), icon("chevron", "expand-icon"));
    row.append(summary, details([
      ["Pasien", item.patient], ["Tenaga medis pemohon", item.clinician], ["Fasilitas pemohon", item.facilityId],
      ["Target tinjauan", new Date(item.reviewDueAt * 1_000).toLocaleString("id-ID")],
    ]));
    rowAction(row, "status", "Periksa status permintaan", { id: item.requestId });
    return retainRow(row, `review:${item.requestId}`, JSON.stringify(item));
  }
  const timestamp = (value: number) => value ? new Date(value * 1_000).toLocaleString("id-ID") : "—";
  function consentRow(item: IndexedConsent) {
    const row = node("details", "activity-row");
    const summary = node("summary", "activity-summary");
    const labels = { active: "Aktif", expired: "Kedaluwarsa", revoked: "Dicabut" };
    summary.append(node("strong", "activity-copy", `Izin #${item.consentId} · ${recordCategoryLabel(item.categoryCode)}`), node("span", "tag", labels[item.status]));
    row.append(summary, details([["Pasien", item.patient], ["Tenaga medis", item.clinician], ["Rekam medis", `${recordCategoryLabel(item.categoryCode)} · ${item.recordId}`],
      ["Berlaku hingga", timestamp(item.expiresAt)], ["Transaksi grant", item.transactionHash]]));
    if (item.status === "active" && role === "patient") rowAction(row, "revoke", "Cabut izin", { id: item.consentId });
    if (item.status === "active" && role === "clinician") rowAction(row, "read", "Periksa dan baca", { id: item.consentId, recordId: item.recordId, mode: "0" });
    return retainRow(row, `consent:${item.consentId}`, JSON.stringify(item));
  }
  function emergencyRow(item: RequestSummary) {
    const row = node("details", "activity-row");
    const summary = node("summary", "activity-summary");
    const labels = { pending: "Menunggu oracle", rejected: "Ditolak", active: "Aktif", closed: "Ditutup", expired: "Kedaluwarsa" };
    const expiry = item.effectiveStatus === "pending" ? item.decisionDeadline : item.effectiveStatus === "active" ? item.expiresAt : 0;
    const timeLeft = expiry && data?.status.chainTimestamp !== undefined ? Math.max(0, expiry - data.status.chainTimestamp) : undefined;
    summary.append(node("strong", "activity-copy", `Permintaan #${item.requestId} · ${item.recordIds.length} rekam medis`), node("span", "tag", `${labels[item.effectiveStatus]}${timeLeft !== undefined ? ` · ${timeLeft} detik` : ""}`));
    row.append(summary, details([["Pasien", item.patient], ["Tenaga medis", item.clinician], ["Scope", item.recordIds.map((id) => `${recordCategoryLabel(item.recordCategories?.[id])} · ${id}`).join("\n")],
      ["Batas keputusan oracle", timestamp(item.decisionDeadline)], ["Akses berlaku hingga", timestamp(item.expiresAt)], ["Transaksi request", item.transactionHash]]));
    rowAction(row, "status", "Periksa status dan aksi", { id: item.requestId });
    if (item.effectiveStatus === "active" && role === "clinician") {
      for (const recordId of item.recordIds) rowAction(row, "read", `Baca ${recordCategoryLabel(item.recordCategories?.[recordId])}`, { id: item.requestId, recordId, mode: "1" });
    }
    if (item.effectiveStatus === "active" && role !== "auditor") rowAction(row, "close", "Tutup akses", { id: item.requestId });
    return retainRow(row, `emergency:${item.requestId}`, JSON.stringify([item, timeLeft]));
  }
  function render() {
    if (!data) return;
    config.onSuggestions?.(data.records.items, data.clinicians ?? []);
    previousRows = new Map([...content.querySelectorAll<HTMLDetailsElement>("details[data-row-key]")]
      .map((row) => [row.dataset.rowKey!, row]));
    const focused = content.contains(document.activeElement) ? document.activeElement as HTMLElement : undefined;
    const focusedRow = focused?.closest<HTMLDetailsElement>("details[data-row-key]")?.dataset.rowKey;
    get("stat-records").textContent = String(data.stats.records);
    get("stat-requests").textContent = String(data.stats.requests);
    get("stat-events").textContent = String(data.stats.events);
    get("stat-active").textContent = `${data.stats.activeRequests} grant belum berakhir`;
    get("index-state").textContent = data.status.stale ? "Indeks belum mutakhir" : "Indeks tersinkron";
    get("index-detail").textContent = `Blok terakhir ${data.status.lastBlock} · chain ${data.domain.chainId}`;
    get("data-error").hidden = !data.status.stale;
    if (data.status.stale) get("data-error").textContent = "Sinkronisasi indeks tertunda. Data tersimpan ditampilkan; periksa koneksi Besu lalu perbarui.";
    const records = panel("Rekam medis", `${data.records.total} metadata${profile ? " pada tampilan ini" : " konsorsium"}`,
      view === "overview" ? { label: "Lihat semua", run: () => navigate("records") } : undefined);
    const columns = node("div", "list-heading");
    columns.setAttribute("aria-hidden", "true");
    columns.append(node("span", "", "Identitas"), node("span", "secondary-column", "Fasilitas"), node("span", "", "Status"), node("span"));
    records.append(columns);
    const recordItems = data.records.items.slice(0, view === "overview" ? 5 : 12);
    if (!recordItems.length) records.append(empty("Belum ada rekam medis", search ? "Coba kata pencarian lain." : "Metadata akan muncul setelah didaftarkan untuk tampilan ini."));
    else records.append(...recordItems.map(recordRow));
    const activity = panel("Aktivitas terbaru", "Peristiwa dari ledger konsorsium",
      view === "overview" ? { label: "Lihat semua", run: () => navigate("history") } : undefined);
    const historyItems = data.history.items.slice(0, view === "overview" ? 4 : 12);
    if (!historyItems.length) activity.append(empty("Belum ada aktivitas", search ? "Tidak ada peristiwa yang cocok." : "Peristiwa terkonfirmasi akan ditampilkan di sini."));
    else activity.append(...historyItems.map((event) => activityRow(event)));
    content.replaceChildren();
    if (view === "overview") {
      const grid = node("div", "overview-grid");
      grid.append(records, activity);
      content.append(grid);
    } else if (view === "records") content.append(records);
    else if (view === "history") content.append(activity);
    else if (view === "consents" || view === "emergencies") {
      const list = view === "consents" ? panel("Daftar izin", `${data.consents?.total ?? 0} izin tercatat`)
        : panel("Permintaan darurat", `${data.requests?.total ?? 0} permintaan tercatat`);
      const rows = view === "consents" ? data.consents?.items.map(consentRow) : data.requests?.items.map(emergencyRow);
      if (rows?.length) list.append(...rows);
      else list.append(empty("Belum ada data", "Aksi terkonfirmasi akan muncul setelah sinkronisasi."));
      content.append(list);
    } else if (view === "reviews") {
      const reviews = panel("Daftar tinjauan", `${data.reviews?.total ?? 0} permintaan pernah aktif`);
      if (!data.reviews?.items.length) {
        reviews.append(empty("Belum ada permintaan untuk ditinjau", search ? "Coba kata pencarian lain." : "Permintaan muncul setelah diaktifkan."));
      } else reviews.append(...data.reviews.items.map(reviewRow));
      content.append(reviews);
    }
    else {
      const notifications = panel("Pembaruan akses darurat", profile ? `${data.notifications.total} peristiwa, hingga 100 terbaru` : "Notifikasi pribadi",
        profile && data.notifications.items.length ? { label: "Tandai dibaca", run: () => { markRead(data!.notifications.items.map((event) => event.id)); render(); } } : undefined);
      if (!profile) notifications.append(empty("Hubungkan wallet Anda", "Notifikasi pribadi mengikuti akun dan role yang terverifikasi."));
      else if (!data.notifications.items.length) notifications.append(empty("Belum ada notifikasi", "Permintaan dan penggunaan akses darurat akan muncul di sini."));
      else notifications.append(...data.notifications.items.map((event) => activityRow(event, true)));
      content.append(notifications);
    }
    if (focused) {
      const replacement = focused.isConnected ? focused : focusedRow
        ? [...content.querySelectorAll<HTMLDetailsElement>("details[data-row-key]")]
          .find((row) => row.dataset.rowKey === focusedRow)?.querySelector<HTMLElement>("summary")
        : [...content.querySelectorAll<HTMLElement>("[data-panel-action]")]
          .find((button) => button.dataset.panelAction === focused.dataset.panelAction);
      replacement?.focus({ preventScroll: true });
    }
    previousRows.clear();
    const paginated = view === "reviews" ? data.reviews : view === "consents" ? data.consents
      : view === "emergencies" ? data.requests : view === "records" ? data.records : data.history;
    const pages = paginated?.pages ?? 1;
    get("page-controls").hidden = view === "overview" || view === "notifications" || pages <= 1;
    get("page-label").textContent = `Halaman ${page} dari ${pages}`;
    get<HTMLButtonElement>("previous-page").disabled = page <= 1;
    get<HTMLButtonElement>("next-page").disabled = page >= pages;
    content.setAttribute("aria-busy", "false");
    updateUnread();
  }
  async function load(loading = false) {
    const request = ++epoch;
    if (loading) {
      content.setAttribute("aria-busy", "true");
      content.replaceChildren(node("div", "loading-state", "Memuat metadata…"));
    }
    const params = new URLSearchParams({ role, page: String(page), limit: "12", q: search });
    if (profile) params.set("account", profile.account);
    try {
      const response = await fetchImpl(`/api/workspace?${params}`, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
      if (!response.ok) throw new Error("Workspace API unavailable");
      const next = await response.json() as Workspace;
      if (request !== epoch || destroyed) return;
      data = next;
      render();
    } catch {
      if (request !== epoch || destroyed) return;
      get("data-error").hidden = false;
      get("data-error").textContent = "Data belum dapat dimuat. Pastikan frontend dan Besu berjalan, lalu pilih Perbarui data.";
      get("index-state").textContent = "Sinkronisasi tidak tersedia";
      content.setAttribute("aria-busy", "false");
      if (loading || !data) content.replaceChildren(empty("Data belum tersedia", "Coba perbarui setelah koneksi pulih."));
    }
  }
  function setView(next: View) {
    view = next;
    page = 1;
    get("page-title").textContent = views[view].title;
    get("current-section").textContent = views[view].title;
    get("page-description").textContent = views[view].description;
    get("summary-strip").hidden = view !== "overview";
    get<HTMLInputElement>("workspace-search").disabled = view === "notifications";
    for (const button of document.querySelectorAll<HTMLElement>("[data-view]")) {
      if (button.dataset.view === view) button.setAttribute("aria-current", "page"); else button.removeAttribute("aria-current");
    }
  }
  function navigate(next: View) {
    if (next === "reviews" && role !== "auditor") return;
    if (["consents", "emergencies"].includes(next) && role === "observer") return;
    setView(next);
    void load(true);
  }
  function updateRoleView() {
    get("review-nav").hidden = role !== "auditor";
    get("consent-nav").hidden = role !== "patient" && role !== "clinician";
    get("emergency-nav").hidden = role === "observer";
    if (role !== "auditor" && view === "reviews") setView("overview");
    if ((role === "observer" && ["consents", "emergencies"].includes(view)) || (role === "auditor" && view === "consents")) setView("overview");
    const actionPanel = get("role-actions");
    actionPanel.replaceChildren();
    actionPanel.hidden = role === "observer";
    const add = (label: string, run: () => void) => {
      const button = node("button", "button button-secondary", label);
      button.type = "button"; button.addEventListener("click", run); actionPanel.append(button);
    };
    if (role === "patient") { add("Beri izin baca", () => config.onAccess?.("grant", {})); add("Kelola izin", () => navigate("consents")); }
    if (role === "clinician") { add("Ajukan akses darurat", () => config.onAccess?.("request", {})); add("Izin baca", () => navigate("consents")); }
    if (role === "auditor") add("Buka antrean tinjauan", () => navigate("reviews"));
    if (role !== "observer") add("Pantau akses darurat", () => navigate("emergencies"));
  }
  for (const button of document.querySelectorAll<HTMLElement>("[data-view]")) {
    button.addEventListener("click", () => navigate(button.dataset.view as View));
  }
  document.querySelector(".brand")?.addEventListener("click", (event) => { event.preventDefault(); navigate("overview"); });
  get("open-notifications").addEventListener("click", () => navigate("notifications"));
  get("refresh-data").addEventListener("click", () => { void load(true); });
  get("previous-page").addEventListener("click", () => { if (page > 1) { page -= 1; void load(true); } });
  get("next-page").addEventListener("click", () => { page += 1; void load(true); });
  get("workspace-search").addEventListener("input", () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => { search = get<HTMLInputElement>("workspace-search").value; page = 1; void load(true); }, 200);
  });
  get("role-select").addEventListener("change", () => {
    role = get<HTMLSelectElement>("role-select").value as AuditRole;
    updateRoleView();
    config.onProfile?.(profile, role);
    page = 1;
    void load(true);
  });
  const timer = setInterval(() => { void load(); }, config.pollMs ?? 10_000);
  timer.unref?.();
  void load(true);
  return {
    setProfile(next?: WalletParticipantStatus) {
      const sameAccount = next?.account === profile?.account;
      profile = next;
      config.onSuggestions?.([], []);
      const available: AuditRole[] = next ? (Object.keys(roleIds) as (keyof typeof roleIds)[])
        .filter((key) => next.eligibleRoles.includes(roleIds[key])) : [];
      if (!available.includes(role) || !sameAccount) role = available[0] ?? "observer";
      updateRoleView();
      const select = get<HTMLSelectElement>("role-select");
      select.replaceChildren(...(available.length ? available : ["observer" as const]).map((key) => {
        const option = node("option", "", roleNames[key]); option.value = key; option.selected = key === role; return option;
      }));
      select.disabled = available.length < 2;
      config.onProfile?.(profile, role);
      page = 1;
      data = undefined;
      for (const id of ["stat-records", "stat-requests", "stat-events"]) get(id).textContent = "—";
      updateUnread();
      void load(true);
    },
    refresh() { if (!destroyed) void load(); },
    destroy() { destroyed = true; epoch += 1; clearInterval(timer); clearTimeout(debounce); },
  };
}
