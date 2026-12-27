import { defineManifest } from '@crxjs/vite-plugin';
import pkg from './package.json';

// MV3 manifest — see docs/IMPLEMENTATION_PLAN.md §4.
// Strict CSP (`script-src 'self'`, no 'wasm-unsafe-eval') is only possible because the
// crypto/tx stack is pure-JS (buildooor). Do NOT add 'wasm-unsafe-eval' without revisiting
// the KDF decision in EXECUTION_PLAN T1.1.
export default defineManifest({
  manifest_version: 3,
  name: 'bob-the-buildooor',
  version: pkg.version || '0.0.0',
  description: pkg.description,

  action: {
    default_popup: 'src/popup/index.html',
    default_icon: {
      '16': 'src/assets/icon-16.png',
      '48': 'src/assets/icon-48.png',
      '128': 'src/assets/icon-128.png',
    },
  },

  // Onboarding/backup happens in a full tab (room to show the 24-word seed safely), not the popup.
  options_ui: {
    page: 'src/options/index.html',
    open_in_tab: true,
  },

  background: {
    service_worker: 'src/background/index.ts',
    type: 'module',
  },

  content_scripts: [
    {
      matches: ['<all_urls>'],
      js: ['src/content/content.ts'],
      run_at: 'document_start',
    },
    // Trezor Connect popup bridge (T6.4): Trezor's own relay script, scoped to their popup origin
    // only. Chosen over the `scripting` permission (README "manual injection") — a static,
    // origin-limited declaration is the smaller, more auditable grant.
    {
      matches: ['*://connect.trezor.io/9/*'],
      js: ['src/content/trezorConnect.ts'],
    },
  ],

  // CIP-30 injection needs no host_permissions; <all_urls> on the content script suffices.
  permissions: ['storage', 'unlimitedStorage', 'idle', 'alarms'],

  // Chain-data providers are fetched from the service worker. Without a host grant, MV3 subjects
  // those fetches to CORS: public hosts get a static grant, while custom/self-hosted endpoints are
  // requested at RUNTIME from Provider settings (chrome.permissions.request on Save). The local
  // 127.0.0.1/localhost grants cover the default Gerolamo / Dolos / Dingo node APIs without a prompt.
  // These are read-only data endpoints — no key material is ever sent to them.
  host_permissions: [
    'https://*.koios.rest/*',
    'https://n2n.onchainapps.io/*',
    'https://qdexplorer.onchainapps.io/*',
    'http://127.0.0.1/*',
    'http://localhost/*',
  ],
  optional_host_permissions: ['https://*/*', 'http://*/*'],

  content_security_policy: {
    // script-src 'self' (no wasm-unsafe-eval — pure-JS stack) is the core structural defense.
    // frame-ancestors 'none' hardens against clickjacking of the approval/unlock pages.
    // img-src 'self' data:  (A2) — the popup renders ONLY bundled images and the `data:` URIs the SW
    //   produces from NFT art (background/assetImage.ts). It never loads a remote image directly, so
    //   this tightens the previously-implicit-open img directive without enabling third-party img loads.
    //   connect-src is intentionally left unset: provider/gateway endpoints are user-configurable.
    extension_pages: "script-src 'self'; object-src 'self'; img-src 'self' data:; frame-ancestors 'none';",
  },

  icons: {
    '16': 'src/assets/icon-16.png',
    '48': 'src/assets/icon-48.png',
    '128': 'src/assets/icon-128.png',
  },
});
