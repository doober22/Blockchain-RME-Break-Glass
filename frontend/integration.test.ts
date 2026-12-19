import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  custom,
  decodeFunctionData,
  encodeFunctionResult,
  getAddress,
  keccak256,
  parseAbi,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  BESU_CHAIN_ID,
  BESU_CHAIN_ID_HEX,
  assertBesuChainId,
  createWalletGuard,
  parseDeploymentManifest,
  parseVerificationArtifacts,
  validateIntegration,
  verifyLiveDeployment,
  switchBesuNetwork,
  type DeploymentManifest,
  type Eip1193Provider,
} from "./integration.ts";
import { createFrontendServer } from "./server.ts";
import { createMockRpcTransport, verificationArtifacts } from "./test-support.ts";
import { parseEmergencyHandoff, prepareReviewReport } from "./access.ts";

const bytes32 = (value: number): Hex => toHex(value, { size: 32 });
const CLINICIAN_ROLE = keccak256(toHex("CLINICIAN_ROLE"));
const committedManifestPath = fileURLToPath(new URL("../smart-contract/deployments/1337.json", import.meta.url));

test("wallet network setup adds the missing chain and verifies the wallet's genesis independently", async () => {
  const calls: string[] = [];
  let chain = "0x1";
  const manifest = parseDeploymentManifest(JSON.parse(await readFile(committedManifestPath, "utf8")));
  const provider: Eip1193Provider = { async request({ method }) {
    calls.push(method);
    if (method === "wallet_switchEthereumChain" && chain === "0x1") throw { code: 4902 };
    if (method === "wallet_addEthereumChain") { chain = "0x539"; return null; }
    if (method === "eth_chainId") return chain;
    if (method === "eth_accounts") return [manifest.deployer];
    if (method === "eth_getBlockByNumber") return { hash: bytes32(999) };
    return null;
  } };
  await switchBesuNetwork(provider, "http://127.0.0.1:8545");
  assert.deepEqual(calls, ["wallet_switchEthereumChain", "wallet_addEthereumChain", "eth_chainId"]);
  const guard = createWalletGuard({ provider, manifest, artifacts: verificationArtifacts, transport: createMockRpcTransport({ manifest }) });
  await assert.rejects(guard.inspect(), /Wallet genesis hash/);
  await assert.rejects(switchBesuNetwork({ async request() { throw { code: 4001 }; } }, "http://127.0.0.1:8545"), { code: 4001 });
  guard.destroy();
});

test("emergency handoff binds the clinician and review reports produce stable commitments", () => {
  const patient = "0x1111111111111111111111111111111111111111";
  const clinician = "0x2222222222222222222222222222222222222222";
  const handoff = JSON.stringify({ patient, clinician, recordId: bytes32(1), encounterId: bytes32(2), evidenceCommitment: bytes32(3), validUntil: "2026-12-19T09:00:00Z" });
  assert.equal(parseEmergencyHandoff(handoff, clinician).recordId, bytes32(1));
  assert.throws(() => parseEmergencyHandoff(handoff, patient), /wallet tenaga medis lain/);
  assert.throws(() => parseEmergencyHandoff("bad", clinician), /JSON/);
  const first = prepareReviewReport("1", clinician, "1", "Synthetic report");
  assert.equal(first.commitment, prepareReviewReport("1", clinician, "1", "Synthetic report").commitment);
  assert.notEqual(first.commitment, prepareReviewReport("2", clinician, "1", "Synthetic report").commitment);
});


test("manifest validator accepts schemaVersion 1 1337.json and rejects legacy or malformed manifests", async () => {
  const rawManifest = JSON.parse(await readFile(committedManifestPath, "utf8"));
  const manifest = validateIntegration(rawManifest, BESU_CHAIN_ID_HEX, BESU_CHAIN_ID);
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.chainId, 1337);
  assert.match(manifest.genesisHash, /^0x[0-9a-f]{64}$/);
  assert.match(manifest.deploymentTransactions.ParticipantRegistry, /^0x[0-9a-f]{64}$/);
  assert.match(manifest.deploymentTransactions.MedicalAccessController, /^0x[0-9a-f]{64}$/);

  assert.doesNotThrow(() => assertBesuChainId(1337));
  assert.doesNotThrow(() => assertBesuChainId(1337n));
  assert.doesNotThrow(() => assertBesuChainId("0x539"));
  for (const badChainId of [1, "1337", "0x0539", "0x1", null, undefined, {}]) {
    assert.throws(() => assertBesuChainId(badChainId));
  }

  const invalidManifests: unknown[] = [
    null,
    [],
    { ...rawManifest, schemaVersion: 2 },
    { ...rawManifest, schemaVersion: undefined },
    { ...rawManifest, chainId: 1 },
    { ...rawManifest, genesisHash: "0x1234" },
    { ...rawManifest, deployer: "0x0000000000000000000000000000000000000000" },
    {
      ...rawManifest,
      contracts: {
        ParticipantRegistry: rawManifest.contracts.ParticipantRegistry,
        MedicalAccessController: rawManifest.contracts.ParticipantRegistry,
      },
    },
    {
      ...rawManifest,
      deploymentTransactions: {
        ParticipantRegistry: rawManifest.deploymentTransactions.ParticipantRegistry,
        MedicalAccessController: rawManifest.deploymentTransactions.ParticipantRegistry,
      },
    },
    { ...rawManifest, deploymentTransactions: {} },
    { ...rawManifest, artifactHashes: { ParticipantRegistry: "0x00" } },
  ];
  for (const invalid of invalidManifests) {
    assert.throws(() => parseDeploymentManifest(invalid));
  }
});

test("live deployment verifier checks genesis hash, deployed bytecode, receipts, and registry wiring", async () => {
  const rawManifest = JSON.parse(await readFile(committedManifestPath, "utf8"));
  const manifest = parseDeploymentManifest(rawManifest);

  const verified = await verifyLiveDeployment({
        artifacts: verificationArtifacts,
    manifest,
    walletChainId: BESU_CHAIN_ID_HEX,
    transport: createMockRpcTransport({ manifest }),
  });
  assert.equal(verified.rpcChainId, 1337);
  assert.equal(verified.genesisHash, manifest.genesisHash);
  assert.equal(verified.blockNumber, 16n);

  await assert.rejects(
    () =>
      verifyLiveDeployment({
        artifacts: verificationArtifacts,
        manifest,
        walletChainId: "0x1",
        transport: createMockRpcTransport({ manifest }),
      }),
    /Expected Besu chain ID 1337/,
  );

  await assert.rejects(
    () =>
      verifyLiveDeployment({
        artifacts: verificationArtifacts,
        manifest,
        transport: createMockRpcTransport({ manifest, genesisHash: bytes32(999) }),
      }),
    /genesis hash does not match/i,
  );

  await assert.rejects(
    () =>
      verifyLiveDeployment({
        artifacts: verificationArtifacts,
        manifest,
        transport: createMockRpcTransport({ manifest, missingBytecodeFor: "MedicalAccessController" }),
      }),
    /no deployed bytecode/i,
  );

  await assert.rejects(
    () =>
      verifyLiveDeployment({
        artifacts: verificationArtifacts,
        manifest,
        transport: createMockRpcTransport({ manifest, revertedReceiptFor: "ParticipantRegistry" }),
      }),
    /deployment receipt does not match/i,
  );

  await assert.rejects(
    () =>
      verifyLiveDeployment({
        artifacts: verificationArtifacts,
        manifest,
        transport: createMockRpcTransport({ manifest, wrongRegistryWiring: true }),
      }),
    /registry reference does not match/i,
  );
});

test("deployment verification rejects nonempty altered code, wrong immutables, build hashes, and constructors", async () => {
  const manifest = parseDeploymentManifest(JSON.parse(await readFile(committedManifestPath, "utf8")));
  for (const name of ["ParticipantRegistry", "MedicalAccessController"] as const) {
    await assert.rejects(verifyLiveDeployment({
      manifest, artifacts: verificationArtifacts,
      transport: createMockRpcTransport({ manifest, changedBytecodeFor: name }),
    }), /deployed bytecode does not match/);
  }
  await assert.rejects(verifyLiveDeployment({
    manifest, artifacts: verificationArtifacts,
    transport: createMockRpcTransport({ manifest, wrongImmutable: true }),
  }), /deployed bytecode does not match/);
  await assert.rejects(verifyLiveDeployment({
    manifest, artifacts: verificationArtifacts,
    transport: createMockRpcTransport({ manifest, wrongConstructor: true }),
  }), /deployment transaction does not match/);
  await assert.rejects(verifyLiveDeployment({
    manifest: { ...manifest, artifactHashes: { ...manifest.artifactHashes, ParticipantRegistry: bytes32(999) } },
    artifacts: verificationArtifacts, transport: createMockRpcTransport({ manifest }),
  }), /compiled artifact hash does not match/);
  const malformed = structuredClone(verificationArtifacts);
  malformed.MedicalAccessController.immutableReferences = { invalid: [{ start: -1, length: 32 }] };
  assert.throws(() => parseVerificationArtifacts(malformed), /immutable reference bounds/);
});

test("wallet guard blocks wrong networks on chainChanged, tracks participant roles, and signs gateway challenges", async (t) => {
  const rawManifest = JSON.parse(await readFile(committedManifestPath, "utf8"));
  const manifest = parseDeploymentManifest(rawManifest);
  const clinicianAccount = privateKeyToAccount(generatePrivateKey());

  let walletChainId = BESU_CHAIN_ID_HEX;
  let walletAccounts: string[] = [clinicianAccount.address];
  const listeners = new Map<string, Set<(payload: unknown) => void>>();

  const provider: Eip1193Provider = {
    async request({ method, params }) {
      if (method === "eth_chainId") return walletChainId;
      if (method === "eth_getBlockByNumber") return { hash: manifest.genesisHash };
      if (method === "eth_requestAccounts" || method === "eth_accounts") return walletAccounts;
      if (method === "personal_sign") {
        const [message, signer] = params as [string, Address];
        assert.equal(getAddress(signer), clinicianAccount.address);
        return clinicianAccount.signMessage({ message });
      }
      throw new Error(`Unsupported wallet method: ${method}`);
    },
    on(event, listener) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
    },
    removeListener(event, listener) {
      listeners.get(event)?.delete(listener);
    },
  };

  const emit = (event: "chainChanged" | "accountsChanged", payload: unknown) => {
    for (const listener of listeners.get(event) ?? []) listener(payload);
  };

  const guard = createWalletGuard({
    artifacts: verificationArtifacts,
    provider,
    manifest,
    transport: createMockRpcTransport({
      manifest,
      eligibleClinician: clinicianAccount.address,
      clinicianFacility: bytes32(2),
    }),
  });
  t.after(() => guard.destroy());

  const connected = await guard.connect();
  assert.equal(connected.account, clinicianAccount.address);
  assert.deepEqual(connected.participant.eligibleRoles, ["CLINICIAN_ROLE"]);
  assert.equal(connected.participant.facilityId, bytes32(2));
  assert.equal(guard.getState().blocked, false);

  // Switching MetaMask to Ethereum Mainnet (0x1) immediately blocks the UI and action guard.
  walletChainId = "0x1";
  emit("chainChanged", "0x1");
  assert.equal(guard.getState().blocked, true);
  await assert.rejects(() => guard.guardBeforeAction(), /Expected Besu chain ID 1337/);

  // Switching back still requires deployment re-verification.
  walletChainId = BESU_CHAIN_ID_HEX;
  emit("chainChanged", BESU_CHAIN_ID_HEX);
  assert.equal(guard.getState().blocked, true);
  await assert.doesNotReject(() => guard.guardBeforeAction());
  assert.equal(guard.getState().blocked, false);

  // Signed gateway challenge & record delivery flow through the wallet guard.
  const expectedAccessId = bytes32(777);
  const expectedPayload = Buffer.from(JSON.stringify({ synthetic: true, clinicalSummary: "wallet-guard-read" }));
  const mockGateway = createServer(async (req, res) => {
    if (req.method === "POST" && req.url === "/challenge") {
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          nonce: bytes32(555),
          message: "RME gateway challenge for wallet guard test",
          expiresAt: Date.now() + 30_000,
        }),
      );
      return;
    }
    if (req.method === "POST" && req.url === "/records/read") {
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "X-Access-Id": expectedAccessId,
      });
      res.end(expectedPayload);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  mockGateway.listen(0, "127.0.0.1");
  await once(mockGateway, "listening");
  t.after(async () => new Promise<void>((resolve, reject) => mockGateway.close((err) => (err ? reject(err) : resolve()))));
  const gwAddress = mockGateway.address();
  assert.ok(gwAddress && typeof gwAddress !== "string");

  const readResult = await guard.signGatewayRead({
    gatewayOrigin: `http://127.0.0.1:${gwAddress.port}`,
    recordId: bytes32(10),
    mode: 1,
    grantId: 1n,
  });
  assert.equal(readResult.status, 200);
  assert.equal(readResult.accessId, expectedAccessId);
  assert.deepEqual(Buffer.from(readResult.payload), expectedPayload);

  // Disconnecting accounts blocks actions.
  walletAccounts = [];
  emit("accountsChanged", []);
  assert.equal(guard.getState().blocked, true);
  await assert.rejects(() => guard.guardBeforeAction(), /wallet_disconnected/);
});

test("wallet changes during asynchronous deployment verification invalidate the connection", async (t) => {
  const manifest = parseDeploymentManifest(JSON.parse(await readFile(committedManifestPath, "utf8")));
  let account = "0x2222222222222222222222222222222222222222";
  const listeners = new Set<(payload: unknown) => void>();
  const provider: Eip1193Provider = {
    async request({ method }) {
      if (method === "eth_chainId") return "0x539";
      if (method === "eth_getBlockByNumber") return { hash: manifest.genesisHash };
      return [account];
    },
    on(event, listener) { if (event === "accountsChanged") listeners.add(listener); },
    removeListener(event, listener) { if (event === "accountsChanged") listeners.delete(listener); },
  };
  let release!: () => void;
  let ready!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const started = new Promise<void>((resolve) => { ready = resolve; });
  const rpc = createMockRpcTransport({ manifest })({ retryCount: 0 });
  let delayed = false;
  const guard = createWalletGuard({
    manifest, provider, artifacts: verificationArtifacts,
    transport: custom({ async request(args) {
      if (args.method === "eth_getCode" && !delayed) {
        delayed = true;
        ready();
        await blocked;
      }
      return rpc.request(args);
    } }),
  });
  t.after(() => guard.destroy());
  const connection = guard.connect();
  await started;
  account = "0x3333333333333333333333333333333333333333";
  for (const listener of listeners) listener([account]);
  release();
  await assert.rejects(connection, /Wallet changed during deployment verification/);
  assert.equal(guard.getState().blocked, true);
});

test("wallet change while signing prevents submitting the gateway read", async (t) => {
  const manifest = parseDeploymentManifest(JSON.parse(await readFile(committedManifestPath, "utf8")));
  let account = "0x2222222222222222222222222222222222222222";
  const listeners = new Set<(payload: unknown) => void>();
  let readSubmitted = false;
  const provider: Eip1193Provider = {
    async request({ method }) {
      if (method === "eth_chainId") return "0x539";
      if (method === "eth_getBlockByNumber") return { hash: manifest.genesisHash };
      if (method === "personal_sign") {
        account = "0x3333333333333333333333333333333333333333";
        for (const listener of listeners) listener([account]);
        return `0x${"11".repeat(65)}`;
      }
      return [account];
    },
    on(event, listener) { if (event === "accountsChanged") listeners.add(listener); },
    removeListener(event, listener) { if (event === "accountsChanged") listeners.delete(listener); },
  };
  const guard = createWalletGuard({
    manifest, provider, artifacts: verificationArtifacts, transport: createMockRpcTransport({ manifest }),
    fetchImpl: async (input) => {
      if (String(input).endsWith("/records/read")) readSubmitted = true;
      return new Response(JSON.stringify({ nonce: bytes32(555), message: "synthetic challenge" }), { status: 201 });
    },
  });
  t.after(() => guard.destroy());
  await assert.rejects(guard.signGatewayRead({
    gatewayOrigin: "http://127.0.0.1:8080", recordId: bytes32(10), mode: 1, grantId: 1n,
  }), /Wallet changed while signing/);
  assert.equal(readSubmitted, false);
});

test("frontend HTTP server serves only the public skeleton, validated manifest, and ABIs with no-store headers", async (t) => {
  const server = createFrontendServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const indexRes = await fetch(`${baseUrl}/`);
  assert.equal(indexRes.status, 200);
  assert.equal(indexRes.headers.get("cache-control"), "no-store");
  assert.equal(indexRes.headers.get("x-content-type-options"), "nosniff");
  const html = await indexRes.text();
  assert.match(html, /Akses rekam medis/);
  assert.match(html, /src="\/assets\/browser.js"/);
  assert.doesNotMatch(html, /function verifyWalletNetwork/);
  const bundle = await fetch(`${baseUrl}/assets/browser.js`);
  assert.equal(bundle.status, 200);
  assert.match(bundle.headers.get("content-type") ?? "", /javascript/);
  assert.ok((await bundle.text()).length > 100);
  const compiled = await fetch(`${baseUrl}/verification/contracts.json`);
  assert.equal(compiled.status, 200);
  const publicArtifacts = await compiled.json() as Record<string, object>;
  assert.deepEqual(Object.keys(publicArtifacts.ParticipantRegistry!).sort(), ["bytecode", "deployedBytecode", "immutableReferences"]);
  for (const path of ["/frontend/.env", "/smart-contract/artifacts/contracts/ParticipantRegistry.sol/ParticipantRegistry.json", "/assets/../.env"]) {
    assert.equal((await fetch(`${baseUrl}${path}`)).status, 404);
  }

  const manifestRes = await fetch(`${baseUrl}/deployments/1337.json`);
  assert.equal(manifestRes.status, 200);
  const servedManifest = parseDeploymentManifest(await manifestRes.json());
  assert.equal(servedManifest.chainId, 1337);

  for (const abiPath of ["/abi/ParticipantRegistry.json", "/abi/MedicalAccessController.json"]) {
    const abiRes = await fetch(`${baseUrl}${abiPath}`);
    assert.equal(abiRes.status, 200);
    assert.ok(Array.isArray(await abiRes.json()));
  }

  // Non-public paths and non-GET requests are rejected.
  const secretAttempt = await fetch(`${baseUrl}/.env`);
  assert.equal(secretAttempt.status, 404);
  const postAttempt = await fetch(`${baseUrl}/`, { method: "POST" });
  assert.equal(postAttempt.status, 405);
});
