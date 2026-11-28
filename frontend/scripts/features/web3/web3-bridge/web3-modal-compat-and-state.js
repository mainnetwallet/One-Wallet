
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

// A request waiting behind the open sheet. `reqId` and `rej` are attached so it can be answered or dropped later.
function _w3mQueuePush(reqId, rejectFn, openFn) {
  openFn.reqId = reqId;
  openFn.rej = rejectFn;
  _w3mQueue.push(openFn);
}

// Answers every queued request with `message` and empties the queue (the dApp is never left waiting).
function _w3mDrainQueue(message) {
  var items = _w3mQueue.splice(0, _w3mQueue.length);
  items.forEach(function(fn) { try { if (fn.rej) fn.rej(message); } catch(_) {} });
}

// True while a confirmation is really on screen. _w3mOpen alone is not trusted: if the sheet was closed without the
// wallet being told (browser/tab closed, sheet replaced, activity restarted, ...) the flag stays true forever and
// every later request silently waits in _w3mQueue, so no confirm UI ever appears until something resets it (before,
// only switching to another wallet did). A flag that Java says has no sheet behind it is cleared here.
function _w3mIsBusy() {
  if (!_w3mOpen) return false;
  if (!_w3mCurrentReq) { _w3mOpen = false; return false; }
  var req = _w3mCurrentReq;
  if (Date.now() - (req.openedAt || 0) < 2500) return true; // the sheet may still be opening
  var showing = true; // unknown => assume it is showing (never break a real confirmation)
  try {
    var browserOpen = !!(window.OneAndroid && OneAndroid.isBrowserOpen && OneAndroid.isBrowserOpen());
    if (browserOpen) {
      if (OneAndroid.isTxModalShowing) showing = !!OneAndroid.isTxModalShowing(String(req.reqId));
    } else {
      var ov = document.getElementById('one-w3-modal-overlay');
      showing = !!(ov && ov.classList.contains('active'));
    }
  } catch(_) { showing = true; }
  if (showing) return true;
  console.warn('[OneWeb3] confirmation for request ' + req.reqId + ' is not on screen; clearing stale modal state');
  _w3mOpen = false;
  _w3mCurrentReq = null;
  try { OneAndroid.dismissTxModal(req.reqId); } catch(_) {}
  try { OneAndroid.web3Reject(req.reqId, 'The confirmation was closed. Please try again.'); } catch(_) {}
  _w3mDrainQueue('The confirmation was closed. Please try again.');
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
