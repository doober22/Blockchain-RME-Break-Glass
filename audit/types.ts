export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type AuditRole = "observer" | "patient" | "clinician" | "auditor";

export interface IndexedRecord {
  recordId: string;
  patient: string;
  facilityId: string;
  ciphertextHash: string;
  categoryCode: number;
  active: boolean;
}

export interface IndexedRequest {
  requestId: string;
  patient: string;
  clinician: string;
  facilityId: string;
  recordIds: string[];
  reasonCode: number;
  createdAt: number;
  expiresAt: number;
  activatedAt: number;
  status: number;
}

export interface IndexedConsent {
  consentId: string;
  patient: string;
  clinician: string;
  recordId: string;
  categoryCode?: number;
  expiresAt: number;
  revoked: boolean;
  transactionHash: string;
  status: "active" | "revoked" | "expired";
}

export interface RequestSummary extends IndexedRequest {
  recordCategories?: Record<string, number>;
  decisionDeadline: number;
  transactionHash: string;
  effectiveStatus: "pending" | "rejected" | "active" | "closed" | "expired";
}

export interface AuditEvent {
  id: string;
  name: string;
  blockNumber: string;
  blockHash: string;
  transactionHash: string;
  logIndex: number;
  timestamp: number;
  args: Record<string, JsonValue>;
  record?: IndexedRecord;
  request?: IndexedRequest;
}

export interface IndexDomain {
  chainId: number;
  genesisHash: string;
  registry: string;
  controller: string;
  registryTransaction: string;
  controllerTransaction: string;
}

export interface AuditSnapshot {
  schemaVersion: 1;
  domain: IndexDomain;
  lastBlock: string;
  lastBlockHash: string | null;
  lastBlockTimestamp?: number;
  updatedAt: number;
  events: AuditEvent[];
}

export interface AuditReviewItem {
  requestId: string;
  patient: string;
  clinician: string;
  facilityId: string;
  recordIds: string[];
  reviewDueAt: number;
  status: "pending" | "overdue" | "reviewed";
  authorizations: number;
}

export interface LedgerSource {
  identity(): Promise<{ chainId: number; genesisHash: string }>;
  head(): Promise<{ number: bigint; hash: string }>;
  block(number: bigint): Promise<{ hash: string; timestamp: number }>;
  events(from: bigint, to: bigint): Promise<AuditEvent[]>;
}

export interface AuditReader {
  workspace(query: { role: AuditRole; account?: string; page?: number; limit?: number; search?: string }): Workspace;
}

export interface Workspace {
  domain: IndexDomain;
  status: { lastBlock: string; updatedAt: number; stale: boolean; error: string | null; chainTimestamp?: number };
  stats: { records: number; events: number; requests: number; activeRequests: number };
  records: { items: IndexedRecord[]; total: number; page: number; pages: number };
  history: { items: AuditEvent[]; total: number; page: number; pages: number };
  consents?: { items: IndexedConsent[]; total: number; page: number; pages: number };
  requests?: { items: RequestSummary[]; total: number; page: number; pages: number };
  reviews?: { items: AuditReviewItem[]; total: number; page: number; pages: number };
  notifications: { items: AuditEvent[]; total: number };
  clinicians?: { account: string; facilityId: string }[];
}
