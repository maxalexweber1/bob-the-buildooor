// Stake + delegation tab: stake account snapshot (registered? pool? DRep? rewards), pool picker and
// DRep picker, each action builds a tx through the background and lands in the shared review step.
import { createEffect, createSignal, For, Show } from 'solid-js';
import { wallet } from '../shared/walletClient';
import type { BuiltTx, DRepInfo, GovAction, PoolInfo, StakeOverview } from '../shared/internal';
import { formatAda, shortId } from './ui';
import { TxReview } from './TxReview';
import { invalidate, network } from './store';

const PSEUDO_DREPS = ['drep_always_abstain', 'drep_always_no_confidence'] as const;

function drepLabel(id: string): string {
  if (id === 'drep_always_abstain') return 'Always Abstain';
  if (id === 'drep_always_no_confidence') return 'Always No Confidence';
  return id;
}

export function Stake() {
  const [ov, setOv] = createSignal<StakeOverview | null>(null);
  const [pools, setPools] = createSignal<PoolInfo[]>([]);
  const [dreps, setDreps] = createSignal<DRepInfo[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<string | null>(null);
  const [opError, setOpError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal<string | null>(null);
  const [built, setBuilt] = createSignal<BuiltTx | null>(null);
  const [poolQuery, setPoolQuery] = createSignal('');
  const [poolChoice, setPoolChoice] = createSignal('');
  const [drepChoice, setDrepChoice] = createSignal('');
  const [customDrep, setCustomDrep] = createSignal('');

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const [o, p, d] = await Promise.all([wallet.getStakeOverview(), wallet.getPools(), wallet.getDReps()]);
      setOv(o);
      setPools(p);
      setDreps(d);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed to load stake data');
    } finally {
      setLoading(false);
    }
  }

  // (Re)load on first mount and whenever the active network changes.
  createEffect(
    () => network(),
    () => void load(),
  );

  const account = () => ov()?.account ?? null;
  const withdrawable = () => account()?.withdrawableAmount ?? '0';
  const filteredPools = () => {
    const q = poolQuery().trim().toLowerCase();
    const list = pools();
    if (q.length === 0) return list.slice(0, 25);
    return list
      .filter(
        (p) =>
          p.poolId.toLowerCase().includes(q) ||
          (p.ticker ?? '').toLowerCase().includes(q) ||
          (p.name ?? '').toLowerCase().includes(q),
      )
      .slice(0, 25);
  };
  const drepChoices = () => {
    const seen = new Set<string>();
    const out: Array<{ id: string; label: string }> = [];
    for (const id of [...PSEUDO_DREPS, ...dreps().map((d) => d.id)]) {
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ id, label: drepLabel(id) });
    }
    return out;
  };
  const chosenDrep = () => (drepChoice() === '__custom__' ? customDrep().trim() : drepChoice());

  async function build(action: GovAction) {
    setOpError(null);
    setBusy(action.kind);
    try {
      setBuilt(await wallet.buildGovTx(action));
    } catch (e) {
      setOpError(e instanceof Error ? e.message : 'failed to build transaction');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Show when={!loading() || ov()} fallback={<p class="hint">Loading stake data…</p>}>
      <Show
        when={!error() || ov()}
        fallback={
          <div>
            <p class="warn">{error()}</p>
            <button type="button" class="btn btn-muted btn-block" onClick={() => void load()}>
              Retry
            </button>
          </div>
        }
      >
        <Show when={built()}>
          {(b) => (
            <TxReview
              built={b()}
              onClose={() => {
                setBuilt(null);
                invalidate();
                void load();
              }}
            />
          )}
        </Show>

        <Show when={opError()}>
          <p class="warn">{opError()}</p>
        </Show>

        <div class="card">
          <div class="section-label">Stake account</div>
          <Show when={ov()} fallback={<p class="hint">Loading…</p>}>
            {(o) => (
              <>
                <div class="row-between">
                  <code class="mono" style={{ 'font-size': '11px' }} title={o().stakeAddress}>
                    {shortId(o().stakeAddress, 12)}
                  </code>
                  <span class={account()?.registered ? 'ok-text' : 'muted'} style={{ 'font-size': '11px' }}>
                    {account()?.registered ? 'registered' : 'not registered'}
                  </span>
                </div>
                <Show
                  when={account()}
                  fallback={
                    <p class="hint">
                      Stake key not registered — your first delegation registers it and locks the{' '}
                      {formatAda(o().keyDeposit)} ₳ key deposit.
                    </p>
                  }
                >
                  {(a) => (
                    <div class="col mt8">
                      <div class="row-between">
                        <span class="hint" style={{ margin: 0 }}>
                          Controlled stake
                        </span>
                        <span class="price-mono">{formatAda(a().controlledAmount)} ₳</span>
                      </div>
                      <div class="row-between">
                        <span class="hint" style={{ margin: 0 }}>
                          Rewards available
                        </span>
                        <span class="price-mono">{formatAda(a().withdrawableAmount)} ₳</span>
                      </div>
                      <div class="note" title={a().poolId ?? ''}>
                        Pool: {a().poolId ? shortId(a().poolId ?? '', 12) : 'not delegated'}
                      </div>
                      <div class="note" title={a().drepId ?? ''}>
                        Voting: {a().drepId ? shortId(a().drepId ?? '', 12) : 'not delegated'}
                      </div>
                    </div>
                  )}
                </Show>
                <Show when={BigInt(withdrawable()) > 0n}>
                  <button
                    type="button"
                    class="btn btn-teal btn-sm btn-block mt8"
                    disabled={busy() !== null}
                    onClick={() => void build({ kind: 'withdraw' })}
                  >
                    {busy() === 'withdraw' ? 'Building…' : `Withdraw ${formatAda(withdrawable())} ₳ rewards`}
                  </button>
                </Show>
              </>
            )}
          </Show>
        </div>

        <div class="card">
          <div class="section-label">Delegate stake to a pool</div>
          <input
            class="input mb8"
            placeholder="Filter pools by name, ticker or id"
            value={poolQuery()}
            onInput={(e) => setPoolQuery(e.currentTarget.value)}
          />
          <Show when={filteredPools().length > 0} fallback={<p class="hint">No pools match.</p>}>
            <div class="col mb8">
              <For each={filteredPools()}>
                {(p) => (
                  <button
                    type="button"
                    class={`mini-card ${poolChoice() === p.poolId ? 'option-tab-active' : ''}`}
                    style={{ 'text-align': 'left', cursor: 'pointer', width: '100%' }}
                    onClick={() => setPoolChoice(p.poolId)}
                  >
                    <div class="row-between">
                      <span class="asset-name ellipsis">
                        {p.ticker ? `${p.ticker} · ` : ''}
                        {p.name ?? shortId(p.poolId, 10)}
                      </span>
                      <span class="price-mono">{formatAda(p.liveStake)} ₳</span>
                    </div>
                    <div class="note" style={{ margin: 0 }}>
                      {shortId(p.poolId, 10)}
                      {p.liveSaturation !== undefined ? ` · ${(p.liveSaturation * 100).toFixed(1)}% saturated` : ''}
                    </div>
                  </button>
                )}
              </For>
            </div>
          </Show>
          <button
            type="button"
            class="btn btn-primary btn-block"
            disabled={poolChoice().length === 0 || busy() !== null}
            onClick={() => void build({ kind: 'delegate-stake', poolId: poolChoice() })}
          >
            {busy() === 'delegate-stake' ? 'Building…' : 'Delegate to pool'}
          </button>
        </div>

        <div class="card">
          <div class="section-label">Delegate voting power (DRep)</div>
          <select
            class="input mb8"
            value={drepChoice()}
            onChange={(e) => setDrepChoice(e.currentTarget.value)}
          >
            <option value="">Select a DRep…</option>
            <For each={drepChoices()}>
              {(d) => <option value={d.id}>{d.label}</option>}
            </For>
            <option value="__custom__">Custom DRep id…</option>
          </select>
          <Show when={drepChoice() === '__custom__'}>
            <input
              class="input input-mono mb8"
              placeholder="drep1… or drep_always_abstain"
              value={customDrep()}
              onInput={(e) => setCustomDrep(e.currentTarget.value)}
            />
          </Show>
          <button
            type="button"
            class="btn btn-primary btn-block"
            disabled={chosenDrep().length === 0 || busy() !== null}
            onClick={() => void build({ kind: 'delegate-vote', drepId: chosenDrep() })}
          >
            {busy() === 'delegate-vote' ? 'Building…' : 'Delegate voting power'}
          </button>
        </div>
      </Show>
    </Show>
  );
}
