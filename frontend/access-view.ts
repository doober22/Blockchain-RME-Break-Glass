import type { WalletParticipantStatus } from "./integration.ts";
import { parseEmergencyHandoff, prepareReviewReport, type AccessAction, type AccessRole, type createAccessActions } from "./access.ts";
import type { TransactionState } from "./transactions.ts";
import type { IndexedRecord, Workspace } from "../audit/types.ts";
import { recordCategoryLabel } from "./record-label.ts";

const labels: Record<AccessAction, string> = {
  grant: "Beri izin baca",
  revoke: "Cabut izin baca",
  request: "Ajukan akses darurat",
  close: "Tutup akses darurat",
  status: "Periksa status permintaan",
  read: "Baca rekam medis",
  preview: "Lihat isi rekam medis",
  review: "Kirim tinjauan",
};
type Field = { name: string; label: string; max?: number; numeric?: boolean; value?: string; multiline?: boolean; type?: string };
const record: Field = { name: "recordId", label: "ID rekam medis", max: 66 };
const requestId: Field = { name: "id", label: "ID permintaan", max: 78, numeric: true };
const fields: Record<AccessAction, Field[]> = {
  grant: [
    record, { name: "clinician", label: "Alamat wallet tenaga medis", max: 42 },
    { name: "expiresAt", label: "Berlaku hingga (waktu lokal)", type: "datetime-local" },
  ],
  revoke: [{ ...requestId, label: "ID izin" }],
  request: [
    { name: "patient", label: "Alamat wallet pasien", max: 42 },
    { name: "recordIds", label: "1–20 ID rekam medis, pisahkan dengan spasi atau baris baru", max: 1_400, multiline: true },
    { name: "encounter", label: "ID encounter dari fasilitas", max: 66 },
    { name: "evidence", label: "Komitmen bukti dari fasilitas", max: 66 },
    { name: "reason", label: "Kode alasan (1–65.535)", numeric: true, max: 5 },
    { name: "duration", label: "Durasi akses (1–900 detik)", numeric: true, max: 3, value: "900" },
  ],
  close: [requestId, { name: "reason", label: "Kode penutupan (0–65.534)", numeric: true, max: 5, value: "0" }],
  status: [requestId],
  read: [record, { ...requestId, label: "ID izin atau permintaan" }],
  preview: [record],
  review: [requestId, { name: "commitment", label: "Komitmen laporan (32 byte)", max: 66 }],
};
const descriptions: Partial<Record<AccessAction, string>> = {
  request: "Gunakan ID encounter dan komitmen yang disediakan fasilitas. Oracle akan memeriksa permintaan.",
  read: "Pilih jenis akses sesuai ID. Konfirmasikan tanda tangan challenge dari gateway di wallet.",
  preview: "Pratinjau pribadi pasien. Gateway memeriksa kepemilikan sebelum membuka isi rekam medis.",
  review: "Tinjauan hanya dapat dikirim sekali. Gunakan komitmen laporan dari pemeriksaan di luar chain. Dugaan penyalahgunaan menutup grant yang masih berstatus aktif.",
};

export function createAccessView(config: {
  document: Document;
  actions: ReturnType<typeof createAccessActions>;
  refreshReceipt: () => Promise<TransactionState>;
  getTransaction: () => TransactionState;
}) {
  const { document } = config;
  const section = document.getElementById("access-panel") as HTMLDetailsElement;
  const select = document.getElementById("access-action") as HTMLSelectElement;
  const form = document.getElementById("access-form") as HTMLFormElement;
  const fieldset = document.getElementById("access-fields")!;
  const help = document.getElementById("access-help")!;
  const submit = document.getElementById("access-submit") as HTMLButtonElement;
  const status = document.getElementById("access-result")!;
  const nextActions = document.getElementById("access-next")!;
  const payload = document.getElementById("access-payload")!;
  const receipt = document.getElementById("access-receipt") as HTMLButtonElement;
  let profile: WalletParticipantStatus | undefined;
  let role: AccessRole = "observer";
  let session = new AbortController();
  let busy = false;
  let available: AccessAction[] = [];
  let countdown: ReturnType<typeof setInterval> | undefined;
  let records: IndexedRecord[] = [];
  let clinicians: NonNullable<Workspace["clinicians"]> = [];
  let reviewedGrantKey: string | undefined;

  function values() {
    return Object.fromEntries([...form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("[name]")]
      .map((field) => [field.name, field.value.trim()]));
  }

  function resetGrantReview() {
    reviewedGrantKey = undefined;
    document.getElementById("consent-confirmation")?.remove();
    if (select.value === "grant") submit.textContent = "Tinjau izin baca";
  }

  function updateSuggestions() {
    const lists = [["recordId", records.filter((item) => item.active).map((item) => ({ value: item.recordId, label: recordCategoryLabel(item.categoryCode) }))],
      ["clinician", clinicians.map((item) => ({ value: item.account, label: "Tenaga medis terdaftar" }))]] as const;
    for (const [name, options] of lists) {
      const list = fieldset.querySelector<HTMLDataListElement>(`#suggest-${name}`);
      if (list) list.replaceChildren(...options.map(({ value, label }) => { const option = document.createElement("option"); option.value = value; option.label = label; return option; }));
    }
  }

  function show(message: string) {
    status.textContent = message;
    status.hidden = !message;
  }

  function clearResult() {
    show("");
    nextActions.replaceChildren();
    payload.replaceChildren();
    payload.hidden = true;
  }

  function updateControls() {
    const transaction = config.getTransaction();
    const transactionAction = !["read", "preview", "status"].includes(select.value);
    const pending = transaction.status === "submitted";
    submit.disabled = busy || (transactionAction && (pending || transaction.status === "awaiting_signature"));
    receipt.hidden = !pending || transaction.account !== profile?.account;
    receipt.disabled = busy;
  }

  function renderFields(prefill: Record<string, string> = {}) {
    clearInterval(countdown);
    resetGrantReview();
    const action = select.value as AccessAction;
    fieldset.replaceChildren();
    help.textContent = descriptions[action] ?? "";
    help.hidden = !help.textContent;
    if (!available.includes(action)) return;
    if (action === "request") {
      const label = document.createElement("label");
      label.textContent = "Handoff JSON dari operator fasilitas (opsional untuk input manual)";
      const input = document.createElement("textarea");
      input.name = "handoff"; input.value = prefill.handoff ?? ""; input.maxLength = 4_096;
      label.append(input);
      const importButton = document.createElement("button");
      importButton.type = "button"; importButton.className = "button button-secondary"; importButton.textContent = "Isi dari handoff";
      importButton.addEventListener("click", () => {
        try {
          if (!profile) return;
          const data = parseEmergencyHandoff(input.value, profile.account);
          if (data.expires <= Date.now()) throw new Error("Assessment fasilitas kedaluwarsa. Minta handoff baru.");
          renderFields({ handoff: input.value, patient: data.patient, recordIds: data.recordId, encounter: data.encounter,
            evidence: data.evidence, reason: "1", duration: "300" });
          show("Handoff dimuat. Periksa scope, lalu konfirmasikan di wallet.");
        } catch (error) { show(error instanceof Error ? error.message : "Handoff tidak valid."); }
      });
      label.append(importButton);
      if (prefill.handoff && profile) {
        const expiry = parseEmergencyHandoff(prefill.handoff, profile.account).expires;
        const validity = document.createElement("span");
        const renderTime = () => { validity.textContent = `Assessment: ${Math.max(0, Math.ceil((expiry - Date.now()) / 1_000))} detik tersisa · batas keputusan kontrak 120 detik · akses maksimal 900 detik`; };
        renderTime(); countdown = setInterval(renderTime, 1_000); label.append(validity);
      }
      fieldset.append(label);
    }
    if (action === "read") {
      const label = document.createElement("label");
      label.textContent = "Jenis akses";
      const mode = document.createElement("select");
      mode.name = "mode";
      for (const [value, name] of [["0", "Izin normal"], ["1", "Akses darurat"]]) {
        mode.add(new Option(name, value));
      }
      mode.value = prefill.mode ?? "0";
      label.append(mode);
      fieldset.append(label);
    }
    for (const field of fields[action]) {
      const label = document.createElement("label");
      label.textContent = field.label;
      const input = document.createElement(field.multiline ? "textarea" : "input");
      input.name = field.name;
      input.required = true;
      input.autocomplete = "off";
      input.spellcheck = false;
      if (input.tagName === "INPUT" && field.type) (input as HTMLInputElement).type = field.type;
      input.value = prefill[field.name] ?? field.value ?? "";
      if (action === "request" && prefill.handoff && ["patient", "recordIds", "encounter", "evidence"].includes(field.name)) input.readOnly = true;
      if (field.max) input.maxLength = field.max;
      if (field.numeric) input.inputMode = "numeric";
      label.append(input);
      if (input.tagName === "INPUT" && ["recordId", "clinician"].includes(field.name)) {
        const list = document.createElement("datalist"); list.id = `suggest-${field.name}`;
        input.setAttribute("list", list.id); label.append(list);
      }
      fieldset.append(label);
    }
    if (action === "review") {
      const label = document.createElement("label");
      label.textContent = "Hasil tinjauan";
      const verdict = document.createElement("select");
      verdict.name = "verdict";
      verdict.required = true;
      verdict.add(new Option("Pilih hasil tinjauan", ""));
      verdict.add(new Option("Valid", "0"));
      verdict.add(new Option("Dugaan penyalahgunaan", "1"));
      label.append(verdict);
      fieldset.append(label);
      const reportLabel = document.createElement("label");
      reportLabel.textContent = "Laporan tinjauan (disimpan di luar chain)";
      const report = document.createElement("textarea"); report.name = "report"; report.maxLength = 8_000;
      reportLabel.append(report);
      const generate = document.createElement("button"); generate.type = "button"; generate.className = "button button-secondary"; generate.textContent = "Buat komitmen laporan";
      const download = document.createElement("button"); download.type = "button"; download.className = "button button-secondary"; download.textContent = "Unduh laporan JSON";
      const reportData = () => prepareReviewReport((form.elements.namedItem("id") as HTMLInputElement).value, profile!.account, verdict.value, report.value);
      generate.addEventListener("click", () => {
        try { (form.elements.namedItem("commitment") as HTMLInputElement).value = reportData().commitment; show("Komitmen siap. Unduh laporan untuk menyimpan isi di luar chain."); }
        catch (error) { show((error as Error).message); }
      });
      download.addEventListener("click", () => {
        try {
          const data = reportData(); const url = URL.createObjectURL(new Blob([data.report], { type: "application/json" }));
          const link = document.createElement("a"); link.href = url; link.download = "rme-review.json"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1_000);
        } catch (error) { show((error as Error).message); }
      });
      reportLabel.append(generate, download); fieldset.append(reportLabel);
    }
    submit.textContent = action === "grant" ? "Tinjau izin baca" : labels[action];
    updateSuggestions();
    updateControls();
  }

  select.addEventListener("change", () => {
    clearResult();
    renderFields();
  });

  form.addEventListener("input", () => { if (select.value === "grant" && reviewedGrantKey) resetGrantReview(); });
  form.addEventListener("change", () => { if (select.value === "grant" && reviewedGrantKey) resetGrantReview(); });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const action = select.value as AccessAction;
    if (!profile || !available.includes(action) || submit.disabled) return;
    const { signal } = session;
    const fields = values();
    const signingGrant = action === "grant" && reviewedGrantKey === JSON.stringify(fields);
    const grantInputs = signingGrant ? [...fieldset.querySelectorAll<HTMLInputElement>("input")] : [];
    for (const input of grantInputs) input.disabled = true;
    busy = true;
    select.disabled = true;
    clearResult();
    show("Memeriksa wallet dan jaringan…");
    updateControls();
    try {
      if (action === "grant") {
        const key = JSON.stringify(fields);
        if (reviewedGrantKey !== key) {
          const reviewed = await config.actions.prepareGrant(fields, { profile, role, signal });
          if (signal.aborted || JSON.stringify(values()) !== key) { resetGrantReview(); show("Data berubah. Tinjau izin baca kembali."); return; }
          resetGrantReview();
          const review = document.createElement("section");
          review.id = "consent-confirmation"; review.className = "consent-confirmation";
          const title = document.createElement("h3"); title.textContent = `Bagikan ${reviewed.title}`;
          const details = document.createElement("dl"); details.className = "detail-grid review-detail";
          const summary = [["Rekam medis", reviewed.title], ["ID rekam medis", reviewed.recordId], ["Tenaga medis", reviewed.clinician],
            ["Berlaku hingga", new Date(Number(reviewed.expiresAt) * 1000).toLocaleString("id-ID")], ["Scope", "Hanya satu rekam medis yang dipilih"]];
          for (const [label, value] of summary) { const term = document.createElement("dt"); term.textContent = label!; const data = document.createElement("dd"); data.textContent = value!; details.append(term, data); }
          review.append(title, details); fieldset.append(review);
          reviewedGrantKey = key; submit.textContent = "Tanda tangani izin baca";
          show("Periksa rincian izin ini. Lanjutkan jika Anda setuju untuk membagikan record tersebut.");
          return;
        }
      }
      const result = await config.actions.submit(action, fields, { profile, role, signal },
        (message) => { if (!signal.aborted) show(message); });
      if (signal.aborted) return;
      show(result.message);
      if (action === "grant") { reviewedGrantKey = undefined; submit.textContent = "Tinjau izin baca"; }
      if (action === "preview" && result.payload) {
        const follow = document.createElement("button"); follow.type = "button"; follow.className = "button button-secondary";
        follow.textContent = "Beri izin baca untuk rekam medis ini";
        follow.addEventListener("click", () => open("grant", { recordId: fields.recordId })); nextActions.append(follow);
      }
      if (result.objectId && action === "request") {
        select.value = "status";
        renderFields({ id: result.objectId });
        const follow = document.createElement("button"); follow.type = "button"; follow.className = "button button-secondary"; follow.textContent = `Pantau permintaan #${result.objectId}`;
        follow.addEventListener("click", () => { open("status", { id: result.objectId! }); submit.click(); }); nextActions.append(follow);
      }
      if (result.request) {
        const request = result.request;
        const button = (label: string, run: () => void) => {
          const element = document.createElement("button");
          element.type = "button";
          element.className = "button button-secondary";
          element.textContent = label;
          element.addEventListener("click", run);
          return element;
        };
        if (request.reviewDetails) {
          const details = document.createElement("dl");
          details.className = "detail-grid review-detail";
          for (const [label, value] of request.reviewDetails) {
            const term = document.createElement("dt");
            const description = document.createElement("dd");
            term.textContent = label;
            description.textContent = value;
            details.append(term, description);
          }
          nextActions.append(details);
        }
        if (request.recordIds.length) {
          const scope = document.createElement("label");
          scope.textContent = "Rekam medis dalam permintaan";
          const records = document.createElement("select");
          records.replaceChildren(...request.recordIds.map((value) => new Option(value, value)));
          scope.append(records);
          nextActions.append(scope);
          if (request.canRead) nextActions.append(button("Siapkan pembacaan darurat", () => {
            open("read", { recordId: records.value, mode: "1", id: request.id });
          }));
        }
        if (request.canClose) nextActions.append(button("Siapkan penutupan akses", () => open("close", { id: request.id })));
        if (request.canReview) nextActions.append(button("Siapkan tinjauan", () => open("review", { id: request.id })));
      }
      if (result.payload && section.open) {
        try {
          const decoded = new TextDecoder("utf-8", { fatal: true }).decode(result.payload);
          let record: unknown;
          try { record = JSON.parse(decoded); } catch { /* Other record formats retain the original text. */ }
          if (record && typeof record === "object" && "synthetic" in record && record.synthetic === true && "note" in record && typeof record.note === "string") {
            const title = document.createElement("h3"); title.textContent = "Rekam medis sintetis";
            const caption = document.createElement("p"); caption.textContent = "Catatan klinis";
            const pre = document.createElement("pre"); pre.textContent = record.note; payload.append(title, caption, pre);
          } else { const pre = document.createElement("pre"); pre.textContent = decoded; payload.append(pre); }
        } catch {
          const download = document.createElement("button");
          download.type = "button";
          download.className = "button button-secondary";
          download.textContent = "Unduh rekam medis";
          const bytes = Uint8Array.from(result.payload);
          download.addEventListener("click", () => {
            const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
            const link = document.createElement("a");
            link.href = url;
            link.download = "rekam-medis.bin";
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1_000);
          });
          payload.append(download);
        }
        payload.hidden = false;
      }
    } catch (error) {
      if (signal.aborted) return;
      const message = error instanceof Error ? error.message : "";
      if (action === "grant") resetGrantReview();
      if (/\(403\)/.test(message)) show(action === "preview" ? "Gateway menolak pratinjau. Periksa kepemilikan dan kredensial pasien." : "Gateway menolak akses. Periksa jenis akses, ID, scope, dan masa berlaku.");
      else if (/\(502\)/.test(message)) show("Gateway tidak dapat memverifikasi integritas rekam medis.");
      else if (/\(401\)|4001|rejected the request/i.test(message)) show("Tanda tangan dibatalkan atau challenge kedaluwarsa. Minta pembacaan baru.");
      else if (/wallet changed|wallet_disconnected|chain ID/i.test(message)) show("Wallet atau jaringan berubah. Sambungkan kembali untuk melanjutkan.");
      else if (/fetch|HTTP|503|timeout|RPC|eth_call/i.test(message) || message.includes("\n")) show("Layanan belum merespons. Periksa koneksi Besu dan gateway.");
      else show(message || "Aksi gagal. Periksa data dan coba kembali.");
    } finally {
      for (const input of grantInputs) input.disabled = false;
      if (!signal.aborted) {
        busy = false;
        select.disabled = false;
        updateControls();
      }
    }
  });

  receipt.addEventListener("click", async () => {
    const { signal } = session;
    busy = true;
    select.disabled = true;
    updateControls();
    try {
      const state = await config.refreshReceipt();
      if (!signal.aborted) show(state.status === "confirmed" ? "Transaksi terkonfirmasi."
        : state.status === "reverted" ? "Transaksi dibatalkan oleh kontrak." : state.message ?? "Menunggu konfirmasi transaksi.");
    } finally {
      if (!signal.aborted) {
        busy = false;
        select.disabled = false;
        updateControls();
      }
    }
  });
  section.addEventListener("toggle", () => {
    if (!section.open) {
      if (["preview", "read"].includes(select.value)) {
        session.abort(); session = new AbortController(); busy = false; select.disabled = false; clearResult(); updateControls();
      } else { payload.replaceChildren(); payload.hidden = true; }
      if (select.value === "grant") resetGrantReview();
    }
  });

  function open(action: AccessAction, prefill: Record<string, string>) {
    if (!available.includes(action) || busy) return;
    clearResult();
    select.value = action;
    renderFields(prefill);
    section.open = true;
    select.focus();
    section.scrollIntoView?.({ block: "nearest" });
  }

  return {
    setProfile(next: WalletParticipantStatus | undefined, nextRole: AccessRole) {
      session.abort();
      session = new AbortController();
      profile = next;
      role = nextRole;
      busy = false;
      select.disabled = false;
      section.open = false;
      clearResult();
      available = [];
      if (role === "patient") available.push("preview", "grant", "revoke", "close", "status");
      else if (role === "clinician") available.push("read", "request", "close", "status");
      else if (role === "auditor") available.push("status", "review");
      else if (role === "observer" && profile?.exists) available.push("revoke", "close", "status");
      section.hidden = !available.length;
      select.replaceChildren(...available.map((action) => new Option(labels[action], action)));
      renderFields();
    },
    open,
    setSuggestions(nextRecords: IndexedRecord[], nextClinicians: NonNullable<Workspace["clinicians"]>) { records = nextRecords; clinicians = nextClinicians; updateSuggestions(); },
    onTransaction: updateControls,
    destroy() { session.abort(); clearInterval(countdown); clearResult(); },
  };
}
