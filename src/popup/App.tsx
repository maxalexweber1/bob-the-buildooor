// Popup shell + router (T1.7). Privileged context (has chrome.*). Render untrusted strings only via
// Solid text nodes — never innerHTML (CLAUDE.md §1.8).
import { onSettled, Show } from 'solid-js';
import { refreshWallet, status, loading } from './store';
import { Unlock } from './Unlock';
import { Home } from './Home';
import { Connect } from './Connect';
import { BrandHeader } from '../ui/BrandHeader';

export function App() {
  // Opened as a popup window by the background for a dApp approval prompt (#approve).
  const isApproval = typeof window !== 'undefined' && window.location.hash.startsWith('#approve');

  onSettled(() => {
    if (!isApproval) void refreshWallet();
  });

  if (isApproval) return <Connect />;

  return (
    <main style={{ padding: '16px' }}>
      <BrandHeader />
      <Show when={!loading()} fallback={<p class="hint">Loading…</p>}>
        <Show when={status()} fallback={<p class="hint">Loading…</p>}>
          {(s) => (
            <Show when={s().initialized} fallback={<NoWallet />}>
              <Show when={s().unlocked} fallback={<Unlock />}>
                <Home />
              </Show>
            </Show>
          )}
        </Show>
      </Show>
    </main>
  );
}

function NoWallet() {
  return (
    <div>
      <p class="hint">No wallet yet. Create a new wallet or restore one from a seed phrase.</p>
      <button type="button" class="btn btn-primary btn-block" onClick={() => chrome.runtime.openOptionsPage()}>
        Create or restore wallet
      </button>
    </div>
  );
}
