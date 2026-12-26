// Hardware-wallet manager (EXECUTION_PLAN T6.3 Ledger / T6.4 Trezor). Lives in the options page — a
// full tab — because Ledger's WebHID needs a user-gesture device chooser in a page context (the MV3
// SW can't call it, and the action popup dies when the native chooser steals focus). Trezor is the
// mirror image: its SDK runs in the SW and opens the Trezor-hosted popup, so those commands just go
// over the wallet client. Shared flow: pair → import the account xpub (watch-only, no keys in the
// browser) → balance/receive → send with the decoded summary shown FIRST (CLAUDE.md §1.5), then the
// device as the final signer + physical consent gate. Chain/device strings are text nodes only (§1.8).
import { createSignal, For, onSettled, Show } from 'solid-js';
import { wallet } from '../shared/walletClient';
import type { HwAccountView, HwBuiltTx, WalletOverview, SubmitResult } from '../shared/internal';
import { withLedger, readAccountXpub, signOnLedger } from './ledgerDevice';
import { formatAda } from '../popup/ui';

/** ADA text input → lovelace string. Decimal-string math — no floats near money. */
function adaToLovelace(ada: string): string | null {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(ada.trim());
  if (!m || m[1] === undefined) return null;
  const frac = (m[2] ?? '').padEnd(6, '0');
  return (BigInt(m[1]) * 1_000_000n + BigInt(frac)).toString();
}

export function Ledger() {
  const [accounts, setAccounts] = createSignal<HwAccountView[] | null>(null);
  const [selected, setSelected] = createSignal<HwAccountView | null>(null);
  const [status, setStatus] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);

  async function refresh() {
    try {
      setAccounts(await wallet.hwListAccounts());
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Failed to load hardware accounts');
    }
  }

  onSettled(() => {
    void refresh();
  });

  async function connectLedger() {
    setBusy(true);
    setStatus('Connect your Ledger, unlock it and open the Cardano app…');
    try {
      const xpub = await withLedger((app) => readAccountXpub(app, 0));
      const account = await wallet.hwImportAccount('ledger', xpub, 'Ledger');
      setStatus('Device paired ✓');
      await refresh();
      setSelected(account);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Pairing failed');
    } finally {
      setBusy(false);
    }
  }

  async function connectTrezor() {
    setBusy(true);
    setStatus('A Trezor Connect window will open — approve the export of the account public key…');
    try {
      const account = await wallet.hwTrezorPair();
      setStatus('Device paired ✓');
      await refresh();
      setSelected(account);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Pairing failed');
    } finally {
      setBusy(false);
    }
  }

  async function forget(id: string) {
    await wallet.hwForgetAccount(id);
    if (selected()?.id === id) setSelected(null);
    await refresh();
  }

  return (
    <section class="options-card">
      <h2 class="h2" style={{ margin: '0 0 4px' }}>Hardware wallets</h2>
      <p class="hint">
        Watch-only pairing: the wallet stores the account public key; private keys never leave the
        device, and every transaction is confirmed on its screen.
      </p>

      {status() && <p class="accent-text">{status()}</p>}

      <Show when={accounts()} fallback={<p class="hint">Loading…</p>}>
        <ul style={{ 'list-style': 'none', padding: 0, margin: '10px 0' }}>
          <For each={accounts() ?? []}>
            {(a) => (
              <li class="row" style={{ margin: '6px 0' }}>
                <button type="button" class="btn btn-secondary grow" style={{ 'text-align': 'left' }} onClick={() => setSelected(a)}>
                  {a.label} {selected()?.id === a.id ? '◂' : ''}
                </button>
                <button type="button" class="btn btn-danger btn-sm" onClick={() => void forget(a.id)}>
                  Forget
                </button>
              </li>
            )}
          </For>
        </ul>
        <div class="btn-row" style={{ 'margin-top': 0 }}>
          <button type="button" class="btn btn-primary" disabled={busy()} onClick={() => void connectLedger()}>
            Connect Ledger
          </button>
          <button type="button" class="btn btn-primary" disabled={busy()} onClick={() => void connectTrezor()}>
            Connect Trezor
          </button>
        </div>
      </Show>

      <Show when={selected()} keyed>
        {(account) => <LedgerAccount account={account} />}
      </Show>
    </section>
  );
}

function LedgerAccount(props: { account: HwAccountView }) {
  const [overview, setOverview] = createSignal<WalletOverview | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [sending, setSending] = createSignal(false);

  async function load() {
    setError(null);
    try {
      setOverview(await wallet.hwOverview(props.account.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load account');
    }
  }

  onSettled(() => {
    void load();
  });

  return (
    <div class="hr">
      <h3 class="h3">{props.account.label}</h3>
      {error() && <p class="error-text">{error()}</p>}
      <Show when={overview()} fallback={<p class="hint">Loading balance…</p>}>
        {(ov) => (
          <>
            <p class="amount-xl">{formatAda(ov().balance.lovelace)} ₳</p>
            {ov().balance.assets.length > 0 && <p class="hint">+ {ov().balance.assets.length} native asset(s)</p>}
            <p class="hint">
              Receive address (network: {ov().network}):
              <br />
              <code class="smallbox">{ov().receiveAddress}</code>
            </p>
            <div class="btn-row" style={{ 'margin-top': 0 }}>
              <button type="button" class="btn btn-secondary" onClick={() => void load()}>
                Refresh
              </button>
              <button type="button" class="btn btn-primary" onClick={() => setSending(true)}>
                Send
              </button>
            </div>
            <Show when={sending()}>
              <HwSend account={props.account} onDone={() => void load()} onClose={() => setSending(false)} />
            </Show>
          </>
        )}
      </Show>
    </div>
  );
}

function HwSend(props: { account: HwAccountView; onDone: () => void; onClose: () => void }) {
  const accountId = () => props.account.id;
  const [to, setTo] = createSignal('');
  const [ada, setAda] = createSignal('');
  const [built, setBuilt] = createSignal<HwBuiltTx | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [status, setStatus] = createSignal<string | null>(null);
  const [txHash, setTxHash] = createSignal<string | null>(null);

  async function build() {
    const lovelace = adaToLovelace(ada());
    if (lovelace === null) {
      setStatus('Enter a valid amount (up to 6 decimals).');
      return;
    }
    setBusy(true);
    setStatus(null);
    try {
      setBuilt(await wallet.hwBuildSend(accountId(), to().trim(), lovelace));
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Build failed');
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    await wallet.hwCancelSend().catch(() => undefined);
    setBuilt(null);
    props.onClose();
  }

  async function signAndSubmit() {
    const b = built();
    if (!b) return;
    setBusy(true);
    setStatus('Review and confirm the transaction on your device…');
    try {
      let res: SubmitResult;
      if (props.account.kind === 'trezor') {
        // Trezor: the SW drives the Trezor Connect popup, verifies the witnesses, and submits.
        res = await wallet.hwTrezorSign(b.id);
      } else {
        // Ledger: this page drives the device over WebHID; the SW verifies + submits.
        const { deviceTxHashHex, witnesses } = await withLedger((app) => signOnLedger(app, b.ledgerTx));
        setStatus('Submitting…');
        res = await wallet.hwSubmitSigned(b.id, deviceTxHashHex, witnesses);
      }
      setTxHash(res.txHash);
      setStatus(null);
      props.onDone();
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Signing failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Show
      when={txHash()}
      fallback={
        <Show
          when={built()}
          fallback={
            <div class="panel">
              <h4 class="h4">Send from {props.account.label}</h4>
              <input
                class="input input-mono"
                placeholder="Recipient address (addr…)"
                value={to()}
                onInput={(e) => setTo(e.currentTarget.value)}
              />
              <input
                class="input mt8"
                placeholder="Amount in ADA"
                value={ada()}
                onInput={(e) => setAda(e.currentTarget.value)}
              />
              {status() && <p class="error-text">{status()}</p>}
              <div class="btn-row">
                <button
                  type="button"
                  class="btn btn-primary"
                  disabled={busy() || !to() || !ada()}
                  onClick={() => void build()}
                >
                  {busy() ? 'Building…' : 'Continue'}
                </button>
                <button type="button" class="btn btn-secondary" disabled={busy()} onClick={() => void cancel()}>
                  Cancel
                </button>
              </div>
            </div>
          }
        >
          {(b) => (
            <div class="panel">
              <h4 class="h4">Review transaction</h4>
              <For each={b().summary.outputs}>
                {(o) => (
                  <p class="hint" style={{ margin: '4px 0' }}>
                    {o.isOwn ? 'Change (back to this account)' : 'To'}:{' '}
                    <code class="mono" style={{ 'font-size': '11px', 'word-break': 'break-all' }}>
                      {o.address}
                    </code>
                    <br />
                    <b>{formatAda(o.value.lovelace)} ₳</b>
                    {o.value.assets.length > 0 ? ` + ${o.value.assets.length} asset(s)` : ''}
                  </p>
                )}
              </For>
              <p class="hint">Fee: {formatAda(b().summary.fee)} ₳</p>
              {status() && <p class="accent-text">{status()}</p>}
              <div class="btn-row" style={{ 'margin-top': '8px' }}>
                <button type="button" class="btn btn-primary" disabled={busy()} onClick={() => void signAndSubmit()}>
                  Sign on device
                </button>
                <button type="button" class="btn btn-secondary" disabled={busy()} onClick={() => void cancel()}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </Show>
      }
    >
      <div class="panel">
        <p class="ok-text">Submitted ✓</p>
        <code class="smallbox">{txHash()}</code>
        <div class="mt8">
          <button type="button" class="btn btn-secondary" onClick={() => props.onClose()}>
            Close
          </button>
        </div>
      </div>
    </Show>
  );
}
