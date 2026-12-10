import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseVerificationArtifacts, type VerificationArtifacts } from "./integration.ts";

export async function loadVerificationArtifacts(): Promise<VerificationArtifacts> {
  const entries = await Promise.all((["ParticipantRegistry", "MedicalAccessController"] as const).map(async (name) => {
    const path = fileURLToPath(new URL(`../smart-contract/artifacts/contracts/${name}.sol/${name}.json`, import.meta.url));
    const artifact = JSON.parse(await readFile(path, "utf8"));
    return [name, {
      bytecode: artifact.bytecode,
      deployedBytecode: artifact.deployedBytecode,
      immutableReferences: artifact.immutableReferences ?? {},
    }];
  }));
  return parseVerificationArtifacts(Object.fromEntries(entries));
}
