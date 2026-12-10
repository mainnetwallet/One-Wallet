// Solana History helper: a send / swap whose outcome is still unknown ("it may still land") is written to History as
// Pending (flag solPending, kept apart from the bridge-only pendingRecv), then resolved from the chain by signature.
// Public data only (a signature and a status); no secret and no network text ever reaches the DOM from here.
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL) return;

  var GIVE_UP_MS = 10 * 60 * 1000;      // a transaction that never landed cannot land after its blockhash expired (~2 min)
  var MAX_PER_RUN = 20;                 // getSignatureStatuses takes up to 256, History only keeps a few pending entries
  var _busy = false;
  var SIG_RE = /^[1-9A-HJ-NP-Za-km-z]{60,100}$/;

  function _load() { try { return (typeof window.loadTxHistory === 'function' ? window.loadTxHistory() : null) || []; } catch (e) { return []; } }

  function _pending(all) {
    return all.filter(function (t) { return t && t.solPending === true && (t.type === 'send' || t.type === 'swap') && SIG_RE.test(String(t.hash || '')); });
  }

  // Resolve every pending Solana entry. Returns the number of entries that changed. Never throws.
  async function check() {
    if (_busy) return 0;
    _busy = true;
    try {
      var all = _load();
      var pend = _pending(all).slice(0, MAX_PER_RUN);
      if (!pend.length) return 0;
      var st;
      try { st = await SOL.rpc.call('getSignatureStatuses', [pend.map(function (t) { return t.hash; }), { searchTransactionHistory: true }]); }
      catch (e) { return 0; }                                  // RPC down: stay pending, try again next time
      var vals = (st && st.value) || [];
      if (vals.length !== pend.length) return 0;
      var fresh = _load(), changed = 0;                        // re-read: History may have changed while we waited
      pend.forEach(function (p, i) {
        var s = vals[i];
        var t = fresh.find(function (x) { return x && x.id === p.id; });
        if (!t || t.solPending !== true) return;
        if (s && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized')) {
          t.solPending = false; t.failed = !!s.err; if (s.slot) t.block = s.slot; changed++;
        } else if (!s && Date.now() - (t.timestamp || 0) > GIVE_UP_MS) {
          t.solPending = false; t.failed = true; t.solNotLanded = true; changed++;
        }
      });
      if (changed && typeof window.saveTxHistory === 'function') {
        window.saveTxHistory(fresh);
        try { if (typeof window.renderTxHistory === 'function') window.renderTxHistory(); } catch (e) { /* ignore */ }
        try { if (typeof window.updateTxMenuBadge === 'function') window.updateTxMenuBadge(); } catch (e) { /* ignore */ }
      }
      return changed;
    } catch (e) { return 0; }
    finally { _busy = false; }
  }

  // Check again a little later (the send / swap screens call this after an unknown outcome).
  function checkSoon(ms) { setTimeout(function () { check(); }, ms || 20000); }

  SOL.history = { check: check, checkSoon: checkSoon, GIVE_UP_MS: GIVE_UP_MS };
})();
