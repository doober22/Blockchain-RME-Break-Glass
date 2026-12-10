import { readFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { parseDeploymentManifest } from "./integration.ts";
import { loadVerificationArtifacts } from "./public-artifacts.ts";
import type { AuditReader, AuditRole } from "../audit/types.ts";
import { renderWorkspaceHtml } from "./page.ts";

const defaultManifestPath = fileURLToPath(new URL("../smart-contract/deployments/1337.json", import.meta.url));
const defaultRegistryAbiPath = fileURLToPath(
  new URL("../smart-contract/abi/ParticipantRegistry.json", import.meta.url),
);
const defaultControllerAbiPath = fileURLToPath(
  new URL("../smart-contract/abi/MedicalAccessController.json", import.meta.url),
);

const browserBundlePath = fileURLToPath(new URL("./dist/browser.js", import.meta.url));

function sendResponse(res: ServerResponse, status: number, contentType: string, body: string) {
  res.writeHead(status, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

/**
 * Serves only the public frontend skeleton, the verified schemaVersion 1 deployment manifest,
 * compiled verification bytecode, browser bundle, and public ABIs. No directory serving.
 */
export function createFrontendServer(config?: {
  manifestPath?: string;
  registryAbiPath?: string;
  controllerAbiPath?: string;
  rpcUrl?: string;
  gatewayUrl?: string;
  audit?: AuditReader;
}) {
  const manifestPath = config?.manifestPath ?? defaultManifestPath;
  const registryAbiPath = config?.registryAbiPath ?? defaultRegistryAbiPath;
  const controllerAbiPath = config?.controllerAbiPath ?? defaultControllerAbiPath;
  const rpcUrl = config?.rpcUrl ?? "http://127.0.0.1:8545";
  const gatewayUrl = config?.gatewayUrl ?? "http://127.0.0.1:8080";

  return createServer(
    { requestTimeout: 10_000, headersTimeout: 5_000, connectionsCheckingInterval: 1_000 },
    async (req, res) => {
      if (req.method !== "GET") {
        return sendResponse(res, 405, "application/json; charset=utf-8", JSON.stringify({ error: "method_not_allowed" }));
      }
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/" || url.pathname === "/index.html") {
        return sendResponse(res, 200, "text/html; charset=utf-8", renderWorkspaceHtml());
      }
      try {
        if (url.pathname === "/api/workspace") {
          if (!config?.audit) return sendResponse(res, 503, "application/json; charset=utf-8", JSON.stringify({ error: "audit_unavailable" }));
          const role = url.searchParams.get("role") ?? "observer";
          const account = url.searchParams.get("account") ?? undefined;
          const page = url.searchParams.get("page") ?? "1";
          const limit = url.searchParams.get("limit") ?? "12";
          const search = url.searchParams.get("q") ?? "";
          if (!["observer", "patient", "clinician", "auditor"].includes(role)
            || (role !== "observer" && !account) || (account && !/^0x[0-9a-fA-F]{40}$/.test(account))
            || !/^[1-9]\d{0,5}$/.test(page) || !/^[1-9]\d{0,2}$/.test(limit) || Number(limit) > 100 || search.length > 160) {
            return sendResponse(res, 400, "application/json; charset=utf-8", JSON.stringify({ error: "invalid_workspace_query" }));
          }
          return sendResponse(res, 200, "application/json; charset=utf-8", JSON.stringify(config.audit.workspace({
            role: role as AuditRole, account, page: Number(page), limit: Number(limit), search,
          })));
        }
        if (url.pathname === "/assets/workspace.css") {
          return sendResponse(res, 200, "text/css; charset=utf-8", await readFile(new URL("./styles.css", import.meta.url), "utf8"));
        }
        if (url.pathname === "/assets/browser.js") {
          return sendResponse(res, 200, "text/javascript; charset=utf-8", await readFile(browserBundlePath, "utf8"));
        }
        if (url.pathname === "/frontend-config.json") {
          return sendResponse(res, 200, "application/json; charset=utf-8", JSON.stringify({ rpcUrl, gatewayUrl }));
        }
        if (url.pathname === "/verification/contracts.json") {
          return sendResponse(res, 200, "application/json; charset=utf-8", JSON.stringify(await loadVerificationArtifacts()));
        }
        if (url.pathname === "/deployments/1337.json") {
          const raw = JSON.parse(await readFile(manifestPath, "utf8"));
          const manifest = parseDeploymentManifest(raw);
          return sendResponse(res, 200, "application/json; charset=utf-8", JSON.stringify(manifest));
        }
        if (url.pathname === "/abi/ParticipantRegistry.json") {
          const abi = JSON.parse(await readFile(registryAbiPath, "utf8"));
          if (!Array.isArray(abi)) throw new Error("Invalid ParticipantRegistry ABI");
          return sendResponse(res, 200, "application/json; charset=utf-8", JSON.stringify(abi));
        }
        if (url.pathname === "/abi/MedicalAccessController.json") {
          const abi = JSON.parse(await readFile(controllerAbiPath, "utf8"));
          if (!Array.isArray(abi)) throw new Error("Invalid MedicalAccessController ABI");
          return sendResponse(res, 200, "application/json; charset=utf-8", JSON.stringify(abi));
        }
      } catch {
        return sendResponse(
          res,
          500,
          "application/json; charset=utf-8",
          JSON.stringify({ error: "public_artifact_unavailable" }),
        );
      }
      return sendResponse(res, 404, "application/json; charset=utf-8", JSON.stringify({ error: "not_found" }));
    },
  );
}
