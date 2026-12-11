import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseNonzeroBytes32 } from "./emergency-context.ts";
import { createMockFacilityApi } from "./mock-api.ts";

export const demoEncounterDirectory = fileURLToPath(new URL("./.runtime/encounters/", import.meta.url));

export async function startMockFacilityApi(env: NodeJS.ProcessEnv = process.env) {
  const facilityId = parseNonzeroBytes32(env.ORACLE_MOCK_FACILITY_ID, "ORACLE_MOCK_FACILITY_ID");
  const port = Number(env.ORACLE_MOCK_PORT ?? 8090);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid ORACLE_MOCK_PORT");
  const directory = env.ORACLE_MOCK_ENCOUNTERS_DIR ?? demoEncounterDirectory;
  const { server } = createMockFacilityApi({
    facilityId,
    serviceToken: env.ORACLE_SERVICE_TOKEN ?? "",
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
