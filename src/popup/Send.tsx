// Send flow (T3.4): enter recipient + amount → REVIEW (decoded human-readable summary) → approve →
// submit → confirmation. The approval step renders what the tx actually does (CLAUDE.md §1.5: never
// approve an opaque blob). Approval references the built tx's id, so the signed tx == the one shown.
import { createEffect, createSignal, onSettled, Show } from 'solid-js';
import { wallet } from '../shared/walletClient';
import { invalidate } from './store';
import type { BuiltTx, TxStatus, ResolvedHandle } from '../shared/internal';
import type { AssetBalance } from '../core/balance';
import { cip67LabelName } from '../core/cip67';
import { looksLikeHandle } from '../core/handle';
import FoldSend from '../ui/solidbits/FoldSend/FoldSend';
import { formatAda } from './ui';

/** One native-asset line in the review: stripped/decoded name + CIP-67 class badge + quantity. */
function AssetLine(props: { a: AssetBalance }) {
  const name = () => props.a.assetNameUtf8 ?? `${props.a.assetNameHex.slice(0, 12)}…`;
  const badge = () => (props.a.cip67Label === undefined ? undefined : cip67LabelName(props.a.cip67Label));
  return (
    <div class="note" style={{ 'font-size': '12px' }}>
      {name()}
      {badge() ? ` [${badge()}]` : ''}: {props.a.quantity}
    </div>
  );
}

/** Soft cap for the optional CIP-20 memo input (the background enforces the byte limit too). */
const MEMO_MAX_CHARS = 256;

/** Parse a decimal ADA string to integer lovelace. Throws on malformed input. */
function adaToLovelace(ada: string): string {
  const t = ada.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(t)) throw new Error('invalid amount');
  const parts = t.split('.');
  const whole = parts[0] ?? '0';
  const frac = parts[1] ?? '';
  return (BigInt(whole) * 1_000_000n + BigInt((frac + '000000').slice(0, 6))).toString();
}

const msg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');

export function Send(props: { onBack: () => void }) {
  const [to, setTo] = createSignal('');
  const [amount, setAmount] = createSignal('');
  const [memo, setMemo] = createSignal('');
  const [built, setBuilt] = createSignal<BuiltTx | null>(null);
  const [txHash, setTxHash] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  // ADA Handle resolution (T8.1): when the recipient is a `$handle`, resolve it to the current holder
  // and show that address for the user to verify. We send to the concrete resolved address the user saw
  // (WYSIWYG) — never the raw handle — so there's no gap between what's approved and where funds go.
  const [resolved, setResolved] = createSignal<ResolvedHandle | null>(null);
  const [resolving, setResolving] = createSignal(false);
  const [resolveErr, setResolveErr] = createSignal<string | null>(null);

  const trimmed = () => to().trim();
  const isHandle = () => looksLikeHandle(trimmed());
  const validAddr = () => !isHandle() && /^addr(_test)?1[0-9a-z]{20,}$/.test(trimmed());
  // The address funds will actually go to: the resolved holder for a handle, else the literal address.
  const recipient = () => (isHandle() ? resolved()?.address : validAddr() ? trimmed() : undefined);
  const validAmount = () => {
    try {
      return BigInt(adaToLovelace(amount())) > 0n;
    } catch {
      return false;
    }
  };
  const canReview = () => recipient() !== undefined && validAmount() && !busy() && !resolving();

  // Debounced resolve: re-run whenever the handle text settles. No persistent cache — each settled edit
  // hits the provider fresh (handles are transferable NFTs; a stale holder could misdirect funds).
  createEffect(
    () => ({ t: trimmed(), h: isHandle() }),
    (v) => {
      if (!v.h) {
        setResolved(null);
        setResolveErr(null);
        setResolving(false);
        return;
      }
      setResolved(null);
      setResolveErr(null);
      setResolving(true);
      let active = true;
      const timer = setTimeout(() => {
        void wallet
          .resolveHandle(v.t)
          .then((r) => {
            if (active) setResolved(r);
          })
          .catch((e) => {
            if (active) setResolveErr(msg(e));
          })
          .finally(() => {
            if (active) setResolving(false);
          });
      }, 400);
      return () => {
        active = false;
        clearTimeout(timer);
      };
    },
  );

  async function review() {
    const r = recipient();
    if (!r) return;
    setBusy(true);
    setError(null);
    try {
      const note = memo().trim();
      setBuilt(await wallet.buildSend(r, adaToLovelace(amount()), note.length > 0 ? note : undefined));
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  }

  async function confirm(): Promise<void> {
    const b = built();
    if (!b) return;
    setBusy(true);
    setError(null);
    try {
      setTxHash((await wallet.approveSend(b.id)).txHash);
      // Balance/history/UTxOs just changed — drop the popup's cached views so returning to the
      // dashboard fetches fresh data instead of briefly showing the pre-send balance.
      invalidate();
    } catch (e) {
      setError(msg(e));
      throw e; // lets FoldSend show its retry state
    } finally {
      setBusy(false);
    }
  }

  async function reject() {
    await wallet.cancelSend().catch(() => undefined);
    setBuilt(null);
    setError(null);
  }

  return (
    <Show
      when={txHash()}
      fallback={
        <Show
          when={built()}
          fallback={
            <div>
              <h2 class="h2">Send</h2>
              <label class="label">Recipient address or $handle</label>
              <textarea
                class="input input-mono"
                value={to()}
                onInput={(e) => setTo(e.currentTarget.value)}
                rows={3}
                spellcheck={false}
              />
              <p class="note">
                Enter an address, or an ADA Handle like <code>$alice</code>. Double-check it — clipboard
                malware can swap a pasted address. You'll confirm the full address on the next screen.
              </p>
              <Show when={isHandle()}>
                <div class="mb6">
                  {resolving() && <p class="note" style={{ margin: 0 }}>Resolving handle…</p>}
                  {resolved() && !resolving() && (
                    <div>
                      <div class="ok-text">${resolved()?.handle} → current holder ✓</div>
                      <code class="codebox">{resolved()?.address}</code>
                    </div>
                  )}
                  {resolveErr() && !resolving() && <p class="warn">{resolveErr()}</p>}
                </div>
              </Show>
              <label class="label">Amount (₳)</label>
              <input
                class="input"
                value={amount()}
                onInput={(e) => setAmount(e.currentTarget.value)}
                inputmode="decimal"
                placeholder="0.0"
              />
              <label class="label">Message (optional)</label>
              <input
                class="input"
                value={memo()}
                onInput={(e) => setMemo(e.currentTarget.value)}
                maxlength={MEMO_MAX_CHARS}
                placeholder="A note attached on-chain (CIP-20)"
              />
              <p class="note">
                Public &amp; permanent — stored on-chain in the transaction, visible to everyone.
              </p>
              {error() && <p class="warn">{error()}</p>}
              <div class="btn-row">
                <button type="button" class="btn btn-primary" disabled={!canReview()} onClick={() => void review()}>
                  {busy() ? 'Building…' : 'Review'}
                </button>
                <button type="button" class="btn btn-muted" onClick={() => props.onBack()}>
                  Back
                </button>
              </div>
            </div>
          }
        >
          {(b) => {
            const recipients = () => b().summary.outputs.filter((o) => !o.isOwn);
            const change = () => b().summary.outputs.filter((o) => o.isOwn);
            return (
              <div>
                <h2 class="h2">Review transaction</h2>
                {recipients().map((o) => (
                  <div class="mb10">
                    <div class="section-label">To</div>
                    <code class="codebox">{o.address}</code>
                    <div class="amount-big">{formatAda(o.value.lovelace)} ₳</div>
                    {o.value.assets.map((a) => (
                      <AssetLine a={a} />
                    ))}
                  </div>
                ))}
                {(b().summary.message?.lines.length ?? 0) > 0 && (
                  <div class="mb10">
                    <div class="section-label">Message (public, on-chain)</div>
                    {b().summary.message?.lines.map((line) => (
                      <code class="codebox">{line}</code>
                    ))}
                  </div>
                )}
                <div class="row-between mt4">
                  <span>Network fee</span>
                  <span class="price-mono">{formatAda(b().summary.fee)} ₳</span>
                </div>
                {change().map((o) => (
                  <div>
                    <div class="row-between mt4">
                      <span>Change (back to you)</span>
                      <span class="price-mono">{formatAda(o.value.lovelace)} ₳</span>
                    </div>
                    {o.value.assets.map((a) => (
                      <AssetLine a={a} />
                    ))}
                  </div>
                ))}
                {b().summary.unresolvedInputs > 0 && (
                  <p class="warn">⚠ {b().summary.unresolvedInputs} input(s) could not be resolved for display.</p>
                )}
                {error() && <p class="warn">{error()}</p>}
                <div class="btn-row">
                  <FoldSend
                    label="Approve & Send"
                    pendingLabel="Sending…"
                    successLabel="Sent"
                    retryLabel="Retry"
                    width={160}
                    height={40}
                    radius={8}
                    background="#f59e0b"
                    color="#14120a"
                    disabled={busy()}
                    onSend={() => confirm()}
                  />
                  <button type="button" class="btn btn-muted" style={{ flex: 1 }} disabled={busy()} onClick={() => void reject()}>
                    Reject
                  </button>
                </div>
              </div>
            );
          }}
        </Show>
      }
    >
      {(hash) => <Submitted txHash={hash()} onBack={() => props.onBack()} />}
    </Show>
  );
}

/** Submitted view: polls tx status until confirmed (T3.4 "confirmation surfaced"). */
function Submitted(props: { txHash: string; onBack: () => void }) {
  const [status, setStatus] = createSignal<TxStatus>('pending');

  onSettled(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const s = await wallet.getTxStatus(props.txHash);
        if (!active) return;
        setStatus(s);
        if (s === 'pending') timer = setTimeout(() => void poll(), 8000);
      } catch {
        /* keep last status */
      }
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  });

  const label = () =>
    status() === 'confirmed' ? 'Confirmed ✓' : status() === 'unknown' ? 'Submitted ✓' : 'Submitted — confirming…';
  return (
    <div>
      <h2 class="h2">{label()}</h2>
      <div class="section-label">Transaction hash</div>
      <code class="codebox">{props.txHash}</code>
      <button type="button" class="btn btn-primary mt12" onClick={() => props.onBack()}>
        Done
      </button>
    </div>
  );
}
