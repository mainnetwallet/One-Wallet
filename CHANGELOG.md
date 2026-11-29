# Changelog

All notable changes to this project are documented here.
Per-build release notes are published on the [Releases](../../releases) page.

## [Unreleased]

### Fixed
- **Exchange Markets: dead pairs with no price showed in the middle of the list:** delisted pairs such as BCC, VEN, PAX and BCHABC (price shown as a dash, change +0.00%) appeared right after the top tokens. Two causes: the list kept pairs whose price is 0 (the exchange still returns them), and the default sort was upside down, so it listed the least traded pairs first (the Price and 24h columns also started low to high). Pairs with no price are now hidden, the default order is most traded first, and the first tap on **Price** or **24h** sorts high to low (tap again for low to high), matching the arrow. Code: `filterAndRender` in `exc-spot-trade-minimums-and-market-list.js`.
- **Exchange: many token logos were missing in Markets:** the logo list only held CoinGecko's top 500 coins by market cap, so every smaller pair showed initials. It is also no longer waited for before the list appears, and the list now redraws as soon as logos arrive (before, rows drawn earlier stayed without a logo). Logos now come from CoinGecko first, then CoinMarketCap's symbol list (top 5000, cached for 24 hours) and its image CDN, then the CoinCap icon CDN; a pair with no logo anywhere still shows initials. A failed or partial load is retried next time instead of being treated as done. Home Top movers and the Deposit/Withdraw token lists share the same logo list, so they get the extra logos too. Code: `fetchLogoMap`, new `loadCmcIdMap` / `refreshLogos`, `renderMarkets` and `loadMarkets` in `exc-spot-trade-minimums-and-market-list.js`.
- **Exchange: Back now steps back through tabs, and the app reopens in Exchange:** before, Back on any Exchange tab (Markets, Trade, Orders, Portfolio, Transfer) asked to exit the app straight away, because the Exchange had no tab history. Now it works like Wallet: Back closes sheets first, then goes to the tab you were on before, and only on the first tab (Home) asks to press Back twice to exit. If you close the app while in Exchange mode, it opens in Exchange next time (it used to always open in Wallet). Code: `switchTab` in `exc-spot-selector-and-api-setup.js` (keeps `window._excTabHistory`), `_backInPage` in `hardware-back-button.js`, `homeSetMode` in `rpc-alchemy-integrators-and-chain-picker-part2.js`, restore on `load` in `app-open-and-chart-price-fetchers-part1.js`.
- **Back in Exchange no longer jumps to Wallet:** after switching to **Exchange**, the phone's Back button used to take you back to the Wallet page (and flip the pill to Wallet). Exchange is now its own root: Back closes sheets and steps back inside Transfer as before, and on the Exchange page itself asks to press Back twice to exit the app. You only return to Wallet with the **Wallet** pill, which is now also shown at the top of the Exchange page (Exchange highlighted) so you can always switch back. The same goes the other way: Back in Wallet never opens Exchange. Code: `homeSetMode` in `rpc-alchemy-integrators-and-chain-picker-part2.js` (resets `window._onePageHistory` on each switch), pill row `#exc-mode-toggle` in `html-src/partials/page-exchange.html`.
- **SELECT EXCHANGE picker no longer pops up on every app launch:** the first time you switched from Wallet to Exchange after opening the app, the picker always appeared, even when you had already chosen an exchange before. Now the exchange you picked last time (saved as `one_exc_active`) loads straight away, and the picker only shows if none is saved yet. Switching Wallet / Exchange again in the same session still does nothing extra. Code: `EXC.init()` in `exc-spot-portfolio-accounts-and-init.js`, called from `homeSetMode` in `rpc-alchemy-integrators-and-chain-picker-part2.js`.
- **Manage Tokens: "Please select a wallet first!" when adding a token:** pressing **ADD** on a token found by contract address or search could say no wallet was selected even though one was chosen on the Home pill. Adding a token now accepts the Home pill wallet, the same as opening Manage Tokens does. Code: `addToken` in `add-token-by-contract-and-platform-lookup-part1.js`.
- **Manage Tokens: no keyboard on the network picker:** tapping the network pill no longer raises the keyboard (the picker's search box used to take focus on its own; an open keyboard is also closed). You can still tap the picker's search box to type. Code: `token-manager.js` (`openTmChainPicker`).
- **Manage Tokens: pasted contract address is kept after you pick a network:** with **All Networks** selected, pasting a contract asks you to choose a network; before, you then had to delete the address and paste it again. Now the address stays and is looked up on the network you pick. Code: `token-manager.js` (`_tmBuildChainItem` select handler calls `onTmSearch`).
- **Manage Tokens no longer closes with a swipe down:** pulling the sheet down used to close it by accident while scrolling the token list. It now closes only with the back arrow or the phone's Back button. Code: `html-src/partials/tm-overlay.html` (`data-no-swipe="1"`).
- **New tab no longer stays black:** a new tab with no link now opens `https://www.google.com` (before, it showed an empty black page). Code: `InAppBrowserActivity.openNewTab` / `DEFAULT_NEW_TAB_URL`.
- **Tabs no longer load before you open them:** opening the tab switcher from the Profile page used to reload the last active page (for example jumper.xyz) in the background before you picked a tab. A tab now loads only when you open it; closing the switcher with the X or Back loads the tab you return to. Code: `InAppBrowserActivity` (`suppressLazyLoad`, `ensureActiveTabLoaded`).
- **App closed when opening the in-app browser:** the tab switcher redesign turned the **New tab** button into a `LinearLayout`, but `InAppBrowserActivity.onCreate` still cast it to a `TextView`, which threw a `ClassCastException` as soon as the browser opened (from the Profile page, the 3-dot menu or the tab button). It is now bound as a plain `View`. Code: `InAppBrowserActivity.java` (`btnAddTabFromSwitcher`).
- **Back after "View on explorer" returns to the website:** the explorer opens in a new in-app browser tab; pressing Back (the phone's Back button or the toolbar arrow) on it used to leave the in-app browser altogether. Now, once the explorer page has no history left, Back closes that tab and returns to the page that sent the transaction. Code: `InAppBrowserActivity.openNewTab(url, opener)` / `closeTabBackToOpener`.

### Changed
- **Redesigned Exchange Futures (Perp) trade screen:** the Trade tab's Futures mode now has a pair card (BTCUSDT, Perp tag, 24h change chip and Funding/8h), a Buy / Sell segmented control, Cross and leverage chips, a Limit select, Price and Amount fields with steppers (BBO and the USDT unit picker), a diamond-marked % slider with a round thumb, Avbl, a TP/SL checkbox with GTC, Margin and Est. Liq. Price, and an order book card with depth bar and tick size. Positions / Open Orders sit in a card below, with new position cards (Long/Short tag, PnL, Size, Entry, Liq. price, Margin). The whole screen scrolls as one. Markup/CSS restyle; element IDs and handlers are unchanged. Compact like Spot: tighter pair card, smaller fields, steppers, chips and button, shorter order book rows and a slimmer bottom panel, so Positions / Open Orders show without scrolling far. The Order type (Limit / Market / Stop), Time in force (GTC / IOC / FOK) and order book tick size pickers now open a rounded bottom sheet with a short description and a radio mark on the chosen option, instead of the grey system dialog.
- **Redesigned Exchange Spot trade screen:** the Trade tab's Spot mode now has a pair card with the live price and a 24h change chip, a Buy / Sell segmented control with Limit / Market underline tabs, larger 42px price and amount fields with 30px − / + steppers, a labelled slider (0 / 25 / 50 / 75 / 100%), a card-style order book with 11px rows, a depth ratio bar and a rounded Open orders / Holdings card. Buttons use dark text on green / red for better contrast and labels are easier to read. The whole screen scrolls as one, so the order form and its Buy / Sell button are no longer cut off on small phones. Only the look changed: every field, button and handler (placing orders, TP/SL, order book, deposit shortcut, history) works as before. Code: `exc-panel-trade.html`, `exchange.css` (`.exs-*`).
- **Redesigned Exchange Markets tab:** a flat, card-free list. Underline search field; **USDT / BTC / ETH** as text tabs with an underline on the active one; a **Moving** line with the two biggest 24h moves among the 30 most-traded pairs of the active quote (tap to open the pair); a sortable **Pair / Price / 24h** header that now shows an arrow on the active column; and ranked rows with a round token icon, price and a green/red 24h change. Look only: search, quote filter, sorting, pinned top tokens, loading/empty states and tapping a pair work exactly as before, and the Home tab's Top movers rows are untouched. Code: Markets panel in `html-src/partials/page-exchange.html`, `renderMarkets` and the new `updateMarketsChrome` in `exc-spot-trade-minimums-and-market-list.js`, new `.exc-mk-*` rules (and restyled `.exc-q-btn`) in `styles/features/exchange/exchange.css`.
- **New Exchange Home tab:** Exchange mode now has a **Home** tab as the first item of its bottom nav (Home / Markets / Trade / Orders / Portfolio) and opens on it. It shows a **Total balance** card (tap to open Portfolio, or the API key setup when no key is saved; the eye icon hides the amount and is remembered), four quick actions (**Deposit**, **Withdraw**, **Transfer**, **Convert**, the same ones as in Portfolio), **Top movers** (the three biggest 24h moves among the 30 most-traded pairs of the active quote, tap to open the pair, **See all** opens Markets) and an **Open orders** row with the count (tap to open Orders). Home only shows what the other tabs already load; it makes no network calls of its own. Code: new `exc-spot-home.js` and `html-src/partials/page-exchange/exc-panel-home.html`, `switchTab` / `selectExchange` in `exc-spot-selector-and-api-setup.js`, small refresh hooks in `exc-spot-portfolio.js`, `exc-spot-orders-list.js`, `exc-spot-trade-minimums-and-market-list.js`.
- **Exchange: Future removed from the bottom nav:** Futures was a nav item and also a mode of the Trade tab (Convert / Spot / Futures). It now lives only in the Trade tab, so the Exchange bottom nav is Markets / Trade / Orders / Portfolio. While the Futures panel is open, **Trade** stays highlighted, and the panel's back arrow still returns to Trade. Code: `html-src/partials/bottom-navs.html`, `switchTab` in `exc-spot-selector-and-api-setup.js`.
- **In-app browser wallet drawer matches the Home wallet drawer:** the drawer opened from the browser's wallet button now looks like the Home drawers. Rounded left corners and the Home width (300dp, at most 85% of the screen); a round back button, **My Wallets** title and **N GROUPS** badge; a green **Connected** banner while a wallet is connected; a **Single select** hint; group cards tinted with the Home group colours (round wallet avatar, wallet count, **active** when it holds the connected wallet, round chevron); and wallet rows indented under a thin line with a key icon, name, address and a radio button. Look only: tapping a wallet still connects or disconnects it exactly as before. Code: `InAppBrowserActivity.java` (`NativeWalletGroupAdapter`, `buildWalletRow`), `activity_inapp_browser.xml`, new `wd_*` and `ic_wd_*` drawables.
- **Redesigned Manage Tokens:** the search bar now sits at the top under a large **Manage tokens** title, with the network chosen from a pill next to the back button. Active tokens are a compact list with thin dividers, a muted trash icon (a native token has no remove button) and round token icons; search results open in a panel right below the search bar with a round **+** button. The contract result card and its "not found on CoinGecko" warning use the same style. Look only: no search, add, remove or network logic changed. Code: `html-src/partials/tm-overlay.html`, new `styles/features/wallet/token-manager-redesign.css`.
- **Redesigned Recent history:** the plain list is now a card layout that matches the browser. The toolbar shows the entry count and a red **Clear all** button, there is a **Search history** box, and pages are grouped under **Today**, **Yesterday** and **Earlier**. Each card has a site icon, title, domain, the time (or date) and an **X** to remove just that entry. Empty and no-match states have their own message. Code: `InAppBrowserActivity.HistoryAdapter`, `removeHistoryEntry`, `item_history.xml`, `item_history_header.xml`, `activity_inapp_browser.xml`.
- **Redesigned "Close all tabs" confirmation:** the plain system dialog is now a dark rounded card that matches the browser. A red trash icon sits above the title (**Close 1 tab?** / **Close N tabs?**), with a line saying what happens next (**Pinned tabs stay open.** or **A new tab opens afterwards.**), a preview of the sites being closed, and two buttons: **Cancel** and a red **Close tab** / **Close N tabs**. Code: `InAppBrowserActivity.confirmCloseAllTabs`, `dialog_close_tabs.xml`, new `dialog_*`, `btn_danger_bg` and `ic_dialog_trash` drawables.
- **Redesigned in-app browser 3-dot menu:** the plain text popup is now a bottom sheet (drag the handle down, tap outside or press Back to close). It shows the site (icon, title, domain, lock) with a green **Connected** chip when a wallet is connected on that page, a wallet row (selected wallet and network; tap to open the wallet drawer), four quick actions (**Refresh**, **Copy link**, **Share**, **Browser**), and rows for **Find in page**, **Recent history** and a **Desktop site** switch. New: Share (Android share sheet) and Find in page (a bar above the page with match count, previous / next and close; closes when you switch tabs). \"Open in browser\" now only opens http(s) links. Code: `InAppBrowserActivity.java` (`showBrowserMenuSheet`, `setupBrowserMenuSheet`, `setupFindBar`), `activity_inapp_browser.xml`, new `ic_menu_*` and `menu_*` drawables.
- **Redesigned tab switcher in the in-app browser:** the plain list is now a two-column grid of cards, each with a page preview, the site's icon, title and domain, and a green dot when a wallet is connected on that site. New: search tabs, filter chips (All / Connected / Pinned), pin a tab (long-press a card; pinned tabs sort first and stay open on Close all), swipe a card sideways or tap its X to close it with a 4-second **Undo**, **Close all** (asks first, keeps pinned tabs), a grid / list toggle that is remembered, and a **New tab** button at the bottom. Page previews are kept in memory only and are never saved to disk. Pinned tabs and the grid / list choice are saved across restarts. Code: `InAppBrowserActivity.java` (`TabAdapter`, `captureThumb`, `closeTabWithUndo`, `closeAllUnpinnedTabs`, `refreshConnectedStates`), `activity_inapp_browser.xml`, `item_tab.xml`, new `ic_tab_*` and `tab_*` drawables.
- **WalletConnect requests use the in-app browser's confirmation sheet:** a signature, typed-data, transaction or add-network request from a WalletConnect app now opens the same sheet as a site in the in-app browser (icon, site pill, details card, note, fee line, **slide to confirm**, Reject, **Reject all (N)**) instead of its own bottom sheet with Reject / Confirm buttons. The app's name and the WalletConnect domain check (Verified / Unverified / Domain does not match / Flagged) are rows of the card; a suspicious domain turns the sheet red and the slider reads \"Slide to ... anyway\". Unlimited token approvals and `setApprovalForAll` stay red. If a send fails (gas, balance, nodes) the reason is shown in the sheet and it stays open so you can slide again or Reject. WalletConnect and browser requests now share one queue, so two of them can never be on screen at once, and switching the wallet inside the in-app browser no longer rejects a WalletConnect request. The WalletConnect-only request / add-network sheets and their styles are removed; Connect, Connected apps and Project ID keep the `#wc-overlay` sheet. The sheet always opens in the wallet page (the native browser sheet only exists for the browser's own requests and takes its site name from the browser tab). Code: `wc-ui.js` (`wcShowRequestSheet`, `wcShowAddChainSheet`, `_wcOpenConfirm`), small `inPage` / `isWc` / `keepOpenOnError` hooks in `web3-modal-open-close-and-approve.js`, `web3-modal-compat-and-state.js`, `web3-browser-tx-modal-and-wallet-select.js`.

### Added
- **WalletConnect transactions in History:** a transaction an app asks for and you confirm is now saved in Profile > Transaction History (under "Sent", with the amount or the action such as `approve()`, the recipient, your wallet, the network and the app's name in the details; the search also finds the app name). It is saved as soon as it is sent, and if the transaction later reverts on-chain the row turns FAILED instead of staying confirmed. Code: `wcBuildTxHistoryEntry` / `_wcRecordTx` in `wc-engine.js`, two small lines in `tx-history-render.js`.
- **WalletConnect `wallet_addEthereumChain`:** an app can now ask to add a network. One Wallet checks the request (hex chain ID, name, 18-decimal currency, at least one `https` RPC; plain `http`, `wss` and links with a user:password part are dropped) and shows an **Add network** sheet with the name, chain ID, currency, RPC and explorer. Only after you press Add network is it saved with your other custom networks and given to that app's session; Reject (or a bad request) tells the app no. A network you already have is not changed or asked about again. Before, every such request was refused.
- **Network per connected app:** Settings > Connected apps now shows the network of each app; tap it to pick another network from the ones that app was given, and the app is told with a `chainChanged` event. When an app calls `wallet_switchEthereumChain` it moves to that network the same way (or gets error 4902 when the session does not have it, so it can ask to add it). Before, a switch request was only acknowledged and there was no way to change an app's network.
- **WalletConnect v2:** scanning a WalletConnect QR code from any app or website opens a Connect sheet: the app's name, icon and domain with a Verified / Unverified / Domain mismatch badge, the wallet to connect (tap to switch), the networks it asks for, what it can and cannot do, and Reject / Connect buttons (red "Connect anyway" on a suspicious domain; Connect is disabled when the app needs a network that is not added in One Wallet). After connecting, signature and transaction requests show a confirm sheet (message or typed data, network, recipient, value; red warning for unlimited token approvals) before anything is signed. **Settings > Connected apps** lists sessions with Disconnect. No setup is needed: the app ships its own WalletConnect Project ID (see Changed). New `vendor/walletconnect.min.js`, `scripts/features/walletconnect/`, `docs/walletconnect.md`, `tools/wc-selftest.js`.
- **Smart QR scanner:** the scanner (Home top bar and the Send "To" field) now recognises what it scanned. A wallet address (plain, `ethereum:` or EIP-681, with checksum check) opens Send with the recipient filled in; a website QR opens in the in-app browser; a WalletConnect code starts a pairing (connect-confirm sheet, see below). Anything else shows "This QR code is not supported" and the camera keeps scanning. Only `http(s)` links are opened; `javascript:`, `file:`, `intent:` and links with a user:password part are refused.
- **New scanner look:** full-screen camera with a rounded viewfinder, scanning line, green check on success, flashlight button (when the camera has one), "Scan from gallery" for QR images, and a clean camera-permission screen with an "Open app settings" button. Decoding is lighter (every 2nd frame, downscaled). New `OneAndroid.openAppSettings()` bridge method. Code: `scripts/features/scan/` (`qr-classify.js` is pure and unit-testable, `qr-scanner.js`), styles in `styles/features/scan/qr-scanner.css`.

### Fixed
- **Closing a confirmation (outside tap, Back) while a confirmed request is being sent:** it no longer does anything but say "Already confirmed". Before, in the wallet overlay (WalletConnect) the app was told "User rejected" while the transaction still went out, the next request's sheet was then closed without an answer, and "Reject all" reappeared over the approved request; in the in-app browser the sheet closed as if rejected although the send went on, and waiting requests stayed invisible. After 180 s without an end the sheet can be closed, with a "may still be sent" notice. Also: an outside tap that crosses a new request no longer rejects all waiting requests, and outside taps in the first 0.6 s of a sheet are ignored. Code: `web3-modal-open-close-and-approve.js`, `web3-modal-compat-and-state.js`, `web3-browser-tx-modal-and-wallet-select.js`, `web3-handle-request.js`, `InAppBrowserActivity.java` (`closeTxConfirmByUser`).
- **Confirmed dApp transaction no longer stays on "Preparing transaction…":** two causes. (1) The wallet page signs and sends while the in-app browser covers it; Android then treats that page as hidden and may slow down or hold back its timers, and every RPC request and network time limit depends on a timer. The wallet WebView (new `OneMainWebView`) is now kept awake while the in-app browser is on screen. (2) The nonce lookup asked the chain's RPCs one after another (5-6 s for each silent one), so a chain with many dead custom RPCs waited for minutes. After 1.2 s without an answer all of them are now asked at once (8 s limit in total), and the send continues on the node that answered. Code: `OneMainWebView.java`, `InAppBrowserActivity.java` (`setWalletPageAwake`), `_w3PendingCount` / `_w3PreferRpc` in `web3-modal-compat-and-state.js`, `web3-handle-request.js`.
- **Several dApp / WalletConnect requests at once: "Reject all", and a closed confirmation is a rejection:** when more than one request is waiting (in-app browser or WalletConnect), the open confirmation now has a **Reject all (N)** button that answers the open request and every waiting one with "User rejected" (the button goes away while an approved transaction is being sent, and comes back if it failed). A confirmation that is closed in any way without Confirm or Reject (back button, tap outside, the in-app browser closing, any other code path) now rejects its request instead of leaving the app waiting. The hardware Back button now rejects the in-page request overlay too. The native sheet gets the waiting count from a new bridge method `OneAndroid.setTxQueueCount` (old APKs ignore it). Code: `web3-modal-compat-and-state.js`, `web3-browser-tx-modal-and-wallet-select.js`, `wc-ui.js`, `InAppBrowserActivity.java`, `OneAndroidBridge.java`.
- **dApp / WalletConnect transactions no longer sit on "pending" after Confirm:** the gas engine asked the network for the chain type, the fee data, the node's tip and the gas estimate one after the other (each one a round-trip, and a slow node cost seconds each time). The fee data and the gas estimate are now asked together, the node's tip is asked together with the block and fee data, the chain type is remembered for 10 minutes, and the confirm sheet warms these answers while the user is still reading it (`OneGas.prewarm`), so after Confirm there is little left to ask before the transaction is broadcast. A transaction that would revert is still not sent. Code: `shared/gas-engine.js`, `web3-handle-request.js`, `walletconnect/wc-ui.js`.
- **Sponsored (gasless) sends start sooner:** the nonce and the fee data are now asked for at the same time instead of one after the other, and the delegation check asks every node at once and takes the first usable answer (before it went through the list one node at a time, up to 5 s lost on each node that was slow or refused), and remembers the answer for 60 s. If no node can be asked, the wallet no longer treats that as "not delegated" (which silently dropped sponsorship and made the user pay gas): in the in-app browser it tries the sponsor anyway, and the paymaster refuses before anything is sent when the wallet is not delegated, so the normal gas path still takes over. The nonce and paymaster calls give up after 10 s (was 20 s) and the receipt is checked every 0.5 s (was 0.8 s). Each sponsored send also writes the time of every step to the console (`[UserOp] nonce +120ms`, ...), so a slow send shows which step is slow. Code: `isDelegated` in `swap-counts-steps-and-delegation-check.js`, `sendSwapViaUserOp` in `bundler-userop.js`, the sponsor check in `web3-handle-request.js`.
- **In-app browser: switching wallet or network no longer empties the dApp's account list:** after a wallet switch, reconnect or a dApp-requested network change, the page's `window.ethereum` was left with no account (`eth_accounts` returned `[]`, ethers `getSigner()` failed with "unknown account") and, for `wallet_switchEthereumChain`, still on the old chain with no `chainChanged` event. The account update now always reaches the page as a list of validated addresses, and the page ignores malformed input instead of clearing its accounts.
- **In-app browser: choosing a wallet no longer answers other requests with the address:** picking a wallet resolved every request the page was waiting on (balance reads, a transaction in flight, ...) with the wallet address. Only the connect request (`eth_requestAccounts`) is answered now.
- **In-app browser: errors keep their EIP-1193 code:** `wallet_switchEthereumChain` for a network that is not added now fails with `code 4902` (so the app can offer to add it) and a rejected request with `code 4001`; before, the page only got a message and no code.
- **In-app browser: signing is limited to the connected wallet:** a site that asks to sign or send as a different wallet of yours than the one connected to it (`personal_sign`, `eth_sign`, `eth_signTypedData*`, `eth_sendTransaction`, `eth_signTransaction`) is refused with `code 4100` instead of being shown a sheet for that other wallet.
- **In-app browser: a wallet change while a confirmation is open now tells the site why** ("Wallet changed - please try again") instead of "User rejected", and the wallet drawer opened from the main screen takes the same path as the browser's own drawer.
- **One nonce book for every send:** wallet send, swap and bridge now take their nonce from the same book as dApp and WalletConnect sends (the node's pending count plus the nonces this wallet handed out a moment ago). Before, only dApp sends used the book, so a send made right after a dApp transaction (or the other way round) could take the nonce of a transaction a lagging node had not counted yet, and one transaction replaced the other. A nonce is given back only when it is certain nothing went out (the transaction itself was refused, or the node refused / was unreachable); after a silent failure it stays taken. Code: `_w3NonceFor` / `_w3NonceFailed` in `web3-modal-compat-and-state.js`.
- **Nonce given back out of order no longer leaves a gap:** when two dApp / WalletConnect transactions were in flight and the first one failed, its nonce could not be given back (only the last one handed out could), so the second transaction waited behind the missing nonce until the 90 s memory expired. Given-back nonces are now remembered and used first. Code: `_w3ReserveNonce` / `_w3ReleaseNonce` in `web3-modal-compat-and-state.js`.
- **WalletConnect send now uses the same safe send as the in-app browser:** before, `eth_sendTransaction` from a WalletConnect app used one RPC with no time limit (a dead node could hang the sheet for minutes), took the app's own fee and nonce fields as they were (stale values got a transaction stuck or replaced another one) and showed a bare error. Now every network call has a time limit, a node that fails hands over to the next one at once, fees and nonce come from the wallet, the app's `gas` is used when it is higher than the estimate, a transaction that would revert is not sent, and the sheet shows the real reason and stays open for another try. A send that may already be out is never offered for retry. Code: `_w3SendEoaTx` in `web3-handle-request.js`, `wcExecuteRequest` in `wc-engine.js`.
- **Wallet send: nonce is now the pending count:** it used the `latest` count, so sending while an earlier transaction was still pending reused that transaction's nonce and replaced it (the first transfer silently never happened) or failed with "replacement underpriced".
- **Gas fixes (all sends: wallet send, swap, bridge, dApp):**
  - A transaction that `estimateGas` says will **revert** is no longer sent with a made-up gas limit (the fee was burnt on a transaction that was certain to fail). With no gas amount from the caller, the send stops and shows the reason. Swap, bridge and dApp sends that bring their own gas amount keep going as before.
  - A gas amount the caller knows is now really used: the swap quote's gas, the bridge's `_hintGasLimit` (it was ignored until now, so the 600k for multi-hop routes never applied) and the dApp's `gas`. Final limit = max(estimate × 1.12, that amount), never more than 3 × the estimate.
  - `estimateGas` now tries every RPC (it called a function that does not exist, so the other RPCs were never used).
  - EIP-1559 detection no longer says "legacy chain" when a node is rate-limited: the next node is asked.
  - An error about the transaction itself (revert, no funds, nonce taken) no longer triggers the Legacy retry; the real error is shown at once.
  - The Legacy retry keeps the nonce of the first attempt (it moved to the `latest` count before, which could collide with another pending transaction, e.g. in the bridge).
  - Swap and bridge: a gas-sponsored transaction that already reached the bundler is never sent a second time from the wallet's key (same rule as dApp sends).
  - Comments in `gas-engine.js` now match the real numbers (1.20 / 0.10 / 1.10).
- **dApp send: next node at once, and the real reason when it fails:** when an RPC refuses or cannot be reached (rate limit, 5xx, no connection) the next RPC is used immediately, with no extra wait. Only after a silent timeout does the wallet check (all nodes at once, 4 s) whether the transaction got out anyway. When every node fails, the confirm sheet now shows what really went wrong ("not enough balance for amount + fee", "the transaction would fail on-chain: <reason>", or each node and its error) instead of a generic message, stays open, and the slide control is back so you can try again or reject. A send that may already be out is never offered for retry. Code: `_w3ErrText` / `_w3IsFatalErr` / `_w3RefusedErr` / `_w3PendingNow` / `_w3SendFailText` in `web3-handle-request.js`, `_oneModalApproveFromBrowser` in `web3-browser-tx-modal-and-wallet-select.js`.
- **dApp transaction never sent ("Wallet did not respond"):** after sliding to confirm on a site such as Jumper the sheet could spin for a minute and then say "Wallet did not respond. Please try again." while nothing was sent. Cause: the wallet waited on network calls that had no time limit. The nonce lookup added with "nonce at send time" asked one RPC only, and ethers v6 waits up to 5 minutes for a node that does not answer; the delegation check and the gas-sponsorship (bundler) calls used `fetch` with no timeout either. Now: every one of those calls gives up after 5-20 s and the next RPC is tried; the nonce is read once per send and every retry reuses it; the dApp's own gas amount is used if the node cannot estimate (it was a fixed 250k before, too low for bridge/swap calls); the sheet shows what the wallet is doing ("Sending transaction...") instead of a silent spinner and a request the wallet no longer knows puts the slide control back at once with a clear message. The "did not respond" timer is now 180 s, and the wallet itself finishes (or fails with a real reason) well before it. Code: `_w3MakeProvider` / `_w3Status` in `web3-handle-request.js`, `_w3ReserveNonce` in `web3-modal-compat-and-state.js`, `bundlerRpc` in `bundler-userop.js`, `isDelegated`, `OneGas` `_gasHint`, `OneAndroid.txSheetStatus` / `InAppBrowserActivity.setTxStatus`.
- **A transaction could be sent twice when the gas-sponsored send was slow:** if a sponsored (paymaster) transaction was accepted by the bundler but its receipt took longer than 24 s, the wallet treated that as a failure and sent the same transaction again from the wallet's own key. Now a transaction that reached the bundler is never re-sent: the wallet waits up to 60 s for the receipt, and if it still has none it tells you to check History / the explorer. The same rule applies to a normal send: when one RPC fails and the account's pending count has already moved, the wallet stops instead of trying the next RPC. `isDelegated` also asks the next RPC when a node answers with an error (before, a rate-limited node counted as "not delegated").
- **Several dApp requests at once:** requests that arrive together now wait in a queue and are shown one after the other, each one only after you have answered the one before it (and after an approved transaction has finished sending). Before, a request that arrived while a transaction was being sent could open on top of the next one and leave a request unanswered.
- **dApp transaction nonce:** it is now taken when a transaction is sent, from the chain's pending count and the wallet's own last send, so transactions confirmed one after the other get consecutive nonces. A nonce supplied by the site is ignored, a failed send gives its nonce back, and a signed-only transaction no longer falls back to nonce 0 when the network can't be reached.
- **dApp "Add token" (`wallet_watchAsset`):** it used to tell the site the token was added without adding anything. Now a confirmation sheet shows the token (name, symbol and decimals read from the contract, not from the site), and the token is saved only after you slide to confirm. Only ERC-20 is supported; anything else is declined.
- **dApp confirm sheet:** no scrollbar / scroll hint shows on the right any more while scrolling long content inside the confirm sheet (native sheet, wallet-page fallback and the data box).
- **dApp requests no longer hang on "Preparing transaction":** in the in-app browser a transaction or signature request the wallet could not handle (a stuck RPC call, a confirmation sheet that failed to open) used to leave the website waiting forever with no sheet and no error. Now: RPC calls and token lookups from a dApp time out (12 s / 5 s), a failure to open the confirmation sheet answers the website with an error, and a watchdog rejects any request the wallet has not picked up within 45 s ("One Wallet did not respond. Please try again."). Requests waiting for you (connect, an open sheet) are never timed out. Code: `InAppBrowserActivity.armWeb3Watchdog`, `_w3Timeout` in `web3-handle-request.js`.

- **Confirm sheet no longer goes missing after connecting a dApp:** in the in-app browser a transaction or signature request sometimes showed no confirmation at all, and it only came back after switching the wallet in the browser. Cause: the wallet page kept a "a confirmation is open" flag that could stay set after the sheet was gone (browser or tab closed, sheet replaced, browser restarted), so every later request silently waited in a queue behind a sheet that no longer existed. Now the wallet asks the app whether the sheet is really on screen and clears the stale state itself (the old request is answered with "The confirmation was closed. Please try again." and the new one opens normally); deselecting the wallet also clears an open request, not only switching to another wallet; requests waiting in the queue are always answered instead of dropped; the browser no longer forgets itself when a closing browser screen is destroyed after the new one started; and the 45 s watchdog no longer rejects a request that is only waiting behind an open sheet. Code: `_w3mIsBusy` / `_w3mQueuePush` / `_w3mDrainQueue` in `web3-modal-compat-and-state.js`, `OneAndroid.isTxModalShowing`, `InAppBrowserActivity.isTxConfirmShowing`.

### Changed
- **dApp confirmation sheet, new look with slide to confirm:** when a website in the in-app browser asks for something, the sheet now has a big icon and a plain title ("Send 0.25 ETH", "Approve unlimited USDC", "Allow access to all your NFTs", "Sign message", "Permit signature", "Add network" ...), a small pill with the site and network, a details card, a short coloured note and the fee line. You confirm by **sliding** the control to the end (it says "Slide to approve anyway" in red for risky requests: unlimited approvals, all-NFT access, raw signatures); Reject is a plain button under it. Colour follows risk: blue normal, amber to check, red dangerous. After a transaction is sent the same sheet turns into "Transaction sent" with the hash, **View on explorer** (opens in the in-app browser) and **Done**. Send, token transfer, approve, NFT approval and any other contract call are told apart (an unknown contract call is amber); a typed-data permit shows spender, limit and expiry. The slide control and the site name are drawn by the app, not by the page, so a website still cannot see or press them. The wallet-page fallback (browser not on screen) uses the same design. Code: `web3-confirm-sheet.js` (new), `SlideToConfirmView.java` (new), `InAppBrowserActivity.showNativeTxConfirm` / `showTxResult`, `OneAndroid.showTxSheet` / `showTxResult`, `web3-sign-modal.css`.
- **WalletConnect works out of the box:** One Wallet now has its own WalletConnect Project ID built in, so nobody has to create one or paste it before the first pairing; the "Set up WalletConnect" sheet no longer appears. A valid Project ID saved in `localStorage` (`one_wc_project_id`) still takes priority. The ID is public (not a secret). In its cloud.reown.com project keep **Allowed domains** empty, because the app runs from `file://` and has no web origin to allow.
- **Slimmer contract row:** the Contract card in the token sheet is thinner, the explorer button now says "Explorer" instead of showing an icon, and there is a small gap between Copy and Explorer.
- **Home network pill without the x:** the small x on the network pill (Home, top right) is gone, so it no longer covers the network name. The pill now always shows the arrow and opens Select network, where All networks is the first row.
- **Standard font in the new sheets:** the Delete token sheet and the new Contract row now use the app's normal UI font (Roboto, weight 500) instead of the heavy Syne display font that the title and buttons were picking up.
- **Contract row in the token sheet:** tapping a token on Home now shows its contract address with a Copy button (tap the address to see it in full) and an Explorer button that opens the phone's own browser, not the in-app one. For a token it opens `<explorer>/token/<contract>?a=<your Home wallet>#transactions` (e.g. BscScan with that wallet's transfers of the token); for a native token (ETH, BNB ...) it opens `<explorer>/address/<your Home wallet>`. New `OneAndroid.openInSystemBrowser(url)` bridge method.
- **Delete token sheet, new look:** long-pressing a token now opens a cleaner Remove sheet: the token logo with a red delete badge, a big "Remove USDC?" title, the network and contract as chips, a short note that only the wallet entry is removed (your balance stays on-chain, add it again anytime), and a solid red DELETE button next to CANCEL. Native tokens get a matching "can't be removed" sheet with a GOT IT button. Swipe down and tap outside still close it; removal logic is unchanged.
- **No flicker when swiping Swap > Select token closed:** after the swipe the sheet used to jump back to its open position while the dim layer was still fading out, which showed as a flash. The sheet now stays off-screen until the fade ends (`holdMs` option in `sheet-swipe-close.js`, set for `sw-token-sheet` in the swipe registry).
- **No keyboard on Chainlist:** opening the Chainlist tab in Select network no longer pops up the phone keyboard. It shows only when you tap the search box.
- **Wallet Groups no longer closes on swipe down:** the Manage Wallet Groups screen now stays open when you scroll or swipe down; it closes only with the back arrow or the phone's back button.
- **Select network, new look:** the Home network picker has a rounded tab switch (My networks with a network count, Chainlist), a bigger search that takes a name or chain ID, rows with a round logo, chain ID, a token-count pill and a check mark for the active network, and sentence-case titles. On Chainlist the Testnets button is now a switch next to the search, the empty screen is replaced by a Popular chains list (chains you have not added yet), and rows have Add / + RPC / Added actions. **Add custom network** now shows on the Chainlist tab only (it used to sit under My networks). Chain switching, adding and RPC logic are unchanged.
- **Add keys to an existing group:** every card in Wallet Groups has a new ADD button in the same row as RENAME, EDIT and DELETE. It opens a sheet (swipe down or tap outside to close) to paste one or many private keys (one per line), skips duplicates and invalid keys with a live count, and lets you insert them at any position (blank = end). Wallet names and seed phrases stay matched to their keys. The pasted text is cleared when the sheet closes. New `wg-add-keys.js` and `#wgak-overlay`.
- **Settings page, new look:** grouped sections (Wallets, Security, Network, Preferences, Developer) in rounded cards with uniform rows and one icon style, a small title with the version, and a protection summary card at the top ("Your wallet is protected" with app lock, gasless and group count; turns amber with a tap-to-set-up shortcut when app lock is off). App Lock moved to Security, Console Log to Developer, the Dark Mode switch became a Dark / Light selector, and the Base Paymaster row keeps its toggle and expandable URL panel. Styles are scoped to `#page-settings` (new `settings-page-redesign.css`). All element IDs and handlers are unchanged, so wallet groups, RPC, paymaster, currency, haptics, notifications, app lock and console log work as before.
- **Create wallets, new look:** the Create Wallet screen is now two steps. Step 1 (Setup): group name with quick suggestions (Fresh wallets, Airdrop, Testing),
  a big wallet count with minus / plus buttons and presets (1, 5, 10, 25, 50, 100), a short privacy note and one "Generate N wallets" button. Step 2 (Review):
  "N wallets generated" summary, a backup warning, a short list (first 5 wallets, "Show N more" for the rest) with a copy-address button per wallet, then
  "Copy phrases" and "Save group". Back on the review step returns to setup. Uses the same Roboto / system monospace fonts as Import Wallet Group; styles
  are scoped to `#wg-create-overlay` (new `wg-create-redesign.css`). Wallet generation, key handling and saving are unchanged.
- **Rename wallets:** the "WALLET #N" row in a wallet group's detail (next to SCAN) has a pencil that opens a new rename dialog: tinted header with the
  group colour, name field with counter and clear button, quick names (Main, Trading, Savings, Gas, Bot), "Reset to Wallet N" and Save. The dialog is
  added to `<body>` so it shows above the group detail, and uses the clean UI font (Roboto) instead of the wide display font (inside `#app` it was hidden behind it). The name is stored on the group (`labels`, aligned with
  the keys), shows on the wallet cards in every drawer (the drawers themselves have no edit icon), and follows its key when keys are removed or the
  group's keys are edited. Wallet cards are two lines (name over address).
- **Rounded side drawers:** all side drawers (Connected Wallets, Browser wallet, Swap, Delegation, Send FROM/TO, Bridge, Transfer Hub, Base swap
  bot, RPC manager) now have the same big rounded top-left and bottom-left corners as the Home group drawer.
- **Wallet drawer, new look:** group cards are now tinted pills with a round wallet avatar and a smaller 13px name; wallet cards under a group are
  slim single-line rows ("Wallet 1", key icon, short address) pushed 20% in from the left and joined to the group by a thin line, so an expanded
  group takes much less height. Same shared drawer, so Swap, Send, Bridge, Transfer Hub and the other pickers all change together. Selection
  logic is unchanged.
- **Swipe to close (same everywhere):** every side drawer now closes with a swipe right and every bottom sheet with a swipe down, using ONE gesture
  (`sheet-swipe-close.js`) instead of about ten separate copies that behaved differently (80px / 72px / 60px / 55px thresholds, some with no
  flick, some that froze half-way when the WebView cancelled the touch, some that ignored a sideways wobble). Now: direction locks after 8px,
  closes at 60px or a quick flick, light resistance near the end, snaps back otherwise, a touch cancel or the app losing focus always finishes
  the gesture, and a list scrolled away from its top scrolls instead of closing. Swiping the dim area closes too. Drawers: Swap / Bridge
  wallet panels, Delegation group, Connected Wallets, Browser wallet (new), RPC manager, Swap wallet, Send from / to, Home chain group,
  Base Swap Bot, Transfer Hub and Smart Wallet pickers. Sheets: token action, token remove, add-token chain list, swap / bridge / send
  confirm, currency, token chain, exchange selector / pair, send / chain / history pickers. The list of who uses it is one file
  (`swipe-close-registry.js`); `wallet-picker-sync-and-swipe.js` is now `wallet-picker-sync.js`. The dim area no longer fades while dragging.
- **Wallet drawers:** every wallet picker now uses one shared drawer list (`wallet-drawer-ui.js`, `wallet-drawer-ui.css`) - Connected Wallets, Browser wallet, Swap wallet (profile + step 1), Swap signing wallet, Delegation, Transfer Hub picker, Base swap bot picker, Send FROM / TO, Home wallet and Bridge sender / recipient. **Single select** drawers (Browser, Swap signing, Send, Home, Bridge, Transfer Hub single / address) show radio rows: a group only expands and you pick one wallet from it, no multi tick. **Multi select** drawers (Connected Wallets, Swap wallet, Delegation, Transfer Hub multi, Base swap bot) show checkboxes: tick a group for all its wallets (partial shows a dash), or expand it and tick any wallets. The separate "groups -> keys" screens and back arrow are gone. Selection state, storage and key handling are unchanged. Transfer Hub / Base swap bot pickers now also tick the wallets of a group that is already loaded in the field.
- **Transfer Hub home:** the Send / Manage / Tools tabs are gone - all tools are listed together on one screen under small Send, Manage and Tools labels, with slightly tighter rows so everything fits without scrolling (`main-dashboard.html`, `th-hub-home-redesign.css`, `hub-home-tabs.js`).
- **Logs (Self, W2W, Token Approval, NFT Transfer):** tapping Logs now only expands the log box downwards - nothing above it changes or hides and the page does not scroll by itself (the earlier auto scroll-into-view is removed; on the fill-screen Self / W2W layouts the screen grows by the log box height so the cards keep their spacing).
- **NFT Transfer logs:** opening Logs no longer hides the NFT pick, hints and IDs; the log box is scrolled into view when it opens (`th-nft-transfer-mobile.css`, `nft-transfer-ui-sync.js`).
- **Token Approval logs:** opening Logs no longer folds / hides the key box and hints; the log box is scrolled into view when it opens (`th-token-approval-manager-mobile.css`, `token-approval-ui-sync.js`).
- **Self transfer layout:** the screen now fills the space down to the bottom nav bar like W2W (cards spread out, Logs strip sits right above the nav bar), no more big empty gap (`th-self-transfer-mobile.css`).
- **Self transfer + W2W logs:** opening Logs no longer folds / hides the key boxes, hints or amount chips - everything stays where it is and the log box is scrolled into view when it opens (fixes the Logs tap looking like it did nothing on W2W).
- **NFT Transfer + Self Transfer:** the action button (Transfer NFTs / Collect NFTs / Execute transfer) is now centred on the screen and only a little wider than its label; the gas pill stays on the left. Styling only (`th-nft-transfer-mobile.css`, `th-self-transfer-mobile.css`).
- **Multi Key Recipients + Batch Transfer:** the Amount per wallet / address label and value are now centred in the amount column (unit pinned to its right edge); the card layout, Send mode and Batch size stay where they were. Styling only (`th-amount-centered.css`), applies to Native and Token.
- **W2W transfer layout:** the screen now fills the space down to the bottom nav bar (fields spread out, Logs strip sits right above the nav bar), the Amount per transfer value is centred in its card, and the Execute transfer button is centred and only as wide as its label (gas pill stays on the left). Markup untouched; styling only (`th-w2w-compact.css`), applies to Native and Token.
- **Key & Address Tools UI:** now uses the same compact layout as the other transfer tools - a Phrase -> Key / Key -> Address
  switch, one card for phrases (or private keys) with Paste / Select buttons and a live count, derivation path and
  addresses-per-phrase side by side, Generate keys + Clear icon on one row, compact result rows (short address, masked key with
  show/hide, copy address / copy key icons) with Copy keys / Copy addresses in the results header, and collapsible Logs strips
  (Phrase -> Key now has a log too). Markup/styling only; element IDs, phrase/key/address logic and copy-all unchanged.
- **Balance Check UI:** now uses the same compact layout as the other transfer tools - a Native / Token switch (Native = token
  address empty, as before), one Wallets card with a "Select" button and a live count of addresses and keys found, a
  `wallets checked / Total` summary, Check balances + Clear icon on one row, compact result rows (short address, balance,
  copy icon) with CSV / JSON export in the results header, and a collapsible Logs strip. Markup/styling only; element IDs and
  balance-check logic unchanged.
- **Withdraw Manager UI:** now uses the same compact layout as W2W, Self Transfer, NFT Transfer and Token Approval - a selected-contract
  card (type tag, tappable address, Native and Token balances), one Developer wallet + Recipient card with "Select" buttons and
  a slim ownership strip, a `Native / Token` summary, gas pill + one Withdraw button on a row, compact contract rows with
  Add / Refresh / Clear icons, and a collapsible Logs strip. Token contracts get a Native / Token switch (Native clears the token
  address, because Withdraw Native only enables while it is empty). Markup/styling only; element IDs and withdraw logic unchanged.
- **Token Approval UI:** now uses the same compact layout as W2W, Self Transfer and NFT Transfer - one Wallets card
  ("Select" button, short masked key box, key count in the caption), one Approval card (Token contract, Spender, Amount
  with Unlimited / Custom / Revoke chips), a `wallets / ok / failed` summary, gas pill + Approve button + Clear icon on
  one row (the button reads "Revoke N wallets" when the amount is 0) and a collapsible Logs strip. Markup/styling
  only; element IDs and approval logic unchanged.
- **NFT Transfer UI:** now uses the same compact layout as W2W and Self Transfer - a 1 -> Many / Many -> 1 switch, grouped
  cards (Sender wallet + Recipients, or Source wallets + Recipient; NFT contract with a compact ERC721 / ERC1155 picker),
  flat 3-per-row NFT tiles with Fetch / All / Clear in the card header, a `selected of loaded` summary, gas pill and
  Transfer / Collect button on one row, and a collapsible Logs strip. Markup/styling only; element IDs and transfer logic
  unchanged (button labels no longer use emoji).
- **Self Transfer UI:** now uses the same compact layout as Multi Key Recipients and W2W so everything fits on one phone
  screen - Native / Token switch, one Wallets card ("Select" button, short masked key box; Token mode adds the token
  contract on top), an amount field with a TXs-per-wallet stepper and quick amount chips, a `wallets x TXs / Est. total`
  summary, gas pill and Execute transfer on one row, and a collapsible Logs strip that folds the key box when open.
  Markup/styling only; element IDs and transfer logic unchanged.
- **W2W Transfer UI:** now uses the same compact layout as Multi Key Recipients so everything fits on one phone
  screen without scrolling - one grouped card (Sender keys / Receivers, each with a "Select" button, a short masked key
  box and an "N valid" line; a "Only N pairs will run" note when the two lists differ), amount row with quick chips
  (MAX highlighted), a `pairs x amount / Total` summary, gas pill and Execute transfer on one row, and a collapsible
  Logs bar like Multi Key Recipients. Opening Logs (or starting a transfer) folds the key boxes so the log box stays on
  screen. Token mode has the same layout plus a Token contract row. Markup/styling only: element IDs and transfer
  logic are unchanged.
- **Multi Key Recipients UI:** now uses the same compact layout as Batch Transfer — one grouped card (Developer wallet /
  Sender keys with "N valid" and pool balance / Recipient), amount row with a Direct | Contract send-mode switch and
  quick chips (MAX highlighted), summary strip, contract row with gas pill and Deploy / Execute transfer, and a
  collapsible Logs bar. Token mode has the same card layout with a one-line retry note and a Start transfer button.
  Swipe left→right = Token, right→left = Native. Markup/styling only: element IDs and transfer logic are unchanged.
- **Batch Transfer spacing (Token only):** a light trim of box heights and gaps (recipients box, rows, summary, logs bar)
  so Deploy / Execute transfer and the collapsed Logs bar sit above the bottom nav in Token mode. Native keeps its
  original spacing. Layout is unchanged: gas pill above the buttons, Logs below them.
- **Batch Transfer buttons scroll again:** Deploy / Execute transfer are no longer pinned; they scroll with the form
  like before (gas pill above them, Logs below, collapsed by default). The page keeps its bottom padding so they
  can always be scrolled fully above the bottom nav.
- **Batch Transfer logs position:** Logs now sit below the docked Deploy / Execute row (still collapsed by default,
  tap the row to expand) instead of inside the scrolling form; the progress bar moved into the dock.
- **Batch Transfer layout fix:** the page is now a flex column while Batch Transfer is open - the form scrolls and the
  gas pill + Deploy / Execute transfer dock stays fixed just above the bottom nav (Native and Token). The previous
  sticky dock never stuck because `.container` is its own overflow box. Logs are collapsed by default and the whole
  Logs row is the tap target (Clear no longer toggles it).
- **Batch Transfer, round 3:** the Native / Token switch is now a small centered pill with a sliding thumb (no longer
  full width). Gas type + Deploy / Execute transfer are docked just above the bottom nav so they no longer disappear
  behind it while you scroll. Logs is collapsible (tap the header) and expanded by default with a taller box.
- **Batch Transfer polish (Native + Token):** the gas pill and the small Select / stepper / icon buttons were being
  stretched to 44px by the global touch rule - they are now compact again. Cards get soft depth, the Native / Token
  switch and the Execute button use the accent gradient, Deploy is an outlined secondary button, and the total strip,
  amount underline and stepper were tidied.
- **Batch Transfer gas type:** one small gas pill (top-right of the Deploy / Execute row) replaces the two duplicate
  Gas Type boxes. It shows only the current mode (AUTO by default); tap it to switch AUTO → 1559 → LEGACY. The same
  setting is used for Deploy and Execute, and the choice is now remembered across app restarts.
- **Batch Transfer buttons:** Deploy (left) and Execute transfer (right) sit side by side again.
- **Transfer Hub home redesigned:** the 3×3 emoji icon grid is replaced by a clean list with Send / Manage / Tools tabs,
  a short description under each tool, and theme-aware colors (works in dark and light mode). All tools open exactly as before.
- **Batch Transfer redesigned to fit one screen:** wallet, recipients, amount, contract and the Deploy / Execute buttons
  are now compact cards with a flat Native / Token switch, a batch-size stepper, one-line total summary and a short log
  box, so little or no scrolling is needed. Saved contracts open from a chevron on the contract row. Layout only: all
  fields, buttons and transfer logic are unchanged.

### Fixed
- **Security: in-app browser requests could be shown under, and answered to, the wrong tab:** a dApp request was tied to whichever tab was on screen, and the request id was chosen by the page (every tab starts at 1), so a background tab's request could carry another site's name, the answer could go to another tab, and the page bridge could be called from third-party iframes. Each request now gets a wallet-side id bound to the tab and site that made it, only the top document can call the bridge (per-site token), answers never fall back to the visible tab, a navigating or closed tab drops only its own requests, and long host names are no longer truncated on the confirmation sheet. The page bridge also no longer exposes the selected wallet address.
- **Security: a token could show another coin's price just by calling itself that:** a token added by contract address (not on CoinGecko) was priced by its *symbol*, which is only text the contract returns about itself, so a scam token named `ETH` showed the real ETH price (and a token named `USDC` showed $1.00, and its ticker overwrote the real coin's entry in the price cache, the Send and Swap USD estimates and the chart). Tokens that are not native coins, built-in tokens or CoinGecko-matched are now priced only by their own contract address on their own chain (DexScreener pair whose base token is exactly that contract), never by ticker. Code: `oneSymbolPriceAllowed` / `oneDexPickPair` in `core/sanitize-and-fetch.js`, `_fetchPriceByContract` in `price-engine-batch-fetchers.js`.
- **Security: hardening of the wallet page, the file access and the dApp confirmation sheets:** third-party search results (CoinGecko / DexScreener / CMC) and the ChainList import are reduced to plain, markup-free fields before they reach `innerHTML` (`oneCleanCoin`, `oneCleanChainlistEntry`); the wallet page has a Content-Security-Policy (no remote scripts, no `<object>`/`<base>`/form posts, frames only for the WalletConnect verify iframe); the main WebView refuses `file://` reads outside the bundled assets and the dApp browser gets no file access and never allows mixed content; every dApp-controlled value on the confirmation sheets is HTML-escaped, full addresses and the whole EIP-712 message are shown before signing; and `wallet_addEthereumChain` now asks the user before a network (and its RPC) is added instead of adding it silently. A swap token that is not verified is priced only by its own contract on the swap network.
- **WalletConnect sheets hidden behind the bottom bar:** the Connect, request and Add network sheets opened under the Home / Swap / Bridge / Profile / Settings bar, so the Reject and Connect (or Confirm) buttons at the bottom of the sheet could not be tapped. The sheets now open above the bar (`wc-sheets.css`, z-index 20002 instead of 19500).
- **QR scanner never decoding on some phones:** when the WebView has `BarcodeDetector` but it cannot actually read (for example no Google Play services), the scanner kept retrying it forever and never tried the built-in `jsQR` decoder, so the camera showed but nothing was ever scanned. After 3 failed reads on a live frame it now switches to `jsQR` (`qr-scanner.js`).
- **Clearer WalletConnect pairing errors:** if the app does not answer within 25 seconds, the message now says whether the WalletConnect relay itself is unreachable (check internet, Project ID and its allowed domains at cloud.reown.com) or the QR code is stale; before it always blamed the QR code. A relay refusal (unauthorized / origin not allowed / invalid Project ID) also gets its own message instead of a raw SDK error (`wc-engine.js`).
- **Seed phrases stay matched after removing keys:** removing wallets from a group (Wallet Groups, EDIT) now also drops their stored seed phrases, so COPY PHRASES no longer pairs the remaining wallets with the wrong phrases.
- **Explorer links were matched by text anywhere in the address:** a link was opened in the system browser if an
  explorer name appeared anywhere in it, even in a query like `?u=etherscan.io`. Only links whose host is an explorer
  (or a subdomain of one) are now treated as explorer links. Also removed an unused public CORS-proxy entry from the
  network configuration and a meaningless `autoVerify` flag from the `one://wallet` link.
- **Notifications stopped appearing after 50, and the "running" notification could come back after the app was killed:**
  after 50 notifications in one session every further transaction notification was silently dropped. Notification
  slots are now reused (oldest first) so they keep appearing. The background-service notification is no longer
  restarted by Android after the app is killed. The service still starts at app launch as before; making it start
  only while work is running is not included because background bots do not all report when they start and stop.
- **Screenshots work again inside the app:** the screenshot / screen-recording block (`FLAG_SECURE`) on the main wallet
  window is removed, so screenshots, screen recording, casting and the Recents preview are allowed. Trade-off: screens
  that display private keys or recovery phrases can now be captured too, so avoid sharing screenshots of those screens.
- **Pull-to-refresh could wipe the Bridge form during a bridge, and a cancelled pull left it stuck:** pulling down on
  the Bridge page while a bridge or swap was running cleared the selected route, amount and recipient mid-transaction.
  Pull-to-refresh is now ignored on the Bridge page while a transaction is running. Also, if a pull was interrupted
  (for example by a system gesture), the pull state and indicator are now reset instead of staying active.
- **Release builds could lose the dApp connection bridge:** only the main wallet bridge was protected from code
  shrinking, so the in-app browser's dApp bridge (connect, sign, send) could be renamed or removed in release builds.
  All bridge methods are now kept. This was fixed from the build configuration and still needs a release-build check
  on a device (connect, sign and send from a dApp).
- **The site name on the dApp approval sheet could belong to a different tab:** the name came from the last page that
  started loading in any tab, so with several tabs open the sheet could show another site's name. It now shows the
  address of the tab that actually sent the request.
- **dApp requests could hang forever when the rejection message contained a quote:** the error text sent back to the
  dApp was escaped in the wrong order, producing a script error, so the dApp's request never finished. The message is
  now safely encoded and the request always ends with the rejection.
- **Security: the native network helper accepted any address and any response size (partial fix):** it now only
  talks to `https://` addresses, refuses loopback, local-network and link-local addresses, stops reading a response
  after 8 MB, and ignores calls with a malformed callback id. A per-host allow-list is not included yet because this
  helper is used for exchange and aggregator requests to many different hosts and needs a device test first.
- **Security: web pages in the in-app browser could launch other apps without a tap:** any non-web link a page loaded
  (including from a redirect or script) was handed straight to Android. Now only `mailto:`, `tel:`, `sms:` and
  `wc:` links are passed on, and only when you tap them; all other schemes are ignored.
- **Security: any web page in the in-app browser could switch your chain or wallet, or open non-web links:** pages
  could call the wallet and chain "selected" callbacks and make the browser remember whatever they sent, and could ask the
  browser to open a tab for any kind of link. Those callbacks are removed; the chain and wallet now change only when
  you pick them in the native chain picker or wallet drawer. Pages can now only open `http://` and `https://` links in
  a new tab.
- **Security: exchange API keys and secrets were stored as plain text:** the API key, secret and passphrase for each
  connected exchange were saved as plain JSON in the app's storage, although the code comment said they were encrypted.
  They are now stored wrapped by a non-exportable Android Keystore key, the same way as the wallet secret. Keys saved
  by earlier versions are converted the next time they are read. If the Keystore is unavailable the previous behaviour is
  used. Use API keys with only the permissions you need (for example, no withdrawal permission if you do not use
  withdrawals in the app).
- **Security: swaps and bridges approved an unlimited token amount to an address supplied by the quote service:** the
  approval was for the maximum possible amount, to a spender taken from the aggregator's response, and if the approval
  timed out or failed to confirm the swap was still sent. Swap, Bridge and Pair-swap now approve only the amount being
  spent, refuse an empty or zero approval address, and stop (nothing is sent) if the approval cannot be confirmed
  on-chain. Because the approval is exact, a new approval is needed for each swap, so a swap that previously reused an
  old unlimited approval will now show an extra approve step.
- **Batch transfer sent 1 token per wallet when the amount was empty or invalid:** in fixed-amount mode an empty, `0`
  or non-numeric Amount silently became 1 whole token for every wallet, and values like `1e-7` failed part-way through.
  The amount is now checked before the bot starts: it must be a plain positive decimal number (for example `1` or
  `0.5`) with no more decimal places than the token has, otherwise nothing is sent and an error is shown in the log.
  Full-balance mode is unchanged.
- **Security: App Lock only appeared at a cold start and had no limit on wrong PIN / pattern attempts:** once unlocked,
  the app stayed unlocked until it was killed, and the PIN or pattern could be tried without limit. The lock screen now
  comes back when the app returns from the background after 30 seconds or more, and after 5 wrong PIN / pattern
  attempts entry is blocked for 30 seconds, doubling with each further miss (up to 1 hour). The count survives
  restarting the app and is cleared by a correct PIN, pattern or biometric unlock. (Not changed here: PIN hashing
  strength, re-asking for the PIN before removing the lock, and tying the encryption key to biometrics.)
- **Security: the wallet encryption secret was stored in plaintext next to the encrypted keys:** the random secret that
  the wallet keys are encrypted with was kept as plain text in the app's storage, right beside the data it protects, so
  anyone able to read that storage could decrypt the keys. The secret is now stored wrapped (AES-256-GCM) by a key held
  in the Android Keystore that cannot be exported from the device. Existing installs are migrated automatically on the
  next launch; if the Keystore is unavailable the app keeps working with the previous behaviour. If the wrapped secret
  can ever not be read, the app never creates a new one over it, so stored wallets are not orphaned. Note: this protects
  against reading the storage files, not against code running inside the app itself.
- **Security: wallet private keys were stored as plaintext on the device in several cases:** every save first wrote
  all keys as plain JSON to a backup entry, and the encrypt step silently returned the plaintext whenever no secret
  was available (for example with no app lock set), so keys could stay unencrypted on disk. Keys are now only ever
  written encrypted: no plaintext backup is written, a failed encryption stops the save and shows an error instead of
  storing plaintext, and with no app lock the app creates its own secret on first launch. Wallets and backups saved as
  plaintext by earlier versions are encrypted (and the old backup entry removed) the next time the app opens.
- **Removing App Lock could make wallets unreadable, and a later save could erase them:** removing the lock left the
  wallet keys encrypted with the lock's master secret, but on the next launch that secret was no longer applied, so the
  keys could not be decrypted. The app then cached the wallets with no keys, and the next save wrote that empty list over
  the stored keys. The master secret is now kept in use while no lock is enabled, and a wallet list that could not be
  decrypted is never cached or saved (changes are blocked with a message instead of overwriting the stored keys).
- **Security: WebView remote debugging was on in release builds:** `setWebContentsDebuggingEnabled(true)` ran
  unconditionally, so anyone with USB / ADB access to an unlocked phone could attach Chrome DevTools to the wallet view
  and read its storage. It is now enabled only when the app is debuggable (debug builds).
- **Security: NFT names, token symbols and chain names could run code in the wallet:** values that come from the chain
  or from remote metadata (NFT name / image / token id / collection name, ERC-20 `symbol()`, chain name / symbol, saved
  swap-pair labels) were put into `innerHTML` unescaped, so a spam NFT or token could run script in the view that holds
  the keys. They are now HTML-escaped at the NFT grids, the NFT chain pickers (which also no longer build `onclick`
  strings from chain data), the swap-pair preview and lists, and the dApp transaction summary; NFT image URLs must be
  `http(s)` or `data:image/*`. This covers the places named in the audit, not every `innerHTML` in the app.
- **Security: a dApp page could approve its own transactions and signatures:** the Confirm / Reject sheet for dApp
  requests was drawn inside the dApp page, and the approve call it used (`OneWeb3Bridge.modalApprove`) was callable by
  the page itself, so a malicious site could send a request and approve it without any tap. The confirmation is now a
  native sheet that the page cannot see or press: Approve / Reject are native buttons, the request id they act on is
  fixed when the sheet opens, and `modalApprove` / `modalReject` are no longer exposed to pages. The request summary is
  shown in a script-less view. Back, tapping outside the sheet, or navigating the tab rejects or closes it as before.
- **Security: a web page in the in-app browser could run code inside the wallet:** the wallet address, chain id and
  request method that a dApp page sends to the browser bridge were put into JavaScript run in the main wallet view with
  only the `"` character escaped, so a `\` in the input could break out of the string. These values are now validated
  at the bridge entry (address `0x` + 40 hex, chain id hex, method name charset) and passed as JSON-quoted literals;
  the transaction-modal labels are HTML-escaped. Applies to wallet select, chain select, dApp requests, account state
  and the transaction modal.
- **Swipe down to close no longer gets stuck half-way (Send token and Select token sheets):** the Send sheet and the Bridge
  chain / token pickers had their own swipe code, and a drag could freeze mid-screen: the WebView cancels the touch when it
  starts a native pan, and nothing handled that cancel; the gesture also gave up on the first sideways wobble or when the
  first few pixels were not straight down. All of them now use one shared helper (`scripts/shared/ui/sheet-swipe-close.js`)
  where every way a gesture can end (lift, cancel, app blur, new touch) resolves the sheet fully open or fully closed.
  Direction is locked after ~8px, a pull from the top of the token list drags the sheet, a scrolled list just scrolls, and
  swiping the dim area above the sheet closes it too. Bridge pickers keep their `!important` CSS states.

- **Bridge: scrolling the routes list triggered pull-to-refresh:** the bridge page never scrolls itself, so pull-to-refresh
  always saw "at the top" while the routes list scrolled inside it. Dragging the list back up then counted as a pull and
  could refresh (clear) the page. Pull-to-refresh on Bridge now only starts when the routes list is scrolled to its top.

### Changed
- **New app icon and logo:** a bold white "1" on a violet-to-cyan gradient replaces the previous glossy wallet icon. Updated the launcher icons (square and round), the browser favicon and the files in `docs/branding/`. All of them are generated from one definition by `tools/make_brand_assets.py`.
- **BRIDGE NOW / SWAP NOW button look:** the button is now a compact pill (fits its content, centred) with a `#e3edb7`
  soft gradient, dark text and a soft tinted shadow, in both dark and light theme. The look now lives in one CSS rule
  (`#br-exec-btn` in `styles/base/bridge-cards-bottom-nav-and-fab.css`, via `--br-exec-*` variables); scripts no longer
  write the old gradient inline when the button is reset, loading or re-enabled. The loading spinner uses the same text colour.
- **Bridge route cards width:** the route cards are inset by 10px more on the left and right, so they are narrower than
  the swap panel above. The card design itself is unchanged.
- **Bridge page layout:** FROM and TO now sit in one swap panel with the flip button on the divider between them.
  Chain and token pills are side by side on the left and the amount is on the right (FROM and TO); the balance
  (left) and USD value (right) share one row under them. The % slider and MAX stay in the FROM section, and the
  recipient row is now full width (34px tall) with a larger SELECT tag. The BRIDGE NOW button has more padding.
  Look and feel are unchanged, and every element id and handler is kept (`br-from-amount`, `br-pct-slider`,
  `br-flip-btn`, `br-exec-btn`, ...), so no script changes.
- **Bridge and Send token pickers now match the Swap one:** same compact **Select token** sheet (handle, header, 38px
  search with **Paste**, "All tokens on <chain>" label, 38px logos, selected row tinted with a tick, "No tokens found").
  Bridge keeps its LiFi list, contract-address lookup and balance sort; Send keeps its network tabs and "Highest value
  first" order and gains search. Token names and logos are now added to the list with DOM calls (no raw HTML), so a
  token with a crafted name cannot inject markup. The shared sheet classes (`sw-tp-*`) live in
  `styles/features/swap/swap-token-picker.css`.
- **Swap token picker redesign:** compact **Select token** sheet (80% height, slimmer handle / header / 38px search with a
  **Paste** button), 38px token logos, selected token highlighted with a tick, "All tokens on <chain>" label and a
  "No tokens found" empty state. New `styles/features/swap/swap-token-picker.css`; the dim backdrop is lighter.
- **Swipe down to close (token picker and other bottom sheets):** more reliable. Closes from the handle, header, the token
  list (when pulled down from its top) and the dim area above the sheet. Diagonal thumb swipes no longer abort (direction is
  locked after ~8px instead of cancelling at 38px sideways drift), short quick flicks close (60px / 0.35px/ms, smoothed
  velocity), a leftover timer from the previous gesture can no longer interfere, and the keyboard is dismissed on close.
  `touch-action` set on the sheet so the WebView does not take over the gesture.
- **Swap screen polish:** same layout and features, cleaner look. Larger header chips, bigger FROM / TO labels,
  borderless large amount text (24px in, 22px out), taller percent slider (1 / 25 / 50 / 75 / 100%) and MAX button,
  softer Swap button glow. **Live router** rows are now flat and inset 6% from both sides (neutral border; purple border and tick on
  the selected route, `BEST` tag on the top route), and Gas / Impact text wraps instead of being cut off with "...".
  Light-mode overrides updated to match.
- **Swap router list height:** the Live router list now measures the space between its top and the bottom nav
  (`swFitDexScroll`, re-run on resize and whenever the swap card changes), so the last router card is no longer
  hidden under the nav bar. Replaced the old fixed `calc(100vh - 420px ...)` guess and the 72px bottom padding.
- **Swap popups:** **Swap Settings** and **Recent Swaps** now open as centered popups (fade + scale) above the bottom
  nav instead of bottom sheets; tap outside, the X, or hardware back closes them (hardware back now also closes Recent
  Swaps). Opening either one drops focus from the amount field, so the keyboard no longer pops up. Slippage chips
  share the row evenly, history rows get a green check, larger text and a proper empty state. Swipe-down-to-close
  was removed for these two popups.
- **Swap gas type:** the three-button Gas Type row is now one compact "Network fee" pill above the Swap button.
  Default is AUTO; tap the pill to cycle AUTO / 1559 / LEGACY (`window._ngCycle`, same `OneGasMode` as before).
- **Send screen navigation:** swipe-down-to-close is turned off on the Send screen (it opts out with
  `data-no-swipe`); leave with the header back arrow or the hardware back button. Hardware back now closes the
  top layer first: Confirm transaction sheet, then Select token sheet, then the Send screen, then returns to the
  previous page. The bottom nav stays visible while Send is open.
- **Token action sheet redesign:** tapping a token now opens a calm bottom sheet: token header with chain dot, round
  chart and close buttons, a **Balance** row (read from the home token card), and Send / Swap / Bridge as one grouped
  list with a short subtitle each (no gradients or glow). Handlers unchanged (Send pre-selects token and chain, Swap and
  Bridge pass the token, Chart opens the full chart); swipe-down still closes this sheet. Styles moved from inline to
  `.tas-*` classes in `home-header-portfolio-and-token-list.css`.
- **Receive screen polish:** Group and Wallet stay as two dropdowns (taller, rounder, same field style as Send),
  larger QR with soft glow, balanced address card, COPY / SHARE buttons with a green "COPIED" state (now a CSS
  class instead of inline colors), and a note that the same address works on all EVM networks. Logic unchanged.
- **Select token sheet:** swipe down on the handle, header or the list (when scrolled to the top) to close it;
  a short drag snaps back.
- **Send screen redesign:** amount-first layout (token pill, 25/50/75/Max chips, balance), one From card with a
  short address, recipient field with paste + QR + "Choose from my wallets", and a state-aware SEND button
  ("Enter an amount" / "Enter recipient address" / "Send ETH"). New **Select token** sheet with an
  **All networks** tab and per-network tabs, sorted by USD value. Network fee row: tap the pill to cycle
  Auto / EIP-1559 / Legacy. New file `scripts/features/wallet/app-main/send-token-sheet.js`.
- **New logo (v3):** blue wallet with card, cash and "1" mark on a rounded-square with the "One Wallet" wordmark;
  launcher icons (square + round), splash, PWA icons, favicon/apple-touch icon, dApp provider icon and
  `docs/branding/` updated.
- **New logo (v2):** gradient coin with a "1" and a clasp notch on a dark rounded-square; launcher icons, splash,
  PWA icons, dApp provider icon and `docs/branding/` updated.
- **Rebrand to One Wallet.** New logo (`docs/branding/`), app name, launcher icons, splash/lock screen, PWA
  manifest/icons, notifications, biometric prompts, EIP-6963 provider name/icon, CI artifact names
  (`OneWallet-v*.apk`) and docs. All former brand identifiers were renamed: Java package/`namespace`/`applicationId`
  `com.one.wallet`, `One*` classes and files, `OneAndroid`/`OneBridge` JS bridges, `one_*` storage keys, the PBKDF2 salt,
  proxy/integrator ids. **This is a new app id: installs of earlier builds do not update in place and their on-device
  data is not carried over — export/back up wallets in the old app first, then import them into the new one.**
- Frontend files grouped into topic folders (65 files moved with `git mv`, content unchanged; the generated
  `index.html` is identical apart from paths, tag order unchanged): bridge scripts → `bridge/{pickers,history,routes,providers,execute}/`,
  `core/{capacitor-background,console,pwa}/`, `shared/{custom-rpc,currency}/`, `shared/rpc-manager.js` and the exchange
  deposit/withdraw modals and `base-swap-bot` now sit next to their parts, transfer wallet-picker → `transfer/wallet-picker/`,
  wallet token cache → `wallet/tokens/`, contract modals `web3/` → `transfer/contracts/`. Transfer Hub styles
  (`th-*` from `styles/base/` and `features/send/`) → `styles/features/transfer/`; lock-method picker and token manager
  styles → `features/wallet/`; swap page styles → `features/swap/`.
- HTML partial `exchange-deposit-modals` renamed to `exchange-deposit-withdraw-modals` (it holds the withdraw modals too);
  generated `index.html` byte-identical.
- `frontend/index.html` is no longer committed. It is generated from `html-src/` by Gradle (`:app:generateHtml`) before
  every build; the remaining inline markup in `index.src.html` was moved into partials (output byte-identical).
- Repository restructured: web UI moved from `app/src/main/assets/` to `frontend/`
  (`css/` → `styles/{base,shared,features}`, `js/` → `scripts/{core,shared,features}`, `js/vendor/` → `vendor/`).
- Java classes grouped by role: `browser/InAppBrowserActivity`, `service/OneForegroundService`,
  `bridge/OneAndroidBridge` (extracted from `MainActivity`; members it needs are now `public`; ProGuard rule updated).
- Frontend scripts regrouped by feature: bridge scripts → `scripts/features/bridge/`, swap UI → `features/swap/`,
  send overlay → `features/send/` (previously split between `wallet/delegation-modal/` and `shared/ui/`). Script order unchanged.
- CI now runs `tools/check_assets.py` before building.

### Added
- `docs/`, `.gitignore`, `.editorconfig`, `CHANGELOG.md`, `SECURITY.md`, `CONTRIBUTING.md`.

### Removed
- `PUSH_TO_GITHUB.sh` (obsolete bootstrap script that force-pushed to a different repository).
