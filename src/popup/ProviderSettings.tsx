// Provider selection in the popup (compact mirror of the options Settings page): pick network +
// chain provider + endpoint and save. Blockfrost-compatible node endpoints only — Gerolamo,
// Gerolamino, Dolos, Dingo. No credentials are stored here (the endpoints are keyless).
import { createSignal, For, onSettled, Show } from 'solid-js';
import type { JSX } from '@solidjs/web';
import { wallet } from '../shared/walletClient';
import type { WalletSettings } from '../shared/internal';
import type { Network } from '../background/provider/IChainProvider';
import {
  defaultNodeApiBaseUrl,
  isNodeProviderKind,
  NODE_PROVIDER_KINDS,
  PROVIDER_LABELS,
  type NodeProviderKind,
} from '../shared/nodeEndpoints';
import { ProviderBadge } from './ui';
import { ensureHostPermission } from '../shared/providerPermissions';
import { invalidate } from './store';

const NETWORKS: Network[] = ['preview', 'preprod', 'mainnet', 'quantum-dingo'];
const PROVIDERS = NODE_PROVIDER_KINDS;

export function ProviderSettings() {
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

  async function save(testAfter = false) {
    const cur = s();
    if (!cur) return;
    // Custom node API hosts need a runtime host permission before the SW can fetch them — request
    // FIRST while this click's user gesture is still active, and treat a denial as a visible failure.
    const kind = cur.providerKind;
    if (isNodeProviderKind(kind)) {
      const nodeUrl = cur.nodeApiUrl?.trim() || defaultNodeApiBaseUrl(kind, cur.network);
      if (nodeUrl && !(await ensureHostPermission(nodeUrl))) {
        setStatus('Permission for the node API host was denied — it cannot be used.');
        return;
      }
    }
    setBusy(true);
    setStatus(testAfter ? 'Testing…' : null);
    try {
      await wallet.updateSettings(cur as WalletSettings);
      // Network/provider changed → every cached view (balance, history, UTxOs) is potentially for
      // the wrong network. Drop them; the views refetch on next visit.
      invalidate();
      setBadgeRefresh((n) => n + 1);
      if (testAfter) {
        const info = await wallet.pingProvider();
        setStatus(
          `Connected ✓ block ${info.tip.height.toLocaleString()} · slot ${info.tip.slot.toLocaleString()}`,
        );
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
        <ProviderBadge refresh={badgeRefresh()} />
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
                  onChange={(e) => patch({ providerKind: e.currentTarget.value as NodeProviderKind, nodeApiUrl: undefined })}
                >
                  <For each={PROVIDERS}>{(p) => <option value={p}>{PROVIDER_LABELS[p]}</option>}</For>
                  <Show when={!isNodeProviderKind(cur().providerKind)}>
                    <option value={cur().providerKind}>{PROVIDER_LABELS[cur().providerKind] ?? cur().providerKind} (legacy)</option>
                  </Show>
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
                <p class="note">Same Blockfrost API on all four — blank uses the default URL above.</p>
              </Show>

              <Show when={!isNodeProviderKind(cur().providerKind)}>
                <p class="note">Legacy provider — pick a Blockfrost-compatible node above (Gerolamo, Gerolamino, Dolos or Dingo).</p>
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
