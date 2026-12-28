// Blockfrost provider (EXECUTION_PLAN T2.2) over plain `fetch` (no @blockfrost/blockfrost-js — it's
// node-oriented and would bloat the SW). Field mappings mirror ODATANO's blockfrost-backend.ts.
import { forceTxOutRef, type CanResolveToUTxO, type GenesisInfos, type ProtocolParameters, type UTxO } from '@harmoniclabs/buildooor';
import { fromHex, toArrayBuffer } from '../../core/crypto/encoding';
import {
  type AddressTxRef,
  type AssetMetadata,
  type ChainTip,
  type DRepDelegator,
  type DRepInfo,
  type GovProposalDetail,
  type GovProposalSummary,
  type GovVote,
  type IChainProvider,
  type Network,
  type PoolInfo,
  type ProviderInfo,
  type StakeAccountInfo,
  type TxIODetail,
} from './IChainProvider';
import { BLOCKFROST_BASE_URL, DEFAULT_TIMEOUT_MS, fetchJson, genesisInfosFor } from './network';
import { costModelsFromArrays, mergeProtocolParameters, toUtxo, pickString, pickNumber, joinImageUri, type AmountUnit } from './mappers';

interface BfUtxo {
  tx_hash: string;
  output_index: number;
  address?: string;
  amount: AmountUnit[];
  data_hash?: string | null;
  inline_datum?: string | null;
  reference_script_hash?: string | null;
}
interface BfTxUtxos {
  outputs: Array<{
    address: string;
    amount: AmountUnit[];
    output_index: number;
    data_hash?: string | null;
    inline_datum?: string | null;
    reference_script_hash?: string | null;
  }>;
}
interface BfParams {
  min_fee_a: number;
  min_fee_b: number;
  max_tx_size: number;
  max_block_size: number;
  max_block_header_size: number;
  key_deposit: string;
  pool_deposit: string;
  min_pool_cost: string;
  coins_per_utxo_size: string;
  max_val_size: string;
  collateral_percent: number;
  max_collateral_inputs: number;
  price_mem: number;
  price_step: number;
  max_tx_ex_mem: string;
  max_tx_ex_steps: string;
  max_block_ex_mem: string;
  max_block_ex_steps: string;
  protocol_major_ver: number;
  protocol_minor_ver: number;
  cost_models_raw?: { PlutusV1?: number[]; PlutusV2?: number[]; PlutusV3?: number[] } | null;
  // Conway governance params (optional: older Blockfrost deployments omit them).
  drep_deposit?: string | null;
  gov_action_deposit?: string | null;
  gov_action_lifetime?: string | null;
  drep_activity?: string | null;
}
interface BfAccount {
  stake_address?: string;
  active?: boolean;
  registered?: boolean;
  active_epoch?: number | null;
  controlled_amount?: string;
  rewards_sum?: string;
  withdrawals_sum?: string;
  withdrawable_amount?: string;
  pool_id?: string | null;
  drep_id?: string | null;
}
interface BfPool {
  pool_id: string;
  hex?: string | null;
  active_stake?: string;
  live_stake?: string;
  live_saturation?: number;
  blocks_minted?: number;
  declared_pledge?: string;
  margin_cost?: number;
  fixed_cost?: string;
  live_delegators?: number;
  reward_account?: string | null;
  metadata?: { name?: unknown; ticker?: unknown; homepage?: unknown } | null;
}
interface BfDrep {
  drep_id: string;
  hex?: string | null;
  amount?: string;
  active?: boolean;
  active_epoch?: number | null;
  has_script?: boolean;
  retired?: boolean;
  expired?: boolean;
  last_active_epoch?: number | null;
  metadata?: { url?: unknown; hash?: unknown } | null;
}
interface BfDrepVote {
  tx_hash: string;
  cert_index: number;
  voter_role?: string;
  voter?: string;
  vote: string;
  proposal_id?: string | null;
  proposal_tx_hash?: string | null;
  proposal_cert_index?: number | null;
  metadata_url?: string | null;
  metadata_hash?: string | null;
}
interface BfProposal {
  id: string;
  tx_hash: string;
  cert_index: number;
  governance_type: string;
  governance_description?: unknown;
  deposit?: string;
  return_address?: string;
  ratified_epoch?: number | null;
  enacted_epoch?: number | null;
  dropped_epoch?: number | null;
  expired_epoch?: number | null;
  expiration?: number | null;
  metadata_url?: string | null;
  metadata_hash?: string | null;
}
interface BfAsset {
  /** CIP-25/68 on-chain metadata — freeform; we pick known display keys defensively. */
  onchain_metadata?: Record<string, unknown> | null;
  onchain_metadata_standard?: string | null;
  /** Off-chain CIP-26 token registry (mostly fungible tokens). */
  metadata?: Record<string, unknown> | null;
}


export class BlockfrostProvider implements IChainProvider {
  readonly name: string;
  readonly network: Network;
  private readonly base: string;
  private readonly headers: Record<string, string>;
  private readonly timeoutMs: number;

  /**
   * @param network target network (selects genesis metadata + legacy default base)
   * @param projectId legacy Blockfrost project id (required without `baseUrl`, except quantum-dingo)
   * @param opts `baseUrl` = Blockfrost-compatible node base URL (Gerolamo/Dolos/Dingo/etc); `name` = provider label
   */
  constructor(
    network: Network,
    projectId?: string | undefined,
    opts: { timeoutMs?: number | undefined; baseUrl?: string | undefined; name?: string | undefined } = {},
  ) {
    const customBase = opts.baseUrl?.trim().replace(/\/+$/, '') || undefined;
    // Self-hosted node endpoints need no key; legacy public Blockfrost does, except the keyless devnet.
    if (!projectId && !customBase && network !== 'quantum-dingo') throw new Error('blockfrost: projectId is required');
    this.network = network;
    this.name = opts.name ?? 'blockfrost';
    this.base = customBase ?? BLOCKFROST_BASE_URL[network];
    this.headers = projectId ? { project_id: projectId } : {};
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  private get<T>(path: string, allow404 = false): Promise<T | null> {
    return fetchJson<T>(`${this.base}${path}`, { headers: this.headers, timeoutMs: this.timeoutMs, allow404 });
  }

  private tryGet<T>(path: string): Promise<T | null> {
    return this.get<T>(path, true).catch(() => null);
  }

  /** Optional endpoints (/health, /): try the configured base first, then the origin (Dingo serves /health and / unprefixed). */
  private async fetchOptional<T>(path: string): Promise<T | null> {
    const direct = await this.tryGet<T>(path);
    if (direct !== null) return direct;
    let origin: string;
    try {
      origin = new URL(this.base).origin;
    } catch {
      return null;
    }
    if (`${origin}${path}` === `${this.base}${path}`) return null;
    return fetchJson<T>(`${origin}${path}`, { headers: {}, timeoutMs: this.timeoutMs, allow404: true }).catch(() => null);
  }

  getGenesisInfos(): Promise<GenesisInfos> {
    return Promise.resolve(genesisInfosFor(this.network));
  }

  /** All UTxOs at an address. Blockfrost paginates at 100/page; 404 = unused address → []. */
  async getUtxos(address: string): Promise<UTxO[]> {
    const out: UTxO[] = [];
    for (let page = 1; ; page++) {
      const rows = await this.get<BfUtxo[]>(`/addresses/${address}/utxos?count=100&page=${page}`, true);
      if (!rows || rows.length === 0) break;
      for (const u of rows) {
        out.push(
          toUtxo({
            txHash: u.tx_hash,
            outputIndex: u.output_index,
            address: u.address ?? address,
            amount: u.amount,
            datumHash: u.data_hash,
            inlineDatum: u.inline_datum,
          }),
        );
      }
      if (rows.length < 100) break;
    }
    return out;
  }

  /** Used iff /addresses/{addr} exists (200). Blockfrost returns 404 for an address never seen on-chain. */
  async isUsed(address: string): Promise<boolean> {
    const info = await this.get<{ tx_count?: number }>(`/addresses/${address}`, true);
    return info !== null;
  }

  /** Resolve specific output refs → UTxOs (reference/script inputs). Groups by tx to minimize calls. */
  async resolveUtxos(refs: CanResolveToUTxO[]): Promise<UTxO[]> {
    const byTx = new Map<string, number[]>();
    for (const ref of refs) {
      const r = forceTxOutRef(ref);
      const id = r.id.toString();
      const list = byTx.get(id) ?? [];
      list.push(r.index);
      byTx.set(id, list);
    }
    // One round trip per distinct source tx, all in flight at once (they were serial before, which
    // dominated signTx approval latency for multi-input txs). Promise.all preserves input order, so
    // the flattened result keeps the per-tx grouping deterministic.
    const perTx = await Promise.all(
      [...byTx].map(async ([txHash, indices]) => {
        const data = await this.get<BfTxUtxos>(`/txs/${txHash}/utxos`, true);
        if (!data) return [];
        const utxos: UTxO[] = [];
        for (const idx of indices) {
          const o = data.outputs.find((x) => x.output_index === idx);
          if (o) {
            utxos.push(
              toUtxo({
                txHash,
                outputIndex: idx,
                address: o.address,
                amount: o.amount,
                datumHash: o.data_hash,
                inlineDatum: o.inline_datum,
              }),
            );
          }
        }
        return utxos;
      }),
    );
    return perTx.flat();
  }

  async getProtocolParameters(): Promise<ProtocolParameters> {
    const p = await this.get<BfParams>('/epochs/latest/parameters');
    if (!p) throw new Error('blockfrost: missing protocol parameters');
    return mergeProtocolParameters({
      txFeePerByte: p.min_fee_a,
      txFeeFixed: p.min_fee_b,
      maxTxSize: p.max_tx_size,
      maxBlockBodySize: p.max_block_size,
      maxBlockHeaderSize: p.max_block_header_size,
      stakeAddressDeposit: BigInt(p.key_deposit),
      stakePoolDeposit: BigInt(p.pool_deposit),
      minPoolCost: BigInt(p.min_pool_cost),
      utxoCostPerByte: BigInt(p.coins_per_utxo_size),
      maxValueSize: BigInt(p.max_val_size),
      collateralPercentage: p.collateral_percent,
      maxCollateralInputs: p.max_collateral_inputs,
      executionUnitPrices: { priceMemory: p.price_mem, priceSteps: p.price_step },
      maxTxExecutionUnits: { memory: Number(p.max_tx_ex_mem), steps: Number(p.max_tx_ex_steps) },
      maxBlockExecutionUnits: { memory: Number(p.max_block_ex_mem), steps: Number(p.max_block_ex_steps) },
      protocolVersion: { major: p.protocol_major_ver, minor: p.protocol_minor_ver },
      // Conway governance params (absent on pre-Conway / older nodes → buildooor defaults).
      ...(p.drep_deposit !== null && p.drep_deposit !== undefined ? { drepDeposit: BigInt(p.drep_deposit) } : {}),
      ...(p.gov_action_deposit !== null && p.gov_action_deposit !== undefined
        ? { governanceActionDeposit: BigInt(p.gov_action_deposit) }
        : {}),
      ...(p.gov_action_lifetime !== null && p.gov_action_lifetime !== undefined
        ? { governanceActionValidityPeriod: BigInt(p.gov_action_lifetime) }
        : {}),
      ...(p.drep_activity !== null && p.drep_activity !== undefined
        ? { drepActivityPeriod: BigInt(p.drep_activity) }
        : {}),
      // Real Plutus cost models — required for a correct scriptDataHash.
      ...(p.cost_models_raw
        ? { costModels: costModelsFromArrays({ v1: p.cost_models_raw.PlutusV1, v2: p.cost_models_raw.PlutusV2, v3: p.cost_models_raw.PlutusV3 }) }
        : {}),
    });
  }

  /** POST the raw CBOR bytes to /tx/submit. Returns the tx hash. */
  async submitTx(txCbor: string): Promise<string> {
    const hash = await fetchJson<string>(`${this.base}/tx/submit`, {
      method: 'POST',
      headers: { ...this.headers, 'Content-Type': 'application/cbor' },
      body: toArrayBuffer(fromHex(txCbor)),
      timeoutMs: this.timeoutMs,
    });
    if (!hash) throw new Error('blockfrost: empty submit response');
    return hash;
  }

  async getTip(): Promise<ChainTip> {
    const b = await this.get<{ slot: number; hash: string; height: number }>('/blocks/latest');
    if (!b) throw new Error('blockfrost: missing latest block');
    return { slot: b.slot, hash: b.hash, height: b.height };
  }

  /** Live connection panel data: tip + optional /health, capability root and Gerolamo index status. */
  async getProviderInfo(): Promise<ProviderInfo> {
    const t0 = Date.now();
    const [latest, healthDoc, rootDoc, statusDoc] = await Promise.all([
      this.get<{ slot?: unknown; hash?: unknown; height?: unknown; epoch?: unknown }>('/blocks/latest'),
      this.fetchOptional<{ is_healthy?: unknown }>('/health'),
      this.fetchOptional<unknown>('/'),
      this.tryGet<Record<string, unknown>>('/gerolamo/status'),
    ]);
    if (!latest || typeof latest.slot !== 'number' || typeof latest.height !== 'number') {
      throw new Error('blockfrost: missing latest block');
    }
    const tip: ChainTip = {
      slot: latest.slot,
      height: latest.height,
      hash: typeof latest.hash === 'string' ? latest.hash : '',
    };
    const health = isRecord(healthDoc) && typeof healthDoc.is_healthy === 'boolean' ? healthDoc.is_healthy : null;
    const root = isRecord(rootDoc) ? rootDoc : undefined;
    const rawVersion = root?.version;
    const serverVersion =
      typeof rawVersion === 'string' || typeof rawVersion === 'number' ? String(rawVersion) : undefined;
    const profile = typeof root?.profile === 'string' ? root.profile : undefined;
    const nodeNetwork = typeof root?.network === 'string' ? root.network : undefined;
    let features: Record<string, boolean> | undefined;
    if (isRecord(root?.features)) {
      const f: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(root.features)) if (typeof v === 'boolean') f[k] = v;
      if (Object.keys(f).length > 0) features = f;
    }
    const ep = isRecord(root?.endpoints) ? root.endpoints : undefined;
    const endpointsServed = typeof ep?.served === 'number' ? ep.served : undefined;
    const endpointsMasked = typeof ep?.masked === 'number' ? ep.masked : undefined;
    const st = isRecord(statusDoc) ? statusDoc : undefined;
    const idx = isRecord(st?.index) ? st.index : undefined;
    const cov = isRecord(st?.coverage) ? st.coverage : undefined;
    const utxoCount = typeof st?.utxo_count === 'number' ? st.utxo_count : undefined;
    const indexedTxs = typeof idx?.mb_tx === 'number' ? idx.mb_tx : undefined;
    const indexLagSlots = typeof idx?.lag_slots === 'number' ? idx.lag_slots : undefined;
    const historyNote = typeof cov?.note === 'string' ? cov.note : undefined;
    const epoch =
      typeof latest.epoch === 'number' ? latest.epoch : typeof root?.epoch === 'number' ? root.epoch : undefined;

    const info: ProviderInfo = {
      provider: this.name,
      network: this.network,
      endpoint: this.base,
      tip,
      latencyMs: Date.now() - t0,
      health,
    };
    if (epoch !== undefined) info.epoch = epoch;
    if (serverVersion !== undefined) info.serverVersion = serverVersion;
    if (profile !== undefined) info.profile = profile;
    if (nodeNetwork !== undefined) info.nodeNetwork = nodeNetwork;
    if (features !== undefined) info.features = features;
    if (endpointsServed !== undefined) info.endpointsServed = endpointsServed;
    if (endpointsMasked !== undefined) info.endpointsMasked = endpointsMasked;
    if (utxoCount !== undefined) info.utxoCount = utxoCount;
    if (indexedTxs !== undefined) info.indexedTxs = indexedTxs;
    if (indexLagSlots !== undefined) info.indexLagSlots = indexLagSlots;
    if (historyNote !== undefined) info.historyNote = historyNote;
    return info;
  }

  /** Confirmed once /txs/{hash} exists (404 = not yet on-chain). */
  async isConfirmed(txHash: string): Promise<boolean> {
    return (await this.get<{ hash: string }>(`/txs/${txHash}`, true)) !== null;
  }

  /** CIP-95 stake-key registration state: /accounts/{stake} `active` (deregistration clears it). 404 → never seen → false. */
  async getStakeRegistration(stakeAddress: string): Promise<boolean> {
    const a = await this.get<{ active: boolean }>(`/accounts/${stakeAddress}`, true);
    return a?.active === true;
  }

  // ---- stake / pool delegation + CIP-1694 governance (Blockfrost-compatible node endpoints) ----

  /** Stake account delegation + rewards summary. 404 (never registered) → null. */
  async getAccountInfo(stakeAddress: string): Promise<StakeAccountInfo | null> {
    const a = await this.get<BfAccount>(`/accounts/${stakeAddress}`, true);
    if (!a) return null;
    const info: StakeAccountInfo = {
      stakeAddress: pickString(a.stake_address) ?? stakeAddress,
      active: a.active === true,
      registered: typeof a.registered === 'boolean' ? a.registered : a.active === true,
      controlledAmount: a.controlled_amount ?? '0',
      withdrawableAmount: a.withdrawable_amount ?? '0',
    };
    if (a.rewards_sum !== undefined) info.rewardsSum = a.rewards_sum;
    if (a.withdrawals_sum !== undefined) info.withdrawalsSum = a.withdrawals_sum;
    if (a.pool_id) info.poolId = a.pool_id;
    if (a.drep_id) info.drepId = a.drep_id;
    if (typeof a.active_epoch === 'number') info.activeEpoch = a.active_epoch;
    return info;
  }

  /** Registered pools with stake + saturation (`/pools/extended`). 404 → []. */
  async getPools(page = 1, count = 50): Promise<PoolInfo[]> {
    const rows = await this.get<BfPool[]>(`/pools/extended?count=${count}&page=${page}`, true);
    return (rows ?? []).map(mapPoolInfo);
  }

  /** One pool's detail (adds delegator count + reward account). 404 → null. */
  async getPool(poolId: string): Promise<PoolInfo | null> {
    const p = await this.get<BfPool>(`/pools/${encodeURIComponent(poolId)}`, true);
    return p ? mapPoolInfo(p) : null;
  }

  /** Registered DReps incl. the two pseudo-DReps (`drep_always_abstain` / `drep_always_no_confidence`). 404 → []. */
  async getDReps(page = 1, count = 50): Promise<DRepInfo[]> {
    const rows = await this.get<BfDrep[]>(`/governance/dreps?count=${count}&page=${page}`, true);
    return (rows ?? []).map(mapDRepInfo);
  }

  /** One DRep's detail. 404 → null. */
  async getDRep(drepId: string): Promise<DRepInfo | null> {
    const d = await this.get<BfDrep>(`/governance/dreps/${encodeURIComponent(drepId)}`, true);
    return d ? mapDRepInfo(d) : null;
  }

  /** A DRep's voting record. 404 → []. */
  async getDRepVotes(drepId: string): Promise<GovVote[]> {
    const rows = await this.get<BfDrepVote[]>(`/governance/dreps/${encodeURIComponent(drepId)}/votes`, true);
    return (rows ?? []).map((v) => mapGovVote({ ...v, voter_role: v.voter_role ?? 'drep', voter: v.voter ?? drepId }));
  }

  /** Stake accounts delegating voting power to a DRep. 404 → []. */
  async getDRepDelegators(drepId: string): Promise<DRepDelegator[]> {
    const rows = await this.get<Array<{ address?: string; amount?: string }>>(
      `/governance/dreps/${encodeURIComponent(drepId)}/delegators`,
      true,
    );
    const out: DRepDelegator[] = [];
    for (const r of rows ?? []) {
      if (typeof r.address === 'string') out.push({ address: r.address, amount: r.amount ?? '0' });
    }
    return out;
  }

  /** Governance proposals (summaries). 404 → []. */
  async getProposals(page = 1, count = 50): Promise<GovProposalSummary[]> {
    const rows = await this.get<BfProposal[]>(`/governance/proposals?count=${count}&page=${page}`, true);
    return (rows ?? []).map((p) => ({
      id: p.id,
      txHash: p.tx_hash,
      certIndex: p.cert_index,
      governanceType: p.governance_type,
    }));
  }

  /** Proposal detail (accepts a CIP-129 `gov_action1…` id or `tx_hash/cert_index`). 404 → null. */
  async getProposal(id: string): Promise<GovProposalDetail | null> {
    const p = await this.get<BfProposal>(`/governance/proposals/${encodeURIComponent(id)}`, true);
    return p ? mapProposalDetail(p) : null;
  }

  /** Votes cast on a proposal (DRep / SPO / CC). 404 → []. */
  async getProposalVotes(id: string): Promise<GovVote[]> {
    const rows = await this.get<BfDrepVote[]>(`/governance/proposals/${encodeURIComponent(id)}/votes`, true);
    return (rows ?? []).map(mapGovVote);
  }

  /** Display metadata for an asset (CIP-25 on-chain, falling back to the off-chain registry). 404 → null. */
  async getAssetMetadata(unit: string): Promise<AssetMetadata | null> {
    const a = await this.get<BfAsset>(`/assets/${unit}`, true);
    if (!a) return null;
    const on = a.onchain_metadata ?? undefined;
    const off = a.metadata ?? undefined;
    const md: AssetMetadata = {};
    const name = pickString(on?.name) ?? pickString(off?.name);
    const description = pickString(on?.description) ?? pickString(off?.description);
    const image = joinImageUri(on?.image) ?? joinImageUri(off?.logo);
    const decimals = pickNumber(off?.decimals);
    const standard = pickString(a.onchain_metadata_standard);
    if (name !== undefined) md.name = name;
    if (description !== undefined) md.description = description;
    if (image !== undefined) md.image = image;
    if (decimals !== undefined) md.decimals = decimals;
    if (standard !== undefined) md.standard = standard;
    return Object.keys(md).length > 0 ? md : null;
  }

  /** Addresses holding an asset (NFT holder lookup for ADA Handle resolution, T8.1). 404 → []. */
  async getAssetAddresses(unit: string): Promise<{ address: string; quantity: string }[]> {
    if (!/^[0-9a-f]{56,120}$/i.test(unit)) return [];
    const rows = await this.get<Array<{ address: string; quantity: string }>>(
      `/assets/${unit}/addresses?count=100&page=1`,
      true,
    );
    return rows ?? [];
  }

  /** Recent transactions at an address, newest first (20/page). 404 (unused address) → []. */
  async getAddressTransactions(address: string, page = 1): Promise<AddressTxRef[]> {
    const rows = await this.get<Array<{ tx_hash: string; block_height: number; block_time: number }>>(
      `/addresses/${address}/transactions?order=desc&count=20&page=${page}`,
      true,
    );
    if (!rows) return [];
    return rows.map((r) => ({ txHash: r.tx_hash, blockTime: r.block_time, blockHeight: r.block_height }));
  }

  /** Full tx IO for net-delta. Excludes collateral/reference inputs (not value the tx actually spends). */
  async getTxDetail(txHash: string): Promise<TxIODetail> {
    const data = await this.get<{
      inputs: Array<{ address: string; amount: AmountUnit[]; collateral?: boolean; reference?: boolean }>;
      outputs: Array<{ address: string; amount: AmountUnit[] }>;
    }>(`/txs/${txHash}/utxos`);
    if (!data) throw new Error(`blockfrost: tx ${txHash} utxos not found`);
    const meta = await this.get<{ fees?: string }>(`/txs/${txHash}`, true);
    const party = (p: { address: string; amount: AmountUnit[] }) => ({
      address: p.address,
      amount: p.amount.map((a) => ({ unit: a.unit, quantity: a.quantity })),
    });
    return {
      txHash,
      inputs: data.inputs.filter((i) => !i.collateral && !i.reference).map(party),
      outputs: data.outputs.map(party),
      ...(meta?.fees ? { fee: meta.fees } : {}),
    };
  }

  // NOTE: no `evaluateTx` — Blockfrost-REST has no authoritative ledger-state eval. Callers detect
  // this by absence (`if (provider.evaluateTx)`); use Ogmios for Plutus ex-units (M5).
}

function mapPoolInfo(p: BfPool): PoolInfo {
  const info: PoolInfo = {
    poolId: p.pool_id,
    activeStake: p.active_stake ?? '0',
    liveStake: p.live_stake ?? '0',
  };
  if (p.hex) info.hex = p.hex;
  const name = pickString(p.metadata?.name);
  if (name !== undefined) info.name = name;
  const ticker = pickString(p.metadata?.ticker);
  if (ticker !== undefined) info.ticker = ticker;
  const homepage = pickString(p.metadata?.homepage);
  if (homepage !== undefined) info.homepage = homepage;
  const saturation = pickNumber(p.live_saturation);
  if (saturation !== undefined) info.liveSaturation = saturation;
  if (typeof p.blocks_minted === 'number') info.blocksMinted = p.blocks_minted;
  if (p.declared_pledge !== undefined) info.declaredPledge = p.declared_pledge;
  const margin = pickNumber(p.margin_cost);
  if (margin !== undefined) info.marginCost = margin;
  if (p.fixed_cost !== undefined) info.fixedCost = p.fixed_cost;
  if (typeof p.live_delegators === 'number') info.liveDelegators = p.live_delegators;
  if (p.reward_account) info.rewardAccount = p.reward_account;
  return info;
}

function mapDRepInfo(d: BfDrep): DRepInfo {
  const info: DRepInfo = {
    id: d.drep_id,
    amount: d.amount ?? '0',
    hasScript: d.has_script === true,
    retired: d.retired === true,
    expired: d.expired === true,
  };
  if (d.hex) info.hex = d.hex;
  if (typeof d.active === 'boolean') info.active = d.active;
  if (typeof d.active_epoch === 'number') info.activeEpoch = d.active_epoch;
  if (typeof d.last_active_epoch === 'number') info.lastActiveEpoch = d.last_active_epoch;
  const url = pickString(d.metadata?.url);
  if (url !== undefined) info.metadataUrl = url;
  const hash = pickString(d.metadata?.hash);
  if (hash !== undefined) info.metadataHash = hash;
  return info;
}

function mapGovVote(v: BfDrepVote): GovVote {
  const out: GovVote = {
    txHash: v.tx_hash,
    certIndex: v.cert_index,
    voterRole: v.voter_role ?? '',
    voter: v.voter ?? '',
    vote: v.vote,
  };
  if (v.proposal_id) out.proposalId = v.proposal_id;
  if (v.proposal_tx_hash) out.proposalTxHash = v.proposal_tx_hash;
  if (typeof v.proposal_cert_index === 'number') out.proposalCertIndex = v.proposal_cert_index;
  if (v.metadata_url) out.metadataUrl = v.metadata_url;
  if (v.metadata_hash) out.metadataHash = v.metadata_hash;
  return out;
}

function mapProposalDetail(p: BfProposal): GovProposalDetail {
  const info: GovProposalDetail = {
    id: p.id,
    txHash: p.tx_hash,
    certIndex: p.cert_index,
    governanceType: p.governance_type,
  };
  if (p.governance_description !== undefined) info.governanceDescription = p.governance_description;
  if (p.deposit !== undefined) info.deposit = p.deposit;
  if (p.return_address !== undefined) info.returnAddress = p.return_address;
  if (p.ratified_epoch !== undefined) info.ratifiedEpoch = p.ratified_epoch;
  if (p.enacted_epoch !== undefined) info.enactedEpoch = p.enacted_epoch;
  if (p.dropped_epoch !== undefined) info.droppedEpoch = p.dropped_epoch;
  if (p.expired_epoch !== undefined) info.expiredEpoch = p.expired_epoch;
  if (p.expiration !== undefined) info.expiration = p.expiration;
  if (p.metadata_url) info.metadataUrl = p.metadata_url;
  if (p.metadata_hash) info.metadataHash = p.metadata_hash;
  return info;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
