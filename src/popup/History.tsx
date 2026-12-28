// Activity / transaction history (read-only). Aggregates the wallet's net effect per tx over all its
// HD addresses (computed in core/tx/history). All chain strings render as text nodes (CLAUDE.md §1.8);
// the explorer link opens in a new tab.
import { createEffect, For, Show } from 'solid-js';
import { history, loadHistory, network } from './store';
import type { HistoryEntry } from '../shared/internal';
import type { Network } from '../background/provider/IChainProvider';
import { formatAdaSigned, explorerTxUrl, shortId, relativeTime, TokenAvatar } from './ui';

export function History() {
  const slice = history;
  const entries = () => slice().data;
  const list = () => entries() ?? [];
  const loading = () => slice().refreshing;
  const error = () => slice().error;

  // Self-healing load: first mount + whenever the slice is invalidated. `!error` stops retry loops.
  createEffect(
    () => ({ data: slice().data, refreshing: slice().refreshing, error: slice().error }),
    (s) => {
      if (!s.data && !s.refreshing && !s.error) void loadHistory();
    },
  );

  return (
    <Show when={!loading() || entries()} fallback={<p class="hint">Loading activity…</p>}>
      <Show
        when={entries() || !error()}
        fallback={
          <div>
            <p class="warn">{error()}</p>
            <button type="button" class="btn btn-muted btn-block" onClick={() => void loadHistory()}>
              Retry
            </button>
          </div>
        }
      >
        <Show when={list().length > 0} fallback={<p class="hint">No transactions yet.</p>}>
          <div>
            <For each={list()}>
              {(e) => <Row e={e} network={network()} />}
            </For>
            <button type="button" class="btn btn-muted btn-block" disabled={loading()} onClick={() => void loadHistory()}>
              {loading() ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
        </Show>
      </Show>
    </Show>
  );
}

function Row(props: { e: HistoryEntry; network: Network }) {
  const e = () => props.e;
  const inbound = () => e().direction === 'in';
  const icon = () => (e().direction === 'in' ? '↓' : e().direction === 'out' ? '↑' : '↻');
  const color = () => (e().direction === 'in' ? '#22c55e' : e().direction === 'out' ? '#ef4444' : '#9ca3af');
  const verb = () => (e().direction === 'in' ? 'Received' : e().direction === 'out' ? 'Sent' : 'Self-transfer');
  const party = () => e().counterparties[0];

  return (
    <div class="card">
      <div class="row" style={{ gap: '10px' }}>
        <span class="tx-row-icon" style={{ background: `${color()}22`, color: color() }}>
          {icon()}
        </span>
        <div class="grow">
          <div style={{ 'font-size': '13px', 'font-weight': 600 }}>{verb()}</div>
          <div class="note" style={{ margin: 0 }}>
            {relativeTime(e().blockTime)}
          </div>
        </div>
        <div class="right">
          <div class="tx-amt" style={{ color: color() }}>
            {formatAdaSigned(e().netLovelace)}
          </div>
          {e().fee && !inbound() && (
            <div class="fee-mini">fee {formatAdaSigned(`-${e().fee}`).replace('−', '')}</div>
          )}
        </div>
      </div>

      <Show when={e().netAssets.length > 0}>
        <div class="col mt8">
          <For each={e().netAssets}>
            {(a) => {
              const name = a.assetNameUtf8 ?? `${a.assetNameHex.slice(0, 12)}…`;
              return (
                <div class="row" style={{ gap: '6px', 'font-size': '12px' }}>
                  <TokenAvatar policyId={a.policyId} label={name} size={18} />
                  <span class="asset-name ellipsis">{name}</span>
                  <span style={{ color: a.quantity.startsWith('-') ? '#ef4444' : '#22c55e' }}>{a.quantity}</span>
                </div>
              );
            }}
          </For>
        </div>
      </Show>

      <div class="row-between mt8" style={{ 'font-size': '11px' }}>
        {party() ? (
          <span class="muted" title={party()}>
            {e().direction === 'in' ? 'from' : 'to'} {shortId(party() ?? '', 10)}
          </span>
        ) : (
          <span />
        )}
        <a class="link" href={explorerTxUrl(props.network, e().txHash)} target="_blank" rel="noreferrer">
          {shortId(e().txHash)} ↗
        </a>
      </div>
    </div>
  );
}
