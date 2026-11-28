
'use strict';
// ── Modal open/close ───────────────────────────────────────
// opts: { reqId, method, actionLabel, bodyHtml (built by _w3sBody), tone, siteHost, onApprove, onReject, approveLabel }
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
  var _browserActive = false;
  try { _browserActive = !!(window.OneAndroid && OneAndroid.isBrowserOpen && OneAndroid.isBrowserOpen()); } catch(_) {}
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

window._oneW3ModalReject = function() {
  if (!_w3mCurrentReq) return;
  var req = _w3mCurrentReq;
  var rejectBtn = document.getElementById('w3m-btn-reject');
  if (rejectBtn) rejectBtn.disabled = true;
  _closeModal();
  // onReject already calls _reject() → web3Reject; don't double-reject
  if (req.onReject) req.onReject();
};

window._oneW3ModalApprove = async function() {
  if (!_w3mCurrentReq) return;
  var req = _w3mCurrentReq;
  var rejectBtn = document.getElementById('w3m-btn-reject');
  if (rejectBtn) rejectBtn.disabled = true;
  try { var _raB = document.getElementById('w3m-btn-rejall'); if (_raB) _raB.style.display = 'none'; } catch(_) {}
  try {
    await req.onApprove();
    _closeModal();
  } catch(err) {
    if (rejectBtn) { rejectBtn.disabled = false; rejectBtn.textContent = 'Reject'; }
    if (_w3mSlider) _w3mSlider.reset();
    var body = document.getElementById('w3m-body');
    if (body) {
      var errDiv = document.createElement('div');
      errDiv.className = 'w3m-err';
      errDiv.textContent = (err && (err.message || err.toString())) || 'Failed';
      body.appendChild(errDiv);
    }
    try { OneAndroid.web3Reject(req.reqId, (err && err.message) || 'Transaction failed'); } catch(_) {}
    _closeModal();
  }
};
