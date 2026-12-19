import { createWalletClient, custom, decodeEventLog, parseAbi, type Abi, type Hash, type TransactionReceipt } from "viem";
import { createFrontendPublicClient, type ContractName, type Eip1193Provider } from "./integration.ts";

export type TransactionState = {
  status: "idle" | "awaiting_signature" | "submitted" | "confirmed" | "rejected" | "reverted" | "failed";
  hash?: Hash;
  account?: string;
  blockNumber?: string;
  message?: string;
  action?: string;
  objectId?: string;
};

const creationEvents = parseAbi([
  "event ConsentGranted(uint256 indexed consentId,address indexed patient,address indexed clinician,bytes32 recordId,uint64 expiresAt)",
  "event EmergencyRequested(uint256 indexed requestId,address indexed patient,address indexed clinician,bytes32 facilityId,bytes32 requestHash,uint64 deadline)",
]);

export function createTransactionController(config: {
  provider: Eip1193Provider;
  guard: {
    guardBeforeAction(): Promise<{ account: `0x${string}` }>;
    getState(): { contracts: Record<ContractName, `0x${string}`> };
  };
  rpcUrl?: string;
  onChange(state: TransactionState): void;
  waitForReceipt?: (hash: Hash) => Promise<Pick<TransactionReceipt, "status" | "blockNumber"> & {
    transactionHash?: Hash; replaced?: boolean; logs?: TransactionReceipt["logs"];
  }>;
}) {
  const reader = createFrontendPublicClient(config.rpcUrl);
  const wallet = createWalletClient({ chain: reader.chain, transport: custom(config.provider) });
  const states = new Map<string, TransactionState>();
  let selectedAccount: string | undefined;
  const getState = (account = selectedAccount): TransactionState => ({ ...((account ? states.get(account.toLowerCase()) : undefined) ?? { status: "idle" }) });
  let busy = false;
  const publish = (next: TransactionState) => {
    if (next.account) states.set(next.account.toLowerCase(), next);
    if (next.account?.toLowerCase() === selectedAccount?.toLowerCase()) config.onChange({ ...next });
  };
  const waitForReceipt = config.waitForReceipt ?? (async (hash: Hash) => {
    let replaced = false;
    const receipt = await reader.waitForTransactionReceipt({
      hash, timeout: 15_000,
      onReplaced: ({ reason }) => { replaced = reason !== "repriced"; },
    });
    return { ...receipt, replaced };
  });

  async function confirm(account: string) {
    const state = getState(account);
    if (!state.hash || state.status !== "submitted") return state;
    try {
      const receipt = await waitForReceipt(state.hash);
      let objectId: string | undefined;
      if (!receipt.replaced && receipt.status === "success" && ["grantConsent", "requestEmergency"].includes(state.action ?? "")) {
        for (const log of receipt.logs ?? []) {
          if (log.address.toLowerCase() !== config.guard.getState().contracts.MedicalAccessController.toLowerCase()) continue;
          try {
            const decoded = decodeEventLog({ abi: creationEvents, data: log.data, topics: log.topics });
            if (state.action === "grantConsent" && decoded.eventName === "ConsentGranted" && decoded.args.patient.toLowerCase() === account.toLowerCase()) objectId = decoded.args.consentId.toString();
            if (state.action === "requestEmergency" && decoded.eventName === "EmergencyRequested" && decoded.args.clinician.toLowerCase() === account.toLowerCase()) objectId = decoded.args.requestId.toString();
          } catch { /* Other contract events do not identify the requested object. */ }
        }
      }
      publish({
        ...state, hash: receipt.transactionHash ?? state.hash,
        status: receipt.replaced ? "failed" : receipt.status === "success" ? "confirmed" : "reverted",
        blockNumber: receipt.blockNumber.toString(),
        objectId,
        message: receipt.replaced ? "Transaksi diganti atau dibatalkan di wallet. Periksa riwayat sebelum mencoba lagi." : undefined,
      });
    } catch {
      publish({ ...state, status: "submitted", message: "Konfirmasi belum tersedia. Periksa status kembali tanpa mengirim ulang." });
    }
    return getState(account);
  }
  return {
    getState,
    setAccount(account?: string) { selectedAccount = account; config.onChange(getState()); },
    async send(input: {
      contract: ContractName; abi: Abi; functionName: string; args?: readonly unknown[];
      expectedAccount?: string; signal?: AbortSignal;
    }) {
      if (busy || getState(input.expectedAccount).status === "submitted") throw new Error("Selesaikan pemeriksaan transaksi sebelumnya terlebih dahulu.");
      busy = true;
      let account: `0x${string}` | undefined;
      try {
        const verified = await config.guard.guardBeforeAction();
        input.signal?.throwIfAborted();
        if (input.expectedAccount && input.expectedAccount.toLowerCase() !== verified.account.toLowerCase()) {
          throw new Error("Akun wallet berubah.");
        }
        account = verified.account;
        if (getState(account).status === "submitted") throw new Error("Selesaikan pemeriksaan transaksi sebelumnya terlebih dahulu.");
        if (!selectedAccount) selectedAccount = account;
        publish({ status: "awaiting_signature", account, action: input.functionName });
        const hash = await wallet.writeContract({
          address: config.guard.getState().contracts[input.contract], abi: input.abi,
          functionName: input.functionName, args: input.args ?? [], account, chain: reader.chain,
        });
        publish({ status: "submitted", hash, account, action: input.functionName });
        return await confirm(account);
      } catch (error) {
        let candidate: unknown = error;
        let rejected = false;
        for (let depth = 0; candidate && depth < 6; depth += 1) {
          if (typeof candidate !== "object") break;
          rejected ||= (candidate as { code?: number }).code === 4001;
          candidate = (candidate as { cause?: unknown }).cause;
        }
        const failed: TransactionState = { status: rejected ? "rejected" : "failed", account,
          message: rejected ? "Permintaan tanda tangan dibatalkan." : "Transaksi belum dikirim. Periksa wallet dan jaringan, lalu coba kembali." };
        if (account && getState(account).status === "submitted") return getState(account);
        publish(failed);
        return failed;
      } finally { busy = false; }
    },
    async refresh() {
      if (busy || !selectedAccount) return getState();
      busy = true;
      try { return await confirm(selectedAccount); } finally { busy = false; }
    },
  };
}
