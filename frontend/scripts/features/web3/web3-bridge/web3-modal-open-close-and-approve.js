
'use strict';
// ── Modal open/close ───────────────────────────────────────
// opts: { reqId, method, actionLabel, bodyHtml (built by _w3sBody), tone, siteHost, onApprove, onReject, approveLabel,
//         inPage (always the in-page overlay), isWc (a WalletConnect request), keepOpenOnError (failed approve: show why, stay open) }
var _w3mSlider = null; // slide-to-confirm of the in-page overlay

function _openModal(opts) {
  opts.openedAt = Date.now();
  _w3mCurrentReq = opts;
  _w3mOpen = true;

  // If InAppBrowserActivity is open, show the confirmation in the native sheet on top of the browser
  // so the browser never closes/switches. Approve/Reject come back via
  // _oneModalApproveFromBrowser / _oneModalRejectFromBrowser callbacks.
  // Only used if InAppBrowserActivity is actually running.
  // If browser was closed (back-press) but request arrived in-flight, isBrowserOpen()
  // returns false and we fall through to the built-in overlay in Main WebView instead.
  // opts.inPage (WalletConnect): the native sheet only exists for requests the in-app browser itself made (it looks the
  // request and its site up in its own table), so such a request always uses the in-page overlay - same design.
  var _browserActive = false;
  try { _browserActive = !opts.inPage && !!(window.OneAndroid && OneAndroid.isBrowserOpen && OneAndroid.isBrowserOpen()); } catch(_) {}
  if (window.isOneAndroid && window.OneAndroid && _browserActive) {
    var _sentToAndroid = false;
    try {
      OneAndroid.showTxSheet(
        String(opts.reqId),
        opts.actionLabel || 'REQUEST',
        opts.siteHost || 'dApp',
        opts.bodyHtml || '',
        opts.approveLabel || 'Confirm',
        opts.tone || 'info'
      );
      _sentToAndroid = true;
    } catch(_) {}
    if (_sentToAndroid) { _w3mUpdateQueueUi(); return; } // modal is in the native sheet; callbacks handle approve/reject
    // The browser is on screen but the native sheet could not be opened. The built-in overlay below sits in the
    // wallet page behind the browser and could never be tapped, so answer the dApp instead of leaving it hanging.
    _w3mOpen = false;
    _w3mCurrentReq = null;
    try { OneAndroid.web3Reject(opts.reqId, 'Could not open the confirmation sheet'); } catch(_) {}
    _w3mNext(300);
    return;
  }

  // Fallback: show built-in overlay modal (non-browser context)
  _w3mShowOverlay(opts);
}

// Draws `opts` in the in-page overlay (same design as the native sheet)
function _w3mShowOverlay(opts) {
  var overlay = document.getElementById('one-w3-modal-overlay');
  var body    = document.getElementById('w3m-body');
  var slEl    = document.getElementById('w3m-slider');
  var rejectBtn = document.getElementById('w3m-btn-reject');
  if (!overlay || !body || !slEl) return;

  body.innerHTML = _w3sFillHost(opts.bodyHtml || '', opts.siteHost);
  body.scrollTop = 0;
  rejectBtn.disabled = false;
  rejectBtn.textContent = 'Reject';
  rejectBtn.style.display = opts.hideReject ? 'none' : '';
  _w3mSlider = _w3sMountSlider(slEl, opts.tone || 'info', opts.approveLabel || 'Confirm', function() {
    window._oneW3ModalApprove();
  });

  overlay.classList.add('active');
  opts.shownAt = Date.now();
  _w3mUpdateQueueUi();
  if (typeof haptic === 'function') try { haptic(); } catch(_) {}
}

function _closeModal() {
  _w3mOpen = false;
  _w3mCurrentReq = null;
  var overlay = document.getElementById('one-w3-modal-overlay');
  overlay.classList.remove('active');
  // Show the next waiting request
  _w3mNext(300);
}

// An approved request is being signed / sent: it can no longer be rejected. After this long without an end the sheet may be
// closed (so the wallet is never trapped behind it), but the app is still not told "rejected".
var _W3M_APPROVE_LOCK_MS = 180000;
var _W3M_MAYBE_SENT_TEXT = 'Already confirmed: it may still be sent. Check your history before trying again.';
function _w3mNotice(text) { try { if (typeof showToast === 'function') showToast(text, 'info'); } catch(_) {} }

window._oneW3ModalReject = function() {
  if (!_w3mCurrentReq) return;
  var req = _w3mCurrentReq;
  // Outside tap and the Back button come here too, not only the (disabled) Reject button
  if (req.approving) {
    if (Date.now() - req.approving < _W3M_APPROVE_LOCK_MS) { _w3mNotice('Already confirmed. Please wait…'); return; }
    _closeModal();
    _w3mNotice(_W3M_MAYBE_SENT_TEXT);
    return;
  }
  var rejectBtn = document.getElementById('w3m-btn-reject');
  if (rejectBtn) rejectBtn.disabled = true;
  _closeModal();
  // onReject already calls _reject() → web3Reject; don't double-reject
  if (req.onReject) req.onReject();
};

window._oneW3ModalApprove = async function() {
  if (!_w3mCurrentReq || _w3mCurrentReq.approving) return;
  var req = _w3mCurrentReq;
  req.approving = Date.now();
  var rejectBtn = document.getElementById('w3m-btn-reject');
  if (rejectBtn) rejectBtn.disabled = true;
  var unlock = setTimeout(function() { if (_w3mCurrentReq === req && rejectBtn) { rejectBtn.disabled = false; rejectBtn.textContent = 'Close'; } }, _W3M_APPROVE_LOCK_MS);
  try { var _raB = document.getElementById('w3m-btn-rejall'); if (_raB) _raB.style.display = 'none'; } catch(_) {}
  try {
    await req.onApprove();
    clearTimeout(unlock);
    if (_w3mCurrentReq === req) _closeModal();   // never close another request's sheet
  } catch(err) {
    clearTimeout(unlock);
    if (_w3mCurrentReq !== req) {
      // Its sheet is gone already: answer this request only and leave whatever is on screen now alone
      if (req.isWc) { try { if (req.onReject) req.onReject(); } catch(_) {} }
      else { try { OneAndroid.web3Reject(req.reqId, (err && err.message) || 'Transaction failed'); } catch(_) {} }
      return;
    }
    req.approving = 0;
    if (rejectBtn) { rejectBtn.disabled = false; rejectBtn.textContent = 'Reject'; }
    if (_w3mSlider) _w3mSlider.reset();
    var body = document.getElementById('w3m-body');
    if (body) {
      var oldErr = body.querySelector('.w3m-err'); if (oldErr) oldErr.remove();
      var errDiv = document.createElement('div');
      errDiv.className = 'w3m-err';
      errDiv.textContent = (err && (err.message || err.toString())) || 'Failed';
      body.appendChild(errDiv);
      try { body.scrollTop = body.scrollHeight; } catch(_) {}
    }
    // Nothing was sent / signed and the request is still unanswered: keep the sheet so the user can slide again or Reject
    // (Reject answers the app). Used by WalletConnect requests.
    if (req.keepOpenOnError) { try { _w3mUpdateQueueUi(); } catch(_) {} return; }
    try { OneAndroid.web3Reject(req.reqId, (err && err.message) || 'Transaction failed'); } catch(_) {}
    _closeModal();
  }
};
