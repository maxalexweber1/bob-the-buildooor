// Unlock screen (T1.7). Sends the password to the background to derive the key + decrypt the vault.
// The password lives only in this component's transient state and the single RPC call — never logged.
import { createSignal } from 'solid-js';
import { unlockWallet, walletError } from './store';

export function Unlock() {
  const [password, setPassword] = createSignal('');
  const [busy, setBusy] = createSignal(false);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    const pw = password();
    if (!pw || busy()) return;
    setBusy(true);
    const ok = await unlockWallet(pw);
    setBusy(false);
    if (ok) setPassword(''); // clear from component memory on success
  }

  return (
    <form onSubmit={submit}>
      <label for="pw" class="field-label" style={{ display: 'block' }}>
        Password
      </label>
      <input
        id="pw"
        type="password"
        autofocus
        class="input"
        style={{ margin: '6px 0 4px' }}
        value={password()}
        onInput={(e) => setPassword(e.currentTarget.value)}
      />
      {walletError() && <p class="warn">{walletError()}</p>}
      <button type="submit" class="btn btn-primary btn-block mt12" disabled={!password() || busy()}>
        {busy() ? 'Unlocking…' : 'Unlock'}
      </button>
    </form>
  );
}
