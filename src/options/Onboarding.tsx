// Onboarding (T1.7): create (generate → back up → confirm → password) or restore (paste → password).
// Privileged options-page context. The mnemonic is generated/held here transiently and only crosses
// to the background (with the password) on the final create call. We never log it, never auto-copy it
// to the clipboard (clipboard-hijack risk — IMPLEMENTATION_PLAN §10.6), and render it as text nodes.
import { createSignal, For, Match, Switch } from 'solid-js';
import type { JSX } from '@solidjs/web';
import { generateMnemonic, isValidMnemonic } from '../core/mnemonic';
import { wallet } from '../shared/walletClient';

const MIN_PASSWORD = 8;

type Step =
  | { kind: 'choose' }
  | { kind: 'show'; mnemonic: string }
  | { kind: 'confirm'; mnemonic: string }
  | { kind: 'password'; mnemonic: string }
  | { kind: 'restore' }
  | { kind: 'done' };

export function Onboarding() {
  const [step, setStep] = createSignal<Step>({ kind: 'choose' });

  return (
    <div>
      <h2 class="h2" style={{ display: 'none' }}>
        Welcome
      </h2>
      <Switch>
        <Match when={step().kind === 'choose'}>
          <Choose
            onCreate={() => setStep({ kind: 'show', mnemonic: generateMnemonic() })}
            onRestore={() => setStep({ kind: 'restore' })}
          />
        </Match>
        <Match when={step().kind === 'show'}>
          <ShowSeed
            mnemonic={(step() as { mnemonic: string }).mnemonic}
            onBack={() => setStep({ kind: 'choose' })}
            onNext={() => setStep({ kind: 'confirm', mnemonic: (step() as { mnemonic: string }).mnemonic })}
          />
        </Match>
        <Match when={step().kind === 'confirm'}>
          <ConfirmSeed
            mnemonic={(step() as { mnemonic: string }).mnemonic}
            onBack={() => setStep({ kind: 'show', mnemonic: (step() as { mnemonic: string }).mnemonic })}
            onNext={() => setStep({ kind: 'password', mnemonic: (step() as { mnemonic: string }).mnemonic })}
          />
        </Match>
        <Match when={step().kind === 'password'}>
          <Card title="Set a password">
            <p class="hint">Encrypts your wallet on this device. You’ll enter it to unlock.</p>
            <PasswordForm
              submitLabel="Create wallet"
              onSubmit={async (pw) => {
                await wallet.create((step() as { mnemonic: string }).mnemonic, pw);
                setStep({ kind: 'done' }); // drops the mnemonic reference
              }}
            />
          </Card>
        </Match>
        <Match when={step().kind === 'restore'}>
          <Restore onBack={() => setStep({ kind: 'choose' })} onDone={() => setStep({ kind: 'done' })} />
        </Match>
        <Match when={step().kind === 'done'}>
          <Card title="Wallet ready ✓">
            <p class="hint">
              Your wallet is encrypted and ready. Open the bob-the-buildooor popup from the toolbar to
              unlock and use it.
            </p>
          </Card>
        </Match>
      </Switch>
    </div>
  );
}

function Choose(props: { onCreate: () => void; onRestore: () => void }) {
  return (
    <Card title="Welcome">
      <p class="hint">Create a new wallet or restore one from a 24-word recovery phrase.</p>
      <button type="button" class="btn btn-primary btn-block mt8" onClick={() => props.onCreate()}>
        Create a new wallet
      </button>
      <button type="button" class="btn btn-secondary btn-block mt8" onClick={() => props.onRestore()}>
        Restore from recovery phrase
      </button>
    </Card>
  );
}

function ShowSeed(props: { mnemonic: string; onBack: () => void; onNext: () => void }) {
  const words = () => props.mnemonic.split(' ');
  const [acked, setAcked] = createSignal(false);
  return (
    <Card title="Your recovery phrase">
      <p class="warn-box">
        Write these 24 words down in order and keep them offline. Anyone with this phrase can steal
        your funds. We can’t recover it for you.
      </p>
      <ol class="seed-grid">
        <For each={words()}>
          {(w, i) => (
            <li class="seed-word">
              <span class="seed-num">{i() + 1}.</span> {w}
            </li>
          )}
        </For>
      </ol>
      <label class="checkbox-row">
        <input type="checkbox" checked={acked()} onChange={(e) => setAcked(e.currentTarget.checked)} />
        I have written down my recovery phrase.
      </label>
      <button type="button" class="btn btn-primary btn-block" disabled={!acked()} onClick={() => props.onNext()}>
        Continue
      </button>
      <button type="button" class="btn btn-secondary btn-block mt8" onClick={() => props.onBack()}>
        Back
      </button>
    </Card>
  );
}

function ConfirmSeed(props: { mnemonic: string; onBack: () => void; onNext: () => void }) {
  const words = () => props.mnemonic.split(' ');
  // Two random positions to verify the user actually recorded the phrase. Chosen once per mount.
  const [a, b] = pickTwo(words().length);
  const [wa, setWa] = createSignal('');
  const [wb, setWb] = createSignal('');
  const ok = () => wa().trim().toLowerCase() === words()[a] && wb().trim().toLowerCase() === words()[b];

  return (
    <Card title="Confirm your phrase">
      <p class="hint">Enter the requested words to confirm your backup.</p>
      <Field label={`Word #${a + 1}`} value={wa()} onChange={setWa} />
      <Field label={`Word #${b + 1}`} value={wb()} onChange={setWb} />
      <button type="button" class="btn btn-primary btn-block mt8" disabled={!ok()} onClick={() => props.onNext()}>
        Continue
      </button>
      <button type="button" class="btn btn-secondary btn-block mt8" onClick={() => props.onBack()}>
        Back
      </button>
    </Card>
  );
}

function Restore(props: { onBack: () => void; onDone: () => void }) {
  const [raw, setRaw] = createSignal('');
  const normalized = () => raw().trim().toLowerCase().split(/\s+/).filter(Boolean).join(' ');
  const valid = () => normalized().length > 0 && isValidMnemonic(normalized());
  const showInvalid = () => normalized().split(' ').length >= 12 && !valid();

  return (
    <Card title="Restore wallet">
      <p class="hint">Paste your 12- or 24-word recovery phrase.</p>
      <textarea
        class="input input-mono"
        value={raw()}
        onInput={(e) => setRaw(e.currentTarget.value)}
        rows={3}
        spellcheck={false}
        autocomplete="off"
      />
      {showInvalid() && <p class="warn">That recovery phrase isn’t valid.</p>}
      {valid() && (
        <PasswordForm
          submitLabel="Restore wallet"
          onSubmit={async (pw) => {
            await wallet.create(normalized(), pw);
            props.onDone();
          }}
        />
      )}
      <button type="button" class="btn btn-secondary btn-block mt8" onClick={() => props.onBack()}>
        Back
      </button>
    </Card>
  );
}

function PasswordForm(props: { submitLabel: string; onSubmit: (password: string) => Promise<void> }) {
  const [pw, setPw] = createSignal('');
  const [confirm, setConfirm] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [err, setErr] = createSignal<string | null>(null);

  const tooShort = () => pw().length > 0 && pw().length < MIN_PASSWORD;
  const mismatch = () => confirm().length > 0 && confirm() !== pw();
  const valid = () => pw().length >= MIN_PASSWORD && pw() === confirm();

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!valid() || busy()) return;
    setBusy(true);
    setErr(null);
    try {
      await props.onSubmit(pw());
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Something went wrong');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <Field label={`Password (min ${MIN_PASSWORD} characters)`} type="password" value={pw()} onChange={setPw} />
      {tooShort() && <p class="warn">Use at least {MIN_PASSWORD} characters.</p>}
      <Field label="Confirm password" type="password" value={confirm()} onChange={setConfirm} />
      {mismatch() && <p class="warn">Passwords don’t match.</p>}
      {err() && <p class="warn">{err()}</p>}
      <button type="submit" class="btn btn-primary btn-block mt8" disabled={!valid() || busy()}>
        {busy() ? 'Working…' : props.submitLabel}
      </button>
    </form>
  );
}

function Field(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
}) {
  return (
    <label class="field" style={{ display: 'block', margin: '8px 0' }}>
      <span class="field-label">{props.label}</span>
      <input
        type={props.type ?? 'text'}
        class="input"
        value={props.value}
        autocomplete="off"
        onInput={(e) => props.onChange(e.currentTarget.value)}
        style={{ 'margin-top': '4px' }}
      />
    </label>
  );
}

function Card(props: { title: string; children?: JSX.Element }) {
  return (
    <section class="options-card">
      <h2 class="h2" style={{ 'margin-top': 0 }}>
        {props.title}
      </h2>
      {props.children}
    </section>
  );
}

function pickTwo(n: number): [number, number] {
  // CSPRNG even though this only picks which backup words to confirm (not key material) — a wallet
  // codebase should never contain Math.random, so nothing weak can creep into a security path later.
  const rand = () => (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) % n;
  const a = rand();
  let b = rand();
  while (b === a) b = rand();
  return [a, b];
}
