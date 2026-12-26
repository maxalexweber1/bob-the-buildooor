// Options-page router: a Wallet view (onboarding until a vault exists, then settings) plus the
// Ledger hardware-wallet manager (T6.3). Ledger is deliberately reachable WITHOUT a hot wallet —
// a hardware-only user never creates a vault, so it can't sit behind the onboarding gate.
import { createSignal, onSettled, Show } from 'solid-js';
import { wallet } from '../shared/walletClient';
import type { WalletStatus } from '../shared/internal';
import { Onboarding } from './Onboarding';
import { Settings } from './Settings';
import { Ledger } from './Ledger';

type Tab = 'wallet' | 'ledger';

export function Options() {
  const [status, setStatus] = createSignal<WalletStatus | null>(null);
  const [tab, setTab] = createSignal<Tab>('wallet');

  onSettled(() => {
    void wallet.getStatus().then(setStatus).catch(() => setStatus({ initialized: false, unlocked: false }));
  });

  return (
    <div class="options-shell">
      <h1 class="wordmark wordmark-lg" style={{ 'margin-bottom': '14px' }}>
        bob-the-buildooor
      </h1>
      <Show when={status()} fallback={<p class="hint">Loading…</p>}>
        <nav class="option-tabs">
          <button type="button" class={`option-tab ${tab() === 'wallet' ? 'option-tab-active' : ''}`} onClick={() => setTab('wallet')}>
            Wallet
          </button>
          <button type="button" class={`option-tab ${tab() === 'ledger' ? 'option-tab-active' : ''}`} onClick={() => setTab('ledger')}>
            Hardware
          </button>
        </nav>
        <Show when={tab() === 'ledger'} fallback={status()?.initialized ? <Settings /> : <Onboarding />}>
          <Ledger />
        </Show>
      </Show>
    </div>
  );
}
