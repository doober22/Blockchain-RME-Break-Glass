import { mountWalletPage } from "./browser.ts";
import type { Eip1193Provider } from "./integration.ts";

declare global {
  interface Window { ethereum?: Eip1193Provider; }
}

let storage: Storage | undefined;
try { storage = window.localStorage; } catch { /* Browsing without local storage is supported. */ }

async function findProvider() {
  return new Promise<Eip1193Provider | undefined>((resolve) => {
    const finish = (provider?: Eip1193Provider) => {
      clearTimeout(timer);
      window.removeEventListener("eip6963:announceProvider", announce);
      window.removeEventListener("ethereum#initialized", initialized);
      resolve(provider ?? window.ethereum);
    };
    const announce = (event: Event) => {
      const detail = (event as CustomEvent<{ info?: { rdns?: string }; provider?: Eip1193Provider }>).detail;
      if (detail?.info?.rdns === "io.metamask" && detail.provider) finish(detail.provider);
    };
    const initialized = () => finish(window.ethereum);
    const timer = setTimeout(() => finish(), window.ethereum ? 120 : 400);
    window.addEventListener("eip6963:announceProvider", announce);
    window.addEventListener("ethereum#initialized", initialized);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
  });
}

void findProvider().then((provider) => mountWalletPage({ document, provider, fetchImpl: window.fetch.bind(window), storage }));
