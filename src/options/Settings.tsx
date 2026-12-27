// Settings page (T2.3): choose network + chain provider and enter its endpoint/credentials.
// Privileged options context. Credentials are user-scoped (Blockfrost key / Koios token / Ogmios URL),
// stored via the background in chrome.storage.local — NOT wallet key material. Rendered as text nodes.
import { createSignal, For, onSettled, Show } from 'solid-js';
import type { JSX } from '@solidjs/web';
import { wallet } from '../shared/walletClient';
import type { WalletSettings } from '../shared/internal';
import type { Network } from '../background/provider/IChainProvider';
import type { HistoryBackend, ProviderKind } from '../background/provider/index';
import { ensureHostPermission } from '../shared/providerPermissions';
import { defaultNodeApiBaseUrl, isNodeProviderKind, PROVIDER_LABELS } from '../shared/nodeEndpoints';

const NETWORKS: Network[] = ['preview', 'preprod', 'mainnet', 'quantum-dingo'];
const PROVIDERS: ProviderKind[] = ['gerolamo', 'gerolamino', 'dolos', 'dingo', 'koios', 'ogmios'];

export function Settings() {
  const [s, setS] = createSignal<WalletSettings | null>(null);
  const [status, setStatus] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);

  onSettled(() => {
    void wallet
      .getSettings()
      .then(setS)
      .catch((e: unknown) => setStatus(e instanceof Error ? e.message : 'Failed to load settings'));
  });

  const patch = (p: Partial<WalletSettings>) => setS((cur) => (cur ? { ...cur, ...p } : cur));

  // Custom provider hosts (self-hosted Koios / Kupo) need a runtime host permission before the SW
  // can fetch them. Request FIRST, while the click's user gesture is still active, and surface a
  // denial as a visible error instead of a silent save-then-fail (shared helper; same behavior as
  // the popup's ProviderSettings so both settings surfaces act identically).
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
    if ((cur.providerKind === 'koios' || cur.historyBackend === 'koios') && !(await ensureHostPermission(cur.koiosUrl))) {
      setStatus('Permission for the custom Koios host was denied — it cannot be used.');
      return false;
    }
    if (cur.providerKind === 'ogmios' && !(await ensureHostPermission(cur.kupoUrl))) {
      setStatus('Permission for the Kupo host was denied — it cannot be used.');
      return false;
    }
    return true;
  }

  async function save() {
    if (!(await grantCustomHosts())) return;
    setBusy(true);
    setStatus(null);
    try {
      await wallet.updateSettings(s() as WalletSettings);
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
      const tip = await wallet.pingProvider();
      setStatus(`Connected ✓ tip slot ${tip.slot}, block ${tip.height}`);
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

          <Label text="Network">
            <select class="input" value={cur().network} onChange={(e) => patch({ network: e.currentTarget.value as Network })}>
              <For each={NETWORKS}>{(n) => <option value={n}>{n}</option>}</For>
            </select>
          </Label>

          <Label text="Chain provider">
            <select
              class="input"
              value={cur().providerKind}
              onChange={(e) => patch({ providerKind: e.currentTarget.value as ProviderKind, nodeApiUrl: undefined })}
            >
              <For each={PROVIDERS}>{(p) => <option value={p}>{PROVIDER_LABELS[p]}</option>}</For>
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
              Gerolamo, Gerolamino, Dolos and Dingo share the same Blockfrost endpoints and API shape.
              Leave blank for the default above (include /api/v0 where the node mounts it; Dolos serves
              root paths).
            </p>
          </Show>

          <Show when={cur().providerKind === 'blockfrost' || cur().historyBackend === 'blockfrost'}>
            <Label text={`Blockfrost project id (${cur().network})`}>
              <input
                type="password"
                class="input"
                value={cur().blockfrostProjectIds?.[cur().network] ?? ''}
                autocomplete="off"
                placeholder={`${cur().network}…`}
                onInput={(e) =>
                  patch({
                    blockfrostProjectIds: { ...cur().blockfrostProjectIds, [cur().network]: e.currentTarget.value },
                  })
                }
              />
            </Label>
          </Show>

          <Show when={cur().providerKind === 'koios'}>
            <Label text="Koios URL (optional — self-hosted; blank = public)">
              <input
                type="text"
                class="input"
                value={cur().koiosUrl ?? ''}
                autocomplete="off"
                placeholder="https://preview.koios.rest/api/v1"
                onInput={(e) => patch({ koiosUrl: e.currentTarget.value })}
              />
            </Label>
            <Label text="Koios bearer token (optional)">
              <input
                type="password"
                class="input"
                value={cur().koiosApiKey ?? ''}
                autocomplete="off"
                onInput={(e) => patch({ koiosApiKey: e.currentTarget.value })}
              />
            </Label>
          </Show>

          <Show when={cur().providerKind === 'ogmios'}>
            <Label text="Ogmios URL (local node)">
              <input
                type="text"
                class="input"
                value={cur().ogmiosUrl ?? ''}
                autocomplete="off"
                placeholder="ws://localhost:1337"
                onInput={(e) => patch({ ogmiosUrl: e.currentTarget.value })}
              />
            </Label>
            <Label text="Kupo URL (recommended for Ogmios)">
              <input
                type="text"
                class="input"
                value={cur().kupoUrl ?? ''}
                autocomplete="off"
                placeholder="http://localhost:1442"
                onInput={(e) => patch({ kupoUrl: e.currentTarget.value })}
              />
            </Label>
            <p class="hint" style={{ 'margin-top': 0 }}>
              Ogmios has no address index, so balance/discovery is very slow without Kupo. Run Kupo
              alongside your node and set its URL here — address lookups then resolve instantly. Leave
              blank to use Ogmios alone (slow).
            </p>
            <Label text="History & token metadata (dual mode)">
              <select
                class="input"
                value={cur().historyBackend ?? ''}
                onChange={(e) =>
                  patch({ historyBackend: (e.currentTarget.value || undefined) as HistoryBackend | undefined })
                }
              >
                <option value="">None (local only)</option>
                <option value="blockfrost">Blockfrost</option>
                <option value="koios">Koios</option>
              </select>
            </Label>
            <p class="hint" style={{ 'margin-top': 0 }}>
              Ogmios + Kupo can&apos;t serve transaction history, token names/images or ADA-Handle
              lookup. Pick a remote indexer to supply those while your local node stays in charge of
              balances, signing and submission. Leave as “None” to stay fully local.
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
