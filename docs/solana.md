# Solana support

Status: **P0 (foundations) done; P1 (wallets) and P2 (Home: chain pill, balances) logic and screens done (not yet run on a device). Send, swap, bridge, dApp and WalletConnect are not built yet.** The plan and decisions are in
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
| `features/solana/sol-wallets-ui.js` | wallet screens (P1): family selector on the key tab (EVM / Solana), Solana path on the phrase tab, linked phrase / Create saves, Solana-only group list and detail (rename, delete, copy, export secret key / phrase to the clipboard after a confirm sheet), Receive sheet with a QR of the bare address, `+ SOL` chip on linked groups. Markup in `html-src/partials/solana/sol-wallet-overlays.html` and the import / key-input / create / group-detail partials, styles in `styles/features/solana/sol-wallets.css` |
| `features/solana/sol-tokens.js` | `SOL.tokens` (P2): default token list (USDC, USDT, JUP, BONK), SPL account fetch for both token programs (`getTokenAccountsByOwner`, jsonParsed), exact per-mint sums, user-added mints (`one_sol_tokens_v1`, checked on chain with `getAccountInfo` before saving), `cleanText` for untrusted names |
| `features/solana/sol-prices.js` | `SOL.prices` (P2): USD price + 24h change keyed by mint. Jupiter price API, then DexScreener (best-liquidity pair), then CoinGecko for SOL only. Validated values only; when every source fails the last snapshot (`one_sol_prices_v1`) is returned marked `stale`, never an invented number |
| `features/solana/sol-home.js` | `SOL.home` (P2): renders SOL + SPL cards into `#token-list` with the same CSS classes as `renderTokenCard` (cards carry `data-sol="1"`), selected-wallet row, wallet picker, token manager (add by mint), per-wallet cache `one_sol_home_cache_v1`. Everything from the network is written with `textContent`. Markup in `html-src/partials/solana/sol-home-overlays.html`, styles in `styles/features/solana/sol-home.css` |
| `features/solana/sol-family.js` | registers Solana in `ChainFamilies` unless switched off |

P1 notes: EVM groups imported from a phrase never stored the phrase (only the derived keys), so only EVM groups that kept per-wallet
phrases (groups made with Create) gain Solana wallets automatically; for a phrase-imported group the user imports the phrase
again and the Solana side is linked by group. Deleting a group in the picker also deletes its linked Solana group.

P1 screens: a key is saved for the family the user picks; a phrase (import or Create) saves the EVM group and a linked Solana group
as one action (Solana first, then EVM; either failing rolls back both). A phrase import larger than 200 indexes per phrase, 50 phrases
or 2000 Solana wallets saves the EVM side only and says so. There is no re-auth prompt before export because the EVM export has none
in this app: the gate is the unlocked app plus an in-page confirm sheet; secrets are copied, never shown. There is no wipe / forget-all
path in the app today, so none was hooked; if one is added it must call `SOL.store.wipe()`.

Hooks in existing files: the three EVM provider helpers refuse family chain ids; the storage guard knows Solana key
shapes and only lets `ncx4:` ciphertext into `one_sol_groups_v1`; `lock-security.js` and the app-open path load,
re-encrypt and clear the Solana store together with the EVM one.

P2 notes: the Solana pill is a row in the Home network picker (never in `getAllChains()`); `setActiveChain` accepts the Solana id only while the family is registered, otherwise a saved Solana pill falls back to All networks. `_loadTokensImpl` hands over to `SOL.home.load()` before its EVM wallet guard, and wipes the Solana cards when you leave (`#token-list` has `data-sol-family`). Selection is `one_sol_selected_v1` (Solana store), independent of the EVM wallet. Unknown tokens you hold are shown only when they have a known price or you added them by mint (anti airdrop spam); a note says how many are hidden. If one token program call fails the list says some tokens may be missing and the cache is not overwritten. Home Send shows "not available yet" on the Solana pill until P3; Receive opens the Solana Receive sheet; MANAGE opens the Solana token manager. The EVM token snapshot / restore / early render ignore Solana cards, so an EVM cache can never paint over the Solana list (and the reverse). Limits in P2: the Home token search box does not filter Solana cards; Swap / Bridge / Transfer Hub buttons are not yet guarded for the Solana pill (their EVM provider calls fail with "Not an EVM chain" rather than doing anything); price APIs and token metadata were only tested against mocks, never a live endpoint.

Hooks added in P2: `home-chain-bar-and-boot.js` (`setActiveChain`), `home-chain-picker-and-custom-chain.js` (Solana row, count, sub-label), `price-cache-rpc-fallback-and-token-loading-part3.js` (`_loadTokensImpl`), `portfolio-total-and-token-refresh-part1.js` (`silentPriceRefresh`), `home-wallet-guard.js` (Solana wallets count as a wallet; MANAGE), `receive-modal.js`, `token-chain-picker-and-send-selected-box-part2.js` (Send guard), `tokens/token-cache-storage.js`, `tokens/token-list-restore.js`, `tokens/early-token-render.js`.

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

Still open from P1/P2: the group picker's union list and the "not in this wallet" hints on the chain pill; guards for Swap / Bridge / Transfer Hub on the Solana pill; P3 send;
P4 swap (Jupiter); P5 bridge (LI.FI); P6 dApp browser; P7 WalletConnect; P8 polish. Nothing in P0 was tested against a
real Solana RPC node or on a device (the build sandbox cannot reach them).
