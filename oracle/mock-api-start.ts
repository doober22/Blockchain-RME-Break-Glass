import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseNonzeroAddress, parseNonzeroBytes32 } from "./emergency-context.ts";
import { createMockFacilityApi } from "./mock-api.ts";
import { issueDemoEncounter } from "./demo-encounter.ts";
import { createOperatorRoutes } from "./operator.ts";

export const demoEncounterDirectory = fileURLToPath(new URL("./.runtime/encounters/", import.meta.url));

export async function startMockFacilityApi(env: NodeJS.ProcessEnv = process.env) {
  const facilityId = parseNonzeroBytes32(env.ORACLE_MOCK_FACILITY_ID, "ORACLE_MOCK_FACILITY_ID");
  const port = Number(env.ORACLE_MOCK_PORT ?? 8090);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid ORACLE_MOCK_PORT");
  const directory = env.ORACLE_MOCK_ENCOUNTERS_DIR ?? demoEncounterDirectory;
  const selection = env.ORACLE_OPERATOR_PASSWORD ? {
    patient: parseNonzeroAddress(env.ORACLE_DEMO_PATIENT, "ORACLE_DEMO_PATIENT"),
    clinician: parseNonzeroAddress(env.ORACLE_DEMO_CLINICIAN, "ORACLE_DEMO_CLINICIAN"),
    recordId: parseNonzeroBytes32(env.ORACLE_DEMO_RECORD, "ORACLE_DEMO_RECORD"), facilityId,
  } : undefined;
  const operatorRoute = selection && env.ORACLE_OPERATOR_PASSWORD ? createOperatorRoutes({
    password: env.ORACLE_OPERATOR_PASSWORD, origin: `http://127.0.0.1:${port}`, selection,
    records: env.ORACLE_DEMO_RECORDS?.split(",").map((id) => parseNonzeroBytes32(id, "ORACLE_DEMO_RECORDS")),
    issue: (outcome, chosen) => issueDemoEncounter({ selection: chosen, outcome, directory, rpcUrl: env.BESU_RPC_URL }),
  }) : undefined;
  const { server } = createMockFacilityApi({
    facilityId,
    serviceToken: env.ORACLE_SERVICE_TOKEN ?? "",
    operatorRoute,
    async loadEncounter(encounterId) {
      try {
        return JSON.parse(await readFile(join(directory, `${encounterId}.json`), "utf8"));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw error;
      }
    },
  });
  const listening = once(server, "listening");
  server.listen(port, "127.0.0.1");
  await listening;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const server = await startMockFacilityApi();
    const address = server.address();
    if (address && typeof address !== "string") console.log(`Synthetic facility API listening on http://127.0.0.1:${address.port}`);
    const stop = () => { server.close(); };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  } catch {
    console.error("Synthetic facility API startup failed. Check its facility ID, service token, and local port.");
    process.exitCode = 1;
  }
}
