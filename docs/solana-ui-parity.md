# Solana UI parity with EVM

Goal: Solana (and any later chain family) uses the same screens as the EVM networks. Switching from Ethereum to
Solana should feel exactly like switching from Ethereum to BNB Chain: same pages, same sheets, same animations. Only
the engine behind them changes (`SOL.*` through `ChainFamilies` adapter hooks). Solana-only UI is removed where the
EVM UI can do the job.

Rules: markup in `html-src/` only; script order kept; EVM behaviour unchanged (Solana code is a no-op without a
Solana wallet or with `one_solana_enabled = '0'`); reuse EVM markup / classes / functions instead of copying them;
prefer adapter hooks over `if solana` checks inside EVM files.

Branch `feat/solana-ui-parity-v2`, one commit per task (`ui-parity(Tn): ...`), one PR.

## Checklist

- [x] T0 Create this checklist, the branch and the PR. — fresh branch from `main` (the earlier parity PR was closed and is not reused)
- [x] T1 Send: token sheet, recipient sheet, from-wallet picker and confirm sheet use the EVM markup / classes / animation; fee row looks like the EVM gas row (four Solana tiers inside it); same success overlay.
- [ ] T2 Swap: Solana uses the EVM swap page layout (sw-box FROM/TO, chain + wallet buttons, History, settings, token picker, confirm modal, tx-progress, success overlay). Engine stays `SOL.swap`.
- [ ] T3 Bridge: Solana uses the EVM bridge page layout (route card, all-routes sheet, confirm, success overlay). Engine stays `SOL.bridge`.
- [ ] T4 Wallet pickers + Receive: Solana wallet picker, group picker and Receive sheet use the EVM wallet drawer and receive-modal designs.
- [ ] T5 Wallet management screens (create / import / group detail / rename / export) match the EVM wallet-group screens.
- [ ] T6 Solana in the EVM chain pickers (swap, bridge, send token chain picker) as a normal network; quote / execute / send routed to `SOL.*` through adapter hooks.
- [ ] T7 Cleanup: unused `sol-sheet` / `sol-cf` / `sol-ov` CSS + markup removed, light mode, accessibility labels, CHANGELOG, docs/solana.md, final checks, PR ready for review.
- [ ] T8 (optional) Bridge EVM -> Solana, Home token search for Solana cards, Transfer Hub guard on the Solana pill.

## Notes

Screenshots: checked with headless Chromium (Playwright) where a task changes a screen; see each task's note.

- T1: Solana Send page now uses the EVM pieces. Token sheet = EVM `send-sheet` / `sw-tp-*` rows (search, Paste, chip row, highest value first, swipe-to-close). FROM / TO pickers = the EVM right-hand drawers filled by the shared `WDU.renderList` (new optional `addrOf`); Solana recents sit above the groups. Confirm sheet = the EVM `#send-confirm-sheet` (new `showSendConfirmShell()` + `window.SendConfirmOwner` guard + `#csheet-extra` slot for rent / total / notes / status). Fee row = EVM `send-fee-row` with the four speeds as `send-gas-pill` chips. Success overlay was already `_sndSsoOpen`. Android Back closes Solana drawer / sheet / page in order. Assumption: wallet USD values in the drawers are off for Solana (`values:false`) until a Solana balance source feeds WUV.
