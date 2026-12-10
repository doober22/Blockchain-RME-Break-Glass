import { createWalletClient, custom, type Abi, type Hash, type TransactionReceipt } from "viem";
import { createFrontendPublicClient, type ContractName, type Eip1193Provider } from "./integration.ts";

export type TransactionState = {
  status: "idle" | "awaiting_signature" | "submitted" | "confirmed" | "rejected" | "reverted" | "failed";
  hash?: Hash;
  account?: string;
  blockNumber?: string;
  message?: string;
};

export function createTransactionController(config: {
  provider: Eip1193Provider;
  guard: {
    guardBeforeAction(): Promise<{ account: `0x${string}` }>;
    getState(): { contracts: Record<ContractName, `0x${string}`> };
  };
  rpcUrl?: string;
  onChange(state: TransactionState): void;
  waitForReceipt?: (hash: Hash) => Promise<Pick<TransactionReceipt, "status" | "blockNumber"> & {
    transactionHash?: Hash; replaced?: boolean;
  }>;
}) {
  const reader = createFrontendPublicClient(config.rpcUrl);
  const wallet = createWalletClient({ chain: reader.chain, transport: custom(config.provider) });
  let state: TransactionState = { status: "idle" };
  let busy = false;
  const publish = (next: TransactionState) => { state = next; config.onChange({ ...state }); };
  const waitForReceipt = config.waitForReceipt ?? (async (hash: Hash) => {
    let replaced = false;
    const receipt = await reader.waitForTransactionReceipt({
      hash, timeout: 15_000,
      onReplaced: ({ reason }) => { replaced = reason !== "repriced"; },
    });
    return { ...receipt, replaced };
  });

  async function confirm() {
    if (!state.hash || state.status !== "submitted") return state;
    try {
      const receipt = await waitForReceipt(state.hash);
      publish({
        ...state, hash: receipt.transactionHash ?? state.hash,
        status: receipt.replaced ? "failed" : receipt.status === "success" ? "confirmed" : "reverted",
        blockNumber: receipt.blockNumber.toString(),
        message: receipt.replaced ? "Transaksi diganti atau dibatalkan di wallet. Periksa riwayat sebelum mencoba lagi." : undefined,
      });
    } catch {
      publish({ ...state, status: "submitted", message: "Konfirmasi belum tersedia. Periksa status kembali tanpa mengirim ulang." });
    }
    return state;
  }
  return {
    getState() { return { ...state }; },
    async send(input: {
      contract: ContractName; abi: Abi; functionName: string; args?: readonly unknown[];
      expectedAccount?: string; signal?: AbortSignal;
    }) {
      if (busy || state.status === "submitted") throw new Error("Selesaikan pemeriksaan transaksi sebelumnya terlebih dahulu.");
      busy = true;
      let account: `0x${string}` | undefined;
      try {
        const verified = await config.guard.guardBeforeAction();
        input.signal?.throwIfAborted();
        if (input.expectedAccount && input.expectedAccount.toLowerCase() !== verified.account.toLowerCase()) {
          throw new Error("Akun wallet berubah.");
        }
        account = verified.account;
        publish({ status: "awaiting_signature", account });
        const hash = await wallet.writeContract({
          address: config.guard.getState().contracts[input.contract], abi: input.abi,
          functionName: input.functionName, args: input.args ?? [], account, chain: reader.chain,
        });
        publish({ status: "submitted", hash, account });
        return await confirm();
      } catch (error) {
        let candidate: unknown = error;
        let rejected = false;
        for (let depth = 0; candidate && depth < 6; depth += 1) {
          if (typeof candidate !== "object") break;
          rejected ||= (candidate as { code?: number }).code === 4001;
          candidate = (candidate as { cause?: unknown }).cause;
        }
        publish({ status: rejected ? "rejected" : "failed", account,
          message: rejected ? "Permintaan tanda tangan dibatalkan." : "Transaksi belum dikirim. Periksa wallet dan jaringan, lalu coba kembali." });
        return state;
      } finally { busy = false; }
    },
    async refresh() {
      if (busy) return state;
      busy = true;
      try { return await confirm(); } finally { busy = false; }
    },
  };
}
