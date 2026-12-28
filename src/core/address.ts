// Address assembly (EXECUTION_PLAN T1.4). Pure & framework-free: builds CIP-1852 base addresses
// from a BIP32-Ed25519 root key via buildooor. No chrome.*, no key persistence (that's the vault's job).
import {
  type XPrv,
  Address,
  Credential,
  StakeCredentials,
  StakeAddress,
  StakeKeyHash,
  blake2b_224,
} from '@harmoniclabs/buildooor';
import { deriveKey, deriveAccountKey, deriveFromAccount, Role } from './keys';
import { fromHex } from './crypto/encoding';
import { pqKeyPair, pqSeedFromRoot } from './pq';

export type Network = 'mainnet' | 'testnet';
export type ChainNetwork = 'mainnet' | 'preview' | 'preprod' | 'quantum-dingo';

/** Bech32 address network for a chain network — preview, preprod & quantum-dingo use the `addr_test` prefix. */
export function bech32Network(chain: ChainNetwork): Network {
  return chain === 'mainnet' ? 'mainnet' : 'testnet';
}

/** Payment chains that produce a spendable base address: external (receive) or internal (change). */
export type PaymentRole = typeof Role.External | typeof Role.Internal;

/** blake2b_224 (28-byte) hash of raw Ed25519 public-key bytes — a Cardano key hash. */
export function keyHash28(pubKeyBytes: Uint8Array): Uint8Array {
  return blake2b_224(pubKeyBytes);
}

/**
 * CIP-30 address input → Address, accepting bech32 OR hex bytes (project rule, CLAUDE.md §6).
 * Dispatch is unambiguous: every Cardano bech32 address prefix (`addr…`/`stake…`) contains letters
 * outside [0-9a-f], so an input that is pure hex can only be address bytes. Hex goes through the
 * STRICT `fromHex` — malformed input throws, it is never coerced.
 */
export function addressFromCip30Input(input: string): Address {
  const body = input.startsWith('0x') ? input.slice(2) : input;
  const looksHex = /^[0-9a-fA-F]*$/.test(body);
  return looksHex ? Address.fromBytes(fromHex(input)) : Address.fromString(input);
}

/** Payment key-hash credential for m/1852'/1815'/account'/role/index (role 0=external, 1=change);
 *  on a PQ network (`pq`) it is the credential of the Bursa PQ payment key at `account/index`. */
export function paymentCredential(
  root: XPrv,
  account: number,
  index: number,
  role: PaymentRole = Role.External,
  pq = false,
): Credential {
  const pk = pq
    ? pqKeyPair(pqSeedFromRoot(root, 'payment', account, index)).vkeyObject
    : deriveKey(root, account, role, index).public().toPubKeyBytes();
  return Credential.keyHash(keyHash28(pk));
}

/** Staking key-hash credential for m/1852'/1815'/account'/2/0 — one stake key per account (PQ: the Bursa `stake` key). */
export function stakeCredential(root: XPrv, account: number, pq = false): StakeCredentials {
  const pk = pq
    ? pqKeyPair(pqSeedFromRoot(root, 'stake', account, 0)).vkeyObject
    : deriveKey(root, account, Role.Staking, 0).public().toPubKeyBytes();
  return StakeCredentials.keyHash(keyHash28(pk));
}

/**
 * Reusable per-account derivation context: the account-level XPrv + the (shared) stake credential.
 * Build once with `accountKeys`, then derive many addresses cheaply via `baseAddressFrom` — avoids
 * re-deriving the `1852'/1815'/account'` prefix and the stake key per address (expensive in buildooor).
 */
export interface AccountKeys {
  accountKey: XPrv;
  stakeCredential: StakeCredentials;
  /** blake2b_224 of the stake public key — reused to build the reward (stake) address. */
  stakeKeyHash: Uint8Array;
  /**
   * Set on quantum-dingo: payment keys are Bursa PQ ML-DSA-44 keys derived per index from the root
   * (`payment` role), not the ed25519 accountKey chain. External and internal roles resolve to the
   * same PQ payment key at `index` (Bursa has no change role) — change reuses the receive key.
   */
  pqRoot?: { root: XPrv; account: number };
}

export function accountKeys(root: XPrv, account = 0, chain: ChainNetwork = 'preview'): AccountKeys {
  if (chain === 'quantum-dingo') {
    const stakeKeyHash = keyHash28(pqKeyPair(pqSeedFromRoot(root, 'stake', account, 0)).vkeyObject);
    return {
      accountKey: root, // unused on PQ; PQ payment keys derive from pqRoot per index
      stakeCredential: StakeCredentials.keyHash(stakeKeyHash),
      stakeKeyHash,
      pqRoot: { root, account },
    };
  }
  const accountKey = deriveAccountKey(root, account);
  const stakePk = deriveFromAccount(accountKey, Role.Staking, 0).public().toPubKeyBytes();
  const stakeKeyHash = keyHash28(stakePk);
  return { accountKey, stakeCredential: StakeCredentials.keyHash(stakeKeyHash), stakeKeyHash };
}

/** Reward (stake) address for the account — CIP-30 getRewardAddresses (returns hex of its bytes). */
export function rewardAddress(keys: AccountKeys, network: Network): StakeAddress {
  return new StakeAddress({ network, credentials: new StakeKeyHash(keys.stakeKeyHash), type: 'stakeKey' });
}

/** DRep public key — CIP-105 path `…/3/0`; on PQ networks the Bursa `drep` CIP-0206 vkey object. */
export function drepPublicKey(keys: AccountKeys): Uint8Array {
  if (keys.pqRoot) {
    return pqKeyPair(pqSeedFromRoot(keys.pqRoot.root, 'drep', keys.pqRoot.account, 0)).vkeyObject;
  }
  return deriveFromAccount(keys.accountKey, Role.DRep, 0).public().toPubKeyBytes();
}

/** Stake public key — `…/2/0`; on PQ networks the Bursa `stake` CIP-0206 vkey object. */
export function stakePublicKey(keys: AccountKeys): Uint8Array {
  if (keys.pqRoot) {
    return pqKeyPair(pqSeedFromRoot(keys.pqRoot.root, 'stake', keys.pqRoot.account, 0)).vkeyObject;
  }
  return deriveFromAccount(keys.accountKey, Role.Staking, 0).public().toPubKeyBytes();
}

/** Base address for `index` on the given `role` chain, reusing a precomputed `AccountKeys`. */
export function baseAddressFrom(
  keys: AccountKeys,
  network: Network,
  index: number,
  role: PaymentRole = Role.External,
): string {
  // PQ networks: both payment roles use the Bursa `payment` key at `index` (no change role).
  const pk = keys.pqRoot
    ? pqKeyPair(pqSeedFromRoot(keys.pqRoot.root, 'payment', keys.pqRoot.account, index)).vkeyObject
    : deriveFromAccount(keys.accountKey, role, index).public().toPubKeyBytes();
  const pay = Credential.keyHash(keyHash28(pk));
  const addr = network === 'mainnet' ? Address.mainnet(pay, keys.stakeCredential) : Address.testnet(pay, keys.stakeCredential);
  return addr.toString();
}

/**
 * CIP-1852 base address (payment + stake) as bech32: `addr1…` (mainnet) / `addr_test1…` (testnet).
 * `role` selects the external (receive) or internal (change) payment chain; the stake part is shared.
 * `pq` selects the Bursa PQ keyring (quantum-dingo) instead of the ed25519 account chain.
 */
export function baseAddress(
  root: XPrv,
  network: Network,
  account = 0,
  index = 0,
  role: PaymentRole = Role.External,
  pq = false,
): string {
  if (pq) return baseAddressFrom(accountKeys(root, account, 'quantum-dingo'), network, index, role);
  const pay = paymentCredential(root, account, index, role);
  const stake = stakeCredential(root, account);
  const addr = network === 'mainnet' ? Address.mainnet(pay, stake) : Address.testnet(pay, stake);
  return addr.toString();
}
