// Unlocked-wallet shell: a tab bar (Dashboard / Activity / UTxOs / Stake / Gov / Provider), with Send
// pushed as a full view (and a Back). Each tab is a self-contained view except Provider (settings).
import { createSignal, For, Show } from 'solid-js';
import { Dashboard } from './Dashboard';
import { History } from './History';
import { Utxos } from './Utxos';
import { Stake } from './Stake';
import { Gov } from './Gov';
import { ProviderSettings } from './ProviderSettings';
import { Send } from './Send';

type View = 'dashboard' | 'activity' | 'utxos' | 'stake' | 'gov' | 'provider' | 'send';

const TABS: Array<{ id: Exclude<View, 'send'>; label: string }> = [
  { id: 'dashboard', label: 'Wallet' },
  { id: 'activity', label: 'Activity' },
  { id: 'utxos', label: 'UTxOs' },
  { id: 'stake', label: 'Stake' },
  { id: 'gov', label: 'Gov' },
  { id: 'provider', label: 'Provider' },
];

export function Home() {
  const [view, setView] = createSignal<View>('dashboard');
  // Keep-alive tabs: a tab mounts on FIRST visit and then stays mounted, hidden via CSS. Switching
  // tabs must not unmount a view and throw away its loaded state (data, resolved asset names) —
  // that made every tab switch re-fetch everything. Lazy (visited-only) so opening the popup still
  // loads just the dashboard, not every view's chain data up-front.
  const [visited, setVisited] = createSignal<ReadonlySet<View>>(new Set<View>(['dashboard']));

  const open = (v: View) => {
    setVisited((prev) => (prev.has(v) ? prev : new Set(prev).add(v)));
    setView(v);
  };

  const pane = (v: View) => ({ display: view() === v ? 'block' : 'none' });

  return (
    <Show
      when={view() === 'send'}
      fallback={
        <div>
          <div class="tabs">
            <For each={TABS}>
              {(t) => (
                <button type="button" class={`tab ${view() === t.id ? 'tab-active' : ''}`} onClick={() => open(t.id)}>
                  {t.label}
                </button>
              )}
            </For>
          </div>
          <Show when={visited().has('dashboard')}>
            <div style={pane('dashboard')}>
              <Dashboard onSend={() => setView('send')} />
            </div>
          </Show>
          <Show when={visited().has('activity')}>
            <div style={pane('activity')}>
              <History />
            </div>
          </Show>
          <Show when={visited().has('utxos')}>
            <div style={pane('utxos')}>
              <Utxos />
            </div>
          </Show>
          <Show when={visited().has('stake')}>
            <div style={pane('stake')}>
              <Stake />
            </div>
          </Show>
          <Show when={visited().has('gov')}>
            <div style={pane('gov')}>
              <Gov />
            </div>
          </Show>
          <Show when={visited().has('provider')}>
            <div style={pane('provider')}>
              <ProviderSettings />
            </div>
          </Show>
        </div>
      }
    >
      <Send onBack={() => setView('dashboard')} />
    </Show>
  );
}
