// USD value of every wallet and every group, for the wallet drawers (see wallet-drawer-ui.js).
//
//   WUV.keyCell(group, privateKey)  -> { text, cls }   value of one wallet
//   WUV.groupCell(group)            -> { text, cls }   sum of every wallet in the group
//   WUV.attach(container)           paints the cells of a drawer list and keeps them up to date
//
// How the numbers are made
//   - A wallet's value = sum over the group's token list (same list Home uses for that group, all networks)
//     of balance x price. Prices come from the app's price cache (_globalPriceCache).
//   - Balances of wallets other than the active one are not in the Home balance cache, so they are read here,
//     in bulk: one Multicall3 `aggregate3` call per ~200 (wallet, token) pairs and chain, chains in parallel.
//     If a chain has no Multicall3 the pairs are read one by one (bounded).
//   - Results are kept in memory and in localStorage (`one_wuv_bal_v1`, public addresses only, non-zero balances
//     only), so the drawer shows the last known values at once and refreshes them in the background.
//   - A wallet is read again only when its last read is older than TTL_MS.
//   - WUV.invalidate(addrs) forgets when those wallets were last read, so the next drawer open reads them again
//     at once (balance-sync.js calls it after a send / swap / bridge).
(function (global) {
  'use strict';

  var LS_KEY = 'one_wuv_bal_v1';
  var TTL_MS = 45 * 1000;
  var MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
  var CHUNK = 200;            // (wallet, token) pairs per aggregate3 call
  var SINGLE_POOL = 6;        // parallel single calls when a chain has no Multicall3
  var SINGLE_GIVE_UP = 8;     // consecutive single failures before a chain is skipped

  var MC_ABI = [
    'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)',
    'function getEthBalance(address addr) view returns (uint256 balance)'
  ];
  var ERC20_ABI = ['function balanceOf(address) view returns (uint256)'];

  var store = loadStore();          // { addrLower: { t: ms, b: { tokKey: number } } }  (persisted)
  var seenAt = {};                  // addrLower -> { tokKey: ms }                          (memory only)
  var addrCache = new Map();        // private key -> address ('' when invalid)
  var extraPrices = {};             // cgId -> { usd }  prices of tokens the Home price cache does not hold
  var attached = [];                // drawer list containers to repaint
  var running = null, pendingGroups = null, saveTimer = null, paintTimer = null;

  // ── storage ──
  function loadStore() {
    try {
      var o = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
      return (o && typeof o === 'object') ? o : {};
    } catch (_) { return {}; }
  }
  function saveStoreSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try { localStorage.setItem(LS_KEY, JSON.stringify(store)); } catch (_) {}
    }, 800);
  }

  // ── addresses ──
  function addrOf(pk) {
    if (addrCache.has(pk)) return addrCache.get(pk);
    var a = '';
    try { a = (global.WDU ? global.WDU.addressOf(pk) : '') || ''; } catch (_) {}
    a = a ? a.toLowerCase() : '';
    addrCache.set(pk, a);
    return a;
  }
  function addrIfKnown(pk) { return addrCache.has(pk) ? addrCache.get(pk) : null; }

  // ── token list of a group (same rules as loadSavedTokens, but read-only and for any group) ──
  var tokMemo = {};   // storage key -> { raw, rem, list }  (re-used while the saved lists do not change)
  function tokensFor(g) {
    var list = [];
    try {
      var defs = (typeof DEFAULT_TOKENS !== 'undefined' && Array.isArray(DEFAULT_TOKENS)) ? DEFAULT_TOKENS : [];
      var sk = (g && g.id != null) ? 'one_custom_tokens_' + g.id : null;
      var raw = sk ? localStorage.getItem(sk) : null;
      var rem = sk ? (localStorage.getItem(sk + '_removed_defaults') || '') : '';
      var memo = sk ? tokMemo[sk] : null;
      if (memo && memo.raw === raw && memo.rem === rem && memo.defs === defs) return memo.list;
      if (raw) {
        list = (JSON.parse(raw) || []).filter(Boolean);
        var have = {}, removed = {};
        list.forEach(function (t) { have[t.id] = 1; });
        try { (JSON.parse(rem || '[]') || []).forEach(function (id) { removed[id] = 1; }); } catch (_) {}
        defs.forEach(function (d) { if (!have[d.id] && !removed[d.id]) list.push(d); });
      } else {
        list = defs.slice();
      }
      if (typeof REMOVED_TOKEN_IDS !== 'undefined' && REMOVED_TOKEN_IDS && REMOVED_TOKEN_IDS.has) {
        list = list.filter(function (t) { return !REMOVED_TOKEN_IDS.has(t.id); });
      }
      list = list.filter(function (t) {
        if (!t) return false;
        if (t.isNative) return true;
        return typeof t.contract === 'string' && t.contract.length > 10 && t.contract.indexOf('...') < 0;
      });
      if (sk) tokMemo[sk] = { raw: raw, rem: rem, defs: defs, list: list };
    } catch (_) { list = []; }
    return list;
  }
  function tokKey(t) {
    return (t.chainId || 8453) + ':' + (t.isNative ? 'native' : String(t.contract).toLowerCase());
  }

  // ── prices ──
  function priceOf(t) {
    var pc = (typeof _globalPriceCache !== 'undefined') ? _globalPriceCache : null;
    var pd = null;
    var bySymbolOk = !(typeof oneSymbolPriceAllowed === 'function') || oneSymbolPriceAllowed(t);
    if (pc) {
      if (bySymbolOk && t.cgId && pc[t.cgId]) pd = pc[t.cgId];
      if (!pd) pd = pc['__tid__' + t.id] || null;
    }
    if (!pd && bySymbolOk && t.cgId && extraPrices[t.cgId]) pd = extraPrices[t.cgId];
    return (pd && pd.usd > 0) ? pd.usd : 0;
  }

  // ── values ──
  // null = this wallet has not been read yet
  function valueOfAddr(addr, tokens) {
    var e = store[addr];
    if (!e) return null;
    var sum = 0;
    for (var i = 0; i < tokens.length; i++) {
      var bal = e.b && e.b[tokKey(tokens[i])];
      if (bal > 0) { var p = priceOf(tokens[i]); if (p > 0) sum += bal * p; }
    }
    return sum;
  }

  function fmt(v) {
    if (v > 0 && v < 0.01 && (!global._oneCurrency || global._oneCurrency === 'USD')) return '<$0.01';
    try { if (typeof _formatCurrencyDisplay === 'function') return _formatCurrencyDisplay(v); } catch (_) {}
    return '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function cell(v, partial) {
    if (v == null) return { text: '···', cls: 'wdu-wait' };
    return { text: fmt(v), cls: (v > 0 ? '' : 'wdu-zero') + (partial ? ' wdu-partial' : '') };
  }

  function keyCell(g, pk) {
    var a = addrOf(pk);
    if (!a) return { text: '', cls: '' };
    return cell(valueOfAddr(a, tokensFor(g)), false);
  }

  function groupCell(g, tokens) {
    var keys = (g && g.keys) || [];
    if (!keys.length) return { text: '', cls: '' };
    tokens = tokens || tokensFor(g);
    var sum = 0, known = 0, valid = 0;
    for (var i = 0; i < keys.length; i++) {
      var a = addrIfKnown(keys[i]);
      if (a === null) { valid++; continue; }           // address not worked out yet
      if (!a) continue;                                // invalid key
      valid++;
      var v = valueOfAddr(a, tokens);
      if (v != null) { sum += v; known++; }
    }
    if (!known) return cell(null);
    return cell(sum, known < valid);
  }

  // ── painting ──
  function paint(container) {
    if (!container || !container.isConnected) return false;
    var o = container._wduOpts;
    var groups = (o && o.groups) || [];
    var gMemo = {};
    function toks(gi) { return gMemo[gi] || (gMemo[gi] = tokensFor(groups[gi])); }
    function apply(el, c) {
      if (el.textContent !== c.text) el.textContent = c.text;
      var base = el.getAttribute('data-base') || '';
      var cls = base + (c.cls ? ' ' + c.cls : '');
      if (el.className !== cls) el.className = cls;
    }
    var gv = container.querySelectorAll('[data-gv]');
    for (var i = 0; i < gv.length; i++) {
      var gi = parseInt(gv[i].getAttribute('data-gv'), 10);
      if (groups[gi]) apply(gv[i], groupCell(groups[gi], toks(gi)));
    }
    var kv = container.querySelectorAll('[data-kv]');
    for (var j = 0; j < kv.length; j++) {
      var p = kv[j].getAttribute('data-kv').split(':');
      var g = groups[parseInt(p[0], 10)];
      var pk = g && g.keys ? g.keys[parseInt(p[1], 10)] : null;
      if (pk) apply(kv[j], keyCell(g, pk));
    }
    return true;
  }

  function paintAllSoon() {
    if (paintTimer) return;
    paintTimer = setTimeout(function () {
      paintTimer = null;
      attached = attached.filter(function (c) { return paint(c); });
    }, 200);
  }

  // ── bulk balance reading ──
  function yieldUi() { return new Promise(function (r) { setTimeout(r, 0); }); }

  async function ensureAddrs(groups) {
    var n = 0;
    for (var gi = 0; gi < groups.length; gi++) {
      var keys = (groups[gi] && groups[gi].keys) || [];
      for (var ki = 0; ki < keys.length; ki++) {
        if (!addrCache.has(keys[ki])) {
          addrOf(keys[ki]);
          if (++n % 12 === 0) { await yieldUi(); paintAllSoon(); }
        }
      }
    }
  }

  // Prices for tokens the Home price cache does not hold (custom tokens of other groups).
  async function ensurePrices(allTokens) {
    try { if (typeof fetchAllPrices === 'function') await fetchAllPrices(); } catch (_) {}
    var pc = (typeof _globalPriceCache !== 'undefined') ? _globalPriceCache : null;
    var missing = {};
    allTokens.forEach(function (t) {
      if (t.cgId && !(pc && pc[t.cgId]) && !extraPrices[t.cgId]) missing[t.cgId] = 1;
    });
    var ids = Object.keys(missing);
    if (!ids.length) return;
    try {
      if (typeof _batchFetchBinance === 'function') Object.assign(extraPrices, (await _batchFetchBinance(ids)) || {});
    } catch (_) {}
    ids = ids.filter(function (id) { return !extraPrices[id]; });
    if (ids.length) {
      try {
        if (typeof _batchFetchCoinGecko === 'function') Object.assign(extraPrices, (await _batchFetchCoinGecko(ids)) || {});
      } catch (_) {}
    }
  }

  function record(addr, tk, bal, now) {
    var e = store[addr] || (store[addr] = { t: now, b: {} });
    e.t = now;
    if (bal > 0) e.b[tk] = bal; else delete e.b[tk];
    (seenAt[addr] || (seenAt[addr] = {}))[tk] = now;
  }

  async function readChain(chainId, jobs, onChunk) {
    var mcIface = new ethers.Interface(MC_ABI);
    var erc = new ethers.Interface(ERC20_ABI);
    var mcDead = false, singleFails = 0;

    function callOf(j) {
      return j.tok.isNative
        ? { target: MULTICALL3, allowFailure: true, callData: mcIface.encodeFunctionData('getEthBalance', [j.addr]) }
        : { target: j.tok.contract, allowFailure: true, callData: erc.encodeFunctionData('balanceOf', [j.addr]) };
    }
    function toNum(raw, tok) {
      return parseFloat(ethers.formatUnits(raw, tok.isNative ? 18 : (tok.decimals || 18)));
    }

    async function single(j) {
      return _withRpcFallback(chainId, function (p) {
        if (j.tok.isNative) return p.getBalance(j.addr).then(function (r) { return toNum(r, j.tok); });
        return new ethers.Contract(j.tok.contract, ERC20_ABI, p).balanceOf(j.addr).then(function (r) { return toNum(r, j.tok); });
      }, 4000);
    }

    for (var i = 0; i < jobs.length; i += CHUNK) {
      var part = jobs.slice(i, i + CHUNK);
      var done = false;
      if (!mcDead) {
        try {
          var calls = part.map(callOf);
          var res = await _withRpcFallback(chainId, function (p) {
            return new ethers.Contract(MULTICALL3, MC_ABI, p).aggregate3.staticCall(calls);
          }, 15000);
          var now = Date.now();
          for (var k = 0; k < part.length; k++) {
            // each result is (bool success, bytes returnData); read by position, names are not kept by every ethers build
            var r = res[k];
            var ok = r && r[0], rd = r && r[1];
            if (!ok || !rd || rd.length < 66) continue;      // failed call: keep the old value
            var raw = part[k].tok.isNative
              ? mcIface.decodeFunctionResult('getEthBalance', rd)[0]
              : erc.decodeFunctionResult('balanceOf', rd)[0];
            record(part[k].addr, part[k].tk, toNum(raw, part[k].tok), now);
          }
          done = true;
        } catch (_) {
          if (i === 0) mcDead = true;                      // first chunk failed: this chain has no usable Multicall3
        }
      }
      if (!done) {
        var q = part.slice(), workers = [];
        var worker = async function () {
          while (q.length && singleFails < SINGLE_GIVE_UP) {
            var j = q.shift();
            try { record(j.addr, j.tk, await single(j), Date.now()); singleFails = 0; }
            catch (_) { singleFails++; }
          }
        };
        for (var w = 0; w < SINGLE_POOL; w++) workers.push(worker());
        await Promise.all(workers);
        if (singleFails >= SINGLE_GIVE_UP) break;          // chain unreachable: skip the rest
      }
      onChunk();
    }
  }

  async function runRefresh(groups) {
    await ensureAddrs(groups);

    // every (wallet, token) pair that is stale, per chain, in group order (the group asked for first comes first)
    var perChain = {}, allTokens = [], seenPair = {};
    var now = Date.now();
    groups.forEach(function (g) {
      var toks = tokensFor(g);
      toks.forEach(function (t) { allTokens.push(t); });
      ((g && g.keys) || []).forEach(function (pk) {
        var a = addrIfKnown(pk);
        if (!a) return;
        toks.forEach(function (t) {
          var tk = tokKey(t), pair = a + '|' + tk;
          if (seenPair[pair]) return;
          seenPair[pair] = 1;
          var last = (seenAt[a] && seenAt[a][tk]) || 0;
          if (now - last < TTL_MS) return;
          var c = t.chainId || 8453;
          (perChain[c] || (perChain[c] = [])).push({ addr: a, tok: t, tk: tk });
        });
      });
    });

    // forget wallets that are in no group any more (only when this call covers every saved group)
    try {
      var saved = (typeof loadWalletGroups === 'function') ? (loadWalletGroups() || []) : null;
      if (saved && saved.every(function (sg) { return groups.some(function (g) { return g.id === sg.id; }); })) {
        var live = {};
        groups.forEach(function (g) { ((g && g.keys) || []).forEach(function (pk) { var a = addrIfKnown(pk); if (a) live[a] = 1; }); });
        Object.keys(store).forEach(function (a) { if (!live[a]) delete store[a]; });
      }
    } catch (_) {}

    await ensurePrices(allTokens);
    paintAllSoon();

    var chains = Object.keys(perChain);
    if (!chains.length) return;
    await Promise.all(chains.map(function (c) {
      return readChain(parseInt(c, 10), perChain[c], function () { saveStoreSoon(); paintAllSoon(); })
        .catch(function () {});
    }));
    saveStoreSoon();
    paintAllSoon();
  }

  // Reads / refreshes the balances of every wallet in `groups` (first = group indexes to do first).
  function refresh(groups, first) {
    groups = (groups || []).filter(Boolean);
    if (first && first.length) {
      var rank = {}; first.forEach(function (gi, n) { rank[gi] = n; });
      groups = groups.map(function (g, gi) { return { g: g, r: (gi in rank) ? rank[gi] : 1e6 + gi }; })
        .sort(function (a, b) { return a.r - b.r; })
        .map(function (x) { return x.g; });
    }
    if (running) { pendingGroups = groups; return running; }
    running = runRefresh(groups).catch(function () {}).then(function () {
      running = null;
      if (pendingGroups) { var next = pendingGroups; pendingGroups = null; return refresh(next); }
    });
    return running;
  }

  // A balance changed outside the drawer (send / swap / bridge): make the next refresh re-read these wallets
  // even if they were read less than TTL_MS ago. No addresses = every wallet.
  function invalidate(addrs) {
    if (addrs && addrs.length) {
      addrs.forEach(function (a) { if (a) delete seenAt[String(a).toLowerCase()]; });
    } else {
      seenAt = {};
    }
  }

  // Called by WDU.renderList after it drew a list: fills the cells and starts the background refresh.
  function attach(container, firstGroupIdx) {
    if (!container) return;
    if (attached.indexOf(container) < 0) attached.push(container);
    paint(container);
    var o = container._wduOpts;
    if (o && o.groups) refresh(o.groups, firstGroupIdx);
  }

  global.WUV = {
    keyCell: keyCell,
    groupCell: groupCell,
    attach: attach,
    refresh: refresh,
    invalidate: invalidate,
    paint: paint,
    tokensFor: tokensFor,
    busy: function () { return !!running || !!pendingGroups; }
  };
})(window);
