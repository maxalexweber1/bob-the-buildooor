import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProvider } from '../src/background/provider/index';
import {
  NODE_API_BASE_URL,
  NODE_PROVIDER_KINDS,
  defaultNodeApiBaseUrl,
  isNodeProviderKind,
  type NodeProviderKind,
} from '../src/shared/nodeEndpoints';
import { BlockfrostProvider } from '../src/background/provider/blockfrost';
import { Settings } from '../src/background/settings';
import type { KeyValueStore } from '../src/background/storage';

function res(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response;
}

function memoryStore(initial: Record<string, unknown> = {}): KeyValueStore {
  const data = new Map<string, unknown>(Object.entries(initial));
  return {
    get: async <T,>(k: string) => data.get(k) as T | undefined,
    set: async <T,>(k: string, v: T) => {
      data.set(k, v);
    },
    remove: async (k: string) => {
      data.delete(k);
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('node providers (Gerolamo / Gerolamino / Dolos / Dingo)', () => {
  it('all four are Blockfrost-compatible node kinds with defaults per network', () => {
    expect(NODE_PROVIDER_KINDS).toEqual(['gerolamo', 'gerolamino', 'dolos', 'dingo']);
    for (const k of NODE_PROVIDER_KINDS) expect(isNodeProviderKind(k)).toBe(true);
    expect(isNodeProviderKind('koios')).toBe(false);
    expect(isNodeProviderKind('blockfrost')).toBe(false);

    expect(defaultNodeApiBaseUrl('gerolamo', 'preview')).toBe('http://127.0.0.1:3030/api/v0');
    expect(defaultNodeApiBaseUrl('gerolamo', 'quantum-dingo')).toBe('https://qdexplorer.onchainapps.io/api/v0');
    expect(defaultNodeApiBaseUrl('dolos', 'preview')).toBe('http://127.0.0.1:3000');
    expect(defaultNodeApiBaseUrl('dingo', 'preprod')).toBe('http://127.0.0.1:3000/api/v0');
    expect(defaultNodeApiBaseUrl('gerolamino', 'preprod')).toBe('https://n2n.onchainapps.io/preprod/api/v0');
    expect(defaultNodeApiBaseUrl('blockfrost', 'preview')).toBeUndefined();
  });

  it.each(['gerolamo', 'gerolamino', 'dolos', 'dingo'] as NodeProviderKind[])(
    'creates a keyless %s provider that hits the same /blocks/latest path on its base',
    async (kind) => {
      const fetchMock = vi.fn(async () => res({ slot: 42, hash: 'aa'.repeat(32), height: 7 }));
      vi.stubGlobal('fetch', fetchMock);
      const p = createProvider({ kind, network: 'preview' });
      expect(p.name).toBe(kind);
      expect(await p.getTip()).toEqual({ slot: 42, hash: 'aa'.repeat(32), height: 7 });
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe(`${NODE_API_BASE_URL.preview[kind]}/blocks/latest`);
      expect(init.method).toBe('GET');
      expect((init.headers as Record<string, string>)['project_id']).toBeUndefined();
    },
  );

  it('honors a custom nodeApiUrl override and strips trailing slashes', async () => {
    const fetchMock = vi.fn(async () => res({ slot: 1, hash: 'bb'.repeat(32), height: 1 }));
    vi.stubGlobal('fetch', fetchMock);
    const p = createProvider({
      kind: 'dolos',
      network: 'preview',
      nodeApiUrl: '  http://node-host:9999/api/v0///  ',
    });
    await p.getTip();
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe('http://node-host:9999/api/v0/blocks/latest');
  });

  it('same relative endpoints and param shape across node kinds (protocol params)', async () => {
    const params = {
      min_fee_a: 44,
      min_fee_b: 155381,
      max_tx_size: 65536,
      max_block_size: 262144,
      max_block_header_size: 49152,
      key_deposit: '2000000',
      pool_deposit: '500000000',
      min_pool_cost: '340000000',
      coins_per_utxo_size: '4310',
      max_val_size: '5000',
      collateral_percent: 150,
      max_collateral_inputs: 3,
      price_mem: 0.0577,
      price_step: 0.0000721,
      max_tx_ex_mem: '14000000',
      max_tx_ex_steps: '10000000000',
      max_block_ex_mem: '62000000',
      max_block_ex_steps: '20000000000',
      protocol_major_ver: 12,
      protocol_minor_ver: 0,
    };
    for (const kind of NODE_PROVIDER_KINDS) {
      const fetchMock = vi.fn(async () => res(params));
      vi.stubGlobal('fetch', fetchMock);
      const pp = await createProvider({ kind, network: 'preview' }).getProtocolParameters();
      expect(pp.txFeePerByte).toBe(44);
      expect(pp.protocolVersion.major).toBe(12);
      expect(pp.utxoCostPerByte).toBe(4310n);
      expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe(
        `${NODE_API_BASE_URL.preview[kind]}/epochs/latest/parameters`,
      );
    }
  });

  it('getProviderInfo surfaces health, capability root, and Gerolamo status/index details', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/blocks/latest')) return res({ slot: 841459, hash: 'cc'.repeat(32), height: 40397, epoch: 9 });
      if (url.endsWith('/health')) return res({ is_healthy: true });
      if (url.endsWith('/api/v0/')) {
        return res({
          version: '0.1.92',
          profile: 'medium',
          network: 'custom',
          features: { fullChain: true, txByHash: true, indexedHistory: true },
          endpoints: { served: 127, masked: 0 },
        });
      }
      if (url.endsWith('/gerolamo/status')) {
        return res({
          utxo_count: 185,
          index: { mb_tx: 88896, lag_slots: 1 },
          coverage: { historyIndexed: true, note: 'transaction history is complete from genesis' },
        });
      }
      return res({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    const p = createProvider({ kind: 'gerolamo', network: 'quantum-dingo' });
    const info = await p.getProviderInfo?.();
    expect(info).toMatchObject({
      provider: 'gerolamo',
      network: 'quantum-dingo',
      endpoint: 'https://qdexplorer.onchainapps.io/api/v0',
      tip: { slot: 841459, height: 40397, hash: 'cc'.repeat(32) },
      epoch: 9,
      health: true,
      serverVersion: '0.1.92',
      profile: 'medium',
      nodeNetwork: 'custom',
      endpointsServed: 127,
      endpointsMasked: 0,
      utxoCount: 185,
      indexedTxs: 88896,
      indexLagSlots: 1,
      historyNote: 'transaction history is complete from genesis',
    });
    expect(info?.features).toEqual({ fullChain: true, txByHash: true, indexedHistory: true });
  });

  it('getProviderInfo tolerates absent optional routes and resolves unprefixed Dingo root/health', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/blocks/latest')) return res({ slot: 7, hash: 'dd'.repeat(32), height: 2, epoch: 0 });
      if (url === 'http://node-host:3000/health') return res({ is_healthy: true });
      if (url === 'http://node-host:3000/') return res({ url: 'https://blockfrost.io/', version: '0.9.0' });
      return res({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    const p = createProvider({ kind: 'dingo', network: 'preview', nodeApiUrl: 'http://node-host:3000/api/v0' });
    const info = await p.getProviderInfo?.();
    expect(info).toMatchObject({
      provider: 'dingo',
      endpoint: 'http://node-host:3000/api/v0',
      tip: { slot: 7, height: 2 },
      health: true,
      serverVersion: '0.9.0',
    });
    expect(info?.profile).toBeUndefined();
    expect(info?.endpointsServed).toBeUndefined();
    expect(info?.utxoCount).toBeUndefined();
  });

  it('legacy public Blockfrost still requires a project id on a classical network', () => {
    expect(() => new BlockfrostProvider('preview')).toThrow(/projectId/);
    expect(() => new BlockfrostProvider('preview', undefined, { baseUrl: 'http://local/api/v0' })).not.toThrow();
  });

  it('settings default to gerolamo and migrate stored blockfrost selections', async () => {
    const fresh = await new Settings(memoryStore()).get();
    expect(fresh.network).toBe('preview');
    expect(fresh.providerKind).toBe('gerolamo');

    const legacy = await new Settings(memoryStore({ 'bob:settings': { providerKind: 'blockfrost', network: 'preprod' } })).get();
    expect(legacy.providerKind).toBe('gerolamo');
    expect(legacy.network).toBe('preprod');

    const kept = await new Settings(memoryStore({ 'bob:settings': { providerKind: 'dolos', nodeApiUrl: 'http://node:1/api' } })).get();
    expect(kept.providerKind).toBe('dolos');
    expect(kept.nodeApiUrl).toBe('http://node:1/api');
  });
});
