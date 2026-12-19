import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { BlockNotFoundError, decodeEventLog, keccak256, parseAbi, TimeoutError, toHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hashClinicalEvidence } from "../oracle/emergency-context.ts";
import { createMockFacilityApi } from "../oracle/mock-api.ts";
import { connectOracle, createOracleWorker } from "../oracle/worker.ts";
import { besuClients, connectGateway, controllerAbi, EMERGENCY_MODE } from "./chain.ts";
import { createGateway } from "./http.ts";
import { recordStore } from "./records.ts";
import { loadDeployment } from "./start.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const abi = [...controllerAbi, ...parseAbi(["function getEffectiveStatus(uint256 requestId) view returns (uint8)"])] as const;

async function listen(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

test("Besu emergency expiry boundary with controlled gateway clock and real contract state", { timeout: 180_000 }, async (t) => {
  const startedAt = new Date().toISOString();
  const report: Record<string, unknown> = { id: "BG-07-clock", startedAt, passed: false,
    expected: "HTTP 403 with no RME at gateway clock == expiresAt while the real Besu grant is still active. At the first committed expiry block contract access is denied.",
    methodology: "Seeded development wallets and encrypted record, real Besu request and oracle resolution, production HTTP handler. Only the gateway clock is controlled for the equality probe." };
  t.after(async () => {
    report.checkedAt = new Date().toISOString();
    const path = join(root, "docs", "validation", `gateway-emergency-expiry-${startedAt.replace(/[:.]/g, "-")}.json`);
    await writeFile(path, JSON.stringify(report, (_, value) => typeof value === "bigint" ? value.toString() : value, 2) + "\n", { flag: "wx" });
    t.diagnostic(`Validation report: ${path}`);
  });
  const env = parseEnv(await readFile(join(root, "secrets", "demo.env"), "utf8"));
  function account(name: string) {
    const key = env[name];
    assert.ok(key && /^0x[0-9a-fA-F]{64}$/.test(key), "Run demo:prepare and demo:seed before this test");
    return privateKeyToAccount(key as Hex);
  }
  const patient = account("DEMO_PATIENT_PRIVATE_KEY"), clinician = account("DEMO_CLINICIAN_PRIVATE_KEY");
  const oracle = account("ORACLE_PRIVATE_KEY"), gateway = account("GATEWAY_PRIVATE_KEY");
  const rpcUrl = "http://127.0.0.1:8545";
  const deployment = await loadDeployment();
  const target = { abi, address: deployment.controller };
  const { reader, wallet } = besuClients(rpcUrl);
  const recordId = keccak256(toHex(`rme-demo:triage:${patient.address.toLowerCase()}`));
  const record = await reader.readContract({ ...target, functionName: "getRecord", args: [recordId] });
  assert.ok(record.exists && record.active && record.patient.toLowerCase() === patient.address.toLowerCase(), "Seed the demo fixture first");
  const recordKey = env.GATEWAY_RECORD_KEY;
  assert.ok(recordKey && /^[0-9a-fA-F]{64}$/.test(recordKey), "Missing seeded demo record key");
  const store = recordStore(join(root, "gateway", ".runtime", "records"), Buffer.from(recordKey, "hex"));
  const plaintext = await store.open(recordId, record.ciphertextHash);
  const chain = await connectOracle({ ...deployment, rpcUrl, account: oracle });
  const serviceToken = randomBytes(24).toString("hex");
  const facilityApi = createMockFacilityApi({ facilityId: chain.facilityId, serviceToken });
  const apiBaseUrl = await listen(facilityApi.server);
  t.after(() => new Promise<void>((resolve) => facilityApi.server.close(() => resolve())));
  const runtime = join(root, "gateway", ".runtime");
  await mkdir(runtime, { recursive: true });
  const directory = await mkdtemp(join(runtime, "besu-expiry-"));
  const checkpointPath = join(directory, "checkpoint.json"), auditPath = join(directory, "delivery.jsonl");
  let controlledClock: bigint | undefined;
  const gatewayChain = await connectGateway({ ...deployment, rpcUrl, account: gateway,
    clock: () => controlledClock ?? BigInt(Math.floor(Date.now() / 1000)) });
  let origin = "";
  const server = createGateway({ chain: gatewayChain, store, auditPath, gateway: gateway.address, controller: deployment.controller, origin: () => origin });
  origin = await listen(server);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const worker = createOracleWorker({ chain, apiBaseUrl, serviceToken, checkpointPath, auditPath: join(directory, "decisions.jsonl") });

  async function head() {
    for (let i = 0; ; i++) {
      try { return await reader.getBlock({ blockNumber: await reader.getBlockNumber({ cacheTime: 0 }) }); }
      catch (error) {
        if (i >= 4 || !(error instanceof BlockNotFoundError || error instanceof TimeoutError)) throw error;
        await delay(100);
      }
    }
  }
  const firstBlock = (await head()).number;
  await writeFile(checkpointPath, JSON.stringify({ ...await worker.loadCheckpoint(), lastProcessedBlock: firstBlock.toString() }) + "\n", { flag: "wx" });
  const encounterId = toHex(randomBytes(32));
  const evidence = { salt: toHex(randomBytes(32)), canonicalEvidence: "Synthetic expiry fixture" };
  const requestTx = await wallet(clinician).writeContract({ ...target, functionName: "requestEmergency",
    args: [patient.address, [recordId], encounterId, 1, hashClinicalEvidence(evidence.salt, evidence.canonicalEvidence), 34n] });
  report.requestTx = requestTx;
  const requestReceipt = await reader.waitForTransactionReceipt({ hash: requestTx, timeout: 60_000 });
  assert.equal(requestReceipt.status, "success");
  const { args } = decodeEventLog({ abi, eventName: "EmergencyRequested", ...requestReceipt.logs[0] });
  const requestId = args.requestId;
  facilityApi.upsert({ encounterId, facilityId: chain.facilityId, patientWallet: patient.address,
    clinicianWallet: clinician.address, attendingClinicianWallet: clinician.address, encounterStatus: "in-progress", visitClass: "EMER",
    triageSeverity: "resuscitation", responsiveness: "unresponsive", consentCapable: false,
    evidence, observedAt: Number((await head()).timestamp) });
  const result = await worker.syncOnce();
  const decision = result.decisions.find((entry) => entry.requestId === requestId.toString());
  assert.ok(decision?.transactionHash);
  assert.equal(decision.outcome, "approved");
  const resolution = await reader.getTransactionReceipt({ hash: decision.transactionHash });
  assert.equal(resolution.status, "success");
  const request = await reader.readContract({ ...target, functionName: "getRequest", args: [requestId] });
  assert.equal(request.status, 2);
  Object.assign(report, { ...deployment, chainId: await reader.getChainId(), recordId, clinician: clinician.address, requestId,
    requestTx, resolutionTx: resolution.transactionHash, resolutionBlock: resolution.blockNumber, activatedAt: request.activatedAt, expiresAt: request.expiresAt });

  const post = (path: string, body: object) => fetch(origin + path, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  const attempts: Record<string, unknown>[] = [];
  report.attempts = attempts;
  while ((await head()).timestamp < request.expiresAt - 10n) await delay(150);
  for (let i = 0; i < 3; i++) {
    const challengeResponse = await post("/challenge", { clinician: clinician.address, recordId, mode: EMERGENCY_MODE, requestId: requestId.toString() });
    assert.equal(challengeResponse.status, 201);
    const challenge = await challengeResponse.json() as { nonce: Hex; message: string };
    const signature = await clinician.signMessage({ message: challenge.message });
    const current = await head();
    const contractAllowed = await reader.readContract({ ...target, functionName: "canRead", args: [clinician.address, recordId, EMERGENCY_MODE, requestId], blockNumber: current.number });
    controlledClock = request.expiresAt;
    try {
      const response = await post("/records/read", { nonce: challenge.nonce, signature });
      const bytes = Buffer.from(await response.arrayBuffer());
      const error = JSON.parse(bytes.toString()).error;
      const attempt = { gatewayClock: controlledClock, block: current.number, blockTimestamp: current.timestamp, contractAllowed,
        httpStatus: response.status, error, payloadDelivered: bytes.equals(plaintext), accessId: response.headers.get("x-access-id") };
      attempts.push(attempt);
      assert.equal(attempt.payloadDelivered, false);
      assert.equal(attempt.accessId, null);
      if (response.status === 403) {
        assert.deepEqual(JSON.parse(bytes.toString()), { error: "read_denied" });
        assert.equal(contractAllowed, true, "The probe must isolate gateway clock equality while chain access is still active");
        report.gatewayBoundary = attempt;
        break;
      }
      assert.equal(response.status, 503);
      assert.equal(error, "record_unavailable");
    } finally { controlledClock = undefined; }
  }
  assert.ok(report.gatewayBoundary, "No exact gateway-clock denial while the Besu grant was still active");
  let last = await head();
  while (last.timestamp < request.expiresAt) { await delay(150); last = await head(); }
  // Inspect committed blocks by number so an RPC poll that misses a block does not lose the equality observation.
  let boundary = last;
  while (boundary.number > resolution.blockNumber) {
    const previous = await reader.getBlock({ blockNumber: boundary.number - 1n });
    if (previous.timestamp < request.expiresAt) break;
    boundary = previous;
  }
  const state = await reader.readContract({ ...target, functionName: "getEffectiveStatus", args: [requestId], blockNumber: boundary.number });
  const allowed = await reader.readContract({ ...target, functionName: "canRead", args: [clinician.address, recordId, EMERGENCY_MODE, requestId], blockNumber: boundary.number });
  report.contractBoundary = { block: boundary.number, blockHash: boundary.hash, timestamp: boundary.timestamp,
    exactTimestamp: boundary.timestamp === request.expiresAt, effectiveStatus: state, canRead: allowed };
  assert.equal(state, 4);
  assert.equal(allowed, false);
  const audit = (await readFile(auditPath, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
  report.audit = audit;
  assert.ok(audit.some((entry) => entry.outcome === "denied" && Date.parse(entry.time) < Number(request.expiresAt) * 1_000),
    "The gateway clock probe must deny access before natural expiry");
  assert.ok(audit.every((entry) => !entry.transaction && !["authorized", "response_finished"].includes(entry.outcome)));
  report.passed = true;
});
