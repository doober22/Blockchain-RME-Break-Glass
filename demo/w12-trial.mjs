import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, appendFile } from "node:fs/promises";
import { cpus, platform, release, totalmem } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { randomBytes } from "node:crypto";
import { decodeEventLog, encodeAbiParameters, encodeFunctionData, keccak256, toHex, zeroHash } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { compose, health, json, ROOT, sleep } from "../infrastructure/lib.mjs";
import { verifyLiveDeployment } from "../frontend/integration.ts";
import { loadVerificationArtifacts } from "../frontend/public-artifacts.ts";
import { createMockFacilityApi } from "../oracle/mock-api.ts";
import { loadOracleDeployment } from "../oracle/start.ts";
import { connectOracle, createOracleWorker, oracleClients } from "../oracle/worker.ts";
import { connectGateway } from "../gateway/chain.ts";
import { createGateway } from "../gateway/http.ts";
import { recordStore } from "../gateway/records.ts";

const rpcUrl = "http://127.0.0.1:8545";
const trials = 100;
const base = join(ROOT, "oracle", ".runtime");
await mkdir(base, { recursive: true });
const directory = await mkdtemp(join(base, "w12-"));
const env = parseEnv(await readFile(join(ROOT, "secrets", "demo.env"), "utf8"));
const patient = privateKeyToAccount(env.DEMO_PATIENT_PRIVATE_KEY);
const clinician = privateKeyToAccount(env.DEMO_CLINICIAN_PRIVATE_KEY);
const oracle = privateKeyToAccount(env.ORACLE_PRIVATE_KEY);
const gateway = privateKeyToAccount(env.GATEWAY_PRIVATE_KEY);
const facility = env.ORACLE_MOCK_FACILITY_ID;
const recordId = keccak256(toHex(`rme-demo:triage:${patient.address.toLowerCase()}`));
const deployment = await loadOracleDeployment();
const manifest = JSON.parse(await readFile(join(ROOT, "smart-contract", "deployments", "1337.json"), "utf8"));
const abi = JSON.parse(await readFile(join(ROOT, "smart-contract", "abi", "MedicalAccessController.json"), "utf8"));
const target = { address: deployment.controller, abi };
const { reader, wallet } = oracleClients(rpcUrl);
const startHealth = await health();
await verifyLiveDeployment({ manifest, artifacts: await loadVerificationArtifacts(), rpcUrl });
const record = await reader.readContract({ ...target, functionName: "getRecord", args: [recordId] });
assert.ok(record.exists && record.active && record.patient.toLowerCase() === patient.address.toLowerCase());
const serviceToken = env.ORACLE_SERVICE_TOKEN;
const api = createMockFacilityApi({ facilityId: facility, serviceToken });
const bind = async (server) => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return `http://127.0.0.1:${server.address().port}`;
};
const close = (server) => new Promise((resolve) => server.close(resolve));
const apiBaseUrl = await bind(api.server);
let apiMs = [];
const chain = await connectOracle({ ...deployment, rpcUrl, account: oracle });
const worker = createOracleWorker({
  chain, apiBaseUrl, serviceToken,
  checkpointPath: join(directory, "checkpoint.json"), auditPath: join(directory, "decisions.jsonl"),
  fetchImpl: async (...args) => {
    const start = performance.now();
    const response = await fetch(...args);
    const bytes = await response.arrayBuffer();
    apiMs.push(performance.now() - start);
    return new Response(bytes, { status: response.status, headers: response.headers });
  },
});
const rows = [];
const round = (value) => Math.round(value * 10) / 10;
const stats = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? Object.fromEntries([["min", sorted[0]], ["p50", sorted[Math.ceil(sorted.length * .5) - 1]],
    ["p95", sorted[Math.ceil(sorted.length * .95) - 1]], ["max", sorted.at(-1)]].map(([k, n]) => [k, round(n)])) : null;
};
const report = {
  methodology: "100 sequential one-record requests. Timer starts before eth_sendRawTransaction and ends when the polling oracle has validated the successful decision receipt. No artificial inter-trial delay. Local account signing timed separately.",
  host: { cpu: cpus()[0]?.model, logicalCores: cpus().length, ramGiB: round(totalmem() / 2 ** 30), os: `${platform()} ${release()}`, node: process.version },
  besu: await reader.request({ method: "web3_clientVersion" }),
  startHealth, genesisHash: deployment.genesisHash, controller: deployment.controller,
  configuredBlockPeriodSeconds: 2, oraclePollMs: 2000, trials, concurrency: 1, recordScope: 1, rows,
};
const storageWord = async (slot, blockNumber) => {
  const value = await reader.getStorageAt({ address: target.address, slot, blockNumber });
  return value !== undefined && BigInt(value) !== BigInt(zeroHash);
};
const mappingSlot = (type, key, slot) => keccak256(encodeAbiParameters([{ type }, { type: "uint256" }], [key, slot]));
const offset = (slot, n) => toHex(BigInt(slot) + BigInt(n), { size: 32 });

async function measureStorage(before, after) {
  // Controller v1 has no inherited storage. The three request mappings occupy slots 2, 4 and 5.
  let newWords = 0;
  let newlyAllocatedRequests = 0;
  for (const row of rows.filter((item) => item.requestId)) {
    const requestId = BigInt(row.requestId);
    const request = mappingSlot("uint256", requestId, 2n);
    const scope = mappingSlot("uint256", requestId, 4n);
    const included = mappingSlot("bytes32", recordId, BigInt(mappingSlot("uint256", requestId, 5n)));
    const slots = [...Array.from({ length: 10 }, (_, i) => offset(request, i)), scope, keccak256(scope), included];
    // Bonsai can prune historical state during the study. These request IDs were not allocated
    // before the run, so their mapping entries were zero. Check that the selected scope stores 1.
    assert.equal(BigInt(await reader.getStorageAt({ address: target.address, slot: scope, blockNumber: after })), 1n);
    const present = await Promise.all(slots.map((slot) => storageWord(slot, after)));
    newWords += present.filter(Boolean).length;
    newlyAllocatedRequests++;
  }
  return { beforeBlock: String(before), afterBlock: String(after), newlyAllocatedRequests, newWords, logicalBytes: newWords * 32 };
}

async function checkQuorum() {
  const store = recordStore(join(ROOT, "gateway", ".runtime", "records"), Buffer.from(env.GATEWAY_RECORD_KEY, "hex"));
  const chain = await connectGateway({ ...deployment, rpcUrl, account: gateway });
  const auditPath = join(directory, "delivery.jsonl");
  const origin = () => `http://127.0.0.1:${server.address().port}`;
  const server = createGateway({ chain, store, auditPath, origin, gateway: gateway.address, controller: deployment.controller });
  const url = await bind(server);
  const write = wallet(patient);
  const stopped = [];
  const evidence = {};
  const post = (path, value) => fetch(url + path, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value), signal: AbortSignal.timeout(30_000) });
  try {
    const now = (await reader.getBlock()).timestamp;
    const grant = await reader.waitForTransactionReceipt({ hash: await write.writeContract({ ...target,
      functionName: "grantConsent", args: [clinician.address, recordId, now + 900n] }), timeout: 15_000 });
    assert.equal(grant.status, "success");
    const { args } = grant.logs.map((log) => decodeEventLog({ abi, ...log })).find((log) => log.eventName === "ConsentGranted");
    async function read() {
      const challenge = await post("/challenge", { clinician: clinician.address, recordId, consentId: String(args.consentId) });
      assert.equal(challenge.status, 201);
      const { nonce, message } = await challenge.json();
      const signature = await clinician.signMessage({ message });
      const response = await post("/records/read", { nonce, signature });
      const bytes = Buffer.from(await response.arrayBuffer());
      return { status: response.status, accessId: response.headers.get("x-access-id"),
        recordDelivered: response.status === 200 && bytes.equals(await store.open(recordId, record.ciphertextHash)),
        error: response.status === 200 ? undefined : JSON.parse(bytes.toString()).error };
    }
    const stopValidator = async (name) => {
      stopped.push(name);
      await compose(["stop", name]);
    };
    await stopValidator("validator4");
    evidence.oneValidatorOffline = await read();
    assert.equal(evidence.oneValidatorOffline.recordDelivered, true);
    await stopValidator("validator3");
    const frozen = await reader.getBlock();
    await sleep(14_000);
    evidence.noQuorum = await read();
    evidence.noQuorum.beforeBlock = String(frozen.number);
    evidence.noQuorum.afterBlock = String((await reader.getBlock()).number);
    assert.equal(evidence.noQuorum.beforeBlock, evidence.noQuorum.afterBlock);
    assert.equal(evidence.noQuorum.status, 503);
    assert.equal(evidence.noQuorum.accessId, null);
    await compose(["start", ...stopped]);
    evidence.recovery = await health();
    stopped.length = 0;
    evidence.afterRecovery = await read();
    assert.equal(evidence.afterRecovery.recordDelivered, true);
    return evidence;
  } finally {
    try {
      if (stopped.length) {
        await compose(["start", ...stopped]);
        evidence.recovery = await health();
      }
      if (evidence.noQuorum) {
        const entries = (await readFile(auditPath, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
        evidence.auditOutcomes = entries.map(({ outcome, transaction, accessId }) => ({ outcome, transaction, accessId }));
      }
    } finally {
      await json(join(directory, "quorum.json"), evidence);
      await close(server);
    }
  }
}
try {
  await worker.syncOnce(); // Catch up before timing any request.
  const before = (await reader.getBlock()).number;
  let stop = false;
  let latestDecision;
  const polling = (async () => {
    while (!stop) {
      try {
        const batch = await worker.syncOnce();
        for (const decision of batch.decisions) latestDecision = { ...decision, observedAtMs: performance.now() };
      } catch (error) {
        await appendFile(join(directory, "worker-errors.jsonl"), JSON.stringify({ at: new Date().toISOString(), error: error.shortMessage ?? error.message }) + "\n");
      }
      if (!stop) await sleep(2000);
    }
  })();
  try {
    for (let trial = 1; trial <= trials; trial++) {
      const result = { trial };
      apiMs = [];
      try {
        const encounterId = toHex(randomBytes(32));
        const context = api.upsert({
          encounterId, facilityId: facility, patientWallet: patient.address, clinicianWallet: clinician.address,
          attendingClinicianWallet: clinician.address, encounterStatus: "in-progress", visitClass: "EMER",
          triageSeverity: "resuscitation", responsiveness: "unresponsive", consentCapable: false,
          evidence: { salt: toHex(randomBytes(32)), canonicalEvidence: "Synthetic approved W12 encounter" },
          observedAt: Number((await reader.getBlock()).timestamp),
        });
        const signer = wallet(clinician);
        const prepared = await signer.prepareTransactionRequest({
          to: target.address, data: encodeFunctionData({ abi, functionName: "requestEmergency",
            args: [patient.address, [recordId], encounterId, 1, context.evidenceCommitment, 300n] }),
        });
        const signingStart = performance.now();
        const serializedTransaction = await clinician.signTransaction(prepared);
        result.signingMs = round(performance.now() - signingStart);
        const sentAt = performance.now();
        result.requestTx = await signer.sendRawTransaction({ serializedTransaction });
        const receipt = await reader.waitForTransactionReceipt({ hash: result.requestTx, timeout: 15_000 });
        assert.equal(receipt.status, "success");
        const event = receipt.logs.map((log) => decodeEventLog({ abi, ...log })).find((log) => log.eventName === "EmergencyRequested");
        assert.ok(event);
        result.requestId = event.args.requestId.toString();
        result.requestGas = Number(receipt.gasUsed);
        result.requestBlock = receipt.blockNumber.toString();
        while (latestDecision?.requestId !== result.requestId && performance.now() - sentAt < 65_000) await sleep(40);
        if (latestDecision?.requestId !== result.requestId) throw new Error("Oracle decision timed out");
        if (latestDecision.outcome !== "approved") throw new Error(`Oracle ${latestDecision.outcome}: ${latestDecision.reason ?? ""}`);
        result.latencyMs = round(latestDecision.observedAtMs - sentAt);
        result.decisionTx = latestDecision.transactionHash;
        const decision = await reader.getTransactionReceipt({ hash: result.decisionTx });
        assert.equal(decision.status, "success");
        result.decisionGas = Number(decision.gasUsed);
        result.decisionBlock = decision.blockNumber.toString();
        result.outcome = "approved";
      } catch (error) {
        result.outcome = "failed";
        result.error = error.shortMessage ?? error.message;
      }
      result.facilityApiMs = apiMs.map(round);
      rows.push(result);
      await appendFile(join(directory, "trials.jsonl"), JSON.stringify(result) + "\n");
      if (trial % 10 === 0 || result.outcome === "failed") console.log(`Trial ${trial}/${trials} ${result.outcome}`, result.error ?? "");
    }
  } finally { stop = true; await polling; }
  const approved = rows.filter((row) => row.outcome === "approved");
  report.summary = {
    approved: approved.length, failures: trials - approved.length, latencyMs: stats(approved.map((r) => r.latencyMs)),
    signingMs: stats(approved.map((r) => r.signingMs)), facilityApiMs: stats(approved.flatMap((r) => r.facilityApiMs)),
    requestGas: stats(approved.map((r) => r.requestGas)), decisionGas: stats(approved.map((r) => r.decisionGas)),
  };
  await json(join(directory, "report.json"), report);
  console.log(JSON.stringify({ directory, summary: report.summary }));
  report.storage = await measureStorage(before, (await reader.getBlock()).number);
  await json(join(directory, "report.json"), report);
  report.quorum = await checkQuorum();
  await json(join(directory, "report.json"), report);
  console.log(JSON.stringify({ storage: report.storage, quorum: report.quorum }));
} finally {
  await close(api.server);
}
