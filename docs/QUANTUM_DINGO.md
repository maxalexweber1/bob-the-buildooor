# Quantum Dingo PQ devnet — Bob compatibility research

Research notes + gap analysis for running Bob against the Blink Labs **Quantum Dingo**
post-quantum devnet (`quantum-dingo.uplc.dev`, network magic 165). Written 2026-12-23;
no code changes yet. Gerolamo's side of the same devnet is tracked in `gerolamo-pq/docs/pq/`
(`DEVNET_NOTES.md`, `DEVNET_JOIN_PLAN.md`, `PROGRESS.md`).

## 1. Devnet facts

| Item | Value |
|---|---|
| chain | Dijkstra era (8), protocol **12.0**, `TestDijkstraHardForkAtEpoch: 0`, experimental hard forks on |
| networkMagic / systemStart | **165** / `2026-12-18T08:56:32Z` (`systemStartPosixMs` 1797584192000) |
| slot / epoch / k / activeSlotsCoeff | 1 s / 86 400 / 432 / 0.05 |
| limits | maxTxSize 65 536; maxBlockBodySize 262 144; maxBlockHeaderSize 49 152 |
| deposits | key 2 ADA; pool 500 ADA; minPoolCost 340 ADA |
| genesis `pqCrypto` | `enabled: true`, `kes: hashed-compact-sum6-fn-dsa-512` (0xF102), `opcertReuse: true`, `vrfParamsSeed d7fef62e…` |
| wallet scheme | tx witnesses are **CIP-0206 objects**; devnet wallets are **ML-DSA-44** (FN-DSA-512 witnesses also appear in the wild) |
| relays | `relay-1/2.quantum-dingo.uplc.dev:3001` (N2N only) |
| indexer | **none public** — no Blockfrost/Koios/Ogmios on the devnet; the local Gerolamo PQ node's **MiniBF** (`http://127.0.0.1:3040/api/v0`) is Blockfrost-shaped and live |
| faucet | 10 000 tADA / 24 h per GitHub account; 1 000 000 tADA delegation slot |

Local test wallet (from the Gerolamo PQ session):
`~/.hermes/profiles/don-harmonic-cardano-developer/quantum-dingo/wallet.json` — ML-DSA-44
payment + stake, base address `addr_test1qr40efc9d7…`, 10 000 tADA at `703ad603…:0`.

## 2. Wire facts that matter to a wallet

- **Address**: unchanged format. Payment/stake credentials are `blake2b_224(vkeyObject)` where
  `vkeyObject` is the whole CIP-0206 object (4-byte header + 1312 B ML-DSA-44 body = 1316 B).
  Base address = normal 57-byte Shelley base address, testnet id 0 (`addr_test1…`).
  Verified against wallet.json (`payHash = eafca705…`, `stakeHash = 979a6e4c…`).
- **CIP-0206 object** (`version ‖ algId u16 BE ‖ kind ‖ body`): ML-DSA-44 pk
  `01 0001 01 ‖ 1312 B` = 1316 B; sig `01 0001 02 ‖ 2420 B` = 2424 B. Verified
  `@noble/post-quantum` `ml_dsa44.keygen(seed)` → object == wallet.json `vkeyObject`.
- **PQ key derivation (Bursa, the reference wallet CLI)**:
  `seed = BLAKE2b-512(key = XPrv.toPrivateKeyBytes() (64 B kL‖kR), msg = "bursa-pq-v1" ‖ 0x00 ‖ role ‖ 0x00 ‖ account u32 BE ‖ index u32 BE)[:32]`
  with roles `payment`, `stake`, `drep` (ML-DSA-44). No HD path for PQ — each key is an
  independent keyed hash of the root secret. Verified: buildooor `XPrv.fromEntropy(zero32)` +
  keyed BLAKE2b matches Bursa's `TestDerivePQSeedVectors` vector (`f0b0cfcd…f380`).
- **Witness**: witness set key 0 (tag-258 set from Conway on) holds `[vkeyObject, sigObject]`
  pairs; signature is ML-DSA-44 over the **tx body hash** (`blake2b_256(body bytes)`), as in
  Bursa `CreatePQWitness`. Real devnet tx body keys: `{0 inputs, 1 outputs, 2 fee, 3 ttl}`;
  outputs are an array of **maps** `{0: addr, 1: value}`.
- **Tx format**: Dijkstra tx array `[body, wits, aux|nil, is_valid]`, outputs as maps
  (Dijkstra-era encoding).
- Protocol params via MiniBF `/epochs/latest/parameters` carry every Blockfrost field Bob maps
  (`coins_per_utxo_size 4310`, `max_val_size 5000`, collateral 150 / 3, mem/step prices & limits,
  `protocol_major_ver 12`, `cost_models_raw.PlutusV1..V4`).

## 3. Gap analysis

| # | Gap | Evidence / impact |
|---|---|---|
| G1 | **Network is a 3-way literal union** (`mainnet` / `preview` / `preprod`) | `background/provider/IChainProvider.ts:18`, `network.ts` (Blockfrost/Koios URL maps, `genesisInfosFor`), `core/address.ts` `bech32Network`, `Settings.tsx`, `hw/ledgerTx.ts`, `cip113/params.ts` — 105 refs. Need `quantum-dingo` (testnet id 0). |
| G2 | **Custom Blockfrost base URL + optional project id** | Bob's `BlockfrostProvider` hardcodes `BLOCKFROST_BASE_URL[network]` and `createProvider` throws without a project id. MiniBF needs `http://127.0.0.1:3040/api/v0` and no key. GenesisInfos for dingo: `systemStartPosixMs: 1797584192000`, `slotLengthMs: 1000`, `startSlotNo: 0`. Ogmios/Koios providers are unusable (nothing serves them on the devnet). |
| G3 | **PQ keyring** | Every derivation in `core/keys.ts`/`core/address.ts` is Ed25519 XPrv (`…/role/index`). Need Bursa-compatible PQ keys (formula above; reuse `root.toPrivateKeyBytes()`, no new path). Payment/stake/DRep roles; ML-DSA-44 via `@noble/post-quantum` (new dependency, pure TS, same as Gerolamo). `accountKeys()`/`paymentCredential()`/`stakeCredential()` take the new key source. |
| G4 | **ledger-ts cannot decode PQ witnesses** | `VKeyWitness` is `VKey extends Hash32` (fixed 32 B) + `Signature` (fixed 64 B). On the real devnet drip tx `DijkstraTx.fromCbor` **and** `Tx.fromCbor` throw `'Hash32' must be an hash of length 32; length was: 1316` (same on bob's 0.5.6 and 0.6.1). Stripping the witness set decodes fine → only the witness types block it. Needs upstream ledger-ts change (variable-length/raw vkey+sig, or a PQ witness class) + a builder-side way to append a PQ witness. Bob calls `Tx.fromCbor` in 5 places (handlers.ts ×3 incl. CIP-103, signer.ts ×2, walletHandlers.ts) and makes witness sets with `new TxWitnessSet({ vkeyWitnesses })` in `signer.ts`. |
| G5 | **buildooor builds Conway txs and prices 104-byte witnesses** | `TxBuilder` always emits ledger-ts `Tx` (Conway body; outputs array, no `DijkstraTx` path) although it has protocol-12 flags. Min-fee assumes `104 B` per vkey witness — an ML-DSA-44 witness pair is ~3.7 KB (1316+2424 + framing) → fee under-estimated by ~160 k lovelace per witness → `FeeTooSmallUTxO`. Plutus builds under Dijkstra also need PlutusV4 cost models (`cost_models_raw.PlutusV4` is returned by MiniBF; `costModelsFromArrays` maps V1–V3 only). Whether Dingo accepts a Conway-encoded body (array outputs) at all must be tested — ledger-ts `DijkstraTxOut` decodes legacy arrays, so it may, but it is unproven against the node. |
| G6 | **CIP-30 dApp surface** | `getNetworkId` 0, addresses/balance/utxos unchanged. `signTx` must return a witness set with PQ objects (parse + inject without `Tx` fixed-size types). `signData` (CIP-8 COSE) is Ed25519-only (`core/cose/sign.ts` `ALG_EdDSA -8`, 32-byte key) — no PQ COSE scheme is defined; treat as unsupported on dingo unless a dApp needs it. Ledger/Trezor HW paths are Ed25519-only → software keys only. |
| G7 | **No public indexer / explorer** | Bob must point at a local Gerolamo PQ node running MiniBF (the current one listens on `127.0.0.1:3040`, config in `gerolamo-pq/src/config/quantum-dingo/config.json`). Extension → `http://127.0.0.1:3040` works from the browser with MiniBF's CORS (verify); history endpoints exist (`/addresses/{addr}/transactions`, `/txs/{hash}`, `/txs/{hash}/utxos`, `/tx/submit` accepts full signed-tx CBOR). |

## 4. Suggested phases

- **P0 verify (no code)**: submit a tiny self-send from the faucet wallet on the devnet built as
  (a) a Conway body and (b) a Dijkstra body → confirms whether `TxBuilder` output is acceptable
  as-is; confirms MiniBF `/tx/submit` + CORS from `chrome-extension://`.
- **P1 upstream (ledger-ts + buildooor)**: CIP-0206-capable `VKeyWitness`/`VKeyWitnessSet`
  (variable-length vkey/signature, correct encode/decode; tag-258 preserved), PQ witness signing
  helper (sign body hash, wrap objects), witness-size-aware `minFee` (parameter to `TxBuilder`
  or options), Dijkstra tx path if P0 shows Conway body is rejected, PlutusV4 cost models.
- **P2 Bob keyring**: `quantum-dingo` network + `genesisInfosFor` case + Bursa-compatible PQ seed
  derivation (test against Bursa `pq_test.go` vectors + wallet.json) + ML-DSA-44 object/signing;
  addresses unchanged.
- **P3 Bob build/sign/submit**: custom Blockfrost base URL + optional key; DijkstraTx
  parse/sign at the 5 call sites; PQ witness-set injection; fee from real witness size; live send
  on the devnet (drip wallet → second address → back).
- **P4 dApp parity**: test-dApp enable/getUtxos/signTx on dingo, CIP-103 batch, optional signData
  note, Plutus V4 test.

## 5. P0 results (2026-12-23)

Probe: build + ML-DSA-44 sign + submit from the drip wallet against MiniBF at `127.0.0.1:3040`
(both variants: Dijkstra body with map outputs, Conway body with array outputs; witness set key 0 =
tag-258 set of `[vkeyObject, sigObject]`, signature over `blake2b_256(body)`, tx form
`[body, wits, true, null]`).

| Check | Result |
|---|---|
| CORS from an extension origin | ✅ `OPTIONS /tx/submit` → 204, `Access-Control-Allow-Origin: *`, `Allow-Headers: content-type, project_id, …`; GET same. No node change needed. |
| MiniBF submit path | ✅ both variants parsed by MiniBF (`/tx/submit` → correct `txId` = `blake2b_256(body)`), rejected only with `Mempool rejected: all inputs are spent` — the faucet UTxO `703ad603…:0` is reserved by the in-flight pool-registration tx `ea09f4f0…` (9390 B) submitted by the Gerolamo session at 18:59:14 UTC and forwarded to relay-1 (acked). |
| Conway body accepted by the decoder + **on chain** | ✅ source: `gouroboros/ledger/dijkstra/dijkstra.go` (pq-prototype, `DijkstraTransactionOutput.UnmarshalCBOR`): array-form (Alonzo) **and** map-form outputs both decode; tx struct is `[body, witnessSet, is_valid, aux]`; tx id = blake2b-256(body). **Live proof:** Conway-style body (array outputs) confirmed in block **28278** / slot **593839**, tx `9b159dcf…ab56` (3939 B, fee 328 697) — same as the Dijkstra-style body confirmed earlier in block **23605** / slot **500692**, tx `9efa9dac…fdfc` (3947 B, fee 329 049). No Dijkstra-era writer is needed. |
| Stall history | The VM 106 node halted sync at 02:41 UTC on block 495 879 (ledger-ts fixed-`Hash32` witness decode: `length was: 1316`); it recovered and caught up; the dijkstra tx that had been waiting in mempool landed at slot 500 692. |

Implemented after P0: **`quantum-dingo` network option** in Bob — `Network` union + the three network selectors
(`Dashboard.tsx`, `ProviderSettings.tsx`, `Settings.tsx`), `genesisInfosFor` case (`systemStartPosixMs`
1 797 584 192 000, 1 s slots, `startSlotNo` 0), `bech32Network` → testnet, `ledgerNetwork` magic 165,
Blockfrost base URL `https://qdexplorer.onchainapps.io/api/v0` (keyless: project id optional on
quantum-dingo only, still required everywhere else). `test/quantumDingo.test.ts` pins it; full
suite 417 tests (413 pass / 4 skip), build green.

Consequence for P1: no Dijkstra-era body builder is needed (Conway body lands); the work is
PQ-capable witnesses + witness-size fee (G4/G5) + the Bob-side PQ keyring.

**P1 done (2026-12-25, upstream, local/unpublished):** ledger-ts `f54759c` — CIP-0206 variable-length
`VKeyWitness` (`VKey` extends `Hash`, `Signature` any non-empty length; real Quantum Dingo tx fixture
`src/eras/dijkstra/tx/__tests__/pqDevnetTx.hex` decodes via `DijkstraTx.fromCbor` + `Tx.fromCbor`,
tag-258 re-encode; suite 79 suites / 288 pass / 0 fail). buildooor `545be46` — `TxBuilderOptions.assumedVkeyWitnessBytes`
(default 104; ML-DSA-44 pair 3753; `calcMinFee` uses it; suite 28 suites / 118 pass). PQ sign helper
stays in Bob core; PlutusV4 cost models still open.

**P2 done (2026-12-25, Bob keyring):** `src/core/pq.ts` (Bursa `bursa-pq-v1` keyed BLAKE2b-512 root →
32-B seed → ML-DSA-44 → CIP-0206 objects 1316/2424 B, `pqKeyHash` = blake2b_224 vkey object), deps
`@noble/post-quantum@0.8.0` + `@noble/hashes@2.5.0` pinned; `accountKeys(root, account, chain)` /
`baseAddressFrom` / `baseAddress` / `paymentCredential` / `stakeCredential` / `drepPublicKey` /
`stakePublicKey` switch to the PQ keyring on `quantum-dingo` (external & internal roles share the
payment key at `index` — Bursa has no change role), classical nets unchanged. Tests `test/pq.test.ts`
(6): Bursa vectors `f0b0cfcd…f380` + `a34b8217…8823`, drip-wallet seed→vkey→hash→address match,
sign/verify objects, dingo-vs-classical split. Suite 419 pass / 4 skip (40 files), build green.

**P3 code done (2026-12-25):** backported the two PQ upstream changes as `patch-package` patches onto Bob's
pinned `@harmoniclabs/cardano-ledger-ts@0.5.6` (variable-length VKeyWitness: VKey extends Hash, Signature
non-empty, fromCborObj reads bytes; `patches/@harmoniclabs+cardano-ledger-ts+0.5.6.patch`) and
`@harmoniclabs/buildooor@0.2.10` (`assumedVkeyWitnessBytes` option in TxBuilder + d.ts;
`patches/@harmoniclabs+buildooor+0.2.10.patch`). New `src/core/pq.ts` signers: `pqSignerFor` /
`pqSignerForWalletRole`, `signTxPq` (adds VKeyWitness with `new Hash(vkeyObject)` + `new Signature(sigObject)`
over `tx.body.hash`), `signTxWitnessSetPq`, `PQ_VKEY_WITNESS_BYTES = 3753`. Wiring: `buildSend` ctx `pq`
flag → `TxBuilder(..., { assumedVkeyWitnessBytes: 3753 })`; `approveSendTx` signs with PQ on quantum-dingo;
CIP-30 `signTx` + CIP-103 `signTxs` use `signerRefsFor` + `signTxWitnessSetPq`; `signData` / `cip95.signData`
return `DataSignError.ProofGeneration` on dingo (no PQ COSE). Tests `test/pq.test.ts` 9 pass (fee delta
`44 * (3753−104)`, signed witness verified against body hash, witness-set-only shape); suite 422 pass /
4 skip (40 files), typecheck + build green.

**P3 live proof done (2026-12-26):** `scripts/quantum-dingo-live-send.ts` runs Bob's real core path
(`BlockfrostProvider('quantum-dingo')` → `buildSend(ctx pq:true)` → `signTxPq` → `/tx/submit`):
leg 1 tx `1e228d0c…8c4a` (block 32556, slot 681604, 3940 B, fee 329049, drip wallet → Bob keyring
address `addr_test1qq20…cj3f9`, 2 ADA); top-up tx `39112bc1…6a7` (3 ADA); return leg tx `a5b6db91…e8c6`
(block 32570, slot 681886, 3972 B, fee 330457, addr2 → drip, 1.5 ADA, witness signed by the
zero-entropy-root Bob keyring `pqSignerFor(root,'payment',0,0)`). All confirmed via MiniBF `/txs/{hash}`
(sizes/fees match). Result JSON `scripts/quantum-dingo-live-send.result.json`.

**P4 done (2026-12-26, headless CIP-30 parity):** `test/pqCip30.test.ts` 7 pass on `network = 'quantum-dingo'`
(mocked provider, same harness as test/cip30.test.ts): enable grants `cip103` + getNetworkId 0; getUsed/getUnused/
getChange (Internal = payment key at index) /getRewardAddresses return PQ-derived addresses; CIP-95 getters return
PQ vkey objects; getUtxos empty-wallet []; signTx returns a token-free ML-DSA-44 witness set (1316/2424 verified
against body hash); `cip103.signTxs` returns one PQ witness set per tx; un-granted cip103 refused; `signData` and
`cip95.signData` throw `DataSignError.ProofGeneration` before any prompt (no PQ COSE). Suite 429 pass / 4 skip
(41 files), typecheck clean. Open optional: PlutusV4 cost models (MiniBF `cost_models_raw.PlutusV4` exists but
pinned ledger-ts 0.5.6 `CostModels` has no v4 key — non-Plutus flows unaffected); real-extension Playwright e2e
on dingo not added (handler dispatch covered headlessly).

## 6. Open questions / risks

- **Conway vs Dijkstra body acceptance** by Dingo — resolved by P0: the Conway body lands; no new era path.
- **Upstream release latency**: the PQ witness change is in ledger-ts, not Bob; until a release
  lands Bob would pin a fork or carry the existing `patches/` mechanism.
- **Bob is pinned to buildooor 0.2.10 / ledger-ts 0.5.6** (with the totCollateral patch). Current
  upstream is buildooor 0.3.0 / ledger-ts 0.6.1 — the PQ work should start from a deliberate bump
  (exact-pin rule in `CLAUDE.md §2`).
- **Bursa parity** is proven at the seed-derivation and key-object level (vectors above); an
  end-to-end "same mnemonic → same address as `bursa address`" check still needs a Bursa-generated
  mnemonic/address pair.
- **WASM-free**: ML-DSA-44 in Bob via `@noble/post-quantum` is pure TS (no CSP/WASM issue).
- No public data source: any Bob-on-dingo setup depends on a running Gerolamo PQ node (MiniBF) or
  another Blockfrost-compatible bridge.
