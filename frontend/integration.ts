import {
  createPublicClient,
  defineChain,
  encodeAbiParameters,
  getAddress,
  http,
  isAddress,
  keccak256,
  parseAbi,
  toHex,
  type Hex,
  type Transport,
} from "viem";

/** Public deployment metadata and browser-safe wallet/RPC guards only. No private keys or secrets. */
export const BESU_CHAIN_ID = 1337;
export const BESU_CHAIN_ID_HEX = "0x539";
export type Address = `0x${string}`;
export type Hash = `0x${string}`;
export type ContractName = "ParticipantRegistry" | "MedicalAccessController";

export interface DeploymentManifest {
  schemaVersion: 1;
  chainId: typeof BESU_CHAIN_ID;
  genesisHash: Hash;
  deployer: Address;
  initialAdmin: Address;
  artifactHashes: Record<ContractName, Hash>;
  contracts: Record<ContractName, Address>;
  deploymentTransactions: Record<ContractName, Hash>;
}

export interface VerifiedDeployment {
  manifest: DeploymentManifest;
  rpcChainId: typeof BESU_CHAIN_ID;
  genesisHash: Hash;
  blockNumber: bigint;
  blockTimestamp: bigint;
}

export interface VerificationArtifact {
  bytecode: Hex;
  deployedBytecode: Hex;
  immutableReferences: Record<string, { start: number; length: number }[]>;
}

export type VerificationArtifacts = Record<ContractName, VerificationArtifact>;

export function parseVerificationArtifacts(value: unknown): VerificationArtifacts {
  if (!isObject(value)) throw new Error("Invalid contract verification artifacts");
  const result = {} as VerificationArtifacts;
  for (const name of ["ParticipantRegistry", "MedicalAccessController"] as const) {
    const artifact = value[name];
    if (!isObject(artifact) || typeof artifact.bytecode !== "string" || typeof artifact.deployedBytecode !== "string"
      || !/^0x(?:[0-9a-fA-F]{2})+$/.test(artifact.bytecode)
      || !/^0x(?:[0-9a-fA-F]{2})+$/.test(artifact.deployedBytecode)
      || !isObject(artifact.immutableReferences)) throw new Error(`Invalid ${name} verification artifact`);
    const references: VerificationArtifact["immutableReferences"] = {};
    const ranges: { start: number; length: number }[] = [];
    for (const [id, entries] of Object.entries(artifact.immutableReferences)) {
      if (!Array.isArray(entries) || entries.length === 0) throw new Error(`Invalid ${name} immutable references`);
      references[id] = entries.map((entry: unknown) => {
        if (!isObject(entry) || !Number.isSafeInteger(entry.start) || !Number.isSafeInteger(entry.length)
          || (entry.start as number) < 0 || entry.length !== 32
          || ((entry.start as number) + 32) * 2 > (artifact.deployedBytecode as string).length - 2) {
          throw new Error(`Invalid ${name} immutable reference bounds`);
        }
        const range = { start: entry.start as number, length: 32 };
        ranges.push(range);
        return range;
      });
    }
    ranges.sort((a, b) => a.start - b.start);
    if (ranges.some((range, index) => index > 0 && range.start < ranges[index - 1]!.start + 32)
      || (name === "ParticipantRegistry" && Object.keys(references).length !== 0)
      || (name === "MedicalAccessController" && Object.keys(references).length !== 1)) {
      throw new Error(`Unsupported ${name} immutable layout`);
    }
    result[name] = {
      bytecode: artifact.bytecode.toLowerCase() as Hex,
      deployedBytecode: artifact.deployedBytecode.toLowerCase() as Hex,
      immutableReferences: references,
    };
  }
  return result;
}

export function expectedRuntimeCode(name: ContractName, artifact: VerificationArtifact, manifest: DeploymentManifest): Hex {
  let code = artifact.deployedBytecode.slice(2);
  const registryWord = manifest.contracts.ParticipantRegistry.slice(2).toLowerCase().padStart(64, "0");
  for (const entries of Object.values(artifact.immutableReferences)) {
    for (const { start, length } of entries) {
      code = code.slice(0, start * 2) + registryWord + code.slice((start + length) * 2);
    }
  }
  return `0x${code}`;
}

export type ApplicationRoleName = "PATIENT_ROLE" | "CLINICIAN_ROLE" | "AUDITOR_ROLE" | "ORACLE_ROLE" | "GATEWAY_ROLE";

export interface WalletParticipantStatus {
  account: Address;
  exists: boolean;
  facilityId: Hash;
  active: boolean;
  validUntil: bigint;
  eligibleRoles: ApplicationRoleName[];
}

export interface Eip1193Provider {
  request(args: { method: string; params?: readonly unknown[] | object }): Promise<unknown>;
  on?(event: "chainChanged" | "accountsChanged" | "connect" | "disconnect", listener: (payload: unknown) => void): void;
  removeListener?(event: "chainChanged" | "accountsChanged" | "connect" | "disconnect", listener: (payload: unknown) => void): void;
}

const ROLE_NAMES: readonly ApplicationRoleName[] = [
  "PATIENT_ROLE",
  "CLINICIAN_ROLE",
  "AUDITOR_ROLE",
  "ORACLE_ROLE",
  "GATEWAY_ROLE",
];

const ROLE_HASHES: Record<ApplicationRoleName, Hash> = {
  PATIENT_ROLE: keccak256(toHex("PATIENT_ROLE")),
  CLINICIAN_ROLE: keccak256(toHex("CLINICIAN_ROLE")),
  AUDITOR_ROLE: keccak256(toHex("AUDITOR_ROLE")),
  ORACLE_ROLE: keccak256(toHex("ORACLE_ROLE")),
  GATEWAY_ROLE: keccak256(toHex("GATEWAY_ROLE")),
};

const frontendControllerAbi = parseAbi([
  "function registry() view returns (address)",
]);

const frontendRegistryAbi = parseAbi([
  "function isEligible(address account, bytes32 role) view returns (bool)",
  "function getParticipant(address account) view returns ((bool exists,bytes32 facilityId,bool active,uint64 validUntil))",
]);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readAddress(value: unknown, label = "deployment address"): Address {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(value) || /^0x0{40}$/i.test(value)) {
    throw new Error(`Expected a nonzero EVM ${label}`);
  }
  const lower = value.toLowerCase();
  if (!isAddress(lower)) {
    throw new Error(`Invalid EVM ${label}`);
  }
  return getAddress(lower);
}

function readBytes32(value: unknown, label: string): Hash {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(value) || BigInt(value) === 0n) {
    throw new Error(`Expected a nonzero bytes32 hash for ${label}`);
  }
  return value.toLowerCase() as Hash;
}

/** Accept numeric IDs or canonical JSON-RPC hex IDs; reject coercible junk. */
export function assertBesuChainId(value: unknown): void {
  if (value === BESU_CHAIN_ID || value === BigInt(BESU_CHAIN_ID)) return;
  if (typeof value === "string" && /^0x[1-9a-fA-F][0-9a-fA-F]*$/.test(value) && BigInt(value) === 1337n) return;
  throw new Error("Expected Besu chain ID 1337 (0x539)");
}

/** Validates the full schemaVersion 1 deployment manifest produced by smart-contract deployment tooling. */
export function parseDeploymentManifest(value: unknown): DeploymentManifest {
  if (
    !isObject(value) ||
    value.schemaVersion !== 1 ||
    value.chainId !== BESU_CHAIN_ID ||
    !isObject(value.contracts) ||
    !isObject(value.deploymentTransactions) ||
    !isObject(value.artifactHashes)
  ) {
    throw new Error("Invalid schemaVersion 1 deployment manifest for chain 1337");
  }

  const genesisHash = readBytes32(value.genesisHash, "genesisHash");
  const deployer = readAddress(value.deployer, "deployer address");
  const initialAdmin = readAddress(value.initialAdmin, "initialAdmin address");
  const registryAddress = readAddress(value.contracts.ParticipantRegistry, "ParticipantRegistry address");
  const controllerAddress = readAddress(value.contracts.MedicalAccessController, "MedicalAccessController address");
  if (registryAddress.toLowerCase() === controllerAddress.toLowerCase()) {
    throw new Error("ParticipantRegistry and MedicalAccessController addresses must be distinct");
  }

  const registryTx = readBytes32(
    value.deploymentTransactions.ParticipantRegistry,
    "deploymentTransactions.ParticipantRegistry",
  );
  const controllerTx = readBytes32(
    value.deploymentTransactions.MedicalAccessController,
    "deploymentTransactions.MedicalAccessController",
  );
  if (registryTx === controllerTx) {
    throw new Error("Deployment transaction hashes must be distinct");
  }

  const registryArtifactHash = readBytes32(
    value.artifactHashes.ParticipantRegistry,
    "artifactHashes.ParticipantRegistry",
  );
  const controllerArtifactHash = readBytes32(
    value.artifactHashes.MedicalAccessController,
    "artifactHashes.MedicalAccessController",
  );

  return {
    schemaVersion: 1,
    chainId: BESU_CHAIN_ID,
    genesisHash,
    deployer,
    initialAdmin,
    artifactHashes: {
      ParticipantRegistry: registryArtifactHash,
      MedicalAccessController: controllerArtifactHash,
    },
    contracts: {
      ParticipantRegistry: registryAddress,
      MedicalAccessController: controllerAddress,
    },
    deploymentTransactions: {
      ParticipantRegistry: registryTx,
      MedicalAccessController: controllerTx,
    },
  };
}

/** Call with live wallet eth_chainId and RPC chain ID before using addresses. */
export function validateIntegration(
  manifest: unknown,
  walletChainId: unknown,
  rpcChainId: unknown,
): DeploymentManifest {
  assertBesuChainId(walletChainId);
  assertBesuChainId(rpcChainId);
  return parseDeploymentManifest(manifest);
}

export function createFrontendPublicClient(rpcUrl = "http://127.0.0.1:8545", customTransport?: Transport) {
  const chain = defineChain({
    id: BESU_CHAIN_ID,
    name: "RME Besu Local",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  });
  const transport = customTransport ?? http(rpcUrl, { timeout: 4_000, retryCount: 0 });
  return createPublicClient({ chain, transport, cacheTime: 0 });
}

/**
 * Verifies the deployment manifest against the live Besu RPC:
 * chain ID 1337, genesis hash, compiled creation/runtime bytecode, deployment transactions/receipts,
 * and MedicalAccessController -> ParticipantRegistry wiring.
 */
export async function verifyLiveDeployment(config: {
  manifest: unknown;
  artifacts: VerificationArtifacts;
  walletChainId?: unknown;
  rpcUrl?: string;
  transport?: Transport;
}): Promise<VerifiedDeployment> {
  if (config.walletChainId !== undefined) {
    assertBesuChainId(config.walletChainId);
  }
  const manifest = parseDeploymentManifest(config.manifest);
  const artifacts = parseVerificationArtifacts(config.artifacts);
  const client = createFrontendPublicClient(config.rpcUrl, config.transport);
  const rpcChainId = await client.getChainId();
  assertBesuChainId(rpcChainId);

  const [genesis, latest] = await Promise.all([
    client.getBlock({ blockNumber: 0n }),
    client.getBlock({ blockTag: "latest" }),
  ]);
  if (!genesis.hash || genesis.hash.toLowerCase() !== manifest.genesisHash) {
    throw new Error("RPC genesis hash does not match the deployment manifest");
  }

  for (const name of ["ParticipantRegistry", "MedicalAccessController"] as const) {
    const address = manifest.contracts[name];
    const txHash = manifest.deploymentTransactions[name];
    const artifact = artifacts[name];
    if (keccak256(artifact.bytecode) !== manifest.artifactHashes[name]) {
      throw new Error(`${name} compiled artifact hash does not match the deployment manifest`);
    }
    const [code, receipt, transaction] = await Promise.all([
      client.getCode({ address }),
      client.getTransactionReceipt({ hash: txHash }),
      client.getTransaction({ hash: txHash }),
    ]);
    if (!code || code === "0x" || code.length <= 2) {
      throw new Error(`${name} has no deployed bytecode at ${address}`);
    }
    if (code.toLowerCase() !== expectedRuntimeCode(name, artifact, manifest)) {
      throw new Error(`${name} deployed bytecode does not match the compiled artifact`);
    }
    if (
      receipt.status !== "success" ||
      !receipt.contractAddress ||
      getAddress(receipt.contractAddress) !== address ||
      getAddress(receipt.from) !== manifest.deployer
    ) {
      throw new Error(`${name} deployment receipt does not match manifest metadata`);
    }
    const constructorArgument = name === "ParticipantRegistry" ? manifest.initialAdmin : manifest.contracts.ParticipantRegistry;
    const expectedInput = artifact.bytecode + encodeAbiParameters([{ type: "address" }], [constructorArgument]).slice(2);
    if (transaction.to !== null || getAddress(transaction.from) !== manifest.deployer
      || transaction.input.toLowerCase() !== expectedInput.toLowerCase()
      || transaction.hash.toLowerCase() !== txHash || receipt.transactionHash.toLowerCase() !== txHash
      || transaction.blockHash !== receipt.blockHash || transaction.blockNumber !== receipt.blockNumber) {
      throw new Error(`${name} deployment transaction does not match compiled bytecode and constructor arguments`);
    }
  }

  const wiredRegistry = await client.readContract({
    address: manifest.contracts.MedicalAccessController,
    abi: frontendControllerAbi,
    functionName: "registry",
  });
  if (getAddress(wiredRegistry) !== manifest.contracts.ParticipantRegistry) {
    throw new Error("MedicalAccessController registry reference does not match ParticipantRegistry address");
  }

  return {
    manifest,
    rpcChainId: BESU_CHAIN_ID,
    genesisHash: manifest.genesisHash,
    blockNumber: latest.number,
    blockTimestamp: latest.timestamp,
  };
}

/**
 * Manages MetaMask / EIP-1193 wallet connection, chainChanged/accountsChanged guards,
 * participant role inspection, and signed gateway record reads.
 */
export function createWalletGuard(config: {
  provider: Eip1193Provider;
  manifest: unknown;
  artifacts: VerificationArtifacts;
  rpcUrl?: string;
  transport?: Transport;
  fetchImpl?: typeof fetch;
}) {
  const parsedManifest = parseDeploymentManifest(config.manifest);
  const artifacts = parseVerificationArtifacts(config.artifacts);
  const client = createFrontendPublicClient(config.rpcUrl, config.transport);
  const fetchFn = config.fetchImpl ?? fetch;

  let walletRevision = 0;
  let currentAccount: Address | null = null;
  let currentChainIdHex: string | null = null;
  let networkBlockedReason: string | null = "wallet_not_connected";

  const onChainChanged = (chainId: unknown) => {
    walletRevision += 1;
    try {
      assertBesuChainId(chainId);
      currentChainIdHex = BESU_CHAIN_ID_HEX;
      networkBlockedReason = "wallet_verification_required";
    } catch (error) {
      currentChainIdHex = typeof chainId === "string" ? chainId : String(chainId);
      networkBlockedReason = error instanceof Error ? error.message : "wrong_network";
    }
  };

  const onAccountsChanged = (accounts: unknown) => {
    walletRevision += 1;
    if (!Array.isArray(accounts) || accounts.length === 0 || typeof accounts[0] !== "string") {
      currentAccount = null;
      networkBlockedReason = "wallet_disconnected";
      return;
    }
    try {
      currentAccount = readAddress(accounts[0], "wallet account");
      if (currentChainIdHex === BESU_CHAIN_ID_HEX) {
        networkBlockedReason = "wallet_verification_required";
      }
    } catch {
      currentAccount = null;
      networkBlockedReason = "invalid_wallet_account";
    }
  };

  config.provider.on?.("chainChanged", onChainChanged);
  config.provider.on?.("accountsChanged", onAccountsChanged);

  async function guardBeforeAction(): Promise<{ account: Address; verified: VerifiedDeployment }> {
    const [walletChainId, accounts] = await Promise.all([
      config.provider.request({ method: "eth_chainId" }),
      config.provider.request({ method: "eth_accounts" }),
    ]);
    onChainChanged(walletChainId);
    onAccountsChanged(accounts);
    if (currentChainIdHex !== BESU_CHAIN_ID_HEX || !currentAccount) {
      throw new Error(networkBlockedReason ?? "Wallet is not connected to Besu chain 1337");
    }
    const revision = walletRevision;
    const account = currentAccount;
    const walletGenesis = await config.provider.request({ method: "eth_getBlockByNumber", params: ["0x0", false] });
    if (!isObject(walletGenesis) || typeof walletGenesis.hash !== "string"
      || walletGenesis.hash.toLowerCase() !== parsedManifest.genesisHash) {
      throw new Error("Wallet genesis hash does not match the deployment manifest");
    }
    const verified = await verifyLiveDeployment({
      artifacts,
      manifest: parsedManifest,
      walletChainId,
      rpcUrl: config.rpcUrl,
      transport: config.transport,
    });
    if (revision !== walletRevision || account !== currentAccount) {
      throw new Error("Wallet changed during deployment verification; reconnect before continuing");
    }
    networkBlockedReason = null;
    return { account, verified };
  }

  async function readParticipantStatus(account: Address): Promise<WalletParticipantStatus> {
    const [participant, eligibilityFlags] = await Promise.all([
      client.readContract({
        address: parsedManifest.contracts.ParticipantRegistry,
        abi: frontendRegistryAbi,
        functionName: "getParticipant",
        args: [account],
      }),
      Promise.all(
        ROLE_NAMES.map((role) =>
          client.readContract({
            address: parsedManifest.contracts.ParticipantRegistry,
            abi: frontendRegistryAbi,
            functionName: "isEligible",
            args: [account, ROLE_HASHES[role]],
          }),
        ),
      ),
    ]);
    const eligibleRoles = ROLE_NAMES.filter((_, idx) => eligibilityFlags[idx]);
    return {
      account,
      exists: participant.exists,
      facilityId: participant.facilityId.toLowerCase() as Hash,
      active: participant.active,
      validUntil: participant.validUntil,
      eligibleRoles,
    };
  }

  async function inspect() {
    const { account, verified } = await guardBeforeAction();
    const revision = walletRevision;
    const participant = await readParticipantStatus(account);
    if (revision !== walletRevision || account !== currentAccount) {
      throw new Error("Wallet changed during credential verification; reconnect before continuing");
    }
    return { account, verified, participant };
  }

  return {
    getState() {
      return {
        connectedAccount: currentAccount,
        walletChainId: currentChainIdHex,
        blocked: networkBlockedReason !== null,
        blockedReason: networkBlockedReason,
        contracts: parsedManifest.contracts,
      };
    },
    guardBeforeAction,
    inspect,
    async connect(): Promise<{
      account: Address;
      verified: VerifiedDeployment;
      participant: WalletParticipantStatus;
    }> {
      const requested = await config.provider.request({ method: "eth_requestAccounts" });
      onAccountsChanged(requested);
      return inspect();
    },
    async signGatewayRead(input: {
      gatewayOrigin: string;
      recordId: Hash;
      expectedAccount?: Address;
      signal?: AbortSignal;
    } & ({ mode: 0 | 1; grantId: bigint; patientPreview?: false } | { patientPreview: true; mode?: never; grantId?: never })): Promise<{ status: number; accessId: Hash; payload: Uint8Array }> {
      const { account } = await guardBeforeAction();
      input.signal?.throwIfAborted();
      if (input.expectedAccount && input.expectedAccount.toLowerCase() !== account.toLowerCase()) {
        throw new Error("Wallet changed before requesting a challenge");
      }
      const recordId = readBytes32(input.recordId, "recordId");
      if (!input.patientPreview && (typeof input.grantId !== "bigint" || input.grantId <= 0n)) {
        throw new Error("Expected a positive grantId bigint");
      }
      const origin = new URL(input.gatewayOrigin).origin;
      const challengeRes = await fetchFn(`${origin}${input.patientPreview ? "/patient-preview/challenge" : "/challenge"}`, {
        method: "POST",
        signal: input.signal,
        redirect: "error",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input.patientPreview ? { patient: account, recordId } : {
          clinician: account,
          recordId,
          mode: input.mode,
          grantId: input.grantId.toString(),
        }),
      });
      if (challengeRes.status !== 201) {
        const errBody = (await challengeRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(`Gateway challenge rejected (${challengeRes.status}): ${errBody.error ?? "unknown"}`);
      }
      const { nonce, message } = (await challengeRes.json()) as { nonce: Hash; message: string };

      // Re-verify wallet network before signing the challenge.
      const signingState = await guardBeforeAction();
      input.signal?.throwIfAborted();
      if (signingState.account !== account) throw new Error("Wallet changed before signing; request a new challenge");
      const signingRevision = walletRevision;
      const signature = await config.provider.request({
        method: "personal_sign",
        params: [message, account],
      });
      if (typeof signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
        throw new Error("Wallet did not return a valid 65-byte signature");
      }

      if (walletRevision !== signingRevision) throw new Error("Wallet changed while signing; request a new challenge");
      const signedState = await guardBeforeAction();
      input.signal?.throwIfAborted();
      if (signedState.account !== account) throw new Error("Wallet changed after signing; request a new challenge");

      const readRes = await fetchFn(`${origin}${input.patientPreview ? "/patient-preview/read" : "/records/read"}`, {
        method: "POST",
        signal: input.signal,
        redirect: "error",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nonce, signature }),
      });
      if (readRes.status !== 200) {
        const errBody = (await readRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(`Gateway read rejected (${readRes.status}): ${errBody.error ?? "unknown"}`);
      }
      const accessId = readBytes32(readRes.headers.get("x-access-id"), "X-Access-Id");
      const payload = new Uint8Array(await readRes.arrayBuffer());
      input.signal?.throwIfAborted();
      return { status: readRes.status, accessId, payload };
    },
    destroy() {
      config.provider.removeListener?.("chainChanged", onChainChanged);
      config.provider.removeListener?.("accountsChanged", onAccountsChanged);
    },
  };
}

export async function switchBesuNetwork(provider: Eip1193Provider, rpcUrl: string) {
  if (!["http://127.0.0.1:8545", "http://localhost:8545"].includes(rpcUrl)) throw new Error("Invalid local Besu RPC");
  const switchChain = () => provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: BESU_CHAIN_ID_HEX }] });
  try {
    await switchChain();
  } catch (error) {
    const code = (error as { code?: number; data?: { originalError?: { code?: number } } })?.code;
    const original = (error as { data?: { originalError?: { code?: number } } })?.data?.originalError?.code;
    if (code !== 4902 && original !== 4902) throw error;
    await provider.request({ method: "wallet_addEthereumChain", params: [{
      chainId: BESU_CHAIN_ID_HEX, chainName: "RME Besu Local", rpcUrls: [rpcUrl],
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    }] });
    if (await provider.request({ method: "eth_chainId" }) !== BESU_CHAIN_ID_HEX) await switchChain();
  }
}
