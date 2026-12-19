import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { join } from "node:path";
import { loadEnvFile } from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BlockNotFoundError, decodeEventLog, getAddress, keccak256, parseAbi, parseAbiItem, TimeoutError, toHex, type Address, type Hex, type TransactionReceipt } from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { hashClinicalEvidence } from "../oracle/emergency-context.ts";
import { createMockFacilityApi } from "../oracle/mock-api.ts";
import { connectOracle, createOracleWorker } from "../oracle/worker.ts";
import { besuClients, connectGateway, controllerAbi, EMERGENCY_MODE } from "./chain.ts";
import { createGateway } from "./http.ts";
import { recordFile, recordStore } from "./records.ts";
import { loadDeployment } from "./start.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const registryAbi = parseAbi([
  "function registerFacility(bytes32 facilityId)",
  "function registerParticipant(address account, bytes32 role, bytes32 facilityId, uint64 validUntil)",
]);
const abi = [...controllerAbi, ...parseAbi([
  "function getEffectiveStatus(uint256 requestId) view returns (uint8)",
])] as const;
const accessEvent = parseAbiItem("event AccessAuthorized(bytes32 indexed accessId, bytes32 indexed recordId, address indexed patient,address clinician,address gateway,uint8 mode,uint256 grantId,uint64 timestamp)");

type AuditEntry = { accessId: Hex; mode: number; grantId: string; recordId: Hex; clinician: Address; transaction?: Hex; outcome: string; time: string };
type Scope = { requestId: bigint; recordId: Hex; clinician: Address };
type Proof = { nonce: Hex; signature: Hex };
type ReadEvidence = {
  requestId: string; recordId: Hex; clinician: Address; httpStatus: number; accessId: string | null;
  payloadDelivered: boolean; bodyHash: Hex; error?: string; headBefore: string; headAfter: string; wallTime: number;
  audit: AuditEntry[];
};
type Scenario = { id: string; scenario: string; expected: string; actual: Record<string, unknown>; passed: boolean; error?: string };

function receiptEvidence(receipt: TransactionReceipt) {
  return { transactionHash: receipt.transactionHash, blockNumber: receipt.blockNumber.toString(), blockHash: receipt.blockHash,
    status: receipt.status, gasUsed: receipt.gasUsed.toString() };
}

async function bind(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

function close(server: Server) {
  return new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

test("Besu emergency break-glass delivers only authorized records and reconciles real receipts with HTTP outcomes", { timeout: 900_000 }, async (t) => {
  const startedAt = new Date().toISOString();
  const cases: Scenario[] = [];
  const reads: ReadEvidence[] = [];
  const environment: Record<string, unknown> = {};
  let completed = false;
  t.after(async () => {
    const report = { schemaVersion: 1, startedAt, checkedAt: new Date().toISOString(), environment, cases: [...cases].sort((a, b) => a.id.localeCompare(b.id)),
      summary: { passed: cases.filter((row) => row.passed).length, failed: cases.filter((row) => !row.passed).length,
        completed, passedAll: completed && cases.every((row) => row.passed) } };
    const directory = join(root, "docs", "validation");
    await mkdir(directory, { recursive: true });
    const stamp = startedAt.replace(/[:.]/g, "-");
    const path = join(directory, `gateway-emergency-break-glass-${stamp}.json`);
    await writeFile(path, JSON.stringify(report, (_, value) => typeof value === "bigint" ? value.toString() : value, 2) + "\n", { flag: "wx" });
    t.diagnostic(`Validation report: ${path}`);
  });

  loadEnvFile(join(root, ".env"));
  const adminKey = process.env.DEPLOYER_PRIVATE_KEY;
  assert.ok(adminKey && /^0x[0-9a-fA-F]{64}$/.test(adminKey), "Initialize the local Besu development chain first");
  const rpcUrl = process.env.BESU_RPC_URL ?? "http://127.0.0.1:8545";
  assert.ok(["http://127.0.0.1:8545", "http://localhost:8545"].includes(rpcUrl), "Only the local Besu chain is supported");
  const deployment = await loadDeployment();
  const [patientAccount, clinicianAccount, otherClinician, gatewayAccount, oracleAccount, wrongOracle, auditorAccount] =
    Array.from({ length: 7 }, () => privateKeyToAccount(generatePrivateKey()));
  const actors = [patientAccount, clinicianAccount, otherClinician, gatewayAccount, oracleAccount, wrongOracle, auditorAccount];
  const runChain = (...args: string[]) => execFileSync(process.execPath, [join(root, "infrastructure", "chain.mjs"), ...args],
    { cwd: root, stdio: "inherit", timeout: 360_000 });
  runChain("stop");
  try {
    for (const actor of actors) runChain("approve", "--address", actor.address);
  } finally {
    runChain("start");
  }
  for (const actor of actors.filter((actor) => actor !== otherClinician)) runChain("fund", "--address", actor.address, "--amount", "1");

  const { reader, wallet } = besuClients(rpcUrl);
  const admin = wallet(privateKeyToAccount(adminKey as Hex));
  const clinician = wallet(clinicianAccount), patient = wallet(patientAccount), facilityGateway = wallet(gatewayAccount);
  const registry = { abi: registryAbi, address: deployment.registry };
  const controller = { abi, address: deployment.controller };
  const fixtureStart = (await reader.getBlock()).number;
  const issuer = keccak256(toHex(`break-glass-issuer:${gatewayAccount.address}`));
  const requester = keccak256(toHex(`break-glass-requester:${oracleAccount.address}`));
  Object.assign(environment, { ...deployment, chainId: await reader.getChainId(), client: await reader.request({ method: "web3_clientVersion" }),
    node: process.version, baseCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
    testSourceSha256: createHash("sha256").update(await readFile(fileURLToPath(import.meta.url))).digest("hex"),
    fixtureStartBlock: fixtureStart, issuerFacility: issuer, requesterFacility: requester,
    retryPolicy: "Retry a policy read at most twice with a new signed challenge after transient HTTP 503. Preserve all HTTP attempts and require every unavailable response to release no payload. Never retry 401, 403, or 502 as success.",
    actors: { patient: patientAccount.address, clinician: clinicianAccount.address, otherClinician: otherClinician.address,
      gateway: gatewayAccount.address, oracle: oracleAccount.address, wrongOracle: wrongOracle.address, auditor: auditorAccount.address } });

  const confirmed = async (hash: Hex, expected: "success" | "reverted" = "success") => {
    const receipt = await reader.waitForTransactionReceipt({ hash, timeout: 20_000, retryCount: 0 });
    assert.equal(receipt.status, expected);
    assert.equal((await reader.getBlock({ blockNumber: receipt.blockNumber })).hash, receipt.blockHash);
    if (expected === "reverted") assert.equal(receipt.logs.length, 0);
    return receipt;
  };
  for (const facility of [issuer, requester]) await confirmed(await admin.writeContract({ ...registry, functionName: "registerFacility", args: [facility] }));
  const validUntil = (await reader.getBlock()).timestamp + 7_200n;
  for (const [actor, role, facility] of [
    [patientAccount, "PATIENT_ROLE", issuer], [clinicianAccount, "CLINICIAN_ROLE", requester],
    [otherClinician, "CLINICIAN_ROLE", requester], [gatewayAccount, "GATEWAY_ROLE", issuer],
    [oracleAccount, "ORACLE_ROLE", requester], [wrongOracle, "ORACLE_ROLE", issuer], [auditorAccount, "AUDITOR_ROLE", issuer],
  ] as const) {
    await confirmed(await admin.writeContract({ ...registry, functionName: "registerParticipant",
      args: [actor.address, keccak256(toHex(role)), facility, validUntil] }));
  }

  const runtime = join(root, "gateway", ".runtime");
  await mkdir(runtime, { recursive: true });
  const directory = await mkdtemp(join(runtime, "besu-break-glass-"));
  const auditPath = join(directory, "delivery.jsonl");
  const store = recordStore(directory, randomBytes(32));
  const records = new Map<Hex, Buffer>();
  const commitments: Record<string, Hex> = {};
  for (let i = 1; i <= 3; i++) {
    const id = keccak256(toHex(`break-glass-record:${gatewayAccount.address}:${i}`));
    const data = Buffer.from(JSON.stringify({ synthetic: true, fixture: `emergency-record-${i}` }));
    records.set(id, data);
    commitments[id] = await store.put(id, data);
    await confirmed(await facilityGateway.writeContract({ ...controller, functionName: "registerRecord", args: [id, patientAccount.address, commitments[id], i] }));
  }
  const [first, second, outside] = [...records.keys()];
  const scope = [first, second].sort();
  environment.records = commitments;
  const serviceToken = randomBytes(24).toString("hex");
  const slowEncounters = new Set<Hex>();
  const api = createMockFacilityApi({ facilityId: requester, serviceToken, async loadEncounter(id) {
    if (slowEncounters.has(id)) await delay(4_000);
    return undefined;
  } });
  const apiBaseUrl = await bind(api.server);
  t.after(() => close(api.server));
  const checkpointPath = join(directory, "checkpoint.json");
  const worker = createOracleWorker({ chain: await connectOracle({ ...deployment, rpcUrl, account: oracleAccount }),
    apiBaseUrl, serviceToken, checkpointPath, auditPath: join(directory, "decisions.jsonl") });
  // This oracle and its facility were registered after fixtureStart. No earlier request
  // can belong to this new facility, so begin the event scan at the fixture boundary.
  await writeFile(checkpointPath, JSON.stringify({ ...await worker.loadCheckpoint(), lastProcessedBlock: (fixtureStart - 1n).toString() }) + "\n", { flag: "wx" });
  environment.oracleFirstBlock = fixtureStart;
  await worker.syncOnce();
  const gatewayChain = await connectGateway({ ...deployment, rpcUrl, account: gatewayAccount });
  let origin = "";
  const server = createGateway({ chain: gatewayChain, store, auditPath, origin: () => origin,
    gateway: gatewayAccount.address, controller: deployment.controller });
  origin = await bind(server);
  t.after(() => close(server));

  async function scenario(id: string, name: string, expected: string, execute: (actual: Record<string, unknown>) => Promise<void>) {
    await t.test(`${id} ${name}`, async () => {
      const row: Scenario = { id, scenario: name, expected, actual: {}, passed: false };
      cases.push(row);
      try {
        await execute(row.actual);
        row.passed = true;
      } catch (error) {
        row.error = error instanceof Error ? error.message : String(error);
        throw error;
      }
    });
  }

  async function newRequest(options: { duration?: bigint; approved?: boolean; fault?: "timeout" | "mismatch" | "stale" } = {}) {
    const encounterId = toHex(randomBytes(32));
    const evidence = { salt: toHex(randomBytes(32)), canonicalEvidence: "Synthetic emergency assessment" };
    const commitment = hashClinicalEvidence(evidence.salt, evidence.canonicalEvidence);
    const receipt = await confirmed(await clinician.writeContract({ ...controller, functionName: "requestEmergency",
      args: [patientAccount.address, scope, encounterId, 1, commitment, options.duration ?? 300n] }));
    const event = receipt.logs.map((log) => decodeEventLog({ abi, eventName: "EmergencyRequested", ...log }))[0];
    const requestId = event.args.requestId;
    const observedAt = (await reader.getBlock({ blockNumber: receipt.blockNumber })).timestamp;
    if (options.fault === "timeout") slowEncounters.add(encounterId);
    else api.upsert({ encounterId, facilityId: requester, patientWallet: patientAccount.address, clinicianWallet: clinicianAccount.address,
      attendingClinicianWallet: clinicianAccount.address, encounterStatus: "in-progress", visitClass: "EMER", triageSeverity: "resuscitation",
      responsiveness: options.approved === false ? "alert" : "unresponsive", consentCapable: options.approved === false,
      evidence: options.fault === "mismatch" ? { commitment: toHex(randomBytes(32)) } : evidence,
      observedAt: Number(options.fault === "stale" ? observedAt - 61n : observedAt), validitySeconds: 60 });
    return { requestId, requestHash: event.args.requestHash, observedAt, requestTx: receiptEvidence(receipt) };
  }
  const requestState = (requestId: bigint) => reader.readContract({ ...controller, functionName: "getRequest", args: [requestId] });
  const effectiveStatus = (requestId: bigint, blockNumber?: bigint) => reader.readContract({ ...controller, functionName: "getEffectiveStatus", args: [requestId], blockNumber });
  async function resolve(requestId: bigint, expected: "approved" | "rejected" | "abstained", actual: Record<string, unknown>, reason?: string) {
    const result = await worker.syncOnce();
    const decision = result.decisions.find((entry) => entry.requestId === requestId.toString());
    assert.ok(decision, `Missing oracle outcome for request ${requestId}`);
    actual.oracleDecision = decision;
    assert.equal(decision.outcome, expected);
    if (reason) assert.equal(decision.reason, reason);
    const state = await requestState(requestId);
    actual.requestState = { status: state.status, activatedAt: state.activatedAt, expiresAt: state.expiresAt, attestationHash: state.attestationHash };
    assert.equal(state.status, expected === "approved" ? 2 : expected === "rejected" ? 1 : 0);
    if (expected === "abstained") {
      assert.equal(decision.transactionHash, undefined);
      assert.equal(state.activatedAt, 0n);
      assert.equal(state.expiresAt, 0n);
    } else {
      assert.ok(decision.transactionHash);
      const receipt = await reader.getTransactionReceipt({ hash: decision.transactionHash });
      assert.equal(receipt.status, "success");
      const event = receipt.logs.map((log) => decodeEventLog({ abi, eventName: "EmergencyResolved", ...log }))[0];
      assert.equal(event.args.requestId, requestId);
      assert.equal(event.args.approved, expected === "approved");
      assert.equal(event.args.attestationHash, state.attestationHash);
      assert.equal(getAddress(event.args.oracle), oracleAccount.address);
      actual.resolutionReceipt = receiptEvidence(receipt);
    }
    return state;
  }

  async function latestHead() {
    // Besu may briefly return null for latest while importing a committed block.
    // Wait for a readable canonical block, without substituting an older state.
    let timeouts = 0;
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        const number = await reader.getBlockNumber({ cacheTime: 0 });
        return await reader.getBlock({ blockNumber: number });
      } catch (error) {
        if (error instanceof TimeoutError && timeouts < 2) timeouts++;
        else if (!(error instanceof BlockNotFoundError) || attempt === 19) throw error;
        await delay(100);
      }
    }
    throw new Error("Besu head unavailable");
  }
  async function nextBlock(after?: bigint) {
    after ??= (await latestHead()).number;
    for (let i = 0; i < 150; i++) {
      const block = await latestHead();
      if (block.number > after) return block;
      await delay(100);
    }
    throw new Error("Besu did not produce the next block");
  }
  const post = (path: string, body: object) => fetch(origin + path, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  const readScope = (requestId: bigint, recordId = first, actor = clinicianAccount): Scope => ({ requestId, recordId, clinician: actor.address });
  async function proof(s: Scope, signer: PrivateKeyAccount = clinicianAccount): Promise<Proof> {
    const res = await post("/challenge", { clinician: s.clinician, recordId: s.recordId, mode: EMERGENCY_MODE, requestId: s.requestId.toString() });
    assert.equal(res.status, 201);
    const challenge = await res.json() as { nonce: Hex; message: string; mode: number; grantId: string };
    assert.equal(challenge.mode, EMERGENCY_MODE);
    assert.equal(challenge.grantId, s.requestId.toString());
    return { nonce: challenge.nonce, signature: await signer.signMessage({ message: challenge.message }) };
  }
  async function auditEntries(): Promise<AuditEntry[]> {
    try { return (await readFile(auditPath, "utf8")).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  }
  async function read(s: Scope, signed: Proof, status: number, actual: Record<string, unknown>, align = true, retryUnavailable = false) {
    const initialCount = (await auditEntries()).length;
    const before = align ? await nextBlock() : await latestHead();
    const wallTime = Math.floor(Date.now() / 1000);
    const response = await post("/records/read", signed);
    const bytes = Buffer.from(await response.arrayBuffer());
    const after = await latestHead();
    const result: ReadEvidence = { requestId: s.requestId.toString(), recordId: s.recordId, clinician: s.clinician,
      httpStatus: response.status, accessId: response.headers.get("x-access-id"), payloadDelivered: bytes.equals(records.get(s.recordId)!),
      bodyHash: keccak256(bytes), headBefore: before.timestamp.toString(), headAfter: after.timestamp.toString(), wallTime, audit: [] };
    if (response.status !== 200) result.error = JSON.parse(bytes.toString()).error;
    reads.push(result);
    actual.reads ??= [] as ReadEvidence[];
    (actual.reads as ReadEvidence[]).push(result);
    if (response.status !== 401) {
      for (let i = 0; i < 100; i++) {
        result.audit = (await auditEntries()).slice(initialCount);
        if (result.audit.some((entry) => ["response_finished", "denied", "integrity_failed", "failed"].includes(entry.outcome))) break;
        await delay(50);
      }
      assert.ok(result.audit.length, "Missing terminal delivery audit entry");
      assert.ok(result.audit.every((entry) => entry.grantId === s.requestId.toString() && entry.recordId === s.recordId
        && getAddress(entry.clinician) === getAddress(s.clinician) && entry.mode === EMERGENCY_MODE));
    } else {
      result.audit = (await auditEntries()).slice(initialCount);
      assert.equal(result.audit.length, 0);
    }
    if (response.status === 503 && retryUnavailable) {
      assert.equal(result.payloadDelivered, false);
      assert.equal(result.accessId, null);
      assert.deepEqual(JSON.parse(bytes.toString()), { error: "record_unavailable" });
      assert.equal(result.audit.at(-1)?.outcome, "failed");
      assert.ok(!result.audit.some((entry) => entry.outcome === "response_finished"));
      return result;
    }
    assert.equal(response.status, status);
    if (status === 200) {
      assert.equal(result.payloadDelivered, true);
      assert.match(result.accessId ?? "", /^0x[0-9a-f]{64}$/);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(result.audit.at(-1)?.outcome, "response_finished");
    } else {
      assert.equal(result.payloadDelivered, false);
      assert.equal(result.accessId, null);
      assert.deepEqual(JSON.parse(bytes.toString()), { error: status === 403 ? "read_denied" : status === 502 ? "record_integrity_failed" : result.error });
      if (status === 403) assert.deepEqual(result.audit.map((entry) => entry.outcome), ["denied"]);
      if (status === 502) assert.deepEqual(result.audit.map((entry) => entry.outcome), ["authorization_requested", "authorized", "integrity_failed"]);
    }
    return result;
  }
  async function attempt(s: Scope, status: number, actual: Record<string, unknown>, signer = clinicianAccount) {
    for (let i = 0; i < 3; i++) {
      const result = await read(s, await proof(s, signer), status, actual, true, i < 2 && status !== 401);
      if (result.httpStatus !== 503) return result;
    }
    throw new Error("Besu gateway remained unavailable after three attempts");
  }

  const initial = await newRequest();
  const firstScope = readScope(initial.requestId);
  await scenario("BG-02", "pending request", "403 and no authorization or payload", async (actual) => {
    actual.request = initial;
    assert.equal(await effectiveStatus(initial.requestId), 0);
    await attempt(firstScope, 403, actual);
  });
  await scenario("BG-10", "oracle from another facility", "resolution reverts and gateway denies", async (actual) => {
    const head = await latestHead();
    const receipt = await confirmed(await wallet(wrongOracle).writeContract({ ...controller, functionName: "resolveEmergency",
      args: [initial.requestId, true, initial.requestHash, head.timestamp, head.timestamp + 60n], gas: 500_000n }), "reverted");
    actual.rejectedResolution = receiptEvidence(receipt);
    assert.equal(await effectiveStatus(initial.requestId), 0);
    await attempt(firstScope, 403, actual);
  });
  await scenario("BG-01", "valid cross-facility grant", "200 and byte-identical payload for each scoped record", async (actual) => {
    actual.request = initial;
    await resolve(initial.requestId, "approved", actual);
    await attempt(firstScope, 200, actual);
    await attempt(readScope(initial.requestId, second), 200, actual);
  });
  await scenario("BG-04", "different clinician with valid own signature", "403 and no payload", async (actual) => {
    await attempt(readScope(initial.requestId, first, otherClinician), 403, actual, otherClinician);
  });
  await scenario("BG-05", "record outside emergency scope", "403 and no payload", async (actual) => {
    await attempt(readScope(initial.requestId, outside), 403, actual);
  });
  await scenario("BG-11", "replay oracle decision", "reverted resolution and unchanged activation and expiry", async (actual) => {
    const before = await requestState(initial.requestId);
    const receipt = await confirmed(await wallet(oracleAccount).writeContract({ ...controller, functionName: "resolveEmergency",
      args: [initial.requestId, true, initial.requestHash, initial.observedAt, initial.observedAt + 60n], gas: 500_000n }), "reverted");
    actual.replayReceipt = receiptEvidence(receipt);
    const after = await requestState(initial.requestId);
    actual.expiresAt = after.expiresAt;
    assert.deepEqual(after, before);
  });
  await scenario("BG-16", "wrong signer and replayed wallet proof", "401 for invalid signature and consumed challenge", async (actual) => {
    const invalid = await attempt(firstScope, 401, actual, patientAccount);
    assert.equal(invalid.error, "invalid_signature");
    for (let i = 0; i < 3; i++) {
      const signed = await proof(firstScope);
      const result = await read(firstScope, signed, 200, actual, true, i < 2);
      if (result.httpStatus === 503) continue;
      const replay = await read(firstScope, signed, 401, actual, false);
      assert.equal(replay.error, "invalid_challenge");
      return;
    }
    assert.fail("No successful wallet proof to replay");
  });
  await scenario("BG-09", "patient closes grant", "403 after successful closure", async (actual) => {
    const receipt = await confirmed(await patient.writeContract({ ...controller, functionName: "closeEmergency", args: [initial.requestId, 10] }));
    actual.closureReceipt = receiptEvidence(receipt);
    assert.equal(await effectiveStatus(initial.requestId), 3);
    await attempt(firstScope, 403, actual);
  });
  await scenario("BG-03", "negative clinical assessment", "rejected resolution and HTTP 403", async (actual) => {
    const request = await newRequest({ approved: false });
    actual.request = request;
    await resolve(request.requestId, "rejected", actual);
    await attempt(readScope(request.requestId), 403, actual);
  });
  const tamperRequest = await newRequest();
  await scenario("BG-13", "tampered ciphertext", "502 after committed authorization, no delivered record", async (actual) => {
    actual.request = tamperRequest;
    await resolve(tamperRequest.requestId, "approved", actual);
    const path = recordFile(directory, first), envelope = await readFile(path), tampered = Buffer.from(envelope);
    tampered[tampered.length - 1] ^= 1;
    await writeFile(path, tampered);
    try { await attempt(readScope(tamperRequest.requestId), 502, actual); }
    finally { await writeFile(path, envelope); }
  });
  await scenario("BG-15", "auditor suspects misuse", "review closes grant and subsequent read returns 403", async (actual) => {
    const receipt = await confirmed(await wallet(auditorAccount).writeContract({ ...controller, functionName: "submitReview",
      args: [tamperRequest.requestId, 1, keccak256(toHex("Synthetic suspected misuse review"))] }));
    actual.reviewReceipt = receiptEvidence(receipt);
    assert.equal(await effectiveStatus(tamperRequest.requestId), 3);
    await attempt(readScope(tamperRequest.requestId), 403, actual);
  });
  await scenario("BG-12", "persistent facility API timeout", "three timed-out attempts, no grant and HTTP 403", async (actual) => {
    const request = await newRequest({ fault: "timeout" });
    actual.request = request;
    await resolve(request.requestId, "abstained", actual, "api_unreachable");
    assert.equal((actual.oracleDecision as { attempts: number }).attempts, 3);
    await attempt(readScope(request.requestId), 403, actual);
  });
  for (const [id, fault, reason] of [["BG-17", "mismatch", "evidence_mismatch"], ["BG-18", "stale", "expired_observation"]] as const) {
    await scenario(id, `oracle ${fault} assessment`, "oracle abstains, no active grant, HTTP 403", async (actual) => {
      const request = await newRequest({ fault });
      actual.request = request;
      await resolve(request.requestId, "abstained", actual, reason);
      await attempt(readScope(request.requestId), 403, actual);
    });
  }

  const expiryRequest = await newRequest({ duration: 44n });
  const expirySetup: Record<string, unknown> = { request: expiryRequest };
  const expiring = await resolve(expiryRequest.requestId, "approved", expirySetup);
  const expiryScope = readScope(expiryRequest.requestId);
  await scenario("BG-06", "read shortly before expiry", "200 with confirmed authorization and delivery before expiry", async (actual) => {
    Object.assign(actual, expirySetup);
    while ((await latestHead()).timestamp < expiring.expiresAt - 24n) await nextBlock();
    const result = await attempt(expiryScope, 200, actual);
    assert.ok(BigInt(result.headAfter) < expiring.expiresAt);
    assert.ok(BigInt(result.wallTime) < expiring.expiresAt);
  });
  let boundaryScope = expiryScope;
  let boundaryExpiry = expiring.expiresAt;
  await scenario("BG-07", "read at exact expiry", "contract denies access at an exact expiry block and gateway releases no RME (403 or fail-closed 503)", async (actual) => {
    const boundaries: Record<string, unknown>[] = [];
    actual.boundaryAttempts = boundaries;
    for (let i = 0; i < 3; i++) {
      if (i > 0) {
        const request = await newRequest({ duration: 16n });
        const setup: Record<string, unknown> = { request };
        boundaries.push(setup);
        const state = await resolve(request.requestId, "approved", setup);
        boundaryScope = readScope(request.requestId);
        boundaryExpiry = state.expiresAt;
      }
      let head = await latestHead();
      // Avoid issuing a challenge more than 30 seconds before it will be used.
      while (head.timestamp < boundaryExpiry - 10n) head = await nextBlock(head.number);
      const signed = await proof(boundaryScope);
      while (head.timestamp < boundaryExpiry) head = await nextBlock(head.number);
      const boundary: Record<string, unknown> = { requestId: boundaryScope.requestId, expiresAt: boundaryExpiry,
        timestamp: head.timestamp, block: head.number };
      boundaries.push(boundary);
      if (head.timestamp !== boundaryExpiry) continue; // A live QBFT network can skip a timestamp.
      const result = await read(boundaryScope, signed, 403, actual, false, true);
      const status = await effectiveStatus(boundaryScope.requestId, head.number);
      const allowed = await reader.readContract({ ...controller, functionName: "canRead",
        args: [boundaryScope.clinician, boundaryScope.recordId, EMERGENCY_MODE, boundaryScope.requestId], blockNumber: head.number });
      boundary.effectiveStatus = status;
      boundary.canRead = allowed;
      assert.equal(status, 4);
      assert.equal(allowed, false);
      if (BigInt(result.headBefore) === boundaryExpiry && !result.payloadDelivered && (result.httpStatus === 403 || result.httpStatus === 503)) return;
    }
    assert.fail("No exact-expiry block and denied HTTP observation after three live grants");
  });
  await scenario("BG-08", "read after expiry", "403 after the expiry timestamp", async (actual) => {
    const result = await attempt(boundaryScope, 403, actual);
    assert.ok(BigInt(result.headBefore) > boundaryExpiry);
    assert.equal(await effectiveStatus(boundaryScope.requestId), 4);
  });

  await scenario("BG-14", "audit reconciliation", "every committed authorization matches one real receipt and a terminal HTTP outcome", async (actual) => {
    const audit = await auditEntries();
    const authorized = audit.filter((entry) => entry.outcome === "authorized");
    const head = await latestHead();
    const logs = await reader.getLogs({ address: deployment.controller, event: accessEvent, fromBlock: fixtureStart, toBlock: head.number });
    const fixtureLogs = logs.filter((log) => log.args.gateway && getAddress(log.args.gateway) === gatewayAccount.address);
    assert.equal(new Set(fixtureLogs.map((log) => log.args.accessId)).size, fixtureLogs.length);
    assert.ok(authorized.every((entry) => fixtureLogs.some((log) => log.args.accessId === entry.accessId)));
    const reconciled = [];
    for (const match of fixtureLogs) {
      const entries = audit.filter((event) => event.accessId === match.args.accessId);
      const entry = entries.find((event) => event.transaction === match.transactionHash);
      assert.ok(entry?.transaction, "Committed authorization is missing from the gateway audit");
      const receipt = await reader.getTransactionReceipt({ hash: entry.transaction });
      assert.equal(receipt.status, "success");
      assert.equal((await reader.getBlock({ blockNumber: receipt.blockNumber })).hash, receipt.blockHash);
      assert.equal(match.transactionHash, receipt.transactionHash);
      assert.equal(match.blockHash, receipt.blockHash);
      assert.equal(match.args.recordId, entry.recordId);
      assert.equal(getAddress(match.args.patient!), patientAccount.address);
      assert.equal(getAddress(match.args.clinician!), getAddress(entry.clinician));
      assert.equal(match.args.mode, EMERGENCY_MODE);
      assert.equal(match.args.grantId?.toString(), entry.grantId);
      const receiptLog = receipt.logs.find((log) => log.logIndex === match.logIndex);
      assert.ok(receiptLog && getAddress(receiptLog.address) === getAddress(deployment.controller));
      assert.deepEqual(decodeEventLog({ abi, eventName: "AccessAuthorized", ...receiptLog }).args, match.args);
      const result = reads.find((item) => item.audit.some((event) => event.accessId === entry.accessId));
      assert.ok(result);
      const outcomes = entries.map((event) => event.outcome);
      if (result.httpStatus === 503) {
        assert.ok(["authorization_requested,failed", "authorization_requested,authorized,failed"].includes(outcomes.join(",")));
      } else {
        assert.deepEqual(outcomes, ["authorization_requested", "authorized", result.httpStatus === 200 ? "response_finished" : "integrity_failed"]);
      }
      assert.equal(entries.at(-1)?.transaction, receipt.transactionHash);
      if (result.httpStatus === 200) assert.equal(result.accessId, entry.accessId);
      else { assert.ok(result.httpStatus === 502 || result.httpStatus === 503); assert.equal(result.accessId, null); assert.equal(result.payloadDelivered, false); }
      reconciled.push({ accessId: entry.accessId, receipt: receiptEvidence(receipt), event: match.args, httpStatus: result.httpStatus,
        auditOutcomes: entries.map((event) => event.outcome), payloadDelivered: result.payloadDelivered });
    }
    for (const result of reads.filter((item) => item.httpStatus === 403 || item.httpStatus === 401)) {
      assert.equal(result.accessId, null);
      assert.ok(result.audit.every((entry) => !entry.transaction && !fixtureLogs.some((log) => log.args.accessId === entry.accessId)));
    }
    assert.ok(reconciled.some((entry) => entry.httpStatus === 200));
    assert.ok(reconciled.some((entry) => entry.httpStatus === 502));
    actual.authorizations = reconciled;
    actual.authorizedCount = authorized.length;
    actual.committedAuthorizationCount = fixtureLogs.length;
    actual.httpOutcomes = reads.map(({ requestId, recordId, clinician, httpStatus, accessId, payloadDelivered }) => ({ requestId, recordId, clinician, httpStatus, accessId, payloadDelivered }));
  });
  completed = true;
});
