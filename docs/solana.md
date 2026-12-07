# Solana support

Status: **P0 (foundations) done; P1 (wallets), P2 (Home: chain pill, balances), P3 (Send: SOL + SPL) and P4 (Swap: Jupiter) logic and screens done (not yet run on a device). Bridge, dApp and WalletConnect are not built yet.** The plan and decisions are in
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
| `features/solana/sol-tx.js` | `SOL.tx` (P3): `prepare()` reads the chain (recipient account, mint + Token-2022 extensions, source token account, rent for a new recipient token account), simulates once to size the compute budget and returns a plan with four fee tiers (`slow` base fee only, `standard`, `fast`, `turbo`, from `getRecentPrioritizationFees` percentiles, priority part capped at 0.002 SOL, fixed ladder if the RPC gives nothing); `buildTransfer()` (legacy `Transaction`, ComputeBudget limit + price, hand-built ATA `CreateIdempotent` and `TransferChecked`); `inspect()` (fee payer, signers, program allow-list, exactly one transfer of exactly the planned amount; run on every transaction before signing); `send()` (the only secret use: `SOL.store.keypairFor(from)`, null -> `locked`), re-broadcasts without preflight until the blockhash expires, statuses `confirmed` / `failed` / `expired` / `unknown`; `friendlyError()` never echoes raw node text; `maxSol()` keeps the rent-exempt minimum |
| `features/solana/sol-send.js` | `SOL.send` (P3): the Send page, token sheet, recipient sheet (own wallets + recent recipients `one_sol_recent_v1`), fee-tier row (choice in `one_sol_fee_tier_v1`), confirm sheet and result handling (success overlay `_sndSsoOpen`, History, Home refresh). No secret access: everything goes through `SOL.tx`. Markup `html-src/partials/solana/sol-send-overlays.html`, styles `styles/features/solana/sol-send.css` |
| `features/solana/sol-swap.js` | `SOL.swap` engine (P4, no DOM): Jupiter Swap API v2 (`/order`, `/execute`) with automatic fallback to v1 (`/quote`, `/swap`, broadcast through `SOL.rpc` + `SOL.tx.confirm`) on 401/403/404/429/5xx/unreadable answers; keyless calls spaced ~1.1 s, optional key `one_sol_jup_key` sent to v2 only. `getOrder`/`quote` validate and normalise the answer (same mints and amount as requested, minimum <= quote, impact in percent, cleaned route labels). `inspect()` (static: fee payer, signers, program allow-list, system/token/ATA/compute-budget instruction allow-list, SOL moved by Transfer/CreateAccount/CreateAccountWithSeed <= amount + 2 rent deposits, token accounts only created for / closed to the wallet, priority fee <= 0.01 SOL), `verify()` (simulates the exact bytes with `simulateTransaction` `accounts` and diffs SOL, wSOL and token balances: input <= amount, output >= quote minus max(slippage, 3 %), no other token decreases, no owner/delegate/close-authority change, fees + rent bounded), `prepare()`, `execute()` (the only secret use, re-inspects the object it signs, refuses quotes older than 20 s; outcomes `confirmed` / `failed` / `notsent` / `unknown`), `mintInfo()` (decimals from chain; transfer-hook / non-transferable refused, permanent-delegate / transfer-fee warned) |
| `features/solana/sol-swap-ui.js` | Swap page (P4) on `SOL.swap`: wallet, pay/receive token sheets (pay = held tokens, receive = catalog + paste a mint), debounced quote preview (15 s refresh), 25/50/75 %/Max, slippage Auto/0.5/1/3 % (`one_sol_swap_slip_v1`), details (rate, impact, minimum, route), Review (prepare = build + check + simulate), confirm sheet, re-price when stale, result handling (EVM swap success overlay `_ssoOpen` with `explorerBase`, History type `swap`, Home refresh). `SOL.swap.fromHome()` is the Home hook. Markup `html-src/partials/solana/sol-swap-overlays.html`, styles `styles/features/solana/sol-swap.css` |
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

P2 notes: the Solana pill is a row in the Home network picker (never in `getAllChains()`); `setActiveChain` accepts the Solana id only while the family is registered, otherwise a saved Solana pill falls back to All networks. `_loadTokensImpl` hands over to `SOL.home.load()` before its EVM wallet guard, and wipes the Solana cards when you leave (`#token-list` has `data-sol-family`). Selection is `one_sol_selected_v1` (Solana store), independent of the EVM wallet. Unknown tokens you hold are shown only when they have a known price or you added them by mint (anti airdrop spam); a note says how many are hidden. If one token program call fails the list says some tokens may be missing and the cache is not overwritten. Home Send opens the Solana send page (P3); Receive opens the Solana Receive sheet; MANAGE opens the Solana token manager. The EVM token snapshot / restore / early render ignore Solana cards, so an EVM cache can never paint over the Solana list (and the reverse). Limits in P2: the Home token search box does not filter Solana cards; Swap / Bridge / Transfer Hub buttons are not yet guarded for the Solana pill (their EVM provider calls fail with "Not an EVM chain" rather than doing anything); price APIs and token metadata were only tested against mocks, never a live endpoint.

P3 notes (Send): Home **Send** on the Solana pill calls `SOL.send.open()` (hook in `token-chain-picker-and-send-selected-box-part2.js`). Recipient = wallet address; the token account is derived (ATA) and created with `CreateIdempotent` when missing (rent shown before signing). The sender's token account is the ATA when it can cover the amount, otherwise the largest single account; if the balance is only spread over several accounts the send is refused ("send a smaller amount"). Token-2022 mints with a transfer hook or non-transferable are refused, a transfer fee or default-frozen state only warns. SOL to a brand-new account must be at least 0.00089088 SOL; **Max** for SOL leaves that minimum in the wallet. The fee estimate in the confirm sheet is exact lamports (priority fee = ceil(compute limit x micro-lamports / 1e6) + 5000 base). A simulation error blocks Review (it is the real execution engine). QR: `qrClassify` returns `{type:'address', family:'svm', address, amount?, token?, label?}` for a bare 32-byte base58 address and for Solana Pay `solana:<recipient>?amount=&spl-token=&label=` (invalid amount/mint -> unknown; transaction-request links `solana:https://...` are not handled); `_qrDispatch` routes it to `SOL.send.applyScan` from Home or from the Solana send page's own scan button (`window._qrSolSend`), and an EVM address scanned on the Solana pill is refused with a toast. History entries use the Solana chain id and the Solscan URL. Limits in P3: not tested against a live RPC or on a device (mocks only: real signatures are built and verified in the selftest); no address-book beyond own wallets + recent recipients; the unconfirmed (`unknown`) outcome is not written to History (the sheet shows the Solscan link); Send is a single transfer (no batch), and the Home token search / Swap / Bridge / Transfer Hub guards from P2 are still open.

P4 notes (Swap): Home **Swap** on the Solana pill calls `SOL.swap.fromHome()` (inline in `page-home.html`); every other pill and the bottom-nav Swap tab keep the EVM swap page (its own chain picker never selects Solana). Home **Bridge** on the Solana pill shows "not available for Solana yet" (`SOL.home.notYet`) until P5. SOL is quoted as wSOL (`So111…112`); Jupiter wraps / unwraps. Every quote is a preview without a taker; Review asks again with the taker and the transaction that comes back is the one that is checked, simulated, shown and signed (re-inspected right before signing). A JupiterZ / gasless order may have another fee payer only when Jupiter names it (`gasless` + `signatureFeePayer`). The success overlay (`swap-success-overlay.js`) now honours `opts.explorerBase` (it linked Solana hashes to Etherscan before). Limits in P4: not tested against Jupiter or a live RPC (the sandbox cannot reach them: everything runs on mocks with real transactions and real ed25519 signatures); accounts that a v2 transaction loads through address lookup tables are not part of the balance diff (the wallet, its ATAs for both mints, wSOL and every static writable account are); swaps are same-chain only; the token list for "receive" is the default list + your added tokens + any pasted mint (no Jupiter token search yet); the `unknown` outcome is not written to History; no limit orders / DCA.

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

Still open from P1–P4: the group picker's union list and the "not in this wallet" hints on the chain pill; the Home token search for Solana cards; a guard for the Transfer Hub entry points on the Solana pill; P5 bridge (LI.FI) (Home Bridge shows "not available" until then); P6 dApp browser; P7 WalletConnect; P8 polish. Nothing in P0 was tested against a
real Solana RPC node or on a device (the build sandbox cannot reach them).
