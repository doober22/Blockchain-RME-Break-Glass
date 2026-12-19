import { randomBytes } from "node:crypto";
import { appendFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { getAddress, verifyMessage, type Hex } from "viem";
import {
  EMERGENCY_MODE,
  NORMAL_MODE,
  ReadDenied,
  type AccessMode,
  type NormalizedReadScope,
  type PatientPreviewScope,
  type connectGateway,
} from "./chain.ts";
import { RecordIntegrityError, type recordStore } from "./records.ts";

const randomId = (): Hex => `0x${randomBytes(32).toString("hex")}`;
const challengeTtlMs = 30_000;
class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (req.headers["content-type"] !== "application/json") throw new HttpError(415, "json_required");
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    const chunk = Buffer.from(part);
    length += chunk.length;
    if (length > 4096) {
      req.resume();
      throw new HttpError(413, "body_too_large");
    }
    chunks.push(chunk);
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch { /* Invalid JSON is handled below. */ }
  throw new HttpError(400, "invalid_json");
}

function parsePositiveUint256(value: unknown): bigint {
  if (typeof value !== "string" || !/^[1-9]\d{0,77}$/.test(value)) {
    throw new HttpError(400, "invalid_scope");
  }
  const parsed = BigInt(value);
  if (parsed <= 0n || parsed >= 1n << 256n) {
    throw new HttpError(400, "invalid_scope");
  }
  return parsed;
}

function parseMode(input: Record<string, unknown>): AccessMode {
  const { mode, consentId, requestId, grantId } = input;
  if (consentId !== undefined && requestId !== undefined) {
    throw new HttpError(400, "invalid_scope");
  }
  if (mode === undefined) {
    if (requestId !== undefined && grantId === undefined) return EMERGENCY_MODE;
    if (consentId !== undefined && grantId === undefined) return NORMAL_MODE;
    throw new HttpError(400, "invalid_scope");
  }
  if (mode === NORMAL_MODE || mode === "normal" || mode === "NORMAL") {
    if (requestId !== undefined) throw new HttpError(400, "invalid_scope");
    return NORMAL_MODE;
  }
  if (mode === EMERGENCY_MODE || mode === "emergency" || mode === "EMERGENCY") {
    if (consentId !== undefined) throw new HttpError(400, "invalid_scope");
    return EMERGENCY_MODE;
  }
  throw new HttpError(400, "invalid_scope");
}

function readScope(input: Record<string, unknown>): NormalizedReadScope {
  const { clinician, recordId, consentId, requestId, grantId } = input;
  if (
    typeof clinician !== "string" ||
    !/^0x[0-9a-fA-F]{40}$/.test(clinician) ||
    /^0x0{40}$/.test(clinician) ||
    typeof recordId !== "string" ||
    !/^0x[0-9a-f]{64}$/.test(recordId) ||
    /^0x0{64}$/.test(recordId)
  ) {
    throw new HttpError(400, "invalid_scope");
  }
  const mode = parseMode(input);
  const rawGrant =
    mode === EMERGENCY_MODE
      ? (grantId ?? requestId)
      : (grantId ?? consentId);
  if (
    (mode === EMERGENCY_MODE && grantId !== undefined && requestId !== undefined && grantId !== requestId) ||
    (mode === NORMAL_MODE && grantId !== undefined && consentId !== undefined && grantId !== consentId)
  ) {
    throw new HttpError(400, "invalid_scope");
  }
  return {
    clinician: getAddress(clinician.toLowerCase()),
    recordId: recordId as Hex,
    mode,
    grantId: parsePositiveUint256(rawGrant),
  };
}

function patientScope(input: Record<string, unknown>): PatientPreviewScope {
  const { patient, recordId } = input;
  if (typeof patient !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(patient) || /^0x0{40}$/.test(patient)
      || typeof recordId !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(recordId) || /^0x0{64}$/.test(recordId)
      || Object.keys(input).some((key) => !["patient", "recordId"].includes(key))) throw new HttpError(400, "invalid_scope");
  return { patient: getAddress(patient.toLowerCase()), recordId: recordId.toLowerCase() as Hex };
}

function buildChallengeMessage(config: {
  origin: string;
  controller: string;
  gateway: string;
  scope: NormalizedReadScope;
  nonce: Hex;
  expiresAt: number;
}): string {
  const { scope, nonce, expiresAt } = config;
  if (scope.mode === NORMAL_MODE) {
    return [
      "RME gateway authorization for one normal record read",
      `Service: ${config.origin}`,
      "Chain ID: 1337",
      `Controller: ${config.controller}`,
      `Gateway: ${config.gateway}`,
      `Clinician: ${scope.clinician}`,
      `Record: ${scope.recordId}`,
      `Consent: ${scope.grantId}`,
      `Nonce: ${nonce}`,
      `Expires: ${new Date(expiresAt).toISOString()}`,
    ].join("\n");
  }
  return [
    "RME gateway authorization for one emergency break-glass record read",
    `Service: ${config.origin}`,
    "Chain ID: 1337",
    `Controller: ${config.controller}`,
    `Gateway: ${config.gateway}`,
    `Clinician: ${scope.clinician}`,
    `Record: ${scope.recordId}`,
    "Mode: EMERGENCY (1)",
    `Emergency Request: ${scope.grantId}`,
    `Nonce: ${nonce}`,
    `Expires: ${new Date(expiresAt).toISOString()}`,
  ].join("\n");
}

function json(res: ServerResponse, status: number, value: object) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

function sendRecord(res: ServerResponse, record: Buffer, accessId: Hex) {
  if (res.destroyed) throw new Error("HTTP client disconnected");
  return new Promise<void>((resolve, reject) => {
    res.once("finish", resolve);
    res.once("close", () => { if (!res.writableFinished) reject(new Error("HTTP response interrupted")); });
    res.once("error", reject);
    res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": record.length,
      "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Access-Id": accessId });
    res.end(record);
  });
}

export function createGateway(config: {
  chain: Omit<Awaited<ReturnType<typeof connectGateway>>, "checkPatient"> & Partial<Pick<Awaited<ReturnType<typeof connectGateway>>, "checkPatient">>;
  store: ReturnType<typeof recordStore>; auditPath: string; previewAuditPath?: string;
  gateway: string; controller: string; origin: () => string; frontendOrigins?: readonly string[];
  challengeClock?: () => number;
}) {
  const challenges = new Map<Hex, { scope: NormalizedReadScope; message: string; expiresAt: number }>();
  const previews = new Map<Hex, { scope: PatientPreviewScope; message: string; expiresAt: number }>();
  const nowMs = config.challengeClock ?? Date.now;
  let authorizing = false;
  return createServer({ requestTimeout: 10_000, headersTimeout: 5_000, connectionsCheckingInterval: 1_000 }, async (req, res) => {
    try {
      const previewRoute = req.url === "/patient-preview/challenge" || req.url === "/patient-preview/read";
      if (req.url !== "/challenge" && req.url !== "/records/read" && (!previewRoute || !config.chain.checkPatient || !config.previewAuditPath)) {
        throw new HttpError(404, "not_found");
      }
      res.setHeader("Vary", "Origin");
      const origin = req.headers.origin;
      if (origin) {
        if (!config.frontendOrigins?.includes(origin)) throw new HttpError(403, "origin_not_allowed");
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Access-Control-Expose-Headers", "X-Access-Id");
      }
      if (req.method === "OPTIONS" && origin && req.headers["access-control-request-method"] === "POST") {
        res.writeHead(204, {
          "Access-Control-Allow-Methods": "POST",
          "Access-Control-Allow-Headers": "Content-Type",
          "Cache-Control": "no-store",
        });
        return res.end();
      }
      if (req.method !== "POST") throw new HttpError(404, "not_found");
      const input = await body(req);
      if (req.url === "/patient-preview/challenge") {
        const scope = patientScope(input);
        const now = nowMs();
        for (const [id, challenge] of previews) if (challenge.expiresAt <= now) previews.delete(id);
        if (previews.size >= 512) throw new HttpError(429, "too_many_challenges");
        const nonce = randomId();
        const expiresAt = now + challengeTtlMs;
        const message = ["RME gateway authorization for one patient-owned record preview",
          `Service: ${config.origin()}`, "Chain ID: 1337", `Controller: ${config.controller}`, `Gateway: ${config.gateway}`,
          `Patient: ${scope.patient}`, `Record: ${scope.recordId}`, `Nonce: ${nonce}`, `Expires: ${new Date(expiresAt).toISOString()}`].join("\n");
        previews.set(nonce, { scope, message, expiresAt });
        return json(res, 201, { nonce, message, expiresAt });
      }
      if (req.url === "/challenge") {
        const scope = readScope(input);
        const now = nowMs();
        for (const [id, challenge] of challenges) if (challenge.expiresAt <= now) challenges.delete(id);
        if (challenges.size >= 512) throw new HttpError(429, "too_many_challenges");
        const nonce = randomId();
        const expiresAt = now + challengeTtlMs;
        const message = buildChallengeMessage({
          origin: config.origin(),
          controller: config.controller,
          gateway: config.gateway,
          scope,
          nonce,
          expiresAt,
        });
        challenges.set(nonce, { scope, message, expiresAt });
        return json(res, 201, { nonce, message, expiresAt, mode: scope.mode, grantId: scope.grantId.toString() });
      }

      const { nonce, signature } = input;
      if (typeof nonce !== "string" || !/^0x[0-9a-f]{64}$/.test(nonce)
          || typeof signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
        throw new HttpError(400, "invalid_proof");
      }
      if (req.url === "/patient-preview/read") {
        const challenge = previews.get(nonce as Hex);
        previews.delete(nonce as Hex);
        if (!challenge || challenge.expiresAt <= nowMs()) throw new HttpError(401, "invalid_challenge");
        const { scope, message } = challenge;
        if (!await verifyMessage({ address: scope.patient, message, signature: signature as Hex }).catch(() => false)) throw new HttpError(401, "invalid_signature");
        if (challenge.expiresAt <= nowMs()) throw new HttpError(401, "invalid_challenge");
        const previewId = randomId();
        let block: { blockNumber: bigint; blockHash: Hex } | undefined;
        const audit = (outcome: string) => appendFile(config.previewAuditPath!, JSON.stringify({
          previewId, patient: scope.patient, recordId: scope.recordId, outcome, time: new Date().toISOString(),
          blockNumber: block?.blockNumber.toString(), blockHash: block?.blockHash,
        }) + "\n", { mode: 0o600 });
        let outcome = "failed";
        try {
          const initial = await config.chain.checkPatient!(scope);
          const plaintext = await config.store.open(scope.recordId, initial.record.ciphertextHash);
          const current = await config.chain.checkPatient!(scope);
          if (current.record.ciphertextHash !== initial.record.ciphertextHash) throw new RecordIntegrityError("Record commitment changed");
          if (challenge.expiresAt <= nowMs()) throw new HttpError(401, "invalid_challenge");
          block = { blockNumber: current.blockNumber, blockHash: current.blockHash };
          await audit("preview_authorized");
          const final = await config.chain.checkPatient!(scope);
          if (final.record.ciphertextHash !== initial.record.ciphertextHash) throw new RecordIntegrityError("Record commitment changed");
          if (challenge.expiresAt <= nowMs()) throw new HttpError(401, "invalid_challenge");
          block = { blockNumber: final.blockNumber, blockHash: final.blockHash };
          await sendRecord(res, plaintext, previewId);
          outcome = "response_finished";
        } catch (error) {
          if (error instanceof ReadDenied) outcome = "denied";
          if (error instanceof RecordIntegrityError) outcome = "integrity_failed";
          throw error;
        } finally {
          try { await audit(outcome); } catch { console.error("Gateway could not append patient preview outcome", previewId); }
        }
        return;
      }
      const challenge = challenges.get(nonce as Hex);
      challenges.delete(nonce as Hex);
      if (!challenge || challenge.expiresAt <= nowMs()) throw new HttpError(401, "invalid_challenge");
      const { scope, message } = challenge;
      if (!await verifyMessage({ address: scope.clinician, message, signature: signature as Hex }).catch(() => false)) {
        throw new HttpError(401, "invalid_signature");
      }
      if (challenge.expiresAt <= nowMs()) throw new HttpError(401, "invalid_challenge");
      // One signing wallet per process. Avoid concurrent nonce allocation.
      if (authorizing) throw new HttpError(503, "gateway_busy");
      authorizing = true;
      let transaction: Hex | undefined;
      const accessId = randomId();
      const audit = (outcome: string) => appendFile(config.auditPath, JSON.stringify({
        accessId,
        mode: scope.mode,
        grantId: scope.grantId.toString(),
        recordId: scope.recordId,
        clinician: scope.clinician,
        transaction,
        outcome,
        time: new Date().toISOString(),
      }) + "\n", { mode: 0o600 });
      let outcome = "failed";
      try {
        const record = await config.chain.check(scope);
        await audit("authorization_requested");
        transaction = await config.chain.submit(scope, accessId);
        await config.chain.confirm(scope, accessId, record.patient, transaction);
        await audit("authorized");
        const plaintext = await config.store.open(scope.recordId, record.ciphertextHash);
        const current = await config.chain.check(scope);
        if (current.ciphertextHash !== record.ciphertextHash) throw new RecordIntegrityError("Record commitment changed");
        await sendRecord(res, plaintext, accessId);
        outcome = "response_finished";
      } catch (error) {
        if (error instanceof ReadDenied) outcome = "denied";
        if (error instanceof RecordIntegrityError) outcome = "integrity_failed";
        throw error;
      } finally {
        try {
          await audit(outcome);
        } catch {
          // An HTTP response that already finished cannot be recalled.
          console.error("Gateway could not append the delivery outcome", accessId);
        } finally {
          authorizing = false;
        }
      }
    } catch (error) {
      if (res.headersSent || res.destroyed) { res.destroy(); return; }
      if (error instanceof HttpError) return json(res, error.status, { error: error.code });
      if (error instanceof ReadDenied) return json(res, 403, { error: "read_denied" });
      if (error instanceof RecordIntegrityError) return json(res, 502, { error: "record_integrity_failed" });
      return json(res, 503, { error: "record_unavailable" });
    }
  });
}
