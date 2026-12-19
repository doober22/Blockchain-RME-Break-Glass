import { createFrontendPublicClient, createWalletGuard, parseDeploymentManifest, parseVerificationArtifacts, switchBesuNetwork, type Eip1193Provider } from "./integration.ts";
import { formatEther } from "viem";
import { createWorkspaceView, shortId } from "./workspace.ts";
import { createTransactionController } from "./transactions.ts";
import { createAccessActions } from "./access.ts";
import { createAccessView } from "./access-view.ts";

export async function mountWalletPage(config: {
  document: Document;
  provider?: Eip1193Provider;
  fetchImpl: typeof fetch;
  storage?: Pick<Storage, "getItem" | "setItem">;
}) {
  const { document, provider, fetchImpl } = config;
  const element = (id: string) => {
    const node = document.getElementById(id);
    if (!node) throw new Error(`Missing page element: ${id}`);
    return node;
  };
  const connectButton = element("connect-wallet") as HTMLButtonElement;
  const blocked = element("network-blocked");
  const verified = element("network-ok");
  const walletMenu = element("wallet-menu") as HTMLDetailsElement;
  const switchButton = element("switch-network") as HTMLButtonElement;
  let access: ReturnType<typeof createAccessView> | undefined;
  const workspace = createWorkspaceView({
    document, fetchImpl, storage: config.storage,
    onProfile: (profile, role) => access?.setProfile(profile, role),
    onAccess: (action, fields) => access?.open(action, fields),
    onSuggestions: (records, clinicians) => access?.setSuggestions(records, clinicians),
  });
  let disposed = false;
  let teardown = () => workspace.destroy();
  const dispose = () => { disposed = true; teardown(); };
  document.defaultView?.addEventListener("pagehide", dispose, { once: true });
  const friendlyError = (error: unknown) => {
    const message = error instanceof Error ? error.message : "";
    if ((error as { code?: number } | undefined)?.code === 4001) return "Permintaan wallet dibatalkan. Pilih Hubungkan wallet untuk mencoba lagi.";
    if (/Expected Besu chain ID/.test(message)) return "Jaringan wallet tidak sesuai. Pilih Besu Lokal (1337), lalu hubungkan kembali.";
    if (/wallet_disconnected/.test(message)) return "Wallet terputus. Hubungkan kembali untuk membuka ruang kerja pribadi.";
    if (/Wallet changed/.test(message)) return "Wallet berubah saat verifikasi. Hubungkan kembali akun yang ingin digunakan.";
    if (/bytecode|compiled artifact|registry reference|genesis hash|deployment receipt does not match|deployment transaction does not match/i.test(message)
      && !/HTTP request failed|failed to fetch|networkerror|timed? ?out/i.test(message)) {
      return "Identitas kontrak tidak sesuai deployment. Periksa build, manifest, dan jaringan Besu.";
    }
    if (/HTTP|RPC|fetch|unavailable|networkerror|timeout|timed out|took too long/i.test(message)) {
      return "Koneksi Besu belum tersedia. Periksa jaringan lokal, lalu hubungkan kembali.";
    }
    return message || "Verifikasi gagal. Periksa koneksi wallet dan Besu.";
  };
  const showBlocked = (reason: string) => {
    blocked.style.display = "block";
    blocked.hidden = false;
    blocked.textContent = reason;
    verified.style.display = "none";
    verified.hidden = true;
    switchButton.hidden = !/Jaringan wallet tidak sesuai|Identitas kontrak tidak sesuai/.test(reason);
  };
  const clearWallet = () => {
    for (const id of ["wallet-account", "wallet-chain", "wallet-roles", "wallet-credential", "wallet-balance"]) element(id).textContent = "—";
    walletMenu.hidden = true;
    walletMenu.open = false;
    connectButton.hidden = false;
    element("transaction-status").hidden = true;
  };
  connectButton.disabled = true;
  showBlocked("Memuat konfigurasi dan kontrak...");

  try {
    async function publicJson(path: string) {
      const response = await fetchImpl(path, { cache: "no-store" });
      if (!response.ok) throw new Error(`Public asset unavailable: ${path}`);
      return response.json();
    }
    const [settings, rawManifest, rawArtifacts] = await Promise.all([
      publicJson("/frontend-config.json"), publicJson("/deployments/1337.json"), publicJson("/verification/contracts.json"),
    ]);
    if (disposed) return undefined;
    const manifest = parseDeploymentManifest(rawManifest);
    const artifacts = parseVerificationArtifacts(rawArtifacts);
    if (typeof settings.rpcUrl !== "string" || typeof settings.gatewayUrl !== "string") throw new Error("Invalid frontend configuration");
    element("rpc-url").textContent = settings.rpcUrl;
    element("gateway-url").textContent = settings.gatewayUrl;
    element("genesis-hash").textContent = manifest.genesisHash;
    element("registry-address").textContent = manifest.contracts.ParticipantRegistry;
    element("controller-address").textContent = manifest.contracts.MedicalAccessController;
    if (!provider) {
      element("install-wallet").hidden = false;
      element("retry-wallet").hidden = false;
      element("retry-wallet").addEventListener("click", () => document.defaultView?.location.reload());
      throw new Error("MetaMask tidak terdeteksi di browser.");
    }

    const guard = createWalletGuard({ provider, manifest, artifacts, rpcUrl: settings.rpcUrl, fetchImpl });
    const transactions = createTransactionController({ provider, guard, rpcUrl: settings.rpcUrl, onChange(state) {
      access?.onTransaction();
      if (state.status === "confirmed") workspace.refresh();
      const toast = element("transaction-status");
      if (state.account && element("wallet-account").textContent !== state.account) { toast.hidden = true; return; }
      toast.hidden = state.status === "idle";
      const messages = {
        idle: "", awaiting_signature: "Menunggu tanda tangan wallet…", submitted: "Transaksi dikirim. Menunggu konfirmasi…",
        confirmed: "Transaksi terkonfirmasi.", rejected: "Permintaan tanda tangan dibatalkan.",
        reverted: "Transaksi gagal dieksekusi oleh kontrak.", failed: "Transaksi belum dikirim. Periksa wallet dan jaringan.",
      };
      toast.textContent = state.message ?? messages[state.status];
      if (state.hash) toast.append(document.createElement("br"), document.createTextNode(`Transaksi ${state.hash}`));
      if (state.blockNumber) toast.append(document.createElement("br"), document.createTextNode(`Blok ${state.blockNumber}`));
      if (state.objectId) toast.append(document.createElement("br"), document.createTextNode(`ID ${state.objectId}`));
    } });
    access = createAccessView({
      document, actions: createAccessActions({ guard, transactions, rpcUrl: settings.rpcUrl, gatewayUrl: settings.gatewayUrl }),
      refreshReceipt: transactions.refresh, getTransaction: transactions.getState,
    });
    let generation = 0;
    let destroyed = false;
    const sessionKey = "rme:wallet-session";
    let connected = false;
    try { connected = config.storage?.getItem(sessionKey) === "connected"; } catch { /* Optional storage. */ }
    const remember = (value: string) => { try { config.storage?.setItem(sessionKey, value); } catch { /* Optional storage. */ } };
    async function refresh(requestAccounts = false) {
      if (destroyed) return;
      const current = ++generation;
      connectButton.disabled = true;
      clearWallet();
      transactions.setAccount();
      workspace.setProfile();
      showBlocked("Memverifikasi wallet, bytecode, dan deployment...");
      try {
        const status = await (requestAccounts ? guard.connect() : guard.inspect());
        if (current !== generation || destroyed) return;
        element("wallet-account").textContent = status.account;
        transactions.setAccount(status.account);
        element("wallet-short").textContent = shortId(status.account);
        element("wallet-chain").textContent = String(status.verified.rpcChainId);
        element("wallet-roles").textContent = status.participant.eligibleRoles.join(", ") || "Tidak ada role eligible";
        element("wallet-credential").textContent = status.participant.exists
          ? `${status.participant.active ? "Aktif" : "Nonaktif"}; validUntil ${status.participant.validUntil}` : "Belum terdaftar";
        workspace.setProfile(status.participant);
        connected = true;
        remember("connected");
        void createFrontendPublicClient(settings.rpcUrl).getBalance({ address: status.account }).then((balance) => {
          if (current === generation && !destroyed) element("wallet-balance").textContent = `${formatEther(balance)} ETH`;
        }).catch(() => {});
        switchButton.hidden = true;
        walletMenu.hidden = false;
        connectButton.hidden = true;
        blocked.style.display = "none";
        verified.style.display = "block";
        blocked.hidden = true;
        verified.hidden = false;
        verified.textContent = "Wallet dan deployment terverifikasi pada chain 1337.";
      } catch (error) {
        if (current === generation && !destroyed) showBlocked(friendlyError(error));
      } finally {
        if (current === generation && !destroyed) connectButton.disabled = false;
      }
    }
    const connect = () => { connected = true; void refresh(true); };
    const invalidate = () => { if (connected) void refresh(false); };
    const switchNetwork = async () => {
      connected = true;
      switchButton.disabled = true;
      try { await switchBesuNetwork(provider, settings.rpcUrl); await refresh(false); }
      catch { showBlocked("Jaringan wallet tidak sesuai. Gunakan Besu Lokal (1337), RPC " + settings.rpcUrl + "."); }
      finally { switchButton.disabled = false; }
    };
    const disconnect = () => {
      generation += 1;
      connected = false;
      remember("disconnected");
      clearWallet();
      transactions.setAccount();
      workspace.setProfile();
      connectButton.disabled = false;
      showBlocked("Tampilan umum. Hubungkan wallet untuk ruang kerja pribadi.");
    };
    connectButton.addEventListener("click", connect);
    switchButton.addEventListener("click", switchNetwork);
    provider.on?.("chainChanged", invalidate);
    provider.on?.("accountsChanged", invalidate);
    provider.on?.("connect", invalidate);
    provider.on?.("disconnect", invalidate);
    element("disconnect-wallet").addEventListener("click", disconnect);
    showBlocked("Hubungkan MetaMask untuk memverifikasi wallet dan deployment.");
    connectButton.disabled = false;
    if (connected) void refresh(false);
    teardown = () => {
      destroyed = true;
      generation += 1;
      connectButton.removeEventListener("click", connect);
      switchButton.removeEventListener("click", switchNetwork);
      element("disconnect-wallet").removeEventListener("click", disconnect);
      provider.removeListener?.("chainChanged", invalidate);
      provider.removeListener?.("accountsChanged", invalidate);
      provider.removeListener?.("connect", invalidate);
      provider.removeListener?.("disconnect", invalidate);
      guard.destroy();
      access?.destroy();
      workspace.destroy();
      document.defaultView?.removeEventListener("pagehide", dispose);
    };
    return {
      guard, refresh, transactions,
      destroy: dispose,
    };
  } catch (error) {
    if (disposed) return undefined;
    clearWallet();
    showBlocked(error instanceof Error ? error.message : "Frontend initialization failed");
    return undefined;
  }
}
