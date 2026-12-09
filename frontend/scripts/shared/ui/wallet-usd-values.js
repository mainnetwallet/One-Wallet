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
//
// Keeping the drawer smooth with many wallets (200 wallets x ~50 tokens = ~10k balances per refresh)
//   - The RPC calls are async, but building / decoding them (ethers ABI work), deriving addresses from private keys,
//     repainting the cells and writing localStorage all run on the UI thread. Done in one go while the drawer slides
//     in or the finger is dragging it shut, that is what made the drawer lag.
//   - So the refresh starts only after the open animation, works in short time slices (SLICE_MS), and pauses
//     while a finger is on the screen (uiBusy). Repaints and the localStorage save wait for the same moment.
(function (global) {
  'use strict';

  var LS_KEY = 'one_wuv_bal_v1';
  var TTL_MS = 120 * 1000;
  var START_DELAY_MS = 450;   // let the drawer finish sliding in before any heavy work starts
  var SLICE_MS = 6;           // longest stretch of UI-thread work before yielding back to the browser
  var TOUCH_STALE_MS = 4000;  // a touch with no event for this long is treated as over (lost touchend)
  var MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
  var CHUNK = 200;            // (wallet, token) pairs per aggregate3 call
  var SINGLE_POOL = 6;        // parallel single calls when a chain has no Multicall3
  var SINGLE_GIVE_UP = 8;     // consecutive single failures before a chain is skipped

  var ERC20_ABI = ['function balanceOf(address) view returns (uint256)'];

  var store = loadStore();          // { addrLower: { t: ms, b: { tokKey: number } } }  (persisted)
  var seenAt = {};                  // addrLower -> { tokKey: ms }                          (memory only)
  var addrCache = new Map();        // private key -> address ('' when invalid)
  var extraPrices = {};             // cgId -> { usd }  prices of tokens the Home price cache does not hold
  var attached = [];                // drawer list containers to repaint
  var running = null, pendingGroups = null, saveTimer = null, paintTimer = null, startTimer = null;
  var startQueue = new Map();       // drawer list container -> { groups, first } waiting for START_DELAY_MS

  // ── UI busy: a finger is on the screen (dragging a drawer, scrolling a list) ──
  // Heavy work waits for this to clear. Passive document-level listeners, so they never slow a gesture down.
  var touchCount = 0, touchAt = 0;
  (function watchTouch() {
    var opt = { passive: true, capture: true };
    function down(e) { touchCount = (e.touches && e.touches.length) || 1; touchAt = Date.now(); }
    function move() { touchAt = Date.now(); }
    function up(e) { touchCount = (e.touches && e.touches.length) || 0; touchAt = Date.now(); }
    function reset() { touchCount = 0; }
    document.addEventListener('touchstart', down, opt);
    document.addEventListener('touchmove', move, opt);
    document.addEventListener('touchend', up, opt);
    document.addEventListener('touchcancel', reset, opt);
    window.addEventListener('blur', reset);
  })();
  function uiBusy() { return touchCount > 0 && (Date.now() - touchAt) < TOUCH_STALE_MS; }

  // Resolves once no finger is down (checked every 120 ms).
  function whenIdle() {
    return new Promise(function (resolve) {
      (function check() {
        if (!uiBusy()) return resolve();
        setTimeout(check, 120);
      })();
    });
  }
  function yieldUi() { return new Promise(function (r) { setTimeout(r, 0); }); }

  // Time slicer: `await tick()` inside a loop. It only yields when SLICE_MS have been used since the last yield,
  // so cheap loops cost nothing, and after a yield it also waits for the finger to lift.
  function makeTick() {
    var t0 = performance.now();
    return async function tick() {
      if (performance.now() - t0 < SLICE_MS) return;
      await yieldUi();
      if (uiBusy()) await whenIdle();
      t0 = performance.now();
    };
  }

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
      if (uiBusy()) { saveStoreSoon(); return; }      // stringify + a synchronous localStorage write: not while dragging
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
        if (!(typeof t.contract === 'string' && t.contract.length > 10 && t.contract.indexOf('...') < 0)) return false;
        // A contract address ethers rejects (bad checksum, not an EVM address) would make ABI encoding throw for the
        // whole Multicall3 chunk of that chain, and the chain would then be read one RPC call per wallet and token.
        // Such a token cannot be read anyway, so it is left out here and the rest of the chain stays a few bulk calls.
        try { return !(global.ethers && global.ethers.isAddress) || global.ethers.isAddress(t.contract); } catch (_) { return true; }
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

  // `tokens` (optional): the group's token list when the caller already has it. Without it every wallet row would
  // call tokensFor(g), which reads localStorage twice - 200 rows = 400 synchronous reads per repaint.
  function keyCell(g, pk, tokens) {
    var a = addrOf(pk);
    if (!a) return { text: '', cls: '' };
    return cell(valueOfAddr(a, tokens || tokensFor(g)), false);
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
      var gj = parseInt(p[0], 10);
      var g = groups[gj];
      var pk = g && g.keys ? g.keys[parseInt(p[1], 10)] : null;
      if (pk) apply(kv[j], keyCell(g, pk, toks(gj)));
    }
    return true;
  }

  function paintAllSoon() {
    if (paintTimer) return;
    paintTimer = setTimeout(function () {
      paintTimer = null;
      if (uiBusy()) { paintAllSoon(); return; }       // no repaint of hundreds of cells under a dragging finger
      attached = attached.filter(function (c) { return paint(c); });
    }, 200);
  }

  // ── bulk balance reading ──
  // Deriving an address from a private key is an elliptic-curve multiplication (several ms on a phone), so it is
  // done in time slices and WDU.addressOf keeps every result.
  async function ensureAddrs(groups) {
    var tick = makeTick(), n = 0;
    for (var gi = 0; gi < groups.length; gi++) {
      var keys = (groups[gi] && groups[gi].keys) || [];
      for (var ki = 0; ki < keys.length; ki++) {
        if (!addrCache.has(keys[ki])) {
          addrOf(keys[ki]);
          n++;
          await tick();
        }
      }
    }
    if (n) paintAllSoon();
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

  // ── Multicall3 aggregate3, encoded and decoded by hand ──
  // ethers' Contract.aggregate3.staticCall(200 calls) ABI-encodes and decodes the whole batch in ONE synchronous
  // stretch (~50 ms on a desktop, several times that on a phone), which cannot be time-sliced and froze the drawer.
  // Every call here has the same shape (target, allowFailure = true, 36 bytes of calldata), so the batch is plain
  // hex string work. Checked byte for byte against ethers' own encoding and decoding.
  var SEL_BALANCE_OF = '0x70a08231', SEL_ETH_BALANCE = '0x4d2301cc', SEL_AGGREGATE3 = '0x82ad56cb';
  var PAD12 = '000000000000000000000000', PAD28 = '00000000000000000000000000000000000000000000000000000000';

  function hexWord(n) { return n.toString(16).padStart(64, '0'); }

  // calls: [{ target, callData }] with callData = 4-byte selector + one address word (36 bytes)
  function encodeAggregate3(calls) {
    var n = calls.length, out = [SEL_AGGREGATE3, hexWord(32), hexWord(n)];
    for (var i = 0; i < n; i++) out.push(hexWord(n * 32 + i * 192));      // offset of each Call3 (192 bytes each)
    for (var j = 0; j < n; j++) {
      var c = calls[j];
      out.push(PAD12 + c.target.slice(2).toLowerCase(), hexWord(1), hexWord(96), hexWord(36), c.callData.slice(2) + PAD28);
    }
    return out.join('');
  }

  // Answer of aggregate3 -> array of BigInt (the uint256 each call returned) or null (call failed / no full word).
  // Throws when the answer is not a well-formed array of n results (e.g. '0x' from a chain without Multicall3).
  function decodeAggregate3(hex, n) {
    var h = String(hex).slice(2), len = h.length;
    function num(p) { return parseInt(h.substr(p * 2 + 48, 16), 16); }     // low 8 bytes of the word at byte p
    var out = new Array(n).fill(null);
    var arr = num(0);
    if (!(arr >= 32) || num(arr) !== n) throw new Error('unexpected Multicall3 answer');
    var base = arr + 32;
    if ((base + n * 32) * 2 > len) throw new Error('short Multicall3 answer');
    for (var i = 0; i < n; i++) {
      var s = base + num(base + i * 32);                                   // start of result i
      if (num(s) !== 1) continue;                                          // success flag
      var bo = s + num(s + 32), bl = num(bo);                              // returnData: offset, length
      if (!(bl >= 32) || (bo + 64) * 2 > len) continue;                    // need a full uint256
      out[i] = BigInt('0x' + h.substr((bo + 32) * 2, 64));
    }
    return out;
  }

  async function readChain(chainId, jobs, onChunk) {
    var mcDead = false, singleFails = 0;

    function callOf(j) {
      return j.tok.isNative
        ? { target: MULTICALL3, allowFailure: true, callData: SEL_ETH_BALANCE + PAD12 + j.addr.slice(2) }
        : { target: j.tok.contract, allowFailure: true, callData: SEL_BALANCE_OF + PAD12 + j.addr.slice(2) };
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

    var tick = makeTick();
    for (var i = 0; i < jobs.length; i += CHUNK) {
      if (uiBusy()) await whenIdle();                      // do not start a chunk while a finger is down
      var part = jobs.slice(i, i + CHUNK);
      var done = false;
      if (!mcDead) {
        try {
          var calls = part.map(callOf);
          var data = encodeAggregate3(calls);
          var res = await _withRpcFallback(chainId, function (p) {
            return p.call({ to: MULTICALL3, data: data });
          }, 15000);
          if (typeof res !== 'string') throw new Error('no Multicall3 answer');
          var vals = decodeAggregate3(res, part.length);
          var now = Date.now();
          for (var k = 0; k < part.length; k++) {
            if (vals[k] !== null) record(part[k].addr, part[k].tk, toNum(vals[k], part[k].tok), now);   // a failed call keeps the old value
            await tick();                                    // formatting + bookkeeping in slices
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
    if (uiBusy()) await whenIdle();
    await ensureAddrs(groups);

    // every (wallet, token) pair that is stale, per chain, in group order (the group asked for first comes first)
    // (200 wallets x ~50 tokens = ~10k pairs: built in time slices so it never blocks a swipe)
    var perChain = {}, allTokens = [], seenPair = {};
    var now = Date.now();
    var tick = makeTick();
    for (var gi = 0; gi < groups.length; gi++) {
      var g = groups[gi];
      var toks = tokensFor(g);
      toks.forEach(function (t) { allTokens.push(t); });
      var keys = (g && g.keys) || [];
      for (var ki = 0; ki < keys.length; ki++) {
        var a = addrIfKnown(keys[ki]);
        if (!a) continue;
        for (var ti = 0; ti < toks.length; ti++) {
          var t = toks[ti];
          var tk = tokKey(t), pair = a + '|' + tk;
          if (seenPair[pair]) continue;
          seenPair[pair] = 1;
          var last = (seenAt[a] && seenAt[a][tk]) || 0;
          if (now - last < TTL_MS) continue;
          var c = t.chainId || 8453;
          (perChain[c] || (perChain[c] = [])).push({ addr: a, tok: t, tk: tk });
        }
        await tick();
      }
    }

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
  // The refresh starts START_DELAY_MS later (and a re-render inside that time just replaces the request), so it
  // never competes with the drawer's slide-in animation or an early swipe-to-close.
  function attach(container, firstGroupIdx) {
    if (!container) return;
    if (attached.indexOf(container) < 0) attached.push(container);
    paint(container);
    var o = container._wduOpts;
    if (!(o && o.groups)) return;
    startQueue.set(container, { groups: o.groups, first: firstGroupIdx });
    if (startTimer) return;
    startTimer = setTimeout(function () {
      startTimer = null;
      var jobs = Array.from(startQueue.values());
      startQueue.clear();
      jobs.forEach(function (j) { refresh(j.groups, j.first); });
    }, START_DELAY_MS);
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
