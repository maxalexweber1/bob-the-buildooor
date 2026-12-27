// P4 — CIP-30 / CIP-103 on quantum-dingo (PQ keyring): enable, addresses, getUtxos, signTx, bulk signing,
// signData refusal. Mocked provider + settings exactly like test/cip30.test.ts, network = quantum-dingo.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => {
  const state = {
    unlocked: true,
    allow: new Set<string>(),
    ext: new Map<string, number[]>(),
    approve: true,
    network: 'preview' as string,
  };
  const provider = {
    name: 'fake',
    network: 'quantum-dingo',
    getUtxos: vi.fn(async () => [] as unknown[]),
    isUsed: vi.fn(async () => false),
    submitTx: vi.fn(async () => 'txhash123'),
    resolveUtxos: vi.fn(async () => [] as unknown[]),
    getStakeRegistration: vi.fn(async () => false),
    getProtocolParameters: vi.fn(async () => ({})),
    getGenesisInfos: vi.fn(async () => ({})),
    getAssetAddresses: vi.fn(async () => [] as Array<{ address: string; quantity: string }>),
  };
  const discoverChain = vi.fn(async () => [] as unknown[]);
  const openApproval = vi.fn(async () => ({ reqId: 'req-test', decision: Promise.resolve(state.approve) }));
  const setApprovalPayload = vi.fn(async () => undefined);
  const cancelApproval = vi.fn(async () => undefined);
  return { state, provider, discoverChain, openApproval, setApprovalPayload, cancelApproval };
});

vi.mock('../src/background/vault', () => ({
  vault: { isUnlocked: async () => h.state.unlocked, getMnemonic: async () => 'abandon '.repeat(23) + 'art' },
}));
vi.mock('../src/background/settings', () => ({
  settings: { get: async () => ({ network: h.state.network, providerKind: 'blockfrost' }) },
}));
vi.mock('../src/background/autolock', () => ({ touchAutoLock: () => undefined }));
vi.mock('../src/background/discovery', () => ({ discoverChain: h.discoverChain, nextReceiveIndex: (list: unknown[]) => list.length }));
vi.mock('../src/background/walletProvider', () => ({ getProvider: async () => h.provider }));
vi.mock('../src/background/dapp/allowlist', () => ({
  allowlist: {
    has: async (o: string) => h.state.allow.has(o),
    add: async (o: string, ext: number[] = []) => {
      h.state.allow.add(o);
      h.state.ext.set(o, ext);
    },
    getExtensions: async (o: string) => h.state.ext.get(o) ?? [],
    list: async () => [...h.state.allow],
    remove: async (o: string) => {
      h.state.allow.delete(o);
      h.state.ext.delete(o);
    },
  },
}));
vi.mock('../src/background/dapp/approvals', () => ({
  requestApproval: async () => h.state.approve,
  openApproval: h.openApproval,
  setApprovalPayload: h.setApprovalPayload,
  cancelApproval: h.cancelApproval,
}));

import { handleCip30, clearCip30DiscoveryCache } from '../src/background/cip30/handlers';
import { UTxO, Value, Address, TxWitnessSet, Tx, XPrv, defaultProtocolParameters, defaultPreviewGenesisInfos } from '@harmoniclabs/buildooor';
import { buildSend } from '../src/core/tx/build';
import { mnemonicToRoot, Role } from '../src/core/keys';
import { accountKeys, baseAddressFrom, rewardAddress, drepPublicKey, stakePublicKey, keyHash28 } from '../src/core/address';
import { pqVerify } from '../src/core/pq';
import { fromHex, toHex } from '../src/core/crypto/encoding';
import { DataSignErrorCode } from '../src/shared/errors';

const ORIGIN = 'https://dapp.example';
const MNEMONIC = 'abandon '.repeat(23) + 'art';
const root = mnemonicToRoot(MNEMONIC);
const keysPq = accountKeys(root, 0, 'quantum-dingo');
const ownPq = baseAddressFrom(keysPq, 'testnet', 0, Role.External);
const nextPq = baseAddressFrom(keysPq, 'testnet', 1, Role.External);
const otherPq = baseAddressFrom(accountKeys(XPrv.fromEntropy(new Uint8Array(32)), 0, 'quantum-dingo'), 'testnet', 0, Role.External);
const pp = { ...defaultProtocolParameters, utxoCostPerByte: 4310, txFeePerByte: 44, txFeeFixed: 155381 };

function dingoUtxo(hexId: string): UTxO {
  return new UTxO({ utxoRef: { id: hexId.repeat(32), index: 0 }, resolved: { address: ownPq, value: Value.lovelaces(10_000_000n) } });
}

function dingoUnsignedTx(hexId = 'aa'): string {
  const tx = buildSend(
    { protocolParameters: pp, genesisInfos: defaultPreviewGenesisInfos, utxos: [dingoUtxo(hexId)], changeAddress: ownPq, pq: true },
    { toAddress: otherPq, lovelace: 3_000_000n },
  );
  return toHex(tx.toCborBytes());
}

function checkWitness(witHex: string, bodyHash: Uint8Array): void {
  const ws = TxWitnessSet.fromCbor(witHex);
  expect(ws.vkeyWitnesses).toHaveLength(1);
  const w = ws.vkeyWitnesses?.[0];
  if (!w) throw new Error('expected a vkey witness');
  expect(w.vkey.toBuffer()).toHaveLength(1316);
  expect(w.signature.toBuffer()).toHaveLength(2424);
  expect(pqVerify(w.signature.toBuffer(), w.vkey.toBuffer(), bodyHash)).toBe(true);
}

beforeEach(() => {
  h.state.unlocked = true;
  h.state.allow = new Set();
  h.state.ext = new Map();
  h.state.approve = true;
  h.state.network = 'quantum-dingo';
  clearCip30DiscoveryCache();
  h.discoverChain.mockReset();
  h.discoverChain.mockImplementation(async (_r: unknown, _n: string, role: number) =>
    role === Role.External ? [{ index: 0, address: ownPq, role }] : [],
  );
  h.provider.resolveUtxos.mockReset();
  h.provider.resolveUtxos.mockResolvedValue([]);
  h.provider.getUtxos.mockReset();
  h.provider.getUtxos.mockResolvedValue([]);
  h.openApproval.mockClear();
  h.setApprovalPayload.mockClear();
  h.cancelApproval.mockClear();
});

describe('handleCip30 on quantum-dingo (PQ keyring)', () => {
  it('enable() grants cip103 and getNetworkId is 0 (testnet)', async () => {
    const granted = (await handleCip30('enable', [[{ cip: 103 }]], ORIGIN)) as Array<{ cip: number }>;
    expect(granted.map((g) => g.cip)).toContain(103);
    expect(await handleCip30('getNetworkId', [], ORIGIN)).toBe(0);
    expect(await handleCip30('getExtensions', [], ORIGIN)).toEqual([{ cip: 103 }]);
  });

  it('address methods return the PQ-derived addresses (hex) + PQ reward address/key objects', async () => {
    h.state.allow.add(ORIGIN);
    h.state.ext.set(ORIGIN, [95]);
    const used = (await handleCip30('getUsedAddresses', [], ORIGIN)) as string[];
    expect(used).toHaveLength(1);
    if (!used[0]) throw new Error('expected a used address');
    expect(Address.fromBytes(fromHex(used[0])).toString()).toBe(ownPq);

    const unused = (await handleCip30('getUnusedAddresses', [], ORIGIN)) as string[];
    if (!unused[0]) throw new Error('expected an unused address');
    expect(Address.fromBytes(fromHex(unused[0])).toString()).toBe(nextPq);

    const change = (await handleCip30('getChangeAddress', [], ORIGIN)) as string;
    expect(Address.fromBytes(fromHex(change)).toString()).toBe(ownPq); // change shares the payment key at index 0

    const rewards = (await handleCip30('getRewardAddresses', [], ORIGIN)) as string[];
    expect(rewards[0]).toBe(toHex(rewardAddress(keysPq, 'testnet').toBuffer()));

    // PQ vkey objects (1316 B objects, 2632 hex) for DRep / stake CIP-95 getters.
    const drep = (await handleCip30('cip95.getPubDRepKey', [], ORIGIN)) as string;
    expect(drep.length).toBe(1316 * 2);
    expect(keyHash28(fromHex(drep))).toEqual(keyHash28(drepPublicKey(keysPq)));
    expect(keyHash28(stakePublicKey(keysPq))).toEqual(keysPq.stakeKeyHash);
  });

  it('getUtxos returns [] for an empty wallet on dingo', async () => {
    h.state.allow.add(ORIGIN);
    expect(await handleCip30('getUtxos', [undefined, undefined], ORIGIN)).toEqual([]);
  });

  it('signTx returns a ML-DSA-44 witness set over the dingo tx body hash', async () => {
    h.state.allow.add(ORIGIN);
    const utxo = dingoUtxo('aa');
    h.provider.resolveUtxos.mockResolvedValue([utxo]);
    const txCbor = dingoUnsignedTx('aa');
    const witHex = (await handleCip30('signTx', [txCbor, false], ORIGIN)) as string;
    const tx = Tx.fromCbor(txCbor);
    checkWitness(witHex, tx.body.hash.toBuffer());
  });

  it('cip103.signTxs returns one PQ witness set per tx, each over its own body hash', async () => {
    h.state.allow.add(ORIGIN);
    h.state.ext.set(ORIGIN, [103]);
    const u1 = dingoUtxo('aa');
    const u2 = dingoUtxo('bb');
    h.provider.resolveUtxos.mockResolvedValue([u1, u2]);
    const tx1 = dingoUnsignedTx('aa');
    const tx2 = dingoUnsignedTx('bb');
    const out = (await handleCip30('cip103.signTxs', [[{ cbor: tx1, partialSign: false }, { cbor: tx2, partialSign: false }]], ORIGIN)) as string[];
    expect(out).toHaveLength(2);
    const [firstOut, secondOut] = out;
    if (!firstOut || !secondOut) throw new Error('expected one witness set per tx');
    checkWitness(firstOut, Tx.fromCbor(tx1).body.hash.toBuffer());
    checkWitness(secondOut, Tx.fromCbor(tx2).body.hash.toBuffer());
    expect(firstOut).not.toBe(secondOut);
  });

  it('cip103.signTxs requires the cip103 extension to be granted', async () => {
    h.state.allow.add(ORIGIN);
    h.provider.resolveUtxos.mockResolvedValue([dingoUtxo('aa')]);
    await expect(
      handleCip30('cip103.signTxs', [[{ cbor: dingoUnsignedTx('aa'), partialSign: false }]], ORIGIN),
    ).rejects.toMatchObject({ code: -1 });
  });

  it('signData is refused on dingo (no PQ COSE) before any prompt, CIP-95 too', async () => {
    h.state.allow.add(ORIGIN);
    h.state.ext.set(ORIGIN, [95]);
    const payload = toHex(new TextEncoder().encode('hello'));
    await expect(handleCip30('signData', [ownPq, payload], ORIGIN)).rejects.toMatchObject({
      code: DataSignErrorCode.ProofGeneration,
    });
    await expect(handleCip30('cip95.signData', [ownPq, payload], ORIGIN)).rejects.toMatchObject({
      code: DataSignErrorCode.ProofGeneration,
    });
    expect(h.openApproval).not.toHaveBeenCalled();
  });
});
