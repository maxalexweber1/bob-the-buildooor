// Review + approve step for any governance/delegation tx built by `buildGovTx`. Shows what the tx
// actually does (certificates, vote choices, reward withdrawal, fee) before the user signs — the
// wallet never blind-signs (CLAUDE.md §1.5). Submission reuses the send flow's pending/approve path.
import { createSignal, For, Show } from 'solid-js';
import { wallet } from '../shared/walletClient';
import type { BuiltTx } from '../shared/internal';
import { formatAda } from './ui';

export function TxReview(props: { built: BuiltTx; onClose: () => void }) {
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [txHash, setTxHash] = createSignal<string | null>(null);
  const s = () => props.built.summary;

  async function approve() {
    setBusy(true);
    setError(null);
    try {
      const res = await wallet.approveSend(props.built.id);
      setTxHash(res.txHash);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'transaction failed');
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    await wallet.cancelSend().catch(() => undefined);
    props.onClose();
  }

  return (
    <div class="card">
      <div class="section-label">Review transaction</div>
      <Show when={s().certificates.length > 0}>
        <div class="col mb6">
          <For each={s().certificates}>{(c) => <div class="note">{c.description}</div>}</For>
        </div>
      </Show>
      <Show when={s().governance.votes.length > 0}>
        <div class="col mb6">
          <For each={s().governance.votes}>
            {(v) => (
              <div class="note">
                Vote <b>{v.vote}</b> on {v.proposalRef}
              </div>
            )}
          </For>
        </div>
      </Show>
      <Show when={s().withdrawals.length > 0}>
        <div class="col mb6">
          <For each={s().withdrawals}>
            {(w) => (
              <div class="note">
                Withdraw <b>{formatAda(w.amount)} ₳</b> rewards to {w.rewardAddress.slice(0, 18)}…
              </div>
            )}
          </For>
        </div>
      </Show>

      <div class="row-between mt8">
        <span class="hint" style={{ margin: 0 }}>
          Fee
        </span>
        <span class="price-mono">{formatAda(s().fee)} ₳</span>
      </div>

      <Show when={error()}>
        <p class="warn">{error()}</p>
      </Show>

      <Show
        when={txHash() === null}
        fallback={
          <div class="mt8">
            <p class="ok-text">Submitted ✓</p>
            <code class="smallbox">{txHash()}</code>
            <button type="button" class="btn btn-muted btn-block mt8" onClick={() => props.onClose()}>
              Close
            </button>
          </div>
        }
      >
        <div class="btn-row">
          <button type="button" class="btn btn-muted" disabled={busy()} onClick={() => void cancel()}>
            Cancel
          </button>
          <button type="button" class="btn btn-primary" disabled={busy()} onClick={() => void approve()}>
            {busy() ? 'Submitting…' : 'Approve & Submit'}
          </button>
        </div>
      </Show>
    </div>
  );
}
