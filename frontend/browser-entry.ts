import { mountWalletPage } from "./browser.ts";
import type { Eip1193Provider } from "./integration.ts";

declare global {
  interface Window { ethereum?: Eip1193Provider; }
}

let storage: Storage | undefined;
try { storage = window.localStorage; } catch { /* Browsing without local storage is supported. */ }
void mountWalletPage({ document, provider: window.ethereum, fetchImpl: window.fetch.bind(window), storage });
