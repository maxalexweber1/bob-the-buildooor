import { describe, it, expect } from 'vitest';
import { createProvider } from '../src/background/provider/index';
import { BLOCKFROST_BASE_URL, defaultQuantumDingoGenesisInfos, genesisInfosFor } from '../src/background/provider/network';
import { bech32Network } from '../src/core/address';
import { ledgerNetwork } from '../src/core/hw/ledgerTx';

describe('quantum-dingo network option', () => {
  it('ships devnet genesis geometry and testnet addresses', () => {
    expect(genesisInfosFor('quantum-dingo')).toBe(defaultQuantumDingoGenesisInfos);
    expect(defaultQuantumDingoGenesisInfos.systemStartPosixMs).toBe(1_797_584_192_000);
    expect(defaultQuantumDingoGenesisInfos.slotLengthMs).toBe(1000);
    expect(defaultQuantumDingoGenesisInfos.startSlotNo).toBe(0);
    expect(bech32Network('quantum-dingo')).toBe('testnet');
    expect(ledgerNetwork('quantum-dingo')).toEqual({ networkId: 0, protocolMagic: 165 });
    expect(BLOCKFROST_BASE_URL['quantum-dingo']).toBe('https://qdexplorer.onchainapps.io/api/v0');
  });

  it('builds a keyless blockfrost provider for the devnet MiniBF', async () => {
    const p = createProvider({ kind: 'blockfrost', network: 'quantum-dingo' });
    expect(p.network).toBe('quantum-dingo');
    expect(await p.getGenesisInfos()).toEqual(defaultQuantumDingoGenesisInfos);
  });

  it('keeps the blocking-project-id rule for classical networks', () => {
    expect(() => createProvider({ kind: 'blockfrost', network: 'preview' })).toThrow(/project id/);
    expect(BLOCKFROST_BASE_URL.preview).toBe('https://cardano-preview.blockfrost.io/api/v0');
    expect(genesisInfosFor('preprod').startSlotNo).toBe(86400);
  });
});
