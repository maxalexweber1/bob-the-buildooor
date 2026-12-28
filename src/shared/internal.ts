// Internal popup/options ⇄ background protocol (T1.7). DISTINCT from the dApp CIP-30 bridge
// (shared/messages.ts): these commands are PRIVILEGED (create/unlock/derive) and must only ever be
// accepted from trusted extension pages — never from a content script / dApp. The background enforces
// that with a sender check (CLAUDE.md §1.4/§1.6). This module is imported only by privileged contexts.

import type { WalletSettings } from '../background/settings';
import type { WalletBalance } from '../core/balance';
import type {
  Network,
  ChainTip,
  AssetMetadata,
  ProviderInfo,
  StakeAccountInfo,
  PoolInfo,
  DRepInfo,
  DRepDelegator,
  GovProposalSummary,
  GovProposalDetail,
  GovVote,
} from '../background/provider/IChainProvider';
import type { GovAction } from '../core/gov/tx';
import type { TxSummary } from '../core/tx/summary';
import type { HistoryEntry } from '../core/tx/history';
import type { PendingApproval } from '../background/dapp/approvals';
import type { ResolvedHandle } from '../core/handle';
import type { LedgerTxPayload, HwWitness } from '../core/hw/ledgerTx';

export type { ChainTip, ProviderInfo, TxSummary, HistoryEntry, PendingApproval, AssetMetadata, ResolvedHandle };
export type { LedgerTxPayload, HwWitness };
export type {
  StakeAccountInfo,
  PoolInfo,
  DRepInfo,
  DRepDelegator,
  GovProposalSummary,
  GovProposalDetail,
  GovVote,
  GovAction,
};

/**
 * chrome.storage.session key of one pending dApp approval record. Shared (not private to
 * approvals.ts) because the approval popup subscribes to chrome.storage.onChanged on exactly this
 * key to learn when the background finishes decoding a tx (spinner → summary). Both sides are
 * privileged contexts; the record itself never contains key material.
 */
export function approvalStorageKey(reqId: string): string {
  return `bob:pendingApproval:${reqId}`;
}

/** A paired hardware account as shown to the UI (the xpub itself stays in the background store). */
export interface HwAccountView {
  id: string;
  kind: 'ledger' | 'trezor';
  label: string;
  createdAt: number;
}

/** Result of building a hardware send: summary for the review screen + the device signing payload. */
export interface HwBuiltTx {
  id: string;
  summary: TxSummary;
  ledgerTx: LedgerTxPayload;
}

/**
 * One transaction inside a CIP-103 bulk-signing approval (T6.5). The batch prompt renders every
 * item's decoded `summary` — a batch is never blind-signed (CLAUDE.md §1.5), no matter how long it is.
 */
export interface BulkTxItem {
  summary: TxSummary;
  /**
   * 0-based indexes of EARLIER transactions in the same batch whose outputs this one spends. Those
   * inputs do not exist on-chain yet, so they are resolved from the batch itself — the user sees real
   * addresses/values for a chained batch instead of "input could not be resolved".
   */
  dependsOn: number[];
  /**
   * Indexes of OTHER transactions in the batch that spend at least one of the same inputs. Legal
   * input (competing/alternative txs), but only one of them can ever settle on-chain — so the
   * approval says so instead of hiding it.
   */
  conflictsWith: number[];
  /** The dApp asked for a partial signature of this tx (the wallet may own none of its inputs). */
  partialSign: boolean;
}

/** Payload of a `signTxs` approval (CIP-103): one prompt, every transaction decoded. */
export interface BulkSignApprovalPayload {
  items: BulkTxItem[];
}

/** CIP-113 context attached to a programmable-token send (T9.5) — rendered in the approval UI. */
export interface Cip113SendInfo {
  unit: string;
  quantity: string;
  /** The recipient's PROGRAMMABLE address (derived from their base address's stake credential). */
  toProgrammableAddress: string;
}

/** Result of building a send: an id binding the approval to the exact decoded summary shown. */
export interface BuiltTx {
  id: string;
  summary: TxSummary;
  /** Present when this is a CIP-113 programmable-token transfer (experimental, T9.5). */
  cip113?: Cip113SendInfo;
}

/** Stake / delegation / DRep snapshot for the Stake tab. */
export interface StakeOverview {
  stakeAddress: string;
  /** `/accounts/{stake}` — null when the stake key is not registered (or the node omits the route). */
  account: StakeAccountInfo | null;
  /** The wallet's own DRep identifier (CIP-129 `drep1…`, derived from its DRep key). */
  drepId: string;
  /** On-chain record for that DRep key — null when the wallet is not a registered DRep. */
  drep: DRepInfo | null;
  /** Protocol deposits (lovelace strings) so the UI can price register/delegate actions. */
  keyDeposit: string;
  drepDeposit: string;
}

/** DRep detail view: on-chain record + votes cast + delegators (each optional if the node omits it). */
export interface DRepDetail {
  info: DRepInfo | null;
  votes: GovVote[];
  delegators: DRepDelegator[];
}

/** Proposal detail view: decoded action + votes cast on it. */
export interface ProposalDetail {
  proposal: GovProposalDetail | null;
  votes: GovVote[];
}
export interface SubmitResult {
  txHash: string;
}

export type TxStatus = 'confirmed' | 'pending' | 'unknown';

/** A single unspent output the wallet controls (across its HD addresses). */
export interface UtxoView {
  txHash: string;
  outputIndex: number;
  address: string;
  value: WalletBalance;
}

export const INTERNAL_TARGET = 'bob:internal' as const;

export interface WalletStatus {
  initialized: boolean;
  unlocked: boolean;
}

/** Read-only wallet snapshot for the dashboard (T2.5). */
export interface WalletOverview {
  network: Network;
  receiveAddress: string;
  usedExternal: number;
  usedChange: number;
  balance: WalletBalance;
  /**
   * CIP-113 programmable tokens owned by this wallet's credentials (T9.2) — held at the shared
   * programmable-logic script address, NOT at our base addresses. Kept separate from `balance` on
   * purpose: these are not vkey-spendable, must never enter coin selection or the dApp-facing
   * CIP-30 getBalance/getUtxos, and are display-only until transfer support lands (M9 gate).
   * Present only when CIP-113 params are configured for the active network.
   */
  programmable?: WalletBalance;
}

export type { WalletSettings };

export type WalletCommand =
  | { type: 'getStatus' }
  | { type: 'create'; mnemonic: string; password: string }
  | { type: 'unlock'; password: string }
  | { type: 'lock' }
  | { type: 'getAddress'; index: number }
  | { type: 'getOverview' }
  | { type: 'getSettings' }
  | { type: 'updateSettings'; patch: Partial<WalletSettings> }
  | { type: 'pingProvider' }
  | { type: 'buildSend'; toAddress: string; lovelace: string; memo?: string }
  | { type: 'buildProgrammableSend'; unit: string; toAddress: string; quantity: string }
  | { type: 'approveSend'; id: string }
  | { type: 'cancelSend' }
  | { type: 'getPendingApproval'; reqId: string }
  | { type: 'respondApproval'; reqId: string; approved: boolean }
  | { type: 'listConnectedDapps' }
  | { type: 'revokeDapp'; origin: string }
  | { type: 'getHistory' }
  | { type: 'listUtxos' }
  | { type: 'getTxStatus'; txHash: string }
  | { type: 'getAssetMetadata'; unit: string }
  | { type: 'getAssetImage'; uri: string }
  | { type: 'resolveHandle'; handle: string }
  | { type: 'getStakeOverview' }
  | { type: 'getPools'; page?: number }
  | { type: 'getDReps'; page?: number }
  | { type: 'getDRepDetail'; drepId: string }
  | { type: 'getProposals'; page?: number }
  | { type: 'getProposalDetail'; id: string }
  | { type: 'buildGovTx'; action: GovAction }
  | { type: 'hwListAccounts' }
  | { type: 'hwImportAccount'; kind: 'ledger' | 'trezor'; xpub: string; label: string }
  | { type: 'hwForgetAccount'; id: string }
  | { type: 'hwOverview'; id: string }
  | { type: 'hwBuildSend'; id: string; toAddress: string; lovelace: string; memo?: string }
  | { type: 'hwCancelSend' }
  | { type: 'hwSubmitSigned'; id: string; deviceTxHashHex: string; witnesses: HwWitness[] }
  | { type: 'hwTrezorPair' }
  | { type: 'hwTrezorSign'; id: string };

export interface InternalRequest {
  target: typeof INTERNAL_TARGET;
  command: WalletCommand;
}

export type InternalResult =
  | { ok: true; data: unknown }
  | { ok: false; error: string };

export function isInternalRequest(msg: unknown): msg is InternalRequest {
  return (
    typeof msg === 'object' &&
    msg !== null &&
    (msg as { target?: unknown }).target === INTERNAL_TARGET
  );
}
