# Solana support

Status: **Solana is one more chain inside the existing screens.** PR #12 added the Solana engines (wallets, balances,
Send, Swap through Jupiter, Bridge through LI.FI, dApp browser, WalletConnect) with screens of their own; the follow-up
PR "Solana as a chain in the existing UI" (branch `feat/solana-existing-ui`, 15 phases) moved every one of those flows
into the screens the app had before PR #12 (reference commit `0327107`) and removed the Solana-only pages. **Nothing was
run on a device or against a live Solana RPC, Jupiter, LI.FI, the WalletConnect relay or a real dApp** (see
[Not tested live](#not-tested-live)).

Background and the original plan: [solana-integration-report.md](solana-integration-report.md); wallet-model rules that
override it: [adding-a-chain.md](adding-a-chain.md) section 7; every `getAllChains()` call site and what was done with
it: [solana-chain-sites.md](solana-chain-sites.md); phase log: [solana-existing-ui-progress.md](solana-existing-ui-progress.md).

## How Solana plugs into the existing screens

Solana is **never** in `BUILTIN_CHAINS` / `getAllChains()` (decision D3: 60+ EVM loops read that list with ethers
providers). Instead:

- `shared/chain-pickers.js` (loaded right after `shared/chain-families.js`) adds `getPickerChains()` (EVM list + every
  registered family chain, same object shape the pickers read), `getChainInfo(chainId)` (family-aware name / logo /
  explorer / native symbol), `isFamilyChain(chainId)` and `familyOf(chainId)`.
- Every list shown to the user reads `getPickerChains()`, every lookup by id reads `getChainInfo()`, EVM iteration stays
  on `getAllChains()` (table in [solana-chain-sites.md](solana-chain-sites.md)).
- Where a picked chain is **used**, the existing function takes one early branch
  (`if (ChainFamilies.isFamilyChain(id)) return <adapter>…`); the EVM code below it is unchanged.
- EVM-only features (exchange deposit / withdraw, delegation / EIP-7702, Base swap bot, NFT and contract tools, the
  Transfer Hub signing tools, profile statistics) keep `getAllChains()`, so Solana never appears in their pickers.

| Existing screen | Solana side (adapter) | What the user sees |
|---|---|---|
| Home chain pill, token list, All Networks, search | `features/solana/sol-home.js` (`SOL.home`) | Solana is a row of the normal network picker; SOL / SPL cards use the `renderTokenCard` classes, sit below the EVM cards on All Networks, count in the same total and are filtered by the same search box; the wallet pill / group drawer list Solana wallets while the pill is on Solana |
| Wallet groups (list, detail, Manage, import / create) | `features/solana/sol-wallets-ui.js` (`SOL.ui`) | linked Solana wallets are extra rows of the same group; Solana-only groups are normal group cards opening the same detail overlay; the key tab has the EVM / Solana family selector, a phrase always creates both |
| Receive, Copy all addresses, address list | `receive-modal.js` + `SOL.ui.rcv*` / `addressesForGroups` | a Network selector (EVM networks / Solana) appears only when both kinds of wallets exist; QR of the bare base58 address |
| Send (page, From / To drawers, token sheet, confirm sheet, success card, QR / Solana Pay) | `features/wallet/app-main/send-flow-solana.js` (`window.SendSol`) | SOL and SPL tokens through the same screens; fee row = `SOL.tx` tiers; rent and Token-2022 notes in `#send-sol-notes` / `#csheet-sol-notes` |
| Swap (network picker, token boxes, Live Router list, settings, Confirm swap sheet, success overlay) | `features/swap/swap-flow-solana.js` + `swap-flow-solana-trade.js` (`window.SwapSol`) | Jupiter quote as one row of the router list; review = prepare + inspect + simulate; notes / status / Solscan link inside the existing sheet |
| Bridge (From / To pickers, token pickers, route card, Confirm bridge sheet, success overlay, pending status) | `features/bridge/bridge-flow-solana.js` + `bridge-flow-solana-dest.js` (`window.BridgeSol`) | Solana as From (LI.FI, Solana source signed by `SOL.bridge`) or as To (EVM source through the existing EVM execution, base58 receiver, LI.FI only); never on both sides |
| History, explorers | `getChainInfo()` in the History renderer, `BR_EXPLORERS` | Solana names, one network chip per family with entries, Solscan links |
| Custom RPC drawer | `adapter.rpc` in `features/solana/sol-family.js` | Solana endpoints saved under the Solana chain id, read first by `SOL.rpc` |
| Manage tokens | `features/wallet/app-main/token-manager-solana.js` (`window.TmSol`) | SOL / SPL rows and add-by-mint (checked on chain) in the same overlay |
| In-app browser (native chain picker, wallet drawer) | `features/solana/sol-browser.js` (`SOL.browser`), `InAppBrowserActivity` `solFamily` | Solana row in the chain picker switches the browser's family without touching the EVM chain; the same drawer lists Solana wallets for `sol_connect`; pages are told about wallet changes / lock (`_oneUpdate`) |
| Connected apps (WalletConnect) | `wc-ui.js` / `wc-engine.js` + `features/solana/sol-walletconnect.js` | one session list for both families; a Solana wallet row per app with a picker (`session_update`, `accountsChanged` when asked for) |
| Transfer Hub | `features/transfer/transfer-hub/transfer-hub-solana.js` (`window.ThSol`) | Balance Check, Phrase to Key and Key to Address support Solana; every other tool stays EVM-only |

Home **Swap** / **Bridge** buttons ask `SwapSol.fromHome()` / `BridgeSol.fromHome()` first (they open the same page with
Solana picked for this visit only); every other way into those pages is unchanged.

## Files (`frontend/scripts/`)

Engines (no DOM unless noted):

| File | Role |
|------|------|
| `shared/chain-families.js` | `window.ChainFamilies`: registry for non-EVM families (`register`, `isFamilyChain`, `familyOf`, `classifyAddress`) |
| `shared/chain-pickers.js` | `getPickerChains()`, `getChainInfo()`, `isFamilyChain()`, `familyOf()` |
| `features/solana/sol-core.js` | `window.SOL`: chain descriptor, feature flag, event bus, exact BigInt unit helpers |
| `features/solana/sol-base58.js` | base58 codec, address check, secret-key parsing (base58-64, base58-32 seed, `id.json` array) |
| `features/solana/sol-derive.js` | BIP-39 phrase to SLIP-0010 ed25519 keypair: `m/44'/501'/i'/0'` (default) and `m/44'/501'/i'` (legacy) |
| `features/solana/sol-rpc.js` | JSON-RPC client: endpoint rotation, throttling, custom RPCs, deterministic errors fail fast |
| `features/solana/sol-store.js` | encrypted wallet store `one_sol_groups_v1` (ciphertext `ncx4:` only), selection, lock hooks; `keypairFor` is the only way a secret leaves it |
| `features/solana/sol-wallets.js` | `SOL.wallets`: phrase / key parsing, import and create builders, `saveLinked` (Solana + EVM as one action, rolled back if either write fails), `autoDeriveExisting`, `unionGroups`, `removeLinked` |
| `features/solana/sol-tokens.js` | default token list, SPL accounts for both token programs, user-added mints (checked on chain), `cleanText` for untrusted names |
| `features/solana/sol-prices.js` | USD price + 24h change keyed by mint (Jupiter, DexScreener, CoinGecko for SOL); a stale snapshot is marked `stale`, never invented |
| `features/solana/sol-tx.js` | SOL / SPL transfers: `prepare` (fee tiers, rent, Token-2022 checks), `buildTransfer`, `inspect`, `send`, `friendlyError`, `maxSol` (keeps rent-exempt minimum) |
| `features/solana/sol-swap.js` | Jupiter v2 with v1 fallback: `quote`, `prepare`, `inspect`, `verify` (simulated balance diff), `execute`, `mintInfo` |
| `features/solana/sol-bridge.js` | LI.FI routes for a Solana source (build, inspect, simulate, sign, status) |
| `features/solana/sol-ed25519.js` | detached ed25519 signatures for `signMessage` (WebCrypto, else RFC 8032 BigInt) |
| `features/solana/sol-dapp.js` | dApp engine: per-site connections, message / transaction decoding and analysis, simulation, signing |
| `features/solana/sol-dapp-ui.js` | `oneHandleSolanaRequest`: dApp request sheets through the existing `_openModal` (no HTML of its own) |
| `features/solana/sol-walletconnect.js` | answers `solana:` WalletConnect requests with the dApp engine and sheets |
| `features/solana/sol-family.js` | registers Solana in `ChainFamilies` (adapter: chain, address check, derive, secret parse, store, `home`, `rpc`) unless switched off |
| `dapp/sol-provider.js` (asset) | Wallet Standard wallet + `window.solana` / `window.phantom.solana` injected by `InAppBrowserActivity` |

Solana sides of the existing screens: `features/solana/sol-home.js`, `features/solana/sol-wallets-ui.js`,
`features/solana/sol-browser.js`, `features/wallet/app-main/send-flow-solana.js`,
`features/wallet/app-main/token-manager-solana.js`, `features/swap/swap-flow-solana.js`,
`features/swap/swap-flow-solana-trade.js`, `features/bridge/bridge-flow-solana.js`,
`features/bridge/bridge-flow-solana-dest.js`, `features/transfer/transfer-hub/transfer-hub-solana.js` (table above).

Markup and styles: `html-src/partials/solana/sol-wallet-overlays.html` (the shared confirm / rename sheet, the only
Solana partial), a few hidden Solana-only elements inside existing partials (`#sw-sol-notes`, `#sw-conf-sol-*`,
`#brc-sol-notes`, `#send-sol-notes`, `#csheet-sol-notes`, `#receive-net-wrap`, the key-tab family selector and phrase
path box), `styles/features/solana/{sol-home,sol-send,sol-wallets}.css`, `styles/features/swap/swap-solana.css`,
`styles/features/bridge/bridge-solana.css`; light mode rules for every `sol-*` colour that is not a theme variable are at
the end of `styles/base/light-mode-theme-overrides.css`.

Removed by the existing-UI PR: `sol-send.js`, `sol-swap-ui.js`, `sol-bridge-ui.js`, the Solana group list / detail /
Receive screens, `html-src/partials/solana/{sol-send,sol-swap,sol-bridge,sol-home}-overlays.html`,
`styles/features/solana/{sol-swap,sol-bridge}.css`, the PR #12 "not available for Solana yet" guard and the unused
`sol-*` CSS rules.

## Vendored library

| File | Source | Version | License |
|------|--------|---------|---------|
| `frontend/vendor/solana-web3.iife.min.js` | `npm pack @solana/web3.js@1.99.0`, file `lib/index.iife.min.js` | 1.99.0 | MIT |

The bundle exposes the global `solanaWeb3`. It is the only Solana library in the app; base58, derivation and the RPC
client are small in-repo scripts. To update it, repeat the `npm pack`, copy the same file, and run
`node tools/sol-selftest.js` (the derivation and signing vectors must still pass).

## Security rules (unchanged from PR #12)

- Secrets only through `SOL.store.keypairFor`; the store holds `ncx4:` ciphertext only; the storage guard refuses raw
  Solana key shapes elsewhere; lock / unlock load, re-encrypt and clear the Solana store with the EVM one.
- Every transaction: engine `inspect` → `verify` / `simulate` → shown to the person → re-inspected → signed. Solana always
  goes through the confirm sheet (Expert mode does not skip it).
- All network / chain supplied text reaches the DOM through `textContent`; errors go through `friendlyError()` (never raw
  node text); no Solana script logs secret material (checked by the self-test).
- A secret key is copied only after an explicit confirm, never shown on screen. `Keypair.fromSecretKey` keeps the array
  it is given, so callers pass a copy before zeroing their own buffer (`sol-base58.js` does; regression in the self-test).

## Engine behaviour worth knowing

- **Send:** recipient = wallet address; the token account (ATA) is derived and created with `CreateIdempotent` when
  missing (rent shown before signing). Token-2022 mints with a transfer hook or non-transferable are refused, a transfer
  fee or default-frozen state only warns. SOL to a brand-new account must be at least 0.00089088 SOL; **Max** for SOL
  leaves that minimum. A simulation error blocks Review. QR: a bare base58 address or Solana Pay
  `solana:<recipient>?amount=&spl-token=&label=` opens the Send screen on Solana (transaction-request links are not handled).
- **Swap:** SOL is quoted as wSOL; every quote is a preview, Review asks again with the taker and the transaction that
  comes back is the one checked, simulated, shown and signed. Quotes older than 20 s are refused at execute.
- **Bridge:** LI.FI only for both directions; a route is kept only when it repeats the exact receiving address, network
  and token, and the step transaction is checked again before use.
- **dApp / WalletConnect:** mainnet only; `solana_signIn` / `solana_getAccounts` are refused with clear text; `skipPreflight`
  from a site is ignored; unknown programs, approvals, authority changes, closes and failing simulations are shown in red
  ("Sign anyway") rather than blocked.

## Switching it off

`localStorage.one_solana_enabled = '0'` (also `false` / `off`) stops the family from registering: `getPickerChains()`
equals `getAllChains()`, no list shows Solana, every early branch is skipped and the screens are the pre-PR-12 ones
(the Create note included). The scripts still load.

## Checks

```bash
python3 tools/build_html.py --check
python3 tools/check_assets.py
python3 tools/build_html.py     # the Solana self-tests read the generated frontend/index.html (git-ignored)
node tools/wc-selftest.js
node tools/sol-selftest.js      # offline: vectors, base58, store, helpers, every screen branch (Solana taken, EVM not, flag off), P15 cleanup
node tools/sol-dapp-selftest.js # offline: ed25519, dApp engine, provider end to end, browser glue, Java / index wiring
node tools/sol-wc-selftest.js   # offline: Solana in WalletConnect, account switch, refused methods
```

## Decisions made without asking

- P15: the Create screen note keeps the pre-PR-12 text in the markup; `sol-wallets-ui.js` (`SOL.ui.createNote`) adds "and an EVM + Solana address" only while the family is registered, so with the flag off the screen is byte-for-byte the old one.
- P15: the shared confirm / rename sheet (`html-src/partials/solana/sol-wallet-overlays.html`, `#sol-sheet-overlay`) stays: it is a small sheet used by the Solana rows inside the existing wallet screens (secret-key copy needs an explicit confirm, rename needs a text box), not a Solana page. It is the only Solana partial left.
- P15: `sol-home.js` and `sol-wallets-ui.js` stay as files: they no longer render screens of their own, they are the Solana side of the existing Home list and wallet screens (cards, rows, drawer data). Only their dead parts were removed (`SOL.home.notYet`, `loadAll`, `buildModel` / `copyText` exports, `SOL.ui.refresh`) together with the unused `sol-*` CSS rules.
- P15: inline purple text colours in the Solana wallet rows moved to a `.sol-tint` class so light mode can override them; the added notes boxes are `aria-live="polite"` and the Receive network select has an `aria-label`.
- P14: Self Transfer, distribute / collect, Wallet to Wallet, Batch and Multi Key Native stay EVM-only (the brief asked for self-transfer / distribute / collect of SOL and SPL): they sign with raw private keys pasted into the page, which the Solana rule (a secret leaves the store only through `SOL.store.keypairFor`) forbids; sending from your own Solana wallets is Send / Swap / Bridge. Recorded as "Not done yet" for `docs/solana.md` in P15.
- P14: Balance Check's Solana choice is per visit (the picker writes the Solana chain id into the hidden RPC input; reopening the Transfer Hub re-syncs every section to its saved EVM chain), and it accepts addresses and 64-byte secret keys; a 32-byte base58 text is always an address, never a seed.
- P14: Phrase to Key has no network picker, so the existing "Derivation path" box decides: a path starting `m/44'/501'` means Solana (only the two real shapes are accepted, others are refused with a message); the shown Solana key is the 64-byte base58 secret key Phantom / Solflare import, masked like the EVM key.
- P14: the Balance Check token field takes a Solana mint when Solana is picked; a non-empty value that is not a mint is an error (never silently treated as native), and a token query where one token program did not answer shows a failure instead of "0".
- P13: Solana WalletConnect has no event list in its spec, so the account change reaches an app mainly through `session_update` (what every Solana dApp already reads); the `accountsChanged` event is added only for apps that asked for it at connect, never forced on an app that did not.
- P13: the per-app account choice is Solana only (the EVM side has no per-app account choice today, only a per-app network); the EVM namespace of the session is sent back unchanged.
- P13: the picker only lists Solana wallets that are in One Wallet and is shown only when there is more than one; a session whose wallet was removed shows "Not in One Wallet" and cannot be switched here (disconnect it).
- P13: a required `solana_signIn` method still blocks connecting (as in P7); a clear text and a toast replace the bare "Method not supported" for requests that arrive anyway.
- P12: the Solana family switch is browser-wide (all tabs), like the EVM chain choice already is, and is saved; the EVM chain id / name / logo are never written while Solana is picked, so picking any EVM chain again resumes exactly where it was. If Solana is not offered any more (flag off) the browser falls back to its EVM chain the next time the picker opens.
- P12: the wallet chosen for Solana sites is browser-wide (as on EVM). Choosing a wallet re-points every saved site connection to it and tells every connected page (`accountChanged`); tapping the chosen row again clears the choice and disconnects every site. Pages that never connected are never told an address (the provider ignores it).
- P12: a site's `sol_connect` with no wallet chosen yet opens the same native drawer listing Solana wallets when there are several (with exactly one wallet there is nothing to choose, no drawer); the existing Connect sheet still follows for the chosen wallet, so a connection is never made by the drawer tap alone. Closing the drawer rejects the parked request; a newer connect supersedes it.
- P12: locking the app sends `null` to every page (`disconnect` event); saved connections stay, so a page can reconnect silently (`connect({ onlyIfTrusted: true })`) after the next unlock. Pages are not re-connected by the app.
- P12: the Solana drawer rows show no USD value (the value cells come from the EVM balance reader); the EVM drawer is unchanged.
- P11: History had no per-network filter before Solana, so the PR #12 "Solana" chip stays but is now generic (one chip per non-EVM network that has entries, none when the flag is off).
- P11: Solana prices are looked up by mint (`SOL.prices`), so no Solana ticker was added to `CG_TO_BINANCE` or other symbol maps (a symbol is not proof of which token it is, and the EVM price batch stays as it was).
- P11: the token manager searches Solana by mint address only (no name search: a name does not identify a mint); SOL and the default tokens have no delete button.
- P11: Manage tokens opens on Solana from the Solana Home pill, or when there are only Solana wallets; otherwise it opens on All Networks as before.
- P10: the earlier chat's uncommitted P10 work was lost with its sandbox, so P10 was rebuilt from the transcript in this chat.
- P10: Solana can be on one side only (Solana -> Solana is not a bridge): the picker of the other side has no Solana row, and a direct pick is refused with a message; Flip while Solana is on one side re-picks both networks in the right order (clears amount and recipient), so wallets, token lists and the recipient family stay consistent.
- P10: for a Solana destination only LI.FI is asked (Rubic / Rango / Socket answers for a Solana receiver cannot be checked here); a route is kept only when it repeats the exact receiving address, network and token, and the `/advanced/stepTransaction` answer is checked again before its transaction is used.
- P10: the receiving address is the box value, else the Solana wallet linked to the sender (same position), else the selected Solana wallet; it never falls back to the EVM sender, a 0x address is refused, and switching the To family empties a typed address of the wrong family. The Confirm sheet shows the full Solana address.
- P10: the To token list for Solana is LI.FI's list reduced to real mints with 1 to 18 decimals and clean text (SOL and USDC first, https logos only); a pasted mint is checked on chain and shown as `Unverified token`; Solana tokens never borrow the price of an EVM token with the same symbol.
- P9: the quote is shown as one `LiFi` route card (the engine returns one checked route, with bridges that fail the safety check already dropped); Rubic / Rango / Socket are not asked for a Solana source because their transactions cannot be checked here.
- P9: a Solana source always goes through review (build + inspect + simulate) before the existing Confirm bridge sheet opens, and `execute` refuses when the quote is older than the engine limit or when amount / token / recipient / slippage changed after the review (`sameInputs`).
- P9: the receiving address is the box value, else the EVM wallet linked to the Solana wallet (same position); a Solana address in that box is refused with a clear message. The Confirm sheet shows the full address (the EVM sheet shortens it) because the money goes there and nowhere else.
- P9: while Solana is the From chain the To picker has no Solana row and Flip is refused with a message (Solana as destination is P10); the EVM sender is parked and restored exactly when an EVM From chain is picked again.
- P9: the earlier chat's uncommitted P9 work was lost with its sandbox, so P9 was rebuilt from the transcript in this chat.
- P8: the shared button checks (`swUpdateButton`, `swHandleAction`) compare token symbols, so two Solana tokens with the same symbol cannot be swapped against each other from this page (the safe side; the EVM code is not touched).
- P8: an unconfirmed swap result clears the amount and quote when the sheet is closed, so the same swap is not sent twice by accident; a refused swap (nothing sent) keeps the amount.
- P8: tapping a Solana Home card opens the Swap page with that token in the Pay box (EVM cards open a token sheet with a chart; Solana has no chart sheet).
- P8: a Solana swap always goes through the Confirm swap sheet, even with Expert mode on (the engine's inspect -> simulate -> show -> re-inspect chain is the safety net, and it needs the person to see the checked numbers).
- P8: slippage is Auto (Jupiter decides) until a chip or custom value is chosen in the existing settings sheet; a chosen value is kept for the Solana side of this session only (not written to storage, the old `one_sol_swap_slip_v1` key is no longer used).
- P8: the Home Swap button and a Solana Home card switch the Swap chain to Solana for this visit only (`setSwapChain(ch, false)`), so the saved Swap network stays an EVM chain; the bottom-nav Swap tab is unchanged and keeps whatever chain the Swap page last showed.
- P8: the quote is shown as one `Jupiter` row (not a list of routers); the route labels (Raydium, Orca, ...) are shown in the Confirm sheet from the prepared order, because the preview quote is not the transaction that gets signed.
- P7: the swap token objects keep the existing shape and carry the Solana data in a `sol` sub-object (mint / native / program / raw amount / warnings / unknown), so every existing renderer (token boxes, token sheet, USD line, balance text) works unchanged; rows of the token sheet are picked by mint, not symbol, because two Solana tokens can share a symbol.
- P7: the EVM swap wallet is parked in `SwapSol` while Solana is the swap chain and restored when an EVM chain is picked (the saved `one_sw_signer` is never touched); the early-restore and connect-button code skip restoring the EVM signer while Solana is shown.
- P7: a pasted Solana mint is resolved from the chain (`SOL.swap.mintInfo`), never from a price API, and shown as unverified when it is not on the default / saved list.
- P5: the Solana chain id is never written to `one_send_chain_id`, so the saved Send network stays an EVM chain.
- P5: an unconfirmed (unknown) result clears the amount and shows a Solscan link in the status line instead of keeping the confirm sheet open, like the EVM flow which closes the sheet on confirm.
- P5: the profile-stats chain picker stays EVM-only (statistics are EVM).
- P4: the Receive modal had no chain selector before PR #12 (an EVM address is the same on every EVM chain), so the new selector works per family ("EVM networks" / "Solana"), not per chain, and only shows up when the user has wallets of both kinds. With Solana wallets only it opens on Solana without a selector; with the flag off it is exactly the old modal.
- P3: the generic confirm / rename sheet (`sol-sheet-overlay`) stays: it is a small shared sheet, not a Solana page, and keeps the PR #12 rule that a secret key is copied only after an explicit confirmation (the EVM rows copy a key without asking; Solana rows never show any part of the key and ask first). The Receive sheet stays until P4.
- P3: copy-all-keys for a linked group appends the Solana base58 secret keys after the EVM keys; copy-all-phrases for a linked group copies only the EVM phrases (a phrase import stores the same phrase on both sides). A Solana-only group copies its own phrases from the Solana store.
- P3: Solana-only groups have no key editing (Edit / Add keys) in the Manage modal; only Rename and Delete.
- P1: the brief says 85 `getAllChains()` call sites; the real count on `main` is 77 code sites (comments, the definition, `sol-core.js` and the new helper file excluded). The table in `docs/solana-chain-sites.md` lists all 77 plus 3 direct `BUILTIN_CHAINS` readers.
- P1: `getChainInfo()` keeps the old strict `===` match for EVM ids (a numeric string id still returns `null`, exactly like the old `getAllChains().find(...)`); only registered family chains also match numeric strings.
- P1: family rows are inserted after the last built-in EVM chain and before custom chains (same position the old Home Solana row had).

## Not done yet

- **Transfer Hub signing tools** (Self Transfer, distribute / collect, Wallet to Wallet, Batch Transfer, Multi Key
  Native): no Solana support by decision; they sign with pasted raw keys, which the Solana secret rule forbids. Sending
  from your own Solana wallets is Send / Swap / Bridge.
- **Swap wallet drawer group step** (`swap-drawer-*.js`, the profile-card multi-select) still lists EVM groups only; the
  Connect Wallet panel of the Swap page is the Solana-aware one.
- **Connected-wallets drawer** (WDU list) and Solana-only groups in the EVM group selection (`selectedGroupIds`) are
  EVM-only; Copy all / address list include the linked Solana wallets of whole selected EVM groups.
- **Same-symbol Solana tokens** cannot be swapped against each other from the Swap page (the shared button checks
  compare symbols; EVM code untouched).
- **Bridge success card** shows the generic letter icon for a Solana token.
- **Address lookup tables:** accounts a v0 transaction loads through lookup tables are not part of the swap balance
  diff and are not decoded in the dApp sheet (the sheet says so).
- **dApp browser:** a page connected to a Solana wallet that is then deleted keeps its in-page account until reload
  (nothing can be signed for it). No Phantom `request({method})` API, no `solana:signIn`.
- **History:** the `unknown` (unconfirmed) outcome of a Solana send / swap is not written to History (the sheet shows
  the Solscan link).
- No limit orders / DCA, no batch Send on Solana, no Solana price chart sheet (a Solana Home card opens Swap).

## Not tested live

The build sandbox cannot reach a Solana RPC node, Jupiter, LI.FI, price APIs, the WalletConnect relay, a real dApp, an
Android SDK or a device. Everything was tested offline with mocks plus real transactions and real ed25519 signatures
(`tools/sol-*selftest.js`); Java edits were re-read line by line and are guarded by regex checks. Before release, try on
a device: Home balances and prices, Send SOL / SPL (new ATA), Swap via Jupiter, Bridge Solana → EVM and EVM → Solana,
a dApp session in the in-app browser (connect, switch wallet, lock), and a WalletConnect session with an account switch.

`tools/chain_probe.py` reports most "REQUIRED" tables as missing for Solana; that is expected (D3), the family is
plugged in through `getPickerChains()` / `getChainInfo()` and the adapters above.
