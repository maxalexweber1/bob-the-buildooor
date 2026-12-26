# Bob the Buildooor — UI redesign research (SolidJS 2 + Vite + SolidBits + Bun)

Status: research only, no code. Scope: popup + options surfaces; background SW and content scripts stay
framework-free (they never used React). Written 2026-12-26.

## 1. Current Bob UI

- Stack: **React 18.3.1** + `zustand` 4.5.7, Vite **8.1.5** (rolldown), `@crxjs/vite-plugin` 2.7.1,
  `@vitejs/plugin-react` 6.0.3, TS 5.9.3, vitest 4.1.10, Playwright 1.61.1.
- `src/popup/*.tsx` (10 files, ~1.2k LOC) + `src/options/*.tsx` (4 files, ~1.8k LOC) — 3,050 LOC total,
  almost all **inline `style={...}`**, no stylesheet, no design tokens; 360 px-wide popup.
- IA today: tabs Wallet / Activity / UTxOs / Provider + Send full-view; options tab holds onboarding,
  settings, Ledger; dApp approval opens `Connect` in a `#approve` popup window.
- Tests guard copy/roles (e2e: `Restore from recovery phrase`, `Wallet ready ✓`, popup dashboard) — any
  rewrite must keep those labels or update the specs.
- `.npmrc`: `ignore-scripts=true`; patches applied inside `dev`/`build`/`test` scripts; `npm run allow-scripts`
  for the two allowed install scripts (none for native bindings anymore).

Current UX gaps vs the three wallets below: single flat balance card, no visual hierarchy between
receive/send/activity, developer-ish UTxO table, no onboarding animation, no network "story" for
quantum-dingo / PQ.

## 2. What Eternl / Typhon / VESPR do (patterns to borrow)

| | Positioning / look | IA & flows | Borrowed ideas for Bob |
|---|---|---|---|
| **Eternl** (eternl.io) | "Modern Cardano wallet — friendly for beginners, powerful for pro users". Dense but structured; dark-sidebar heritage; extension + mobile + dApp browser. | Multi-account/address book; token + NFT views; staking center with pool list; dApp connector with **collateral hints**; hardware wallet flows; settings with clear sections. | **Pro/beginner duality**: simple home for a dingo wallet, "advanced" chips (UTxOs/collateral/network details) one tap away. Account/network badge always visible. Explicit collateral state in the wallet (never asked silently). |
| **Typhon** (typhonwallet.io) | "Blazing fast, feature-rich, secure, beautiful web + extension wallet". Deep blue tech/enterprise vibe. | Web-wallet + extension; multi-account and **multi-delegation**; rich staking center; NFT send/receive; HW (Ledger/Trezor/Keystone); custom high-level dApp connector API alongside CIP-30. | **Staking** deserves a first-class tab even when empty (become a pool delegate later); per-tab summaries; dApp-facing behaviour described in a "dApp connector" view (extensions granted, origin allowlist). |
| **VESPR** (vespr.xyz) | "The intuitive wallet crypto deserves" — bootstrapped, simplicity-first; light/clean blue; iOS/Android/extension only. | One receive address per address-book account; staking dashboard + Rewards; swap via DexHunter (fee shown before confirm); Discover dApp browser with **Scam Shield**; HW Ledger/Keystone. | **One clear receive panel** (QR + copy + verify), **fee shown before confirm**, **success screen** after submit (explorer link), risk/footer notes ("Scam Shield"-like warnings). No clutter; animation only where it explains state. |

Common flow conventions across the three (worth matching):
1. **Onboarding**: welcome → create/restore → mnemonic backup with 3-word confirmation → password → ready.
2. **Home**: total balance hero + Receive/Send primary buttons; assets list; staking row; recent activity.
3. **Send**: Recipient (paste/scan/own-address) → Amount (use max, keep min change) → Review (fee,
   network, memo, decoded tx summary) → Approve (prompt) → Success (tx hash + explorer link).
4. **Receive**: address + QR + copy + "address verified" cues (Bursa PQ-derived address on dingo).
5. **dApp connect**: origin + logo + requested extensions (CIP-103/CIP-95) → allowlist manager in settings.
6. **Settings**: network/provider card with keyless/PQ badges; autolock; address book; hardware; seed
   export (options tab only).

## 3. Harmonic Labs / buildooor visual identity (reference tokens)

In-repo, the canonical source is **TheLab** `src/mainview/Index.css` — "Harmonic Resonance" theme:

- Surfaces: `#0a0a0b` / `#0f0f11` / `#16161a` / `#1e1e24` / `#2a2a33` body `bg-surface-950 text-white`.
- Harmonic teal ramp: `--color-harmonic-500: #14b8a6` (200 `#99f6e4`, 400 `#2dd4bf`, …, 950 `#042f2e`).
- **Module accent for buildooor: `--color-accent-buildooor: #f59e0b` (amber)**; siblings: pebble `#6366f1`,
  gerolamo `#10b981`, gravity `#a855f7`, cbor `#06b6d4`; statuses success `#22c55e` / warn `#eab308` /
  error `#ef4444` / info `#3b82f6`.
- Type: **Inter** sans + **JetBrains Mono** mono (mono is already used in Lab for addresses/hashes).
- Harmoniclabs.io (Celeste landing) leans into the **terminal/code-editor** vibe: dark `#1b1b1a`, accents
  `#98c379` green, `#61afef` blue, `#c678dd` purple, `#ffd43b` yellow, `#56b6c2` cyan — monospace
  snippets, "local-first / frontier" tone. Gravity site is minimal SPA (title `Gravity Dex`).

**Bob brand direction**: dark obsidian card surface (`#0f0f11` / `#16161a`), **amber #f59e0b as the primary
"buildooor" accent** (buttons, active tab, progress), **harmonic teal #2dd4bf as secondary** (links,
info, network badges), status colors above, JetBrains Mono for balance figures, addresses, tx hashes,
fees; Inter for labels. Background motif: faint blueprint/grid + construction-line animation (subtle),
amber glow on primary actions. Avoid neon-everything; wallet must stay legible and calm.

## 4. SolidJS 2.0 + Vite 8 + SolidBits feasibility

- SolidBits repo: `/media/bakon/data/Dev/bakons/solidbits` (private Solid 2.0 port of React Bits,
  240 visible components, single TSX + plain CSS each; Vite 8 + `@solidjs/vite-plugin` 3.0.1 +
  `@solidjs/web` JSX runtime + `@solidjs/router` 2 + Tailwind 4; `solid-js` 2.0.x installed 2.0.3,
  npm latest 2.0.6; docs `docs/PORTING.md`).
- Solid 2.0 (stable Nov 2026) is **not Solid 1.x nor React**:
  - packages moved: `solid-js/web` → **`@solidjs/web`** (render, hydration, DOM JSX types);
    stores now in `solid-js`; JSX types `JSX.Element` / `JSX.CSSProperties` from `@solidjs/web`;
    tsconfig `jsx: "preserve"` + `jsxImportSource: "@solidjs/web"`.
  - primitives/API changes: `createEffect(compute, (v) => cleanup?)` signature, `onSettled` instead of
    `useLayoutEffect`/mount, no `batch` export, no props destructuring, signal-only reads, `ref={...}`.
  - full migration notes: docs.solidjs.com/migration/from-solid-1.
- Vite plugin: **`@solidjs/vite-plugin`** 3.0.1 replaces `vite-plugin-solid`; peer deps confirm
  `vite ^8 || ^9`, `solid-js ^2`, `@solidjs/web ^2` → matches Bob's Vite 8.1.5.
- **crxjs gap**: official crxjs Solid playground still on `solid-js ^1.9.5` + `vite-plugin-solid` +
  Vite 6 (old). There is no published Solid 2 playground. crxjs itself is framework-agnostic (manifest
  wiring, content-script `?script` assets, HMR) and Bob already runs it on Vite 8 + React, so the combo
  **must be validated with a minimal spike** before rewriting UI:
  - popup HTML + `@solidjs/vite-plugin` + crx 2.7.1 + vite 8.1.5 builds;
  - MV3 service worker + content script `?script` injection still works (they stay framework-free);
  - HMR in dev + strict CSP (`script-src 'self'`, no eval/wasm);
  - TS + eslint-plugin-solid + vitest keep running.
- Rewrite scope for Solid: popup views + options views (React→Solid 2, zustand→Solid signals/store or a
  tiny signal wrapper around existing `walletClient` messages). Background logic untouched.
  Core team estimation: 1–2 focused days for parity port after the spike; `Home` view as first slice.

## 5. SolidBits components worth vendoring (curated, dependency-light)

Copied into `src/ui/solidbits/<Name>/` (one TSX + CSS), only where they earn their bytes. Sizes are TSX
lines; dependency column from `src/constants/componentDependencies.ts`.

| Component | Use in Bob UI | Extra deps | Size |
|---|---|---|---|
| **FoldSend** | Send button state: folding → takeoff on success → retry on failure (drive from tx state) | none | 285 |
| **StatusMark** | Activity row status glyph: idle → progress arc → check | motion | 251 |
| **Counter** | Balance / fee odometer digits on change | none | — |
| **HoldButton** | "Hold to confirm" on large sends / seed export | none (rAF) | — |
| **GradientText / ShinyText** | Logo wordmark, onboarding hero | none | 227 |
| **SpotlightCard / BorderGlow** | Home cards, focused network/provider card | none | 335 / 243 |
| **SpringCheck** | Backup phrase confirmation checklist rows | motion + hugeicons | — |
| **WarmTooltip** | Fee/network explainer tooltips | motion | — |
| **DecryptedText** | "Reveal seed" reveal effect in options tab (reduce-motion respected) | none | — |
| **SwipeToast** | Approvals / submit toasts (dismiss) | motion + hugeicons | — |
| **GlideSelect** | Network / pool selector chip | hugeicons | — |

Notes:
- `CountUp` (text) and `GlowCursor` pulled motion; skip unless wanted. Heavy WebGL backgrounds
  (GlassSurface 1190 lines, Aurora, ColorBends, …) are optional for onboarding hero only, gated by
  `prefers-reduced-motion`; popup at 360–400 px should stay mostly CSS.
- All components respect `prefers-reduced-motion` (per PORTING.md); wallet must not depend on animation
  to convey state (tick/status/aria labels present always).
- License: **MIT + Commons Clause** (David Haz 2026) — allows use "as part of an application, website,
  or product"; include notice; no standalone resale. OK for Bob; keep LICENSE snippet in the vendor dir.
- CSP check: no wasm/eval needed for these; `innerHTML` avoided — all strings pre-formatted by our code.

## 6. Bun toolchain (bun 1.5.0 installed)

- `bun install` reads `.npmrc` (incl. `ignore-scripts=true`) and is **default-secure** for lifecycle
  scripts (`trustedDependencies` / `bun pm trust` allow list). Bob's `ignore-scripts=true` stays honored;
  patches are still applied explicitly by the `dev`/`build`/`test` scripts (no lifecycle dependence).
- Bun's `bun patch` is a native patch-package alternative, but Bob's existing `patch-package` works
  fine; keep patch-package for now (less churn, CI/npm compatibility).
- Use Bun for: `bun install`, `bun run dev` / `bun run build` (Vite 8 rolldown native binary has no
  install script), `bun scripts/quantum-dingo-live-send.ts`, solidbits `watcher`; keep `vitest` via
  `npm test` or `bun x vitest` — verify vitest under bun in the spike; fall back to `npm test` if any
  env sniffing (jsdom/chrome mocks) misbehaves.
- Lockfile: migrate `package-lock.json` → `bun.lock` one-way (decide in spike); exact-pinned deps stay.
- CI / `npm run allow-scripts`: check whether bun needs an equivalent; Bun's default block is already
  what Bob policy wants (no package allow-listed) — the lavamoat list can stay for npm CI.
- `bunfig.toml` optional: `[install] exact = true` mirror of policy.

## 7. Proposed Bob UI structure (for the PR after the spike)

Popup (≈ 380 × 600, dark Harmonic theme):
1. **Header**: wordmark + network chip (`quantum-dingo · PQ` or preview/preprod/mainnet), lock status,
   account badge.
2. **Bottom/top tabs**: Home · Activity · Send (centre FAB/amber) · Stake · Settings (UTxOs folded into
   Home "advanced" or Settings; Provider inside Settings; "dApp connector" panel when extensions granted).
3. **Home**: balance hero (Counter, JetBrains Mono), Receive/Send buttons, assets list, staking row,
   recent activity with StatusMark; blueprint grid background faint.
4. **Send** (three steps): Recipient (address validation, own-address chips) → Amount (Max, fee preview
   from real witness size 3753 for dingo, min-change hint) → Review card (fee, total, network, memo,
   decoded summary) → **HoldButton confirm** (large amounts) → FoldSend success/retry + explorer link.
5. **Receive**: QR + copy + address verify hint; on quantum-dingo show Bursa PQ-derived (base) address,
   note "address format unchanged; ML-DSA-44 witness signing".
6. **Activity**: readable rows (direction, amount sign, status glyph, relative time, explorer link);
   pending badge; filter chips (all/in/out).
7. **Stake**: stake address + delegation state; reward address copy; (dingo devnet currently minimal).
8. **dApp approval (Connect)**: origin, requested extensions (CIP-103/CIP-95 chips), decoded tx summary
   already present in handlers; add risk/amount/fee cards + "Hold to sign" for large value.
9. **Settings**: network/provider card (keyless dingo PQ badge, genesis geometry), autolock, address
   book, seed export only in options tab; hardware section unchanged.
10. **Options (full tab)**: onboarding hero (GradientText/ShinyText + optional WebGL background),
    mnemonic backup 3-word confirm flow, password strength, restore; Ledger/Trezor tabs restyled to
    token palette.

Keep test-critical labels: onboarding texts (`Restore from recovery phrase`, `Wallet ready ✓`), tab
names, approval button labels; update e2e specs only where intentionally renamed.

## 8. Risks / decisions for the spike

- **crxjs + Solid 2 + Vite 8 combo is unproven**: build a throwaway minimal extension first (popup +
  SW + content `?script` + HMR + CSP + `patch-package`) — a day-0 go/no-go gate.
- Solid 2 API shifts: effects/lifecycle semantics differ from Solid 1; follow PORTING.md conventions and
  docs.solidjs.com/migration/from-solid-1; run tests in dev mode to catch diagnostics.
- Bundle size in the popup: current build already warns about a >500 kB chunk; Solid + a few SolidBits
  (no three/ogl unless onboarding hero) should stay comparable; lazy-load onboarding hero background.
- CSP: no eval/wasm; avoid `new Function`; verify `?script` content injection untouched.
- `quantum-dingo` addresses change per network — design must not imply one universal address; network
  chip stays visible everywhere.
- Not to be decided in this doc: full UTxO advanced view fate, CIP-113 demo page restyle timing.

## 10. Spike result (2026-12-26) — GO

Minimal extension built in `~/.hermes/profiles/don-harmonic-cardano-developer/cache/scratch/solid2-crxjs-spike`
(popup + SW + content `?script&module` + two vendored SolidBits components + Playwright e2e):

- Toolchain as planned: `bun install` (bun 1.5.0, `.npmrc ignore-scripts=true` honored) → solid-js 2.0.6,
  `@solidjs/web` 2.0.6, `@solidjs/vite-plugin` 3.0.1, `@crxjs/vite-plugin` 2.7.1, vite 8.1.5, TS 5.9.3.
- `bun run typecheck` clean; `bun run build` (64 modules) emits `dist/manifest.json` MV3: popup html +
  script module, `service-worker-loader.js` + `assets/index.ts-*.js`, content chunk,
  `assets/inpage.ts-*.js` in `web_accessible_resources`; popup JS 55.45 kB (22 kB gzip), CSS 5 kB.
- Playwright e2e (chromium 1255, `TMPDIR=/tmp` needed for Unix socket path length): SW registered; popup
  rendered Solid 2; SolidBits **Counter** rendered `$1,234.56` and animated to `$1,334.56` after click;
  **FoldSend** `onSend` resolved → `sent 1`; SW `chrome.runtime.sendMessage` ping→`pong`; content-script
  `?script&module` injected `__bobSpikeInjected === true` into the page MAIN world; **zero console/page
  errors** under strict CSP (`script-src 'self'`, `object-src 'self'`, `img-src 'self' data:`,
  `frame-ancestors 'none'`). `bun test/e2e.ts` → `e2e OK`.
- Dev: `bun run dev` served `/src/popup/index.html` 200 with `/@vite/client` + solid dev virtual module
  (HMR client present; vite binds `localhost` IPv6 `::1` by default in this env).
- Gotchas for the port: Counter renders odometer digit columns (textContent contains all digit spans —
  e2e should assert by formatted/stripped text or aria, not exact textContent); Playwright temp profile
  needs short TMPDIR; `@solidjs/vite-plugin` dev injects `virtual:solid-performance-tracks`.
- **Verdict: GO** — Solid 2 + Vite 8 + crxjs 2.7.1 MV3 works; proceed to port popup/options (Home slice
  first), background SW/content logic untouched.

## 11. Port result (2026-12-26) — COMPLETE

Full React 18 → SolidJS 2 port of `src/popup/*` (App, Unlock, Home, Dashboard, History, Utxos, Send,
Connect, ProviderSettings, ui, store) and `src/options/*` (Options, Onboarding, Settings, Ledger) done:

- Toolchain: removed `react`, `react-dom`, `zustand`, `@vitejs/plugin-react`, React types/ESLint
  react-hooks plugin; added `solid-js` 2.0.6, `@solidjs/web` 2.0.6, `@solidjs/vite-plugin` 3.0.1
  (exact pins); tsconfig `jsx: preserve`, `jsxImportSource: @solidjs/web`; Vite plugins `[solid(), crx({manifest})]`.
- Store: zustand → module-level Solid signals (`network`, `overview`, `history`, `utxos`, `status`,
  `loading`, `walletError`) + exported async loaders/invalidate, same stale-while-revalidate semantics.
- Styling: `src/ui/theme.css` Harmonic Resonance tokens (obsidian surfaces, teal harmonic scale,
  buildooor amber accent, blueprint grid) + shared class system; vendor SolidBits `Counter` (animated
  balance) and `FoldSend` (approve button) under `src/ui/solidbits/`. All 10 views restyled with cards,
  chips (PQ badge for quantum-dingo), tabs, buttons, modals, seed grid; all existing labels/ids kept.
- Reactivity traps fixed: no top-level signal early returns (Home, Send, Connect); Connect approval body
  reactive to `payloadPending → decoded` storage update; Show callback accessors instead of non-null `!`.
- Verification: `npm run typecheck` clean; `npm run build` clean (dist manifest + popup/options HTML,
  sw, content, inpage WAR); `npm run test` 429 passed / 4 skipped; Playwright **12/12 e2e pass**
  (wallet lifecycle/onboarding, dApp connect/reject, send review→approve CBOR match, signData, bulk
  CIP-103, test dApp) with `TMPDIR=/tmp`; UI ESLint clean (repo-wide lint still shows pre-existing
  `test/pq*.test.ts` errors, unrelated). Note: e2e testdapp needs a dummy `VITE_BLOCKFROST_PROJECT_ID_PREVIEW`
  at `npm run build:dapp` if `.env` is absent (pre-existing test-dapp throws on empty project id).

## 9. Sources (checked 2026-12-26)

- Eternl: https://eternl.io/landing/setup ; https://cardanoada.asia/wallets/eternl/ (feature review)
- Typhon: https://typhonwallet.io/ ; https://docs.typhonwallet.io/ ; Chrome Web Store listing
- VESPR: https://vespr.xyz/ ; https://vespr.xyz/llms.txt ; https://vespr.xyz/dapps ; https://vespr.xyz/staking
- Harmonic Labs: https://www.harmoniclabs.io/ ; TheLab `src/mainview/Index.css` (local tokens)
- Solid 2 docs: https://docs.solidjs.com/migration/from-solid-1/
- SolidBits: `/media/bakon/data/Dev/bakons/solidbits` README + docs/PORTING.md + package.json
- crxjs: playgrounds/solid (marketplace README, vite config) + issue #567
- Bun: https://bun.com/docs/pm/lifecycle ; https://bun.com/docs/pm/npmrc ; bun 1.5.0 local
