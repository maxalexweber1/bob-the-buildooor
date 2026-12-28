// dApp approval prompt (T4.1/T4.3/T4.5). Opened as a popup WINDOW (#approve) by the background for a
// gated action — connect, signTx (decoded summary), or signData (address + payload). Renders all
// untrusted strings as text nodes only (CLAUDE.md §1.8); decode-before-sign for signTx (§1.5).
// Closing the window counts as a decline.
import { createSignal, For, onSettled, Show } from 'solid-js';
import { wallet } from '../shared/walletClient';
import {
  approvalStorageKey,
  type PendingApproval,
  type TxSummary,
  type BulkTxItem,
  type BulkSignApprovalPayload,
} from '../shared/internal';
import { formatAda } from './ui';
import { cip67LabelName } from '../core/cip67';
import { fromHex } from '../core/crypto/encoding';

export function Connect() {
  const [pending, setPending] = createSignal<PendingApproval | null | undefined>(undefined);

  // Load exactly the request this window was opened for (reqId in the URL hash), never "the latest"
  // pending one — otherwise two overlapping prompts could show/answer each other's request (review #1).
  // A signTx prompt may open BEFORE its summary is decoded (payloadPending — the window appears
  // instantly, the background fills the payload in): watch the record's session-storage key and
  // re-fetch when the background updates it, so the spinner swaps to the summary without polling.
  onSettled(() => {
    const reqId = approvalReqIdFromHash();
    if (!reqId) {
      setPending(null);
      return;
    }
    const key = approvalStorageKey(reqId);
    const load = () => wallet.getPendingApproval(reqId).then(setPending).catch(() => setPending(null));
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      // Only react to this request's record being UPDATED. Its removal means the request was
      // answered/cancelled — the window is closing anyway, don't blank the UI mid-close.
      if (area === 'session' && changes[key]?.newValue !== undefined) void load();
    };
    chrome.storage.onChanged.addListener(onChanged);
    void load(); // subscribe FIRST so an update between fetch and response is never missed
    return () => chrome.storage.onChanged.removeListener(onChanged);
  });

  return (
    <Show when={pending() === undefined} fallback={
      <Show when={pending()} fallback={<main style={{ padding: '16px' }}>No pending request.</main>}>
        {(p) => <ApprovalBody p={p()} />}
      </Show>
    }>
      <main style={{ padding: '16px' }}>Loading…</main>
    </Show>
  );
}

/** The approval prompt body — mounted once the pending record has loaded (static per window). */
function ApprovalBody(props: { p: PendingApproval }) {
  const cur = () => props.p;
  const [busy, setBusy] = createSignal(false);

  async function respond(approved: boolean) {
    if (busy()) return;
    setBusy(true);
    try {
      await wallet.respondApproval(cur().reqId, approved);
    } finally {
      window.close();
    }
  }

  // Decode-before-sign (§1.5): while the background is still decoding the tx, only a spinner is
  // shown and the approve button stays DISABLED — there is nothing reviewable to approve yet.
  // (The background's respondApproval enforces this too; the UI state is not the only gate.)
  const decoding = () => cur().payloadPending === true;

  return (
    <main style={{ padding: '16px' }}>
      <h1 class="h1" style={{ margin: '0 0 4px' }}>{title(cur().type)}</h1>
      <code class="origin-box">{cur().origin}</code>

      <Show when={cur().type === 'connect'}>
        <p class="hint">
          This site will be able to see your addresses, balance, and UTxOs, and request signatures — each
          signature still needs your approval.
        </p>
      </Show>
      <Show when={cur().type === 'signTx'}>
        <Show when={decoding()} fallback={<SignTxBody summary={cur().payload as TxSummary} />}>
          <DecodingSpinner />
        </Show>
      </Show>
      <Show when={cur().type === 'signTxs'}>
        <Show when={decoding()} fallback={<SignTxsBody payload={cur().payload as BulkSignApprovalPayload} />}>
          <DecodingSpinner />
        </Show>
      </Show>
      <Show when={cur().type === 'signData'}>
        <SignDataBody payload={cur().payload as { address: string; payloadHex: string }} />
      </Show>

      <div class="btn-row" style={{ 'margin-top': '14px' }}>
        <button
          type="button"
          class={`btn btn-primary ${decoding() ? 'btn-disabled' : ''}`}
          style={{ flex: 1, ...(decoding() ? { background: 'var(--surface-600)', color: 'var(--muted)' } : {}) }}
          disabled={busy() || decoding()}
          onClick={() => void respond(true)}
        >
          {approveLabel(cur().type)}
        </button>
        <button type="button" class="btn btn-muted" style={{ flex: 1 }} disabled={busy()} onClick={() => void respond(false)}>
          Reject
        </button>
      </div>
    </main>
  );
}

/** Shown while the background resolves inputs / decodes the tx. */
function DecodingSpinner() {
  return (
    <div style={{ 'text-align': 'center', padding: '28px 0' }}>
      <div class="spinner" aria-label="Decoding transaction" />
      <p class="hint">Decoding transaction — resolving inputs on-chain…</p>
      <p class="hint">You can review and sign once the full summary is shown.</p>
    </div>
  );
}

function SignTxBody(props: { summary: TxSummary }) {
  const s = () => props.summary;
  const recipients = () => s().outputs.filter((o) => !o.isOwn);
  // Render EVERY own output, not just the first — and include their assets — so value (esp. tokens)
  // routed back across multiple wallet addresses is never hidden from the user (review #2 / §1.5).
  const change = () => s().outputs.filter((o) => o.isOwn);
  return (
    <div>
      <p class="hint">Review what this transaction does before signing:</p>
      <For each={recipients()}>
        {(o) => (
          <div class="mb8">
            <div class="section-label">Sends to</div>
            <code class="smallbox">{o.address}</code>
            <div style={{ 'font-weight': 700 }}>{formatAda(o.value.lovelace)} ₳</div>
            <AssetRows assets={o.value.assets} />
          </div>
        )}
      </For>
      <MintRows mint={s().mint} />
      <WithdrawalRows withdrawals={s().withdrawals} />
      <CertRows certs={s().certificates} />
      <GovernanceRows governance={s().governance} />
      <MessageRows message={s().message} />
      <div class="row-between mt4">
        <span>Network fee</span>
        <span class="price-mono">{formatAda(s().fee)} ₳</span>
      </div>
      <For each={change()}>
        {(o) => (
          <div style={{ 'margin-top': '4px' }}>
            <div class="row-between mt4">
              <span>Change (back to you)</span>
              <span class="price-mono">{formatAda(o.value.lovelace)} ₳</span>
            </div>
            <AssetRows assets={o.value.assets} />
          </div>
        )}
      </For>
      {s().unresolvedInputs > 0 && (
        <p class="warn">⚠ {s().unresolvedInputs} input(s) could not be resolved for display.</p>
      )}
      <CollateralRows summary={s()} />
      <ReferenceInputRows refs={s().referenceInputs} />
      <NodeEvalRows nodeEval={s().nodeEval} />
      <TxFlagsWarning flags={s().flags} />
    </div>
  );
}

/**
 * CIP-103 bulk signing (T6.5): ONE approval for N transactions. Every tx is rendered in full with the
 * same decoder as a single signTx — a batch is never blind-signed (CLAUDE.md §1.5), and the header
 * states plainly that approving signs all of them. Chaining and same-input conflicts are labelled per
 * transaction so "one approval" never hides what the batch actually does.
 */
function SignTxsBody(props: { payload: BulkSignApprovalPayload }) {
  const items = () => props.payload?.items ?? [];
  const totalFee = () => items().reduce((sum, it) => sum + BigInt(it.summary.fee), 0n).toString();
  return (
    <div>
      <p class="danger-box">
        ⚠ This site asks you to sign <b>{items().length} transactions</b> at once. Approving signs{' '}
        <b>every one of them</b>. Scroll through and review each before you decide.
      </p>
      <div class="row-between mt4">
        <span>Total network fees</span>
        <span style={{ 'font-weight': 700 }}>{formatAda(totalFee())} ₳</span>
      </div>
      <div style={{ 'max-height': '340px', 'overflow-y': 'auto', 'margin-top': '6px' }}>
        <For each={items()}>
          {(it, i) => <BulkTxCard item={it} index={i()} total={items().length} />}
        </For>
      </div>
    </div>
  );
}

function BulkTxCard(props: { item: BulkTxItem; index: number; total: number }) {
  const humanList = (idx: number[]) => idx.map((n) => `#${n + 1}`).join(', ');
  const item = () => props.item;
  return (
    <div class="mini-card">
      <div class="h4" style={{ 'margin-top': 0 }}>
        Transaction {props.index + 1} of {props.total}
        {item().partialSign ? ' — partial signature' : ''}
      </div>
      {item().dependsOn.length > 0 && (
        <div class="info-box" style={{ 'font-size': '12px', 'margin-top': '4px' }}>
          🔗 Chained: spends output(s) of transaction {humanList(item().dependsOn)} in this batch — it can
          only settle after those do.
        </div>
      )}
      {item().conflictsWith.length > 0 && (
        <div class="warn-box">
          ⚠ Spends the same input(s) as transaction {humanList(item().conflictsWith)} — only one of them
          can ever settle on-chain.
        </div>
      )}
      <SignTxBody summary={item().summary} />
    </div>
  );
}

/**
 * Collateral at risk — forfeited if the tx's Plutus scripts fail phase-2 validation on-chain. Never
 * approvable invisibly (CLAUDE.md §1.5): every collateral input is shown
 * with its value and whether it is the user's own money.
 */
function CollateralRows(props: { summary: TxSummary }) {
  const s = () => props.summary;
  const cols = () => s().collateralInputs;
  const unresolved = () => s().unresolvedCollateralInputs;
  const total = () => s().totalCollateral;
  const ret = () => s().collateralReturn;
  const visible = () => cols().length > 0 || unresolved() > 0 || total() !== undefined;
  return (
    <Show when={visible()}>
      <div class="warn-box">
        <div class="h4" style={{ color: '#ffd9a0' }}>⚠ Collateral — at risk if script validation fails</div>
        <For each={cols()}>
          {(c) => (
            <div>
              <code class="smallbox">{c.address}</code>
              <div class="row-between mt4">
                <span>{c.isOwn ? 'Your funds' : 'Not your funds'}</span>
                <span style={{ 'font-weight': 700 }}>{formatAda(c.value.lovelace)} ₳</span>
              </div>
            </div>
          )}
        </For>
        {unresolved() > 0 && (
          <p class="warn">
            ⚠ {unresolved()} collateral input(s) could not be resolved — the value at risk is unknown.
          </p>
        )}
        <Show when={total()}>
          {(t) => (
            <div class="row-between mt4">
              <span>Maximum forfeited on failure</span>
              <span style={{ 'font-weight': 700 }}>{formatAda(t())} ₳</span>
            </div>
          )}
        </Show>
        <Show when={ret()}>
          {(r) => (
            <div class="row-between mt4">
              <span>Returned on failure ({r().isOwn ? 'to you' : 'NOT to you'})</span>
              <span>{formatAda(r().value.lovelace)} ₳</span>
            </div>
          )}
        </Show>
      </div>
    </Show>
  );
}

/** Reference inputs (CIP-31) are read-only — the tx reads them but does NOT spend them. */
function ReferenceInputRows(props: { refs: TxSummary['referenceInputs'] }) {
  return (
    <Show when={props.refs.length > 0}>
      <div style={{ 'margin-top': '6px' }}>
        <div class="section-label">References {props.refs.length} input(s) (read-only, not spent)</div>
        <For each={props.refs}>{(r) => <code class="smallbox">{r}</code>}</For>
      </div>
    </Show>
  );
}

/**
 * Plutus cross-check: when the tx carries scripts, we re-run them on the user's OWN node (Ogmios) and
 * show the authoritative ex-units — "verify against your node, not the dApp's claim". `unavailable`
 * (no node / inputs unresolvable) is a neutral nudge, not a block — the tx is still signable.
 */
function NodeEvalRows(props: { nodeEval: TxSummary['nodeEval'] }) {
  return (
    <Show when={props.nodeEval} fallback={null}>
      {(n) => (
        <div>
          {n().status === 'unavailable' ? (
            <div class="warn-box">
              🧪 This transaction runs Plutus scripts, not verified on your node. {n().message ?? ''}
            </div>
          ) : (
            <div class="ok-box">
              <div class="h4" style={{ color: '#bbf7d0' }}>✓ Verified on your node — script execution units</div>
              <For each={n().redeemers}>
                {(r) => (
                  <div class="row-between mt4">
                    <span>{r.purpose} #{r.index}</span>
                    <span>{r.memory.toLocaleString()} mem / {r.cpu.toLocaleString()} cpu</span>
                  </div>
                )}
              </For>
            </div>
          )}
        </div>
      )}
    </Show>
  );
}

/** Render an output's native-asset lines (token name best-effort, else truncated hex). */
function AssetRows(props: { assets: TxSummary['outputs'][number]['value']['assets'] }) {
  return (
    <For each={props.assets}>
      {(a) => {
        const badge = a.cip67Label === undefined ? undefined : cip67LabelName(a.cip67Label);
        return (
          <div class="note" style={{ margin: 0 }}>
            {(a.assetNameUtf8 ?? `${a.assetNameHex.slice(0, 12)}…`)}
            {badge ? ` [${badge}]` : ''}: {a.quantity}
          </div>
        );
      }}
    </For>
  );
}

/** Decoded mint/burn — a negative quantity is a burn (review #2: don't blind-sign a mint). */
function MintRows(props: { mint: TxSummary['mint'] }) {
  return (
    <Show when={props.mint.length > 0}>
      <div style={{ 'margin-top': '6px' }}>
        <div class="section-label">Mints / burns tokens</div>
        <For each={props.mint}>
          {(a) => {
            const burn = a.quantity.startsWith('-');
            const name = a.assetNameUtf8 ?? `${a.assetNameHex.slice(0, 12)}…`;
            return (
              <div class="note" style={{ color: burn ? '#ef4444' : '#22c55e' }}>
                {burn ? 'Burn' : 'Mint'} {name}: {a.quantity}{' '}
                <span class="dim">({a.policyId.slice(0, 12)}…)</span>
              </div>
            );
          }}
        </For>
      </div>
    </Show>
  );
}

/** Decoded reward withdrawals — surface destination + amount, not a boolean (review #2). */
function WithdrawalRows(props: { withdrawals: TxSummary['withdrawals'] }) {
  return (
    <Show when={props.withdrawals.length > 0}>
      <div style={{ 'margin-top': '6px' }}>
        <div class="section-label">Withdraws staking rewards</div>
        <For each={props.withdrawals}>
          {(w) => (
            <div>
              <code class="smallbox">{w.rewardAddress}</code>
              <div style={{ 'font-weight': 700 }}>{formatAda(w.amount)} ₳</div>
            </div>
          )}
        </For>
      </div>
    </Show>
  );
}

/** Decoded certificates (stake + Conway/CIP-95 governance) — so a gov tx is never blind-signed. */
function CertRows(props: { certs: TxSummary['certificates'] }) {
  return (
    <Show when={props.certs.length > 0}>
      <div style={{ 'margin-top': '6px' }}>
        <div class="section-label">Certificates</div>
        <For each={props.certs}>{(c) => <div class="note">{c.description}</div>}</For>
      </div>
    </Show>
  );
}

/** Governance presence: decoded vote choices + proposal count (CIP-1694). */
function GovernanceRows(props: { governance: TxSummary['governance'] }) {
  const g = () => props.governance;
  return (
    <Show when={g().hasVotes || g().proposals > 0}>
      <div style={{ 'margin-top': '6px' }}>
        <div class="section-label">Governance</div>
        {g().hasVotes && g().votes.length === 0 && <div class="note">Casts governance vote(s)</div>}
        <For each={g().votes}>
          {(v) => (
            <div class="note">
              Vote <b>{v.vote}</b> on {v.proposalRef}
            </div>
          )}
        </For>
        {g().proposals > 0 && <div class="note">Submits {g().proposals} governance proposal(s)</div>}
      </div>
    </Show>
  );
}

/**
 * Decoded CIP-20 message/memo (label 674). Rendered as text nodes only — never innerHTML — since the
 * content is attacker-controlled (CLAUDE.md §8). CIP-83 encrypted bodies are labelled, not shown as
 * if they were readable plaintext.
 */
function MessageRows(props: { message: TxSummary['message'] }) {
  return (
    <Show when={props.message}>
      {(m) => (
        <div style={{ 'margin-top': '6px' }}>
          <div class="section-label">Message{m().encrypted ? ' (encrypted — not decoded)' : ''}</div>
          <Show
            when={!(m().encrypted && m().lines.length === 0)}
            fallback={<div class="note">🔒 This message is encrypted; its contents cannot be shown.</div>}
          >
            <For each={m().lines}>
              {(line) => (
                <div class="smallbox">
                  {m().encrypted ? '🔒 ' : ''}
                  {line}
                </div>
              )}
            </For>
          </Show>
        </div>
      )}
    </Show>
  );
}

/** Surfaces tx components this build doesn't fully decode yet — so the user is never blind to them. */
function TxFlagsWarning(props: { flags: TxSummary['flags'] }) {
  const present = () =>
    [props.flags.metadata && 'metadata', props.flags.requiredSigners && 'extra required signer(s)'].filter(
      (x): x is string => Boolean(x),
    );
  return (
    <Show when={present().length > 0}>
      <p class="danger-box">
        ⚠ This transaction also contains: <b>{present().join(', ')}</b>. These are not yet decoded in detail
        — only approve if you fully trust this site.
      </p>
    </Show>
  );
}

function SignDataBody(props: { payload: { address: string; payloadHex: string; signerKind?: 'payment' | 'stake' | 'drep' } }) {
  const p = () => props.payload;
  const text = () => decodeHexText(p().payloadHex);
  const governance = () => p().signerKind === 'drep' || p().signerKind === 'stake';
  return (
    <div>
      <Show when={governance()}>
        <p class="info-box" style={{ 'font-size': '12px' }}>
          🗳 <b>Governance signing (CIP-95).</b> This signs with your{' '}
          {p().signerKind === 'drep' ? 'DRep key' : 'stake key'} — not a payment address. Governance
          dApps request this for DRep registration, updates or vote authorization. Only approve if you
          initiated a governance action on this site.
        </p>
      </Show>
      <p class="hint">This site asks you to sign a message with your key:</p>
      <div class="section-label">{p().signerKind === 'drep' ? 'DRep ID' : 'Signing address'}</div>
      <code class="smallbox">{p().address}</code>
      <div class="section-label">Message</div>
      <code class="smallbox">{text() ?? `0x${p().payloadHex}`}</code>
    </div>
  );
}

function title(t: PendingApproval['type']): string {
  if (t === 'connect') return 'Connection request';
  if (t === 'signTx') return 'Signature request';
  if (t === 'signTxs') return 'Bulk signature request';
  return 'Sign message';
}
function approveLabel(t: PendingApproval['type']): string {
  if (t === 'connect') return 'Connect';
  if (t === 'signTxs') return 'Sign all';
  return 'Sign';
}

/** Extract the reqId from the approval window's URL hash, e.g. "#approve?req=<uuid>". */
function approvalReqIdFromHash(): string {
  const query = window.location.hash.split('?')[1] ?? '';
  return new URLSearchParams(query).get('req') ?? '';
}

/** Decode hex → UTF-8 only if printable; otherwise show hex. Uses the STRICT fromHex so the popup
 *  never renders a "decoded" text that differs from the bytes the wallet will sign. */
function decodeHexText(hex: string): string | null {
  try {
    const s = new TextDecoder('utf-8', { fatal: true }).decode(fromHex(hex));
    return /^[\x20-\x7e\s]+$/.test(s) && s.length > 0 ? s : null;
  } catch {
    return null;
  }
}
