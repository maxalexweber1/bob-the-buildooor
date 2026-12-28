import { describe, expect, it } from 'vitest';
import {
  Credential,
  UTxO,
  Value,
  defaultPreviewGenesisInfos,
  defaultProtocolParameters,
} from '@harmoniclabs/buildooor';
import { mnemonicToRoot } from '../src/core/keys';
import { accountKeys, baseAddressFrom, drepPublicKey, keyHash28, rewardAddress } from '../src/core/address';
import { buildGovTx, type GovTxContext } from '../src/core/gov/tx';
import { drepIdFromHash } from '../src/core/gov/ids';
import { summarizeTx } from '../src/core/tx/summary';
import { conwayRequiredKeyHashes } from '../src/core/tx/conwayKeys';
import { toHex } from '../src/core/crypto/encoding';

const root = mnemonicToRoot('abandon '.repeat(23) + 'art');
const keys = accountKeys(root, 0, 'preview');
const ownAddr = baseAddressFrom(keys, 'testnet', 0);
const stakeCred = Credential.keyHash(keys.stakeKeyHash);
const drepHash = keyHash28(drepPublicKey(keys));
const drepCred = Credential.keyHash(drepHash);
const drepId = drepIdFromHash(drepHash);
const poolId = 'pool1v9rcpu9r59duh9kxqcqhvwa32zajl53hyh80nf6hk8mrc7qj4zx';
const pp = {
  ...defaultProtocolParameters,
  utxoCostPerByte: 4310,
  txFeePerByte: 44,
  txFeeFixed: 155381,
  stakeAddressDeposit: 2_000_000n,
  drepDeposit: 500_000_000n,
};

function ctxWith(lovelace: bigint): GovTxContext {
  const utxo = new UTxO({
    utxoRef: { id: 'aa'.repeat(32), index: 0 },
    resolved: { address: ownAddr, value: Value.lovelaces(lovelace) },
  });
  return {
    protocolParameters: pp,
    genesisInfos: defaultPreviewGenesisInfos,
    utxos: [utxo],
    changeAddress: ownAddr,
    stakeCredential: stakeCred,
    drepCredential: drepCred,
    rewardAddress: rewardAddress(keys, 'testnet'),
  };
}

function desc(tx: Parameters<typeof summarizeTx>[0]): string[] {
  return summarizeTx(tx, ctxWith(1_000_000_000n).utxos, new Set([ownAddr])).certificates.map((c) => c.description);
}

describe('buildGovTx (CIP-1694 / CIP-95)', () => {
  it('delegate-stake: registration+delegation when unregistered, plain delegation when registered', () => {
    const unreg = buildGovTx(ctxWith(1_000_000_000n), { kind: 'delegate-stake', poolId, registered: false });
    expect(desc(unreg)[0]).toContain('Delegate stake to pool');
    expect(summarizeTx(unreg, ctxWith(1_000_000_000n).utxos, new Set([ownAddr])).flags.certificates).toBe(true);
    expect(conwayRequiredKeyHashes(unreg).has(toHex(keys.stakeKeyHash).toLowerCase())).toBe(true);
    // 2 ADA key deposit is locked in this tx: change is far below a plain fee-only tx.
    const reg = buildGovTx(ctxWith(1_000_000_000n), { kind: 'delegate-stake', poolId, registered: true });
    const change0 = unreg.body.outputs[0]?.value.lovelaces ?? 0n;
    const change1 = reg.body.outputs[0]?.value.lovelaces ?? 0n;
    expect(change1 - change0).toBeGreaterThan(1_990_000n);
    expect((unreg.body.certs ?? []).length).toBe(1);
  });

  it('delegate-vote: registration+vote delegation or plain vote delegation (incl. pseudo DReps)', () => {
    const unreg = buildGovTx(ctxWith(1_000_000_000n), { kind: 'delegate-vote', drepId, registered: false });
    expect(desc(unreg)[0]).toContain('Register stake key');
    expect(desc(unreg)[0]?.toLowerCase()).toContain('delegate voting power');
    const reg = buildGovTx(ctxWith(1_000_000_000n), { kind: 'delegate-vote', drepId, registered: true });
    expect(desc(reg)[0]).toContain('Delegate voting power to DRep');
    const abstain = buildGovTx(ctxWith(1_000_000_000n), { kind: 'delegate-vote', drepId: 'drep_always_abstain', registered: true });
    expect(desc(abstain)[0]).toContain('Always Abstain');
  });

  it('delegate-both combines pool + DRep in one certificate', () => {
    const tx = buildGovTx(ctxWith(1_000_000_000n), { kind: 'delegate-both', poolId, drepId, registered: true });
    expect(desc(tx)[0]).toContain('Delegate stake to pool');
    expect(desc(tx)[0]).toContain('voting power');
    expect((tx.body.certs ?? []).length).toBe(1);
  });

  it('drep-register locks the 500 ADA DRep deposit and requires the DRep key', () => {
    const tx = buildGovTx(ctxWith(1_000_000_000n), { kind: 'drep-register' });
    expect(desc(tx)[0]).toContain('Register as a DRep');
    expect(desc(tx)[0]).toContain('500');
    const change = tx.body.outputs[0]?.value.lovelaces ?? 0n;
    expect(change).toBeLessThan(500_000_000n);
    expect(conwayRequiredKeyHashes(tx).has(toHex(drepHash).toLowerCase())).toBe(true);
    // Not enough funds for the deposit → throws instead of building an unbalanced tx.
    expect(() => buildGovTx(ctxWith(100_000_000n), { kind: 'drep-register' })).toThrow();
  });

  it('drep-update and drep-retire build the right certificates', () => {
    const update = buildGovTx(ctxWith(1_000_000_000n), {
      kind: 'drep-update',
      anchor: { url: 'https://example.com/drep.json', hash: 'ab'.repeat(32) },
    });
    expect(desc(update)[0]).toBe('Update DRep metadata');
    const retire = buildGovTx(ctxWith(1_000_000_000n), { kind: 'drep-retire' });
    expect(desc(retire)[0]).toContain('Retire DRep');
    expect(conwayRequiredKeyHashes(retire).has(toHex(drepHash).toLowerCase())).toBe(true);
  });

  it('vote adds voting procedures and requires the DRep key', () => {
    const tx = buildGovTx(ctxWith(1_000_000_000n), {
      kind: 'vote',
      votes: [{ txHash: 'bb'.repeat(32), certIndex: 0, vote: 'yes' }],
    });
    expect(tx.body.votingProcedures).toBeDefined();
    const summary = summarizeTx(tx, ctxWith(1_000_000_000n).utxos, new Set([ownAddr]));
    expect(summary.governance.hasVotes).toBe(true);
    expect(conwayRequiredKeyHashes(tx).has(toHex(drepHash).toLowerCase())).toBe(true);
    expect(() => buildGovTx(ctxWith(1_000_000_000n), { kind: 'vote', votes: [] })).toThrow(/no votes/);
  });

  it('withdraw sends rewards to the reward account and requires the stake key', () => {
    const tx = buildGovTx(ctxWith(1_000_000_000n), { kind: 'withdraw', amount: '3000000' });
    const summary = summarizeTx(tx, ctxWith(1_000_000_000n).utxos, new Set([ownAddr]));
    expect(summary.withdrawals).toHaveLength(1);
    expect(summary.withdrawals[0]?.amount).toBe('3000000');
    expect(conwayRequiredKeyHashes(tx).has(toHex(keys.stakeKeyHash).toLowerCase())).toBe(true);
    expect(() => buildGovTx(ctxWith(1_000_000_000n), { kind: 'withdraw', amount: '0' })).toThrow(/no rewards/);
  });

  it('rejects malformed pool ids and anchor hashes', () => {
    expect(() => buildGovTx(ctxWith(1_000_000_000n), { kind: 'delegate-stake', poolId: 'not-a-pool' })).toThrow();
    expect(() =>
      buildGovTx(ctxWith(1_000_000_000n), { kind: 'drep-update', anchor: { url: 'https://x', hash: 'zz' } }),
    ).toThrow(/anchor hash/);
  });
});
