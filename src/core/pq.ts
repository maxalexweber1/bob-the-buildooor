// Post-quantum keyring primitives for the Quantum Dingo devnet (network magic 165).
// Mirrors Bursa's pq-prototype (blinklabs-io/bursa pq.go, branch pq-prototype):
//   seed = keyed BLAKE2b-512(root 64 B, "bursa-pq-v1"|0|role|0|account BE|index BE)[:32]
//   key  = ML-DSA-44 from the seed; cards are CIP-0206 objects (01 | algId u16 BE | kind | body)
//   credential = blake2b_224(whole vkey object); address format unchanged (57-byte Shelley base).
// Pure & framework-free: no storage, no chrome.*. Secrets never leave the caller.
import { XPrv, blake2b_224, Hash, Signature, Tx, TxWitnessSet, VKeyWitness } from '@harmoniclabs/buildooor';
import { blake2b } from '@noble/hashes/blake2.js';
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js';
import { Role } from './keys';
import { toHex } from './crypto/encoding';

export type PqRole = 'payment' | 'stake' | 'drep';

export const PQ_ML_DSA_44 = 0x0001;
const DERIVATION_DOMAIN = 'bursa-pq-v1';
const KIND_VKEY = 1;
const KIND_SIG = 2;
const ML_DSA_44_PK = 1312;
const ML_DSA_44_SIG = 2420;

function ascii(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

/**
 * Bursa `DerivePQSeed`: each key is an independent keyed BLAKE2b-512 of the root's 64-byte
 * extended secret (kL||kR) over the domain-separated role/account/index message, truncated to 32 B.
 */
export function pqSeedFromRoot(root: XPrv, role: PqRole, account = 0, index = 0): Uint8Array {
  if (
    !Number.isInteger(account) ||
    !Number.isInteger(index) ||
    account < 0 ||
    index < 0 ||
    account >= 0x80000000 ||
    index >= 0x80000000
  ) {
    throw new Error('PQ derivation account/index must be unsigned integers below 2^31');
  }
  const domain = ascii(DERIVATION_DOMAIN);
  const roleBytes = ascii(role);
  const msg = new Uint8Array(domain.length + 1 + roleBytes.length + 1 + 8);
  msg.set(domain, 0);
  let o = domain.length;
  msg[o++] = 0;
  msg.set(roleBytes, o);
  o += roleBytes.length;
  msg[o++] = 0;
  const view = new DataView(msg.buffer, o, 8);
  view.setUint32(0, account, false); // big-endian
  view.setUint32(4, index, false);
  return blake2b(msg, { key: root.toPrivateKeyBytes(), dkLen: 64 }).slice(0, 32);
}

/** CIP-0206 object: version 0x01 || algId (u16 BE) || kind (u8) || body. */
function encodePqObject(algId: number, kind: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + body.length);
  out[0] = 0x01;
  out[1] = (algId >>> 8) & 0xff;
  out[2] = algId & 0xff;
  out[3] = kind;
  out.set(body, 4);
  return out;
}

/** ML-DSA-44 public key → 1316-byte CIP-0206 vkey object (`01 0001 01` + 1312 B body). */
export function pqVkeyObject(publicKey: Uint8Array): Uint8Array {
  if (publicKey.length !== ML_DSA_44_PK) {
    throw new Error(`ML-DSA-44 public key must be ${ML_DSA_44_PK} bytes, got ${publicKey.length}`);
  }
  return encodePqObject(PQ_ML_DSA_44, KIND_VKEY, publicKey);
}

/** ML-DSA-44 signature → 2424-byte CIP-0206 signature object (`01 0001 02` + 2420 B body). */
export function pqSigObject(sig: Uint8Array): Uint8Array {
  if (sig.length !== ML_DSA_44_SIG) {
    throw new Error(`ML-DSA-44 signature must be ${ML_DSA_44_SIG} bytes, got ${sig.length}`);
  }
  return encodePqObject(PQ_ML_DSA_44, KIND_SIG, sig);
}

export interface PqKeyPair {
  /** 1316-byte CIP-0206 vkey object. */
  vkeyObject: Uint8Array;
  /** 2560-byte ML-DSA-44 secret key (never serialised). */
  secretKey: Uint8Array;
}

/** Deterministic ML-DSA-44 keypair from a 32-byte Bursa PQ seed. */
export function pqKeyPair(seed: Uint8Array): PqKeyPair {
  if (seed.length !== 32) throw new Error(`PQ seed must be 32 bytes, got ${seed.length}`);
  const { publicKey, secretKey } = ml_dsa44.keygen(seed);
  return { vkeyObject: pqVkeyObject(publicKey), secretKey };
}

/** Sign a message (for a tx: the blake2b_256 body hash) → 2424-byte CIP-0206 signature object. */
export function pqSignObject(secretKey: Uint8Array, msg: Uint8Array): Uint8Array {
  return pqSigObject(ml_dsa44.sign(msg, secretKey));
}

/** Credential / key hash = blake2b_224 of the whole CIP-0206 vkey object (28 B). */
export function pqKeyHash(vkeyObject: Uint8Array): Uint8Array {
  return Uint8Array.from(blake2b_224(vkeyObject));
}

/** Bytes an ML-DSA-44 CIP-0206 witness adds to a tx (pair 3747 B + map key, tag-258 set, array framing). */
export const PQ_VKEY_WITNESS_BYTES = 3753;

export interface PqSigner {
  /** 1316-byte CIP-0206 vkey object. */
  vkeyObject: Uint8Array;
  /** 2560-byte ML-DSA-44 secret key. */
  secretKey: Uint8Array;
}

/** ML-DSA-44 signer for a Bursa role at account/index (`stake`/`drep` are one key per account). */
export function pqSignerFor(root: XPrv, role: PqRole, account = 0, index = 0): PqSigner {
  const seed = pqSeedFromRoot(root, role, account, role === 'payment' ? index : 0);
  const { vkeyObject, secretKey } = pqKeyPair(seed);
  return { vkeyObject, secretKey };
}

/** ML-DSA-44 signer for a wallet signer ref (External/Internal payment roles share the payment key at `index`). */
export function pqSignerForWalletRole(root: XPrv, role: number, index: number, account = 0): PqSigner {
  if (role === Role.External || role === Role.Internal) return pqSignerFor(root, 'payment', account, index);
  if (role === Role.Staking) return pqSignerFor(root, 'stake', account, 0);
  if (role === Role.DRep) return pqSignerFor(root, 'drep', account, 0);
  throw new Error(`no Bursa PQ key role for wallet role ${role}`);
}

function pqWitness(signer: PqSigner, bodyHash: Uint8Array): VKeyWitness {
  return new VKeyWitness({
    vkey: new Hash(signer.vkeyObject),
    signature: new Signature(pqSignObject(signer.secretKey, bodyHash)),
  });
}

/** Sign a decoded tx body hash with PQ keys, add CIP-0206 vkey witnesses → full signed tx hex. */
export function signTxPq(txCbor: string, signers: PqSigner[]): string {
  const tx = Tx.fromCbor(txCbor);
  const bodyHash = tx.body.hash.toBuffer();
  for (const signer of signers) tx.addVKeyWitness(pqWitness(signer, bodyHash));
  return toHex(tx.toCborBytes());
}

/** CIP-30 / CIP-103: witness set carrying only the PQ witnesses we added (not the whole tx). */
export function signTxWitnessSetPq(txCbor: string, signers: PqSigner[]): string {
  const tx = Tx.fromCbor(txCbor);
  const bodyHash = tx.body.hash.toBuffer();
  const before = tx.witnesses.vkeyWitnesses?.length ?? 0;
  for (const signer of signers) tx.addVKeyWitness(pqWitness(signer, bodyHash));
  const added = (tx.witnesses.vkeyWitnesses ?? []).slice(before);
  return toHex(new TxWitnessSet({ vkeyWitnesses: added }).toCborBytes());
}

/** Verify a CIP-0206 signature object against a vkey object and message (ML-DSA-44). */
export function pqVerify(sigObject: Uint8Array, vkeyObject: Uint8Array, msg: Uint8Array): boolean {
  if (vkeyObject.length !== 4 + ML_DSA_44_PK || sigObject.length !== 4 + ML_DSA_44_SIG) return false;
  if (vkeyObject[0] !== 0x01 || vkeyObject[3] !== KIND_VKEY) return false;
  if (sigObject[0] !== 0x01 || sigObject[3] !== KIND_SIG) return false;
  const vkeyAlg = ((vkeyObject[1] ?? 0) << 8) | (vkeyObject[2] ?? 0);
  const sigAlg = ((sigObject[1] ?? 0) << 8) | (sigObject[2] ?? 0);
  if (vkeyAlg !== PQ_ML_DSA_44 || sigAlg !== PQ_ML_DSA_44) return false;
  return ml_dsa44.verify(sigObject.slice(4), msg, vkeyObject.slice(4));
}
