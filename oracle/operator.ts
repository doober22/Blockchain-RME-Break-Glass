import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { DemoSelection, issueDemoEncounter } from "./demo-encounter.ts";

type Handoff = Awaited<ReturnType<typeof issueDemoEncounter>>;
type Session = { expires: number; nonce: string; handoff?: Handoff; issuing?: boolean };
const lifetime = 30 * 60 * 1_000;
const cookieName = "rme_operator";
const digest = (value: string) => createHash("sha256").update(value).digest();
const escape = (value: string) => value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);

function html(res: ServerResponse, status: number, content: string) {
  const nonce = randomBytes(16).toString("base64");
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff", "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'` });
  res.end(`<!doctype html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>RME · Operator fasilitas</title>
  <style>body{font:15px system-ui,sans-serif;background:#101418;color:#f0f4f6;margin:0;line-height:1.5}main{max-width:760px;margin:56px auto;padding:0 20px}h1{font-size:30px;margin-bottom:8px}p,dt{color:#9eb0bb}section{background:#1a2229;border:1px solid #34444e;padding:22px;border-radius:12px;margin:20px 0}label{display:grid;gap:7px;margin:16px 0}input,select,textarea,button{font:inherit;color:inherit;background:#101418;border:1px solid #4a6170;border-radius:7px;padding:9px}button{cursor:pointer;background:#176e63;padding:9px 16px}textarea{width:100%;box-sizing:border-box;min-height:215px}dd{overflow-wrap:anywhere;margin:0 0 12px}a{color:#72d1bd}.error{color:#ffd59f}</style>
  <main><h1>Operator fasilitas</h1><p>Sistem klinis sintetis · Penilaian independen untuk oracle</p>${content}<p><a href="http://127.0.0.1:3000/">Buka ruang kerja RME</a></p></main>
  <script nonce="${nonce}">const clock=document.querySelector('[data-expires]');if(clock){const tick=()=>{const seconds=Math.max(0,Math.ceil((Date.parse(clock.dataset.expires)-Date.now())/1000));clock.textContent=seconds?seconds+' detik tersisa':'Assessment kedaluwarsa. Buat yang baru.'};tick();setInterval(tick,1000)}const copy=document.getElementById('copy-handoff');if(copy)copy.addEventListener('click',async()=>{const field=document.getElementById('handoff');try{await navigator.clipboard.writeText(field.value);copy.textContent='Handoff disalin'}catch{field.select();copy.textContent='Pilih dan salin JSON'}});</script></html>`);
}

async function form(req: IncomingMessage) {
  if (!req.headers["content-type"]?.startsWith("application/x-www-form-urlencoded")) throw new Error("Invalid form");
  let body = "";
  for await (const chunk of req) {
    body += chunk.toString();
    if (Buffer.byteLength(body) > 4_096) throw new Error("Form too large");
  }
  return new URLSearchParams(body);
}

export function createOperatorRoutes(config: {
  password: string; origin: string; selection: DemoSelection; records?: readonly DemoSelection["recordId"][];
  issue(outcome: "approve" | "deny", selection: DemoSelection): Promise<Handoff>;
}) {
  if (config.password.length < 16) throw new Error("Operator credential must be at least 16 characters");
  const expected = digest(config.password);
  const records = config.records?.length ? config.records : [config.selection.recordId];
  const sessions = new Map<string, Session>();
  const cookie = (token: string, seconds: number) => `${cookieName}=${token}; Path=/operator; HttpOnly; SameSite=Strict; Max-Age=${seconds}`;
  function redirect(res: ServerResponse, token?: string) {
    res.writeHead(303, { Location: "/operator", "Cache-Control": "no-store", ...(token === undefined ? {} : { "Set-Cookie": cookie(token, token ? lifetime / 1000 : 0) }) });
    res.end();
  }
  function login(res: ServerResponse, error = false) {
    html(res, error ? 401 : 200, `<section><h2>Masuk operator</h2>${error ? '<p class="error">Kredensial operator tidak sesuai.</p>' : ""}<form action="/operator/login" method="post"><label>Kata sandi operator<input name="password" type="password" autocomplete="current-password" required></label><button>Masuk</button></form></section>`);
  }
  function dashboard(res: ServerResponse, session: Session, error?: string) {
    const selected = config.selection;
    const result = session.handoff;
    html(res, error ? 503 : 200, `<section><form action="/operator/logout" method="post"><button>Keluar</button></form><h2>Assessment baru</h2>
      ${error ? `<p class="error">${escape(error)}</p>` : ""}<form action="/operator/assessment" method="post"><input type="hidden" name="nonce" value="${session.nonce}">
      <label>Pasien demo<select name="patient"><option>${escape(selected.patient)}</option></select></label>
      <label>Tenaga medis ditugaskan<select name="clinician"><option>${escape(selected.clinician)}</option></select></label>
      <label>Rekam medis<select name="recordId">${records.map((recordId, index) => `<option value="${escape(recordId)}">${index === 0 ? "Triase" : "Riwayat"} · ${escape(recordId)}</option>`).join("")}</select></label>
      <label>Skenario klinis sintetis<select name="outcome"><option value="approve">Resusitasi · pasien tidak responsif dan tidak mampu consent</option><option value="deny">Urgent · pasien sadar dan mampu consent</option></select></label><button>Buat assessment</button></form></section>
      ${result ? `<section><h2>Handoff untuk tenaga medis</h2><p>Teramati ${escape(result.observedAt)} · berlaku hingga ${escape(result.validUntil)}. <strong data-expires="${escape(result.validUntil)}"></strong></p><label>JSON handoff<textarea id="handoff" readonly>${escape(JSON.stringify(result, null, 2))}</textarea></label><button type="button" id="copy-handoff">Salin handoff</button></section>` : ""}`);
  }
  return async function route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    if (url.pathname !== "/operator" && !url.pathname.startsWith("/operator/")) return false;
    const token = req.headers.cookie?.split(/;\s*/).find((part) => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1) ?? "";
    for (const [key, session] of sessions) if (session.expires <= Date.now()) sessions.delete(key);
    const session = sessions.get(token);
    if (req.method === "GET" && url.pathname === "/operator") {
      if (session) dashboard(res, session); else login(res);
      return true;
    }
    if (req.method !== "POST" || req.headers.origin !== config.origin) {
      html(res, 403, "<p>Permintaan operator tidak diizinkan.</p>"); return true;
    }
    if (url.pathname === "/operator/login") {
      try {
        const values = await form(req);
        if (!timingSafeEqual(digest(values.get("password") ?? ""), expected)) { login(res, true); return true; }
        sessions.delete(token);
        if (sessions.size >= 64) sessions.delete(sessions.keys().next().value!);
        const next = randomBytes(32).toString("hex");
        sessions.set(next, { expires: Date.now() + lifetime, nonce: randomBytes(16).toString("hex") });
        redirect(res, next);
      } catch { login(res, true); }
      return true;
    }
    if (!session) { login(res, true); return true; }
    if (url.pathname === "/operator/logout") { sessions.delete(token); redirect(res, ""); return true; }
    if (url.pathname === "/operator/assessment") {
      try {
        const values = await form(req);
        if (session.issuing || values.get("nonce") !== session.nonce) { dashboard(res, session, "Assessment sedang diproses atau sudah dikirim. Muat ulang halaman sebelum membuat yang baru."); return true; }
        const outcome = values.get("outcome");
        const recordId = records.find((record) => record === values.get("recordId"));
        if (outcome !== "approve" && outcome !== "deny") throw new Error("Invalid scenario");
        if (!recordId || values.get("patient") !== config.selection.patient || values.get("clinician") !== config.selection.clinician) throw new Error("Invalid selection");
        session.nonce = randomBytes(16).toString("hex"); session.issuing = true;
        try { session.handoff = await config.issue(outcome, { ...config.selection, recordId }); }
        finally { session.issuing = false; }
        redirect(res);
      } catch { dashboard(res, session, "Assessment gagal dibuat. Periksa pilihan demo, deployment dan koneksi Besu."); }
      return true;
    }
    html(res, 404, "<p>Halaman tidak ditemukan.</p>");
    return true;
  };
}
