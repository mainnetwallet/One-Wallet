// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — CHAIN FAMILY REGISTRY
// The EVM stack is hard-wired (ethers.Wallet, 0x regexes, numeric chainId, JsonRpcProvider), so every non-EVM
// family (Solana first, later TON / Sui / ...) is a parallel plug-in that registers an adapter here. Core screens
// ask this registry instead of hard-coding families (docs/adding-a-chain.md section 5).
//
// adapter = { id, chain:{id, chainId, name, nativeSym, emoji, color, decimals, explorerTx, explorerAddr},
//             isAddress(str), deriveFromPhrase(phrase, index), parseSecret(str), store,
//             home?, receive?, send?, swap?, bridge?, dapp?, walletconnect? }
// Required: id, chain, isAddress, deriveFromPhrase, parseSecret, store. The family's UI chain id must be a positive
// safe integer that no EVM chain uses; families are never added to BUILTIN_CHAINS / getAllChains().
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  if (window.ChainFamilies) return;

  var REQUIRED = ['id', 'chain', 'isAddress', 'deriveFromPhrase', 'parseSecret', 'store'];
  var _by = Object.create(null);
  var _order = [];

  function _evmChainIds() {
    try {
      if (typeof getAllChains === 'function') {
        return (getAllChains() || []).map(function (c) { return c && c.chainId; }).filter(function (n) { return typeof n === 'number'; });
      }
    } catch (e) { /* ignore */ }
    return [];
  }

  function register(adapter) {
    if (!adapter || typeof adapter !== 'object') throw new Error('ChainFamilies.register: adapter required');
    for (var i = 0; i < REQUIRED.length; i++) {
      if (adapter[REQUIRED[i]] == null) throw new Error('ChainFamilies.register: missing "' + REQUIRED[i] + '"');
    }
    if (typeof adapter.id !== 'string' || !adapter.id) throw new Error('ChainFamilies.register: invalid id');
    if (_by[adapter.id]) throw new Error('ChainFamilies.register: family already registered: ' + adapter.id);
    var cid = adapter.chain && adapter.chain.chainId;
    if (!Number.isSafeInteger(cid) || cid <= 0) throw new Error('ChainFamilies.register: chain.chainId must be a positive safe integer');
    if (_evmChainIds().indexOf(cid) !== -1) throw new Error('ChainFamilies.register: chainId collides with an EVM chain');
    for (var k = 0; k < _order.length; k++) {
      if (_by[_order[k]].chain.chainId === cid) throw new Error('ChainFamilies.register: chainId already used by ' + _order[k]);
    }
    _by[adapter.id] = adapter;
    _order.push(adapter.id);
    return adapter;
  }

  function get(id) { return _by[id] || null; }
  function list() { return _order.map(function (id) { return _by[id]; }); }
  function forEach(fn) { list().forEach(fn); }

  function byChainId(chainId) {
    var n = Number(chainId);
    for (var i = 0; i < _order.length; i++) if (_by[_order[i]].chain.chainId === n) return _by[_order[i]];
    return null;
  }
  function isFamilyChainId(chainId) { return !!byChainId(chainId); }
  // Branch helper used by the existing screens: `if (ChainFamilies.isFamilyChain(id)) return <family engine>`.
  // Never true for an EVM id, for null ("All Networks") or when the family was not registered (feature flag off).
  function isFamilyChain(chainId) {
    if (chainId === null || chainId === undefined || chainId === '') return false;
    return isFamilyChainId(chainId);
  }
  // <family id> for a registered family chain, 'evm' for any other numeric chain id, null for null / junk.
  function familyOf(chainId) {
    if (chainId === null || chainId === undefined || chainId === '') return null;
    var f = byChainId(chainId);
    if (f) return f.id;
    var n = Number(chainId);
    return (Number.isFinite(n) && n > 0) ? 'evm' : null;
  }

  // 'evm' | <family id> | null. A string is only ever valid for one family (0x-hex vs base58 cannot overlap).
  function classifyAddress(str) {
    if (typeof str !== 'string') return null;
    try { if (typeof ethers !== 'undefined' && ethers.isAddress(str)) return 'evm'; } catch (e) { /* ignore */ }
    for (var i = 0; i < _order.length; i++) {
      try { if (_by[_order[i]].isAddress(str)) return _order[i]; } catch (e2) { /* ignore */ }
    }
    return null;
  }

  window.ChainFamilies = {
    register: register, get: get, list: list, forEach: forEach,
    byChainId: byChainId, isFamilyChainId: isFamilyChainId, isFamilyChain: isFamilyChain, familyOf: familyOf,
    classifyAddress: classifyAddress
  };
})();
