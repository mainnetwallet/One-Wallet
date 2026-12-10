// ══════════════════════════════════════════════════════
// KEY & ADDRESS TOOLS — UI-ONLY HELPERS
// Presentation glue for the compact Key & Address Tools layout
// (html-src/partials/page-transfer-hub/phrase-to-key.html).
// It never touches phrase, key or address logic: it only
//   * opens/closes the logs strips (and opens the phrase log when Generate is tapped),
//   * reveals / hides a generated private key in a result row,
//   * copies an address / key from a result row (reusing the existing copy helpers)
//     and flashes a check icon.
// ══════════════════════════════════════════════════════
(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }

  window.ktToggleLogs = function (id, open) {
    var box = $(id);
    if (!box) return;
    var willOpen = typeof open === 'boolean' ? open : box.classList.contains('collapsed');
    box.classList.toggle('collapsed', !willOpen);
  };

  // Show / hide the full private key of one generated row
  window.ktToggleKey = function (btn) {
    var row = btn && btn.closest ? btn.closest('.kt-rrow') : null;
    var el = row && row.querySelector('.kt-key');
    if (!row || !el) return;
    var show = !el.classList.contains('shown');
    el.classList.toggle('shown', show);
    el.textContent = show ? row.getAttribute('data-key') : row.getAttribute('data-key-mask');
    var ic = btn.querySelector('.material-icons-round');
    if (ic) ic.textContent = show ? 'visibility' : 'visibility_off';
  };

  // Copy the address (kind 'addr') or private key (kind 'key') stored on the row
  window.ktCopy = function (btn, kind) {
    var row = btn && btn.closest ? btn.closest('.kt-rrow') : null;
    if (!row) return;
    var isKey = kind === 'key';
    var text = row.getAttribute(isKey ? 'data-key' : 'data-addr');
    if (!text) return;
    if (!isKey && row.getAttribute('data-scope') === 'k2a' && typeof copyAddress === 'function' && typeof fallbackCopyText === 'function') {
      copyAddress(text);
    } else if (typeof copyToClipboardLog === 'function') {
      copyToClipboardLog(text, isKey ? 'Private Key' : 'Address');
    } else if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text);
    }
    var ic = btn.querySelector('.material-icons-round');
    if (!ic) return;
    var prev = ic.textContent;
    ic.textContent = 'check';
    setTimeout(function () { ic.textContent = prev; }, 1000);
  };

  // Tap on the address / key text itself copies it (same path as the icon buttons)
  window.ktCopyText = function (el, kind) {
    var row = el && el.closest ? el.closest('.kt-rrow') : null;
    var btn = row && row.querySelector(kind === 'key' ? '.kt-ib[aria-label="Copy private key"]' : '.kt-ib[aria-label="Copy address"]');
    if (btn) window.ktCopy(btn, kind);
  };

  // "Wallets #a to #b" hint under the Start / Addresses inputs
  window.ktUpdateRangeHint = function () {
    var s = parseInt(($('startIndex') || {}).value, 10); if (!(s >= 0)) s = 0;
    var n = parseInt(($('numAddresses') || {}).value, 10); if (!(n >= 1)) n = 1;
    if (n > 1000) n = 1000;
    var h = $('rangeHint');
    var sp = (window.ThSol && window.ThSol.phrasePath) ? window.ThSol.phrasePath(($('derivationPath') || {}).value) : null;
    if (h) h.textContent = (sp ? (sp.error ? sp.error : 'Solana wallets #') : 'Wallets #') + (sp && sp.error ? '' : s + ' to #' + (s + n - 1) + ' · ' + n + ' per phrase' + (sp ? ' · base58 keys' : ''));
  };
  document.addEventListener('input', function (e) {
    var id = e.target && e.target.id;
    if (id === 'startIndex' || id === 'numAddresses' || id === 'derivationPath') window.ktUpdateRangeHint();
  });
  document.addEventListener('DOMContentLoaded', window.ktUpdateRangeHint);

  // Starting a generation opens the phrase logs so errors are visible without scrolling
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('#generateKeysBtn') : null;
    if (t && !t.disabled) window.ktToggleLogs('ktLogsPhrase', true);
  }, true);
})();
