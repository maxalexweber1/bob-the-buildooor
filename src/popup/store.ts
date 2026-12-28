// Popup state (T1.7). chrome.storage (via the background) is the source of truth; this store just
// mirrors the wallet status for routing + holds transient UI error text, plus a popup-lifetime
// stale-while-revalidate cache of the read-only view data. No secrets are kept here — balances,
// history and UTxOs are public chain data. Solid 2 signals replace the former zustand store.
import { createSignal } from 'solid-js';
import { wallet } from '../shared/walletClient';
import type { WalletStatus, WalletOverview, HistoryEntry, UtxoView } from '../shared/internal';
import type { Network } from '../background/provider/IChainProvider';

function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : 'Something went wrong';
}

/** One cached view slice: render `data` if present; `refreshing` drives subtle refresh UI. */
export interface Slice<T> {
  data: T | null;
  refreshing: boolean;
  error: string | null;
}

const emptySlice = <T,>(): Slice<T> => ({ data: null, refreshing: false, error: null });

// ---- View data (stale-while-revalidate) ----
// Each slice keeps its last good `data` visible while a refresh runs, so switching tabs (or coming
// back from Send) paints instantly instead of flashing "Loading…". A failed refresh keeps the stale
// data on screen and carries the error alongside it. The store dies with the popup; cross-popup
// caching lives in the background (walletHandlers' TTL caches).

const [network, setNetwork] = createSignal<Network>('preview');
const [overview, setOverview] = createSignal<Slice<WalletOverview>>(emptySlice<WalletOverview>());
const [history, setHistory] = createSignal<Slice<HistoryEntry[]>>(emptySlice<HistoryEntry[]>());
const [utxos, setUtxos] = createSignal<Slice<UtxoView[]>>(emptySlice<UtxoView[]>());

export { network, setNetwork, overview, history, utxos };

let overviewBusy = false;
export async function loadOverview(): Promise<void> {
  if (overviewBusy) return; // one in-flight refresh per slice
  overviewBusy = true;
  setOverview((s) => ({ ...s, refreshing: true, error: null }));
  try {
    const [settings, data] = await Promise.all([wallet.getSettings(), wallet.getOverview()]);
    setNetwork(settings.network);
    setOverview({ data, refreshing: false, error: null });
  } catch (e) {
    setOverview((s) => ({ data: s.data, refreshing: false, error: errMessage(e) }));
  } finally {
    overviewBusy = false;
  }
}

let historyBusy = false;
export async function loadHistory(): Promise<void> {
  if (historyBusy) return;
  historyBusy = true;
  setHistory((s) => ({ ...s, refreshing: true, error: null }));
  try {
    const [settings, data] = await Promise.all([wallet.getSettings(), wallet.getHistory()]);
    setNetwork(settings.network);
    setHistory({ data, refreshing: false, error: null });
  } catch (e) {
    setHistory((s) => ({ data: s.data, refreshing: false, error: errMessage(e) }));
  } finally {
    historyBusy = false;
  }
}

let utxosBusy = false;
export async function loadUtxos(): Promise<void> {
  if (utxosBusy) return;
  utxosBusy = true;
  setUtxos((s) => ({ ...s, refreshing: true, error: null }));
  try {
    const [settings, data] = await Promise.all([wallet.getSettings(), wallet.listUtxos()]);
    setNetwork(settings.network);
    setUtxos({ data, refreshing: false, error: null });
  } catch (e) {
    setUtxos((s) => ({ data: s.data, refreshing: false, error: errMessage(e) }));
  } finally {
    utxosBusy = false;
  }
}

/** Drop everything (network switch, submitted tx, lock) — stale data must not render as current. */
export function invalidate(): void {
  setOverview(emptySlice<WalletOverview>());
  setHistory(emptySlice<HistoryEntry[]>());
  setUtxos(emptySlice<UtxoView[]>());
}

// ---- Wallet status ----

const [status, setStatus] = createSignal<WalletStatus | null>(null);
const [loading, setLoading] = createSignal(true);
const [walletError, setWalletError] = createSignal<string | null>(null);

export { status, loading, walletError };

export async function refreshWallet(): Promise<void> {
  setLoading(true);
  setWalletError(null);
  try {
    setStatus(await wallet.getStatus());
  } catch (e) {
    setWalletError(errMessage(e));
  } finally {
    setLoading(false);
  }
}

export async function unlockWallet(password: string): Promise<boolean> {
  setWalletError(null);
  try {
    setStatus(await wallet.unlock(password));
    return true;
  } catch (e) {
    setWalletError(errMessage(e));
    return false;
  }
}

export async function lockWallet(): Promise<void> {
  try {
    setStatus(await wallet.lock());
    setWalletError(null);
    invalidate(); // no cached balances behind the unlock screen
  } catch (e) {
    setWalletError(errMessage(e));
  }
}
