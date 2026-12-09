# Solana existing-UI progress

Branch `feat/solana-existing-ui` (PR: "feat(solana): Solana as a chain in the existing UI"). One commit per phase, named
`feat(solana-ui): P<n> <title>`. The next phase is the highest finished P + 1. Status is `done` only when the checks passed
and the phase is pushed; `partial` means the safe part is pushed and the gap is listed under "Open items carried forward".

| Phase | Status | Commit | Notes |
|---|---|---|---|
| P1 Chain-list foundation | done | see `git log` | `shared/chain-pickers.js` (`getPickerChains`, `getChainInfo`, `isFamilyChain`, `familyOf`), `ChainFamilies.isFamilyChain/familyOf`, `docs/solana-chain-sites.md` (77 sites: A 14, B 36, C 27), self-test cases in `tools/sol-selftest.js` |
| P2 Home and balances through the existing list | todo | | |
| P3 Wallet screens merged into the existing ones | todo | | |
| P4 Receive and address lists | todo | | |
| P5 Send, part 1 (SOL) | todo | | |
| P6 Send, part 2 (SPL, QR, extras) | todo | | |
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
- P1: the brief says 85 `getAllChains()` call sites; the real count on `main` is 77 code sites (comments, the definition, `sol-core.js` and the new helper file excluded). The table in `docs/solana-chain-sites.md` lists all 77 plus 3 direct `BUILTIN_CHAINS` readers.
- P1: `getChainInfo()` keeps the old strict `===` match for EVM ids (a numeric string id still returns `null`, exactly like the old `getAllChains().find(...)`); only registered family chains also match numeric strings.
- P1: family rows are inserted after the last built-in EVM chain and before custom chains (same position the old Home Solana row had).

## Open items carried forward
- (none yet)
