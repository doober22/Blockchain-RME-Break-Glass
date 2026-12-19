import { custom, decodeFunctionData, encodeFunctionResult, encodeAbiParameters, getAddress, keccak256, parseAbi, toHex, type Address, type Hex } from "viem";
import { expectedRuntimeCode, BESU_CHAIN_ID_HEX, type DeploymentManifest } from "./integration.ts";
import { loadVerificationArtifacts } from "./public-artifacts.ts";
export const verificationArtifacts = await loadVerificationArtifacts();
const bytes32 = (value: number): Hex => toHex(value, { size: 32 });
const CLINICIAN_ROLE = keccak256(toHex("CLINICIAN_ROLE"));
const PATIENT_ROLE = keccak256(toHex("PATIENT_ROLE"));
const AUDITOR_ROLE = keccak256(toHex("AUDITOR_ROLE"));

const simulatedAbi = parseAbi([
  "function registry() view returns (address)",
  "function isEligible(address account, bytes32 role) view returns (bool)",
  "function getParticipant(address account) view returns ((bool exists,bytes32 facilityId,bool active,uint64 validUntil))",
]);

export function createMockRpcTransport(config: {
  manifest: DeploymentManifest;
  chainIdHex?: string;
  genesisHash?: Hex;
  missingBytecodeFor?: "ParticipantRegistry" | "MedicalAccessController";
  revertedReceiptFor?: "ParticipantRegistry" | "MedicalAccessController";
  wrongRegistryWiring?: boolean;
  changedBytecodeFor?: "ParticipantRegistry" | "MedicalAccessController";
  wrongImmutable?: boolean;
  wrongConstructor?: boolean;
  eligibleClinician?: Address;
  eligiblePatient?: Address;
  eligibleAuditor?: Address;
  clinicianFacility?: Hex;
}) {
  const chainIdHex = config.chainIdHex ?? BESU_CHAIN_ID_HEX;
  const genesisHash = config.genesisHash ?? config.manifest.genesisHash;
  const facilityId = config.clinicianFacility ?? bytes32(2);

  return custom({
    async request({ method, params }) {
      if (method === "eth_chainId") return chainIdHex;
      if (method === "eth_getBalance") return toHex(10n ** 18n);
      if (method === "eth_getBlockByNumber") {
        const [tag] = params as [string];
        const isGenesis = tag === "0x0";
        return {
          number: isGenesis ? "0x0" : "0x10",
          hash: isGenesis ? genesisHash : bytes32(16),
          parentHash: isGenesis ? bytes32(0) : genesisHash,
          nonce: "0x0000000000000000",
          sha3Uncles: bytes32(0),
          logsBloom: `0x${"00".repeat(256)}`,
          transactionsRoot: bytes32(0),
          stateRoot: bytes32(0),
          receiptsRoot: bytes32(0),
          miner: "0x0000000000000000000000000000000000000000",
          difficulty: "0x0",
          totalDifficulty: "0x0",
          extraData: "0x",
          size: "0x200",
          gasLimit: toHex(30_000_000n),
          gasUsed: "0x0",
          timestamp: toHex(1_700_000_000n),
          transactions: [],
          uncles: [],
          baseFeePerGas: toHex(1_000_000_000n),
        };
      }
      if (method === "eth_getCode") {
        const [addr] = params as [Address];
        const target = getAddress(addr);
        if (
          (config.missingBytecodeFor === "ParticipantRegistry" &&
            target === config.manifest.contracts.ParticipantRegistry) ||
          (config.missingBytecodeFor === "MedicalAccessController" &&
            target === config.manifest.contracts.MedicalAccessController)
        ) {
          return "0x";
        }
        const name = target === config.manifest.contracts.ParticipantRegistry ? "ParticipantRegistry" : "MedicalAccessController";
        const wiredManifest = config.wrongImmutable && name === "MedicalAccessController"
          ? { ...config.manifest, contracts: { ...config.manifest.contracts, ParticipantRegistry: getAddress("0x9999999999999999999999999999999999999999") } }
          : config.manifest;
        const code = expectedRuntimeCode(name, verificationArtifacts[name], wiredManifest);
        return config.changedBytecodeFor === name ? `${code.slice(0, -2)}${code.endsWith("00") ? "ff" : "00"}` : code;
      }
      if (method === "eth_getTransactionByHash") {
        const [hash] = params as [Hex];
        const name = hash.toLowerCase() === config.manifest.deploymentTransactions.ParticipantRegistry
          ? "ParticipantRegistry" : "MedicalAccessController";
        const argument = config.wrongConstructor ? getAddress("0x9999999999999999999999999999999999999999")
          : name === "ParticipantRegistry" ? config.manifest.initialAdmin : config.manifest.contracts.ParticipantRegistry;
        return {
          hash, from: config.manifest.deployer, to: null, blockHash: bytes32(1), blockNumber: "0x1",
          input: verificationArtifacts[name].bytecode + encodeAbiParameters([{ type: "address" }], [argument]).slice(2),
          chainId: "0x539", nonce: "0x0", transactionIndex: "0x0", gas: toHex(10_000_000n), value: "0x0",
          type: "0x2", maxFeePerGas: toHex(2_000_000_000n), maxPriorityFeePerGas: toHex(1_000_000_000n),
        };
      }
      if (method === "eth_getTransactionReceipt") {
        const [hash] = params as [Hex];
        const lower = hash.toLowerCase();
        const isRegistry = lower === config.manifest.deploymentTransactions.ParticipantRegistry;
        const contractName = isRegistry ? "ParticipantRegistry" : "MedicalAccessController";
        const reverted = config.revertedReceiptFor === contractName;
        return {
          transactionHash: hash,
          transactionIndex: "0x0",
          blockHash: bytes32(1),
          blockNumber: "0x1",
          from: config.manifest.deployer,
          to: null,
          cumulativeGasUsed: toHex(1_000_000n),
          gasUsed: toHex(1_000_000n),
          contractAddress: config.manifest.contracts[contractName],
          logs: [],
          logsBloom: `0x${"00".repeat(256)}`,
          status: reverted ? "0x0" : "0x1",
          effectiveGasPrice: toHex(1_000_000_000n),
          type: "0x2",
        };
      }
      if (method === "eth_call") {
        const [call] = params as [{ to: Address; data: Hex }];
        const decoded = decodeFunctionData({ abi: simulatedAbi, data: call.data });
        if (decoded.functionName === "registry") {
          const wired = config.wrongRegistryWiring
            ? "0x9999999999999999999999999999999999999999"
            : config.manifest.contracts.ParticipantRegistry;
          return encodeFunctionResult({ abi: simulatedAbi, functionName: "registry", result: wired });
        }
        if (decoded.functionName === "isEligible") {
          const [account, role] = decoded.args as [Address, Hex];
          const eligible = role === CLINICIAN_ROLE ? config.eligibleClinician : role === PATIENT_ROLE ? config.eligiblePatient
            : role === AUDITOR_ROLE ? config.eligibleAuditor : undefined;
          const ok = eligible !== undefined && getAddress(account) === getAddress(eligible);
          return encodeFunctionResult({ abi: simulatedAbi, functionName: "isEligible", result: ok });
        }
        if (decoded.functionName === "getParticipant") {
          const [account] = decoded.args as [Address];
          const exists = [config.eligibleClinician, config.eligiblePatient, config.eligibleAuditor]
            .some((eligible) => eligible && getAddress(account) === getAddress(eligible));
          return encodeFunctionResult({
            abi: simulatedAbi,
            functionName: "getParticipant",
            result: {
              exists,
              facilityId: exists ? facilityId : bytes32(0),
              active: exists,
              validUntil: exists ? 1_700_003_600n : 0n,
            },
          });
        }
      }
      throw new Error(`Unhandled RPC method: ${method}`);
    },
  });
}

