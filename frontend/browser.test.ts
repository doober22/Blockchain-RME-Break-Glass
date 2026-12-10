import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { JSDOM } from "jsdom";
import { createFrontendServer } from "./server.ts";
import { parseDeploymentManifest, type Eip1193Provider } from "./integration.ts";
import { createMockRpcTransport } from "./test-support.ts";
import type { AuditRole, Workspace } from "../audit/types.ts";

const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
async function waitFor(predicate: () => boolean, description: string) {
  const deadline = Date.now() + 5_000;
  while (!predicate() && Date.now() < deadline) await delay(10);
  assert.ok(predicate(), description);
}

async function pageFixture(t: TestContext, alteredCode = false) {
  const manifest = parseDeploymentManifest(JSON.parse(await readFile(
    new URL("../smart-contract/deployments/1337.json", import.meta.url), "utf8",
  )));
  const clinician = "0x2222222222222222222222222222222222222222" as const;
  const rpcUrl = "http://127.0.0.1:8545";
  const rpc = createMockRpcTransport({ manifest, eligibleClinician: clinician,
    ...(alteredCode ? { changedBytecodeFor: "MedicalAccessController" as const } : {}),
  })({ retryCount: 0 });
  const queries: { role: AuditRole; account?: string }[] = [];
  let apiFail = false;
  const notification = {
    id: `${hash(999)}:0`, name: "EmergencyResolved", blockNumber: "24", blockHash: hash(24),
    transactionHash: hash(999), logIndex: 0, timestamp: 1_700_000_000,
    args: { requestId: "1", approved: true, clinician, patient: "0x1111111111111111111111111111111111111111" },
  };
  const records = Array.from({ length: 20 }, (_, i) => ({
    recordId: hash(100 + i), patient: "0x1111111111111111111111111111111111111111", facilityId: hash(2),
    ciphertextHash: hash(200 + i), categoryCode: i + 1, active: true,
  }));
  const server = createFrontendServer({ rpcUrl, audit: {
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
  const html = await (await fetch(base)).text();
  const bundlePath = html.match(/<script src="([^"]+)" defer>/)?.[1];
  assert.equal(bundlePath, "/assets/browser.js");
  const bundle = await (await fetch(`${base}${bundlePath}`)).text();
  let walletChain = "0x539";
  let accounts: string[] = [clinician];
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const provider: Eip1193Provider = {
    async request({ method }) {
      if (method === "eth_chainId") return walletChain;
      if (method === "eth_accounts" || method === "eth_requestAccounts") return accounts;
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
      const result = await rpc.request({ method: body.method, params: body.params });
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { headers: { "Content-Type": "application/json" } });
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
    element, queries, storage, reload: boot,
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
