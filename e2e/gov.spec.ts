// Governance / staking tab e2e: boots a fake Blockfrost-compatible node on the preview default
// endpoint (127.0.0.1:3030/api/v0), drives the real popup through Stake → delegate → review, then
// Gov → proposal detail → My DRep. Exercises the new background commands end-to-end (SW ↔ popup).
import http from 'node:http';
import { test, expect, restoreWallet, unlockPopup } from './fixtures';

const PREVIEW_DEFAULT = { host: '127.0.0.1', port: 3030 };

const POOL_ID = 'pool1v9rcpu9r59duh9kxqcqhvwa32zajl53hyh80nf6hk8mrc7qj4zx';
const DREP_ID = 'drep1yfukumge9l3nswma75gp0ufefe6lymu0xhqc6y9n074neeslkfprk';
const PROPOSAL_ID = 'gov_action1hew62qsatsrnrlfhhwrd0jdg0q25ug2ujvde0rhnzcmnwxzgelrsq9843w6';

const PARAMS = {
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

function startFakeNode(): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://${PREVIEW_DEFAULT.host}:${PREVIEW_DEFAULT.port}`);
    const path = url.pathname;
    const json = (body: unknown, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const notFound = () => json({ status_code: 404, error: 'Not Found' }, 404);

    if (path === '/api/v0/blocks/latest') {
      return json({ slot: 1000, hash: 'ee'.repeat(32), height: 100 });
    }
    if (path === '/api/v0/epochs/latest/parameters') return json(PARAMS);
    if (path === '/api/v0/epochs/latest') return json({ epoch: 7, start_time: 1 });
    if (path.endsWith('/utxos')) {
      const page = url.searchParams.get('page') ?? '1';
      if (page !== '1') return json([]);
      const addr = decodeURIComponent(path.split('/')[4] ?? '');
      return json([
        {
          tx_hash: 'aa'.repeat(32),
          output_index: 0,
          address: addr,
          amount: [{ unit: 'lovelace', quantity: '1000000000' }],
        },
      ]);
    }
    if (path.startsWith('/api/v0/accounts/')) {
      // 404 = stake key not registered → delegation cert includes registration + deposit.
      return notFound();
    }
    if (path === '/api/v0/pools/extended') {
      return json([
        {
          pool_id: POOL_ID,
          hex: '614780f0a3a15bcb96c60601763bb150bb2fd23725cef9a757b1f63c',
          active_stake: '500099487676459',
          live_stake: '500299484217192',
          live_saturation: 0.024,
          blocks_minted: 10505,
          declared_pledge: '500000000000',
          margin_cost: 0.01,
          fixed_cost: '500000000',
          metadata: { name: 'Pool One', ticker: 'POOL1', homepage: 'https://pool.example' },
        },
      ]);
    }
    if (path === '/api/v0/governance/dreps') {
      return json([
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
          drep_id: DREP_ID,
          hex: '22796e6d192fe3383b7df51017f1394e75f26f8f35c18d10b37fab3ce6',
          amount: '399484217192',
          has_script: false,
          retired: false,
          expired: false,
          last_active_epoch: 7,
          metadata: null,
        },
      ]);
    }
    if (path.startsWith('/api/v0/governance/dreps/')) {
      if (path.endsWith('/votes') || path.endsWith('/delegators')) return json([]);
      return notFound();
    }
    if (path === '/api/v0/governance/proposals') {
      return json([
        {
          id: PROPOSAL_ID,
          tx_hash: 'be5da5021d5c0731fd37bb86d7c9a878154e215c931b978ef31637371848cfc7',
          cert_index: 0,
          governance_type: 'parameter_change',
        },
      ]);
    }
    if (path === `/api/v0/governance/proposals/${PROPOSAL_ID}`) {
      return json({
        id: PROPOSAL_ID,
        tx_hash: 'be5da5021d5c0731fd37bb86d7c9a878154e215c931b978ef31637371848cfc7',
        cert_index: 0,
        governance_type: 'parameter_change',
        governance_description: { tag: 'ParameterChange', contents: {} },
        deposit: '100000000000',
        return_address: 'stake_test1ury0k043938qxvfznh5w9kkkygefr33glt2u57mep6p5gggtemfqm',
        ratified_epoch: null,
        enacted_epoch: null,
        dropped_epoch: null,
        expired_epoch: null,
        expiration: 12,
      });
    }
    if (path === `/api/v0/governance/proposals/${PROPOSAL_ID}/votes`) {
      return json([
        { tx_hash: 'bb'.repeat(32), cert_index: 0, voter_role: 'drep', voter: DREP_ID, vote: 'yes' },
        { tx_hash: 'cc'.repeat(32), cert_index: 0, voter_role: 'spo', voter: POOL_ID, vote: 'no' },
      ]);
    }
    // Everything else the provider may probe (health/capability/tip extras) → 404, handled softly.
    return notFound();
  });
  return new Promise((resolve) => {
    server.listen(PREVIEW_DEFAULT.port, PREVIEW_DEFAULT.host, () => resolve(server));
  });
}

test('Stake + Gov tabs: node data renders, pool delegation builds a reviewable tx, proposal detail + My DRep', async ({
  context,
  extensionId,
}) => {
  const server = await startFakeNode();
  try {
    await restoreWallet(context, extensionId);
    const popup = await unlockPopup(context, extensionId);

    // ---- Stake tab: account snapshot + pool list from the node ----
    await popup.getByRole('button', { name: 'Stake', exact: true }).click();
    await expect(popup.getByText('Stake account')).toBeVisible();
    await expect(popup.getByText('not registered', { exact: true })).toBeVisible();
    await expect(popup.getByText('POOL1 · Pool One')).toBeVisible();

    await popup.getByRole('button', { name: /POOL1 · Pool One/ }).click();
    await popup.getByRole('button', { name: 'Delegate to pool' }).click();
    await expect(popup.getByText('Review transaction')).toBeVisible();
    await expect(popup.getByText(/Delegate stake to pool/)).toBeVisible();
    await popup.getByRole('button', { name: 'Cancel' }).click();

    // ---- Gov tab: proposals list → detail with votes ----
    await popup.getByRole('button', { name: 'Gov', exact: true }).click();
    await expect(popup.getByRole('button', { name: /parameter_change/ })).toBeVisible();
    await popup.getByRole('button', { name: /parameter_change/ }).click();
    await expect(popup.getByText('Votes (2)')).toBeVisible();
    await expect(popup.getByText(/Register your wallet as a DRep/)).toBeVisible();

    // ---- My DRep: wallet's own DRep id + register action ----
    await popup.getByRole('button', { name: 'My DRep' }).click();
    await expect(popup.getByRole('button', { name: 'Register as a DRep' })).toBeVisible();
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
