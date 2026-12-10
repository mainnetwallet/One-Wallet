// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: IN-APP BROWSER GLUE (P12)
// The in-app browser (InAppBrowserActivity) has ONE native chain picker and ONE native wallet drawer. Solana is a row of
// that picker; while the browser is on Solana (or while a site asks for sol_connect) the same drawer lists the Solana
// wallets instead of the EVM ones. This file is the main-wallet side of that:
//   getBrowserSolWalletDataJson()  same JSON shape as getBrowserWalletDataJson(), from the Solana store (no keys)
//   SOL.browser.walletForConnect() the wallet a new sol_connect would use (the browser's choice, else the only wallet)
//   SOL.browser.ask(...)           no choice yet and several wallets: open the drawer and park the connect request
//   SOL.browser.pick(address)      called by Java when a row of the drawer is tapped; resumes the parked connect
//   SOL.browser.clear()            called by Java when the chosen row is tapped again (disconnects every site)
//   SOL.browser.drawerClosed()     called by Java when the drawer closes: a parked connect is answered "rejected"
// The browser-wide choice mirrors the EVM one (one selected wallet for every site). Pages are told through
// window.solana._oneUpdate (Java side); the provider only follows it while the page is connected, so a site that never
// connected never learns an address. A lock tells every page (null) through OneAndroid.web3UpdateSolAccount('').
// Nothing here touches a key: addresses and labels only.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || !SOL.dapp || !SOL.store || SOL.browser) return;
  var D = SOL.dapp;
  var _pending = null;   // { reqId, paramsJson, host }: a sol_connect waiting for the person to choose a wallet

  function _android() { try { return (typeof OneAndroid !== 'undefined') ? OneAndroid : null; } catch (e) { return null; } }
  function _reject(reqId, msg) { try { var A = _android(); if (A) A.web3Reject(reqId, msg); } catch (e) { /* ignore */ } }
  function _wallets() { try { return SOL.store.addresses(); } catch (e) { return []; } }
  function _known(a) { return typeof a === 'string' && a.length > 0 && SOL.isAddress(a) && !!SOL.store.findAddress(a); }

  // The wallet the person chose in the browser: kept for this session, restored from the app's own saved choice.
  function selected() {
    var a = window._oneBrowserSolAddress;
    if (!a) {
      try { var A = _android(); a = (A && A.getPersistedBrowserSolWallet) ? A.getPersistedBrowserSolWallet() : ''; } catch (e) { a = ''; }
    }
    if (_known(a)) { window._oneBrowserSolAddress = a; return a; }
    window._oneBrowserSolAddress = null;
    return null;
  }

  function hasWallets() { return _wallets().length > 0; }

  // The wallet a NEW connection would use: the browser's choice; with exactly one Solana wallet there is nothing to ask.
  function walletForConnect() {
    var s = selected();
    if (s) return s;
    var all = _wallets();
    return all.length === 1 ? all[0].address : null;
  }

  // Same shape as getBrowserWalletDataJson(): [{ id, name, wallets: [{ address, label }] }]. Never a secret.
  function groupsJson() {
    try {
      if (typeof SOL.enabled === 'function' && !SOL.enabled()) return '[]';
      var groups = SOL.store.getGroups().filter(function (g) { return g && g.wallets && g.wallets.length > 0; });
      return JSON.stringify(groups.map(function (g, gi) {
        return {
          id: g.id || ('s' + gi), name: g.name || ('Solana ' + (gi + 1)),
          wallets: g.wallets.map(function (w, i) { return { address: w.address, label: w.label || ('Wallet ' + (i + 1)) }; })
        };
      }));
    } catch (e) { return '[]'; }
  }

  // A sol_connect with no wallet chosen yet: park it and let the person choose in the native drawer.
  function ask(reqId, paramsJson, host) {
    if (_pending) _reject(_pending.reqId, 'Superseded by new request');
    _pending = { reqId: reqId, paramsJson: paramsJson, host: host };
    try { var A = _android(); if (!A || !A.web3OpenSolWalletDrawer) throw new Error('no drawer'); A.web3OpenSolWalletDrawer(); }
    catch (e) { _pending = null; _reject(reqId, 'Could not open the wallet list.'); }
  }

  // A row of the drawer was tapped. Every connected site follows the new wallet (one wallet for the whole browser, as on
  // EVM); a parked connect continues and still shows its own Connect sheet for the chosen wallet.
  function pick(address) {
    if (!_known(address)) return false;
    window._oneBrowserSolAddress = address;
    try { D.connections().forEach(function (c) { try { D.connect(c.host, address); } catch (e) { /* ignore */ } }); } catch (e) { /* ignore */ }
    var p = _pending; _pending = null;
    if (p && typeof window.oneHandleSolanaRequest === 'function') window.oneHandleSolanaRequest(p.reqId, 'sol_connect', p.paramsJson, p.host);
    return true;
  }

  // The chosen row was tapped again: no wallet is chosen any more and no site stays connected.
  function clear() {
    window._oneBrowserSolAddress = null;
    try { D.clearConnections(); } catch (e) { /* ignore */ }
    if (_pending) { _reject(_pending.reqId, 'User rejected the request'); _pending = null; }
    return true;
  }

  function drawerClosed() {
    if (!_pending) return false;
    _reject(_pending.reqId, 'User rejected the request');
    _pending = null;
    return true;
  }

  // A tab that navigated away or closed takes its parked connect with it (nothing is left to answer).
  var _prevDrop = window._oneDropBrowserRequests;
  window._oneDropBrowserRequests = function (ids) {
    try { if (_pending && Array.isArray(ids) && ids.indexOf(Number(_pending.reqId)) !== -1) _pending = null; } catch (e) { /* ignore */ }
    if (typeof _prevDrop === 'function') return _prevDrop.apply(this, arguments);
  };

  // Locking the app: every page hears "disconnected" at once. Saved connections stay, so a page can reconnect silently
  // (connect({ onlyIfTrusted: true })) after the next unlock.
  if (typeof SOL.on === 'function') {
    SOL.on('store:locked', function () {
      try { var A = _android(); if (A && A.web3UpdateSolAccount) A.web3UpdateSolAccount(''); } catch (e) { /* ignore */ }
    });
  }

  SOL.browser = { selected: selected, hasWallets: hasWallets, walletForConnect: walletForConnect, groupsJson: groupsJson, ask: ask, pick: pick, clear: clear, drawerClosed: drawerClosed };
  // Called by InAppBrowserActivity (evaluateJavascript) to fill its wallet drawer while the browser is on Solana.
  window.getBrowserSolWalletDataJson = groupsJson;
})();
