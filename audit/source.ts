import { decodeEventLog, type Abi, type Hex } from "viem";
import { readFile } from "node:fs/promises";
import { createFrontendPublicClient, type DeploymentManifest } from "../frontend/integration.ts";
import type { AuditEvent, IndexedRecord, IndexedRequest, JsonValue, LedgerSource } from "./types.ts";

function jsonValue(value: unknown): JsonValue {
  if (typeof value === "bigint") return value.toString();
  if (value === null || typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "string") return value.startsWith("0x") ? value.toLowerCase() : value;
  if (Array.isArray(value)) return value.map(jsonValue);
  throw new Error("Unsupported audit event field");
}

export async function createLedgerSource(manifest: DeploymentManifest, rpcUrl: string): Promise<LedgerSource> {
  const client = createFrontendPublicClient(rpcUrl);
  const loadAbi = async (name: string): Promise<Abi> => JSON.parse(await readFile(
    new URL(`../smart-contract/abi/${name}.json`, import.meta.url), "utf8",
  ));
  const registryAbi = await loadAbi("ParticipantRegistry");
  const controllerAbi = await loadAbi("MedicalAccessController");
  return {
    async identity() {
      const [chainId, genesis] = await Promise.all([client.getChainId(), client.getBlock({ blockNumber: 0n })]);
      if (!genesis.hash) throw new Error("Missing genesis block");
      return { chainId, genesisHash: genesis.hash };
    },
    async head() {
      const block = await client.getBlock();
      return { number: block.number, hash: block.hash };
    },
    async block(number) {
      const block = await client.getBlock({ blockNumber: number });
      return { hash: block.hash, timestamp: Number(block.timestamp) };
    },
    async events(from, to) {
      const logs = await client.getLogs({ address: Object.values(manifest.contracts), fromBlock: from, toBlock: to });
      const readAt = await client.getBlockNumber({ cacheTime: 0 });
      const blocks = new Map<string, { hash: string; timestamp: number }>();
      const result: AuditEvent[] = [];
      for (const log of logs) {
        if (log.removed || log.blockNumber === null || log.blockHash === null || log.transactionHash === null || log.logIndex === null) {
          throw new Error("Uncommitted event in audit scan");
        }
        const abi = log.address.toLowerCase() === manifest.contracts.ParticipantRegistry.toLowerCase() ? registryAbi : controllerAbi;
        const decoded = decodeEventLog({ abi, data: log.data, topics: log.topics, strict: true });
        if (!decoded.eventName) throw new Error("Unknown audit event");
        const args = Object.fromEntries(Object.entries(decoded.args ?? {}).map(([key, value]) => [key, jsonValue(value)]));
        const key = log.blockNumber.toString();
        let block = blocks.get(key);
        if (!block) {
          const fetched = await client.getBlock({ blockNumber: log.blockNumber });
          block = { hash: fetched.hash, timestamp: Number(fetched.timestamp) };
          blocks.set(key, block);
        }
        if (block.hash.toLowerCase() !== log.blockHash.toLowerCase()) throw new Error("Audit log block hash mismatch");
        const event: AuditEvent = {
          id: `${log.transactionHash.toLowerCase()}:${log.logIndex}`, name: decoded.eventName,
          blockNumber: key, blockHash: log.blockHash.toLowerCase(), transactionHash: log.transactionHash.toLowerCase(),
          logIndex: log.logIndex, timestamp: block.timestamp, args,
        };
        if (decoded.eventName === "RecordRegistered") {
          const record = await client.readContract({
            address: manifest.contracts.MedicalAccessController, abi: controllerAbi,
            functionName: "getRecord", args: [args.recordId], blockNumber: readAt,
          }) as { exists: boolean; patient: Hex; facilityId: Hex; ciphertextHash: Hex; categoryCode: number; active: boolean };
          if (!record.exists) throw new Error("Registered record metadata is unavailable");
          event.record = {
            recordId: String(args.recordId), patient: record.patient.toLowerCase(), facilityId: record.facilityId.toLowerCase(),
            ciphertextHash: record.ciphertextHash.toLowerCase(), categoryCode: record.categoryCode, active: true,
          } satisfies IndexedRecord;
        }
        if (decoded.eventName === "EmergencyRequested") {
          const [request, scope] = await Promise.all([
            client.readContract({ address: manifest.contracts.MedicalAccessController, abi: controllerAbi,
              functionName: "getRequest", args: [BigInt(String(args.requestId))], blockNumber: readAt }),
            client.readContract({ address: manifest.contracts.MedicalAccessController, abi: controllerAbi,
              functionName: "getRequestRecords", args: [BigInt(String(args.requestId))], blockNumber: readAt }),
          ]) as [{ exists: boolean; patient: Hex; clinician: Hex; requesterFacilityId: Hex; reasonCode: number; createdAt: bigint }, Hex[]];
          if (!request.exists) throw new Error("Emergency request metadata is unavailable");
          event.request = {
            requestId: String(args.requestId), patient: request.patient.toLowerCase(), clinician: request.clinician.toLowerCase(),
            facilityId: request.requesterFacilityId.toLowerCase(), recordIds: scope.map((id) => id.toLowerCase()),
            reasonCode: request.reasonCode, createdAt: Number(request.createdAt), expiresAt: 0, activatedAt: 0, status: 0,
          } satisfies IndexedRequest;
        }
        result.push(event);
      }
      return result;
    },
  };
}
