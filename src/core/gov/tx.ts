// Governance + delegation transaction building (CIP-1694 / CIP-95). Pure & framework-free: wraps
// buildooor's TxBuilder for certificate-only txs (stake / vote / DRep certs, votes, reward
// withdrawals) whose change returns to the wallet's own address. Signing stays separate.
import {
  CertRegistrationDrep,
  CertStakeDelegation,
  CertStakeRegistrationDeleg,
  CertStakeVoteDeleg,
  CertStakeVoteRegistrationDeleg,
  CertUnRegistrationDrep,
  CertUpdateDrep,
  CertVoteDeleg,
  CertVoteRegistrationDeleg,
  Credential,
  Hash28,
  TxBuilder,
  Vote,
  Voter,
  VoterKind,
  VotingProcedure,
  type GenesisInfos,
  type IAnchor,
  type IVotingProceduresEntry,
  type ProtocolParameters,
  type StakeAddress,
  type Tx,
  type UTxO,
} from '@harmoniclabs/buildooor';
import { selectInputs } from '../tx/coinSelect';
import { PQ_VKEY_WITNESS_BYTES } from '../pq';
import { drepToLedger, parseDRepId, parsePoolId } from './ids';

/** Optional metadata anchor (CIP-100 / CIP-119): a URL + 32-byte blake2b-256 hash (hex). */
export interface GovAnchor {
  url: string;
  hash: string;
}

export interface GovVoteChoice {
  txHash: string;
  certIndex: number;
  vote: 'yes' | 'no' | 'abstain';
  anchor?: GovAnchor | undefined;
}

/**
 * The governance/delegation action to build. `registered` is filled in by the wallet handler from
 * the on-chain stake account (UI never sends it): false → the tx registers the stake key in the same
 * certificate, paying the key deposit.
 */
export type GovAction =
  | { kind: 'delegate-stake'; poolId: string; registered?: boolean | undefined }
  | { kind: 'delegate-vote'; drepId: string; registered?: boolean | undefined }
  | { kind: 'delegate-both'; poolId: string; drepId: string; registered?: boolean | undefined }
  | { kind: 'drep-register'; anchor?: GovAnchor | undefined }
  | { kind: 'drep-update'; anchor?: GovAnchor | undefined }
  | { kind: 'drep-retire' }
  | { kind: 'vote'; votes: GovVoteChoice[] }
  | { kind: 'withdraw'; amount?: string | undefined };

export interface GovTxContext {
  protocolParameters: ProtocolParameters;
  genesisInfos: GenesisInfos;
  utxos: UTxO[];
  changeAddress: string;
  pq?: boolean | undefined;
  /** Stake key credential (hash of the wallet's stake public key). */
  stakeCredential: Credential;
  /** DRep key credential (hash of the wallet's DRep public key, CIP-105 path .../3/0). */
  drepCredential: Credential;
  /** Wallet reward account — required by `withdraw`. */
  rewardAddress?: StakeAddress | undefined;
}

type BuildArgs = Parameters<TxBuilder['buildSync']>[0];
type CertArg = NonNullable<BuildArgs['certificates']>[number];
type WithdrawalArg = NonNullable<BuildArgs['withdrawals']>[number];

function big(v: unknown): bigint {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number' || typeof v === 'string') return BigInt(v);
  throw new Error('invalid lovelace amount');
}

function toAnchor(a: GovAnchor): IAnchor {
  if (!/^[0-9a-f]{64}$/i.test(a.hash)) throw new Error('anchor hash must be 32-byte hex (blake2b-256)');
  const url = a.url.trim();
  if (url.length === 0) throw new Error('anchor url is required');
  return { url, anchorDataHash: a.hash };
}

function voteValue(v: GovVoteChoice['vote']): Vote {
  switch (v) {
    case 'yes':
      return Vote.Yes;
    case 'no':
      return Vote.No;
    case 'abstain':
      return Vote.Abstain;
  }
}

/** Build an unsigned governance/delegation tx. Throws on malformed ids, missing rewards or funds. */
export function buildGovTx(ctx: GovTxContext, action: GovAction): Tx {
  const pp = ctx.protocolParameters;
  const keyDeposit = big(pp.stakeAddressDeposit);
  const drepDeposit = big(pp.drepDeposit);

  let certificates: CertArg[] = [];
  let votingProcedures: IVotingProceduresEntry[] = [];
  let withdrawals: WithdrawalArg[] = [];
  let deposit = 0n;

  switch (action.kind) {
    case 'delegate-stake': {
      const poolKeyHash = new Hash28(parsePoolId(action.poolId).keyHash);
      const registered = action.registered === true;
      certificates = [
        {
          cert: registered
            ? new CertStakeDelegation({ stakeCredential: ctx.stakeCredential, poolKeyHash })
            : new CertStakeRegistrationDeleg({ stakeCredential: ctx.stakeCredential, poolKeyHash, coin: keyDeposit }),
        },
      ];
      if (!registered) deposit = keyDeposit;
      break;
    }
    case 'delegate-vote': {
      const drep = drepToLedger(parseDRepId(action.drepId));
      const registered = action.registered === true;
      certificates = [
        {
          cert: registered
            ? new CertVoteDeleg({ stakeCredential: ctx.stakeCredential, drep })
            : new CertVoteRegistrationDeleg({ stakeCredential: ctx.stakeCredential, drep, coin: keyDeposit }),
        },
      ];
      if (!registered) deposit = keyDeposit;
      break;
    }
    case 'delegate-both': {
      const poolKeyHash = new Hash28(parsePoolId(action.poolId).keyHash);
      const drep = drepToLedger(parseDRepId(action.drepId));
      const registered = action.registered === true;
      certificates = [
        {
          cert: registered
            ? new CertStakeVoteDeleg({ stakeCredential: ctx.stakeCredential, poolKeyHash, drep })
            : new CertStakeVoteRegistrationDeleg({
                stakeCredential: ctx.stakeCredential,
                poolKeyHash,
                drep,
                coin: keyDeposit,
              }),
        },
      ];
      if (!registered) deposit = keyDeposit;
      break;
    }
    case 'drep-register': {
      certificates = [
        {
          cert: new CertRegistrationDrep({
            drepCredential: ctx.drepCredential,
            coin: drepDeposit,
            ...(action.anchor ? { anchor: toAnchor(action.anchor) } : {}),
          }),
        },
      ];
      deposit = drepDeposit;
      break;
    }
    case 'drep-update': {
      certificates = [
        {
          cert: new CertUpdateDrep({
            drepCredential: ctx.drepCredential,
            ...(action.anchor ? { anchor: toAnchor(action.anchor) } : {}),
          }),
        },
      ];
      break;
    }
    case 'drep-retire': {
      certificates = [
        {
          cert: new CertUnRegistrationDrep({ drepCredential: ctx.drepCredential, coin: drepDeposit }),
        },
      ];
      break;
    }
    case 'vote': {
      if (action.votes.length === 0) throw new Error('no votes to cast');
      const voter = new Voter({ kind: VoterKind.DRepKeyHash, hash: ctx.drepCredential.hash });
      const votes = action.votes.map((v) => ({
        govActionId: { id: v.txHash, index: v.certIndex },
        vote: new VotingProcedure({
          vote: voteValue(v.vote),
          ...(v.anchor ? { anchor: toAnchor(v.anchor) } : {}),
        }),
      }));
      votingProcedures = [{ voter, votes }];
      break;
    }
    case 'withdraw': {
      if (!ctx.rewardAddress) throw new Error('reward address is required to withdraw');
      const amount = big(action.amount ?? '0');
      if (amount <= 0n) throw new Error('no rewards available to withdraw');
      withdrawals = [{ withdrawal: { rewardAccount: ctx.rewardAddress, amount } }];
      break;
    }
  }

  const tb = new TxBuilder(
    pp,
    ctx.genesisInfos,
    ctx.pq ? { assumedVkeyWitnessBytes: PQ_VKEY_WITNESS_BYTES } : undefined,
  );
  const selected = selectInputs(ctx.utxos, { lovelace: deposit });

  return tb.buildSync({
    inputs: selected.map((utxo) => ({ utxo })),
    outputs: [],
    changeAddress: ctx.changeAddress,
    ...(certificates.length > 0 ? { certificates } : {}),
    ...(votingProcedures.length > 0 ? { votingProcedures } : {}),
    ...(withdrawals.length > 0 ? { withdrawals } : {}),
  });
}
