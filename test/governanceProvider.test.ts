import { afterEach, describe, expect, it, vi } from 'vitest';
import { BlockfrostProvider } from '../src/background/provider/blockfrost';

const BASE = 'https://node.example/api/v0';
const STAKE = 'stake_test1ury0k043938qxvfznh5w9kkkygefr33glt2u57mep6p5gggtemfqm';
const POOL = 'pool1v9rcpu9r59duh9kxqcqhvwa32zajl53hyh80nf6hk8mrc7qj4zx';
const DREP = 'drep1yfukumge9l3nswma75gp0ufefe6lymu0xhqc6y9n074neeslkfprk';
const GOV_ID = 'gov_action1hew62qsatsrnrlfhhwrd0jdg0q25ug2ujvde0rhnzcmnwxzgelrsq9843w6';

function res(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response;
}

function providerWith(fetchMock: ReturnType<typeof vi.fn>): BlockfrostProvider {
  vi.stubGlobal('fetch', fetchMock);
  return new BlockfrostProvider('preview', undefined, { baseUrl: BASE });
}

afterEach(() => vi.unstubAllGlobals());

describe('BlockfrostProvider governance data', () => {
  it('getAccountInfo maps delegation, rewards and registration; 404 → null', async () => {
    const fetchMock = vi.fn(async () =>
      res({
        stake_address: STAKE,
        active: true,
        registered: true,
        active_epoch: 6,
        controlled_amount: '299484217192',
        rewards_sum: '200000000000',
        withdrawals_sum: '0',
        withdrawable_amount: '200000000000',
        pool_id: POOL,
        drep_id: DREP,
      }),
    );
    const p = providerWith(fetchMock);
    const info = await p.getAccountInfo(STAKE);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${BASE}/accounts/${STAKE}`);
    expect(info).toEqual({
      stakeAddress: STAKE,
      active: true,
      registered: true,
      controlledAmount: '299484217192',
      withdrawableAmount: '200000000000',
      rewardsSum: '200000000000',
      withdrawalsSum: '0',
      poolId: POOL,
      drepId: DREP,
      activeEpoch: 6,
    });

    const missing = await providerWith(vi.fn(async () => res('not found', 404))).getAccountInfo(STAKE);
    expect(missing).toBeNull();
  });

  it('getPools / getPool map pool metadata + detail fields', async () => {
    const poolRow = {
      pool_id: POOL,
      hex: '614780f0a3a15bcb96c60601763bb150bb2fd23725cef9a757b1f63c',
      active_stake: '500099487676459',
      live_stake: '500299484217192',
      live_saturation: 0.024,
      blocks_minted: 10505,
      declared_pledge: '500000000000',
      margin_cost: 0.01,
      fixed_cost: '500000000',
      metadata: { name: 'Pool One', ticker: 'POOL1', homepage: 'https://pool.example' },
    };
    const fetchMock = vi.fn(async () =>
      res([poolRow, { pool_id: 'pool1other', active_stake: '1', live_stake: '2', metadata: null }]),
    );
    const p = providerWith(fetchMock);
    const pools = await p.getPools();
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${BASE}/pools/extended?count=50&page=1`);
    expect(pools).toHaveLength(2);
    expect(pools[0]).toMatchObject({
      poolId: POOL,
      hex: poolRow.hex,
      name: 'Pool One',
      ticker: 'POOL1',
      homepage: 'https://pool.example',
      activeStake: '500099487676459',
      liveStake: '500299484217192',
      liveSaturation: 0.024,
      blocksMinted: 10505,
      declaredPledge: '500000000000',
      marginCost: 0.01,
      fixedCost: '500000000',
    });

    const detailFetch = vi.fn(async () =>
      res({ ...poolRow, live_delegators: 2, reward_account: STAKE }),
    );
    const detail = await providerWith(detailFetch).getPool(POOL);
    expect(detailFetch.mock.calls[0]?.[0]).toBe(`${BASE}/pools/${encodeURIComponent(POOL)}`);
    expect(detail?.liveDelegators).toBe(2);
    expect(detail?.rewardAccount).toBe(STAKE);

    const missing = await providerWith(vi.fn(async () => res('missing', 404))).getPool(POOL);
    expect(missing).toBeNull();
  });

  it('getDReps / getDRep map pseudo and registered DReps, metadata and 404', async () => {
    const listFetch = vi.fn(async () =>
      res([
        {
          drep_id: 'drep_always_abstain',
          hex: '',
          amount: '0',
          has_script: false,
          retired: false,
          expired: false,
          last_active_epoch: null,
          metadata: null,
        },
        {
          drep_id: DREP,
          hex: '22796e6d192fe3383b7df51017f1394e75f26f8f35c18d10b37fab3ce6',
          amount: '399484217192',
          has_script: false,
          retired: false,
          expired: false,
          last_active_epoch: 7,
          metadata: { url: 'https://drep.example/meta.json', hash: 'aa'.repeat(32) },
        },
      ]),
    );
    const list = await providerWith(listFetch).getDReps(2, 10);
    expect(listFetch.mock.calls[0]?.[0]).toBe(`${BASE}/governance/dreps?count=10&page=2`);
    expect(list[0]).toMatchObject({
      id: 'drep_always_abstain',
      amount: '0',
      hasScript: false,
      retired: false,
      expired: false,
    });
    expect(list[1]).toMatchObject({
      id: DREP,
      hex: '22796e6d192fe3383b7df51017f1394e75f26f8f35c18d10b37fab3ce6',
      amount: '399484217192',
      lastActiveEpoch: 7,
      metadataUrl: 'https://drep.example/meta.json',
      metadataHash: 'aa'.repeat(32),
    });

    const detailFetch = vi.fn(async () => res({ drep_id: DREP, amount: '1', active: true, active_epoch: 6 }));
    const detail = await providerWith(detailFetch).getDRep(DREP);
    expect(detailFetch.mock.calls[0]?.[0]).toBe(`${BASE}/governance/dreps/${encodeURIComponent(DREP)}`);
    expect(detail).toMatchObject({ id: DREP, active: true, activeEpoch: 6 });

    expect(await providerWith(vi.fn(async () => res('missing', 404))).getDRep(DREP)).toBeNull();
  });

  it('getDRepVotes fills DRep role/voter; getDRepDelegators maps rows', async () => {
    const votesFetch = vi.fn(async () =>
      res([
        {
          tx_hash: 'aa'.repeat(32),
          cert_index: 0,
          proposal_id: GOV_ID,
          proposal_tx_hash: 'bb'.repeat(32),
          proposal_cert_index: 0,
          vote: 'yes',
        },
      ]),
    );
    const votes = await providerWith(votesFetch).getDRepVotes(DREP);
    expect(votesFetch.mock.calls[0]?.[0]).toBe(`${BASE}/governance/dreps/${encodeURIComponent(DREP)}/votes`);
    expect(votes[0]).toMatchObject({
      txHash: 'aa'.repeat(32),
      voterRole: 'drep',
      voter: DREP,
      vote: 'yes',
      proposalId: GOV_ID,
      proposalTxHash: 'bb'.repeat(32),
      proposalCertIndex: 0,
    });

    const delegatorsFetch = vi.fn(async () => res([{ address: STAKE, amount: '299484217192' }, { amount: '5' }]));
    const delegators = await providerWith(delegatorsFetch).getDRepDelegators(DREP);
    expect(delegators).toEqual([{ address: STAKE, amount: '299484217192' }]);
  });

  it('getProposals / getProposal / getProposalVotes map summaries, detail and votes', async () => {
    const listFetch = vi.fn(async () =>
      res([{ id: GOV_ID, tx_hash: 'cc'.repeat(32), cert_index: 0, governance_type: 'new_committee' }]),
    );
    const proposals = await providerWith(listFetch).getProposals();
    expect(proposals).toEqual([
      { id: GOV_ID, txHash: 'cc'.repeat(32), certIndex: 0, governanceType: 'new_committee' },
    ]);

    const detailFetch = vi.fn(async () =>
      res({
        id: GOV_ID,
        tx_hash: 'cc'.repeat(32),
        cert_index: 0,
        governance_type: 'new_committee',
        governance_description: { tag: 'UpdateCommittee', contents: {} },
        deposit: '100000000000',
        return_address: STAKE,
        ratified_epoch: null,
        enacted_epoch: null,
        dropped_epoch: 8,
        expired_epoch: null,
        expiration: 12,
      }),
    );
    const detail = await providerWith(detailFetch).getProposal(GOV_ID);
    expect(detailFetch.mock.calls[0]?.[0]).toBe(`${BASE}/governance/proposals/${encodeURIComponent(GOV_ID)}`);
    expect(detail).toMatchObject({
      id: GOV_ID,
      txHash: 'cc'.repeat(32),
      governanceType: 'new_committee',
      governanceDescription: { tag: 'UpdateCommittee', contents: {} },
      deposit: '100000000000',
      returnAddress: STAKE,
      droppedEpoch: 8,
      expiration: 12,
    });

    const votesFetch = vi.fn(async () =>
      res([
        {
          tx_hash: 'dd'.repeat(32),
          cert_index: 0,
          voter_role: 'spo',
          voter: POOL,
          vote: 'no',
        },
      ]),
    );
    const votes = await providerWith(votesFetch).getProposalVotes(GOV_ID);
    expect(votesFetch.mock.calls[0]?.[0]).toBe(`${BASE}/governance/proposals/${encodeURIComponent(GOV_ID)}/votes`);
    expect(votes).toEqual([
      { txHash: 'dd'.repeat(32), certIndex: 0, voterRole: 'spo', voter: POOL, vote: 'no' },
    ]);
  });

  it('getProtocolParameters maps Conway governance deposits/lifetimes', async () => {
    const params = {
      min_fee_a: 44,
      min_fee_b: 155381,
      max_tx_size: 16384,
      max_block_size: 90112,
      max_block_header_size: 1100,
      key_deposit: '2000000',
      pool_deposit: '500000000',
      min_pool_cost: '170000000',
      coins_per_utxo_size: '4310',
      max_val_size: '5000',
      collateral_percent: 150,
      max_collateral_inputs: 3,
      price_mem: 0.0577,
      price_step: 0.0000721,
      max_tx_ex_mem: '14000000',
      max_tx_ex_steps: '10000000000',
      max_block_ex_mem: '62000000',
      max_block_ex_steps: '20000000000',
      protocol_major_ver: 10,
      protocol_minor_ver: 0,
      drep_deposit: '500000000',
      gov_action_deposit: '100000000000',
      gov_action_lifetime: '6',
      drep_activity: '20',
    };
    const pp = await providerWith(vi.fn(async () => res(params))).getProtocolParameters();
    expect(pp.drepDeposit).toBe(500_000_000n);
    expect(pp.governanceActionDeposit).toBe(100_000_000_000n);
    expect(pp.governanceActionValidityPeriod).toBe(6n);
    expect(pp.drepActivityPeriod).toBe(20n);

    const noGov = { ...params } as Record<string, unknown>;
    delete noGov.drep_deposit;
    delete noGov.gov_action_deposit;
    const pp2 = await providerWith(vi.fn(async () => res(noGov))).getProtocolParameters();
    expect(String(pp2.drepDeposit)).toBe('500000000');
  });
});
