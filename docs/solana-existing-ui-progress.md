# Solana existing-UI progress

Branch `feat/solana-existing-ui` (PR: "feat(solana): Solana as a chain in the existing UI"). One commit per phase, named
`feat(solana-ui): P<n> <title>`. The next phase is the highest finished P + 1. Status is `done` only when the checks passed
and the phase is pushed; `partial` means the safe part is pushed and the gap is listed under "Open items carried forward".

| Phase | Status | Commit | Notes |
|---|---|---|---|
| P1 Chain-list foundation | done | see `git log` | `shared/chain-pickers.js` (`getPickerChains`, `getChainInfo`, `isFamilyChain`, `familyOf`), `ChainFamilies.isFamilyChain/familyOf`, `docs/solana-chain-sites.md` (77 sites: A 14, B 36, C 27), self-test cases in `tools/sol-selftest.js` |
| P2 Home and balances through the existing list | partial | see `git log` | Home chain picker = `getPickerChains()` (special Solana row gone, token count / subtitle come from the family adapter: `SOL.family.home`, `chain.sub`); pill + boot use `getChainInfo()`; **All Networks now lists Solana cards below the EVM cards in the same `#token-list`, same total (`_recalcPortfolioTotal`), same chain badge, Home search filters them (`data-search`)**, Solana side follows the Home group's linked Solana group (`followEvmGroup`); hooks: `loadTokens` -> `SOL.home.afterLoad`, `silentPriceRefresh`, `_applyCardOrder`, EVM cleanup guard. Tests in `tools/sol-selftest.js` |
| P3 Wallet screens merged into the existing ones | partial | see `git log` | Group list / detail / Manage modal: Solana-only groups are `wg-card`s in `#wg-list` and items in `#wgm-list` (`SOL.ui.appendGroupCards/appendManagerItems/extraCounts`), they open the existing `#wgd-overlay` (`SOL.ui.openSolOnlyDetail`), linked Solana wallets are extra rows under the EVM rows (`SOL.ui.appendLinkedRows`), Copy all addresses / keys / phrases include the Solana side (`SOL.ui.addressList/secretsText/phrasesText`, `overlay.dataset.solGroupId`); removed `sol-wgd-overlay`, `sol-wg-section`, `sol-wg-stats`, `wgd-sol-btn`. Wallet drawers (Home/Swap/Browser/Send/Bridge/Transfer): **not merged yet**, see open items |
| P4 Receive and address lists | done | see `git log` | Existing Receive modal (`receive-modal.js`) has a Network selector (`#receive-net-select`: EVM networks / Solana, shown only when both kinds of wallets exist, `receiveOnNetworkChange`), Solana branch via `SOL.ui.rcvGroups/rcvWallets/rcvSelected`, `_rcvIsSol()`; Home pill on Solana opens it on Solana. `cwCopyAll`, `copyAllAddresses`, `openAddrListModal` add linked Solana wallets (`SOL.ui.addressesForGroups/appendAddrItems`). Removed `sol-receive-overlay`, `SOL.ui.openReceive/closeReceive/copyReceive`, `.sol-qr`/`.sol-rcv-addr` CSS |
| P5 Send, part 1 (SOL) | done | see `git log` | new `features/wallet/app-main/send-flow-solana.js` (`window.SendSol`) drives the existing Send page, From/To drawers (`SOL.ui.renderDrawer`), token sheet, confirm sheet and success card; every send-*.js function takes one early branch; old `sol-send.js` + `sol-send-overlays.html` removed here (planned for P6) |
| P6 Send, part 2 (SPL, QR, extras) | done | see `git log` | SPL tokens, rent / Token-2022 notes, Recent group in the To drawer, QR + Solana Pay into the same screen; tests in `tools/sol-selftest.js` (P5/P6 block). `sol-send.css` stays (swap / bridge sheets still use its classes until P8 / P10) |
| P7 Swap, part 1 (picker, tokens, balances) | todo | | |
| P8 Swap, part 2 (quote, review, execute) | todo | | |
| P9 Bridge, part 1 (Solana as source) | todo | | |
| P10 Bridge, part 2 (EVM to Solana) | todo | | |
| P11 History, explorers, RPC, token manager | todo | | |
| P12 In-app browser | todo | | |
| P13 WalletConnect and connected sites | todo | | |
| P14 Transfer Hub, tools, remaining entry points | todo | | |
| P15 Cleanup, docs, final checks, ready PR | todo | | |

## Decisions made without asking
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

## Open items carried forward
- P6: the Home pill still has its own wallet picker (`sol-wpick-overlay`) and header strip; move into the Home wallet drawer with `SOL.ui.renderDrawer` in P11.
- P4: the Connected-wallets drawer (WDU list, group/key based) and Solana-only groups in the EVM group selection (`selectedGroupIds`) are still EVM-only; Copy all / address list include only the linked Solana wallets of selected EVM groups, and only for whole groups (a per-key selection is by EVM key). Handled together with the drawer helper (P5).
- P3 -> P5/P7/P9/P12: the WDU wallet drawers (`WDU.renderList`, group/key based) still list EVM groups only. Each flow that gets a Solana branch adds the Solana wallets to its own drawer (Send P5, Swap P7, Bridge P9, in-app browser P12); the Home pill keeps `sol-home-head` + `sol-wpick-overlay` until a Home drawer section exists (P5 builds a shared `SOL.ui.appendDrawerSection(container, opts)` helper and Home switches to it).
- P2 -> P3: the Solana pill still shows the `.sol-home-head` strip (wallet name, copy, receive) and opens the `sol-wpick-overlay` wallet picker; both go away when the existing Home wallet drawer lists linked Solana wallets (P3), then `SOL.home.openPicker/renderPicker` and `sol-home-overlays.html` (wallet part) are deleted.
- P2 -> P11: the Solana pill's MANAGE button still opens `sol-tm-overlay` (add / remove a mint); it moves into the existing token manager (P11), then the overlay and `SOL.home.openManage/addFromInput` are deleted.
- P2 -> P7/P8: Solana cards are built by `SOL.home` with the same DOM and CSS classes as `renderTokenCard` (not by calling it: that function is bound to EVM token objects, `showTokenSwapSheet(t)` and the EVM delete sheet). Tapping a Solana card does nothing yet; the existing token swap sheet gets a family branch in P7.
- P2: when the Home pill is on Solana the Home buttons for Send / Receive / Swap / Bridge still use the PR #12 guards (`SOL.home.notYet`, `SOL.swap.fromHome`, `SOL.bridge.fromHome`); they are replaced phase by phase (P4 Receive, P5 Send, P8 Swap, P10 Bridge).
