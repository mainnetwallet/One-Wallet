> **Amended.** Before using this brief read [`adding-a-chain.md`](adding-a-chain.md), section 7. Wallet-model rules decided later (phrase import adds EVM + Solana together, key import asks the chain family, All Networks includes Solana) override D2, D14 and parts of section 7.2/7.3 below.

# One Wallet — Solana Integration Report and Implementation Brief

Repo: `https://github.com/mainnetwallet/one-wallet` (branch `main`, analysed at commit `341b911`, app version 1.213)
Prepared: 2026-12-06

> **HOW TO USE THIS DOCUMENT (read first)**
>
> This file is a complete, self-contained brief. A fresh chat that receives it should start implementing
> immediately and **must not ask the user any questions**. Every open design question is already decided in
> section 4 ("Decisions"). Where something truly could not be verified offline, section 12 gives a default and a
> fallback. If you hit a situation that is not covered, pick the option that (a) does not change any existing
> EVM behaviour, (b) is smallest, (c) is reversible, state the assumption in the commit message, and continue.
>
> **Credentials.** The user supplies a GitHub token in the chat. Clone with it, then immediately reset the remote to
> the token-free URL (`git remote set-url origin https://github.com/mainnetwallet/one-wallet.git`). Never write the
> token to any file, log, commit, CHANGELOG, or this report. Push with the token only through a one-off URL or
> credential helper, and never leave it in `.git/config`. Work on a branch `feat/solana` (never force-push `main`).
>
> **Language.** All code, comments, commit messages, CHANGELOG and docs are in English (the repo already is).

---

## 1. What the app is

One Wallet is an **Android app (Java shell) around a WebView UI**. Everything a user sees and all wallet logic
(key handling, signing, RPC, swaps, bridges) lives in **plain browser JavaScript** under `frontend/`, loaded from
`file:///android_asset/index.html`. There is no bundler, no TypeScript, no npm build for the frontend.

| Layer | Location | Notes |
|---|---|---|
| Native shell | `app/src/main/java/com/one/wallet/` | `MainActivity` (main WebView, lock, notifications), `bridge/OneAndroidBridge.java` (JS interfaces `OneAndroid` / `OneBridge`: `httpGet`, `httpPost`, `keystoreWrap`, biometrics, clipboard, `web3Resolve/Reject`, tx modals), `browser/InAppBrowserActivity.java` (247 KB; tabs, dApp WebViews, EIP-1193 provider injected as a Java string, native tx-confirm UI), `service/OneForegroundService.java` |
| Web UI | `frontend/scripts/{core,shared,features}`, `frontend/styles`, `frontend/vendor` | ~600 files. Scripts share **one global scope** and run in the order of `<script>` tags |
| Markup | `html-src/index.src.html` + `html-src/partials/**` | `frontend/index.html` is **generated** (gitignored) by `tools/build_html.py`; Gradle runs it before every build |
| Vendor libs | `frontend/vendor/` | `ethers.umd.min.js` (v6, 505 KB), `qrcode.min.js`, `jsqr.min.js`, `walletconnect.min.js` (852 KB, WalletKit bundle), `lightweight-charts...js` |
| Tooling | `tools/check_assets.py`, `tools/build_html.py`, `tools/wc-selftest.js` | see section 9 |
| CI | `.github/workflows/build.yml` | runs `build_html.py --check`, `check_assets.py`, then Gradle build + signed release APK |

### Rules from `CONTRIBUTING.md` / `docs/architecture.md` that you MUST follow

1. Edit markup in `html-src/` only. Never commit `frontend/index.html`.
2. **Load order matters.** Every new `<script>`/`<link>` must be added to `html-src/index.src.html` (or the partial
   that owns that region) in the right position. Do not reorder existing tags. `check_assets.py` fails on a
   missing file, a file referenced twice, or an unreferenced file under `frontend/` (vendor files too).
3. New code goes in a topic folder: `frontend/scripts/features/<feature>/`, `frontend/styles/features/<feature>/`.
   Create a new topic folder when 3+ files belong together. **Solana code goes in `features/solana/`.**
4. Never commit keys, keystores, tokens, `.env`.
5. Wallet-logic / signing / key-handling changes must be described explicitly in the PR; keep them in clearly
   named files so they can be reviewed.
6. Update `CHANGELOG.md` (section `## [Unreleased]` → `### Added` / `### Changed` / `### Fixed`; entries are bold
   title + long explanatory sentence) for every user-visible change.
7. Cut files only at top-level statement boundaries; do not move code across files when splitting.
8. Run `python3 tools/build_html.py --check`, `python3 tools/check_assets.py` (also runs `node --check` on every
   non-vendor JS file) and `node tools/wc-selftest.js` before every commit.

---

## 2. Current state: there is NO Solana support

Everything is EVM (`ethers` v6). The only "Solana" strings in the repo are cosmetic or unrelated:

- `InAppBrowserActivity.chainLogoFromId()` maps hex `0x171` → `"solana"` (this is chain id 369 in hex, i.e. a
  stale/incorrect logo mapping, not Solana support).
- Symbol/ID lookup tables for prices and exchange (CEX) integrations: `SOL`/`solana` in `chart-candles-fetch-and-markers.js`,
  `chart-exchange-klines.js`, `app-open-and-chart-price-fetchers-part1.js` (`CG_TO_BINANCE`), exchange deposit/withdraw
  modals, `ui-hooks-and-helpers.js`. These only display SOL as a CEX coin; no on-chain Solana.
- `bridge-quote-fetch-and-token-button-part1.js` lists a Neon EVM proxy RPC (an EVM chain on Solana, irrelevant).
- `tools/wc-selftest.js` asserts that a WalletConnect proposal with a `solana` namespace is reported as
  `unsupportedNamespaces` (must be updated when WalletConnect Solana lands).

Useful reuse: the SOL price plumbing (`cgId: 'solana'`, Binance `SOLUSDT`, CoinGecko map) already exists.

---

## 3. Why Solana cannot just be "another chain" (coupling measured on this repo)

The code base assumes **EVM address + secp256k1 hex private key + numeric `chainId` + `ethers` provider** everywhere.

| Assumption | Measured footprint |
|---|---|
| `new ethers.Wallet(key)` to turn a stored key into an address/signer | **161 occurrences in 83 files** |
| `loadWalletGroups()` consumers iterating `group.keys[]` | **91 call sites** |
| `ethers.JsonRpcProvider` creation | 24 occurrences / 7 files (central one: `_makeProvider(rpc, chainId)` in `price-cache-rpc-fallback-and-token-loading-part1.js`) |
| `0x[0-9a-fA-F]{40}` address regexes | 50 occurrences / 23 files; `ethers.isAddress(` 56 occurrences / 30 files |
| `activeHomeChainId` (numeric, home chain pill) | 66 references / 23 files |
| `getAllChains()` (BUILTIN_CHAINS + custom) | 81 call sites |
| `TOKEN_CONFIG` / `DEFAULT_TOKENS` (token model with numeric `chainId`, `contract`, `cgId`) | 82 refs |
| dApp requests via `eth_*` methods only (`web3-handle-request.js`, 1,861 lines) | whole dApp stack |

**Consequence:** do not try to push Solana through those paths. Doing so would require touching hundreds of EVM call
sites and would risk regressions in the existing (large, working) EVM product. Solana must be a **parallel chain
family** with its own store, RPC client, signer and UI, plugged into the app at a small number of well-defined
hook points (section 7).

### Wallet data model today (important)

- Wallet groups are stored in `localStorage['one_wallet_groups']` as an AES-256-GCM encrypted array
  (`OneCrypto`, format `ncx4:<iv>.<ciphertext>`, PBKDF2 200k, secret = app lock master secret).
  Each group: `{ id:'wg-<ts>', name, keys:[ '0x<64hex>', ... ], mnemonics:[ ... ] (parallel array, may be empty),
  labels?:[...] (parallel), createdAt, source:'imported'|'created' }`.
- `OneCrypto` public API: `setSecret, clearSecret, hasSecret, encrypt(str), decrypt(str), encryptGroups, decryptGroups,
  setPlaintextCache, getPlaintextCache, clearPlaintextCache`. Keys exist in plaintext **only in memory after unlock**.
- Derivation today: EVM only, `ethers.HDNodeWallet.fromPhrase(phrase, null, "m/44'/60'/0'/0/<i>")`
  (`wallet-group-mnemonics-and-key-editing-part1.js` ~line 333–360, and `transfer/transfer-hub/phrase-to-keys-and-copy-helpers.js`).
- Unlock flow: `features/wallet/lock-security.js` calls `OneCrypto.setSecret(ms)` then `loadWalletGroupsAsync()`
  (lines ~207, ~369, ~396, ~601, ~698, and ~900); `app-open-and-chart-price-fetchers-part1.js:231` also calls it on open.
- A storage guard (`key-privacy/fresh-key-helpers-and-storage-guard.js`) wraps `Storage.prototype.setItem` and
  blocks values that look like a bare EVM key (`/^(0x)?[a-f0-9]{64}$/i`) or a bare mnemonic
  (`/^(\w+\s+){11,23}\w+$/`) except for whitelisted keys. A raw base58 Solana secret (87–88 chars) would **not** be
  caught by it, so Solana secrets must only ever be written as `ncx4:` ciphertext and the guard should be extended.

### Chain / token / RPC model today

- `BUILTIN_CHAINS` in `chain-config-and-rpc-fallback.js`: 10 EVM chains + "All Networks" (`chainId:null`), each
  `{id, chainId, emoji, name, nativeSym, color, logoURI, rpcs[]}`. Custom chains per wallet group in
  `one_custom_chains_<groupId>`. Active chain: `localStorage['one_active_chain']`, per-wallet
  `one_chain_wallet_<address>`.
- `_loadTokensImpl()` (home token list, `price-cache-rpc-fallback-and-token-loading-part3.js`) filters
  `TOKEN_CONFIG` by `activeHomeChainId`, renders cards with `renderTokenCard(t, price, change, balance, list, idx)`,
  fetches prices (`fetchAllPrices`, CoinGecko/DexScreener/CoinMarketCap/Binance) and balances through
  `_withRpcFallback(chainId, fn)` → `_makeProvider` → `ethers.JsonRpcProvider`.
- Custom RPC store: `one_custom_rpcs_v1` keyed by chainId (`shared/custom-rpc/custom-rpc-store.js`).
- Send: `send-state-and-chain-config.js` (`SEND_CHAIN_RPC`, `SEND_CHAIN_EXPLORER`, `sendSelectedChainId`,
  `ERC20_SEND_ABI`) + `send-flow-pickers-and-confirm-part2/3.js`, `send-token-sheet.js`, success overlay
  `send/send-success-overlay.js`.
- Receive: `receive-modal.js` (QR via `QRCode`, copy/share).
- Swap: `features/swap/swap-wallet-drawer/*` (25 files). Networks list `_nxsw_NETWORKS` (8 EVM chains), DEX routers,
  quote generation in `swap-live-prices-and-quote-generation.js` (90 KB), execution in `swap-run-swap.js`,
  confirm sheet `swap/swap-confirm-sheet.js`.
- Bridge: `features/bridge/*` with providers **LI.FI** (`li.quest/v1`), **Rubic**, **Rango** (`window._ONE_RANGO_KEY`),
  Socket; config in `bridge/providers/bridge-provider-config.js`; chain picker `bridge/pickers/*`;
  execution `bridge/execute/*`. `_brFetch()` already routes GET/POST through the native `OneBridge` HTTP stack
  (`window.nxBridgeGet`, `window.nxPost`, defined in `core/signed-request.js`).
- Transaction history: `saveTxToHistory(txData)` in `tx-history-store-and-status.js`, `getExplorerUrl(chainId, hash)`
  in `tx-history-render.js`.
- Network: all outbound HTTP can go through `OneBridge.httpGet/httpPost` (`checkedBridgeUrl`: https only, no private/loopback
  address, redirects re-validated). `network_security_config.xml` has `cleartextTrafficPermitted=false` everywhere and
  lists domains informationally; **no allowlist change is required** for Solana RPC hosts, but add the new domains to
  the file's comment groups for documentation consistency (RPC providers, DEX aggregators).

### dApp (in-app browser) model today

- `InAppBrowserActivity` injects a JS string defining `window.ethereum` (EIP-1193 + EIP-6963, `isMetaMask:true`),
  which calls `window.OneWeb3Bridge.handleRequest(bridgeToken, id, method, paramsJson)`.
  Java `dispatchWeb3Request` (≈ line 2700) validates the tab token/origin, assigns an internal id and forwards to the main
  WebView JS `window.oneHandleWeb3Request(reqId, method, paramsJson, originHost)`
  (`features/web3/web3-bridge/web3-handle-request.js`), which resolves/rejects via `OneAndroid.web3Resolve/web3Reject`.
- Confirmation UI is **native** (`showNativeTxConfirm`, `OneAndroid.showTxModal/showTxSheet`) so page JS cannot press
  Approve. Solana dApp signing must keep that property.
- Selected wallet/chain for the browser: `OneAndroid.getSelectedBrowserChainId()` (hex string),
  `getPersistedBrowserWallet()` / `web3SetSelectedWallet(address)` (EVM `0x…` addresses only today).

### WalletConnect model today

- `features/walletconnect/wc-engine.js` + `wc-ui.js` on top of `vendor/walletconnect.min.js`; only `eip155` is
  approved (`wcAnalyzeProposal`, `buildApprovedNamespaces`); `solana` is reported as unsupported.

---

## 4. Decisions (all pre-made — do not ask)

| # | Decision | Reason |
|---|---|---|
| D1 | Solana is a **separate chain family** implemented in `frontend/scripts/features/solana/` (+ `styles/features/solana/`), exposed as one global namespace `window.SOL`. EVM code paths are not rewritten. | 161 `ethers.Wallet` + 91 group call sites make a unified path unsafe |
| D2 | Solana wallets are stored in a **new encrypted store** `localStorage['one_sol_groups_v1']`, **not** inside `one_wallet_groups` / `group.keys`. Shape: `[{id:'sg-<ts>', name, keys:[ncx4(base58 64-byte secret)], mnemonics:[ncx4(phrase)|''], labels?:[...], source, createdAt, derivation:'bip44change'|'bip44'|'import'}]`. Encrypt every secret with `OneCrypto.encrypt` (same master secret, same lock). Keep a plaintext in-memory cache only after unlock. | Zero risk for EVM iterators; independent feature flag; same security model |
| D3 | Solana "chain id" used inside UI state = **`1151111081099710`** (LI.FI's id for Solana; fits in a JS safe integer). Constant `SOL.CHAIN_ID`. Descriptor `SOL.CHAIN = {id:'solana', chainId:1151111081099710, family:'svm', name:'Solana', nativeSym:'SOL', emoji:'◎', color:'#9945ff', decimals:9, caip2:'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', explorerTx:'https://solscan.io/tx/', explorerAddr:'https://solscan.io/account/'}`. **Solana is NOT added to `BUILTIN_CHAINS` or `getAllChains()`** (81 EVM iterators, including "All networks" balance loops, would break). It is added explicitly to the specific pickers listed in section 7. | Keeps numeric-id plumbing intact without EVM leaks |
| D4 | Hard guard: `_makeProvider()`, `_withRpcFallback()`, `_getProviderWithFallback()` throw a clear error when called with `SOL.CHAIN_ID` (never construct an `ethers.JsonRpcProvider` for Solana). | defence against accidental leaks |
| D5 | Libraries: vendor **`@solana/web3.js@1.99.0`** (MIT, last 1.x release, 2026-09-08) as `frontend/vendor/solana-web3.iife.min.js` (copy of `lib/index.iife.min.js`, 484 KB, global `solanaWeb3`). Reuse `ethers` for BIP-39 seed (`ethers.Mnemonic`) and HMAC-SHA512 (`ethers.computeHmac`). **No other new library.** A tiny in-repo base58 codec (with leading-zero handling) in `features/solana/sol-base58.js`. SPL Token / ATA / Token-2022 instructions are hand-built (small, fixed layouts) — do not vendor `@solana/spl-token`. Do **not** use web3.js 3.x / `@solana/kit` (different API). | no bundler; smallest audited surface |
| D6 | Key derivation: BIP-39 seed → **SLIP-0010 ed25519**, path `m/44'/501'/<i>'/0'` (Phantom/Solflare default, default) with alternative `m/44'/501'/<i>'` selectable at import ("Legacy / Sollet"). Verified recipe and test vectors in section 8. | matches wallets users already own |
| D7 | Import formats: 12/24-word phrase; base58 secret key (64 bytes = seed+pubkey, the Phantom/Solflare export format; also accept a 32-byte seed in base58); JSON byte array `[..64 numbers..]` (Solana CLI `id.json`). Address validation = base58 decodes to exactly 32 bytes (and for owner addresses, re-encodes identically). Never accept 0x-hex into the Solana store. | covers all common sources |
| D8 | RPC: JSON-RPC over HTTPS, sent through `OneBridge.httpPost` via `window.nxPost` when available (same pattern as `_brFetch`), fallback to `fetch`. Default endpoint list (rotating health index like `_withRpcFallback`): `https://api.mainnet-beta.solana.com`, `https://solana-rpc.publicnode.com`, `https://rpc.ankr.com/solana`. Users can add custom Solana RPCs through the existing custom-RPC drawer (store entry keyed by `1151111081099710`). Commitment `confirmed` for reads, `finalized` for "done" display. Throttle + retry on 429. | no API key required; resilient |
| D9 | Swap: **Jupiter Swap API v2** (`https://api.jup.ag/swap/v2`, `/order` + `/execute`; quotes work keyless at ~0.5 req/s; optional user API key header `x-api-key`). Fallback: Swap API v1 (`/swap/v1/quote` + `/swap/v1/swap`, host `lite-api.jup.ag`). See section 12 (verify at build time). | current official aggregator |
| D10 | Bridge: **LI.FI only** in phase 1 (Solana chain id `1151111081099710`, native SOL address `11111111111111111111111111111111`, wSOL `So11111111111111111111111111111111111111112`; LI.FI lists Mayan/Allbridge/Jupiter for Solana). Rubic/Rango/Socket for Solana are a later phase. | LI.FI is already the default provider in the app |
| D11 | dApp support: Wallet Standard + a Phantom-compatible `window.solana` (subset) injected by `InAppBrowserActivity` next to `window.ethereum`; requests use the same `OneWeb3Bridge.handleRequest` channel with method names prefixed `sol_` and are handled by a new `window.oneHandleSolanaRequest`. Native confirm UI is reused. | same security model as EVM |
| D12 | WalletConnect: add the `solana` namespace (chain `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`, methods `solana_signTransaction`, `solana_signMessage`, optionally `solana_signAndSendTransaction`, `solana_signAllTransactions`). | standard |
| D13 | **Out of scope for v1** (must not break, must simply not offer Solana): Transfer Hub (batch / multi-key / W2W / NFT / approvals / withdraw manager), EIP-7702 delegation, Base swap bot, CEX exchange engine, smart-wallet batch, bundler/userop. They get guards so a Solana wallet/chain can never reach them. A later optional phase 9 adds Solana multi-wallet SOL/SPL distribute/collect + balance check because this app is multi-wallet-centric. | EVM-specific features |
| D14 | "All networks" home view stays EVM-only in v1; Solana is its own chain-pill option. | avoids mixing totals/cards across families |
| D15 | Feature flag: `localStorage['one_solana_enabled']` default **on**. If off, no Solana UI is rendered and no Solana script does work at load. Every Solana script must be a no-op without Solana wallets. | safe rollout |
| D16 | Branching/PR: one PR per phase from `feat/solana` is ideal; at minimum one commit per phase with Conventional-Commit style messages used in this repo (`feat(solana): …`, `fix(solana): …`). | matches history style |

---

## 5. Target architecture — new files

Create these (names are binding so that a later session can find them; split a file only at top-level statement
boundaries if it grows past ~600 lines; every file must be referenced from `html-src/` exactly once):

```
frontend/vendor/solana-web3.iife.min.js              # copy of @solana/web3.js@1.99.0 lib/index.iife.min.js (global: solanaWeb3)
frontend/scripts/features/solana/
  sol-core.js              # window.SOL: constants, CHAIN descriptor, feature flag, tiny event bus, formatters (lamports<->SOL)
  sol-base58.js            # SOL.b58.encode/decode (leading zeros handled), SOL.isAddress(), SOL.parseSecret()
  sol-derive.js            # BIP-39 seed -> SLIP-0010 ed25519 -> Keypair (section 8)
  sol-store.js             # encrypted wallet-group store one_sol_groups_v1, selection, plaintext cache, lock hooks
  sol-rpc.js               # JSON-RPC client with fallback list, health index, 429 retry, custom RPC merge
  sol-tokens.js            # default token list, SPL account fetch (Token + Token-2022), metadata, mint decimals cache
  sol-prices.js            # SOL price (reuse existing price cache) + SPL prices (Jupiter / DexScreener), cache
  sol-tx.js                # build/sign/send/confirm: SOL transfer, SPL TransferChecked, ATA create, priority fee
  sol-home.js              # Home token list for the Solana chain pill (cards, totals), refresh, restore
  sol-wallets-ui.js        # import/create overlays, group list/detail, wallet drawer, copy/export, rename
  sol-receive.js           # Receive sheet for Solana (address, QR, copy/share)
  sol-send.js              # Send flow for Solana (reuses send overlay look; own state)
  sol-swap.js              # Jupiter quote/order/execute + hook into swap page when network = Solana
  sol-bridge.js            # LI.FI Solana quotes/execution + hook into bridge page
  sol-dapp.js              # window.oneHandleSolanaRequest (sol_connect, sol_signMessage, sol_signTransaction, ...)
  sol-walletconnect.js     # solana namespace glue for wc-engine
frontend/styles/features/solana/sol-wallets.css, sol-home-send.css
html-src/partials/solana/    # sol-import-overlay.html, sol-create-overlay.html, sol-send-overlay.html, sol-receive-overlay.html, sol-wallet-drawer.html
tools/sol-selftest.js        # offline node tests (section 9)
docs/solana.md               # user/dev doc; link it from README.md "Docs" and docs/architecture.md
```

Load position (important): the hook branches in existing files only call `window.SOL` at run time (always guarded
with `window.SOL && ...`), so exact position is not critical for them, but each new file must still be placed
deliberately in `html-src/index.src.html`:

1. `vendor/solana-web3.iife.min.js` right after `vendor/ethers.umd.min.js` (line ~50).
2. The non-UI core (`sol-core`, `sol-base58`, `sol-derive`, `sol-rpc`, `sol-store`, `sol-tokens`, `sol-prices`, `sol-tx`)
   right after `features/wallet/app-main/one-crypto.js` (line ~284), because `sol-store.js` needs `OneCrypto` and
   nothing in the core may run before `ethers` and `solanaWeb3` exist.
3. UI/feature files (`sol-wallets-ui`, `sol-home`, `sol-receive`, `sol-send`, `sol-swap`, `sol-bridge`) after the
   last EVM file they extend (for example `sol-home.js` after `price-cache-rpc-fallback-and-token-loading-part3.js`,
   `sol-swap.js` after `swap-window-exports-and-init.js`, `sol-bridge.js` after the bridge scripts).
4. `sol-dapp.js` and `sol-walletconnect.js` after `features/web3/web3-bridge/*` and `features/walletconnect/*`.

Because all scripts share one global scope, keep every new file inside an IIFE that only assigns to `window.SOL`
(no new top-level `const`/`let`), and always run `check_assets.py` after edits.

## 6. `window.SOL` contract (so every phase plugs into the same API)

```js
SOL.CHAIN_ID  = 1151111081099710;           SOL.CHAIN = {...}   // see D3
SOL.enabled() -> bool                        // D15
SOL.b58.encode(u8)->str, SOL.b58.decode(str)->u8
SOL.isAddress(str)->bool                     // base58 -> exactly 32 bytes
SOL.parseSecret(str)->Keypair|null           // base58 64B / base58 32B seed / JSON [64 numbers]
SOL.derive.fromPhrase(phrase, index, scheme) // scheme: 'bip44change' (default) | 'bip44'
SOL.store.load() / save(groups) / getGroups() / getSelected() / setSelected(groupId, walletIdx)
SOL.store.keypairFor(address) -> Keypair|null   // used by send/swap/bridge/dApp; null when locked
SOL.rpc.call(method, params, {commitment}) -> Promise<result>   // fallback + retry
SOL.rpc.getBalance(addr), getTokenAccounts(addr), getLatestBlockhash(), sendRaw(b64), getStatuses([sig])
SOL.tokens.list(addr) -> [{mint, symbol, name, decimals, amountRaw, ui, program, logo, priceUsd}]
SOL.tx.sendSol({from, to, lamports, onStatus}) / sendSpl({from, to, mint, amountRaw, decimals, program, onStatus})
SOL.tx.signAndSend(base64Tx, keypair) / SOL.tx.confirm(sig, lastValidBlockHeight)
SOL.history.add({sig, kind, from, to, amount, symbol})   // wraps saveTxToHistory
```

All functions that need a secret must go through `SOL.store.keypairFor()`; **no other file touches secrets.**

---

## 7. Hook points into the existing code (exact places to touch)

Everything not listed here must stay untouched. Read each listed file around the named function before editing.

### 7.1 Foundations
| File | Change |
|---|---|
| `html-src/index.src.html` | add vendor + new scripts/styles (positions as in section 5); add new partial includes (`<!--@include partials/solana/...-->`) next to the existing wallet overlays (`wallet-group-import-create` region, line ~266) |
| `price-cache-rpc-fallback-and-token-loading-part1.js` | in `_makeProvider`, `_withRpcFallback`, `_getProviderWithFallback`: `if (Number(chainId) === 1151111081099710) throw new Error('Solana is not an EVM chain')` (D4) |
| `key-privacy/fresh-key-helpers-and-storage-guard.js` | extend `looksLikePrivateKey` check with `/^[1-9A-HJ-NP-Za-km-z]{86,90}$/` (base58 64-byte secret) and allow `one_sol_groups_v1` values that start with `ncx4:` or are JSON arrays of `ncx4:` strings |
| `features/wallet/lock-security.js` | after each `loadWalletGroupsAsync()` / `OneCrypto.setSecret(...)` unlock path (lines ~202, ~369, ~396, ~601, ~698, ~900) also call `SOL.store.loadAsync && SOL.store.loadAsync()`; on lock / clear-secret paths call `SOL.store.clearCache()`. When the master secret changes (re-encrypt migration ~line 207) re-save the Solana store with the new secret |
| `features/wallet/home-wallet-guard.js` | currently watches `one_wallet_groups`; treat "has Solana wallets" as a wallet-present state when the active home chain is Solana |
| `features/wallet/app-main/wallet-group-selection-and-storage.js` | **do not modify**; Solana has its own store |

### 7.2 Create / import / manage wallets
| File | Change |
|---|---|
| `html-src/partials/wallet-group-import-create/wg-import-overlay.html` | add a "Solana wallets" row beside the existing "Import" (`openWgKeyInputUI()`) and "Create" (`openWgCreateUI()`) rows that opens the new Solana overlays; show Solana group/wallet counts in the stats block (`wg-stat-groups`, `wg-stat-wallets` are EVM only — add separate Solana counts) |
| new `sol-wallets-ui.js` + partials | Import: phrase tab (derivation selector + "addresses to derive" count + start index, like the existing deriv path field) and secret-key tab (multi-line, one per line, accepts base58 / JSON array); live validation summary like `wg-key-summary`; group name uniqueness check like `_doSaveWalletGroup`. Create: generate N wallets from fresh 12-word phrases (`ethers.Mnemonic.fromEntropy(crypto.getRandomValues(new Uint8Array(16)))`), step-2 list with copy-all-phrases like `wgCopyAllMnemonics`. Rename wallets (labels), delete group, export phrase/secret behind the existing re-auth/lock confirmation used by EVM export flows |
| `copy-all-addresses.js`, `connected-wallets-drawer.js`, `addr-list-modal-and-cw-key-selection.js` | only if the active home chain is Solana: show Solana addresses (small branch at the top of each entry function that delegates to `SOL.ui.*`) |

### 7.3 Home (balances, token list, chain pill)
| File | Change |
|---|---|
| `home-chain-picker-and-custom-chain.js` (HCP picker) | add one "Solana ◎" row (after the built-ins, before custom chains); selecting it calls `setActiveChain(SOL.CHAIN_ID)` |
| `home-chain-bar-and-boot.js` → `setActiveChain(chainId)` | `const chain = getAllChains().find(...) \|\| BUILTIN_CHAINS[0]` falls back to "All networks" for an unknown id → add `chainId === SOL.CHAIN_ID ? SOL.CHAIN : ...`; also `_applyBootChain()` must restore a saved Solana chain; `_swSyncChainBar` same treatment |
| `price-cache-rpc-fallback-and-token-loading-part3.js` → `_loadTokensImpl()` | first lines after the session increment: `if (window.SOL && activeHomeChainId === SOL.CHAIN_ID) return SOL.home.load(_mySession);` (`SOL.home` renders into `#token-list` using the same CSS classes as `renderTokenCard` so the UI looks identical; it must also set `_portfolioTotalUsd` and call `updatePortfolioTotal()`) |
| `portfolio-total-and-token-refresh-part1.js`, `pull-to-refresh-init.js`, `silentPriceRefresh` | when Solana is the active chain, refresh = `SOL.home.refresh()` |
| `tokens/token-cache-storage.js`, `tokens/early-token-render.js`, `one_token_cache` | `setActiveChain` clears `one_token_cache` on switch; make sure early-render/restore never paints EVM cards while Solana is active (check `list.dataset.nxWallet`) |
| `token-manager*.js`, `add-token-by-contract*.js` | "add token" for Solana = paste a mint address → `SOL.tokens.addMint(mint)`; hide EVM contract lookup when Solana is active |
| `receive-modal.js` | when Solana is active call `SOL.receive.open()` instead (own overlay, same markup classes) |

### 7.4 Send
Add `SOL.send` as its own flow (clone the look of the send overlay, own state; do **not** reuse `sendSelectedChainId`
/ `ERC20_SEND_ABI`). Entry: the Home "Send" button handler branches on `activeHomeChainId === SOL.CHAIN_ID`
(find it in `send-flow-pickers-and-confirm-part2.js` / `send-token-sheet.js`). Address input validation uses
`SOL.isAddress`; QR scan (`features/scan/qr-scanner.js`) result routing must call `SOL.send.openWithAddress`. Success
screen: reuse `send/send-success-overlay.js` (it takes hash + explorer URL; pass a Solscan URL).
`features/scan/qr-classify.js` (pure function, node-testable): add `{type:'address', family:'svm', address, amount?,
token?}` for a bare base58 32-byte string and for Solana Pay URIs `solana:<recipient>?amount=&spl-token=&label=&message=&memo=`;
EVM results unchanged; an ambiguous string is Solana only if it base58-decodes to 32 bytes.

### 7.5 Swap
`swap-networks-tokens-and-dex-routers.js`: extend `_nxsw_NETWORKS` with `{id:'solana', name:'Solana', emoji:'◎',
chainId:1151111081099710, family:'svm', logoURI: <trustwallet solana logo>}`. In `swap-chain-picker.js`,
`swap-get-tokens-and-set-chain.js`, `swap-run-swap.js`, `swap-live-prices-and-quote-generation.js`,
`swap-confirm-and-execute.js`: wherever the selected network is used to build an EVM quote or signer, add an early
branch `if (net.family === 'svm') return SOL.swap.<fn>(...)`. `SOL.swap` implements token list (SOL + user tokens + Jupiter
verified), quote (`/order` without taker for price preview), confirm sheet data (reuse `swap-confirm-sheet.js` API),
execute (`/order` with taker → sign → `/execute`), balance refresh, history entry, success overlay (`swap-success-overlay.js`).
Same-network only in the swap page (cross-chain stays in Bridge).

### 7.6 Bridge
`bridge/providers/bridge-provider-config.js` (LI.FI base `https://li.quest/v1`), `bridge-fetch-rubic.js`,
`bridge-fetch-rango-and-socket.js` (leave as is; for Solana routes hide providers other than LI.FI in phase 1),
`bridge/pickers/bridge-chain-picker.js`, `bridge-chain-token-pickers-and-history-part3.js` (chain list built from
LI.FI `/chains` — request `chainTypes=EVM,SVM` or append a static Solana entry; the emoji map there already has a
`solana` → ◎ branch at line ~204), `bridge/routes/*` (route fetch/render/select), `bridge/execute/bridge-wallet-panel-and-execute-part1/2.js`,
`bridge-exec-button.js`, `bridge-confirm-modal.js`, `bridge-success-overlay.js`, `bridge/history/*`.
Rules: native SOL token address for LI.FI = `11111111111111111111111111111111`; when `fromChain` is Solana the
quote's `transactionRequest.data` is a **base64 serialized Solana transaction** → `SOL.tx.signAndSend`; when
`toChain` is Solana the destination address must be a Solana address (`SOL.isAddress`) and the recipient field
must accept it (and must still require `0x` EVM addresses for EVM destinations — the code currently validates with
`ethers.isAddress`); status polling uses LI.FI `/status` with `fromChain`/`toChain`/`bridge`/`txHash` and a Solscan
explorer link. Source/destination wallet selection must pick from the Solana store for Solana legs (the bridge wallet
panel currently lists EVM groups only).

### 7.7 History, notifications, explorer
`tx-history-store-and-status.js` (`saveTxToHistory`, explorer base map at ~lines 56–90) and `tx-history-render.js`
(`getExplorerUrl(chainId, hash)` ~line 51): add a Solana branch → `https://solscan.io/tx/<sig>`; entries use
`chainId: SOL.CHAIN_ID`, `hash: signature`. Background notification text unchanged.

### 7.8 dApp browser (native + JS)
| File | Change |
|---|---|
| `InAppBrowserActivity.java` (provider JS string around lines 490–600 and `dispatchWeb3Request` ~2700) | inject a second provider script: **Wallet Standard** registration (`wallet-standard:register-wallet` event + `wallet-standard:app-ready`) and `window.solana` / `window.phantom.solana` (Phantom-compatible subset: `isPhantom:false, isOneWallet:true, connect({onlyIfTrusted}), disconnect, signMessage, signTransaction, signAllTransactions, signAndSendTransaction, publicKey, isConnected, on/off/removeListener`). Requests call the existing `OneWeb3Bridge.handleRequest(token, id, 'sol_<method>', paramsJson)` with `Uint8Array`/tx bytes passed as base64. Do NOT break the existing `window.ethereum` injection or EIP-6963 announce. Keep per-tab token validation as is |
| `InAppBrowserActivity.java` `dispatchWeb3Request` / native confirm (`showNativeTxConfirm`, `OneAndroid.showTxModal/showTxSheet`) | route methods starting with `sol_` to JS `window.oneHandleSolanaRequest(reqId, method, paramsJson, originHost)`; native confirm text for Solana: origin host, wallet address (short), action label ("Sign message" / "Sign transaction" / "Send transaction"), and for transactions a human summary produced by JS (programs involved, SOL transfer amounts, token transfers decoded where possible, plus a warning "Unrecognised instructions" when a program is not in the known set) |
| `InAppBrowserActivity.java` | `chainLogoFromId` bug: `m.put("0x171","solana")` is wrong (0x171 = 369). Remove it; add Solana logo handling via a separate path (family svm) |
| `OneAndroidBridge.java` | add `web3SetSelectedSolWallet(String address)` / `getPersistedSolBrowserWallet()` mirroring `web3SetSelectedWallet` / `getPersistedBrowserWallet` (SharedPreferences) so the connected Solana account survives navigation |
| browser chain picker UI (`activity_inapp_browser.xml`, `NativeChainAdapter`) | add a "Solana" entry that switches the tab's active family; EVM `selectedChainId` stays untouched; dApps get both providers simultaneously, the wallet picker (`web3OpenWalletDrawer` / `browser-wallet-drawer.js`) shows Solana wallets when the dApp calls `sol_connect` |
| `features/web3/web3-bridge/web3-handle-request.js` | **no change**; Solana requests go to the new `sol-dapp.js` |

`sol-dapp.js` method set: `sol_connect` (open Solana wallet picker, resolve `{publicKey}`), `sol_disconnect`,
`sol_signMessage` (UTF-8/bytes → detached ed25519 signature, show decoded text in the confirm), `sol_signTransaction`,
`sol_signAllTransactions`, `sol_signAndSendTransaction` (sign → `sendRaw` with `skipPreflight:false` → return
signature). Accept legacy `Transaction` and `VersionedTransaction` bytes; **never sign without showing the native confirm**;
simulate first with `simulateTransaction` (`sigVerify:false, replaceRecentBlockhash:true`) and surface failure in
the confirm text; reject if the fee payer is not the connected account when the dApp expects it to be.

### 7.9 WalletConnect
`features/walletconnect/wc-engine.js`: `wcAnalyzeProposal` currently skips every namespace whose key's prefix is not
`eip155` (line ~267) and reports it unsupported; approving builds only `eip155` (lines ~295–305). Add a parallel
`solana` branch: supported chain `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`, accounts `solana:<chain>:<address>`,
methods `solana_signTransaction`, `solana_signMessage` (+ optionally `solana_signAndSendTransaction`,
`solana_signAllTransactions`), no events. Route session requests whose chain starts with `solana:` to `sol-dapp.js`
(`SOL.dapp.handle(method, params, origin)`), reusing the same native confirm. Update `tools/wc-selftest.js`: the
assertion `eq(info.unsupportedNamespaces, ['solana'])` must change (a proposal with only `solana` becomes
supported) and add a Solana-namespace test.

### 7.10 Settings / RPC
`shared/custom-rpc/custom-rpc-store.js` + `custom-rpc-drawer.js`: store key `one_custom_rpcs_v1` is `{ [chainId]: {rpcs, defaultRpc} }`; use key `1151111081099710` for Solana RPCs and add a Solana row to the drawer. `SOL.rpc` reads from it first, then falls back to the built-in list.

---

## 8. Derivation recipe (VERIFIED in this analysis) and test vectors

Verified by running `ethers@6` (the repo's `vendor/ethers.umd.min.js`) together with
`@solana/web3.js@1.99.0` `lib/index.iife.min.js` in Node 22. This exact code reproduces the well-known test
vectors:

```js
// seed from phrase (ethers v6)
const seedHex = ethers.Mnemonic.fromPhrase(phrase).computeSeed();            // 0x… (64 bytes)
const hmac = (key, data) => ethers.getBytes(ethers.computeHmac('sha512', key, data));
function slip10Ed25519(seedHex, path /* e.g. [44,501,0,0] all hardened */) {
  const I = hmac(ethers.toUtf8Bytes('ed25519 seed'), seedHex);
  let k = I.slice(0, 32), c = I.slice(32);
  for (const i of path) {
    const idx = (i | 0x80000000) >>> 0;
    const d = new Uint8Array(37); d[0] = 0; d.set(k, 1);
    d[33] = idx >>> 24 & 255; d[34] = idx >>> 16 & 255; d[35] = idx >>> 8 & 255; d[36] = idx & 255;
    const J = hmac(c, d); k = J.slice(0, 32); c = J.slice(32);
  }
  return k;                                                                    // 32-byte ed25519 seed
}
const kp = solanaWeb3.Keypair.fromSeed(slip10Ed25519(seedHex, [44, 501, index, 0]));
```

All path levels are hardened (ed25519 SLIP-0010 only supports hardened derivation). Scheme `bip44change` =
`[44,501,i,0]` (default), scheme `bip44` (legacy) = `[44,501,i]`.

**Test vectors** (phrase = `abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about`):

| Case | Expected |
|---|---|
| `[44,501,0,0]` address | `HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk` |
| `[44,501,1,0]` address | `Hh8QwFUA6MtVu1qAoq12ucvFHNwCcVTV7hpWjeY1Hztb` |
| `[44,501,2,0]` address | `7WktogJEd2wQ9eH2oWusmcoFTgeYi6rS632UviTBJ2jm` |
| `[44,501,0]` (legacy) address | `GjJyeC1r2RgkuoCWMyPYkCWSGSGLcz266EaAkLA27AhL` |
| base58 64-byte secret of account 0 (`kp.secretKey`) | `27npWoNE4HfmLeQo1TyWcW7NEA28qnsnDK7kcttDQEWrCWnro83HMJ97rMmpvYYZRwDAvG4KRuB7hTBacvwD7bgi` (must import to the same address) |
| base58 of 32 zero bytes | `11111111111111111111111111111111` (System Program; tests leading-zero handling) |
| USDC ATA (classic Token program) of account 0 (mint `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`) | `5N3f1tj9v1vc5TUZ8S7mCAnVmjVKrfnzXWhxLaxyZAgt` (regression vector) |
| sign + `Transaction.verifySignatures()` for a 1000-lamport transfer with a fixed blockhash | `true`, serialized size 215 bytes |

`HAgk14…` (path `m/44'/501'/0'/0'`) and `GjJyeC…` (path `m/44'/501'/0'`) are the widely published addresses for this phrase and
confirm the recipe; the other rows are regression vectors computed with the same recipe and libraries.
(The `abandon … about` phrase is a public test phrase — never fund it.)

Program / address constants (verify on-chain with `getAccountInfo` in a mocked test only for layout, not network):
System `11111111111111111111111111111111`; Token `TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`;
Token-2022 `TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`; Associated Token `ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL`;
ComputeBudget `ComputeBudget111111111111111111111111111111`; Memo `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`;
wSOL `So11111111111111111111111111111111111111112`; USDC `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`;
USDT `Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB`; JUP `JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN`;
BONK `DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263`. Ship these as the default token list; decimals are read from
chain (`getTokenSupply`/mint account) and cached, never hard-coded blindly.

SPL transfer details: instruction `TransferChecked` (token instruction index 12; data = `[12, amount u64 LE (8 bytes), decimals u8]`;
accounts: source ATA (writable), mint, destination ATA (writable), owner (signer)). Destination ATA is created
first with the **idempotent** ATA instruction (`data = [1]`; accounts: payer signer-writable, ata writable, owner,
mint, System, token program) when `getAccountInfo(destATA)` is null. Token-2022 uses the same instruction layout
with program id Token-2022; mints with the transfer-fee / transfer-hook / non-transferable extensions must be
**blocked with a clear message** in v1. Native SOL: `SystemProgram.transfer`. Always add
`ComputeBudgetProgram.setComputeUnitLimit` (simulate to size it, +10%) and `setComputeUnitPrice` (median of
`getRecentPrioritizationFees` clamped to a user setting: Normal/Fast/Turbo; default Normal). Warn when sending the
last SOL: keep the rent-exempt minimum (`getMinimumBalanceForRentExemption(0)` = 890880 lamports) + fee in the
wallet, and when the destination is an unfunded system account and the amount is below its rent-exempt minimum.
Blockhash: `getLatestBlockhash('confirmed')`; resend the same signed transaction every ~2 s until
`lastValidBlockHeight` passes, polling `getSignatureStatuses` (`searchTransactionHistory:false`).

---

## 9. Tooling, checks, tests, CI

- `python3 tools/build_html.py --check` and `python3 tools/check_assets.py` must pass (they already run in CI).
  `check_assets.py` requires the new vendor file to be referenced exactly once and every new non-vendor JS to pass `node --check`.
- Add **`tools/sol-selftest.js`** (same style as `tools/wc-selftest.js`: loads the vendor files and the new scripts
  in a stubbed global context, no network, no DOM) covering: base58 round-trips and the zero-bytes vector; secret
  parsing (base58-64, base58-32, JSON array, invalid inputs); derivation vectors from section 8 (both schemes); address
  validation (valid, 31/33-byte, wrong alphabet, EVM `0x` rejected); `qr-classify.js` Solana cases (bare address, Solana
  Pay URI with `amount`/`spl-token`, existing EVM cases unchanged); transaction builders (SOL transfer, SPL TransferChecked
  bytes, ATA idempotent instruction, compute-budget instructions) serialized and re-parsed, signatures verified;
  RPC client against a mocked `fetch` (fallback to second endpoint on error/429, health index); Jupiter/LI.FI response
  parsing against recorded sample JSON fixtures stored in `tools/fixtures/`; store encryption round-trip with a
  stub `OneCrypto` plus the "locked → returns null, never plaintext" behaviour.
- Extend CI (`.github/workflows/build.yml`): add steps `node tools/wc-selftest.js` (if not present) and
  `node tools/sol-selftest.js` after `check_assets.py`. Do not change signing/release steps.
- **The build sandbox cannot reach Solana RPC / Jupiter / LI.FI** (its network allowlist covers only GitHub, npm, PyPI,
  Ubuntu, crates). Do not block on live calls: implement against documented request/response shapes, verify with
  mocks and fixtures, and state in the final summary which flows need an on-device test by the user.
- Gradle/Android build is not required to validate frontend-only phases; if a JDK/Android SDK is unavailable, validate Java
  edits by careful review and `javac`-level syntax checking where possible, and keep Java changes minimal and isolated
  (new methods, new injected string constant) so the risk is small.

---

## 10. Phased implementation plan (do in order; each phase ends green and committed)

**P0 — Foundations.** Vendor `solana-web3.iife.min.js` (npm pack `@solana/web3.js@1.99.0`, copy `lib/index.iife.min.js`; keep
the license header; record version in `docs/solana.md`). Create `sol-core`, `sol-base58`, `sol-derive`, `sol-rpc`,
`sol-store` (+ lock hooks), D4 guards, storage-guard extension, scripts wired in `index.src.html`, `tools/sol-selftest.js`
with the section 8 vectors, CI step. *Accept:* checks pass; vectors pass; no UI change; EVM behaviour identical
(no new global errors on boot — grep console logs for `SOL`).

**P1 — Wallets UI.** Import (phrase / secret key) and Create, group list/detail, rename, delete, export behind re-auth,
copy addresses, counts in the import overlay, Receive sheet with QR (use the existing `QRCode` lib; encode the bare
address). *Accept:* a group imported from the test phrase shows `HAgk14…` first; secrets are only ever stored as
`ncx4:`; lock/unlock reloads them; wipe/"forget wallets" paths also remove `one_sol_groups_v1`
(search for the existing wipe/reset logic and mirror it).

**P2 — Home.** Chain-pill entry, `setActiveChain` fix, `_loadTokensImpl` branch, SOL + SPL balances
(`getBalance`, `getTokenAccountsByOwner` with `jsonParsed` for both token programs), prices, total, pull-to-refresh,
restore-from-cache, add-token-by-mint, hide zero-balance toggle if the EVM list has one, wallet selector for Solana.
*Accept:* with mocked RPC the list renders SOL + USDC with USD values; switching back to an EVM chain restores the
EVM list untouched.

**P3 — Send.** `SOL.send` flow (SOL + SPL, ATA auto-create notice "+0.00204 SOL rent for recipient token account"),
fee tiers, max button honouring rent, confirm sheet, QR scan, address book/"my wallets" picker (Solana groups),
success overlay + history + notification. *Accept:* unit tests build/sign/verify; UI path works on mocked RPC.

**P4 — Swap (Jupiter).** Section 7.5. *Accept:* quote preview, confirm sheet, execute path with fixtures; slippage +
priority fee settings reuse the swap settings UI where possible.

**P5 — Bridge (LI.FI).** Section 7.6. *Accept:* Solana appears in both chain pickers; quote parsing from fixtures; a
`transactionRequest.data` base64 round-trip signs correctly; destination validation per family.

**P6 — dApp browser.** Section 7.8 (Java + JS). *Accept:* a test page can detect Wallet Standard + `window.solana`,
`connect()` shows the native wallet picker, `signMessage` shows the native confirm and returns a valid detached
signature (verify in a node test), `signTransaction` returns a correctly signed tx; EVM provider still works.

**P7 — WalletConnect Solana.** Section 7.9, with updated `wc-selftest.js`.

**P8 — Polish & docs.** Explorer links, history filters by family, error strings, empty states, dark/light styles
(`styles/base/light-mode-theme-overrides.css` must cover new classes), accessibility labels, `docs/solana.md`,
README layout block + Docs link, `docs/architecture.md` ("Where things live" table row for Solana), `CHANGELOG.md`
entries (one per user-visible feature, in the repo's bold-title style), version untouched (CI sets it).

**P9 (optional, only after P0–P8 are merged) — Multi-wallet tools for Solana.** Because the app is built around
many-wallet operations, add Solana versions of: multi-wallet balance check, distribute SOL/SPL to many wallets,
collect (sweep) to one wallet (batch several transfers per transaction within the 1232-byte limit; one
transaction per sender), "phrase → keys" and "key → address" converters. Put them under
`features/solana/tools/` and add a "Solana" switch to the Transfer Hub dashboard only where the EVM section stays
untouched.

---

## 11. Security requirements (review checklist for every phase)

1. Secrets exist only (a) as `ncx4:` ciphertext in `one_sol_groups_v1`, (b) in the in-memory plaintext cache after
   unlock, (c) transiently inside a signing function. Zero-fill `Uint8Array`s you own after signing where practical.
   Never log secrets/phrases/signed payloads; never put them in `data-*` attributes, toasts, history, notifications, or
   error messages. Export/reveal flows must reuse the existing auth/re-lock UX and auto-hide timers
   (`key-privacy/key-autohide-and-actual-keys.js`).
2. `SOL.store.keypairFor()` returns `null` while locked or when decryption fails; signing code must handle `null` by
   asking the user to unlock — it must never fall back to prompting for a plaintext key.
3. dApp requests: reuse the per-tab bridge token model; confirm UI is native; origin shown; request rate-limited
   (one confirmation at a time, queue like the EVM flow's `setTxQueueCount`); reject requests from iframes/stale
   documents exactly like `dispatchWeb3Request`. Simulate before sending; show decoded instructions; flag unknown
   programs; block signing transactions whose fee payer is not the selected account unless the dApp is explicitly
   partially signing (then show a warning).
4. Never trust API responses blindly: validate base64 length, deserialize and **inspect** transactions returned by
   Jupiter / LI.FI before signing (fee payer = user, no unexpected SOL/SPL transfers out of the user's wallet beyond the
   quoted input amount, program ids within an allow-list: System, Token, Token-2022, ATA, ComputeBudget, Memo, Jupiter
   programs, plus the bridge program ids reported in the quote). Abort with a clear error otherwise.
5. HTML safety: all dApp/API-supplied strings (token names, symbols, site titles, memo) go through `oneSanitize` /
   the image-URL allow-list in `core/sanitize-and-fetch.js` before any `innerHTML` use (the repo already had an XSS
   incident through custom chain metadata; see `_sanitizeCustomChain`). Prefer `textContent`.
6. Network: HTTPS only; use the native `OneBridge` HTTP path where available (no CORS issues, private-IP blocking
   already enforced there). Do not add API keys to source; optional user-supplied keys are stored like other
   integrator settings and never logged.
7. Do not widen WebView permissions (`setAllowUniversalAccessFromFileURLs` etc. exist already; do not rely on them
   for new code) and do not add Android permissions.
8. Tests must not contain real funded keys. The `abandon … about` phrase is for tests only.

---

## 12. Verify-at-build-time items (defaults are decided; verify if network access exists, otherwise use the default)

| Item | Default to implement | If docs disagree / unreachable |
|---|---|---|
| Jupiter Swap API | **v2** at `https://api.jup.ag/swap/v2`: `GET /order?inputMint&outputMint&amount&taker` returns the quote and a base64 `transaction` + `requestId`; sign it; `POST /execute` with `{signedTransaction, requestId}`. Keyless works at ~0.5 req/s; optional `x-api-key`. Docs: `developers.jup.ag/docs/swap`. (Analysis on 2026-12-06 found V1 `/swap/v1/quote` + `/swap/v1/swap` still documented but being migrated to v2.) | implement a small adapter (`SOL.swap.provider = 'v2'|'v1'`) and keep v1 as fallback via `https://lite-api.jup.ag/swap/v1` |
| LI.FI Solana | chain id `1151111081099710`; native SOL address `11111111111111111111111111111111`; `GET https://li.quest/v1/chains?chainTypes=SVM`; tokens `GET /tokens?chains=SOL&chainTypes=SVM`; Solana execution page: `docs.li.fi/introduction/user-flows-and-examples/solana-tx-execution`. LI.FI supports only Jupiter-verified tokens on Solana | follow the live docs; keep the adapter isolated in `sol-bridge.js` |
| Token metadata / prices | try Jupiter Tokens/Price APIs (see `developers.jup.ag`), then DexScreener (already used by the app: `dexscreener.com`), then CoinGecko by `solana` platform id | if all fail show the mint short-form and `—` for price; never block balances on metadata |
| Public Solana RPC limits | `api.mainnet-beta.solana.com` rate-limits aggressively (and disallows some heavy calls) → keep requests batched (`getMultipleAccounts`), cache decimals/metadata, throttle to ≤ 4 req/s per endpoint, rotate endpoints on 429/403 | let the user add a private RPC (D8) |
| `@solana/web3.js` bundle | `1.99.0` `lib/index.iife.min.js`; exports used: `Keypair, PublicKey, Transaction, VersionedTransaction, TransactionMessage, MessageV0, SystemProgram, ComputeBudgetProgram` (confirmed present) | if a newer 1.x exists and is >14 days old, it is acceptable; do not jump to 3.x |
| Solscan URLs | `https://solscan.io/tx/<sig>`, `https://solscan.io/account/<addr>` | `https://explorer.solana.com/tx/<sig>` |

---

## 13. Risks and gotchas found while analysing the repo

1. **Global scope + load order.** A new script that defines a top-level `const`/`let` with a name already used
   elsewhere breaks the whole page (redeclaration). Keep everything inside `window.SOL` / IIFEs; run `check_assets.py`
   and also open-test by loading the generated `index.html` in a headless browser or at least `node --check`.
2. **`chainId` is numeric everywhere**, and some code does `'0x' + chainId.toString(16)` (dApp stack) or
   `parseInt(hex,16)`; `1151111081099710` is within `Number.MAX_SAFE_INTEGER` (≈ 9.007e15) so it survives
   JSON/localStorage, but never feed it to `ethers`.
3. **Unknown chain id falls back to "All networks"** in `setActiveChain` (`|| BUILTIN_CHAINS[0]`), and
   `_loadTokensImpl` would show an empty-state card for a chain with no `TOKEN_CONFIG` entries: both must be patched
   (section 7.3) or the Solana pill will look broken.
4. **Wallet guard and "No wallet selected" states** (`home-wallet-guard.js`, `_loadTokensImpl` top guard uses
   `_oneGetSelectedKey()` which is EVM-only) — handle before the EVM guard runs.
5. **Duplicate persistence layers exist** for selection (`one_hw_group_id_v2`, `one_hw_selected_group_v1`,
   `one_active_group`); do not reuse them for Solana, use `one_sol_selected_v1`.
6. **Pull-to-refresh / silent refresh / background service** call EVM loaders on timers
   (`cap-bg-*`, `silentPriceRefresh`); make sure they branch on the active family.
7. **`InAppBrowserActivity.java` is 247 KB**: make small, additive edits (new constants/methods), mirror existing
   patterns for token validation, and do not refactor.
8. **`frontend/devtools/eruda.js` (500 KB)** is a bundled debugging tool — ignore it (do not edit; it also contains
   unrelated "solana"/"sol" text hits).
9. **Two CHANGELOG-style conventions**: entries are long, bold-titled sentences; follow them.
10. **CI**: the workflow signs release APKs from secrets — never touch those steps, never print env.
11. **Tx size**: legacy transactions are limited to 1232 bytes; SPL transfer + ATA + compute budget fits easily, but
    batching many transfers (P9) needs size checks before signing (`tx.serialize()` length / address-lookup tables are out of scope).
12. **Token-2022 extensions** can make a plain `TransferChecked` fail or charge fees; block unsupported extensions
    in v1 (section 8).
13. **Rent**: sending SOL below rent-exempt minimum to a brand-new account fails; sending SPL to a new wallet costs the
    sender ~0.00204 SOL for the recipient ATA — disclose in the confirm sheet.
14. **Clock/blockhash expiry**: sign-and-send must be quick after fetching the blockhash; never cache blockhashes
    across user confirmation screens (fetch after the user taps Confirm).

---

## 14. Definition of done

- All phases P0–P8 merged on `feat/solana` (P9 optional), `python3 tools/build_html.py --check`,
  `python3 tools/check_assets.py`, `node tools/wc-selftest.js`, `node tools/sol-selftest.js` all green, CI workflow
  updated and green.
- Solana can be: created/imported/exported, selected on Home with SOL + SPL balances and USD values, received,
  sent (SOL + SPL), swapped (Jupiter), bridged (LI.FI), used by dApps (Wallet Standard / `window.solana`) and via
  WalletConnect — and EVM behaviour is unchanged when `one_solana_enabled` is off or no Solana wallet exists.
- `CHANGELOG.md` updated, `docs/solana.md` written, README/architecture docs updated, `chainLogoFromId` `0x171`
  bug removed.
- Final message to the user lists: what was implemented, what could only be tested with mocks (needs an on-device
  test), any assumption made, and reminds them to rotate the GitHub token they pasted into chat.

### Suggested first prompt for the implementing chat

> Read `SOLANA_INTEGRATION_REPORT.md` fully. Clone `mainnetwallet/one-wallet` with the token I give you below, reset
> the remote URL so the token is not stored, create branch `feat/solana`, and implement phases P0 → P8 in order
> exactly as the report says. Do not ask me questions; use the decisions in section 4 and the defaults in section 12.
> Commit after each phase, run all checks from section 9 before each commit, and push the branch when each phase
> is green. Token: `<paste token here>`

