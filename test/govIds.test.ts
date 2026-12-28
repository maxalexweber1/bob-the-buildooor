import { describe, expect, it } from 'vitest';
import {
  DRepAlwaysAbstain,
  DRepAlwaysNoConfidence,
  DRepKeyHash,
  DRepScript,
  encodeBech32,
} from '@harmoniclabs/buildooor';
import {
  DREP_ABSTAIN_ID,
  DREP_NO_CONFIDENCE_ID,
  drepIdFromHash,
  drepToLedger,
  parseDRepId,
  parsePoolId,
  shortId,
} from '../src/core/gov/ids';
import { fromHex, toHex } from '../src/core/crypto/encoding';

const HASH_HEX = '796e6d192fe3383b7df51017f1394e75f26f8f35c18d10b37fab3ce6';
const HASH = fromHex(HASH_HEX);

describe('governance identifiers (CIP-105 / CIP-129)', () => {
  it('drepIdFromHash round-trips key and script ids through parseDRepId', () => {
    const keyId = drepIdFromHash(HASH, false);
    expect(keyId.startsWith('drep1')).toBe(true);
    const keyParsed = parseDRepId(keyId);
    expect(keyParsed.kind).toBe('key');
    if (keyParsed.kind === 'key' || keyParsed.kind === 'script') expect(toHex(keyParsed.hash)).toBe(HASH_HEX);

    const scriptId = drepIdFromHash(HASH, true);
    const scriptParsed = parseDRepId(scriptId);
    expect(scriptParsed.kind).toBe('script');
    if (scriptParsed.kind === 'key' || scriptParsed.kind === 'script') expect(toHex(scriptParsed.hash)).toBe(HASH_HEX);
    expect(scriptId).not.toBe(keyId);
  });

  it('accepts legacy CIP-105 28-byte drep1 ids and 56/58-hex', () => {
    const legacy = encodeBech32('drep', HASH);
    const p = parseDRepId(legacy);
    expect(p.kind).toBe('key');
    if (p.kind === 'key' || p.kind === 'script') expect(toHex(p.hash)).toBe(HASH_HEX);

    const hexParsed = parseDRepId(HASH_HEX);
    expect(hexParsed.id).toBe(drepIdFromHash(HASH, false));

    const scriptHex = `0x23${HASH_HEX}`;
    expect(parseDRepId(scriptHex).kind).toBe('script');
    expect(parseDRepId('0x22' + HASH_HEX).id).toBe(drepIdFromHash(HASH, false));
  });

  it('parses pseudo DReps and rejects malformed input', () => {
    expect(parseDRepId('drep_always_abstain')).toEqual({ kind: 'abstain', id: DREP_ABSTAIN_ID });
    expect(parseDRepId('DREP_ALWAYS_NO_CONFIDENCE')).toEqual({ kind: 'no_confidence', id: DREP_NO_CONFIDENCE_ID });
    expect(parseDRepId('abstain')).toEqual({ kind: 'abstain', id: DREP_ABSTAIN_ID });
    expect(() => parseDRepId('')).toThrow();
    expect(() => parseDRepId('drep_what')).toThrow();
    expect(() => parseDRepId('zz'.repeat(28))).toThrow();
    expect(() => parseDRepId('0x24' + HASH_HEX)).toThrow();
  });

  it('maps parsed DRep ids to ledger DRep values', () => {
    expect(drepToLedger(parseDRepId(drepIdFromHash(HASH)))).toBeInstanceOf(DRepKeyHash);
    expect(drepToLedger(parseDRepId(drepIdFromHash(HASH, true)))).toBeInstanceOf(DRepScript);
    expect(drepToLedger(parseDRepId('drep_always_abstain'))).toBeInstanceOf(DRepAlwaysAbstain);
    expect(drepToLedger(parseDRepId('drep_always_no_confidence'))).toBeInstanceOf(DRepAlwaysNoConfidence);
  });

  it('parsePoolId accepts 56-hex and pool1 bech32', () => {
    const fromHexId = parsePoolId(HASH_HEX);
    expect(fromHexId.id.startsWith('pool1')).toBe(true);
    expect(toHex(fromHexId.keyHash)).toBe(HASH_HEX);
    expect(parsePoolId(fromHexId.id).id).toBe(fromHexId.id);
    expect(() => parsePoolId('pool1bad')).toThrow();
    expect(() => parsePoolId('abcd')).toThrow();
  });

  it('shortId truncates only long identifiers', () => {
    expect(shortId('short', 10, 6)).toBe('short');
    expect(shortId('drep1' + 'a'.repeat(40))).toContain('…');
  });
});
