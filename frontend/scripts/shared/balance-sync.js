// One place to call after ANY action that moves a balance (send, swap, bridge, ...).
//
//   oneBalanceChanged({ addrs: ['0x..', ...] })     addrs = wallets touched (default: the active Home wallet)
//
// What it does
//   1. now:   recalculates the portfolio total from the Home cards, saves the balance cache and the token-list
//             snapshot (so a reopen right after the action does not show the old numbers)
//   2. now:   tells the wallet drawers (WUV) to read these wallets again the next time a drawer opens
//   3. later: reads the real balances from the chain (loadTokens) twice, because an RPC node can still answer with the
//             pre-transaction balance for a few seconds. The first read comes late enough not to undo the optimistic
//             numbers the caller already put on screen; the second one catches slow nodes. Each call restarts the timers.
(function (global) {
  'use strict';

  var VERIFY_MS = [8000, 25000];
  var timers = [];

  function addrOfKey(k) {
    try { return k ? new ethers.Wallet(k.startsWith('0x') ? k : '0x' + k).address.toLowerCase() : ''; } catch (_) { return ''; }
  }

  function activeAddr() {
    try { if (typeof homeActiveKey !== 'undefined' && homeActiveKey) return addrOfKey(homeActiveKey); } catch (_) {}
    return '';
  }

  function cleanAddrs(list) {
    var out = [], seen = {};
    (list || []).forEach(function (a) {
      a = a ? String(a).toLowerCase() : '';
      if (/^0x[0-9a-f]{40}$/.test(a) && !seen[a]) { seen[a] = 1; out.push(a); }
    });
    return out;
  }

  function invalidateDrawers(addrs) {
    try { if (global.WUV && typeof global.WUV.invalidate === 'function') global.WUV.invalidate(addrs); } catch (_) {}
  }

  function persist() {
    try { if (typeof _saveBalanceCache === 'function') _saveBalanceCache(); } catch (_) {}
    try { if (typeof global._onePTRSaveNow === 'function') global._onePTRSaveNow(); } catch (_) {}
  }

  function changed(opts) {
    opts = opts || {};
    var addrs = cleanAddrs(opts.addrs);
    if (!addrs.length) addrs = cleanAddrs([activeAddr()]);

    try { if (typeof _recalcPortfolioTotal === 'function') _recalcPortfolioTotal(); } catch (_) {}
    persist();
    invalidateDrawers(addrs);

    timers.forEach(clearTimeout);
    timers = VERIFY_MS.map(function (ms) {
      return setTimeout(function () {
        invalidateDrawers(addrs);
        try {
          if (typeof loadTokens === 'function' && typeof homeActiveKey !== 'undefined' && homeActiveKey) loadTokens();
        } catch (_) {}
      }, ms);
    });
  }

  global.oneBalanceChanged = changed;
})(window);
