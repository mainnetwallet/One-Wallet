# QR scanner and WalletConnect

## What a scan does

`frontend/scripts/features/scan/qr-classify.js` (pure, no DOM) sorts the scanned text; `qr-scanner.js` acts on it.

| QR content | Result |
|------------|--------|
| `0x...` address, `ethereum:0x...`, EIP-681 (`@chainId`, `/transfer?address=`) | Send opens with the recipient filled in (checksum is verified with ethers) |
| `wc:<topic>@2?...`, or a deep link carrying `uri=wc:...` | WalletConnect pairing -> connect-confirm sheet |
| `http(s)://...` or a bare domain | Opens in the in-app browser (`OneAndroid.openInAppBrowser`) |
| anything else | "This QR code is not supported", camera keeps scanning |

Refused on purpose: `javascript:`, `file:`, `intent:`, `data:` and URLs with a `user:pass@` part. WalletConnect **v1** is not supported (the protocol is shut down).

## WalletConnect v2 (wallet side)

- `frontend/vendor/walletconnect.min.js` is an esbuild IIFE exposing `window.OneWC = { Core, WalletKit, buildApprovedNamespaces, getSdkError }`
  (`@reown/walletkit` 1.7.0, `@walletconnect/core` 2.26.1, `@walletconnect/utils` 2.26.1).
- `scripts/features/walletconnect/wc-engine.js`: init, `wcPair(uri)`, proposal analysis, approve/reject, sessions, request execution.
- `scripts/features/walletconnect/wc-ui.js`: the management sheets (`#wc-overlay` from `html-src/partials/walletconnect.html`): connecting, connect-confirm,
  Connected apps (Settings > Network), Project ID setup. It also builds the content of every **request** (sign, typed data, transaction, add network),
  but does not draw it: requests use the same confirmation sheet as the in-app browser (`_w3sBody` in `web3-confirm-sheet.js`, shown by `_openModal` with
  `inPage: true`, in the wallet page's overlay), so they look the same (slide to confirm, Reject, Reject all) and share one queue with the browser's requests.
- **Project ID**: WalletConnect needs a Project ID from <https://cloud.reown.com>. One Wallet ships its own (`WC_DEFAULT_PROJECT_ID` in `wc-engine.js`), so
  users set up nothing. It is a public identifier, not a secret. Keep **Allowed domains** empty in that project (the app runs from `file://`).
  A valid ID saved in `localStorage` (`one_wc_project_id`) wins over the built-in one. Because an ID is always available, the old "Set up WalletConnect"
  sheet (`wcOpenProjectIdSheet`) is no longer shown; the code is kept as a fallback.
- Supported requests: `personal_sign`, `eth_signTypedData(_v3/_v4)`, `eth_sendTransaction`, `wallet_switchEthereumChain`, `wallet_addEthereumChain`.
  `eth_sign` and `eth_signTransaction` are refused. Every sign/send shows the in-app browser's confirmation sheet (the app's name and the domain check are rows in it; a suspicious domain turns it red and the button reads "... anyway"); unlimited ERC-20
  approvals and `setApprovalForAll` get a red warning. Requests for a chain that is not added in One Wallet are refused.
- **Transaction history**: every `eth_sendTransaction` the user confirms is saved in `one_tx_history` (Profile > Transaction History, filter "Send") as soon
  as it is broadcast, with the app name in the row details and in the search. A background wait for the receipt flips it to FAILED if it reverts
  (`wc-engine.js`: `wcBuildTxHistoryEntry`, `_wcRecordTx`).
- **`wallet_addEthereumChain`** (EIP-3085): the params are checked first (`wcParseAddChain`: hex `chainId`, name, 18-decimal native currency, at least one
  `https` RPC; `http`/`wss` URLs and URLs with user:password are dropped, max 5 RPCs). A network that is already in One Wallet is just shared with the
  session (its RPC is never replaced). A new one opens an **Add network** sheet showing name, chain ID, currency, RPC and explorer; only after "Add network" it is
  saved with the other custom networks (same record as Add custom network) and added to the session (`updateSession`). Reject answers 4001, bad params -32602.
- **Network per app** (`one_wc_session_chain` = `{ topic: chainId }`): Settings > Connected apps shows each app's network; tapping it lists the networks that
  session was given and a pick sends the app a `chainChanged` event. `wallet_switchEthereumChain` from the app does the same when the chain is in the
  session, otherwise it is answered 4902 (so the app can call `wallet_addEthereumChain`). The pick is dropped when the session ends.
- Sessions are stored by WalletKit (localStorage). `one_wc_has_sessions` makes the app reopen the relay after start so requests arrive; requests only
  arrive while the app is open (no push yet).

### Solana (P7)

- **Connect:** a proposal can ask for the `solana` namespace (`solana` key with `chains`, or a `solana:<ref>` key). `wcAnalyzeProposal(params, evmChainIds, solChains)` adds `solRequiredChains`, `solOptionalChains`, `solApprovedChains`,
  `solMissingRequired` and `solUnsupported` (required methods / events One Wallet lacks; unsupported optional ones are ignored). `solChains` is `_wcSolChains()`: Solana mainnet
  while Solana is enabled, otherwise empty, and then a required `solana` namespace stays unsupported exactly as before P7. `wcPlanApproval(info, evmAddress, solAddress, firstEvmChainId)`
  decides what is approved or why Connect is blocked (`unsupported`, `network`, `evmwallet`, `solwallet`, `nowallet`); `wcApproveProposal(proposal, info, evmAddress, solAddress)` builds one
  `eip155` and / or one `solana` namespace (`WC_SOL_METHODS`, no events) and lets `buildApprovedNamespaces` keep what the app asked for. An app that names only `eip155` never gets a Solana address and the other way round.
- **Connect sheet:** one wallet row per family the app asked for (`EVM wallet` / `Solana wallet`; `WCUI.pick(i, 'sol')`, `WCUI.togglePicker('sol')`). The Solana default is the wallet selected on Home
  (`_wcSolHomeAddress`). Without a Solana wallet the row says "No Solana wallet available", Connect is disabled and the sheet tells the person to add one.
- **Requests:** `_wcOnRequest` answers an unknown session 4100, then hands every request whose chain starts with `solana:` to `SOL.wc.onRequest` (`features/solana/sol-walletconnect.js`); if that file is missing
  the request is answered 4200. Handled: `solana_signMessage` (base58 message, result `{ signature }` base58), `solana_signTransaction` (base64 transaction, result `{ signature, transaction }`),
  `solana_signAllTransactions` (max 10, result `{ transactions }`), `solana_signAndSendTransaction` (result `{ signature }`, saved in History). `solana_signIn`, `solana_getAccounts` and the old
  `{ feePayer, instructions }` form are refused. The checks are the in-app browser's (`SOL.dapp`): a message that is really a transaction is refused, a transaction is decoded, analysed and
  simulated, only the wallet's own signature slot is filled, a transaction that still lacks another signature cannot be sent from here. The sheet is the P6 sheet inside the WalletConnect
  confirmation, with the app and domain-check rows; a suspicious domain turns it red ("... anyway"). The account is the one the session was approved for and must still be a wallet of this app; a locked wallet,
  another network, another public key or an app that disconnected while the sheet was open are answered or refused without signing.
- Errors answered to the app: 4001 rejected, 4100 unauthorized (locked, unknown wallet / account), 4200 unsupported, 5100 unsupported network, -32602 invalid request.
- **Connected apps (P13):** one list for both families (`_wcRenderSessions`): an app that has both an EVM and a Solana account shows its EVM network row and a Solana network chip, plus a **Solana wallet** row (group · label, or "Not in One Wallet" when the wallet was removed). With more than one Solana wallet the row opens a picker (`WCUI.toggleSol`, `WCUI.chooseSol`); the pick calls `wcSwitchSolAccount(topic, address)` (`wc-engine.js`): only a wallet that is in One Wallet can be given, `updateSession` is sent with **every** namespace of the session (the EVM one unchanged, the Solana one with the new account), and an `accountsChanged` event (`data: [address]`) is sent best effort, only when the app asked for that event at connect (`WC_SOL_EVENTS = ['accountsChanged']`; `buildApprovedNamespaces` keeps just what the app asked for). Apps that never asked only see the `session_update`. After the switch a request that still names the old public key is answered 4100.
- `wcExtendSession` (add an EVM network to a connected app) now also keeps the other namespaces of the session; before P13 it sent only `eip155`, which would have dropped the Solana account of an app connected on both families.
- `solana_signIn` and `solana_getAccounts` are refused 4200 with a clear text for the app (`SOL.wc.unsupportedMessage`) and a short toast for the person (sign-in only). An app that lists `solana_signIn` as a *required* method still cannot be connected; the Connect sheet names it as "Sign in with Solana (solana_signIn)".

### Rebuild the bundle

```bash
mkdir wcb && cd wcb && npm init -y && npm i @reown/walletkit @walletconnect/core @walletconnect/utils esbuild
cat > entry.js <<'JS'
import { Core } from '@walletconnect/core';
import { WalletKit } from '@reown/walletkit';
import { buildApprovedNamespaces, getSdkError } from '@walletconnect/utils';
window.OneWC = { Core, WalletKit, buildApprovedNamespaces, getSdkError };
JS
npx esbuild entry.js --bundle --minify --format=iife --platform=browser --target=chrome80 \
  --define:global=window --define:process.env.NODE_ENV='"production"' --outfile=walletconnect.min.js
cp walletconnect.min.js ../frontend/vendor/
```

### Tests

`node tools/wc-selftest.js` (no network): proposal analysis, `buildApprovedNamespaces`, project-id validation, chain id / add-chain parsing,
per-session network, and the request flow (switch, add, send -> History, revert -> failed) against a stub WalletKit.
`node tools/sol-wc-selftest.js` (needs `python3 tools/build_html.py` first): the Solana side, with the real vendored bundle, the real encrypted Solana store and real signatures checked with node's crypto.
`python3 tools/check_assets.py` and `python3 tools/build_html.py --check` as usual.

### Troubleshooting pairing

- "No answer from the app": the QR code is stale or the app is offline. Refresh the QR code and scan again.
- "Cannot reach the WalletConnect relay" / "WalletConnect refused the connection": the phone cannot open the relay socket, or the Project ID is wrong.
  One Wallet runs from `file:///android_asset/`, so the relay sees no real web origin: if the project at cloud.reown.com has an **allowed domains** list,
  empty it (an empty list allows every origin).
- The scanner reads with `BarcodeDetector` when the WebView has a working one, otherwise with `vendor/jsqr.min.js` (it falls back by itself after 3 failed reads).

### Not verified on a device

The relay connection (wss to relay.walletconnect.org), a real pairing and a real signature have not been run on a phone yet (EVM or Solana).
