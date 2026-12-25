import { describe, it, expect } from 'vitest';
import { Address, Credential, StakeCredentials, XPrv } from '@harmoniclabs/buildooor';
import { fromHex, toHex } from '../src/core/crypto/encoding';
import { accountKeys, baseAddress, baseAddressFrom } from '../src/core/address';
import { Role } from '../src/core/keys';
import { pqKeyHash, pqKeyPair, pqSeedFromRoot, pqSignObject, pqVerify } from '../src/core/pq';

// Bursa pq-prototype pq_test.go TestDerivePQSeedVectors (zero-entropy root).
const ZERO_ROOT = () => XPrv.fromEntropy(new Uint8Array(32));

// Quantum Dingo drip-wallet fixture (wallet.json): Bursa PQ seeds -> ML-DSA-44 objects -> address.
const PAY_SEED = 'adbd29a9b838099d1f20c88f236e92a52327c0df4c3392e6d745bbfb4beffb19';
const STAKE_SEED = '419f6dae3c73a2b5d34b242e1320ecdf3bbd2bcc81d626c21967958b3169af49';
const PAY_HASH = 'eafca7056fa7c800aa5a851f64053e921684e0cafb7bfe152168b1b3';
const STAKE_HASH = '979a6e4cf855c5c32c2257c6fc4c237aeb65a2c791a0ec47dbe69d87';
const ADDR = 'addr_test1qr40efc9d7nusq92t2z37eq986fpdp8qetahhls4y95trvuhnfhye7z4chpjcgjhcm7ycgm6adj693u35rky0klxnkrsljes83';

describe('Bursa PQ seed derivation', () => {
  it('matches the Bursa pq_test.go vectors (payment 0/0 and 1/2)', () => {
    const root = ZERO_ROOT();
    expect(toHex(pqSeedFromRoot(root, 'payment', 0, 0))).toBe(
      'f0b0cfcddfa4530218e252be6a95d0d4835a83446b6dfd6e4ad0d563c119f380',
    );
    expect(toHex(pqSeedFromRoot(root, 'payment', 1, 2))).toBe(
      'a34b82179e628ffcd9646cf10aca17243a3d25e26514e3973afe503eefac8823',
    );
  });

  it('separates roles and indices and rejects hardened indices', () => {
    const root = ZERO_ROOT();
    const pay = toHex(pqSeedFromRoot(root, 'payment', 0, 0));
    expect(toHex(pqSeedFromRoot(root, 'stake', 0, 0))).not.toBe(pay);
    expect(toHex(pqSeedFromRoot(root, 'drep', 0, 0))).not.toBe(pay);
    expect(toHex(pqSeedFromRoot(root, 'payment', 0, 1))).not.toBe(pay);
    expect(() => pqSeedFromRoot(root, 'payment', 0, 0x80000000)).toThrow(/below 2\^31/);
  });
});

describe('ML-DSA-44 CIP-0206 objects and credentials', () => {
  it('rebuilds the drip-wallet key objects, hashes and address', () => {
    const pay = pqKeyPair(fromHex(PAY_SEED));
    expect(pay.vkeyObject).toHaveLength(1316);
    expect(toHex(pay.vkeyObject.slice(0, 4))).toBe('01000101');
    expect(toHex(pqKeyHash(pay.vkeyObject))).toBe(PAY_HASH);

    const stake = pqKeyPair(fromHex(STAKE_SEED));
    expect(toHex(pqKeyHash(stake.vkeyObject))).toBe(STAKE_HASH);

    const payCred = Credential.keyHash(Uint8Array.from(pqKeyHash(pay.vkeyObject)));
    const stakeCred = StakeCredentials.keyHash(Uint8Array.from(pqKeyHash(stake.vkeyObject)));
    expect(Address.testnet(payCred, stakeCred).toString()).toBe(ADDR);
  });

  it('signs a 32-byte body hash as a 2424-byte object and verifies it', () => {
    const pay = pqKeyPair(fromHex(PAY_SEED));
    const msg = new Uint8Array(32).fill(9);
    const sig = pqSignObject(pay.secretKey, msg);
    expect(sig).toHaveLength(2424);
    expect(toHex(sig.slice(0, 4))).toBe('01000102');
    expect(pqVerify(sig, pay.vkeyObject, msg)).toBe(true);
    expect(pqVerify(sig, pay.vkeyObject, new Uint8Array(32).fill(8))).toBe(false);
  });
});

describe('quantum-dingo accountKeys / baseAddress (PQ keyring) vs classical', () => {
  it('quantum-dingo uses Bursa PQ keys; external and internal roles share the payment key', () => {
    const root = ZERO_ROOT();
    const pq = accountKeys(root, 0, 'quantum-dingo');
    expect(pq.pqRoot).toBeDefined();
    // stake credential = Bursa stake key at account 0
    const stakeObj = pqKeyPair(pqSeedFromRoot(root, 'stake', 0, 0)).vkeyObject;
    expect(toHex(pq.stakeKeyHash)).toBe(toHex(pqKeyHash(stakeObj)));

    const ext = baseAddressFrom(pq, 'testnet', 3, Role.External);
    const intl = baseAddressFrom(pq, 'testnet', 3, Role.Internal);
    expect(ext).toBe(intl);
    expect(ext).toBe(baseAddress(root, 'testnet', 0, 3, Role.External, true));
    // address body = header 0x00 + pay hash + stake hash
    const bytes = Address.fromString(ext).toBuffer();
    expect(bytes[0]).toBe(0x00);
    expect(toHex(bytes.slice(1, 29))).toBe(toHex(pqKeyHash(pqKeyPair(pqSeedFromRoot(root, 'payment', 0, 3)).vkeyObject)));
    expect(toHex(bytes.slice(29))).toBe(toHex(pq.stakeKeyHash));
  });

  it('classical networks keep the ed25519 account chain (no PQ fields)', () => {
    const root = ZERO_ROOT();
    const cls = accountKeys(root, 0, 'preview');
    expect(cls.pqRoot).toBeUndefined();
    const pq = accountKeys(root, 0, 'quantum-dingo');
    expect(baseAddressFrom(cls, 'testnet', 0)).not.toBe(baseAddressFrom(pq, 'testnet', 0));
  });
});
