// P3 live proof on Quantum Dingo (magic 165): Bob core keyring/build/sign/submit path.
// leg 1: drip wallet (Bursa PQ seeds from wallet.json) → Bob keyring-derived address (zero-entropy root).
// leg 2: that address → drip wallet (change stays at the Bob address).
// Run: bun scripts/quantum-dingo-live-send.ts [--execute]   (no flag = dry probe: build+sign, no submit)
import { readFileSync, writeFileSync } from 'fs';
import { XPrv } from '@harmoniclabs/buildooor';
import { BlockfrostProvider } from '../src/background/provider/blockfrost';
import { accountKeys, baseAddressFrom } from '../src/core/address';
import { Role } from '../src/core/keys';
import { buildSend } from '../src/core/tx/build';
import { pqKeyPair, pqSignerFor, signTxPq } from '../src/core/pq';
import { fromHex, toHex } from '../src/core/crypto/encoding';

const WALLET = '/home/bakon/.hermes/profiles/don-harmonic-cardano-developer/quantum-dingo/wallet.json';
const EXECUTE = process.argv.includes('--execute');

const wallet = JSON.parse(readFileSync(WALLET, 'utf8')) as {
  address: string;
  payment: { seed: string; vkeyObject: string };
};
const provider = new BlockfrostProvider('quantum-dingo');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitConfirmed(hash: string): Promise<void> {
  for (let i = 0; i < 90; i++) {
    if (await provider.isConfirmed(hash)) return;
    await sleep(1000);
  }
  throw new Error(`tx ${hash} not confirmed after 90s`);
}

async function main(): Promise<void> {
  const pp = await provider.getProtocolParameters();
  const gi = await provider.getGenesisInfos();
  const tip = await provider.getTip();

  // Leg 2 wallet: Bob keyring (Bursa derivation) from a zero-entropy root.
  const root2 = XPrv.fromEntropy(new Uint8Array(32));
  const addr2 = baseAddressFrom(accountKeys(root2, 0, 'quantum-dingo'), 'testnet', 0, Role.External);

  // Leg 1 signer: drip wallet's ML-DSA-44 payment key object/secret (matches wallet.json vkey object).
  const drip = pqKeyPair(fromHex(wallet.payment.seed));
  if (toHex(drip.vkeyObject) !== wallet.payment.vkeyObject.toLowerCase()) throw new Error('drip vkey mismatch');

  console.log(`tip slot ${tip.slot} h=${tip.height} ppMajor ${pp.protocolVersion?.major} fee ${pp.txFeePerByte}/${pp.txFeeFixed} utxoCost ${pp.utxoCostPerByte}`);
  console.log(`drip ${wallet.address}`);
  console.log(`addr2 ${addr2}`);

  // ---- leg 1 ---- (skipped when addr2 already holds the leg-1 funds — idempotent re-run)
  let h1: string | undefined;
  let leg1Fee: string | undefined;
  let leg1Bytes: number | undefined;
  let legTopFee: string | undefined;
  let legTopBytes: number | undefined;
  const bal2Before = (await provider.getUtxos(addr2)).reduce((s, u) => s + u.resolved.value.lovelaces, 0n);
  if (bal2Before === 0n) {
    const utxos1 = await provider.getUtxos(wallet.address);
    console.log(`drip utxos: ${utxos1.map((u) => `${u.utxoRef.toString().slice(0, 12)}…:${u.resolved.value.lovelaces}`).join(', ')}`);
    const tx1 = buildSend(
      { protocolParameters: pp, genesisInfos: gi, utxos: utxos1, changeAddress: wallet.address, pq: true },
      { toAddress: addr2, lovelace: 2_000_000n },
    );
    const tx1Hex = signTxPq(toHex(tx1.toCborBytes()), [{ vkeyObject: drip.vkeyObject, secretKey: drip.secretKey }]);
    leg1Fee = tx1.body.fee.toString();
    leg1Bytes = tx1Hex.length / 2;
    console.log(`leg1 unsigned ${toHex(tx1.toCborBytes()).length / 2} B, signed ${leg1Bytes} B, fee ${leg1Fee}, txid ${tx1.body.hash.toString()}`);
    if (!EXECUTE) return;
    h1 = await provider.submitTx(tx1Hex);
    console.log(`leg1 submitted: ${h1}`);
    await waitConfirmed(h1);
    console.log(`leg1 confirmed in tx ${h1}`);
  } else {
    console.log(`leg1 skipped: addr2 already holds ${bal2Before} lovelace`);
  }
  // ---- leg 1b top-up ---- Bob's coin selection reserves a 2.1 ADA fee/change buffer, so a 2 ADA
  // address needs a second funded input before it can send 1.5 ADA back.
  let hTop: string | undefined;
  const bal2Now = (await provider.getUtxos(addr2)).reduce((s, u) => s + u.resolved.value.lovelaces, 0n);
  if (bal2Now < 3_600_000n) {
    const utxosT = await provider.getUtxos(wallet.address);
    const txT = buildSend(
      { protocolParameters: pp, genesisInfos: gi, utxos: utxosT, changeAddress: wallet.address, pq: true },
      { toAddress: addr2, lovelace: 3_000_000n },
    );
    const txTHex = signTxPq(toHex(txT.toCborBytes()), [{ vkeyObject: drip.vkeyObject, secretKey: drip.secretKey }]);
    legTopFee = txT.body.fee.toString();
    legTopBytes = txTHex.length / 2;
    console.log(`leg1b unsigned ${toHex(txT.toCborBytes()).length / 2} B, signed ${legTopBytes} B, fee ${legTopFee}, txid ${txT.body.hash.toString()}`);
    if (!EXECUTE) return;
    hTop = await provider.submitTx(txTHex);
    console.log(`leg1b submitted: ${hTop}`);
    await waitConfirmed(hTop);
    console.log(`leg1b confirmed in tx ${hTop}`);
  }

  // ---- leg 2 ----
  const utxos2 = await provider.getUtxos(addr2);
  console.log(`addr2 utxos: ${utxos2.map((u) => `${u.utxoRef.toString().slice(0, 12)}…:${u.resolved.value.lovelaces}`).join(', ')}`);
  const tx2 = buildSend(
    { protocolParameters: pp, genesisInfos: gi, utxos: utxos2, changeAddress: addr2, pq: true },
    { toAddress: wallet.address, lovelace: 1_500_000n },
  );
  const tx2Hex = signTxPq(toHex(tx2.toCborBytes()), [pqSignerFor(root2, 'payment', 0, 0)]);
  console.log(`leg2 unsigned ${toHex(tx2.toCborBytes()).length / 2} B, signed ${tx2Hex.length / 2} B, fee ${tx2.body.fee}, txid ${tx2.body.hash.toString()}`);
  const h2 = await provider.submitTx(tx2Hex);
  console.log(`leg2 submitted: ${h2}`);
  await waitConfirmed(h2);
  console.log(`leg2 confirmed in tx ${h2}`);

  const bal1 = (await provider.getUtxos(wallet.address)).reduce((s, u) => s + u.resolved.value.lovelaces, 0n);
  const bal2 = (await provider.getUtxos(addr2)).reduce((s, u) => s + u.resolved.value.lovelaces, 0n);
  const summary = {
    at: new Date().toISOString(),
    networkMagic: 165,
    leg1: h1 ? { txHash: h1, from: wallet.address, to: addr2, lovelace: '2000000', fee: leg1Fee, signedBytes: leg1Bytes } : 'previously confirmed',
    leg1bTopup: hTop ? { txHash: hTop, from: wallet.address, to: addr2, lovelace: '3000000', fee: legTopFee, signedBytes: legTopBytes } : 'none',
    leg2: { txHash: h2, from: addr2, to: wallet.address, lovelace: '1500000', fee: tx2.body.fee.toString(), signedBytes: tx2Hex.length / 2 },
    balances: { drip: bal1.toString(), addr2: bal2.toString() },
  };
  writeFileSync(new URL('./quantum-dingo-live-send.result.json', import.meta.url), JSON.stringify(summary, null, 2) + '\n');
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
