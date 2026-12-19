import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { JSDOM } from "jsdom";
import { decodeFunctionData, encodeFunctionResult, getAddress, type Abi, type Hex } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { createFrontendServer } from "./server.ts";
import { parseDeploymentManifest, type Eip1193Provider } from "./integration.ts";
import { createMockRpcTransport } from "./test-support.ts";
import type { AuditRole, Workspace } from "../audit/types.ts";
import { createGateway } from "../gateway/http.ts";
import { mkdtemp, unlink, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ReadDenied } from "../gateway/chain.ts";

const hash = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;
async function waitFor(predicate: () => boolean, description: string) {
  const deadline = Date.now() + 5_000;
  while (!predicate() && Date.now() < deadline) await delay(10);
  assert.ok(predicate(), description);
}

async function pageFixture(t: TestContext, alteredCode = false, withGateway = false) {
  const manifest = parseDeploymentManifest(JSON.parse(await readFile(
    new URL("../smart-contract/deployments/1337.json", import.meta.url), "utf8",
  )));
  const patientSigner = privateKeyToAccount(generatePrivateKey());
  const patient = patientSigner.address.toLowerCase() as Hex;
  const clinicianSigner = privateKeyToAccount(generatePrivateKey());
  const clinician = clinicianSigner.address;
  const auditor = "0x3333333333333333333333333333333333333333";
  const abi = JSON.parse(await readFile(new URL("../smart-contract/abi/MedicalAccessController.json", import.meta.url), "utf8")) as Abi;
  const rpcUrl = "http://127.0.0.1:8545";
  const rpc = createMockRpcTransport({ manifest, eligibleClinician: clinician, eligiblePatient: patient, eligibleAuditor: auditor,
    ...(alteredCode ? { changedBytecodeFor: "MedicalAccessController" as const } : {}),
  })({ retryCount: 0 });
  const queries: { role: AuditRole; account?: string }[] = [];
  let apiFail = false;
  let grantBlocked = false;
  let requestStatus = 2;
  let reviewVerdict: number | undefined;
  let selfReview = false;
  const submissions: { name: string; args: readonly unknown[]; from: string }[] = [];
  const delivered: { mode: number; id: bigint }[] = [];
  const allowedOrigins: string[] = [];
  let gatewayUrl = "http://127.0.0.1:8080";
  if (withGateway) {
    const directory = await mkdtemp(join(tmpdir(), "rme-frontend-"));
    const auditPath = join(directory, "delivery.jsonl");
    const previewAuditPath = join(directory, "patient-preview.jsonl");
    const gateway = createGateway({
      gateway: manifest.deployer, controller: manifest.contracts.MedicalAccessController,
      origin: () => gatewayUrl, frontendOrigins: allowedOrigins, auditPath, previewAuditPath,
      chain: {
        async checkPatient(scope) {
          if (scope.patient.toLowerCase() !== patient || grantBlocked) throw new ReadDenied("denied");
          return { record: { exists: true, active: true, patient, facilityId: hash(2), categoryCode: 1, ciphertextHash: hash(212) }, blockNumber: 24n, blockHash: hash(24) };
        },
        async check() {
          if (grantBlocked) throw new ReadDenied("denied");
          return { exists: true, active: true, patient, facilityId: hash(2), categoryCode: 1, ciphertextHash: hash(212) };
        },
        async submit(scope) {
          assert.ok(scope.mode !== undefined && scope.grantId !== undefined);
          delivered.push({ mode: scope.mode, id: scope.grantId });
          return hash(765);
        },
        async confirm() {},
      },
      store: {
        async put() { throw new Error("Read test must not write the record store"); },
        async open() { return Buffer.from('{"synthetic":true,"note":"<script>synthetic</script>"}'); },
      },
    });
    gateway.listen(0, "127.0.0.1");
    await once(gateway, "listening");
    const address = gateway.address();
    assert.ok(address && typeof address !== "string");
    gatewayUrl = `http://127.0.0.1:${address.port}`;
    t.after(async () => {
      await new Promise<void>((resolve, reject) => gateway.close((error) => error ? reject(error) : resolve()));
      await unlink(auditPath).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
      await unlink(previewAuditPath).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
      await rmdir(directory);
    });
  }
  const notification = {
    id: `${hash(999)}:0`, name: "EmergencyResolved", blockNumber: "24", blockHash: hash(24),
    transactionHash: hash(999), logIndex: 0, timestamp: 1_700_000_000,
    args: { requestId: "1", approved: true, clinician: clinician.toLowerCase(), patient },
  };
  const records = Array.from({ length: 20 }, (_, i) => ({
    recordId: hash(100 + i), patient, facilityId: hash(2),
    ciphertextHash: hash(200 + i), categoryCode: i + 1, active: true,
  }));
  const server = createFrontendServer({ rpcUrl, gatewayUrl, audit: {
    workspace(query): Workspace {
      queries.push(query);
      if (apiFail) throw new Error("Temporary audit failure");
      const filtered = query.search ? records.filter((record) => JSON.stringify(record).includes(query.search!)) : records;
      const page = query.page ?? 1;
      return {
        domain: { chainId: 1337, genesisHash: manifest.genesisHash, registry: manifest.contracts.ParticipantRegistry,
          controller: manifest.contracts.MedicalAccessController, registryTransaction: manifest.deploymentTransactions.ParticipantRegistry,
          controllerTransaction: manifest.deploymentTransactions.MedicalAccessController },
        status: { lastBlock: "24", updatedAt: Date.now(), stale: false, error: null },
        stats: { records: 20, requests: 1, activeRequests: 1, events: 1 },
        records: { items: filtered.slice((page - 1) * 12, page * 12), total: filtered.length, page, pages: Math.max(1, Math.ceil(filtered.length / 12)) },
        history: { items: [notification], total: 1, page: 1, pages: 1 },
        reviews: query.role === "auditor" ? {
          items: [{ requestId: "5", patient, clinician, facilityId: hash(2), recordIds: [hash(100)],
            reviewDueAt: 1_700_086_400, status: reviewVerdict === undefined ? "overdue" : "reviewed", authorizations: 1 }],
          total: 1, page: 1, pages: 1,
        } : undefined,
        notifications: { items: query.role === "observer" ? [] : [notification], total: query.role === "observer" ? 0 : 1 },
      };
    },
  } });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  let dom: JSDOM;
  const closePage = () => {
    if (dom) { dom.window.dispatchEvent(new dom.window.Event("pagehide")); dom.window.close(); }
  };
  t.after(async () => {
    closePage();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  allowedOrigins.push(base);
  const html = await (await fetch(base)).text();
  const bundlePath = html.match(/<script src="([^"]+)" defer>/)?.[1];
  assert.equal(bundlePath, "/assets/browser.js");
  const bundle = await (await fetch(`${base}${bundlePath}`)).text();
  let walletChain = "0x539";
  let accounts: string[] = [clinician];
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const provider: Eip1193Provider = {
    async request({ method, params }) {
      if (method === "eth_chainId") return walletChain;
      if (method === "eth_getBlockByNumber") return { hash: manifest.genesisHash };
      if (method === "eth_accounts" || method === "eth_requestAccounts") return accounts;
      if (method === "eth_sendTransaction") {
        const [tx] = params as [{ to: string; from: string; data: Hex }];
        assert.equal(tx.to.toLowerCase(), manifest.contracts.MedicalAccessController.toLowerCase());
        const decoded = decodeFunctionData({ abi, data: tx.data });
        submissions.push({ name: decoded.functionName, args: decoded.args ?? [], from: tx.from });
        if (decoded.functionName === "submitReview") {
          reviewVerdict = Number(decoded.args?.[1]);
          if (reviewVerdict === 1) requestStatus = 3;
        }
        return hash(800 + submissions.length);
      }
      if (method === "personal_sign") {
        const [message, sender] = params as [string, string];
        if (sender.toLowerCase() === patient) return patientSigner.signMessage({ message });
        assert.equal(sender.toLowerCase(), clinician.toLowerCase());
        return clinicianSigner.signMessage({ message });
      }
      throw new Error(`Unexpected wallet method ${method}`);
    },
    on(event, listener) { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event)!.add(listener); },
    removeListener(event, listener) { listeners.get(event)?.delete(listener); },
  };
  const emit = (event: string, value: unknown) => { for (const listener of listeners.get(event) ?? []) listener(value); };
  const browserFetch: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? new Request(input, init) : new Request(new URL(String(input), base), init);
    if (request.url === `${rpcUrl}/`) {
      const body = await request.json() as { id: number; method: string; params?: unknown[] };
      let result: unknown;
      if (body.method === "eth_blockNumber") result = "0x10";
      const call = (body.params as [{ to: string; data: Hex }] | undefined)?.[0];
      if (body.method === "eth_call" && call?.to.toLowerCase() === manifest.contracts.MedicalAccessController.toLowerCase()) {
        const { functionName, args } = decodeFunctionData({ abi, data: call.data });
        const values: Record<string, unknown> = {
          getRecord: { ...(records.find((record) => record.recordId === args?.[0]) ?? { recordId: hash(0), patient, facilityId: hash(2), ciphertextHash: hash(0), categoryCode: 0, active: false }), exists: records.some((record) => record.recordId === args?.[0]) },
          getConsent: { exists: true, patient, clinician, recordId: hash(100), createdAt: 1_699_999_999n, expiresAt: 1_700_000_999n, revoked: false },
          getRequest: {
            exists: true, patient, clinician: selfReview ? auditor : clinician, requesterFacilityId: hash(2), encounterId: hash(300), reasonCode: 1,
            evidenceCommitment: hash(301), requestHash: hash(302), requestedDuration: 900n, createdAt: 1_699_999_999n,
            decisionDeadline: 1_700_000_119n, activatedAt: 1_700_000_000n, expiresAt: 1_700_000_900n,
            status: requestStatus === 4 ? 2 : requestStatus, attestationHash: hash(303),
          },
          getEffectiveStatus: requestStatus, getRequestRecords: [hash(100)],
          getReview: { exists: reviewVerdict !== undefined, reviewer: auditor, verdict: reviewVerdict ?? 0,
            reportCommitment: hash(900), reviewedAt: 1_700_086_401n },
          isReviewOverdue: true,
        };
        if (functionName in values) result = encodeFunctionResult({ abi, functionName, result: values[functionName] });
      }
      result ??= await rpc.request({ method: body.method, params: body.params });
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { headers: { "Content-Type": "application/json" } });
    }
    if (withGateway && request.url.startsWith(gatewayUrl + "/")) {
      const preflight = await fetch(request.url, { method: "OPTIONS", headers: {
        Origin: base, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type",
      } });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), base);
      assert.equal(preflight.headers.get("Access-Control-Allow-Headers"), "Content-Type");
      request.headers.set("Origin", base);
      const response = await fetch(request);
      assert.equal(response.headers.get("Access-Control-Allow-Origin"), base);
      assert.equal(response.headers.get("Access-Control-Expose-Headers"), "X-Access-Id");
      return response;
    }
    return fetch(request);
  };
  const storage = new Map<string, string>();
  let poll: (() => void) | undefined;
  async function boot() {
    closePage();
    listeners.clear();
    dom = new JSDOM(html, { url: base, runScripts: "outside-only" });
    const nativeInterval = dom.window.setInterval.bind(dom.window);
    dom.window.setInterval = (handler, timeout, ...args) => {
      if (timeout === 10_000 && typeof handler === "function") poll = () => handler(...args);
      return nativeInterval(handler, timeout, ...args);
    };
    Object.assign(dom.window, { ethereum: provider, fetch: browserFetch, Request, Response, Headers, AbortController, AbortSignal, TextEncoder, TextDecoder });
    Object.defineProperty(dom.window, "localStorage", { value: { getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value) } });
    dom.window.eval(bundle);
    await waitFor(() => !(dom.window.document.getElementById("connect-wallet") as HTMLButtonElement).disabled, "wallet controls become ready");
    await waitFor(() => dom.window.document.getElementById("workspace-content")?.getAttribute("aria-busy") === "false", "workspace metadata loads");
  }
  await boot();
  const element = (id: string) => dom.window.document.getElementById(id)!;
  return {
    element, queries, storage, reload: boot, patient, clinician, auditor, submissions, delivered, gatewayUrl,
    setSelfReview(value: boolean) { selfReview = value; },
    denyGateway() { grantBlocked = true; },
    setRequestStatus(value: number) { requestStatus = value; },
    action(name: string, values: Record<string, string>) {
      const panel = element("access-panel") as HTMLDetailsElement;
      panel.open = true;
      const select = element("access-action") as HTMLSelectElement;
      select.value = name;
      select.dispatchEvent(new dom.window.Event("change"));
      for (const [field, value] of Object.entries(values)) {
        const input = element("access-form").querySelector<HTMLInputElement>(`[name="${field}"]`);
        assert.ok(input, field);
        input.value = value;
      }
      (element("access-submit") as HTMLButtonElement).click();
    },
    refreshInBackground() { assert.ok(poll); poll(); },
    click(id: string) { (element(id) as HTMLElement).click(); },
    navigate(view: string) { (dom.window.document.querySelector(`[data-view="${view}"]`) as HTMLElement).click(); },
    input(value: string) { const search = element("workspace-search") as HTMLInputElement; search.value = value; search.dispatchEvent(new dom.window.Event("input")); },
    setChain(chain: string) { walletChain = chain; emit("chainChanged", chain); },
    setAccounts(next: string[]) { accounts = next; emit("accountsChanged", next); },
    setApiFailure() { apiFail = true; },
  };
}

test("served workspace verifies wallet and deployment, rechecks network changes, and blocks disconnects", async (t) => {
  const page = await pageFixture(t);
  page.click("connect-wallet");
  await waitFor(() => !page.element("network-ok").hidden, "connect uses the shared wallet guard");
  assert.match(page.element("wallet-roles").textContent!, /CLINICIAN_ROLE/);
  await waitFor(() => page.queries.at(-1)?.role === "clinician", "workspace uses the eligible role");
  page.setChain("0x1");
  assert.equal(page.element("network-ok").hidden, true);
  await waitFor(() => /Jaringan wallet tidak sesuai/.test(page.element("network-blocked").textContent!), "wrong chain is blocked");
  page.setChain("0x539");
  await waitFor(() => !page.element("network-ok").hidden, "return to Besu performs full verification");
  page.setAccounts([]);
  await waitFor(() => /Wallet terputus/.test(page.element("network-blocked").textContent!), "disconnect remains blocked");
  assert.equal(page.element("wallet-menu").hidden, true);
});

test("background polling preserves expanded details and keyboard focus", async (t) => {
  const page = await pageFixture(t);
  const content = page.element("workspace-content");
  const row = content.querySelector<HTMLDetailsElement>(".record-row")!;
  const summary = row.querySelector("summary")!;
  row.open = true;
  summary.focus();
  const before = page.queries.length;
  page.refreshInBackground();
  await waitFor(() => page.queries.length > before, "background query completes");
  await delay(30);
  assert.equal(content.querySelector(".record-row"), row, "unchanged row is retained");
  assert.equal(row.open, true);
  assert.equal(summary.ownerDocument.activeElement, summary);
  assert.equal(page.element("network-menu").querySelector("summary")!.getAttribute("aria-label"), "Identitas jaringan");
});

test("served workspace refuses nonempty altered contract bytecode", async (t) => {
  const page = await pageFixture(t, true);
  page.click("connect-wallet");
  await waitFor(() => /Identitas kontrak tidak sesuai/.test(page.element("network-blocked").textContent!), "code mismatch is explained");
  assert.equal(page.element("network-ok").hidden, true);
});

test("catalogue navigation, detail disclosure, search, pagination, and API recovery controls work", async (t) => {
  const page = await pageFixture(t);
  page.navigate("records");
  await waitFor(() => page.element("workspace-content").querySelectorAll(".record-row").length === 12, "record page loads");
  const first = page.element("workspace-content").querySelector("details")!;
  (first.querySelector("summary") as HTMLElement).click();
  assert.equal(first.open, true);
  assert.match(first.textContent!, /Hash ciphertext/);
  page.click("next-page");
  await waitFor(() => page.element("workspace-content").querySelectorAll(".record-row").length === 8, "pagination loads next page");
  page.input(hash(100));
  await waitFor(() => page.element("workspace-content").querySelectorAll(".record-row").length === 1, "search is applied to the catalogue");
  page.setApiFailure();
  page.click("refresh-data");
  await waitFor(() => !page.element("data-error").hidden, "API failure has a recovery message");
  assert.match(page.element("data-error").textContent!, /Perbarui data/);
});

test("notification read state survives reload without granting or changing ledger access", async (t) => {
  const page = await pageFixture(t);
  page.click("connect-wallet");
  await waitFor(() => !page.element("network-ok").hidden && !page.element("nav-unread").hidden, "personal notifications load");
  page.navigate("notifications");
  await waitFor(() => page.element("workspace-content").querySelectorAll(".activity-row").length === 1, "notification history loads");
  (page.element("workspace-content").querySelector("summary") as HTMLElement).click();
  await waitFor(() => page.element("nav-unread").hidden, "opening notification marks it read");
  assert.ok(page.storage.size > 0);
  await page.reload();
  page.click("connect-wallet");
  await waitFor(() => !page.element("network-ok").hidden && page.queries.at(-1)?.role === "clinician", "reconnect restores the scoped workspace");
  assert.equal(page.element("nav-unread").hidden, true);
});

test("patient action forms send grant, revoke, and close to the verified controller", async (t) => {
  const page = await pageFixture(t);
  page.setAccounts([page.patient]);
  page.click("connect-wallet");
  await waitFor(() => !page.element("access-panel").hidden, "verified patient can manage access");
  const recordId = hash(100);
  const expiresAt = "2030-01-03T12:00";
  page.action("grant", { recordId, clinician: page.clinician, expiresAt: "2030-01-02T12:00" });
  await waitFor(() => /Bagikan Triage/.test(page.element("access-fields").textContent!), "review identifies record before signing");
  assert.equal(page.submissions.length, 0);
  assert.match(page.element("access-fields").textContent!, /Hanya satu rekam medis/);
  const expiryInput = page.element("access-form").querySelector<HTMLInputElement>('[name="expiresAt"]')!;
  expiryInput.value = expiresAt;
  expiryInput.dispatchEvent(new expiryInput.ownerDocument.defaultView!.Event("input", { bubbles: true }));
  assert.equal(page.element("access-fields").querySelector("#consent-confirmation"), null);
  page.click("access-submit");
  await waitFor(() => /Bagikan Triage/.test(page.element("access-fields").textContent!), "edited expiry requires another review");
  assert.equal(page.submissions.length, 0);
  page.click("access-submit");
  await waitFor(() => /Izin baca terkonfirmasi/.test(page.element("access-result").textContent!), "grant receipt confirmed");
  page.action("revoke", { id: "3" });
  await waitFor(() => /Pencabutan izin terkonfirmasi/.test(page.element("access-result").textContent!), "revocation receipt confirmed");
  page.action("close", { id: "5", reason: "0" });
  await waitFor(() => /Penutupan akses darurat terkonfirmasi/.test(page.element("access-result").textContent!), "closure receipt confirmed");
  assert.deepEqual(page.submissions.map(({ name, args }) => [name, args]), [
    ["grantConsent", [page.clinician, recordId, BigInt(Date.parse(expiresAt) / 1_000)]],
    ["revokeConsent", [3n]],
    ["closeEmergency", [5n, 0]],
  ]);
  assert.ok(page.submissions.every(({ from }) => from.toLowerCase() === page.patient));
});

test("patient sees readable record names and previews their own record without a clinician authorization", async (t) => {
  const page = await pageFixture(t, false, true);
  page.setAccounts([page.patient]); page.click("connect-wallet");
  await waitFor(() => !page.element("access-panel").hidden, "patient connected");
  await waitFor(() => /Triage/.test(page.element("workspace-content").textContent!), "readable catalogue");
  assert.match(page.element("workspace-content").textContent!, /Riwayat Medis/);
  assert.match(page.element("workspace-content").textContent!, /Kategori 3/);
  assert.match(page.element("workspace-content").textContent!, new RegExp(hash(100)));
  page.action("preview", { recordId: hash(100) });
  await waitFor(() => !page.element("access-payload").hidden, "patient preview delivered");
  assert.match(page.element("access-result").textContent!, /Pratinjau pasien terverifikasi/);
  assert.match(page.element("access-payload").textContent!, /<script>synthetic<\/script>/);
  assert.equal(page.element("access-payload").querySelector("script"), null);
  assert.doesNotMatch(page.element("workspace-content").textContent!, /<script>synthetic/);
  assert.doesNotMatch([...page.storage.values()].join(" "), /<script>synthetic/);
  assert.equal(page.submissions.length, 0);
  assert.deepEqual(page.delivered, []);
  page.setAccounts([page.clinician]);
  assert.equal(page.element("access-payload").textContent, "");
});

test("clinician request validates scope and shows effective oracle status before reading", async (t) => {
  const page = await pageFixture(t);
  page.click("connect-wallet");
  await waitFor(() => !page.element("access-panel").hidden, "verified clinician can manage access");
  const record = hash(100);
  const other = hash(101);
  const request = { patient: page.patient, encounter: hash(227), evidence: hash(228), reason: "1", duration: "900" };
  page.action("request", { ...request, recordIds: `${record}\n${record}` });
  await waitFor(() => /ID rekam medis yang berbeda/.test(page.element("access-result").textContent!), "duplicate scope rejected");
  assert.equal(page.submissions.length, 0);
  page.action("request", { ...request, recordIds: `${other}\n${record}` });
  await waitFor(() => /menunggu keputusan oracle/.test(page.element("access-result").textContent!), "submission remains pending");
  assert.deepEqual(page.submissions[0]?.args, [getAddress(page.patient), [record, other], request.encounter, 1, request.evidence, 900n]);
  for (const [effective, label] of [[0, "Menunggu"], [1, "Ditolak"], [2, "Aktif"], [3, "Ditutup"], [4, "Kedaluwarsa"]] as const) {
    page.setRequestStatus(effective);
    page.action("status", { id: "5" });
    await waitFor(() => page.element("access-result").textContent!.includes(label), label);
    const read = [...page.element("access-next").querySelectorAll("button")].find((button) => button.textContent === "Siapkan pembacaan darurat");
    assert.equal(Boolean(read), effective === 2);
    if (read) {
      read.click();
      assert.equal((page.element("access-form").querySelector('[name="mode"]') as HTMLSelectElement).value, "1");
      assert.equal((page.element("access-form").querySelector('[name="id"]') as HTMLInputElement).value, "5");
    }
  }
});

test("served clinician form signs real HTTP gateway challenges for both modes and clears record data on wallet change", async (t) => {
  const page = await pageFixture(t, false, true);
  const blocked = await fetch(page.gatewayUrl + "/challenge", { method: "OPTIONS", headers: {
    Origin: "http://127.0.0.1:9999", "Access-Control-Request-Method": "POST",
  } });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.headers.get("Access-Control-Allow-Origin"), null);
  page.click("connect-wallet");
  await waitFor(() => !page.element("access-panel").hidden, "verified clinician can read");
  for (const mode of ["0", "1"]) {
    page.action("read", { recordId: hash(100), mode, id: "5" });
    await waitFor(() => !page.element("access-payload").hidden, "gateway payload delivered");
    assert.match(page.element("access-result").textContent!, /ID akses 0x[\da-f]{64}/);
    assert.match(page.element("access-payload").textContent!, /<script>synthetic<\/script>/);
    assert.equal(page.element("access-payload").querySelector("script"), null);
  }
  assert.deepEqual(page.delivered, [{ mode: 0, id: 5n }, { mode: 1, id: 5n }]);
  page.setAccounts([]);
  assert.equal(page.element("access-panel").hidden, true);
  assert.equal(page.element("access-payload").textContent, "");
  page.setAccounts([page.clinician]);
  await waitFor(() => !page.element("access-panel").hidden, "clinician reconnects");
  page.denyGateway();
  page.action("read", { recordId: hash(100), mode: "0", id: "5" });
  await waitFor(() => /Gateway menolak akses/.test(page.element("access-result").textContent!), "denial displayed");
  assert.equal(page.element("access-payload").hidden, true);
  page.setAccounts([]);
  assert.equal(page.element("access-panel").hidden, true);
  assert.equal(page.element("access-result").textContent, "");
  assert.equal(page.element("access-payload").textContent, "");
});

test("auditor reviews an activated request from the queue and sees the final verdict", async (t) => {
  const page = await pageFixture(t);
  assert.equal(page.element("review-nav").hidden, true);
  page.setAccounts([page.auditor]);
  page.click("connect-wallet");
  await waitFor(() => !page.element("review-nav").hidden, "eligible auditor sees review navigation");
  page.navigate("reviews");
  await waitFor(() => /Permintaan #5/.test(page.element("workspace-content").textContent!), "queue loads");
  assert.match(page.element("workspace-content").textContent!, /Terlambat/);
  assert.match(page.element("workspace-content").textContent!, /1 otorisasi baca tercatat/);
  page.action("status", { id: "5" });
  await waitFor(() => /Komitmen bukti/.test(page.element("access-next").textContent!), "verified request details are displayed");
  assert.match(page.element("access-next").textContent!, /Siapkan tinjauan/);
  assert.doesNotMatch(page.element("access-next").textContent!, /pembacaan darurat/);
  const fields = { id: "5", verdict: "1", commitment: hash(900) };
  page.action("review", { ...fields, commitment: hash(0) });
  await waitFor(() => /heksadesimal nonnol/.test(page.element("access-result").textContent!), "zero commitment is rejected");
  page.setSelfReview(true);
  page.action("review", fields);
  await waitFor(() => /permintaannya sendiri/.test(page.element("access-result").textContent!), "self-review is rejected");
  page.setSelfReview(false);
  page.setRequestStatus(0);
  page.action("review", fields);
  await waitFor(() => /belum pernah diaktifkan/.test(page.element("access-result").textContent!), "unactivated request is rejected");
  assert.equal(page.submissions.length, 0);
  page.setRequestStatus(4);
  page.action("review", fields);
  await waitFor(() => /Dugaan penyalahgunaan terkonfirmasi/.test(page.element("access-result").textContent!), "confirmed review of expired stored-active grant");
  assert.deepEqual(page.submissions.map(({ name, args }) => [name, args]), [["submitReview", [5n, 1, hash(900)]]]);
  await waitFor(() => /Sudah ditinjau/.test(page.element("workspace-content").textContent!), "queue refreshes");
  page.action("status", { id: "5" });
  await waitFor(() => /Dugaan penyalahgunaan/.test(page.element("access-next").textContent!), "review verdict is displayed");
  assert.match(page.element("access-result").textContent!, /Ditutup/);
  assert.match(page.element("access-next").textContent!, /Terlambat/);
  page.action("review", fields);
  await waitFor(() => /sudah tercatat/.test(page.element("access-result").textContent!), "duplicate review is rejected");
  assert.equal(page.submissions.length, 1);
  page.setAccounts([]);
  assert.equal(page.element("review-nav").hidden, true);
  assert.equal(page.element("access-panel").hidden, true);
  assert.equal(page.element("page-title").textContent, "Ringkasan");
});
