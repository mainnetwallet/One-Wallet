
// ════════════════════════════════════════════════════════════
// ONE WEB3 BRIDGE — Main handler
// ════════════════════════════════════════════════════════════

'use strict';

// ── Ethers v5/v6 compatibility shims ───────────────────────
// ethers v6 removed BigNumber, utils, constants — shim them back
(function() {
  if (!ethers) return;
  // BigNumber
  if (!ethers.BigNumber) {
    ethers.BigNumber = { from: function(v) { return BigInt(v); } };
  }
  // utils.arrayify
  if (!ethers.utils) ethers.utils = {};
  if (!ethers.utils.arrayify) {
    ethers.utils.arrayify = function(v) {
      if (v instanceof Uint8Array) return v;
      if (typeof v === 'string' && v.startsWith('0x')) {
        var hex = v.slice(2);
        if (hex.length % 2) hex = '0' + hex;
        var arr = new Uint8Array(hex.length / 2);
        for (var i = 0; i < arr.length; i++) arr[i] = parseInt(hex.slice(i*2, i*2+2), 16);
        return arr;
      }
      return new Uint8Array(v);
    };
  }
  if (!ethers.utils.formatEther) {
    ethers.utils.formatEther = function(v) {
      return ethers.formatEther ? ethers.formatEther(v) : (Number(v) / 1e18).toString();
    };
  }
  if (!ethers.utils.parseEther) {
    ethers.utils.parseEther = function(v) {
      return ethers.parseEther ? ethers.parseEther(v) : BigInt(Math.round(parseFloat(v) * 1e18));
    };
  }
  // constants.Zero
  if (!ethers.constants) {
    ethers.constants = { Zero: BigInt(0), MaxUint256: BigInt('0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff') };
  }
})();

// ── State ──────────────────────────────────────────────────
var _w3mCurrentReq  = null;  // { reqId, method, params, onApprove, onReject }
var _w3mQueue       = [];    // pending requests (queue for concurrent)
var _w3mOpen        = false;
var _w3mApprovingAt = 0;     // set while an approved request is being signed / broadcast: nothing else may open until it is done
var _w3mNextTimer   = false; // a waiting request is about to be shown: new arrivals line up behind it

// A request waiting behind the open sheet. `reqId` and `rej` are attached so it can be answered or dropped later.
function _w3mQueuePush(reqId, rejectFn, openFn) {
  openFn.reqId = reqId;
  openFn.rej = rejectFn;
  _w3mQueue.push(openFn);
  _w3mUpdateQueueUi();
}

// Tells the open confirmation (native sheet or in-page overlay) how many other requests wait behind it, so it can offer
// "Reject all" while there is more than one. Safe to call at any time; old APKs without the bridge method are ignored.
function _w3mUpdateQueueUi() {
  try {
    var cur = _w3mCurrentReq, n = _w3mQueue.length;
    if (cur && window.OneAndroid && OneAndroid.setTxQueueCount) { try { OneAndroid.setTxQueueCount(String(cur.reqId), n); } catch(_) {} }
    var b = document.getElementById('w3m-btn-rejall');
    if (b) {
      if (cur && n > 0 && !_w3mApprovingAt && !cur.approving) { b.style.display = ''; b.textContent = 'Reject all (' + (n + 1) + ')'; }
      else { b.style.display = 'none'; }
    }
  } catch(_) {}
}

// Answers every queued request with `message` and empties the queue (the dApp is never left waiting).
function _w3mDrainQueue(message, keepWc) {
  var items = _w3mQueue.splice(0, _w3mQueue.length);
  items.forEach(function(fn) {
    if (keepWc && fn.isWc) { _w3mQueue.push(fn); return; }   // a WalletConnect request belongs to its own session, not to the browser's wallet
    try { if (fn.rej) fn.rej(message); } catch(_) {}
  });
  _w3mUpdateQueueUi();
}

// Shows the next waiting request, but only when nothing is on screen and no approved request is still being processed.
// Every place that closes a sheet calls this (and only this) to advance the queue, so a sheet can never be opened on top
// of another one: the one underneath would be replaced and its request would never be answered.
function _w3mNext(delayMs) {
  if (_w3mQueue.length === 0) return;
  var run = function() {
    _w3mNextTimer = false;
    if (_w3mQueue.length === 0 || _w3mIsBusy()) return;   // whoever is showing calls this again when it is done
    var next = _w3mQueue.shift();
    if (!next) return;
    try { next(); } catch(e) {
      try { if (next.rej) next.rej('Could not open the confirmation sheet'); } catch(_) {}
      _w3mNext(0);
    }
  };
  if (delayMs) { _w3mNextTimer = true; setTimeout(run, delayMs); } else run();
}

// True while a confirmation is really on screen. _w3mOpen alone is not trusted: if the sheet was closed without the
// wallet being told (browser/tab closed, sheet replaced, activity restarted, ...) the flag stays true forever and
// every later request silently waits in _w3mQueue, so no confirm UI ever appears until something resets it (before,
// only switching to another wallet did). A flag that Java says has no sheet behind it is cleared here.
function _w3mIsBusy() {
  if (_w3mNextTimer) return true;
  // An approved request is still being processed (2 minutes at most, so a hung RPC can never block the sheet for good)
  if (_w3mApprovingAt && Date.now() - _w3mApprovingAt < 120000) return true;
  if (!_w3mOpen) return false;
  if (!_w3mCurrentReq) { _w3mOpen = false; return false; }
  var req = _w3mCurrentReq;
  if (req.approving && Date.now() - req.approving < 180000) return true; // being signed / sent in the in-page overlay
  if (Date.now() - (req.openedAt || 0) < 2500) return true; // the sheet may still be opening
  var showing = true; // unknown => assume it is showing (never break a real confirmation)
  var browserGone = false;
  try {
    var browserOpen = !req.inPage && !!(window.OneAndroid && OneAndroid.isBrowserOpen && OneAndroid.isBrowserOpen());
    if (browserOpen) {
      if (OneAndroid.isTxModalShowing) showing = !!OneAndroid.isTxModalShowing(String(req.reqId));
    } else {
      browserGone = !req.inPage;
      var ov = document.getElementById('one-w3-modal-overlay');
      showing = !!(ov && ov.classList.contains('active'));
    }
  } catch(_) { showing = true; }
  if (showing) { req.goneAt = 0; return true; }
  // The native sheet closes first and its "rejected" message reaches this page a moment later. A request arriving in
  // between must not treat the sheet as lost (that rejected every waiting request): wait before concluding it is.
  if (!req.goneAt) {
    req.goneAt = Date.now();
    setTimeout(function() { if (_w3mCurrentReq === req && !_w3mIsBusy()) _w3mNext(0); }, 1600);
    return true;
  }
  if (Date.now() - req.goneAt < 1500) return true;
  console.warn('[OneWeb3] confirmation for request ' + req.reqId + ' is not on screen; clearing stale modal state');
  _w3mOpen = false;
  _w3mCurrentReq = null;
  try { OneAndroid.dismissTxModal(req.reqId); } catch(_) {}
  try { OneAndroid.web3Reject(req.reqId, 'The confirmation was closed. Please try again.'); } catch(_) {}
  if (req.isWc) { try { if (req.onReject) req.onReject(); } catch(_) {} }   // WalletConnect: answer the app through its own channel
  // The whole browser is gone: its waiting requests go with it. Otherwise only this sheet was lost, and the waiting
  // requests are still shown one after the other.
  if (browserGone) _w3mDrainQueue('The confirmation was closed. Please try again.', true);
  if (_w3mQueue.length) { _w3mNext(1); return true; }
  return false;
}

// ── Icons per DEX site ──
var SITE_ICONS = {
  'uniswap.org':   '🦄', 'app.uniswap.org': '🦄',
  'curve.fi':      '🔵', 'aave.com':        '👻',
  'compound.finance': '🏦', 'sushi.com':    '🍣',
  'dydx.exchange': '📊', 'gmx.io':         '📈',
  '1inch.io':      '🦩', 'pancakeswap.finance': '🥞',
  'raydium.io':    '⚡', 'orca.so':        '🐳',
  'balancer.fi':   '⚖️', 'lido.fi':        '🧪',
  'yearn.finance': '🌀', 'convexfinance.com': '🔷',
};

function _getSiteIcon(host) {
  for (var k in SITE_ICONS) {
    if (host && host.indexOf(k) !== -1) return SITE_ICONS[k];
  }
  return '🌐';
}

// ── Helper: get private key for address ───────────────────
// _oneBrowserSelectedAddress: set when user picks a wallet in the in-app browser drawer
// This ensures signing/tx always uses the wallet the user explicitly connected to the dApp
window._oneBrowserSelectedAddress = window._oneBrowserSelectedAddress || null;

// ── Nonce of a dApp transaction ───────────────────────────
// Taken when the user has approved and the transaction is about to be sent (never when the sheet opens), from the chain's
// pending count. A node can lag a moment behind a transaction this wallet has only just broadcast, so the next nonce this
// wallet handed out itself is remembered for a short time and wins if it is higher. The site's own nonce is ignored.
var _w3NonceNext = {};          // 'chainId:0xaddress' -> { n: next never-used nonce, t: when, free: [nonces handed out and given back] }
var _W3_NONCE_TTL = 90000;
var _w3NonceRpc = {};           // 'chainId:0xaddress' -> RPC url that answered the last count ('' = the caller's own provider)

// The account's pending count. The caller's provider is asked first; if it has not answered after 1.2 s (or fails), ALL of the
// chain's RPCs are asked at the same time. Asking them one after another (5-6 s each) kept a send on "Preparing transaction…"
// for minutes when a chain had many slow or dead RPCs. When several answer, the highest count within 0.4 s of the first wins
// (a lagging node answers too low). Never takes longer than 8 s. Resolves { n, url }.
function _w3PendingCount(provider, chainId, addr) {
  return new Promise(function(resolve, reject) {
    var best = null, done = false, fanned = false, left = 1, graceT = null, hedgeT = null, deadT = null;
    function finish() {
      if (done) return;
      done = true;
      clearTimeout(graceT); clearTimeout(hedgeT); clearTimeout(deadT);
      if (best) resolve(best);
      else reject(new Error('Could not read the account transaction count. Check your network connection.'));
    }
    function failed() {
      if (done) return;
      left--;
      if (!fanned) fanOut();
      if (left <= 0) finish();
    }
    function ask(p, url) {
      try {
        Promise.resolve(p.getTransactionCount(addr, 'pending')).then(function(v) {
          if (done) return;
          var n = Number(v);
          if (!isFinite(n) || n < 0) { failed(); return; }
          left--;
          if (!best || n > best.n) best = { n: n, url: url };
          if (!fanned || left <= 0) finish();                  // the first provider answered in time, or everyone has
          else if (!graceT) graceT = setTimeout(finish, 400);
        }, failed);
      } catch(_) { failed(); }
    }
    function fanOut() {
      if (done || fanned) return;
      fanned = true;
      var list = [];
      try { if (typeof _getRpcListForChain === 'function') list = _getRpcListForChain(chainId) || []; } catch(_) {}
      list.slice(0, 20).forEach(function(u) {
        var p;
        try { p = _w3MakeProvider(u, chainId); } catch(_) { return; }
        left++;
        ask(p, u);
      });
    }
    hedgeT = setTimeout(fanOut, 1200);
    deadT = setTimeout(finish, 8000);
    ask(provider, '');
  });
}
// The send loop's RPC list with the node that just answered the nonce lookup moved to the front (from position `at`), so the
// send does not go to a node that was silent a moment ago.
function _w3PreferRpc(list, at, url) {
  var i = url ? list.indexOf(url) : -1;
  if (i <= at) return false;
  list.splice(i, 1);
  list.splice(at, 0, url);
  return true;
}
async function _w3ReserveNonce(provider, chainId, addr) {
  var key = chainId + ':' + String(addr).toLowerCase();
  // One slow or dead RPC must not freeze the send: see _w3PendingCount (throws when no RPC can say).
  var got = await _w3PendingCount(provider, chainId, addr);
  var pending = got.n;
  _w3NonceRpc[key] = got.url;
  // The fee / gas lookups that follow start from the "last good RPC" pointer of _withRpcFallback: point it at this node.
  if (got.url) {
    try {
      var good = (_getRpcListForChain(chainId) || []).indexOf(got.url);
      if (good >= 0 && typeof _withRpcHealthIdx !== 'undefined') _withRpcHealthIdx[chainId] = good;
    } catch(_) {}
  }
  var rec = _w3NonceNext[key];
  if (rec && Date.now() - rec.t >= _W3_NONCE_TTL) rec = null;
  // A nonce that was given back (its send failed, nothing went out) is used again BEFORE a new one: otherwise a transaction that
  // already took the next nonce waits for ever behind the gap. Ones the chain has already passed are dropped.
  var free = rec ? rec.free.filter(function(f) { return f >= pending; }) : [];
  var next = (rec && rec.n > pending) ? rec.n : pending;     // the next nonce nobody has used
  var n;
  if (free.length) { free.sort(function(x, y) { return x - y; }); n = free.shift(); }
  else { n = next; next = n + 1; }
  _w3NonceNext[key] = { n: next, t: Date.now(), free: free };
  return n;
}
// For the sends outside the dApp bridge (wallet send, swap, bridge): the same nonce book, so a send made right after a dApp
// transaction (or the other way round) never takes the nonce of a transaction a lagging node has not counted yet.
// Returns undefined when the count cannot be read: the caller then lets ethers pick the nonce, as before.
async function _w3NonceFor(provider, chainId, addr) {
  try { return await _w3ReserveNonce(provider, chainId, addr); } catch(_) { return undefined; }
}
// The send threw: give the nonce back ONLY when it is certain nothing went out (the transaction itself is refused, or the node
// refused / was unreachable). After a silent failure it may be out, and the same nonce again would replace it.
function _w3NonceFailed(chainId, addr, nonce, err) {
  if (nonce === undefined || nonce === null) return;
  try {
    if ((typeof _w3IsFatalErr === 'function' && _w3IsFatalErr(err)) || (typeof _w3RefusedErr === 'function' && _w3RefusedErr(err))) {
      _w3ReleaseNonce(chainId, addr, nonce);
    }
  } catch(_) {}
}
// The send failed and nothing went out: give the nonce back so it is not skipped
function _w3ReleaseNonce(chainId, addr, nonce) {
  var key = chainId + ':' + String(addr).toLowerCase();
  var rec = _w3NonceNext[key];
  if (!rec) return;
  if (nonce + 1 === rec.n) {
    rec.n = nonce;                                            // it was the last one handed out: simply step back …
    var i;
    while ((i = rec.free.indexOf(rec.n - 1)) !== -1) { rec.free.splice(i, 1); rec.n--; }   // … and past any given-back ones just below
  } else if (nonce < rec.n && rec.free.indexOf(nonce) === -1) {
    rec.free.push(nonce);                                     // later ones are already out: it is used first next time
  }
}
