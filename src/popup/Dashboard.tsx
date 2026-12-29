// Read-only dashboard (T2.5): live balance, native assets, receive address, provider status, network
// switch. All chain/asset strings render as Solid text nodes only (CLAUDE.md §1.8). Privileged context.
import { createEffect, createSignal, For, Show } from 'solid-js';
import { invalidate, loadOverview, network, overview, setNetwork } from './store';
import { lockWallet } from './store';
import { wallet } from '../shared/walletClient';
import type { AssetMetadata, BuiltTx } from '../shared/internal';
import type { AssetBalance } from '../core/balance';
import type { Network } from '../background/provider/IChainProvider';
import { formatAda, shortId, TokenAvatar, ProviderBadge } from './ui';
import { cip67LabelName } from '../core/cip67';
import Counter from '../ui/solidbits/Counter/Counter';

const NETWORKS: Network[] = ['preview', 'preprod', 'mainnet', 'quantum-dingo'];

// shortcut: Counter takes a JS number (precise to ~9M ADA at 6 decimals); above 9e15 lovelace we
// fall back to the exact string. Upgrade if Counter ever accepts bigint/decimal strings.
const SAFE_LOVELACE = 9_000_000_000_000_000n;
function adaNumber(lovelace: string): number | null {
  if (BigInt(lovelace) > SAFE_LOVELACE) return null;
  const n = Number(formatAda(lovelace));
  return Number.isFinite(n) ? n : null;
}

export function Dashboard(props: { onSend: () => void }) {
  // Stale-while-revalidate: the last loaded overview stays on screen while a refresh runs, so tab
  // switches and Send→back render instantly instead of flashing "Loading…" (see store.ts).
  const slice = overview;
  const [switchError, setSwitchError] = createSignal<string | null>(null);
  const [copied, setCopied] = createSignal(false);
  // Lazily-fetched CIP-25/68 display metadata, keyed by asset unit. `fetched` guards against re-querying.
  const [assetMeta, setAssetMeta] = createSignal<Record<string, AssetMetadata>>({});
  const fetched = new Set<string>();
  // NFT art as `data:` URIs (the SW proxies + validates the fetch — background/assetImage.ts).
  const [assetImg, setAssetImg] = createSignal<Record<string, string>>({});
  const imgFetched = new Set<string>();
  // The asset shown in the detail overlay (name, image, description, ids), or null.
  const [detail, setDetail] = createSignal<AssetBalance | null>(null);
  // CIP-113 programmable-token send overlay (T9.5, experimental).
  const [progSend, setProgSend] = createSignal<AssetBalance | null>(null);

  const ov = () => slice().data;
  const assets = () => ov()?.balance.assets ?? [];
  const progAssets = () => ov()?.programmable?.assets ?? [];
  const recv = () => ov()?.receiveAddress ?? '';
  const loading = () => slice().refreshing;
  const error = () => switchError() ?? slice().error;

  // Self-healing load: fires on first mount AND whenever the slice is invalidated (network switch,
  // submitted tx, provider change) — cached data shows instantly, refreshes run quietly. The
  // `!error` guard stops a failing provider from causing a refetch loop; Retry/Refresh is manual.
  createEffect(
    () => ({ data: slice().data, refreshing: slice().refreshing, error: slice().error }),
    (s) => {
      if (!s.data && !s.refreshing && !s.error) void loadOverview();
    },
  );

  // Lazily resolve token display names (CIP-25/68) for the visible assets. Sequential on purpose: the
  // background metadata cache is a storage read-modify-write, so parallel calls would clobber writes.
  createEffect(
    () => ov(),
    (o) => {
      if (!o) return;
      let cancelled = false;
      void (async () => {
        // Regular assets + CIP-113 programmable tokens (separate bundle, same display-name resolution).
        for (const a of [...o.balance.assets, ...(o.programmable?.assets ?? [])]) {
          if (fetched.has(a.unit)) continue;
          fetched.add(a.unit);
          try {
            const md = await wallet.getAssetMetadata(a.unit);
            if (!cancelled && md?.name) setAssetMeta((m) => ({ ...m, [a.unit]: md }));
          } catch {
            // ignore — fall back to the on-chain asset name
          }
        }
      })();
      return () => {
        cancelled = true;
      };
    },
  );

  // Once an asset's metadata (with an image URI) is in, lazily fetch the art via the SW proxy. Sequential
  // and ref-guarded so we hit each gateway URL at most once.
  createEffect(
    () => assetMeta(),
    (meta) => {
      let cancelled = false;
      void (async () => {
        for (const [unit, md] of Object.entries(meta)) {
          if (md.image === undefined || imgFetched.has(unit)) continue;
          imgFetched.add(unit);
          try {
            const dataUri = await wallet.getAssetImage(md.image);
            if (!cancelled && dataUri) setAssetImg((m) => ({ ...m, [unit]: dataUri }));
          } catch {
            // ignore — fall back to the generated avatar
          }
        }
      })();
      return () => {
        cancelled = true;
      };
    },
  );

  async function changeNetwork(n: Network) {
    setSwitchError(null);
    try {
      await wallet.updateSettings({ network: n });
      setNetwork(n);
      // Everything cached is network-specific — drop the view data AND the resolved asset metadata.
      fetched.clear();
      setAssetMeta({});
      imgFetched.clear();
      setAssetImg({});
      invalidate(); // every mounted view self-reloads for the new network (see load effect)
    } catch (e) {
      setSwitchError(e instanceof Error ? e.message : 'Failed to switch network');
    }
  }

  async function copyAddress() {
    const o = ov();
    if (!o) return;
    try {
      await navigator.clipboard.writeText(o.receiveAddress);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked — ignore */
    }
  }

  const nameOf = (a: AssetBalance) => assetMeta()[a.unit]?.name ?? a.assetNameUtf8 ?? `${a.assetNameHex.slice(0, 12)}…`;

  return (
    <div>
      <div class="topbar">
        <span class="unlock-pill">● Unlocked</span>
        <div class="row" style={{ gap: '6px' }}>
          <Show when={network() === 'quantum-dingo'}>
            <span class="pq-chip">PQ</span>
          </Show>
          <select
            class="net-select"
            value={network()}
            onChange={(e) => void changeNetwork(e.currentTarget.value as Network)}
            disabled={loading()}
          >
            <For each={NETWORKS}>
              {(n) => (
                <option value={n}>{n}</option>
              )}
            </For>
          </select>
        </div>
      </div>
      <div class="mb12">
        <ProviderBadge refresh={network()} />
      </div>

      {error() && <p class="error-text">{error()}</p>}

      <div class="card-hero">
        <div class="section-label">Total balance</div>
        <Show when={ov()} fallback={<div class="balance-value">{loading() ? '…' : '—'}</div>}>
          {(o) => (
            <Show
              when={adaNumber(o().balance.lovelace) !== null}
              fallback={
                <div class="balance-value">
                  <span>{formatAda(o().balance.lovelace)} ₳</span>
                </div>
              }
            >
              <div class="balance-value">
                <Counter
                  value={adaNumber(o().balance.lovelace) ?? 0}
                  format={{ maximumFractionDigits: 6 }}
                  suffix=" ₳"
                  fontSize={26}
                  textColor="#f59e0b"
                />
              </div>
            </Show>
          )}
        </Show>
      </div>

      <Show when={assets().length > 0}>
        <div class="card">
          <div class="section-label">Assets ({assets().length})</div>
          <ul class="asset-list asset-list-compact">
            <For each={assets()}>
              {(a) => {
                const name = nameOf(a);
                const badge = a.cip67Label === undefined ? undefined : cip67LabelName(a.cip67Label);
                return (
                  <li class="asset-row asset-row-click" onClick={() => setDetail(a)} title="View details">
                    <TokenAvatar policyId={a.policyId} label={name} image={assetImg()[a.unit]} />
                    <span class="asset-name ellipsis">
                      {name}
                      {badge && <span class="badge">{badge}</span>}
                    </span>
                    <span class="asset-qty">{a.quantity}</span>
                  </li>
                );
              }}
            </For>
          </ul>
        </div>
      </Show>

      <Show when={progAssets().length > 0}>
        <div class="card">
          <div class="section-label">Programmable tokens ({progAssets().length})</div>
          <ul class="asset-list asset-list-compact">
            <For each={progAssets()}>
              {(a) => {
                const name = nameOf(a);
                return (
                  <li class="asset-row asset-row-click" onClick={() => setDetail(a)} title="View details">
                    <TokenAvatar policyId={a.policyId} label={name} image={assetImg()[a.unit]} />
                    <span class="asset-name ellipsis">
                      {name}
                      <span class="token-badge">CIP-113</span>
                    </span>
                    <span class="asset-qty">{a.quantity}</span>
                    <button
                      type="button"
                      class="btn btn-secondary btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        setProgSend(a);
                      }}
                    >
                      Send
                    </button>
                  </li>
                );
              }}
            </For>
          </ul>
          <p class="note">
            Held at the CIP-113 programmable-token contract. Transfers run the issuer’s on-chain
            rules (experimental — testnet configuration required).
          </p>
        </div>
      </Show>

      <Show when={progSend()}>
        {(a) => (
          <ProgrammableSend
            a={a()}
            onClose={() => setProgSend(null)}
            onDone={() => {
              setProgSend(null);
              invalidate(); // submitted transfer changed the balance — mounted views self-reload
            }}
          />
        )}
      </Show>

      <div class="card">
        <div class="row-between mb4">
          <span class="section-label" style={{ margin: 0 }}>
            Receive address
          </span>
          <button type="button" class="btn btn-secondary btn-sm" onClick={() => void copyAddress()}>
            {copied() ? 'Copied ✓' : 'Copy'}
          </button>
        </div>
        <code class="smallbox" title={recv()}>
          {ov() ? shortId(recv(), 16) : '…'}
        </code>
      </div>

      <button type="button" class="btn btn-primary btn-block mb8" onClick={() => props.onSend()}>
        Send
      </button>
      <div class="btn-row" style={{ 'margin-top': 0 }}>
        <button type="button" class="btn btn-muted" disabled={loading()} onClick={() => void loadOverview()}>
          {loading() ? 'Loading…' : 'Refresh'}
        </button>
        <button type="button" class="btn btn-muted" onClick={() => void lockWallet()}>
          Lock
        </button>
      </div>

      <Show when={detail()}>
        {(d) => (
          <AssetDetail
            a={d()}
            meta={assetMeta()[d().unit]}
            image={assetImg()[d().unit]}
            onClose={() => setDetail(null)}
          />
        )}
      </Show>
    </div>
  );
}

/**
 * CIP-113 programmable-token send (T9.5, EXPERIMENTAL). Form → decoded review → approve. The review
 * makes the programmable mechanics explicit instead of a generic "script interaction" (§1.5): where
 * the tokens actually land (the recipient's PROGRAMMABLE address, derived from their base address),
 * and that the issuer's on-chain transfer rules run via two withdraw-zero validator invocations.
 * Approval reuses the plain-send machinery — the signed tx is exactly the one summarized (id-bound).
 */
function ProgrammableSend(props: { a: AssetBalance; onClose: () => void; onDone: () => void }) {
  const [to, setTo] = createSignal('');
  const [qty, setQty] = createSignal('');
  const [built, setBuilt] = createSignal<BuiltTx | null>(null);
  const [txHash, setTxHash] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  const name = () => props.a.assetNameUtf8 ?? `${props.a.assetNameHex.slice(0, 12)}…`;
  const validQty = () => /^\d+$/.test(qty().trim()) && BigInt(qty().trim() || '0') > 0n;
  const validTo = () => /^addr(_test)?1[0-9a-z]{20,}$/.test(to().trim());

  async function review() {
    setBusy(true);
    setError(null);
    try {
      setBuilt(await wallet.buildProgrammableSend(props.a.unit, to().trim(), qty().trim()));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Build failed');
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    const b = built();
    if (!b) return;
    setBusy(true);
    setError(null);
    try {
      setTxHash((await wallet.approveSend(b.id)).txHash);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Submit failed');
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    await wallet.cancelSend().catch(() => undefined);
    props.onClose();
  }

  return (
    <div class="overlay" onClick={() => void cancel()}>
      <div class="modal" onClick={(e) => e.stopPropagation()}>
        <div class="h2">
          Send {name()}
          <span class="token-badge">CIP-113</span>
        </div>

        <Show
          when={txHash()}
          fallback={
            <Show
              when={built()}
              fallback={
                <div>
                  <label class="label">Recipient base address (addr…) — their stake credential becomes the owner</label>
                  <textarea
                    class="input input-mono"
                    value={to()}
                    onInput={(e) => setTo(e.currentTarget.value)}
                    rows={3}
                    spellcheck={false}
                  />
                  <label class="label">Quantity (you hold {props.a.quantity})</label>
                  <input
                    class="input"
                    value={qty()}
                    onInput={(e) => setQty(e.currentTarget.value)}
                    inputmode="numeric"
                  />
                  {error() && <p class="warn">{error()}</p>}
                  <div class="btn-row">
                    <button type="button" class="btn btn-primary" disabled={!validTo() || !validQty() || busy()} onClick={() => void review()}>
                      {busy() ? 'Building…' : 'Review'}
                    </button>
                    <button type="button" class="btn btn-muted" onClick={() => void cancel()}>
                      Cancel
                    </button>
                  </div>
                </div>
              }
            >
              {(b) => (
                <div>
                  <p class="hint">
                    Review — the tokens move to the recipient’s programmable address (ownership = their
                    stake credential); the issuer’s transfer rules run on-chain via two validator
                    invocations. This is an experimental CIP-113 transfer.
                  </p>
                  <div class="section-label">Sends</div>
                  <div class="h3">{b().cip113?.quantity} × {name()}</div>
                  <div class="label">To (programmable address)</div>
                  <code class="smallbox">{b().cip113?.toProgrammableAddress}</code>
                  <div class="label">Recipient (base address entered)</div>
                  <code class="smallbox">{to().trim()}</code>
                  <div class="row-between mt8">
                    <span>Network fee</span>
                    <span>{formatAda(b().summary.fee)} ₳</span>
                  </div>
                  {error() && <p class="warn">{error()}</p>}
                  <div class="btn-row">
                    <button type="button" class="btn btn-primary" disabled={busy()} onClick={() => void approve()}>
                      {busy() ? 'Sending…' : 'Approve & Send'}
                    </button>
                    <button type="button" class="btn btn-muted" disabled={busy()} onClick={() => void cancel()}>
                      Reject
                    </button>
                  </div>
                </div>
              )}
            </Show>
          }
        >
          <div>
            <p class="ok-text">Submitted ✓</p>
            <code class="smallbox">{txHash()}</code>
            <button type="button" class="btn btn-primary mt10" onClick={() => props.onDone()}>
              Done
            </button>
          </div>
        </Show>
      </div>
    </div>
  );
}

/** Detail overlay for one native asset: art, decoded name + class, description, and on-chain ids.
 *  All external strings (name/description) render as Solid text nodes only (CLAUDE.md §1.8/§8). */
function AssetDetail(props: {
  a: AssetBalance;
  meta: AssetMetadata | undefined;
  image: string | undefined;
  onClose: () => void;
}) {
  const name = () => props.meta?.name ?? props.a.assetNameUtf8 ?? `${props.a.assetNameHex.slice(0, 12)}…`;
  const badge = () => (props.a.cip67Label === undefined ? undefined : cip67LabelName(props.a.cip67Label));
  return (
    <div class="overlay" onClick={() => props.onClose()}>
      <div class="modal" onClick={(e) => e.stopPropagation()}>
        <button type="button" aria-label="Close" class="close-x" onClick={() => props.onClose()}>
          ×
        </button>
        <div style={{ display: 'flex', 'justify-content': 'center', 'margin-bottom': '10px' }}>
          <TokenAvatar policyId={props.a.policyId} label={name()} image={props.image} size={96} />
        </div>
        <div class="h2 center-text">
          {name()}
          {badge() && <span class="badge">{badge()}</span>}
        </div>
        <Show when={props.meta?.description}>{(d) => <p class="hint">{d()}</p>}</Show>
        <div class="detail-row">
          <span>Quantity</span>
          <span>{props.a.quantity}</span>
        </div>
        <Show when={props.meta && props.meta.decimals !== undefined}>
          <div class="detail-row">
            <span>Decimals</span>
            <span>{props.meta?.decimals}</span>
          </div>
        </Show>
        <div class="detail-row">
          <span>Policy</span>
          <code style={{ 'font-size': '11px', 'word-break': 'break-all' }}>{props.a.policyId}</code>
        </div>
        <div class="detail-row">
          <span>Asset name</span>
          <code style={{ 'font-size': '11px', 'word-break': 'break-all' }}>{props.a.assetNameHex || '(empty)'}</code>
        </div>
      </div>
    </div>
  );
}
