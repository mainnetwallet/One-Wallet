# Solana chain-list call sites (`getAllChains()`)

Solana is a *chain family* (see `docs/adding-a-chain.md`): it is never part of `getAllChains()` because EVM-only code iterates that
list with ethers providers, balances and RPC loops. Every call site of `getAllChains()` is therefore classified:

- **A** list shown to the user (picker, filter, tabs) → switch to `getPickerChains()` (EVM list + registered family chains).
- **B** lookup by chain id for name / logo / explorer / native symbol → switch to `getChainInfo()` (family-aware).
- **C** EVM iteration or EVM-only feature (RPC, providers, delegation, saved contracts, Chainlist) → leave on `getAllChains()`;
  Solana must never appear there. Where a Solana branch is needed it is an early `if (ChainFamilies.isFamilyChain(id))` in the caller.

Counted by `grep -rn "getAllChains()" frontend/scripts` on `main` after PR #12: **77** call sites in code (the brief said 85; comments, the
definition and `sol-core.js` are not counted) — A: 9, B: 27, C: 41 (after the re-classifications noted in the rows).

**P15 final check:** every row below is `[x]`. Re-counted on the last commit: 61 `getAllChains()` code sites are left (all class C
or EVM-only features), 11 call sites read `getPickerChains()` and 15 read `getChainInfo()` (the helper file itself excluded).

Status: `[x]` = handled (or C = deliberately left alone), `[ ]` = lands in the phase named in the Phase column. Line numbers are those of `main`; a handled site no longer calls `getAllChains()`, and edits shift later lines.

| Done | Class | Phase | Site | Note |
|---|---|---|---|---|
| [x] | A | P7 | `features/swap/swap-wallet-drawer/swap-chain-picker.js:24` | swap chain picker list (P7: `getPickerChains()`) |
| [x] | A | P7 | `features/swap/swap-wallet-drawer/swap-key-input-init-and-token-box.js:47` | swap token box chain list (P7: `getPickerChains()`) |
| [x] | A | P7 | `features/swap/swap-wallet-drawer/swap-window-exports-and-init.js:74` | swap init chain list (P7: `getPickerChains()`) |
| [x] | A | P12 | `features/wallet/app-main/browser-wallet-drawer.js:90` | chain list handed to InAppBrowserActivity |
| [x] | A | P2 | `features/wallet/app-main/home-chain-picker-and-custom-chain.js:81` | Home chain picker list (replaces the special Solana row) |
| [x] | C | P5 | `features/wallet/app-main/rpc-alchemy-integrators-and-chain-picker-part3.js:176` | Profile stats chain picker: EVM-only statistics, Solana not listed (re-classified from A) |
| [x] | C | P5 | `features/wallet/app-main/rpc-alchemy-integrators-and-chain-picker-part3.js:209` | Profile stats chain picker: EVM-only statistics, Solana not listed (re-classified from A) |
| [x] | C | P5 | `features/wallet/app-main/rpc-alchemy-integrators-and-chain-picker-part3.js:261` | Profile stats chain picker: EVM-only statistics, Solana not listed (re-classified from A) |
| [x] | A | P5 | `features/wallet/app-main/send-token-sheet.js:117` | Send token sheet chain tabs |
| [x] | A | P5 | `features/wallet/app-main/token-chain-picker-and-send-selected-box-part2.js:8` | Send chain picker list |
| [x] | C | P11 | `features/wallet/app-main/token-chain-picker-modal.js:25` | EVM platform lookup for CoinGecko results; a Solana search branches off in onTmSearch() before it (re-classified from A) |
| [x] | A | P11 | `features/wallet/app-main/token-manager.js:99` | token manager chain list (P11: `getPickerChains()`) |
| [x] | A | P11 | `shared/custom-rpc/custom-rpc-drawer.js:61` | Custom RPC drawer chain list (P11: `getPickerChains()`, Solana endpoints from the family adapter) |
| [x] | C | P14 | `shared/rpc-manager/rpc-manager.js:359` | this is the Transfer Hub chain list (`getAllTHChains`), EVM tools: re-classified from A, P14 decides per tool |
| [x] | B | P11 | `features/bridge/history/bridge-history-dropdown.js:97` | bridge history chain name |
| [x] | B | P11 | `features/bridge/pickers/bridge-chain-token-pickers-and-history-part3.js:30` | bridge picker chain lookup |
| [x] | C | P9 | `features/bridge/pickers/bridge-chain-token-pickers-and-history-part3.js:286` | adds the Home EVM chain to the LiFi list; Solana comes from `BridgeSol.list` (re-classified from B) |
| [x] | B | P7 | `features/swap/swap-wallet-drawer/swap-get-tokens-and-set-chain.js:91` | swap set-chain lookup (P7: a Solana swap returns its own token list before this EVM lookup) |
| [x] | C | P11 | `features/wallet/app-main/add-token-by-contract-and-platform-lookup-part1.js:292` | EVM token search / add; a Solana mint never reaches it (re-classified from B) |
| [x] | C | P11 | `features/wallet/app-main/add-token-by-contract-and-platform-lookup-part2.js:54` | EVM token search / add; a Solana mint never reaches it (re-classified from B) |
| [x] | C | P11 | `features/wallet/app-main/add-token-on-chain.js:256` | EVM token search / add; a Solana mint never reaches it (re-classified from B) |
| [x] | B | P2 | `features/wallet/app-main/home-chain-bar-and-boot.js:15` | Home pill name / logo |
| [x] | B | P2 | `features/wallet/app-main/home-chain-bar-and-boot.js:55` | Home pill name / logo |
| [x] | B | P2 | `features/wallet/app-main/price-cache-rpc-fallback-and-token-loading-part2.js:346` | All Networks card chain badge |
| [x] | B | P2 | `features/wallet/app-main/price-cache-rpc-fallback-and-token-loading-part3.js:78` | empty-state chain emoji |
| [x] | B | P5 | `features/wallet/app-main/send-flow-pickers-and-confirm-part2.js:152` | Send fee row symbol / chain |
| [x] | B | P5 | `features/wallet/app-main/send-flow-pickers-and-confirm-part2.js:180` | Send fee row symbol / chain |
| [x] | B | P5 | `features/wallet/app-main/send-flow-pickers-and-confirm-part3.js:50` | Send confirm chain name / explorer link |
| [x] | B | P5 | `features/wallet/app-main/send-flow-pickers-and-confirm-part3.js:521` | Send confirm chain name / explorer link |
| [x] | B | P5 | `features/wallet/app-main/send-flow-pickers-and-confirm-part3.js:523` | Send confirm chain name / explorer link |
| [x] | B | P5 | `features/wallet/app-main/send-flow-pickers-and-confirm-part3.js:524` | Send confirm chain name / explorer link |
| [x] | B | P5 | `features/wallet/app-main/send-token-sheet.js:90` | chain name map |
| [x] | B | P5 | `features/wallet/app-main/token-chain-picker-and-send-selected-box-part2.js:35` | Send chain name / native symbol / logo |
| [x] | B | P5 | `features/wallet/app-main/token-chain-picker-and-send-selected-box-part2.js:79` | Send chain name / native symbol / logo |
| [x] | B | P5 | `features/wallet/app-main/token-chain-picker-and-send-selected-box-part2.js:159` | Send chain name / native symbol / logo |
| [x] | B | P5 | `features/wallet/app-main/token-chain-picker-and-send-selected-box-part2.js:213` | Send chain name / native symbol / logo |
| [x] | C | P7 | `features/wallet/app-main/token-chart-swap-navigation.js:39` | EVM token chart -> swap (Solana cards have no chart sheet; re-classified from B) |
| [x] | B | P11 | `features/wallet/app-main/token-manager.js:15` | selected chain header |
| [x] | C | P11 | `features/wallet/app-main/token-removal-and-manager-list.js:18` | EVM token rows only; Solana returns earlier through `TmSol` (re-classified from B) |
| [x] | C | P11 | `features/wallet/app-main/token-removal-and-manager-list.js:125` | EVM token rows only; Solana returns earlier through `TmSol` (re-classified from B) |
| [x] | C | P11 | `features/wallet/app-main/token-removal-and-manager-list.js:139` | EVM token rows only; Solana returns earlier through `TmSol` (re-classified from B) |
| [x] | C | P7 | `features/wallet/app-main/token-swap-sheet.js:41` | EVM token action sheet (re-classified from B) |
| [x] | B | P11 | `features/wallet/app-main/tx-history-render.js:58` | History row chain name / explorer |
| [x] | B | P11 | `features/wallet/app-main/tx-history-render.js:79` | History row chain name / explorer |
| [x] | B | P12 | `features/web3/web3-bridge/web3-wallet-and-chain-lookup.js:221` | emoji / name lookup for the in-app browser chain |
| [x] | B | P12 | `features/web3/web3-bridge/web3-wallet-and-chain-lookup.js:231` | emoji / name lookup for the in-app browser chain |
| [x] | B | P11 | `shared/custom-rpc/custom-rpc-drawer.js:127` | chain lookup in drawer |
| [x] | B | P11 | `shared/custom-rpc/custom-rpc-drawer.js:158` | chain lookup in drawer |
| [x] | B | P11 | `shared/custom-rpc/custom-rpc-store.js:29` | chain name for RPC store key |
| [x] | B | P11 | `shared/rpc-manager/rpc-manager.js:392` | `getTHExplorer`: a family chain returns its own explorer first |
| [x] | C | P10 | `features/bridge/execute/bridge-wallet-panel-and-execute-part1.js:129` | EVM source RPC lookup; Solana branch added before it |
| [x] | C | P10 | `features/bridge/execute/bridge-wallet-panel-and-execute-part1.js:150` | EVM source RPC lookup; Solana branch added before it |
| [x] | C | P9 | `features/bridge/providers/bridge-quote-fetch-and-token-button-part2.js:274` | EVM custom-chain RPC fallback for quotes |
| [x] | C | P14 | `features/transfer/transfer-hub/core-contracts-and-wake-lock-part3.js:75` | saved contracts are EVM-only |
| [x] | C | P14 | `features/transfer/transfer-hub/multikey-native-saved-contracts.js:181` | saved contracts are EVM-only |
| [x] | C | P14 | `features/transfer/transfer-hub/token-saved-contracts.js:252` | saved contracts are EVM-only |
| [x] | C | - | `features/wallet/app-main/chain-config-and-rpc-fallback.js:93` | getChainRpcs: EVM RPC list |
| [x] | C | - | `features/wallet/app-main/chainlist-rpc-import.js:24` | adding EVM chains from Chainlist: duplicate check against EVM ids only |
| [x] | C | - | `features/wallet/app-main/chainlist-rpc-import.js:43` | adding EVM chains from Chainlist: duplicate check against EVM ids only |
| [x] | C | - | `features/wallet/app-main/chainlist-rpc-import.js:183` | adding EVM chains from Chainlist: duplicate check against EVM ids only |
| [x] | C | - | `features/wallet/app-main/home-chain-picker-and-custom-chain.js:205` | custom chain add: duplicate id check against EVM ids |
| [x] | C | P5 | `features/wallet/app-main/send-state-and-chain-config.js:64` | EVM RPC-failure message |
| [x] | C | P14 | `features/wallet/delegation-modal/delegation-chain-picker.js:34` | delegation is EVM-only: Solana never listed |
| [x] | C | P14 | `features/wallet/delegation-modal/delegation-chain-picker.js:91` | delegation is EVM-only: Solana never listed |
| [x] | C | P14 | `features/wallet/delegation-modal/delegation-steps-and-chain-sync.js:99` | delegation is EVM-only |
| [x] | C | P13 | `features/walletconnect/wc-engine.js:72` | WalletConnect eip155 chains; Solana namespace is separate (sol-walletconnect.js) |
| [x] | C | P13 | `features/walletconnect/wc-engine.js:75` | WalletConnect eip155 chains; Solana namespace is separate (sol-walletconnect.js) |
| [x] | C | P12 | `features/web3/web3-bridge/web3-handle-request.js:125` | EVM injected provider (wallet_switch/addEthereumChain); Solana uses sol-provider.js |
| [x] | C | P12 | `features/web3/web3-bridge/web3-handle-request.js:166` | EVM injected provider (wallet_switch/addEthereumChain); Solana uses sol-provider.js |
| [x] | C | P12 | `features/web3/web3-bridge/web3-handle-request.js:633` | EVM injected provider (wallet_switch/addEthereumChain); Solana uses sol-provider.js |
| [x] | C | P12 | `features/web3/web3-bridge/web3-handle-request.js:667` | EVM injected provider (wallet_switch/addEthereumChain); Solana uses sol-provider.js |
| [x] | C | P12 | `features/web3/web3-bridge/web3-handle-request.js:1366` | EVM injected provider (wallet_switch/addEthereumChain); Solana uses sol-provider.js |
| [x] | C | P12 | `features/web3/web3-bridge/web3-wallet-and-chain-lookup.js:104` | EVM dapp RPC / native symbol / logo lookup |
| [x] | C | P12 | `features/web3/web3-bridge/web3-wallet-and-chain-lookup.js:156` | EVM dapp RPC / native symbol / logo lookup |
| [x] | C | P12 | `features/web3/web3-bridge/web3-wallet-and-chain-lookup.js:191` | EVM dapp RPC / native symbol / logo lookup |
| [x] | C | - | `shared/chain-families.js:24` | registry collision check: must stay EVM-only |
| [x] | C | P14 | `shared/delegated-stat-click.js:41` | delegation stat (EIP-7702, EVM only) |

## Direct `BUILTIN_CHAINS` readers (same rule)

| Done | Class | Phase | Site | Note |
|---|---|---|---|---|
| [x] | B | P2 | `features/wallet/app-main/home-chain-bar-and-boot.js:55` | fallback `BUILTIN_CHAINS[0]` stays; the lookup is `getChainInfo()` |
| [x] | C | P11 | `features/wallet/app-main/token-removal-and-manager-list.js:155` | EVM token rows only; Solana returns earlier through `TmSol` (re-classified from B) |
| [x] | A | P2 | `features/wallet/app-main/home-chain-picker-and-custom-chain.js:81` | `_walletReady ? getPickerChains() : BUILTIN_CHAINS` |

## Helpers (P1)

`frontend/scripts/shared/chain-pickers.js` (loaded right after `chain-families.js`): `getPickerChains()`, `getChainInfo(chainId)`,
`isFamilyChain(chainId)`, `familyOf(chainId)`; the registry also exposes `ChainFamilies.isFamilyChain` / `ChainFamilies.familyOf`.
Family rows sit after the built-in EVM chains and before custom chains; with `localStorage.one_solana_enabled = '0'` no family is
registered, so `getPickerChains()` equals `getAllChains()` and every branch is off.

## Transfer Hub (P14): what Solana can do there

The Transfer Hub tools are built on pasted raw private keys, ethers providers and EVM contracts. They list networks through
`getAllTHChains()` (built from `getAllChains()`), which never contains Solana, so a tool that is left alone never shows a broken
Solana row. The decision per tool:

| Tool | Solana | How |
|---|---|---|
| Balance Check | **supported** | the tool's own network picker (`thRenderChainList`, section `balanceCheck` only) lists Solana; addresses or secret keys give the SOL balance, or the balance of one SPL mint (verified on chain first); read-only (`window.ThSol`, `transfer-hub-solana.js`) |
| Phrase to Key | **supported** | a Solana path in the existing "Derivation path" box (`m/44'/501'/0'/0'` Phantom, `m/44'/501'/0'` legacy) shows base58 addresses and 64-byte base58 keys on the same screen; any other `m/44'/501'/..` path is refused, never derived as EVM |
| Key to Address | **supported** | a pasted 64-byte Solana secret key (base58 or `[..]` JSON) shows its address; the key is not kept |
| Batch Transfer, Multi Key Native, Wallet to Wallet, Self Transfer | unsupported | they sign with pasted keys and EVM batch / token contracts; the Solana rule is that a secret leaves the store only through `SOL.store.keypairFor`. Solana sends are Send / Swap / Bridge |
| NFT Transfer, Token Approval Manager, Withdraw Manager | unsupported | EVM-only concepts (ERC-721/1155, ERC-20 allowances, saved withdraw contracts) |
| Delegation (EIP-7702), Exchange deposit / withdraw, Base swap bot | unsupported | EVM-only; they keep `getAllChains()` |

`tools/sol-selftest.js` (P14 block) checks that no other Transfer Hub file mentions `ThSol`, `getPickerChains()` or `isFamilyChain()`,
and that `getAllTHChains()` never lists Solana. The "not available for Solana yet" toasts the brief mentioned do not exist on `main`
(grep found none outside `features/solana/`), so nothing had to be replaced.
