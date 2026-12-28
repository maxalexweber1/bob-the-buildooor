// UTxO list (read-only): every unspent output the wallet controls across its HD addresses. Useful for
// debugging coin selection / collateral. All chain strings render as text nodes (CLAUDE.md §1.8).
import { createEffect, For, Show } from 'solid-js';
import { loadUtxos, network, utxos } from './store';
import { formatAda, explorerTxUrl, shortId, TokenAvatar } from './ui';

export function Utxos() {
  const slice = utxos;
  const data = () => slice().data;
  const list = () => data() ?? [];
  const loading = () => slice().refreshing;
  const error = () => slice().error;

  // Self-healing load: first mount + whenever the slice is invalidated. `!error` stops retry loops.
  createEffect(
    () => ({ data: slice().data, refreshing: slice().refreshing, error: slice().error }),
    (s) => {
      if (!s.data && !s.refreshing && !s.error) void loadUtxos();
    },
  );

  return (
    <Show when={!loading() || data()} fallback={<p class="hint">Loading UTxOs…</p>}>
      <Show
        when={data() || !error()}
        fallback={
          <div>
            <p class="warn">{error()}</p>
            <button type="button" class="btn btn-muted btn-block" onClick={() => void loadUtxos()}>
              Retry
            </button>
          </div>
        }
      >
        <Show when={list().length > 0} fallback={<p class="hint">No UTxOs.</p>}>
          <div>
            <div class="row-between top mb8">
              <span class="hint" style={{ margin: 0 }}>
                {list().length} UTxO{list().length === 1 ? '' : 's'}
              </span>
              <span class="price-mono">
                {formatAda(list().reduce((acc, u) => acc + BigInt(u.value.lovelace), 0n).toString())} ₳
              </span>
            </div>

            <For each={list()}>
              {(u) => (
                <div class="card">
                  <div class="row-between">
                    <a
                      class="link mono"
                      style={{ 'font-size': '12px' }}
                      href={explorerTxUrl(network(), u.txHash)}
                      target="_blank"
                      rel="noreferrer"
                      title={`${u.txHash}#${u.outputIndex}`}
                    >
                      {shortId(u.txHash, 8)}#{u.outputIndex} ↗
                    </a>
                    <span class="price-mono">{formatAda(u.value.lovelace)} ₳</span>
                  </div>

                  <Show when={u.value.assets.length > 0}>
                    <div class="col mt8">
                      <For each={u.value.assets}>
                        {(a) => {
                          const name = a.assetNameUtf8 ?? `${a.assetNameHex.slice(0, 12)}…`;
                          return (
                            <div class="row" style={{ gap: '6px', 'font-size': '12px' }}>
                              <TokenAvatar policyId={a.policyId} label={name} size={18} />
                              <span class="asset-name ellipsis">{name}</span>
                              <span class="muted">{a.quantity}</span>
                            </div>
                          );
                        }}
                      </For>
                    </div>
                  </Show>

                  <div class="note mt6" title={u.address}>
                    at {shortId(u.address, 12)}
                  </div>
                </div>
              )}
            </For>

            <button type="button" class="btn btn-muted btn-block" disabled={loading()} onClick={() => void loadUtxos()}>
              {loading() ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
        </Show>
      </Show>
    </Show>
  );
}
