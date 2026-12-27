// Blockfrost-compatible node providers (Gerolamo / Gerolamino / Dolos / Dingo) + their default APIs.
// Pure constants + types — safe to import from popup/options bundles (no buildooor/runtime deps).
// All four expose the same Blockfrost REST paths (addresses, txs, blocks, epochs, tx/submit); the
// only per-node difference is the base URL/prefix (Dolos serves root paths, Dingo/Gerolamo /api/v0).
import type { Network } from '../background/provider/IChainProvider';

export type NodeProviderKind = 'gerolamo' | 'gerolamino' | 'dolos' | 'dingo';
export type ProviderKind = NodeProviderKind | 'blockfrost' | 'koios' | 'ogmios';

export const NODE_PROVIDER_KINDS: readonly NodeProviderKind[] = ['gerolamo', 'gerolamino', 'dolos', 'dingo'];

export const PROVIDER_LABELS: Record<ProviderKind, string> = {
  gerolamo: 'Gerolamo',
  gerolamino: 'Gerolamino',
  dolos: 'Dolos',
  dingo: 'Dingo',
  blockfrost: 'Blockfrost (legacy)',
  koios: 'Koios',
  ogmios: 'Ogmios',
};

/** Default Blockfrost-compatible base URL per node kind + network (no API key required). */
export const NODE_API_BASE_URL: Record<Network, Record<NodeProviderKind, string>> = {
  mainnet: {
    gerolamo: 'http://127.0.0.1:3030/api/v0',
    gerolamino: 'http://127.0.0.1:3030/api/v0',
    dolos: 'http://127.0.0.1:3000',
    dingo: 'http://127.0.0.1:3000/api/v0',
  },
  preview: {
    gerolamo: 'http://127.0.0.1:3030/api/v0',
    // Gerolamino has no TCP listener in the browser; its preview relay is the documented local Gerolamo node.
    gerolamino: 'http://127.0.0.1:3037/api/v0',
    dolos: 'http://127.0.0.1:3000',
    dingo: 'http://127.0.0.1:3000/api/v0',
  },
  preprod: {
    gerolamo: 'http://127.0.0.1:3030/api/v0',
    // Public preprod relay API that Gerolamino's browser node consumes when no local node is set.
    gerolamino: 'https://n2n.onchainapps.io/preprod/api/v0',
    dolos: 'http://127.0.0.1:3000',
    dingo: 'http://127.0.0.1:3000/api/v0',
  },
  'quantum-dingo': {
    // Existing public Gerolamo MiniBF edge proxy for the PQ devnet.
    gerolamo: 'https://qdexplorer.onchainapps.io/api/v0',
    gerolamino: 'https://qdexplorer.onchainapps.io/api/v0',
    dolos: 'http://127.0.0.1:3000',
    // Dingo's PQ devnet MiniBF (Dijkstra) serves through the same /api/v0 base.
    dingo: 'http://127.0.0.1:3000/api/v0',
  },
};

export function isNodeProviderKind(kind: ProviderKind): kind is NodeProviderKind {
  return (NODE_PROVIDER_KINDS as readonly string[]).includes(kind);
}

export function defaultNodeApiBaseUrl(kind: NodeProviderKind, network: Network): string;
export function defaultNodeApiBaseUrl(kind: ProviderKind, network: Network): string | undefined;
export function defaultNodeApiBaseUrl(kind: ProviderKind, network: Network): string | undefined {
  return isNodeProviderKind(kind) ? NODE_API_BASE_URL[network][kind] : undefined;
}
