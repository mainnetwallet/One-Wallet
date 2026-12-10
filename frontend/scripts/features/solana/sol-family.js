// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: REGISTRATION
// Plugs Solana into window.ChainFamilies. Later phases extend the adapter (home / receive / send / swap /
// bridge / dapp / walletconnect). With the feature flag off (localStorage one_solana_enabled = 0) nothing is
// registered, so the rest of the app behaves exactly as before.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || SOL.family || !window.ChainFamilies) return;
  if (!SOL.enabled()) return;
  try {
    SOL.family = window.ChainFamilies.register({
      id: 'svm',
      chain: SOL.CHAIN,
      isAddress: SOL.isAddress,
      deriveFromPhrase: function (phrase, index) { return SOL.derive.fromPhrase(phrase, index); },
      parseSecret: SOL.parseSecret,
      store: SOL.store,
      // endpoints shown by the existing Custom RPC drawer (the client reads the same store)
      rpc: {
        defaults: function () { return SOL.rpc.DEFAULT_ENDPOINTS.slice(); },
        valid: function (url) { return SOL.rpc.isEndpoint(url); },
        changed: function () { SOL.rpc._reset(); }
      }
    });
    // sol-home.js loads before this file in the page; the self-test loads it after. Either order works.
    if (SOL.home) SOL.family.home = { tokenCount: SOL.home.tokenCount };
  } catch (e) {
    try { console.warn('[SOL] family registration failed: ' + (e && e.message)); } catch (_) {}
  }
})();
