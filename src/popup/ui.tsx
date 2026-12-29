// Shared popup UI helpers + small presentational components. Privileged context. All external strings
// render as Solid text nodes only (CLAUDE.md §1.8) — never innerHTML.
import { createEffect, createSignal, Show } from 'solid-js';
import { wallet } from '../shared/walletClient';
import { defaultNodeApiBaseUrl, isNodeProviderKind, PROVIDER_LABELS } from '../shared/nodeEndpoints';
import type { Network, ProviderInfo } from '../background/provider/IChainProvider';
import type { ProviderKind } from '../shared/nodeEndpoints';

/** lovelace → ADA string (trims trailing zeros). */
export function formatAda(lovelace: string): string {
  const neg = lovelace.startsWith('-');
  const v = neg ? -BigInt(lovelace) : BigInt(lovelace);
  const ada = v / 1_000_000n;
  const frac = (v % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${frac ? `${ada}.${frac}` : ada.toString()}`;
}

/** Signed ADA with an explicit +/− and the ₳ symbol, for history rows. */
export function formatAdaSigned(lovelace: string): string {
  const v = BigInt(lovelace);
  if (v === 0n) return '0 ₳';
  const sign = v < 0n ? '−' : '+';
  return `${sign}${formatAda((v < 0n ? -v : v).toString())} ₳`;
}

/** Explorer URL for a tx, network-aware. quantum-dingo has its own explorer. */
export function explorerTxUrl(network: Network, txHash: string): string {
  if (network === 'quantum-dingo') return `https://qdexplorer.onchainapps.io/transaction/${txHash}`;
  const sub = network === 'mainnet' ? '' : `${network}.`;
  return `https://${sub}cardanoscan.io/transaction/${txHash}`;
}

/** Shorten a hash/address for display: head…tail. */
export function shortId(id: string, n = 8): string {
  return id.length <= 2 * n + 1 ? id : `${id.slice(0, n)}…${id.slice(-n)}`;
}

/** Deterministic colour from a policy id, for token avatars. */
export function assetColor(seed: string): string {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360}deg 52% 45%)`;
}

/** Relative time like "3m ago" / "2d ago"; falls back to a date for older entries. */
export function relativeTime(unixSeconds: number, nowMs: number = Date.now()): string {
  if (!unixSeconds) return '';
  const secs = Math.max(0, Math.floor(nowMs / 1000) - unixSeconds);
  if (secs < 60) return 'just now';
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(unixSeconds * 1000).toISOString().slice(0, 10);
}

/**
 * Round avatar for a native asset — the NFT art (a `data:` URI the SW produced, A2) when available,
 * else a colour-from-policy-id circle with the name's initial. `image` is only ever a self-contained
 * data: URI here, so it renders under the tight `img-src 'self' data:` CSP.
 */
export function TokenAvatar(props: {
  policyId: string;
  label: string;
  image?: string | undefined;
  size?: number;
}) {
  const size = () => props.size ?? 24;
  if (props.image) {
    return (
      <img
        aria-hidden="true"
        src={props.image}
        alt=""
        style={{
          width: `${size()}px`,
          height: `${size()}px`,
          'min-width': `${size()}px`,
          'border-radius': '50%',
          'object-fit': 'cover',
        }}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      style={{
        width: `${size()}px`,
        height: `${size()}px`,
        'min-width': `${size()}px`,
        'border-radius': '50%',
        display: 'inline-flex',
        'align-items': 'center',
        'justify-content': 'center',
        overflow: 'hidden',
        background: assetColor(props.policyId),
        color: '#fff',
        'font-size': `${size() * 0.45}px`,
        'font-weight': 700,
        'text-transform': 'uppercase',
      }}
    >
      {(props.label[0] ?? '?').replace(/[^\x20-\x7e]/, '?')}
    </span>
  );
}

/** Live connection card: shows where/how the wallet is connected + what the node reports (tip, health, capabilities). */
export function ProviderBadge(props: { refresh?: string | number }) {
  const [state, setState] = createSignal<'checking' | 'online' | 'offline'>('checking');
  const [label, setLabel] = createSignal('provider');
  const [network, setNetwork] = createSignal('');
  const [endpoint, setEndpoint] = createSignal('');
  const [reason, setReason] = createSignal('');
  const [info, setInfo] = createSignal<ProviderInfo | null>(null);

  createEffect(
    () => props.refresh ?? 0,
    () => {
      let active = true;
      setState('checking');
      setReason('');
      setInfo(null);
      void (async () => {
        try {
          const s = await wallet.getSettings();
          if (!active) return;
          setLabel(PROVIDER_LABELS[s.providerKind] ?? s.providerKind);
          setNetwork(s.network);
          if (isNodeProviderKind(s.providerKind)) {
            setEndpoint(s.nodeApiUrl?.trim() || (defaultNodeApiBaseUrl(s.providerKind, s.network) ?? ''));
          } else {
            setEndpoint('');
          }
          const res = await wallet.pingProvider();
          if (!active) return;
          setInfo(res);
          setLabel(PROVIDER_LABELS[res.provider as ProviderKind] ?? res.provider);
          setNetwork(res.network);
          setEndpoint(res.endpoint);
          setState('online');
        } catch (e) {
          if (!active) return;
          setState('offline');
          setReason(e instanceof Error ? e.message : 'unreachable');
        }
      })();
      return () => {
        active = false;
      };
    },
  );

  const statusText = () =>
    state() === 'checking'
      ? `${label()} · checking…`
      : state() === 'online'
        ? `${label()} · connected`
        : `${label()} · offline`;
  const activeInfo = () => info();

  return (
    <div class={`provider-card provider-card-${state()}`} title={reason() || statusText()}>
      <div class="provider-head">
        <span class={`provider provider-${state()}`}>
          <span class="provider-dot" />
          <span class="provider-label">{statusText()}</span>
        </span>
        <Show when={network()}>
          <span class="provider-net">{network()}</span>
        </Show>
      </div>
      <Show when={endpoint()}>
        <div class="provider-where">
          <span class="provider-where-label">{state() === 'online' ? 'Connected endpoint' : 'Endpoint'}</span>
          <code class="provider-url mono">{endpoint()}</code>
        </div>
      </Show>
      <Show when={state() === 'online' && activeInfo()}>
        {(i) => (
          <>
            <div class="provider-facts">
              <span class="fact">
                block <b>{i().tip.height.toLocaleString()}</b>
              </span>
              <span class="fact">
                slot <b>{i().tip.slot.toLocaleString()}</b>
              </span>
              <Show when={i().epoch !== undefined}>
                <span class="fact">
                  epoch <b>{i().epoch}</b>
                </span>
              </Show>
              <Show when={i().health !== null}>
                <span class="fact">{i().health ? '✓ healthy' : '✗ unhealthy'}</span>
              </Show>
              <span class="fact">
                <b>{i().latencyMs}</b> ms
              </span>
            </div>
            <Show when={capabilityText(i())}>
              <p class="provider-caps">{capabilityText(i())}</p>
            </Show>
            <Show when={indexText(i())}>
              <p class="provider-caps">{indexText(i())}</p>
            </Show>
          </>
        )}
      </Show>
      <Show when={state() === 'checking'}>
        <p class="provider-hint">Checking node health and chain tip…</p>
      </Show>
      <Show when={state() === 'offline'}>
        <p class="provider-error">{reason() || 'unreachable'}</p>
      </Show>
    </div>
  );
}

function featureText(features: Record<string, boolean> | undefined): string {
  if (!features) return '';
  return Object.entries(features)
    .filter(([, on]) => on)
    .map(([key]) => key)
    .join(' · ');
}

function capabilityText(i: ProviderInfo): string {
  const bits: string[] = [];
  if (i.profile) bits.push(`profile ${i.profile}`);
  if (i.nodeNetwork && i.nodeNetwork !== i.network) bits.push(`node network ${i.nodeNetwork}`);
  if (i.endpointsServed !== undefined) {
    bits.push(
      `${i.endpointsServed} endpoints${i.endpointsMasked ? ` (+${i.endpointsMasked} masked)` : ''}`,
    );
  }
  const feats = featureText(i.features);
  if (feats) bits.push(feats);
  if (i.serverVersion) bits.push(`server v${i.serverVersion}`);
  return bits.join(' · ');
}

function indexText(i: ProviderInfo): string {
  const bits: string[] = [];
  if (i.utxoCount !== undefined) bits.push(`${i.utxoCount.toLocaleString()} UTxOs`);
  if (i.indexedTxs !== undefined) bits.push(`${i.indexedTxs.toLocaleString()} indexed txs`);
  if (i.indexLagSlots !== undefined) bits.push(`index lag ${i.indexLagSlots} slots`);
  if (i.historyNote) bits.push(i.historyNote);
  return bits.join(' · ');
}
