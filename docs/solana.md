# Solana support

Status: **P0 (foundations) done; P1 (wallets) logic layer done, screens not yet. There is no Solana screen yet.** The plan and decisions are in
[solana-integration-report.md](solana-integration-report.md); rules that override it are in
[adding-a-chain.md](adding-a-chain.md) section 7.

## Vendored library

| File | Source | Version | License |
|------|--------|---------|---------|
| `frontend/vendor/solana-web3.iife.min.js` | `npm pack @solana/web3.js@1.99.0`, file `lib/index.iife.min.js` | 1.99.0 | MIT |

The bundle exposes the global `solanaWeb3`. It is the only Solana library in the app; base58, derivation and the RPC
client are small in-repo scripts. To update it, repeat the `npm pack`, copy the same file, and run
`node tools/sol-selftest.js` (the derivation and signing vectors must still pass).

## Files (`frontend/scripts/`)

| File | Role |
|------|------|
| `shared/chain-families.js` | `window.ChainFamilies`: registry for non-EVM families. Solana is never added to `BUILTIN_CHAINS` / `getAllChains()` |
| `features/solana/sol-core.js` | `window.SOL`: chain descriptor, feature flag, event bus, exact BigInt unit helpers |
| `features/solana/sol-base58.js` | base58 codec, address check, secret-key parsing (base58-64, base58-32 seed, `id.json` array) |
| `features/solana/sol-derive.js` | BIP-39 phrase to SLIP-0010 ed25519 keypair: `m/44'/501'/i'/0'` (default) and `m/44'/501'/i'` (legacy) |
| `features/solana/sol-rpc.js` | JSON-RPC client: endpoint rotation, throttling, custom RPCs, deterministic errors fail fast |
| `features/solana/sol-store.js` | encrypted wallet store `one_sol_groups_v1` (ciphertext `ncx4:` only), selection, lock hooks |
| `features/solana/sol-wallets.js` | `SOL.wallets`: wallet management logic without DOM (P1): phrase / secret-key parsing, import and create builders, `saveLinked` (Solana + EVM as one action, rolled back if either write fails), `autoDeriveExisting` after unlock, `unionGroups` for the group picker, `removeLinked` |
| `features/solana/sol-family.js` | registers Solana in `ChainFamilies` unless switched off |

P1 notes: EVM groups imported from a phrase never stored the phrase (only the derived keys), so only EVM groups that kept per-wallet
phrases (groups made with Create) gain Solana wallets automatically; for a phrase-imported group the user imports the phrase
again and the Solana side is linked by group. Deleting a group in the picker also deletes its linked Solana group.

Hooks in existing files: the three EVM provider helpers refuse family chain ids; the storage guard knows Solana key
shapes and only lets `ncx4:` ciphertext into `one_sol_groups_v1`; `lock-security.js` and the app-open path load,
re-encrypt and clear the Solana store together with the EVM one.

## Switching it off

`localStorage.one_solana_enabled = '0'` (also `false` / `off`) stops the family from registering. The scripts still load.

## Checks

```bash
python3 tools/build_html.py --check
python3 tools/check_assets.py
node tools/wc-selftest.js
node tools/sol-selftest.js      # offline: vectors, base58, parsing, RPC (mocked), store (real AES-GCM), guards
```

Note for key handling: `Keypair.fromSecretKey` keeps the array it is given, so callers must pass a copy before zeroing
their own buffer (`sol-base58.js` does; the selftest has a regression for it).

## Not done yet (from the brief, section 10)

P1 wallet import / create / list screens and auto-derive for existing phrase groups; P2 home and balances; P3 send;
P4 swap (Jupiter); P5 bridge (LI.FI); P6 dApp browser; P7 WalletConnect; P8 polish. Nothing in P0 was tested against a
real Solana RPC node or on a device (the build sandbox cannot reach them).
