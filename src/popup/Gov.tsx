// Governance tab (CIP-1694): proposals list + detail + votes + voting, DReps list + detail (votes,
// delegators) + vote delegation, and "My DRep" (register / retire the wallet's own DRep key).
import { createEffect, createSignal, For, Match, Show, Switch } from 'solid-js';
import { wallet } from '../shared/walletClient';
import type {
  BuiltTx,
  DRepDetail,
  DRepInfo,
  GovAction,
  GovProposalSummary,
  GovVote,
  ProposalDetail,
  StakeOverview,
} from '../shared/internal';
import { formatAda, shortId } from './ui';
import { TxReview } from './TxReview';
import { invalidate, network } from './store';

type SubTab = 'proposals' | 'dreps' | 'mydrep';

function drepName(id: string): string {
  if (id === 'drep_always_abstain') return 'Always Abstain';
  if (id === 'drep_always_no_confidence') return 'Always No Confidence';
  return shortId(id, 14);
}

function voteRows(votes: GovVote[]): GovVote[] {
  return votes.slice(0, 40);
}

export function Gov() {
  const [tab, setTab] = createSignal<SubTab>('proposals');
  const [ov, setOv] = createSignal<StakeOverview | null>(null);
  const [proposals, setProposals] = createSignal<GovProposalSummary[]>([]);
  const [dreps, setDreps] = createSignal<DRepInfo[]>([]);
  const [selectedProposal, setSelectedProposal] = createSignal<ProposalDetail | null>(null);
  const [selectedProposalId, setSelectedProposalId] = createSignal<string | null>(null);
  const [selectedDrep, setSelectedDrep] = createSignal<{ row: DRepInfo; detail: DRepDetail } | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<string | null>(null);
  const [opError, setOpError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal<string | null>(null);
  const [built, setBuilt] = createSignal<BuiltTx | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const [o, p, d] = await Promise.all([wallet.getStakeOverview(), wallet.getProposals(), wallet.getDReps()]);
      setOv(o);
      setProposals(p);
      setDreps(d);
      setSelectedProposal(null);
      setSelectedProposalId(null);
      setSelectedDrep(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed to load governance data');
    } finally {
      setLoading(false);
    }
  }

  createEffect(
    () => network(),
    () => void load(),
  );

  const isDRep = () => {
    const d = ov()?.drep;
    return d !== null && d !== undefined && !d.retired;
  };

  async function openProposal(id: string) {
    setOpError(null);
    try {
      const detail = await wallet.getProposalDetail(id);
      setSelectedProposal(detail);
      setSelectedProposalId(id);
    } catch (e) {
      setOpError(e instanceof Error ? e.message : 'failed to load proposal');
    }
  }

  async function openDrep(row: DRepInfo) {
    setOpError(null);
    try {
      const detail = await wallet.getDRepDetail(row.id);
      setSelectedDrep({ row, detail });
    } catch (e) {
      setOpError(e instanceof Error ? e.message : 'failed to load DRep');
    }
  }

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
    <Show when={!loading() || ov()} fallback={<p class="hint">Loading governance…</p>}>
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

        <div class="option-tabs">
          <button
            type="button"
            class={`option-tab ${tab() === 'proposals' ? 'option-tab-active' : ''}`}
            onClick={() => setTab('proposals')}
          >
            Proposals
          </button>
          <button
            type="button"
            class={`option-tab ${tab() === 'dreps' ? 'option-tab-active' : ''}`}
            onClick={() => setTab('dreps')}
          >
            DReps
          </button>
          <button
            type="button"
            class={`option-tab ${tab() === 'mydrep' ? 'option-tab-active' : ''}`}
            onClick={() => setTab('mydrep')}
          >
            My DRep
          </button>
        </div>

        <Switch>
          <Match when={tab() === 'proposals'}>
            <Show
              when={selectedProposalId()}
              fallback={
                <Show when={proposals().length > 0} fallback={<p class="hint">No governance proposals indexed by this node.</p>}>
                  <div class="col">
                    <For each={proposals()}>
                      {(p) => (
                        <button
                          type="button"
                          class="mini-card"
                          style={{ 'text-align': 'left', cursor: 'pointer', width: '100%' }}
                          onClick={() => void openProposal(p.id)}
                        >
                          <div class="row-between">
                            <span class="asset-name">{p.governanceType}</span>
                            <span class="note" style={{ margin: 0 }}>
                              {shortId(p.id, 10)}
                            </span>
                          </div>
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              }
            >
              <Show when={selectedProposal()} fallback={<p class="hint">Loading proposal…</p>}>
                {(d) => (
                  <div class="card">
                    <div class="row-between mb8">
                      <button type="button" class="btn btn-muted btn-sm" onClick={() => setSelectedProposal(null)}>
                        ← Back
                      </button>
                      <span class="note" style={{ margin: 0 }} title={selectedProposalId() ?? ''}>
                        {shortId(selectedProposalId() ?? '', 12)}
                      </span>
                    </div>
                    <Show
                      when={d().proposal}
                      fallback={<p class="hint">Proposal details not available from this node.</p>}
                    >
                      {(p) => (
                        <>
                          <div class="h3">{p().governanceType}</div>
                          <div class="col mb8">
                            <div class="note">Deposit {p().deposit ? `${formatAda(p().deposit ?? '0')} ₳` : '—'}</div>
                            <Show when={p().expiration !== undefined && p().expiration !== null}>
                              <div class="note">Expires epoch {p().expiration}</div>
                            </Show>
                            <Show when={p().ratifiedEpoch !== undefined && p().ratifiedEpoch !== null}>
                              <div class="note">Ratified epoch {p().ratifiedEpoch}</div>
                            </Show>
                            <Show when={p().enactedEpoch !== undefined && p().enactedEpoch !== null}>
                              <div class="note">Enacted epoch {p().enactedEpoch}</div>
                            </Show>
                            <Show when={p().droppedEpoch !== undefined && p().droppedEpoch !== null}>
                              <div class="note">Dropped epoch {p().droppedEpoch}</div>
                            </Show>
                            <Show when={p().expiredEpoch !== undefined && p().expiredEpoch !== null}>
                              <div class="note">Expired epoch {p().expiredEpoch}</div>
                            </Show>
                          </div>
                          <Show when={p().governanceDescription !== undefined}>
                            <div class="section-label">Action</div>
                            <pre class="codebox" style={{ 'white-space': 'pre-wrap', 'max-height': '160px', overflow: 'auto' }}>
                              {JSON.stringify(p().governanceDescription, null, 1)}
                            </pre>
                          </Show>

                          <div class="section-label mt8">Votes ({d().votes.length})</div>
                          <Show when={d().votes.length > 0} fallback={<p class="hint">No votes recorded.</p>}>
                            <div class="col mb8">
                              <For each={voteRows(d().votes)}>
                                {(v) => (
                                  <div class="note">
                                    {v.voterRole || 'voter'} {shortId(v.voter, 8)} → <b>{v.vote}</b>
                                  </div>
                                )}
                              </For>
                            </div>
                          </Show>

                          <Show
                            when={isDRep()}
                            fallback={
                              <p class="hint">
                                Register your wallet as a DRep (My DRep tab) to cast votes.
                              </p>
                            }
                          >
                            <div class="section-label">Cast vote</div>
                            <div class="btn-row">
                              <button
                                type="button"
                                class="btn btn-teal btn-sm"
                                disabled={busy() !== null}
                                onClick={() =>
                                  void build({
                                    kind: 'vote',
                                    votes: [{ txHash: p().txHash, certIndex: p().certIndex, vote: 'yes' }],
                                  })
                                }
                              >
                                Yes
                              </button>
                              <button
                                type="button"
                                class="btn btn-danger btn-sm"
                                disabled={busy() !== null}
                                onClick={() =>
                                  void build({
                                    kind: 'vote',
                                    votes: [{ txHash: p().txHash, certIndex: p().certIndex, vote: 'no' }],
                                  })
                                }
                              >
                                No
                              </button>
                              <button
                                type="button"
                                class="btn btn-muted btn-sm"
                                disabled={busy() !== null}
                                onClick={() =>
                                  void build({
                                    kind: 'vote',
                                    votes: [{ txHash: p().txHash, certIndex: p().certIndex, vote: 'abstain' }],
                                  })
                                }
                              >
                                Abstain
                              </button>
                            </div>
                          </Show>
                        </>
                      )}
                    </Show>
                  </div>
                )}
              </Show>
            </Show>
          </Match>

          <Match when={tab() === 'dreps'}>
            <Show
              when={selectedDrep()}
              fallback={
                <Show when={dreps().length > 0} fallback={<p class="hint">No DReps indexed by this node.</p>}>
                  <div class="col">
                    <For each={dreps()}>
                      {(d) => (
                        <button
                          type="button"
                          class="mini-card"
                          style={{ 'text-align': 'left', cursor: 'pointer', width: '100%' }}
                          onClick={() => void openDrep(d)}
                        >
                          <div class="row-between">
                            <span class="asset-name ellipsis">{drepName(d.id)}</span>
                            <span class="price-mono">{formatAda(d.amount)} ₳</span>
                          </div>
                          <div class="note" style={{ margin: 0 }}>
                            {d.retired ? 'retired' : d.expired ? 'expired' : d.active === false ? 'inactive' : 'active'}
                            {d.hasScript ? ' · script' : ''}
                          </div>
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              }
            >
              {(sel) => (
                <div class="card">
                  <div class="row-between mb8">
                    <button type="button" class="btn btn-muted btn-sm" onClick={() => setSelectedDrep(null)}>
                      ← Back
                    </button>
                    <span class="price-mono">{formatAda(sel().row.amount)} ₳</span>
                  </div>
                  <div class="h3 ellipsis" title={sel().row.id}>
                    {drepName(sel().row.id)}
                  </div>
                  <code class="smallbox">{sel().row.id}</code>
                  <div class="col mt6 mb8">
                    <div class="note">
                      {sel().row.retired ? 'retired' : sel().row.expired ? 'expired' : sel().row.active === false ? 'inactive' : 'active'}
                      {sel().row.activeEpoch !== undefined ? ` · active since epoch ${sel().row.activeEpoch}` : ''}
                      {sel().row.lastActiveEpoch !== undefined ? ` · last voted epoch ${sel().row.lastActiveEpoch}` : ''}
                    </div>
                    <Show when={sel().row.metadataUrl}>
                      <div class="note ellipsis">Metadata: {sel().row.metadataUrl}</div>
                    </Show>
                  </div>

                  <div class="section-label">Votes ({sel().detail.votes.length})</div>
                  <Show when={sel().detail.votes.length > 0} fallback={<p class="hint">No votes recorded.</p>}>
                    <div class="col mb8">
                      <For each={voteRows(sel().detail.votes)}>
                        {(v) => (
                          <div class="note">
                            {v.proposalId ? shortId(v.proposalId, 10) : shortId(v.txHash, 10)} → <b>{v.vote}</b>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>

                  <div class="section-label">Delegators ({sel().detail.delegators.length})</div>
                  <Show when={sel().detail.delegators.length > 0} fallback={<p class="hint">No delegators.</p>}>
                    <div class="col mb8">
                      <For each={sel().detail.delegators.slice(0, 10)}>
                        {(g) => (
                          <div class="row-between note" style={{ margin: 0 }}>
                            <span class="mono" title={g.address}>
                              {shortId(g.address, 10)}
                            </span>
                            <span class="price-mono">{formatAda(g.amount)} ₳</span>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>

                  <button
                    type="button"
                    class="btn btn-primary btn-block"
                    disabled={busy() !== null}
                    onClick={() => void build({ kind: 'delegate-vote', drepId: sel().row.id })}
                  >
                    {busy() === 'delegate-vote' ? 'Building…' : 'Delegate vote to this DRep'}
                  </button>
                </div>
              )}
            </Show>
          </Match>

          <Match when={tab() === 'mydrep'}>
            <Show when={ov()} fallback={<p class="hint">Loading…</p>}>
              {(o) => (
                <div class="card">
                  <div class="section-label">My DRep key</div>
                  <code class="smallbox">{o().drepId}</code>
                  <Show
                    when={isDRep()}
                    fallback={
                      <>
                        <p class="hint">
                          Not registered as a DRep. Registering locks a {formatAda(o().drepDeposit)} ₳ deposit and
                          lets this wallet vote on proposals.
                        </p>
                        <button
                          type="button"
                          class="btn btn-primary btn-block"
                          disabled={busy() !== null}
                          onClick={() => void build({ kind: 'drep-register' })}
                        >
                          {busy() === 'drep-register' ? 'Building…' : 'Register as a DRep'}
                        </button>
                      </>
                    }
                  >
                    <p class="hint">
                      Registered DRep{o().drep?.amount ? ` · ${formatAda(o().drep?.amount ?? '0')} ₳ voting power` : ''}.
                    </p>
                    <button
                      type="button"
                      class="btn btn-danger btn-block"
                      disabled={busy() !== null}
                      onClick={() => void build({ kind: 'drep-retire' })}
                    >
                      {busy() === 'drep-retire' ? 'Building…' : 'Retire DRep'}
                    </button>
                  </Show>
                </div>
              )}
            </Show>
          </Match>
        </Switch>
      </Show>
    </Show>
  );
}
