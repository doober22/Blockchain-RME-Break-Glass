import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { createWalletClient, http, keccak256, parseEther, toHex, zeroHash } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { main as chainCommand } from "../infrastructure/chain.mjs";
import { atomic, clients, environment, json, loadState, ROOT, settings } from "../infrastructure/lib.mjs";
import { readArtifacts } from "../smart-contract/scripts/artifacts.ts";
import { parseDeploymentManifest, verifyLiveDeployment } from "../frontend/integration.ts";
import { recordFile, recordStore } from "../gateway/records.ts";
import { demoEncounterDirectory } from "../oracle/mock-api-start.ts";
import { deriveEmergencyContext } from "../oracle/mock-api.ts";

const secretsDir = join(ROOT, "secrets");
const envPath = join(secretsDir, "demo.env");
const recordsDir = join(ROOT, "gateway", ".runtime", "records");
const manifestPath = join(ROOT, "smart-contract", "deployments", "1337.json");
const roles = {
  patient: "DEMO_PATIENT_PRIVATE_KEY",
  clinician: "DEMO_CLINICIAN_PRIVATE_KEY",
  auditor: "DEMO_AUDITOR_PRIVATE_KEY",
  gateway: "GATEWAY_PRIVATE_KEY",
  oracle: "ORACLE_PRIVATE_KEY",
};

class DemoError extends Error {}

async function readIfPresent(path) {
  try {
    return await readFile(path);
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

const identifier = (label, address) => keccak256(toHex(`rme-demo:${label}:${address.toLowerCase()}`));
const sameAddress = (a, b) => a.toLowerCase() === b.toLowerCase();

async function demoConfig({ create = false } = {}) {
  let contents = await readIfPresent(envPath);
  if (!contents && create) {
    const keys = Object.fromEntries(Object.values(roles).map((name) => [name, generatePrivateKey()]));
    const oracle = privateKeyToAccount(keys.ORACLE_PRIVATE_KEY).address;
    const values = {
      ...keys,
      GATEWAY_RECORD_KEY: randomBytes(32).toString("hex"),
      ORACLE_SERVICE_TOKEN: randomBytes(32).toString("hex"),
      ORACLE_MOCK_FACILITY_ID: identifier("requester", oracle),
      ORACLE_API_BASE_URL: "http://127.0.0.1:8090",
    };
    const lines = Object.entries(values).map(([key, value]) => `${key}=${value}`);
    contents = Buffer.from(`# Local synthetic demo credentials. Keep this file private.\n${lines.join("\n")}\n`);
    await atomic(envPath, contents);
  }
  if (!contents) throw new DemoError("Run npm run demo:prepare first.");

  const env = parseEnv(contents.toString("utf8"));
  const accounts = Object.fromEntries(Object.entries(roles).map(([role, name]) => {
    if (!/^0x[0-9a-f]{64}$/i.test(env[name] ?? "")) throw new DemoError(`Missing or invalid ${name} in secrets/demo.env.`);
    return [role, privateKeyToAccount(env[name])];
  }));
  const addresses = Object.fromEntries(Object.entries(accounts).map(([role, account]) => [role, account.address]));
  if (new Set(Object.values(addresses)).size !== Object.keys(roles).length) {
    throw new DemoError("Demo roles must use distinct wallets.");
  }
  const issuer = identifier("issuer", addresses.gateway);
  const requester = identifier("requester", addresses.oracle);
  if (env.ORACLE_MOCK_FACILITY_ID !== requester || !/^[0-9a-f]{64}$/i.test(env.GATEWAY_RECORD_KEY ?? "")
      || (env.ORACLE_SERVICE_TOKEN?.trim().length ?? 0) < 16 || !env.ORACLE_API_BASE_URL) {
    throw new DemoError("Check the facility ID, API URL, record key, and service token in secrets/demo.env.");
  }
  const records = [
    { label: "triage", category: 1, note: "Synthetic emergency triage record for the local demo." },
    { label: "history", category: 2, note: "Synthetic history record for checking emergency scope." },
  ].map((record) => ({ ...record, id: identifier(record.label, addresses.patient) }));
  return { env, accounts, addresses, issuer, requester, records, recordKey: Buffer.from(env.GATEWAY_RECORD_KEY, "hex") };
}

async function prepare() {
  const state = await loadState();
  const { env, addresses } = await demoConfig({ create: true });
  for (const address of Object.values(addresses)) {
    if (sameAddress(address, state.deployer)) throw new DemoError("Demo roles cannot use the deployer wallet.");
    if (!state.accounts.some((approved) => sameAddress(approved, address))) {
      try {
        await chainCommand(["approve", "--address", address]);
      } catch {
        throw new DemoError("Could not allowlist the demo wallets. Check Docker and stop the local Besu chain before retrying.");
      }
    }
  }
  // Keep service processes from inheriting the other wallets or the gateway's encryption key.
  const serviceSettings = {
    facility: ["ORACLE_MOCK_FACILITY_ID", "ORACLE_SERVICE_TOKEN", "ORACLE_MOCK_PORT"],
    oracle: ["ORACLE_PRIVATE_KEY", "ORACLE_SERVICE_TOKEN", "ORACLE_API_BASE_URL"],
    gateway: ["GATEWAY_PRIVATE_KEY", "GATEWAY_RECORD_KEY"],
  };
  for (const [service, names] of Object.entries(serviceSettings)) {
    const lines = names.filter((name) => env[name] !== undefined).map((name) => `${name}=${JSON.stringify(env[name])}`);
    await atomic(join(secretsDir, `demo-${service}.env`), `${lines.join("\n")}\n`);
  }
  console.log("Demo wallets are allowlisted. Start Besu, deploy the contracts, then run npm run demo:seed.");
  console.log(JSON.stringify({ credentialFile: "secrets/demo.env", wallets: addresses }, null, 2));
}

async function seed() {
  const demo = await demoConfig();
  const env = await environment();
  const state = await loadState({ env });
  const { rpcUrl } = settings(env);
  const { publicClient, walletClient: admin, account, chain } = clients(env);
  if (Object.values(demo.addresses).some((address) => sameAddress(address, state.deployer)
      || !state.accounts.some((approved) => sameAddress(approved, address)))) {
    throw new DemoError("Use distinct, approved demo wallets. Run npm run demo:prepare before starting Besu.");
  }
  const manifest = parseDeploymentManifest(JSON.parse(await readFile(manifestPath, "utf8")));
  if (manifest.genesisHash !== state.genesisHash) {
    throw new DemoError("The deployment manifest belongs to another chain. Deploy to the current local Besu chain first.");
  }
  const artifacts = await readArtifacts();
  await verifyLiveDeployment({ manifest, artifacts, rpcUrl });

  const registry = { address: manifest.contracts.ParticipantRegistry, abi: artifacts.ParticipantRegistry.abi };
  const controller = { address: manifest.contracts.MedicalAccessController, abi: artifacts.MedicalAccessController.abi };
  const gateway = createWalletClient({ account: demo.accounts.gateway, chain, transport: http(rpcUrl) });
  const read = (contract, functionName, args) => publicClient.readContract({ ...contract, functionName, args });
  async function write(wallet, contract, functionName, args) {
    let receipt;
    try {
      const hash = await wallet.writeContract({ ...contract, functionName, args });
      receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 60_000 });
    } catch {
      throw new DemoError(`${functionName} could not be confirmed. Check Besu and rerun demo:seed.`);
    }
    if (receipt.status !== "success") throw new DemoError(`${functionName} reverted.`);
  }
  if (!await read(registry, "hasRole", [zeroHash, account.address])) {
    throw new DemoError("The configured deployer is not an administrator of the current registry.");
  }

  for (const address of Object.values(demo.addresses)) {
    if (await publicClient.getBalance({ address }) < parseEther("0.01")) {
      await chainCommand(["fund", "--address", address, "--amount", "1"]);
    }
  }
  for (const facilityId of [demo.issuer, demo.requester]) {
    const facility = await read(registry, "getFacility", [facilityId]);
    if (!facility.exists) await write(admin, registry, "registerFacility", [facilityId]);
    else if (!facility.active) throw new DemoError("A demo facility is inactive. Review the registry before rerunning.");
  }
  const { timestamp } = await publicClient.getBlock();
  const credentialExpiry = timestamp + 30n * 86_400n;
  for (const [role, address] of Object.entries(demo.addresses)) {
    const facility = role === "clinician" || role === "oracle" ? demo.requester : demo.issuer;
    const roleId = keccak256(toHex(`${role.toUpperCase()}_ROLE`));
    const participant = await read(registry, "getParticipant", [address]);
    if (!participant.exists) {
      await write(admin, registry, "registerParticipant", [address, roleId, facility, credentialExpiry]);
    } else {
      if (!participant.active || participant.facilityId !== facility
          || !await read(registry, "hasRole", [roleId, address])) {
        throw new DemoError(`The existing ${role} registration differs from the active demo role.`);
      }
      if (participant.validUntil <= timestamp) {
        await write(admin, registry, "updateParticipant", [address, facility, credentialExpiry, true]);
      }
    }
  }

  const store = recordStore(recordsDir, demo.recordKey);
  for (const { id, category, note } of demo.records) {
    const plaintext = Buffer.from(`${JSON.stringify({ synthetic: true, note })}\n`);
    const existing = await read(controller, "getRecord", [id]);
    const envelope = await readIfPresent(recordFile(recordsDir, id));
    if (existing.exists && (!existing.active || !envelope || existing.facilityId !== demo.issuer
        || !sameAddress(existing.patient, demo.addresses.patient) || existing.categoryCode !== category
        || existing.ciphertextHash !== keccak256(envelope))) {
      throw new DemoError(`The on-chain demo record ${id} differs from the local encrypted record.`);
    }
    const hash = envelope ? keccak256(envelope) : await store.put(id, plaintext);
    if (envelope && !Buffer.from(await store.open(id, hash)).equals(plaintext)) {
      throw new DemoError(`Unexpected content in encrypted demo record ${id}.`);
    }
    if (!existing.exists) {
      await write(gateway, controller, "registerRecord", [id, demo.addresses.patient, hash, category]);
    }
  }
  console.log(JSON.stringify({ wallets: demo.addresses, issuer: demo.issuer, requester: demo.requester,
    records: Object.fromEntries(demo.records.map(({ label, id }) => [label, id])) }, null, 2));
}

async function encounter(outcome) {
  const demo = await demoConfig();
  const env = await environment();
  const state = await loadState({ env });
  const { publicClient } = clients(env);
  const [chainId, genesis, head] = await Promise.all([
    publicClient.getChainId(), publicClient.getBlock({ blockNumber: 0n }), publicClient.getBlock(),
  ]);
  if (chainId !== 1337 || genesis.hash !== state.genesisHash) throw new DemoError("Expected the initialized local Besu chain.");
  const approved = outcome === "approve";
  const context = deriveEmergencyContext({
    encounterId: toHex(randomBytes(32)), facilityId: demo.requester,
    patientWallet: demo.addresses.patient, clinicianWallet: demo.addresses.clinician,
    attendingClinicianWallet: demo.addresses.clinician, encounterStatus: "in-progress", visitClass: "EMER",
    triageSeverity: approved ? "resuscitation" : "urgent",
    responsiveness: approved ? "unresponsive" : "alert", consentCapable: !approved,
    evidence: { salt: toHex(randomBytes(32)), canonicalEvidence: `Synthetic facility assessment: ${outcome}` },
    observedAt: Number(head.timestamp),
  });
  await json(join(demoEncounterDirectory, `${context.encounterId}.json`), context);
  console.log(JSON.stringify({ outcome, patient: demo.addresses.patient, clinician: demo.addresses.clinician,
    recordId: demo.records[0].id, encounterId: context.encounterId, evidenceCommitment: context.evidenceCommitment,
    validUntil: new Date(context.validUntil * 1000).toISOString() }, null, 2));
}

const [command, ...args] = process.argv.slice(2);
try {
  if (command === "encounter" && args.length === 1 && ["approve", "deny"].includes(args[0])) {
    await encounter(args[0]);
  } else if (["prepare", "seed"].includes(command) && !args.length) {
    await mkdir(secretsDir, { recursive: true, mode: 0o700 });
    const lockPath = join(secretsDir, "demo.lock");
    const lock = await open(lockPath, "wx", 0o600).catch((error) => {
      if (error.code === "EEXIST") throw new DemoError("Another demo command is active. Remove a stale secrets/demo.lock only after confirming it has stopped.");
      throw error;
    });
    try {
      if (command === "prepare") await prepare();
      else await seed();
    } finally {
      await lock.close();
      await unlink(lockPath);
    }
  } else {
    throw new DemoError("Use demo:prepare, demo:seed, or demo:encounter -- approve|deny.");
  }
} catch (error) {
  // RPC errors may contain signed transactions. Print only messages controlled by this script.
  console.error(error instanceof DemoError ? error.message
    : `Demo ${command} failed. Check chain initialization, local Besu, credentials, and the compiled deployment.`);
  process.exitCode = 1;
}
