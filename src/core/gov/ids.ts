// Governance identifier codecs (CIP-105 DRep key hashes + CIP-129 governance IDs).
// Pure and framework-free: no chrome.*, no provider access.
//
// CIP-129 DRep credential bytes = 1 header byte + 28-byte hash. DRep header = 0x2<c>:
//   0x22 = key hash, 0x23 = script hash. CIP-105's legacy 28-byte `drep1…` ids are accepted too.
import {
  DRepAlwaysAbstain,
  DRepAlwaysNoConfidence,
  DRepKeyHash,
  DRepScript,
  Hash28,
  decodeBech32,
  encodeBech32,
  type DRep,
} from '@harmoniclabs/buildooor';
import { fromHex, toHex } from '../crypto/encoding';

export const DREP_ABSTAIN_ID = 'drep_always_abstain';
export const DREP_NO_CONFIDENCE_ID = 'drep_always_no_confidence';

export type ParsedDRepId =
  | { kind: 'key' | 'script'; hash: Uint8Array; id: string }
  | { kind: 'abstain' | 'no_confidence'; id: string };

/** Encode a 28-byte DRep credential hash as a CIP-129 `drep1…` identifier (0x22 key / 0x23 script). */
export function drepIdFromHash(hash: Uint8Array, script = false): string {
  if (hash.length !== 28) throw new Error('DRep credential hash must be 28 bytes');
  const bytes = new Uint8Array(29);
  bytes[0] = script ? 0x23 : 0x22;
  bytes.set(hash, 1);
  return encodeBech32('drep', bytes);
}

/** Accepts CIP-129 `drep1…` (29-byte header+hash), legacy CIP-105 `drep1…` (28-byte key hash), 56/58-hex, or pseudo DReps. */
export function parseDRepId(input: string): ParsedDRepId {
  const raw = input.trim();
  const lower = raw.toLowerCase();
  if (lower === DREP_ABSTAIN_ID) return { kind: 'abstain', id: DREP_ABSTAIN_ID };
  if (lower === DREP_NO_CONFIDENCE_ID) return { kind: 'no_confidence', id: DREP_NO_CONFIDENCE_ID };
  if (lower === 'abstain') return { kind: 'abstain', id: DREP_ABSTAIN_ID };
  if (lower === 'no_confidence' || lower === 'no-confidence') {
    return { kind: 'no_confidence', id: DREP_NO_CONFIDENCE_ID };
  }
  if (lower.length === 0) throw new Error('DRep ID is required');

  let bytes: Uint8Array;
  let fromBech32 = false;
  if (/^(drep)1[0-9a-z]+$/.test(lower)) {
    const [hrp, data] = decodeBech32(lower);
    if (hrp !== 'drep') throw new Error('not a DRep identifier');
    bytes = Uint8Array.from(data);
    fromBech32 = true;
  } else {
    const clean = lower.startsWith('0x') ? lower.slice(2) : lower;
    if (!/^[0-9a-f]+$/.test(clean)) throw new Error('invalid DRep ID (expected drep1…, drep_always_*, or hex)');
    bytes = fromHex(clean);
  }

  if (bytes.length === 28) {
    return { kind: 'key', hash: bytes, id: drepIdFromHash(bytes, false) };
  }
  if (bytes.length === 29) {
    const header = bytes[0] ?? 0;
    if (header !== 0x22 && header !== 0x23) throw new Error('unsupported DRep identifier header');
    const hash = bytes.slice(1);
    return { kind: header === 0x22 ? 'key' : 'script', hash, id: drepIdFromHash(hash, header === 0x23) };
  }
  if (!fromBech32 && bytes.length !== 0) throw new Error('invalid DRep ID length');
  throw new Error('invalid DRep ID');
}

/** Parsed DRep ID → buildooor/ledger-ts DRep value for certificates. */
export function drepToLedger(parsed: ParsedDRepId): DRep {
  switch (parsed.kind) {
    case 'key':
      return new DRepKeyHash({ hash: new Hash28(parsed.hash) });
    case 'script':
      return new DRepScript({ hash: new Hash28(parsed.hash) });
    case 'abstain':
      return new DRepAlwaysAbstain();
    case 'no_confidence':
      return new DRepAlwaysNoConfidence();
  }
}

/** Parse a pool id (`pool1…` bech32 or 56-hex key hash) → canonical bech32 + 28-byte hash. */
export function parsePoolId(input: string): { id: string; keyHash: Uint8Array } {
  const raw = input.trim();
  if (raw.length === 0) throw new Error('pool ID is required');
  let hash: Uint8Array;
  if (/^pool1[0-9a-z]+$/.test(raw.toLowerCase())) {
    const [hrp, data] = decodeBech32(raw.toLowerCase());
    if (hrp !== 'pool') throw new Error('not a pool identifier');
    hash = Uint8Array.from(data);
  } else {
    const clean = raw.startsWith('0x') ? raw.slice(2) : raw;
    if (!/^[0-9a-fA-F]{56}$/.test(clean)) throw new Error('invalid pool ID (expected pool1… or 56-hex hash)');
    hash = fromHex(clean);
  }
  if (hash.length !== 28) throw new Error('pool key hash must be 28 bytes');
  return { id: encodeBech32('pool', hash), keyHash: hash };
}

/** Short display form of any bech32/hex identifier. */
export function shortId(id: string, head = 10, tail = 6): string {
  if (id.length <= head + tail + 1) return id;
  return `${id.slice(0, head)}…${id.slice(-tail)}`;
}

/** Hex of a 28-byte DRep key hash from a raw public key byte array. */
export function hexHash(hash: Uint8Array): string {
  return toHex(hash);
}
