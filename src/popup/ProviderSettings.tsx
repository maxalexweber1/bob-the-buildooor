// Provider selection in the popup (compact mirror of the options Settings page): pick network +
// chain provider + endpoint/credentials and save. Credentials are user config (NOT key material),
// persisted via the background in chrome.storage.local. All strings render as text nodes (§1.8).
import { createSignal, For, onSettled, Show } from 'solid-js';
import type { JSX } from '@solidjs/web';
import { wallet } from '../shared/walletClient';
import type { WalletSettings } from '../shared/internal';
import type { Network } from '../background/provider/IChainProvider';
import type { HistoryBackend, ProviderKind } from '../background/provider/index';
import { defaultNodeApiBaseUrl, isNodeProviderKind, PROVIDER_LABELS } from '../shared/nodeEndpoints';
import { ProviderBadge } from './ui';
import { ensureHostPermission } from '../shared/providerPermissions';
import { invalidate } from './store';

const NETWORKS: Network[] = ['preview', 'preprod', 'mainnet', 'quantum-dingo'];
const PROVIDERS: ProviderKind[] = ['gerolamo', 'gerolamino', 'dolos', 'dingo', 'koios', 'ogmios'];

export function ProviderSettings() {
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

  async function save(testAfter = false) {
    const cur = s();
    if (!cur) return;
    // Custom provider hosts (self-hosted Koios / Kupo) need a runtime host permission before the SW
    // can fetch them — request FIRST, while this click's user gesture is still active, and treat a
    // denial as a visible failure, not a silent save (shared helper).
    const kind = cur.providerKind;
    let nodeUrl: string | undefined;
    if (isNodeProviderKind(kind)) {
      nodeUrl = cur.nodeApiUrl?.trim() || defaultNodeApiBaseUrl(kind, cur.network);
      if (nodeUrl && !(await ensureHostPermission(nodeUrl))) {
        setStatus('Permission for the node API host was denied — it cannot be used.');
        return;
      }
    }
    if ((cur.providerKind === 'koios' || cur.historyBackend === 'koios') && !(await ensureHostPermission(cur.koiosUrl))) {
      setStatus('Permission for the custom Koios host was denied — it cannot be used.');
      return;
    }
    if (cur.providerKind === 'ogmios' && !(await ensureHostPermission(cur.kupoUrl))) {
      setStatus('Permission for the Kupo host was denied — it cannot be used.');
      return;
    }
    setBusy(true);
    setStatus(testAfter ? 'Testing…' : null);
    try {
      await wallet.updateSettings(cur as WalletSettings);
      // Network/provider changed → every cached view (balance, history, UTxOs) is potentially for
      // the wrong network. Drop them; the views refetch on next visit.
      invalidate();
      if (testAfter) {
        const tip = await wallet.pingProvider();
        setStatus(`Connected ✓ tip slot ${tip.slot}, block ${tip.height}`);
      } else {
        setStatus('Saved.');
      }
    } catch (e) {
      setStatus(`${testAfter ? 'Connection failed' : 'Save failed'}: ${e instanceof Error ? e.message : 'error'}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div class="mb10">
        <ProviderBadge />
      </div>

      <Show when={s()} fallback={<p class="hint">Loading…</p>}>
        {(cur) => (
          <>
            <div class="card">
              <Field label="Network">
                <select
                  class="input"
                  value={cur().network}
                  onChange={(e) => patch({ network: e.currentTarget.value as Network })}
                >
                  <For each={NETWORKS}>{(n) => <option value={n}>{n}</option>}</For>
                </select>
              </Field>

              <Field label="Chain provider">
                <select
                  class="input"
                  value={cur().providerKind}
                  onChange={(e) => patch({ providerKind: e.currentTarget.value as ProviderKind, nodeApiUrl: undefined })}
                >
                  <For each={PROVIDERS}>{(p) => <option value={p}>{PROVIDER_LABELS[p]}</option>}</For>
                </select>
              </Field>

              <Show when={isNodeProviderKind(cur().providerKind)}>
                <Field label={`${PROVIDER_LABELS[cur().providerKind]} API URL (blank = default)`}>
                  <input
                    type="text"
                    class="input"
                    value={cur().nodeApiUrl ?? ''}
                    autocomplete="off"
                    placeholder={defaultNodeApiBaseUrl(cur().providerKind, cur().network) ?? ''}
                    onInput={(e) => patch({ nodeApiUrl: e.currentTarget.value })}
                  />
                </Field>
                <p class="note">
                  Gerolamo, Gerolamino, Dolos and Dingo share the same Blockfrost endpoints and API shape.
                  Leave blank for the default above (include /api/v0 where the node mounts it; Dolos serves
                  root paths).
                </p>
              </Show>

              <Show when={cur().providerKind === 'blockfrost' || cur().historyBackend === 'blockfrost'}>
                <Field label={`Blockfrost project id (${cur().network})`}>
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
                </Field>
              </Show>

              <Show when={cur().providerKind === 'koios'}>
                <Field label="Koios URL (optional — self-hosted; blank = public)">
                  <input
                    type="text"
                    class="input"
                    value={cur().koiosUrl ?? ''}
                    autocomplete="off"
                    placeholder="https://preview.koios.rest/api/v1"
                    onInput={(e) => patch({ koiosUrl: e.currentTarget.value })}
                  />
                </Field>
                <Field label="Koios bearer token (optional)">
                  <input
                    type="password"
                    class="input"
                    value={cur().koiosApiKey ?? ''}
                    autocomplete="off"
                    onInput={(e) => patch({ koiosApiKey: e.currentTarget.value })}
                  />
                </Field>
              </Show>

              <Show when={cur().providerKind === 'ogmios'}>
                <Field label="Ogmios URL (local node)">
                  <input
                    type="text"
                    class="input"
                    value={cur().ogmiosUrl ?? ''}
                    autocomplete="off"
                    placeholder="ws://localhost:1337"
                    onInput={(e) => patch({ ogmiosUrl: e.currentTarget.value })}
                  />
                </Field>
                <Field label="Kupo URL (indexed UTxOs — recommended)">
                  <input
                    type="text"
                    class="input"
                    value={cur().kupoUrl ?? ''}
                    autocomplete="off"
                    placeholder="http://localhost:1442"
                    onInput={(e) => patch({ kupoUrl: e.currentTarget.value })}
                  />
                </Field>
                <Field label="History & token metadata (dual mode)">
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
                </Field>
              </Show>
            </div>

            <div class="btn-row" style={{ 'margin-top': 0 }}>
              <button type="button" class="btn btn-primary" disabled={busy()} onClick={() => void save(false)}>
                Save
              </button>
              <button type="button" class="btn btn-secondary" disabled={busy()} onClick={() => void save(true)}>
                Save & test
              </button>
            </div>
            {status() && <p class="hint mt10">{status()}</p>}
            <Show when={cur().providerKind === 'ogmios' && !cur().historyBackend}>
              <p class="note mt8">
                Ogmios has no transaction history or token metadata — set “History &amp; token metadata” to
                Blockfrost or Koios for Activity, token names and ADA Handles.
              </p>
            </Show>
          </>
        )}
      </Show>
    </div>
  );
}

function Field(props: { label: string; children?: JSX.Element }) {
  return (
    <label class="field" style={{ display: 'block' }}>
      <div class="field-label">{props.label}</div>
      {props.children}
    </label>
  );
}
