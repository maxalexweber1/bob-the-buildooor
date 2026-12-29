# Governance + delegation in Bob (CIP-1694 / CIP-95)

Status: implemented 2026-12-27 (commits `580ddac`, `e6d87d7`). Scope: viewing proposals / DReps / votes,
delegating stake to a pool and voting power to a DRep, becoming a DRep, voting on proposals, withdrawing
rewards. All over Blockfrost-compatible node endpoints (Gerolamo MiniBF, Dingo, Dolos, Gerolamino relay).

## Research summary (what existing tools do, what Bob implements)

Research request: look at public Cardano governance tools — gov.tools (GovTool), Eternl, Lace, Typhon,
Adastat, Cardanoscan, PoolTool — and relevant CIPs (CIP-1694, CIP-95, CIP-105, CIP-129, CIP-119).
Table stakes observed across those tools:

- **Governance space**: proposal list with type/title/status (active, ratified, enacted, dropped, expired)
  and per-proposal vote tally (DRep / SPO / CC), DRep directory with voting power + status + metadata.
- **Delegation**: stake delegation to a pool (incl. stake-key registration), vote delegation to a DRep
  (incl. pseudo-DReps `drep_always_abstain` / `drep_always_no_confidence`), combined delegation.
- **DRep actions**: register as DRep (deposit, optional metadata anchor), update metadata, retire.
- **Voting**: cast yes/no/abstain on a governance proposal as the wallet's DRep key.

Bob's differentiation is wallet-native execution: every action is decoded into a reviewable summary
(certificate description, vote choices, withdrawal, fee) before signing, and it works against the
local node endpoints with no hosted aggregator dependency. UI keeps the compact ~360px popup with
`Stake` and `Gov` tabs.

CID/format references:
- **CIP-1694** — Conway governance certificates (`StakeVoteDeleg`, `VoteDeleg`, `VoteRegistrationDeleg`,
  `StakeVoteRegistrationDeleg`, `RegistrationDrep`, `UnRegistrationDrep`, `UpdateDrep`) and voting procedures.
- **CIP-95** — governance extensions (pub DRep key, signData); DRep key path `1852'/1815'/account'/3/0`.
- **CIP-105 / CIP-129** — DRep id formats: CIP-105 is the legacy 28-byte key hash bech32 `drep1…`;
  CIP-129 adds a 1-byte header (`0x22` key / `0x23` script) → 29 bytes. `src/core/gov/ids.ts` accepts both,
  plus 56-hex and 58-hex (`0x22`/`0x23`-prefixed) inputs, and the two pseudo DRep ids.
- **CIP-119** — DRep metadata anchor (URL + blake2b-256 hash); supported by the tx builder, optional in UI.

## Node endpoints used (Blockfrost v0 shapes, verified against qdexplorer preview)

| Route | Mapped to | Notes |
|---|---|---|
| `GET /accounts/{stake}` | `StakeAccountInfo` | `active`, `registered`, `controlled_amount`, `rewards_sum`, `withdrawable_amount`, `pool_id`, `drep_id`, `active_epoch`; 404 → null (unregistered) |
| `GET /pools/extended?count=&page=` | `PoolInfo[]` | `live_stake`, `active_stake`, `live_saturation`, `blocks_minted`, `declared_pledge`, `margin_cost`, `fixed_cost`, `metadata{name,ticker,homepage}` |
| `GET /pools/{id}` | `PoolInfo` | adds `live_delegators`, `reward_account` |
| `GET /governance/dreps?count=&page=` | `DRepInfo[]` | `drep_id`, `hex`, `amount`, `has_script`, `retired`, `expired`, `last_active_epoch`, `metadata`; includes the two pseudo-DReps |
| `GET /governance/dreps/{id}` | `DRepInfo` | adds `active`, `active_epoch`; 404 → null |
| `GET /governance/dreps/{id}/votes` | `GovVote[]` | fields `tx_hash`, `cert_index`, `proposal_id`, `vote`; `voter_role`/`voter` filled with `drep`/id |
| `GET /governance/dreps/{id}/delegators` | `DRepDelegator[]` | `{ address, amount }` |
| `GET /governance/proposals?count=&page=` | `GovProposalSummary[]` | `id` (CIP-129 `gov_action1…`), `tx_hash`, `cert_index`, `governance_type` |
| `GET /governance/proposals/{id}` | `GovProposalDetail` | adds `governance_description` (typed JSON), `deposit`, `return_address`, epochs, `expiration`, optional metadata |
| `GET /governance/proposals/{id}/votes` | `GovVote[]` | `voter_role` ∈ `drep│spo│constitutional_committee`, `voter`, `vote` |
| `GET /epochs/latest/parameters` | `ProtocolParameters` | Conway params now mapped: `drep_deposit`, `gov_action_deposit`, `gov_action_lifetime`, `drep_activity` → `drepDeposit`, `governanceActionDeposit`, `governanceActionValidityPeriod`, `drepActivityPeriod` (absent → buildooor defaults) |

All reads 404-tolerant: missing collection → `[]`, missing record → `null`.

## Code map

- `src/core/gov/ids.ts` — pure codecs: `parseDRepId`, `drepIdFromHash`, `drepToLedger`, `parsePoolId`, `shortId`.
- `src/core/gov/tx.ts` — `buildGovTx(ctx, action)` pure builder for:
  - `delegate-stake` / `delegate-vote` / `delegate-both` — picks the certificate variant from the on-chain
    stake registration state (`CertStakeDelegation` vs `CertStakeRegistrationDeleg`, … + key deposit).
  - `drep-register` / `drep-update` / `drep-retire` — DRep credential = blake2b-224 of the DRep pubkey;
    registration locks `drepDeposit`, retirement refunds it.
  - `vote` — `VotingProcedures` entry for `VoterKind.DRepKeyHash` with `yes`/`no`/`abstain` per
    `{txHash, certIndex}` (the proposal summary/detail carries both; no CIP-129 gov-action decoding needed).
  - `withdraw` — reward withdrawal to the wallet reward account (amount from account `withdrawable_amount`).
  - Coin selection reserves certificate deposits on top of the fee buffer.
- `src/background/provider/blockfrost.ts` — the endpoint methods above + governance params mapping.
- `src/background/walletHandlers.ts` — commands `getStakeOverview`, `getPools`, `getDReps`,
  `getDRepDetail`, `getProposals`, `getProposalDetail`, `buildGovTx`. `buildGovTx` derives
  stake/DRep credentials (`accountKeys`, `drepPublicKey`), queries the stake account for registration
  and withdrawable amount, and stores the pending tx. **Signers** are input owners plus any
  stake/DRep key hash reported by `conwayRequiredKeyHashes(tx)` (covers certs, withdrawals, votes) —
  classical ed25519 and PQ (`pqSignerForWalletRole` already maps Staking/DRep roles) both work.
- `src/core/tx/certs.ts` — certificate descriptions (existing) + now decodes each governance vote
  (`GovernanceView.votes: {proposalRef, vote}[]`) so reviews never blind-sign.
- `src/popup/TxReview.tsx` — shared review/approve/cancel component for built governance txs.
- `src/popup/Stake.tsx` — stake account snapshot, pool picker (filter + delegate), DRep picker
  (pseudo/registered/custom id, delegate vote), withdraw rewards.
- `src/popup/Gov.tsx` — Proposals (list → detail + JSON action + votes + Yes/No/Abstain when the wallet
  is a registered DRep), DReps (list → detail + votes + delegators + delegate), My DRep
  (own `drep1…` id, register with deposit, retire).
- `src/shared/internal.ts` + `walletClient.ts` — view types (`StakeOverview`, `DRepDetail`,
  `ProposalDetail`) and client methods.

## Limits / next steps

- DRep metadata anchor: supported in `buildGovTx` (`{url, hash}`), not yet exposed in the UI (no
  "Update metadata" button). Registration/retire are exposed.
- Voting is done with the wallet's DRep key only (no SPO/CC voter roles, no proposal submission).
- Proposal `metadata_url`/`metadata_hash` are parsed when the node returns them; the live Gerolamo
  MiniBF currently returns `governance_description` JSON instead — shown as a formatted JSON block.
- No pool registration/retirement certificates (pool owners still use their pool tooling).
- One vote per build; multi-proposal batching is a future UI nicety.

## Tests

- `test/govIds.test.ts` — CIP-105/CIP-129 DRep ids, pseudo DReps, pool ids, ledger mapping.
- `test/governanceProvider.test.ts` — Blockfrost provider governance endpoints + params mapping (fetch stub).
- `test/govTx.test.ts` — builds every action against mock params, checks cert descriptions, deposits,
  required signer hashes and vote/governance decoding.
- `test/certs.test.ts` — vote-choice decoding.
- `e2e/gov.spec.ts` — boots a fake Blockfrost node on `127.0.0.1:3030/api/v0`, drives the real popup:
  Stake tab renders account/pools, pool delegation builds a reviewable tx, Gov proposal detail shows
  votes, My DRep shows the register action.
