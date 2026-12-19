import { getAddress, keccak256, parseAbi, toHex, zeroAddress, zeroHash } from "viem";
import {
  createFrontendPublicClient, type Address, type Hash, type VerifiedDeployment, type WalletParticipantStatus, type createWalletGuard,
} from "./integration.ts";
import type { createTransactionController } from "./transactions.ts";
import { recordCategoryLabel } from "./record-label.ts";

const abi = parseAbi([
  "function getRecord(bytes32 recordId) view returns ((bool exists,address patient,bytes32 facilityId,bytes32 ciphertextHash,uint16 categoryCode,bool active))",
  "function grantConsent(address clinician, bytes32 recordId, uint64 expiresAt) returns (uint256)",
  "function revokeConsent(uint256 consentId)",
  "function requestEmergency(address patient, bytes32[] recordIds, bytes32 encounterId, uint16 reasonCode, bytes32 evidenceCommitment, uint64 duration) returns (uint256)",
  "function closeEmergency(uint256 requestId, uint16 closureCode)",
  "function getConsent(uint256 consentId) view returns ((bool exists,address patient,address clinician,bytes32 recordId,uint64 createdAt,uint64 expiresAt,bool revoked))",
  "function getRequest(uint256 requestId) view returns ((bool exists,address patient,address clinician,bytes32 requesterFacilityId,bytes32 encounterId,uint16 reasonCode,bytes32 evidenceCommitment,bytes32 requestHash,uint64 requestedDuration,uint64 createdAt,uint64 decisionDeadline,uint64 activatedAt,uint64 expiresAt,uint8 status,bytes32 attestationHash))",
  "function getEffectiveStatus(uint256 requestId) view returns (uint8)",
  "function getRequestRecords(uint256 requestId) view returns (bytes32[])",
  "function submitReview(uint256 requestId, uint8 verdict, bytes32 reportCommitment)",
  "function getReview(uint256 requestId) view returns ((bool exists,address reviewer,uint8 verdict,bytes32 reportCommitment,uint64 reviewedAt))",
  "function isReviewOverdue(uint256 requestId) view returns (bool)",
]);
const registryAbi = parseAbi(["function isEligible(address account, bytes32 role) view returns (bool)"]);
const clinicianRole = keccak256(toHex("CLINICIAN_ROLE"));

export type AccessAction = "grant" | "revoke" | "request" | "close" | "status" | "read" | "review" | "preview";
export type AccessRole = "observer" | "patient" | "clinician" | "auditor";
type Fields = Record<string, string>;
type Session = { profile: WalletParticipantStatus; role: AccessRole; signal: AbortSignal };
type Result = {
  message: string;
  objectId?: string;
  payload?: Uint8Array;
  request?: {
    id: string; recordIds: readonly Hash[]; canClose: boolean; canRead: boolean;
    canReview?: boolean; reviewDetails?: [string, string][];
  };
};
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const requestStatuses = ["Menunggu keputusan oracle", "Ditolak", "Aktif", "Ditutup", "Kedaluwarsa"];
const verdictLabels = ["Valid", "Dugaan penyalahgunaan"];
const date = (seconds: bigint) => new Date(Number(seconds) * 1_000).toLocaleString("id-ID", {
  dateStyle: "medium", timeStyle: "medium",
});

function address(value: string, label: string): Address {
  try {
    const parsed = getAddress(value);
    if (parsed !== zeroAddress) return parsed;
  } catch { /* The localized validation message below identifies the field. */ }
  throw new Error(`${label} harus berupa alamat wallet yang valid.`);
}

function hash(value: string, label: string): Hash {
  if (!/^0x[\da-f]{64}$/i.test(value) || same(value, zeroHash)) throw new Error(`${label} harus berupa 32 byte heksadesimal nonnol.`);
  return value.toLowerCase() as Hash;
}

function integer(value: string, label: string, max: bigint, min = 1n) {
  if (!/^\d{1,78}$/.test(value) || BigInt(value) < min || BigInt(value) > max) {
    throw new Error(`${label} harus berupa bilangan bulat dari ${min} sampai ${max}.`);
  }
  return BigInt(value);
}

const uint256 = (1n << 256n) - 1n;
const id = (value: string) => integer(value, "ID", uint256);

export function parseEmergencyHandoff(raw: string, account: string) {
  let data: Record<string, unknown>;
  try { data = JSON.parse(raw); } catch { throw new Error("Handoff harus berupa JSON dari operator fasilitas."); }
  if (!data || typeof data !== "object") throw new Error("Handoff tidak valid.");
  const clinician = address(String(data.clinician ?? ""), "Alamat tenaga medis");
  if (!same(clinician, account)) throw new Error("Handoff ditujukan untuk wallet tenaga medis lain.");
  const expires = Date.parse(String(data.validUntil ?? ""));
  if (!Number.isFinite(expires)) throw new Error("Batas waktu assessment tidak valid.");
  return { patient: address(String(data.patient ?? ""), "Alamat pasien"), recordId: hash(String(data.recordId ?? ""), "ID rekam medis"),
    encounter: hash(String(data.encounterId ?? ""), "ID encounter"), evidence: hash(String(data.evidenceCommitment ?? ""), "Komitmen bukti"), expires };
}

export function prepareReviewReport(requestId: string, reviewer: string, verdict: string, text: string) {
  const report = JSON.stringify({ schemaVersion: 1, requestId: id(requestId).toString(), reviewer: address(reviewer, "Auditor").toLowerCase(),
    verdict: Number(integer(verdict, "Hasil tinjauan", 1n, 0n)), report: text.trim() });
  if (!text.trim()) throw new Error("Isi laporan tinjauan terlebih dahulu.");
  return { report, commitment: keccak256(toHex(report)) };
}

export function createAccessActions(config: {
  guard: ReturnType<typeof createWalletGuard>;
  transactions: ReturnType<typeof createTransactionController>;
  rpcUrl: string;
  gatewayUrl: string;
}) {
  const { guard, transactions } = config;
  const client = createFrontendPublicClient(config.rpcUrl);
  const contract = "MedicalAccessController";
  const target = { address: guard.getState().contracts[contract], abi };

  async function verify(session: Session, action: AccessAction) {
    const current = await guard.inspect();
    session.signal.throwIfAborted();
    if (!same(current.account, session.profile.account)) throw new Error("Akun wallet berubah. Buka kembali aksi.");
    if ((action === "grant" || action === "preview") && (session.role !== "patient" || !current.participant.eligibleRoles.includes("PATIENT_ROLE"))) {
      throw new Error("Aksi ini memerlukan kredensial pasien yang aktif.");
    }
    if ((action === "request" || action === "read")
      && (session.role !== "clinician" || !current.participant.eligibleRoles.includes("CLINICIAN_ROLE"))) {
      throw new Error("Aksi ini memerlukan kredensial tenaga medis yang aktif.");
    }
    if ((action === "review" || session.role === "auditor")
      && (session.role !== "auditor" || !current.participant.eligibleRoles.includes("AUDITOR_ROLE"))) {
      throw new Error("Aksi ini memerlukan kredensial auditor yang aktif.");
    }
    return current;
  }

  async function ownedRecord(recordId: Hash, account: Address, verified: VerifiedDeployment) {
    const record = await client.readContract({ ...target, blockNumber: verified.blockNumber, functionName: "getRecord", args: [recordId] });
    if (!record.exists || !record.active || !same(record.patient, account)) throw new Error("Rekam medis aktif tidak ditemukan untuk pasien ini.");
    return record;
  }

  async function resolveGrant(fields: Fields, account: Address, verified: VerifiedDeployment) {
    const clinician = address(fields.clinician, "Alamat tenaga medis");
    const recordId = hash(fields.recordId, "ID rekam medis");
    const expires = Date.parse(fields.expiresAt);
    if (!Number.isFinite(expires) || expires <= Number(verified.blockTimestamp) * 1_000) throw new Error("Waktu berakhir harus setelah waktu blok terbaru.");
    const [record, eligible] = await Promise.all([
      ownedRecord(recordId, account, verified),
      client.readContract({ address: guard.getState().contracts.ParticipantRegistry, abi: registryAbi,
        functionName: "isEligible", args: [clinician, clinicianRole], blockNumber: verified.blockNumber }),
    ]);
    if (!eligible) throw new Error("Tenaga medis tidak memiliki kredensial aktif.");
    return { clinician, recordId, expiresAt: BigInt(Math.floor(expires / 1_000)), title: recordCategoryLabel(record.categoryCode) };
  }

  async function prepareGrant(fields: Fields, session: Session) {
    const { account, verified } = await verify(session, "grant");
    const result = await resolveGrant(fields, account, verified);
    session.signal.throwIfAborted();
    return result;
  }

  async function submit(
    action: AccessAction, fields: Fields, session: Session,
    onProgress: (message: string) => void,
  ): Promise<Result> {
    const { account, verified } = await verify(session, action);
    const atHead = { ...target, blockNumber: verified.blockNumber };
    const send = async (functionName: string, args: readonly unknown[], success: string) => {
      const state = await transactions.send({ contract, abi, functionName, args, expectedAccount: account, signal: session.signal });
      const message = state.status === "confirmed" ? `${success}${state.objectId ? ` ID: #${state.objectId}.` : ""}${state.blockNumber ? ` Blok ${state.blockNumber}.` : ""}${state.hash ? ` Transaksi ${state.hash}.` : ""}` : state.message
        ?? "Transaksi dibatalkan oleh kontrak. Periksa status dan parameter sebelum mencoba lagi.";
      return { message, objectId: state.objectId };
    };

    switch (action) {
      case "grant": {
        const reviewed = await resolveGrant(fields, account, verified);
        return send("grantConsent", [reviewed.clinician, reviewed.recordId, reviewed.expiresAt],
          `Izin baca terkonfirmasi untuk ${reviewed.title}. ID izin akan muncul di riwayat setelah sinkronisasi.`);
      }
      case "preview": {
        const recordId = hash(fields.recordId, "ID rekam medis");
        const record = await ownedRecord(recordId, account, verified);
        const signal = AbortSignal.any([session.signal, AbortSignal.timeout(60_000)]);
        onProgress("Setujui tanda tangan wallet untuk memverifikasi kepemilikan rekam medis.");
        const result = await guard.signGatewayRead({ gatewayOrigin: config.gatewayUrl, recordId, patientPreview: true, expectedAccount: account, signal });
        signal.throwIfAborted();
        return { message: `${recordCategoryLabel(record.categoryCode)} · Pratinjau pasien terverifikasi · ID pratinjau ${result.accessId}`, payload: result.payload };
      }
      case "revoke": {
        const consentId = id(fields.id);
        const consent = await client.readContract({ ...atHead, functionName: "getConsent", args: [consentId] });
        if (!consent.exists || !same(consent.patient, account)) throw new Error("Izin tidak ditemukan untuk pasien ini.");
        if (consent.revoked) throw new Error("Izin sudah dicabut.");
        return send("revokeConsent", [consentId], "Pencabutan izin terkonfirmasi.");
      }
      case "request": {
        const patient = address(fields.patient, "Alamat pasien");
        const scope = fields.recordIds.split(/[\s,]+/).filter(Boolean).map((value) => hash(value, "ID rekam medis"));
        if (scope.length < 1 || scope.length > 20 || new Set(scope).size !== scope.length) {
          throw new Error("Masukkan 1–20 ID rekam medis yang berbeda.");
        }
        const encounter = hash(fields.encounter, "ID encounter");
        const evidence = hash(fields.evidence, "Komitmen bukti");
        if (fields.handoff) {
          const handoff = parseEmergencyHandoff(fields.handoff, account);
          if (handoff.expires <= Number(verified.blockTimestamp) * 1_000) throw new Error("Assessment fasilitas kedaluwarsa. Minta handoff baru.");
          if (!same(patient, handoff.patient) || scope.length !== 1 || scope[0] !== handoff.recordId || encounter !== handoff.encounter || evidence !== handoff.evidence) {
            throw new Error("Field permintaan tidak sesuai handoff fasilitas.");
          }
        }
        const reason = integer(fields.reason, "Kode alasan", 65_535n);
        const duration = integer(fields.duration, "Durasi detik", 900n);
        return send("requestEmergency", [patient, scope.sort(), encounter, Number(reason), evidence, duration],
          "Permintaan terkonfirmasi dan menunggu keputusan oracle. ID permintaan akan muncul di riwayat.");
      }
      case "close":
      case "review":
      case "status": {
        const requestId = id(fields.id);
        const args = [requestId] as const;
        const request = await client.readContract({ ...atHead, functionName: "getRequest", args });
        const auditor = session.role === "auditor";
        if (!request.exists || (!auditor && !same(request.patient, account) && !same(request.clinician, account))) {
          throw new Error("Permintaan tidak ditemukan untuk wallet ini.");
        }
        if (action === "close") {
          if (request.status !== 2) throw new Error("Akses darurat belum aktif atau sudah ditutup.");
          const reason = integer(fields.reason, "Kode penutupan", 65_534n, 0n);
          return send("closeEmergency", [requestId, Number(reason)], "Penutupan akses darurat terkonfirmasi.");
        }
        const activated = request.status === 2 || request.status === 3;
        const isRequester = same(request.clinician, account);
        const review = auditor ? await client.readContract({ ...atHead, functionName: "getReview", args }) : undefined;
        if (action === "review") {
          if (isRequester) throw new Error("Auditor tidak dapat meninjau permintaannya sendiri.");
          if (!activated) throw new Error("Permintaan belum pernah diaktifkan.");
          if (review?.exists) throw new Error("Tinjauan untuk permintaan ini sudah tercatat.");
          const verdict = integer(fields.verdict, "Hasil tinjauan", 1n, 0n);
          const commitment = hash(fields.commitment, "Komitmen laporan");
          if (fields.report && prepareReviewReport(fields.id, account, fields.verdict, fields.report).commitment !== commitment) {
            throw new Error("Komitmen tidak sesuai laporan. Buat ulang komitmen.");
          }
          const success = verdict === 1n && request.status === 2
            ? "Dugaan penyalahgunaan terkonfirmasi. Kontrak menutup grant yang masih aktif."
            : "Tinjauan terkonfirmasi. Periksa status untuk melihat hasil yang tercatat.";
          return send("submitReview", [requestId, Number(verdict), commitment], success);
        }
        const [status, recordIds] = await Promise.all([
          client.readContract({ ...atHead, functionName: "getEffectiveStatus", args }),
          client.readContract({ ...atHead, functionName: "getRequestRecords", args }),
        ]);
        const time = status === 0 ? ` · Batas keputusan ${date(request.decisionDeadline)}`
          : status === 2 ? ` · Berlaku hingga ${date(request.expiresAt)}` : "";
        let reviewDetails: [string, string][] | undefined;
        if (auditor) {
          const overdue = activated && !review?.exists
            && await client.readContract({ ...atHead, functionName: "isReviewOverdue", args });
          const due = request.activatedAt + 86_400n;
          reviewDetails = [
            ["Pasien", request.patient], ["Tenaga medis pemohon", request.clinician],
            ["Fasilitas pemohon", request.requesterFacilityId],
            ["Komitmen bukti", request.evidenceCommitment], ["Hash atestasi oracle", request.attestationHash],
            ["Tinjauan", review?.exists ? verdictLabels[review.verdict] ?? "Hasil tidak dikenal"
              : !activated ? "Belum memenuhi syarat" : overdue ? "Terlambat" : "Belum ditinjau"],
          ];
          if (activated) reviewDetails.push(["Target tinjauan", date(due)]);
          if (review?.exists) reviewDetails.push(
            ["Auditor", review.reviewer], ["Komitmen laporan", review.reportCommitment],
            ["Waktu tinjauan", `${date(review.reviewedAt)}${review.reviewedAt >= due ? " · Terlambat" : ""}`],
          );
        }
        return {
          message: `Permintaan #${requestId} · ${requestStatuses[status] ?? "Status tidak dikenal"}${time}`,
          request: {
            id: fields.id, recordIds, canClose: !auditor && request.status === 2,
            canRead: status === 2 && session.role === "clinician" && same(request.clinician, account),
            canReview: auditor && activated && !isRequester && !review?.exists,
            reviewDetails,
          },
        };
      }
      case "read": {
        const recordId = hash(fields.recordId, "ID rekam medis");
        const grantId = id(fields.id);
        if (fields.mode !== "0" && fields.mode !== "1") throw new Error("Pilih jenis akses.");
        const signal = AbortSignal.any([session.signal, AbortSignal.timeout(60_000)]);
        onProgress("Setujui tanda tangan di wallet saat diminta. Gateway akan memeriksa izin baca.");
        const result = await guard.signGatewayRead({
          gatewayOrigin: config.gatewayUrl, recordId, mode: fields.mode === "0" ? 0 : 1,
          grantId, expectedAccount: account, signal,
        });
        signal.throwIfAborted();
        return { message: `Rekam medis diterima · ID akses ${result.accessId}`, payload: result.payload };
      }
    }
  }
  return { submit, prepareGrant };
}
