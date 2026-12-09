# Solana UI parity with EVM

Goal: the Solana chain must look and behave exactly like the EVM chains in One Wallet (same screens, same sheets,
same pickers). The Solana engine (`SOL.*`, see [solana.md](solana.md)) stays; the screens are moved onto the EVM
markup / classes, and Solana is finally selectable in the EVM chain pickers.

T0-T1 landed in PR #13 (`feat/solana-ui-parity`). From T2 on the work continues in PR #14 (`feat/solana-evm-ui`,
branched from `feat/solana-ui-parity`), one commit per task (`ui-parity(Tn): ...`), pushed as soon as each task is done.
Each commit ticks its box here. Rule of thumb: Solana must behave like switching ETH -> BNB, same screens, no
Solana-only UI unless it is needed.
To resume in a new chat: read this file and `git log`, take the first unchecked task.

## Findings (before the work)

- Home reuses the EVM classes already.
- Send page reuses `send-overlay` classes, but its token sheet, recipient sheet and confirm sheet use Solana-only
  `sol-sheet` / `sol-cf-*` / `sol-act` styles and a separate fee row (`sol-tiers`). EVM: `send-flow/send-confirm.html`,
  `send-token-sheet.js`, `send-from-wallet-picker.js`, `send-to-address-picker.js`.
- Swap: EVM is a real page (`page-swap.html`: sw-box FROM/TO, chain button, wallet button, History, settings,
  `sw-confirm-modal`, `sw-success-overlay`, `sw-tx-progress`). Solana swap is a separate full-screen overlay copied
  from the Send page (`partials/solana/sol-swap-overlays.html`).
- Bridge: same problem (`page-bridge.html` + bridge overlays vs `partials/solana/sol-bridge-overlays.html`).
- Solana is not in the EVM chain pickers (`swap-chain-picker.js`, `_nxsw_NETWORKS`, bridge pickers); it is only
  reachable from the Home pill.

## Rules

- Markup in `html-src/` only; never commit `frontend/index.html`; keep script load order.
- EVM behaviour must not change. Solana code stays a no-op without a Solana wallet or with the flag off.
- Reuse EVM markup / classes / functions; prefer `ChainFamilies` adapter hooks over `if solana` inside EVM files.
- Before every commit: `python3 tools/build_html.py --check`, `python3 tools/check_assets.py`,
  `python3 tools/build_html.py`, `node tools/wc-selftest.js`, `node tools/sol-selftest.js`,
  `node tools/sol-dapp-selftest.js`, `node tools/sol-wc-selftest.js`.

## Tasks

- [x] T0  This file, branch, PR.
- [x] T1  Send: token sheet, recipient sheet, from-wallet picker and confirm sheet use the EVM ones; fee row looks like the EVM fee row (four Solana tiers inside); same success overlay.
- [ ] T2  Swap: Solana swap uses the EVM swap page layout (FROM/TO boxes, header chain + wallet buttons, History, settings, token picker, confirm modal, tx-progress, success overlay). Engine stays `SOL.swap`.
- [ ] T3  Bridge: same for Bridge (EVM bridge layout, route card, "all routes" sheet, confirm, success overlay). Engine stays `SOL.bridge`.
- [ ] T4  Wallet pickers + Receive: Solana wallet / group picker and Receive sheet use the EVM wallet drawer and receive-modal designs.
- [ ] T5  Wallet management screens (create / import / group detail / rename / export) match the EVM wallet-group screens.
- [ ] T6  Solana in the EVM chain pickers (swap, bridge, send token chain) as a normal network; same EVM page, quote / execute / send routed to `SOL.*` through `ChainFamilies` adapter hooks.
- [ ] T7  Cleanup: remove unused `sol-sheet` / `sol-cf` / `sol-ov` CSS + markup, light-mode check, accessibility labels, CHANGELOG, docs/solana.md, final checks; mark PR ready (do not merge).
- [ ] T8  (optional) Bridge EVM -> Solana destination, Home token search for Solana cards, Transfer Hub guard while the Solana pill is selected.

## Notes per finished task

- T0: progress file created, PR opened (#13). PR #14 opened for T2 onward on `feat/solana-evm-ui`.
- T1: Solana Send page now uses the EVM pieces. Token sheet = EVM `send-sheet` / `sw-tp-*` rows (search, Paste, chip row, highest value first, swipe-to-close). FROM / TO pickers = the EVM right-hand drawers filled by the shared `WDU.renderList` (new optional `addrOf`); Solana recents sit above the groups. Confirm sheet = the EVM `#send-confirm-sheet` (new `showSendConfirmShell()` + `window.SendConfirmOwner` guard + `#csheet-extra` slot for rent / total / notes / status). Fee row = EVM `send-fee-row` with the four speeds as `send-gas-pill` chips. Success overlay was already `_sndSsoOpen`. Android Back closes Solana drawer / sheet / page in order. Assumption: wallet USD values in the drawers are off for Solana (`values:false`) until a Solana balance source feeds WUV.
