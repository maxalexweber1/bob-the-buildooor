import { For, Show, createSignal, onCleanup } from 'solid-js';
import type { JSX } from '@solidjs/web';
import './FoldSend.css';

export interface FoldSendProps {
  onSend?: () => void | Promise<void>;
  onSuccess?: () => void;
  onError?: (reason: unknown) => void;
  label?: string;
  pendingLabel?: string;
  successLabel?: string;
  retryLabel?: string;
  color?: string;
  background?: string;
  successColor?: string;
  errorColor?: string;
  width?: number;
  height?: number;
  radius?: number;
  foldDuration?: number;
  flightDuration?: number;
  resetDelay?: number;
  disabled?: boolean;
  className?: string;
}

type Stage = 'ready' | 'fold' | 'wait' | 'fly' | 'done' | 'error';

const EASE = 'cubic-bezier(.22,1,.36,1)';
const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

const folds = [
  [
    'M4 12 Q2 11 4 10.4 L26 3.8 Q29 3 28 6 L21 28 Q20.4 30 19.3 28 L14 18 Q13.8 17.5 13.2 17.2 Z',
    'M4 11 Q2 10 4 10 L28 9 Q30 9 28 11 L9 23 Q7 24 8 22 L12 16 Q12.5 15 11 14.5 Z',
    'M4 9 Q2 7 5 7.4 L29 11 Q31 11.4 29 13 L9 27 Q7 28 8 26 L11 16 Q11.2 15.4 10.5 15 Z'
  ],
  ['M14 18 L27.5 4.5', 'M12 15 L28 10', 'M11 15.5 L29 12'],
  ['M14 18 L14 18 L14 18', 'M12 15 L9 22 L15 18', 'M11 15.5 L16 22 L17 14.5']
];

export default function FoldSend(props: FoldSendProps) {
  const [stage, setStage] = createSignal<Stage>('ready');
  let lock = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let version = 0;

  const label = () => props.label ?? 'Send message';
  const pendingLabel = () => props.pendingLabel ?? 'Sending';
  const successLabel = () => props.successLabel ?? 'Sent';
  const retryLabel = () => props.retryLabel ?? 'Try again';
  const background = () => props.background ?? '#242426';
  const color = () => props.color ?? '#fafafa';
  const successColor = () => props.successColor ?? '#8cd8b6';
  const errorColor = () => props.errorColor ?? '#f29b91';
  const width = () => props.width ?? 166;
  const height = () => props.height ?? 50;
  const radius = () => props.radius ?? 15;
  const foldDuration = () => props.foldDuration ?? 480;
  const flightDuration = () => props.flightDuration ?? 570;
  const resetDelay = () => props.resetDelay ?? 1700;
  const disabled = () => props.disabled ?? false;
  const reduce = () => prefersReducedMotion();

  const pending = () => stage() === 'fold' || stage() === 'wait' || stage() === 'fly';
  const done = () => stage() === 'done';
  const failed = () => stage() === 'error';
  const flying = () => stage() === 'fly';
  const text = () => (done() ? successLabel() : failed() ? retryLabel() : pending() ? pendingLabel() : label());
  const fold = () => (reduce() ? 0 : Math.max(0, foldDuration()));
  const flight = () => (reduce() ? 0 : Math.max(0, flightDuration()));
  const glyph = () => Math.round(height() * 0.46);
  const weight = () => (reduce() ? 0 : Math.min(fold() / 1000, 0.32));
  const collapseDelay = () => (pending() ? weight() * 0.22 : 0);
  const travel = () => Math.min(width() * 0.78, height() * 2.35);
  const surfaceWidth = () =>
    pending()
      ? height() + 12
      : done()
        ? Math.min(width(), height() + 37 + successLabel().length * height() * 0.145)
        : width();
  const surfaceRadius = () =>
    pending() ? Math.min(height() / 2, radius() + 4) : Math.min(height() / 2, radius());

  onCleanup(() => {
    version++;
    clearTimeout(timer);
  });

  const send = () => {
    if (disabled() || lock) return;
    lock = true;
    const token = ++version;
    const active = () => token === version;
    const later = (ms: number, fn: () => void) => {
      timer = setTimeout(() => {
        if (active()) fn();
      }, ms);
    };
    const finish = () => {
      setStage('done');
      later(Math.max(0, resetDelay()), () => {
        setStage('ready');
        lock = false;
      });
      props.onSuccess?.();
    };
    let folded = false;
    let result: 'pending' | 'sent' | 'failed' = 'pending';
    let error: unknown;
    const settle = () => {
      if (!active() || !folded) return;
      if (result === 'pending') {
        setStage('wait');
        return;
      }
      if (result === 'failed') {
        lock = false;
        setStage('error');
        props.onError?.(error);
        return;
      }
      if (!flight()) {
        finish();
        return;
      }
      setStage('fly');
      later(flight(), finish);
    };
    setStage('fold');
    later(fold(), () => {
      folded = true;
      settle();
    });
    Promise.resolve()
      .then(() => {
        if (active()) return props.onSend?.();
      })
      .then(
        () => {
          result = 'sent';
          settle();
        },
        reason => {
          error = reason;
          result = 'failed';
          settle();
        }
      );
  };

  return (
    <button
      type="button"
      class={['fold-send', props.className]}
      data-state={stage()}
      disabled={disabled()}
      aria-label={failed() ? `Send failed. ${retryLabel()}` : text()}
      aria-disabled={disabled() || pending() || done() ? 'true' : undefined}
      aria-busy={pending() ? 'true' : undefined}
      onClick={send}
      style={
        {
          color: color(),
          width: `${width()}px`,
          height: `${height()}px`,
          'border-radius': `${Math.min(height() / 2, radius())}px`,
          'font-size': `${Math.min(18, Math.max(13, height() * 0.295))}px`,
          cursor: disabled() ? 'not-allowed' : pending() ? 'progress' : done() ? 'default' : 'pointer',
          opacity: disabled() ? 0.5 : 1,
          '--fold-ms': `${fold()}ms`,
          '--flight-ms': `${flight()}ms`,
          '--fold-travel': `${travel()}px`,
          '--fold-h': `${height()}px`
        } as JSX.CSSProperties
      }
    >
      <span
        aria-hidden="true"
        class="fold-send__surface"
        style={{
          background: background(),
          width: `${surfaceWidth()}px`,
          'border-radius': `${surfaceRadius()}px`,
          transition:
            'width ' + `${weight()}s ${EASE} ${collapseDelay()}s` + ', border-radius ' + `${weight()}s ${EASE} ${collapseDelay()}s`
        }}
      />
      <span class="fold-send__row" aria-hidden="true">
        <span class="fold-send__tile" style={{ width: `${glyph()}px`, height: `${glyph()}px` }}>
          <Show
            when={failed() || done()}
            fallback={
              <>
                <Show when={flying() && !reduce()}>
                  <svg
                    aria-hidden="true"
                    class="fold-send__trail"
                    viewBox="0 0 32 32"
                    fill="none"
                    stroke="currentColor"
                    stroke-linecap="round"
                  >
                    <path
                      class="fold-send__trail-line"
                      d="M2 23 Q45 22 103 -42"
                      pathLength="1"
                      stroke-width="1.5"
                    />
                    <path
                      class="fold-send__trail-line fold-send__trail-line--wide"
                      d="M-6 17 Q55 14 148 -114"
                      pathLength="1"
                      stroke-width="2"
                    />
                  </svg>
                </Show>
                <span class="fold-send__plane">
                  <svg
                    class="fold-send__paper"
                    viewBox="0 0 32 32"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2.15"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  >
                    <For each={folds}>
                      {(group, i) => (
                        <path
                          fill="currentColor"
                          fill-opacity={i() === 2 ? 0.29 : 0}
                          stroke-width={i() === 2 ? 1.45 : 2.15}
                          opacity={i() === 2 ? (pending() && stage() !== 'fold' ? 0.85 : 0) : 1}
                          d={pending() && stage() !== 'fold' ? group[2] : group[0]}
                        />
                      )}
                    </For>
                  </svg>
                </span>
              </>
            }
          >
            <svg
              class="fold-send__paper fold-send__status"
              viewBox="0 0 32 32"
              fill="none"
              stroke={failed() ? errorColor() : successColor()}
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2.6"
            >
              <Show
                when={failed()}
                fallback={<path class="fold-send__check" d="M5.5 16 L12.5 23 L26.5 9" pathLength="1" />}
              >
                <path d="M5 11 A12 12 0 1 1 5 21 M5 4 V12 H13" />
              </Show>
            </svg>
          </Show>
        </span>
        <span
          class="fold-send__label"
          style={{
            width: pending() ? '0px' : 'auto',
            opacity: pending() ? 0 : 1,
            transform: `translateX(${pending() ? -6 : 0}px)`,
            filter: pending() && !reduce() ? 'blur(3px)' : 'blur(0px)',
            transition: `width ${weight()}s ${EASE} ${collapseDelay()}s, opacity ${weight() * (pending() ? 0.22 : 0.58)}s ${pending() ? 0 : weight() * 0.35}s, transform ${weight()}s ${EASE}, filter ${weight()}s ${EASE}`
          }}
        >
          <span
            class="fold-send__text"
            style={{ width: 'max-content', 'max-width': `${Math.max(0, width() - glyph() - 24)}px` }}
          >
            {done() || failed() ? text() : label()}
          </span>
        </span>
      </span>
      <span class="fold-send__sr" role="status">
        {pending() ? pendingLabel() : done() ? successLabel() : failed() ? 'Send failed' : ''}
      </span>
    </button>
  );
}
