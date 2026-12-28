// Settings page (T2.3): choose network + chain provider and enter its endpoint. Privileged options
// context. Blockfrost-compatible node endpoints only (Gerolamo / Gerolamino / Dolos / Dingo);
// all endpoints are keyless and stored in chrome.storage.local — NOT wallet key material.
import { createSignal, For, onSettled, Show } from 'solid-js';
import type { JSX } from '@solidjs/web';
import { wallet } from '../shared/walletClient';
import type { WalletSettings } from '../shared/internal';
import type { Network } from '../background/provider/IChainProvider';
import { ensureHostPermission } from '../shared/providerPermissions';
import {
  defaultNodeApiBaseUrl,
  isNodeProviderKind,
  NODE_PROVIDER_KINDS,
  PROVIDER_LABELS,
  type NodeProviderKind,
} from '../shared/nodeEndpoints';
import { ProviderBadge } from '../popup/ui';

const NETWORKS: Network[] = ['preview', 'preprod', 'mainnet', 'quantum-dingo'];
const PROVIDERS = NODE_PROVIDER_KINDS;

export function Settings() {
  const [s, setS] = createSignal<WalletSettings | null>(null);
  const [status, setStatus] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [badgeRefresh, setBadgeRefresh] = createSignal(0);

  onSettled(() => {
    void wallet
      .getSettings()
      .then(setS)
      .catch((e: unknown) => setStatus(e instanceof Error ? e.message : 'Failed to load settings'));
  });

  const patch = (p: Partial<WalletSettings>) => setS((cur) => (cur ? { ...cur, ...p } : cur));

  // Custom node API hosts need a runtime host permission before the SW can fetch them. Request
  // FIRST while the click's user gesture is still active; surface a denial visibly (same behavior
  // as the popup's ProviderSettings).
  async function grantCustomHosts(): Promise<boolean> {
    const cur = s();
    if (!cur) return false;
    if (isNodeProviderKind(cur.providerKind)) {
      const nodeUrl = cur.nodeApiUrl?.trim() || defaultNodeApiBaseUrl(cur.providerKind, cur.network);
      if (nodeUrl && !(await ensureHostPermission(nodeUrl))) {
        setStatus('Permission for the node API host was denied — it cannot be used.');
        return false;
      }
    }
    return true;
  }

  async function save() {
    if (!(await grantCustomHosts())) return;
    setBusy(true);
    setStatus(null);
    try {
      await wallet.updateSettings(s() as WalletSettings);
      setBadgeRefresh((n) => n + 1);
      setStatus('Saved.');
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    if (!(await grantCustomHosts())) return;
    setBusy(true);
    setStatus('Testing…');
    try {
      await wallet.updateSettings(s() as WalletSettings); // test the config as edited
      setBadgeRefresh((n) => n + 1);
      const info = await wallet.pingProvider();
      setStatus(
        `Connected ✓ block ${info.tip.height.toLocaleString()} · slot ${info.tip.slot.toLocaleString()}`,
      );
    } catch (e) {
      setStatus(`Connection failed: ${e instanceof Error ? e.message : 'error'}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Show when={s()} fallback={<p class="hint">Loading…</p>}>
      {(cur) => (
        <section class="options-card">
          <h2 class="h2" style={{ 'margin-top': 0 }}>Settings</h2>

          <div class="mb12">
            <ProviderBadge refresh={badgeRefresh()} />
          </div>

          <Label text="Network">
            <select class="input" value={cur().network} onChange={(e) => patch({ network: e.currentTarget.value as Network })}>
              <For each={NETWORKS}>{(n) => <option value={n}>{n}</option>}</For>
            </select>
          </Label>

          <Label text="Chain provider">
            <select
              class="input"
              value={cur().providerKind}
              onChange={(e) =>
                patch({ providerKind: e.currentTarget.value as NodeProviderKind, nodeApiUrl: undefined })
              }
            >
              <For each={PROVIDERS}>{(p) => <option value={p}>{PROVIDER_LABELS[p]}</option>}</For>
              <Show when={!isNodeProviderKind(cur().providerKind)}>
                <option value={cur().providerKind}>{PROVIDER_LABELS[cur().providerKind] ?? cur().providerKind} (legacy)</option>
              </Show>
            </select>
          </Label>

          <Show when={isNodeProviderKind(cur().providerKind)}>
            <Label text={`${PROVIDER_LABELS[cur().providerKind]} API URL (blank = default)`}>
              <input
                type="text"
                class="input"
                value={cur().nodeApiUrl ?? ''}
                autocomplete="off"
                placeholder={defaultNodeApiBaseUrl(cur().providerKind, cur().network) ?? ''}
                onInput={(e) => patch({ nodeApiUrl: e.currentTarget.value })}
              />
            </Label>
            <p class="hint" style={{ 'margin-top': 0 }}>
              Same Blockfrost endpoints and API shape on all four nodes. Blank uses the default URL above;
              include <code class="mono">/api/v0</code> where the node mounts it — Dolos serves root paths.
            </p>
          </Show>

          <Show when={!isNodeProviderKind(cur().providerKind)}>
            <p class="hint" style={{ 'margin-top': 0 }}>
              Legacy provider — pick a Blockfrost-compatible node above (Gerolamo, Gerolamino, Dolos or Dingo).
            </p>
          </Show>

          <label class="checkbox-row">
            <input
              type="checkbox"
              checked={cur().nftImages !== false}
              onChange={(e) => patch({ nftImages: e.currentTarget.checked })}
            />
            <span>Show NFT images</span>
          </label>
          <p class="hint" style={{ 'margin-top': 0 }}>
            When on, the wallet fetches NFT art from a public IPFS gateway — that gateway can see your IP and
            which NFTs you hold. Turn off for more privacy; token names still show.
          </p>

          <div class="btn-row">
            <button type="button" class="btn btn-primary" disabled={busy()} onClick={() => void save()}>
              Save
            </button>
            <button type="button" class="btn btn-secondary" disabled={busy()} onClick={() => void test()}>
              Test connection
            </button>
          </div>

          {status() && <p class="hint mt12">{status()}</p>}

          <ConnectedSites />
        </section>
      )}
    </Show>
  );
}

/** Lists dApp origins the user has connected (the allowlist) and lets them revoke access (review #6). */
function ConnectedSites() {
  const [sites, setSites] = createSignal<string[] | null>(null);
  const [err, setErr] = createSignal<string | null>(null);

  const load = () =>
    wallet
      .listConnectedDapps()
      .then(setSites)
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : 'Failed to load connected sites'));

  onSettled(() => {
    void load();
  });

  async function revoke(origin: string) {
    setErr(null);
    try {
      await wallet.revokeDapp(origin);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Revoke failed');
    }
  }

  return (
    <div class="hr">
      <h3 class="h3">Connected sites</h3>
      <p class="hint" style={{ 'margin-top': 0 }}>
        Sites you have connected can read your addresses, balance and UTxOs (each signature still needs
        your approval). Revoke any you no longer trust.
      </p>
      {err() && <p class="error-text">{err()}</p>}
      {sites() === null ? (
        <p class="hint">Loading…</p>
      ) : (sites()?.length ?? 0) === 0 ? (
        <p class="hint">No sites connected.</p>
      ) : (
        <ul style={{ 'list-style': 'none', padding: 0, margin: 0 }}>
          <For each={sites() ?? []}>
            {(origin) => (
              <li class="row-between" style={{ padding: '6px 0' }}>
                <code class="mono" style={{ 'font-size': '12px', 'word-break': 'break-all' }}>
                  {origin}
                </code>
                <button type="button" class="btn btn-danger btn-sm" onClick={() => void revoke(origin)}>
                  Revoke
                </button>
              </li>
            )}
          </For>
        </ul>
      )}
    </div>
  );
}

function Label(props: { text: string; children?: JSX.Element }) {
  return (
    <label class="field" style={{ display: 'block', margin: '12px 0' }}>
      <div class="field-label">{props.text}</div>
      {props.children}
    </label>
  );
}
