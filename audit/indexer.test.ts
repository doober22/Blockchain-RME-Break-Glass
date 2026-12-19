import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createAuditIndexer } from "./indexer.ts";
import type { AuditEvent, LedgerSource } from "./types.ts";
import type { DeploymentManifest } from "../frontend/integration.ts";

const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as const;
const address = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as const;
const patient = address(11);
const clinician = address(12);
const recordId = hash(15);
const manifest: DeploymentManifest = {
  schemaVersion: 1, chainId: 1337, genesisHash: hash(1), deployer: address(1), initialAdmin: address(1),
  contracts: { ParticipantRegistry: address(2), MedicalAccessController: address(3) },
  deploymentTransactions: { ParticipantRegistry: hash(2), MedicalAccessController: hash(3) },
  artifactHashes: { ParticipantRegistry: hash(4), MedicalAccessController: hash(5) },
};
function event(block: number, name: string, args: AuditEvent["args"], logIndex = 0): AuditEvent {
  return { id: `${hash(100 + block)}:${logIndex}`, name, args, blockNumber: String(block), blockHash: hash(block + 1),
    transactionHash: hash(100 + block), logIndex, timestamp: 100 + block };
}
function events() {
  return [
    { ...event(1, "RecordRegistered", { recordId, patient, facilityId: hash(10) }),
      record: { recordId, patient, facilityId: hash(10), ciphertextHash: hash(16), categoryCode: 1, active: true } },
    event(2, "ConsentGranted", { consentId: "1", recordId, patient, clinician, expiresAt: "1000" }),
    { ...event(3, "EmergencyRequested", { requestId: "1", patient, clinician, facilityId: hash(10) }),
      request: { requestId: "1", patient, clinician, facilityId: hash(10), recordIds: [recordId], reasonCode: 1,
        createdAt: 103, expiresAt: 0, activatedAt: 0, status: 0 } },
    event(4, "EmergencyResolved", { requestId: "1", approved: true, activatedAt: "104", expiresAt: "1000" }),
    event(5, "AccessAuthorized", { accessId: hash(20), recordId, patient, clinician, mode: 1, grantId: "1" }),
    event(6, "EmergencyClosed", { requestId: "1", actor: patient, closureCode: 1 }),
    event(6, "EmergencyReviewed", { requestId: "1", auditor: address(13), verdict: 1 }, 1),
    event(7, "RecordDeactivated", { recordId, patient, facilityId: hash(10) }),
  ] satisfies AuditEvent[];
}

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "rme-audit-"));
  let logs = events();
  let fail = false;
  let fork = false;
  let now = 110_000;
  let blockTimestamp: number | undefined;
  const calls: [bigint, bigint][] = [];
  const source: LedgerSource = {
    async identity() { if (fail) throw new Error("RPC offline"); return { chainId: 1337, genesisHash: manifest.genesisHash }; },
    async head() { return { number: 7n, hash: hash(fork ? 999 : 8) }; },
    async block(n) { return { hash: hash(fork ? 999 : Number(n) + 1), timestamp: blockTimestamp ?? 100 + Number(n) }; },
    async events(from, to) { calls.push([from, to]); return logs.filter((item) => BigInt(item.blockNumber) >= from && BigInt(item.blockNumber) <= to); },
  };
  const statePath = join(directory, "index.json");
  const index = await createAuditIndexer({ manifest, source, statePath, now: () => now, batchSize: 3n });
  t.after(async () => {
    await index.close();
    assert.equal(resolve(dirname(directory)), resolve(tmpdir()));
    await rm(directory, { recursive: true, force: true });
  });
  return { index, source, statePath, calls, setLogs(value: AuditEvent[]) { logs = value; },
    setBlockTimestamp(value: number) { blockTimestamp = value; },
    fail(value: boolean) { fail = value; }, fork() { fork = true; }, advanceTime() { now += 16_000; } };
}

test("indexes scoped records, request history, closure, and distinct deterministic notifications", async (t) => {
  const f = await fixture(t);
  await f.index.sync();
  assert.deepEqual(f.calls, [[0n, 2n], [3n, 5n], [6n, 7n]]);
  const workspace = f.index.workspace({ role: "patient", account: patient });
  assert.equal(workspace.records.items.length, 1);
  assert.equal(workspace.records.items[0]!.active, false);
  assert.equal(f.index.workspace({ role: "patient", account: patient, search: "Triage" }).records.total, 1);
  assert.equal(workspace.history.total, 8);
  assert.equal(workspace.notifications.total, 5);
  assert.equal(new Set(workspace.notifications.items.map((item) => item.id)).size, 5);
  assert.equal(workspace.stats.activeRequests, 0);
  assert.equal(workspace.consents?.items[0]?.status, "active");
  assert.equal(workspace.requests?.items[0]?.effectiveStatus, "closed");
  assert.equal(workspace.requests?.items[0]?.decisionDeadline, 223);
  assert.equal(f.index.workspace({ role: "patient", account: address(99) }).records.total, 0);
  assert.equal(f.index.workspace({ role: "clinician", account: clinician }).records.total, 1);
  assert.ok(f.index.workspace({ role: "auditor", account: address(13) }).history.total >= 4);
});

test("consent revocation and emergency expiry follow the indexed chain timestamp", async (t) => {
  const f = await fixture(t);
  const logs = events().filter((entry) => !["EmergencyClosed", "EmergencyReviewed"].includes(entry.name));
  logs.push(event(7, "ConsentRevoked", { consentId: "1", patient, clinician, recordId }, 1));
  f.setLogs(logs); f.setBlockTimestamp(1000); await f.index.sync();
  const workspace = f.index.workspace({ role: "clinician", account: clinician });
  assert.equal(workspace.consents?.items[0]?.status, "revoked");
  assert.equal(workspace.requests?.items[0]?.effectiveStatus, "expired");
  assert.equal(workspace.stats.activeRequests, 0);
});

test("restart resumes the persisted block without duplicating events or notifications", async (t) => {
  const f = await fixture(t);
  await f.index.sync();
  const before = f.index.workspace({ role: "observer" });
  await f.index.close();
  f.calls.length = 0;
  const restarted = await createAuditIndexer({ manifest, source: f.source, statePath: f.statePath, now: () => 110_000 });
  try {
    await restarted.sync();
    assert.deepEqual(restarted.workspace({ role: "observer" }).history, before.history);
    assert.equal(restarted.workspace({ role: "observer" }).notifications.total, before.notifications.total);
    assert.equal(f.calls.length, 0);
  } finally { await restarted.close(); }
});

test("auditor queue uses the chain timestamp at the review deadline and counts only emergency authorizations", async (t) => {
  const due = 104 + 86_400;
  for (const [timestamp, reviewed, expected] of [
    [due - 1, false, "pending"], [due, false, "overdue"], [due + 1, true, "reviewed"],
  ] as const) {
    const f = await fixture(t);
    f.setBlockTimestamp(timestamp);
    const logs = events().filter((entry) => reviewed || entry.name !== "EmergencyReviewed");
    logs.push(event(7, "AccessAuthorized", { recordId, mode: 0, grantId: "1" }, 1));
    f.setLogs(logs);
    await f.index.sync();
    assert.equal(f.index.workspace({ role: "observer" }).reviews, undefined);
    const row = f.index.workspace({ role: "auditor", account: address(13) }).reviews?.items[0];
    assert.equal(row?.status, expected);
    assert.equal(row?.reviewDueAt, due);
    assert.equal(row?.authorizations, 1);
  }
});

test("deduplicates identical logs and rejects conflicting duplicates before persisting their batch", async (t) => {
  const f = await fixture(t);
  const logs = events();
  f.setLogs([...logs, logs[0]!]);
  await f.index.sync();
  assert.equal(f.index.workspace({ role: "observer" }).history.total, 8);
  await f.index.close();
  const secondPath = `${f.statePath}.other`;
  const source = { ...f.source, async events() { return [logs[0]!, { ...logs[0]!, name: "OtherEvent" }]; } };
  const second = await createAuditIndexer({ manifest, source, statePath: secondPath });
  try {
    await assert.rejects(second.sync(), /Conflicting duplicate/);
    assert.equal(second.workspace({ role: "observer" }).history.total, 0);
  } finally { await second.close(); }
});

test("RPC failure preserves cached data, marks it stale, and recovers on the next sync", async (t) => {
  const f = await fixture(t);
  await f.index.sync();
  f.fail(true);
  await assert.rejects(f.index.sync(), /RPC offline/);
  const stale = f.index.workspace({ role: "observer" });
  assert.equal(stale.status.stale, true);
  assert.equal(stale.history.total, 8);
  assert.equal(stale.status.error, "Audit synchronization unavailable");
  f.fail(false);
  await f.index.sync();
  assert.equal(f.index.workspace({ role: "observer" }).status.stale, false);
  f.advanceTime();
  assert.equal(f.index.workspace({ role: "observer" }).status.stale, true);
});

test("detects a reset/fork at the checkpoint even when genesis and deployment addresses are unchanged", async (t) => {
  const f = await fixture(t);
  await f.index.sync();
  f.fork();
  await assert.rejects(f.index.sync(), /checkpoint block hash changed/);
  assert.equal(f.index.workspace({ role: "observer" }).status.stale, true);
});

test("rejects a mismatched deployment domain, corrupt state, and concurrent writer", async (t) => {
  const f = await fixture(t);
  await f.index.sync();
  await assert.rejects(createAuditIndexer({ manifest, source: f.source, statePath: f.statePath }), /locked/);
  await f.index.close();
  await assert.rejects(createAuditIndexer({
    manifest: { ...manifest, deploymentTransactions: { ...manifest.deploymentTransactions, MedicalAccessController: hash(99) } },
    source: f.source, statePath: f.statePath,
  }), /checkpoint does not match/);
  const state = JSON.parse(await readFile(f.statePath, "utf8"));
  state.events[0].args = null;
  await writeFile(f.statePath, JSON.stringify(state));
  await assert.rejects(createAuditIndexer({ manifest, source: f.source, statePath: f.statePath }), /corrupt/);
});

test("search and pagination use the complete filtered record catalogue", async (t) => {
  const f = await fixture(t);
  const records = Array.from({ length: 20 }, (_, i): AuditEvent => ({
    ...event(1, "RecordRegistered", { recordId: hash(1000 + i), patient }, i),
    record: { recordId: hash(1000 + i), patient, facilityId: hash(10), ciphertextHash: hash(2000 + i), categoryCode: 1, active: true },
  }));
  f.setLogs(records);
  await f.index.sync();
  assert.equal(f.index.workspace({ role: "observer", page: 1 }).records.items.length, 12);
  assert.equal(f.index.workspace({ role: "observer", page: 2 }).records.items.length, 8);
  assert.equal(f.index.workspace({ role: "patient", account: patient, search: hash(1000) }).records.total, 1);
});
