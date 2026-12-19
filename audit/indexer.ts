import { mkdir, open, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { keccak256, toHex } from "viem";
import type { DeploymentManifest } from "../frontend/integration.ts";
import { recordCategoryLabel } from "../frontend/record-label.ts";
import type { AuditEvent, AuditReviewItem, AuditRole, AuditSnapshot, IndexDomain, IndexedRecord, IndexedConsent, RequestSummary, LedgerSource, Workspace } from "./types.ts";

const reviewTargetSeconds = 24 * 60 * 60;
const clinicianRole = keccak256(toHex("CLINICIAN_ROLE"));

export function indexDomain(manifest: DeploymentManifest): IndexDomain {
  return {
    chainId: manifest.chainId, genesisHash: manifest.genesisHash.toLowerCase(),
    registry: manifest.contracts.ParticipantRegistry.toLowerCase(), controller: manifest.contracts.MedicalAccessController.toLowerCase(),
    registryTransaction: manifest.deploymentTransactions.ParticipantRegistry.toLowerCase(),
    controllerTransaction: manifest.deploymentTransactions.MedicalAccessController.toLowerCase(),
  };
}

function validEvent(event: AuditEvent) {
  return event && typeof event.name === "string" && /^(?:0|[1-9]\d*)$/.test(event.blockNumber)
    && /^0x[0-9a-f]{64}$/.test(event.blockHash) && /^0x[0-9a-f]{64}$/.test(event.transactionHash)
    && Number.isSafeInteger(event.logIndex) && event.logIndex >= 0
    && Number.isSafeInteger(event.timestamp) && event.timestamp >= 0
    && event.id === `${event.transactionHash}:${event.logIndex}`
    && event.args !== null && typeof event.args === "object" && !Array.isArray(event.args);
}

function project(snapshot: AuditSnapshot) {
  const records = new Map<string, IndexedRecord>();
  const requests = new Map<string, RequestSummary>();
  const consents = new Map<string, IndexedConsent>();
  const timestamp = snapshot.lastBlockTimestamp ?? 0;
  const participants = new Map<string, { facilityId: string; active: boolean; validUntil: number }>();
  const clinicianAccounts = new Set<string>();
  const facilities = new Map<string, boolean>();
  for (const event of snapshot.events) {
    if (event.name === "FacilityRegistered" || event.name === "FacilityStatusChanged") facilities.set(String(event.args.facilityId), event.name === "FacilityRegistered" || event.args.active === true);
    if (event.name === "ParticipantRegistered" || event.name === "ParticipantUpdated") {
      participants.set(String(event.args.account), { facilityId: String(event.args.facilityId), active: event.name === "ParticipantRegistered" || event.args.active === true, validUntil: Number(event.args.validUntil) });
    }
    if ((event.name === "ParticipantRegistered" || event.name === "RoleGranted") && event.args.role === clinicianRole) clinicianAccounts.add(String(event.args.account));
    if (event.name === "RoleRevoked" && event.args.role === clinicianRole) clinicianAccounts.delete(String(event.args.account));
    if (event.record) records.set(event.record.recordId, { ...event.record });
    if (event.name === "RecordDeactivated") {
      const record = records.get(String(event.args.recordId));
      if (record) record.active = false;
    }
    if (event.request) requests.set(event.request.requestId, { ...event.request,
      decisionDeadline: Number(event.args.deadline ?? event.request.createdAt + 120),
      transactionHash: event.transactionHash, effectiveStatus: "pending" });
    const request = requests.get(String(event.args.requestId));
    if (request && event.name === "EmergencyResolved") {
      request.status = event.args.approved === true ? 2 : 1;
      request.activatedAt = Number(event.args.activatedAt);
      request.expiresAt = Number(event.args.expiresAt);
    }
    if (request && event.name === "EmergencyClosed") request.status = 3;
    if (event.name === "ConsentGranted") consents.set(String(event.args.consentId), {
      patient: String(event.args.patient), clinician: String(event.args.clinician), recordId: String(event.args.recordId),
      consentId: String(event.args.consentId), expiresAt: Number(event.args.expiresAt), revoked: false,
      transactionHash: event.transactionHash, status: "active",
    });
    if (event.name === "ConsentRevoked") {
      const consent = consents.get(String(event.args.consentId));
      if (consent) consent.revoked = true;
    }
  }
  for (const consent of consents.values()) {
    consent.status = consent.revoked ? "revoked" : consent.expiresAt <= timestamp ? "expired" : "active";
    consent.categoryCode = records.get(consent.recordId)?.categoryCode;
  }
  for (const request of requests.values()) {
    request.recordCategories = Object.fromEntries(request.recordIds.flatMap((id) => {
      const record = records.get(id);
      return record ? [[id, record.categoryCode]] : [];
    }));
    request.effectiveStatus = request.status === 1 ? "rejected" : request.status === 3 ? "closed"
      : request.status === 2 ? (request.expiresAt <= timestamp ? "expired" : "active")
      : request.decisionDeadline <= timestamp ? "expired" : "pending";
  }
  const clinicians = [...clinicianAccounts].flatMap((account) => {
    const participant = participants.get(account);
    if (!participant?.active || participant.validUntil <= timestamp || !facilities.get(participant.facilityId)) return [];
    return [{ account, facilityId: participant.facilityId }];
  });
  return { records, requests, consents, clinicians };
}

export async function createAuditIndexer(config: {
  manifest: DeploymentManifest; source: LedgerSource; statePath: string; now?: () => number; batchSize?: bigint;
}) {
  const domain = indexDomain(config.manifest);
  const now = config.now ?? Date.now;
  const batchSize = config.batchSize ?? 500n;
  if (batchSize < 1n || batchSize > 5_000n) throw new Error("Invalid audit batch size");
  await mkdir(dirname(config.statePath), { recursive: true });
  const lockPath = `${config.statePath}.lock`;
  const lock = await open(lockPath, "wx", 0o600).catch(() => {
    throw new Error("Audit index is locked; stop the existing frontend before opening it again");
  });
  let snapshot: AuditSnapshot = { schemaVersion: 1, domain, lastBlock: "-1", lastBlockHash: null, updatedAt: 0, events: [] };
  try {
    const raw = JSON.parse(await readFile(config.statePath, "utf8")) as AuditSnapshot;
    if (raw.schemaVersion !== 1 || JSON.stringify(raw.domain) !== JSON.stringify(domain)
      || !/^(?:-1|\d+)$/.test(raw.lastBlock) || !Array.isArray(raw.events)
      || !Number.isSafeInteger(raw.updatedAt) || raw.updatedAt < 0
      || (raw.lastBlockTimestamp !== undefined && (!Number.isSafeInteger(raw.lastBlockTimestamp) || raw.lastBlockTimestamp < 0))
      || (raw.lastBlock !== "-1" && !/^0x[0-9a-f]{64}$/.test(raw.lastBlockHash ?? ""))
      || raw.events.some((event) => !validEvent(event) || BigInt(event.blockNumber) > BigInt(raw.lastBlock))
      || new Set(raw.events.map((event) => event.id)).size !== raw.events.length) {
      throw new Error("Audit checkpoint does not match this deployment or is corrupt");
    }
    snapshot = raw;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      await lock.close();
      await unlink(lockPath);
      throw error;
    }
  }
  let lastError: string | null = null;
  let closed = false;
  let queue: Promise<void> = Promise.resolve();
  let closing: Promise<void> | undefined;

  async function syncOnce() {
    if (closed) return;
    try {
      const identity = await config.source.identity();
      if (identity.chainId !== domain.chainId || identity.genesisHash.toLowerCase() !== domain.genesisHash) {
        throw new Error("Audit RPC identity changed");
      }
      const head = await config.source.head();
      const last = BigInt(snapshot.lastBlock);
      if (head.number < last) throw new Error("Audit checkpoint is ahead of the chain; inspect local index state");
      if (last >= 0n) {
        const checkpoint = await config.source.block(last);
        if (checkpoint.hash.toLowerCase() !== snapshot.lastBlockHash) {
          throw new Error("Audit checkpoint block hash changed; inspect local index state");
        }
        snapshot.lastBlockTimestamp = checkpoint.timestamp;
      }
      for (let from = last + 1n; from <= head.number; from += batchSize) {
        const to = from + batchSize - 1n < head.number ? from + batchSize - 1n : head.number;
        const events = await config.source.events(from, to);
        const seen = new Map(snapshot.events.map((event) => [event.id, event]));
        for (const event of events) {
          if (!validEvent(event) || BigInt(event.blockNumber) < from || BigInt(event.blockNumber) > to
            || event.id !== `${event.transactionHash}:${event.logIndex}` || !Number.isSafeInteger(event.logIndex) || event.logIndex < 0) {
            throw new Error("Invalid event range or identity in audit scan");
          }
          const previous = seen.get(event.id);
          if (previous && JSON.stringify(previous) !== JSON.stringify(event)) throw new Error("Conflicting duplicate audit event");
          if (!previous) seen.set(event.id, event);
        }
        const end = await config.source.block(to);
        if (to === head.number && end.hash.toLowerCase() !== head.hash.toLowerCase()) throw new Error("Audit head changed during synchronization");
        const next: AuditSnapshot = {
          schemaVersion: 1, domain, lastBlock: to.toString(), lastBlockHash: end.hash.toLowerCase(),
          lastBlockTimestamp: end.timestamp, updatedAt: now(),
          events: [...seen.values()].sort((a, b) => BigInt(a.blockNumber) === BigInt(b.blockNumber)
            ? a.logIndex - b.logIndex : BigInt(a.blockNumber) < BigInt(b.blockNumber) ? -1 : 1),
        };
        await writeFile(`${config.statePath}.tmp`, JSON.stringify(next), { mode: 0o600 });
        await rename(`${config.statePath}.tmp`, config.statePath);
        snapshot = next;
      }
      snapshot.updatedAt = now();
      lastError = null;
    } catch (error) {
      lastError = error instanceof Error && error.message.startsWith("Audit ") ? error.message : "Audit synchronization unavailable";
      throw error;
    }
  }

  return {
    sync() {
      const run = queue.then(syncOnce);
      queue = run.catch(() => {});
      return run;
    },
    workspace(query: { role: AuditRole; account?: string; page?: number; limit?: number; search?: string }): Workspace {
      const account = query.account?.toLowerCase();
      const { records, requests, consents, clinicians } = project(snapshot);
      const related = (event: AuditEvent) => {
        if (query.role === "observer") return true;
        const request = requests.get(String(event.args.requestId ?? (event.args.mode === 1 ? event.args.grantId : "")));
        if (query.role === "auditor") return Boolean(request || event.name.startsWith("Emergency"));
        const roleField = query.role === "patient" ? "patient" : "clinician";
        return event.args[roleField] === account || request?.[roleField] === account || event.args.account === account;
      };
      const history = snapshot.events.filter(related).reverse();
      const scopedRequests = [...requests.values()].filter((request) => query.role === "observer" || query.role === "auditor"
        || request[query.role === "patient" ? "patient" : "clinician"] === account);
      const relatedIds = new Set(scopedRequests.flatMap((request) => request.recordIds));
      const scopedConsents = [...consents.values()].filter((consent) => query.role === "observer"
        || (query.role === "patient" && consent.patient === account) || (query.role === "clinician" && consent.clinician === account));
      if (query.role === "clinician") {
        for (const consent of consents.values()) if (consent.clinician === account) relatedIds.add(consent.recordId);
      }
      const catalogue = [...records.values()].filter((record) => query.role === "observer" ||
        (query.role === "patient" ? record.patient === account : relatedIds.has(record.recordId))).reverse();
      const search = (query.search ?? "").toLowerCase();
      const limit = query.limit ?? 12;
      const page = query.page ?? 1;
      const paginate = <T>(items: T[], label: (item: T) => string = () => "") => {
        const filtered = search ? items.filter((item) => `${JSON.stringify(item)} ${label(item)}`.toLowerCase().includes(search)) : items;
        return { items: filtered.slice((page - 1) * limit, page * limit), total: filtered.length, page,
          pages: Math.max(1, Math.ceil(filtered.length / limit)) };
      };
      const notifications = query.role === "observer" ? [] : history.filter((event) => event.name.startsWith("Emergency")
        || (event.name === "AccessAuthorized" && event.args.mode === 1));
      let reviews: Workspace["reviews"];
      if (query.role === "auditor") {
        const reviewed = new Set<string>();
        const authorizations = new Map<string, number>();
        for (const event of history) {
          if (event.name === "EmergencyReviewed") reviewed.add(String(event.args.requestId));
          if (event.name === "AccessAuthorized" && event.args.mode === 1) {
            const id = String(event.args.grantId);
            authorizations.set(id, (authorizations.get(id) ?? 0) + 1);
          }
        }
        const priority = { overdue: 0, pending: 1, reviewed: 2 };
        const items = scopedRequests.filter((request) => request.status === 2 || request.status === 3)
          .map(({ requestId, patient, clinician, facilityId, recordIds, activatedAt }): AuditReviewItem => {
            const reviewDueAt = activatedAt + reviewTargetSeconds;
            return {
              requestId, patient, clinician, facilityId, recordIds, reviewDueAt, authorizations: authorizations.get(requestId) ?? 0,
              status: reviewed.has(requestId) ? "reviewed" : (snapshot.lastBlockTimestamp ?? 0) >= reviewDueAt ? "overdue" : "pending",
            };
          })
          .sort((a, b) => priority[a.status] - priority[b.status] || a.reviewDueAt - b.reviewDueAt);
        reviews = paginate(items);
      }
      return {
        domain,
        status: { lastBlock: snapshot.lastBlock, updatedAt: snapshot.updatedAt, chainTimestamp: snapshot.lastBlockTimestamp,
          stale: lastError !== null || snapshot.updatedAt === 0 || now() - snapshot.updatedAt > 15_000, error: lastError },
        stats: { records: catalogue.length, events: history.length, requests: scopedRequests.length,
          activeRequests: scopedRequests.filter((request) => request.effectiveStatus === "active").length },
        records: paginate(catalogue, (item) => recordCategoryLabel(item.categoryCode)), history: paginate(history),
        consents: paginate(scopedConsents.reverse(), (item) => recordCategoryLabel(item.categoryCode)),
        requests: paginate([...scopedRequests].reverse(), (item) => Object.values(item.recordCategories ?? {}).map(recordCategoryLabel).join(" ")),
        clinicians: query.role === "patient" ? clinicians : [],
        ...(reviews && { reviews }),
        notifications: { items: notifications.slice(0, 100), total: notifications.length },
      };
    },
    close() {
      if (closing) return closing;
      closed = true;
      closing = (async () => { await queue; await lock.close(); await unlink(lockPath); })();
      return closing;
    },
  };
}
