'use strict';
var _w3mSendingId = null; // the native-sheet request that is approved and being signed / sent
// ── Browser TX modal callbacks ────────────────────────────
// Called by MainActivity when user taps Confirm in the injected dApp modal
window._oneModalApproveFromBrowser = async function(reqId) {
  // Find the stored request by reqId and approve it
  // Use == (loose) to handle int/string type edge cases from Java bridge
  // eslint-disable-next-line eqeqeq
  if (!_w3mCurrentReq || _w3mCurrentReq.reqId != reqId) {
    // Nothing on the wallet side belongs to this sheet any more (cleared as stale, dropped, already being sent). This used
    // to return silently, so the sheet just kept spinning until its timer said "Wallet did not respond".
    try { if (typeof _w3Status === 'function') _w3Status(reqId, _w3mApprovingAt ? 'Already sending this request…' : 'This request is no longer active. Reject it and try again from the site.', !_w3mApprovingAt); } catch(_) {}
    return;
  }
  var req = _w3mCurrentReq;
  var _isSignOnly = (req.method === 'personal_sign' || req.method === 'eth_sign' ||
    req.method === 'eth_signTypedData' || req.method === 'eth_signTypedData_v3' ||
    req.method === 'eth_signTypedData_v4' || req.method === 'eth_signTransaction');

  // ── FIX: For sign-only methods, dismiss modal BEFORE calling onApprove().
  // Problem: doTypedSign calls _resolve(sig) which immediately triggers dApp's
  // follow-up eth_sendTransaction. That new request arrives in oneHandleWeb3Request,
  // opens a new modal (showTxModal), but then the DELAYED dismissTxModal(reqId) call
  // from after onApprove() removes it because data-reqid matches the NEW modal's reqId
  // if timing is tight, OR the dApp fires before _w3mOpen resets to false.
  // Fix: mark modal closed FIRST, then sign, then dismiss (which by then has no modal to clear).
  _w3mOpen = false;
  _w3mCurrentReq = null;
  // The approved request is signed / broadcast now. Until it is done nothing else may open: a second sheet would replace
  // this one (and its "Transaction sent" screen), and two sends at the same time would race for the same nonce.
  // A request that arrives meanwhile waits in the queue and is shown right after.
  _w3mApprovingAt = Date.now();
  _w3mSendingId = req.reqId;
  if (_isSignOnly) {
    // Dismiss Permit2/sign modal now — BEFORE _resolve() fires so the dApp's follow-up
    // eth_sendTransaction request arrives after _w3mOpen=false and opens a fresh modal.
    try { if (window.OneAndroid) OneAndroid.dismissTxModal(req.reqId); } catch(_) {}
  }
  var _keepOpen = false;
  try {
    await req.onApprove();
    // For eth_sendTransaction: dismissTxModal() is called INSIDE doSendTx after broadcast.
  } catch(err) {
    // Nothing was sent (every node failed or the node said no): show the real reason IN the sheet and leave it open, so the
    // user can slide again or reject. Only when the sheet can show it (new APK); a send that may have gone out is never retried.
    if (err && err.w3Retryable === true && req.method === 'eth_sendTransaction' &&
        window.OneAndroid && OneAndroid.txSheetStatus && OneAndroid.isTxModalShowing) {
      try {
        if (OneAndroid.isTxModalShowing(String(req.reqId))) {
          _w3mOpen = true; _w3mCurrentReq = req; req.openedAt = Date.now(); _keepOpen = true;
          _w3Status(req.reqId, err.message || 'Transaction not sent', true);
          return;
        }
      } catch(_) {}
    }
    // On error: always dismiss so the modal doesn't stay stuck (both sign and tx paths)
    try { if (window.OneAndroid) OneAndroid.dismissTxModal(req.reqId); } catch(_) {}
    try { OneAndroid.web3Reject(req.reqId, err.message || 'Transaction failed'); } catch(_) {}
    // Show error notification so user can see what failed
    try { if (window.OneAndroid && OneAndroid.showNotification) OneAndroid.showNotification('Sign Failed ❌', (err.message || 'Unknown error').slice(0, 160)); } catch(_) {}
  } finally {
    _w3mApprovingAt = 0;
    _w3mSendingId = null;
    // Show the next waiting request (no delay, so a follow-up request shows without lag) — not while this sheet stays open
    if (!_keepOpen) _w3mNext(0);
  }
};

// Called by MainActivity when user taps Reject in the injected dApp modal
window._oneModalRejectFromBrowser = function(reqId) {
  // Use == (loose) to handle int/string type edge cases from Java bridge
  // eslint-disable-next-line eqeqeq
  if (!_w3mCurrentReq || _w3mCurrentReq.reqId != reqId) {
    // "Reject" on a request that was already approved (the sheet gave the buttons back after its 180 s wait): it cannot be
    // taken back, so say so instead of letting the user believe nothing will be sent
    if (_w3mSendingId != null && _w3mSendingId == reqId) {
      try { if (window.OneAndroid && OneAndroid.showNotification) OneAndroid.showNotification('Already confirmed', _W3M_MAYBE_SENT_TEXT); } catch(_) {}
    }
    return;
  }
  var req = _w3mCurrentReq;
  _w3mOpen = false;
  _w3mCurrentReq = null;
  // onReject already calls _reject() → web3Reject; don't double-reject
  if (req.onReject) req.onReject();
  _w3mNext(300);
};

// "Reject all": the open confirmation AND every request waiting behind it are answered with "User rejected" (the dApp is never
// left waiting). A request that was already approved and is being sent is not touched. Called by Java (native sheet) with the
// id of the sheet it just closed.
window._oneRejectAllFromBrowser = function(reqId) {
  var req = _w3mCurrentReq;
  // eslint-disable-next-line eqeqeq
  if (req && req.reqId == reqId) {
    _w3mOpen = false;
    _w3mCurrentReq = null;
    try { if (req.onReject) req.onReject(); } catch(_) {}
  }
  _w3mDrainQueue('User rejected');
};

// Same, from the in-page overlay's "Reject all" button (no native sheet involved).
window._oneRejectAllWeb3Requests = function() {
  var req = _w3mCurrentReq;
  if (req && !req.approving) {
    var overlay = document.getElementById('one-w3-modal-overlay');
    if (overlay) overlay.classList.remove('active');
    _w3mOpen = false;
    _w3mCurrentReq = null;
    try { if (window.OneAndroid) OneAndroid.dismissTxModal(req.reqId); } catch(_) {}
    try { if (req.onReject) req.onReject(); } catch(_) {}
  }
  _w3mDrainQueue('User rejected');
};

// Called by Java when the tabs behind these requests navigated away or closed. Only those requests
// are discarded; requests from other tabs stay pending. Nothing is signed or answered.
window._oneDropBrowserRequests = function(ids) {
  var gone = function(id) { return ids.indexOf(Number(id)) !== -1; };
  if (window._onePendingBrowserReqId && gone(window._onePendingBrowserReqId)) {
    window._onePendingBrowserReqId = null;
  }
  if (_w3mCurrentReq && gone(_w3mCurrentReq.reqId)) {
    var overlay = document.getElementById('one-w3-modal-overlay');
    if (overlay) overlay.classList.remove('active');
    window._oneModalRejectFromBrowser(_w3mCurrentReq.reqId);
  }
  // A dropped request that is still queued is removed now (nothing left to answer: its tab is gone).
  _w3mQueue = _w3mQueue.filter(function(fn) { return !gone(fn.reqId); });
  _w3mUpdateQueueUi();
};

// Fallback: called by Java when InAppBrowserActivity is not open
// Shows the built-in overlay modal instead of dApp-injected modal
window._oneFallbackOpenModal = function(reqId) {
  if (!_w3mCurrentReq || _w3mCurrentReq.reqId !== reqId) return;
  _w3mShowOverlay(_w3mCurrentReq);
};

// ── Browser wallet selection tracking ─────────────────────
// Called by MainActivity bridge when user picks a wallet in the in-app browser
// Sets _oneBrowserSelectedAddress so signing uses the right key
window.oneSetBrowserSelectedWallet = function(address, chainId) {
  var prevAddress = window._oneBrowserSelectedAddress;
  window._oneBrowserSelectedAddress = address || null;
  // Sync chainId if provided; otherwise pull from Java bridge (single source of truth)
  if (chainId) {
    window._oneBrowserChainId = chainId;
  } else {
    try {
      if (typeof OneAndroid !== 'undefined' && OneAndroid.getSelectedBrowserChainId) {
        var jc = OneAndroid.getSelectedBrowserChainId();
        if (jc && jc.length > 0) window._oneBrowserChainId = jc;
      }
    } catch(_) {}
  }
  // ── Wallet switch guard: if a modal is open with the OLD wallet's pending request,
  // dismiss + reject it so the dApp can re-fire with the new wallet address.
  // Without this, _w3mOpen stays true and the queue never processes the new request,
  // causing the TX modal to never appear after wallet change.
  // Also covers deselecting the wallet (address null): the open request belongs to the wallet that is going away.
  if (prevAddress && (!address || address.toLowerCase() !== prevAddress.toLowerCase()) && _w3mOpen && _w3mCurrentReq && !_w3mCurrentReq.isWc && !_w3mCurrentReq.approving) {
    var _staleReq = _w3mCurrentReq;
    _w3mOpen = false;
    _w3mCurrentReq = null;
    try {
      if (window.OneAndroid) OneAndroid.dismissTxModal(_staleReq.reqId);
    } catch(_) {}
    // A request is answered only once: give the dApp the real reason first, then let the request clean up after itself.
    try { OneAndroid.web3Reject(_staleReq.reqId, 'Wallet changed — please try again'); } catch(_) {}
    try {
      _staleReq.onReject && _staleReq.onReject('Wallet changed — please try again');
    } catch(_) {}
    // Drain queue too — queued requests also used the old wallet address (and each one is answered)
    _w3mDrainQueue('Wallet changed — please try again', true);
  }
};