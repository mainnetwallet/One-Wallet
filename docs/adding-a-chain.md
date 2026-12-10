# Adding a chain to One Wallet

> **Read this first if you are an AI agent.** The owner will give you this repo and a chain name ("add Scroll",
> "add TON", "add Sui"). That is the whole task. **Do not ask questions** — look the facts up (section 3), apply the
> defaults in this file, state your assumptions in the commit message and finish. Read `CONTRIBUTING.md` and
> `docs/architecture.md` first; their rules (load order, `html-src/` only, no secrets, CHANGELOG) always apply.
>
> Credentials: the owner pastes a GitHub token in chat. Clone with it, then immediately
> `git remote set-url origin https://github.com/mainnetwallet/One-Wallet.git` (the repo was renamed from
> `one-wallet`; the old URL redirects). Never write the token to a file, log, commit or `.git/config`; push through a
> one-off URL and scrub the token from any output you print. Remind the owner at the end to rotate the token.
>
> Git flow: commit and push **each finished piece right away** (never keep work only in the sandbox: it resets
> between chats). Default = push a branch `feat/chain-<name>` and give the PR link
> (`https://github.com/mainnetwallet/One-Wallet/pull/new/<branch>`); push straight to `main` only when the owner says
> so. Never force-push `main`. Always end with the continue-prompt from section 6 so another chat can resume.

Contents: 1 Product rules · 2 Which kind of chain · 3 Facts to collect · 4 EVM chain checklist ·
5 New chain family (non-EVM) · 6 Verify, ship, hand off · 7 Amendments to the Solana brief

Helper: `python3 tools/chain_probe.py <chainId> [--sweep]` shows which per-chain tables already contain a chain id
(see 4.0). Run it before and after your edits.

---

## 1. Product rules (owner decisions — apply to every chain)

These describe how chains must behave in the app. They are requirements, not suggestions.

1. **A wallet group is what the user sees.** One entry in the group picker, one selection. Under the hood a group can
   hold addresses for several *chain families* (EVM, Solana, and later others).
2. **Phrase (seed) import or create = every supported family.** One 12/24-word phrase produces, for wallet index `i`,
   one EVM address (`m/44'/60'/0'/0/i`) **and** one address per other family (Solana: `m/44'/501'/i'/0'`, see the
   Solana brief). The user does not choose a chain when importing a phrase. When a new family is added to the app,
   existing phrase groups gain it automatically after unlock (derive from the stored encrypted phrase; groups that
   were imported by key have no phrase and simply do not get the new family).
3. **Key import = the user picks the chain family** (EVM key, Solana key, ...). The key is stored for that family only.
   An EVM key works on all EVM chains, so no per-chain choice is needed inside a family. A group made only of Solana
   keys has no EVM address and vice versa.
4. **Selecting a wallet group applies everywhere** (Home, Send, Receive, Swap, Bridge, dApp browser, history). On Home
   the default pill is **All Networks**: it shows the tokens of every chain of every family that the selected group
   has, and the total includes all of them. A family the selected group does not have is hidden or disabled in the
   chain pill with a short "not in this wallet" hint. Picking one chain shows only that chain.
5. **Same-family rules.** Send/Receive/Swap work inside one chain; Swap is same-chain, cross-chain goes through Bridge.
   An address typed for chain X must validate for X's family (`0x…` for EVM, base58 for Solana) — never accept a
   foreign-family address.
6. **Existing EVM behaviour must not change.** Anything new must be a no-op when the group has no address for the new
   family or when the family's feature flag is off.
7. **Secrets**: only `ncx4:` ciphertext at rest (`OneCrypto`), plaintext only in memory after unlock, never logged.

### How rules 1–4 are stored (do not change the EVM store shape)

`one_wallet_groups` (EVM: `keys[]`, `mnemonics[]`, `labels[]`) has ~91 iterating call sites and 161 `ethers.Wallet`
uses. **Leave its shape alone.** Each non-EVM family gets its own encrypted store (`one_sol_groups_v1` for Solana)
whose entries carry `linkedGroupId` (the EVM group id of the same phrase, if any) and keep wallet index `i` aligned
with the EVM wallet `i`. A phrase import/create writes all stores in one action and rolls everything back if one
write fails. The group picker shows the union of stores (linked entries appear once). Selecting a group sets the
selection in every family store that has it. Home/All Networks asks every registered family for its section
(section 5, `ChainFamilies`), instead of putting non-EVM chains into `getAllChains()`.

---

## 2. Which kind of chain is it?

| Question | Answer | Go to |
|---|---|---|
| EVM (`eth_*` JSON-RPC, `0x…` 20-byte address, numeric chainId, secp256k1 key)? Includes every L2/sidechain | **EVM chain** | section 4 |
| Anything else (Solana, TON, Sui, Aptos, Bitcoin, Tron, Cosmos, Starknet, ...) | **New family** | section 5 |
| Already-supported family, new chain (e.g. another Solana cluster) | extend that family's adapter | its own doc (`docs/solana.md`) |

Ambiguous or short names ("Mantle", "Sonic", "Polygon zkEVM", "Unichain"): add the **mainnet** of the chain's
*current* official name, with the canonical `chainId` from the chain's docs cross-checked with chainlist.org /
ethereum-lists. No testnets unless the owner says so. Do not pick a lookalike (e.g. a fork or a renamed chain with a
different id). A chain the owner only wants to *use* (not ship as first-class) can already be imported at runtime
through the custom-chain / chainlist import (`features/wallet/app-main/chainlist-rpc-import.js`); built-in chains are
for first-class support (default tokens, logos, swap, bridge).

If unsure, check the chain's docs for "EVM compatible". Chains that are EVM-compatible but unusual (no EIP-1559,
non-18-decimals native token, custom gas token, different `chainId` type) are still section 4 — note the exception
in the commit message and keep the generic code paths working.

---

## 3. Facts to collect (look up; do not ask)

Use official docs, chainlist.org, the chain's explorer, CoinGecko, DexScreener and LI.FI (`https://li.quest/v1/chains`).
If a fact cannot be verified, use the default and say so in the commit message.

| Fact | Used for | Default if unknown |
|---|---|---|
| `chainId` (number), short `id` slug (`scroll`), display name, emoji, brand colour | chain tables, pills, pickers | pick a free slug; emoji `🔗` |
| Native symbol + decimals + CoinGecko id (`cgId`) | token card, prices, gas | `ETH`/18 only if truly ETH |
| ≥ 2 public HTTPS RPCs (no API key) | `rpcs[]`, send, bridge, add-token lookup | 1 RPC is acceptable; say so |
| Explorer base + tx path (`…/tx/<hash>`) | history, success screens, dApp | chain's official explorer |
| TrustWallet logo slug, DexScreener slug, CoinGecko platform id | logos, prices, add-token-by-contract | omit the entry (code falls back) |
| Default tokens (USDC, USDT, wrapped native): address + decimals, verified on explorer | `token-manager-defaults.js` | native token only |
| Swap support: which aggregators/DEXes serve this chain (1inch, Kyber, OpenOcean, Dodo, Portals, Fly, OKX, Uniswap-v2/v3 routers) | swap + Base-swap-bot maps | skip aggregators that do not list it |
| Bridge support: LI.FI / Rubic / Rango / Socket chain key, bridge token list | bridge | skip bridge if not listed |
| EIP-1559 yes/no, EIP-7702 yes/no | delegation (the gas engine detects 1559 live, no table) | 7702 = no |
| Block time / finality, public-RPC rate limits | polling intervals, "pending" timing | assume defaults |

Verification rules (when the sandbox has network access; otherwise use the default and say so): every RPC must answer
`eth_chainId` with the expected id and `eth_blockNumber` with a recent block; keep only RPCs that need no API key and
are HTTPS; token contract addresses must be checksummed (`ethers.getAddress`) and confirmed on the explorer, with
`decimals` read from the contract, never guessed; never invent a CoinGecko id (`cgId`) — look it up or omit it.

---

## 4. EVM chain checklist (verified against commit `341b911`, using Scroll `534352` as the probe)

Do the **Required** block for every EVM chain. Do **Feature** blocks only for features the chain really supports
(facts from section 3). Paths are under `frontend/scripts/` unless stated.

### 4.0 Start with the probe and copy existing shapes

```bash
python3 tools/chain_probe.py 534352 --sweep   # reference picture: a fully supported chain
python3 tools/chain_probe.py <your chainId>   # your chain: every REQUIRED line is MISSING before you start
```

Copy the shape of a neighbouring entry in each file (keep the file's own style). Shapes at commit `341b911`
(`Foo` = placeholder chain, id `12345`, native `ETH`):

```js
// #1 chain-config-and-rpc-fallback.js  (short id like 'scroll'; builtIn:true)
{ id: 'foo', chainId: 12345, emoji: '🟦', name: 'Foo', nativeSym: 'ETH', color: '#1d4ed8', builtIn: true,
  logoURI: 'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/foo/info/logo.png',
  rpcs: ['https://rpc.foo.example','https://foo.drpc.org'] },
// #2 page-home.html inline pill:   {chainId:12345, emoji:'🟦',name:'FOO', color:'#1d4ed8'},
// #3 send-state-and-chain-config.js:  12345: ['https://rpc.foo.example', ...],   and   12345: 'https://fooscan.io/tx/',
// #5 token-manager-defaults.js (native first, then stables; ids are '<slug>-native', '<slug>-usdc', ...)
{ id: 'foo-native', chainId: 12345, name: 'Ether', sub: 'ETH', icon: 'Ξ', color: '#1d4ed8', badge: '#1d4ed8',
  contract: '', decimals: 18, cgId: 'ethereum', cbPair: 'ETH-USD', isDefault: true, isNative: true },
{ id: 'foo-usdc', chainId: 12345, name: 'USD Coin', sub: 'USDC', icon: '$', color: '#10b981', badge: '#10b981',
  contract: '0x…checksummed…', decimals: 6, cgId: 'usd-coin', cbPair: 'USDC-USD', isDefault: true },
// #7 explorer maps are  { 12345: 'https://fooscan.io/tx/' }  (note: rpc-manager.js uses the explorer *base*, no /tx/)
// #10 InAppBrowserActivity.java:  m.put("0x3039", "foo");   // lower-case hex of 12345
```

Gotchas found while verifying this list:

- **Duplicate chain**: `getAllChains()` is `[...BUILTIN_CHAINS, ...loadCustomChains()]` with **no de-duplication**. A user
  who already added the same `chainId` as a custom chain would see it twice (and per-chain state could clash).
  When you add a built-in chain, make `getAllChains()` drop custom entries whose `chainId` is already built in
  (built-in wins) — in the same commit — and state it in the commit message.
- Id naming differs per feature on purpose: `BUILTIN_CHAINS` uses short ids (`eth`, `arb`, `matic`, `avax`),
  `_nxsw_NETWORKS` (swap) uses long ids (`ethereum`, `arbitrum`, `polygon`, `avalanche`), bridge uses numeric ids plus
  provider slugs. Follow each file's convention; never "unify" them.
- Persisted state keyed by chain id: `one_active_chain` (global), `one_chain_wallet_<address>` (per wallet),
  `one_custom_chains_<groupId>`, token cache `one_token_cache`. Adding a chain does not need a migration; removing or
  renumbering one does.
- `app/src/main/res/xml/network_security_config.xml` lists domains for documentation only (HTTPS is already enforced
  everywhere); add the chain's new RPC/explorer/aggregator domains to the matching comment group for consistency, it
  is not required for the chain to work.
- Home "All Networks" loops over every chain: each added chain adds RPC calls to every refresh. Prefer 2+ healthy RPCs.

### 4.1 Required — the chain appears and a plain wallet works

| # | File | What to add |
|---|---|---|
| 1 | `features/wallet/app-main/chain-config-and-rpc-fallback.js` | entry in `BUILTIN_CHAINS` (`id, chainId, emoji, name, nativeSym, color, builtIn:true, logoURI, rpcs[]`). Everything built on `getAllChains()` (81 call sites) then picks it up |
| 2 | `html-src/partials/page-home.html` (inline pill script, ~line 67) | add to the inline `CHAINS` array (first-paint pill; must match #1) |
| 3 | `features/wallet/app-main/send-state-and-chain-config.js` | `SEND_CHAIN_RPC[chainId]`, `SEND_CHAIN_EXPLORER[chainId]` |
| 4 | `features/wallet/app-main/add-token-by-contract-and-platform-lookup-part1.js` (RPC map ~65) and `…part2.js` (platform-name → chainId maps ~455, ~539, ~560) | RPCs + CoinGecko platform id / name → chainId |
| 5 | `features/wallet/app-main/token-manager-defaults.js` | block with native token + default tokens (`id: '<slug>-native'`, `chainId`, `cgId`, `contract`, `decimals`) |
| 6 | `features/wallet/app-main/price-cache-rpc-fallback-and-token-loading-part2.js` (`TW_CHAIN_SLUG`) and `core/sanitize-and-fetch.js` (`ONE_DS_CHAIN`, DexScreener slug) | logo + price-pair slugs |
| 7 | `features/wallet/app-main/tx-history-store-and-status.js` (~78), `tx-history-render.js` (explorer map ~67, `NAMES` ~81), `features/bridge/routes/bridge-balance-routes-and-explorers-part3.js` (~19) | explorer tx URL + display name |
| 8 | `shared/rpc-manager/rpc-manager.js` (explorer map ~401), `shared/rpc-manager/rpc-chain-map-and-default-chain.js` (`SYM_EMOJI`, only if the native symbol is new) | RPC manager rows |
| 9 | `features/web3/web3-bridge/web3-wallet-and-chain-lookup.js` (native symbols ~170, logo slug ~204, emoji ~225) and `web3-handle-request.js` (explorer map ~1395) | dApp provider / `wallet_switchEthereumChain` |
| 10 | `app/src/main/java/com/one/wallet/browser/InAppBrowserActivity.java` (`chainLogoFromId`, ~306: `m.put("0x<hex>", "<logo slug>")`) | native browser chain logo. Hex id is lower-case without leading zeros |
| 11 | `features/wallet/app-main/chainlist-rpc-import.js` | add to `HCP_POPULAR_CHAIN_IDS` / symbol→slug map only if it should be a "popular" chain in the picker |

### 4.2 Feature blocks (only when supported)

| Feature | Files |
|---|---|
| **Swap** | `features/swap/swap-wallet-drawer/swap-networks-tokens-and-dex-routers.js` (`_nxsw_NETWORKS` + router/WETH tables), `swap-chain-picker.js`, `swap-live-prices-and-quote-generation.js` (aggregator maps `INCH_CHAINS`, `KYBER_CHAIN`, `DODO_CHAINS`, `PORTALS_NET`, `FLY_NETS`, `OKX_CHAINS`), `swap/base-swap-bot/bsb-fetch-swap-quotes.js` (same aggregator maps) — add the chain only to maps of aggregators that list it |
| **Bridge** | `features/bridge/bridge-shared-helpers-and-chain-rpc.js` (chain list ~84), `bridge/providers/bridge-provider-config.js` (provider chain keys ~73/~92), `bridge/providers/bridge-quote-fetch-and-token-button-part1.js` (bridge token list ~49), `bridge/execute/bridge-wallet-panel-and-execute-part1.js` (RPCs ~105, provider slugs ~190/~322), `bridge/execute/bridge-exec-button.js` (colour ~13), `bridge/execute/bridge-success-overlay.js` (logo slugs), `bridge/pickers/bridge-chain-token-pickers-and-history-part3.js` (`_NAMES` ~33, `PRIORITY` ~302/~358), `bridge/history/bridge-history-dropdown.js` (`_NAMES` ~100) |
| **EIP-7702 delegation** | `features/wallet/delegation-modal/delegation-step-bar-and-eip7702-part2.js` (`DEL_NETWORK_NAMES`, `DEL_EIP1559_CHAINS`, explorers ~209–224) — only if the chain supports 7702 |
| **Transfer Hub / contract detect** | `features/transfer/transfer-hub/contract-verify-and-transfer-setup-part1.js` (RPC-URL regex → chainId ~537) |
| **CEX exchange screens** | `features/wallet/app-main/chart-exchange-klines.js` (~19 chain slug → CEX symbol), `features/exchange/deposit-modal/deposit-chain-fetchers.js` (~83) — only if the chain's native coin is on the exchanges |

### 4.3 Do not trust this list blindly — re-probe

The code base grows. After editing, run `python3 tools/chain_probe.py <chainId> --sweep` (the `OTHER FILES` list shows
files the probe does not know about), then also search by hand:

```bash
# numeric chainId of the newest similar chain, then your own chain, across everything except vendor/CHANGELOG
grep -rnI --exclude-dir=.git --exclude-dir=vendor --exclude=eruda.js --exclude=CHANGELOG.md '534352' frontend html-src app
grep -rnIE --exclude-dir=.git --exclude-dir=vendor --exclude=eruda.js --exclude=CHANGELOG.md '\b0x82750\b|\bscroll\b' app
# repeat with another chain id (324 zkSync, 59144 Linea) and make sure your chain id appears in the same files
```

Every file that lists an existing chain but not yours is either a feature your chain does not support (fine) or a
miss (fix it). Do not add the chain to `getAllChains()` consumers by hand — #1 already covers them.

### 4.4 Behaviour checks for an EVM chain

- The chain shows in the Home pill, in All Networks balance loops (one more RPC per refresh — keep `rpcs[]` healthy),
  Send/Receive, history, dApp `wallet_switchEthereumChain`, and the native browser chain logo.
- Phrase-imported and key-imported EVM wallets both see the chain (rule 4); no import step changes.
- A chain with an unknown logo/price must still render (name + native symbol, `—` for price).

---

## 5. New chain family (non-EVM)

Collect these facts first (look them up; the owner gives only the chain name). If a fact cannot be verified, take the
default and state it.

| Fact | Why | Default |
|---|---|---|
| Curve + derivation path from a BIP-39 phrase (SLIP-0010 ed25519, secp256k1 BIP-44, ...) and published test vectors | rule 2: phrase import must add the family | the wallet ecosystem's most common path (Phantom/Tonkeeper/Sui Wallet style) |
| Address format, checksum, validation rule; secret-key export formats | rule 3, address inputs, QR | the official SDK's rules |
| RPC protocol (JSON-RPC, REST, gRPC-web), ≥ 2 public HTTPS endpoints, rate limits | balances, send | pick keyless endpoints |
| Fee model, tx format, signing scheme, confirmation/finality, min-balance/rent rules | send flow, "max" button | follow the chain's docs |
| Token standard(s), metadata + price sources (CoinGecko id, DexScreener slug, official lists) | home cards, prices | native token only |
| Explorer URLs (tx, address), logo | history, success screens | official explorer |
| Swap aggregator and bridge support (Jupiter-style, LI.FI chain key) | swap/bridge hooks | skip the feature |
| dApp standard (Wallet Standard, injected provider spec) and WalletConnect namespace + CAIP-2 id | dApp browser, WC | skip, note as follow-up |
| QR / payment-URI scheme (e.g. `solana:` Pay) | `features/scan/qr-classify.js` | bare address only |
| Library needed (exact version, license, size) | vendoring rules below | none: hand-build |

Also: the per-wallet chain memory (`_chainKeyForWallet`) derives an EVM address from the key, so it is EVM-only. A new
family needs its own persisted selection (`one_<family>_selected_v1`) and must not write into the EVM keys.

The EVM stack is hard-wired (`ethers.Wallet`, `0x` regexes, numeric `chainId`, `JsonRpcProvider`). A new family is a
**parallel plug-in**, never pushed through EVM code paths. The complete worked blueprint is
[`solana-integration-report.md`](solana-integration-report.md) (read it fully; it was analysed on this code base) with
the amendments in section 7. Reuse its structure for any family:

1. **Namespace + folder**: `frontend/scripts/features/<family>/` (+ `styles/features/<family>/`,
   `html-src/partials/<family>/`), one global `window.<FAM>`, everything in IIFEs (shared global scope!), every file
   referenced once in `html-src/index.src.html` at the position described in the Solana report §5.
2. **Family descriptor** with a numeric UI chain id that cannot collide with EVM ids, `family: '<id>'`, symbol,
   decimals, explorer URLs, CAIP-2 id. Never add it to `BUILTIN_CHAINS`/`getAllChains()`.
3. **Key material**: derive from the same BIP-39 phrase (rule 2) with the family's standard path; parse the family's
   secret-key formats; encrypted store `one_<family>_groups_v1` with `linkedGroupId`; extend the storage guard in
   `key-privacy/fresh-key-helpers-and-storage-guard.js` for the family's raw-key shape; hook the unlock/lock paths in
   `features/wallet/lock-security.js`; mirror wipe/reset logic.
4. **Family registry** `window.ChainFamilies` (introduced with the first non-EVM family, `ChainFamilies.register(adapter)`),
   so core screens ask the registry instead of hard-coding families. Adapter contract (all optional except `id`,
   `chain`, `isAddress`, `deriveFromPhrase`, `parseSecret`, `store`):

   ```js
   { id, chain:{id, chainId, name, nativeSym, emoji, color, decimals, explorerTx, explorerAddr},
     isAddress(str), deriveFromPhrase(phrase, index), parseSecret(str), store,
     home:{ load(session), refresh() },          // renders this family's tokens into Home / All Networks
     rpc:{...},                                  // endpoints for the existing Custom RPC drawer
     // Send / Swap / Bridge / Receive are NOT screens of the family: they are branches of the existing screens (rule 10)
     dapp:{ handle(method, params, origin) }, walletconnect:{ namespace } }
   ```
5. **Hook points** (small `if (family …) return FAM.…` branches at the top of existing entry points): chain pill picker,
   `setActiveChain`, `_loadTokensImpl` (All Networks asks each family for a section), refresh/pull-to-refresh, receive,
   send entry + QR classify, swap network list, bridge chain pickers, history + explorer map, dApp provider injection in
   `InAppBrowserActivity.java`, WalletConnect namespace. Exact files: Solana report §7.
6. **Guards**: `_makeProvider` / `_withRpcFallback` / `_getProviderWithFallback` throw for the family's chain id; EVM-only
   features (Transfer Hub batch tools, 7702, Base swap bot, CEX engine) never see the family.
7. **Libraries**: vendor at most one SDK as `frontend/vendor/<name>.js` (pinned exact version, ≥ 14 days old, MIT/Apache),
   reuse `ethers` for BIP-39/HMAC where possible, hand-build small instruction layouts instead of vendoring big SDKs.
8. **Tests**: `tools/<family>-selftest.js` (offline node: derivation vectors, address validation, tx build/sign,
   mocked RPC) wired into CI next to `wc-selftest.js`.

9. **Chain lists (rule, since the Solana existing-UI PR):** a family appears in the app through
   `getPickerChains()` (every list shown to the user) and `getChainInfo()` (every lookup by id), both in
   `scripts/shared/chain-pickers.js`; it is never added to `getAllChains()`. Classify each `getAllChains()` call site as
   A (picker → `getPickerChains()`), B (lookup → `getChainInfo()`) or C (EVM iteration → leave it), like
   [solana-chain-sites.md](solana-chain-sites.md). EVM-only features keep `getAllChains()` so the family never shows a
   broken row there.
10. **No pages of its own:** the family works through the existing screens (Home, wallet groups, Receive, Send, Swap,
   Bridge, History, Custom RPC, Manage tokens, in-app browser, Connected apps). Each screen gets one early
   `if (ChainFamilies.isFamilyChain(id)) return <adapter>…` branch and, at most, a few hidden elements inside its own
   overlay; the EVM path below the branch and the EVM layout stay unchanged. With the family's flag off the app must be
   exactly the EVM app. Solana's adapters (`SendSol`, `SwapSol`, `BridgeSol`, `TmSol`, `ThSol`, `SOL.home`, `SOL.ui`,
   `SOL.browser`) are the pattern; see [solana.md](solana.md).

Order of work for a family: foundations + store → wallet UI (import by phrase auto-adds, key import asks family) →
Home + Receive → Send → Swap → Bridge → dApp → WalletConnect → docs/polish. One commit per phase.

---

## 6. Verify, ship, hand off

Run before every commit (all must pass):

```bash
python3 tools/build_html.py --check
python3 tools/check_assets.py          # also runs node --check on every non-vendor JS
node tools/wc-selftest.js
node tools/<family>-selftest.js        # when a family has one
```

- Add one `CHANGELOG.md` entry under `## [Unreleased]` → `### Added` (bold title + one long explanatory sentence).
- Commit style: `feat(<chain>): …` / `fix(<chain>): …`. Describe wallet-logic / key-handling changes explicitly.
- EVM chain: `python3 tools/chain_probe.py <chainId>` must end with `0 REQUIRED file(s) missing`.
- The sandbox usually cannot reach the chain's RPC/aggregators: verify with mocks/fixtures and list in the final message
  which flows need an on-device test.
- On-device test list to hand the owner for an EVM chain: pill shows the chain; All Networks includes it; native +
  default tokens show balances and prices; Send a small amount and open the history explorer link; Receive;
  a dApp can `wallet_switchEthereumChain` to it and shows the right logo; Swap/Bridge list it (only if you added them);
  a phrase-imported and a key-imported wallet both see it; an already-installed app with the chain added as a custom
  chain shows it once.
- Final message: what was added, which feature blocks were skipped and why, assumptions, on-device test list, branch /
  PR link, token rotation reminder, and the continue-prompt below.

### Continue-prompt (paste at the end of your final message)

> Repo `mainnetwallet/One-Wallet`, branch `<branch>` (last commit `<sha>`). Read `docs/adding-a-chain.md` and
> continue adding **<chain>**. Done so far: <list>. Remaining: <list>. Do not ask questions; follow the guide.
> Token: `<owner pastes a fresh token>`.

---

## 7. Amendments to the Solana brief (these override it)

`solana-integration-report.md` was written before rules 1–4 above were decided. Where they conflict, **this file wins**:

| Brief | Now |
|---|---|
| D2: Solana wallets in a separate store, unrelated to EVM groups | Still a separate encrypted store (keeps EVM shape intact) **but linked** by `linkedGroupId` + aligned wallet index; phrase import/create writes EVM **and** Solana in one atomic action; key import asks the family |
| §7.2 "Solana wallets" row beside Import/Create | Import/Create stay the single entry points. Phrase tab = all families; key tab has a family selector (EVM / Solana) |
| D14: All Networks stays EVM-only | All Networks includes Solana (and later families) for the selected group; totals include them |
| §7.3 selection persisted separately (`one_sol_selected_v1`) | Selecting a group sets every family's selection together; `one_sol_selected_v1` is only the Solana side of that selection |
| Phase order P1 | P1 must also add: auto-derive Solana for existing phrase groups after unlock; group picker shows union; "not in this wallet" state per family |

Unchanged: D1, D3–D13, D15, D16, derivation recipe and test vectors (§8), security checklist (§11).
