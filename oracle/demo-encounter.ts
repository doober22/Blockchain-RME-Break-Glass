import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { keccak256, parseAbi, toHex, type Address, type Hex } from "viem";
import { createFrontendPublicClient, parseDeploymentManifest } from "../frontend/integration.ts";
import { deriveEmergencyContext } from "./mock-api.ts";

const registryAbi = parseAbi([
  "function isEligible(address account,bytes32 role) view returns(bool)",
  "function getParticipant(address account) view returns((bool exists,bytes32 facilityId,bool active,uint64 validUntil))",
]);
const recordAbi = parseAbi(["function getRecord(bytes32 recordId) view returns((bool exists,address patient,bytes32 facilityId,bytes32 ciphertextHash,uint16 categoryCode,bool active))"]);

export type DemoSelection = { patient: Address; clinician: Address; recordId: Hex; facilityId: Hex };

export async function issueDemoEncounter(config: {
  selection: DemoSelection; outcome: "approve" | "deny"; directory: string; rpcUrl?: string;
}) {
  const { selection, outcome } = config;
  if (outcome !== "approve" && outcome !== "deny") throw new Error("Unknown synthetic scenario");
  const manifest = parseDeploymentManifest(JSON.parse(await readFile(new URL("../smart-contract/deployments/1337.json", import.meta.url), "utf8")));
  const client = createFrontendPublicClient(config.rpcUrl);
  const [chain, genesis, head] = await Promise.all([client.getChainId(), client.getBlock({ blockNumber: 0n }), client.getBlock()]);
  if (chain !== 1337 || genesis.hash !== manifest.genesisHash) throw new Error("Expected the deployed local Besu chain");
  const registry = { address: manifest.contracts.ParticipantRegistry, abi: registryAbi, blockNumber: head.number } as const;
  const [patient, clinician, participant, record] = await Promise.all([
    client.readContract({ ...registry, functionName: "isEligible", args: [selection.patient, keccak256(toHex("PATIENT_ROLE"))] }),
    client.readContract({ ...registry, functionName: "isEligible", args: [selection.clinician, keccak256(toHex("CLINICIAN_ROLE"))] }),
    client.readContract({ ...registry, functionName: "getParticipant", args: [selection.clinician] }),
    client.readContract({ address: manifest.contracts.MedicalAccessController, abi: recordAbi, functionName: "getRecord", args: [selection.recordId], blockNumber: head.number }),
  ]);
  if (!patient || !clinician || participant.facilityId.toLowerCase() !== selection.facilityId.toLowerCase()
    || !record.exists || !record.active || record.patient.toLowerCase() !== selection.patient.toLowerCase()) {
    throw new Error("The selected demo patient, clinician or record is not eligible");
  }
  const approved = outcome === "approve";
  const context = deriveEmergencyContext({
    encounterId: toHex(randomBytes(32)), facilityId: selection.facilityId,
    patientWallet: selection.patient, clinicianWallet: selection.clinician, attendingClinicianWallet: selection.clinician,
    encounterStatus: "in-progress", visitClass: "EMER",
    triageSeverity: approved ? "resuscitation" : "urgent", responsiveness: approved ? "unresponsive" : "alert",
    consentCapable: !approved, evidence: { salt: toHex(randomBytes(32)), canonicalEvidence: `Synthetic facility assessment: ${outcome}` },
    observedAt: Number(head.timestamp),
  });
  await mkdir(config.directory, { recursive: true, mode: 0o700 });
  await writeFile(join(config.directory, `${context.encounterId}.json`), JSON.stringify(context), { flag: "wx", mode: 0o600 });
  return { patient: selection.patient, clinician: selection.clinician, recordId: selection.recordId,
    encounterId: context.encounterId, evidenceCommitment: context.evidenceCommitment,
    validUntil: new Date(context.validUntil * 1000).toISOString(), observedAt: new Date(context.observedAt * 1000).toISOString() };
}
