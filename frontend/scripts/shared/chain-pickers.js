// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — CHAIN PICKER LIST
// Solana (and later other families) is deliberately NOT part of getAllChains(): that list is iterated by EVM-only
// code (providers, balances, nonce, gas). The screens that SHOW a chain list to the user read getPickerChains()
// instead: getAllChains() plus every registered family chain, in the object shape the pickers already read
// (id, chainId, name, nativeSym, emoji, color, logoURI, builtIn, rpcs). With the feature flag off
// (localStorage one_solana_enabled = 0) no family is registered, so getPickerChains() === getAllChains().
//
//   getPickerChains()      list for pickers / filters / tabs (family chains sit after the built-in EVM chains)
//   getChainInfo(chainId)  name / logo / explorer / native symbol of ANY chain (EVM, custom or family); null if unknown
//   isFamilyChain(chainId) true only for a registered non-EVM family chain
//   familyOf(chainId)      'svm' | ... | 'evm' | null
// Loaded right after shared/chain-families.js. See docs/solana-chain-sites.md for which call site uses which.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  if (window.getPickerChains) return;

  function _evmChains() {
    try { return (typeof getAllChains === 'function') ? (getAllChains() || []) : []; } catch (e) { return []; }
  }
  function _families() {
    try { return window.ChainFamilies ? window.ChainFamilies.list() : []; } catch (e) { return []; }
  }

  // Same shape as a BUILTIN_CHAINS row, so a picker that reads c.emoji / c.logoURI / c.rpcs[0] needs no change.
  function _descriptor(adapter) {
    var c = adapter.chain || {};
    return {
      id: c.id, chainId: c.chainId, family: c.family || adapter.id, name: c.name, sub: c.sub || '', nativeSym: c.nativeSym,
      emoji: c.emoji, color: c.color, decimals: c.decimals, builtIn: true, logoURI: c.logoURI || null, rpcs: [],
      explorerTx: c.explorerTx || '', explorerAddr: c.explorerAddr || ''
    };
  }

  function getPickerChains() {
    var evm = _evmChains();
    var fams = _families();
    if (!fams.length) return evm;
    var out = evm.slice();
    var at = -1;
    for (var i = 0; i < out.length; i++) if (out[i] && out[i].builtIn) at = i;
    var add = fams.map(_descriptor);
    out.splice.apply(out, [at + 1, 0].concat(add));
    return out;
  }

  function getChainInfo(chainId) {
    if (chainId === undefined) return null;
    var cf = window.ChainFamilies;
    if (cf && cf.isFamilyChain(chainId)) return _descriptor(cf.byChainId(chainId));
    var evm = _evmChains();
    for (var i = 0; i < evm.length; i++) if (evm[i] && evm[i].chainId === chainId) return evm[i];
    return null;
  }

  function isFamilyChain(chainId) {
    try { return !!(window.ChainFamilies && window.ChainFamilies.isFamilyChain(chainId)); } catch (e) { return false; }
  }
  function familyOf(chainId) {
    try { return window.ChainFamilies ? window.ChainFamilies.familyOf(chainId) : (chainId == null ? null : 'evm'); } catch (e) { return null; }
  }

  window.getPickerChains = getPickerChains;
  window.getChainInfo = getChainInfo;
  window.isFamilyChain = isFamilyChain;
  window.familyOf = familyOf;
})();
