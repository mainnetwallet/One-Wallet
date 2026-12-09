// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: CORE
// Defines window.SOL: constants, the chain descriptor, the feature flag, a tiny event bus and
// exact (BigInt) unit helpers. Solana is a separate chain *family*: it is never added to
// BUILTIN_CHAINS / getAllChains() and never goes through ethers providers (see
// docs/adding-a-chain.md section 5 and docs/solana-integration-report.md).
// Everything lives inside this IIFE so no new top-level names enter the shared global scope.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  if (window.SOL) return;

  // LI.FI's id for Solana. It fits in a JS safe integer (< 2^53) so it survives JSON / localStorage,
  // but it must never reach ethers or a '0x' + chainId.toString(16) code path.
  var CHAIN_ID = 1151111081099710;
  var CAIP2 = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';

  var CHAIN = Object.freeze({
    id: 'solana',
    chainId: CHAIN_ID,
    family: 'svm',
    name: 'Solana',
    sub: 'Solana \u00b7 SOL & SPL tokens',
    nativeSym: 'SOL',
    emoji: '◎',
    color: '#9945ff',
    decimals: 9,
    caip2: CAIP2,
    explorerTx: 'https://solscan.io/tx/',
    explorerAddr: 'https://solscan.io/account/',
    logoURI: 'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/info/logo.png'
  });

  // Well-known program ids and mints (public constants). Decimals are always read from chain and cached,
  // never trusted from here; the selftest checks that every entry is a valid 32-byte address.
  var PROGRAMS = Object.freeze({
    system:       '11111111111111111111111111111111',
    token:        'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
    token2022:    'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
    ata:          'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
    computeBudget: 'ComputeBudget111111111111111111111111111111',
    memo:         'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'
  });
  var MINTS = Object.freeze({
    wsol: 'So11111111111111111111111111111111111111112',
    usdc: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    usdt: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'
  });

  var LAMPORTS_PER_SOL = 1000000000;
  // Rent-exempt minimum of a zero-data system account and of an SPL token account (165 bytes).
  var RENT_EXEMPT_SYSTEM = 890880;
  var RENT_EXEMPT_TOKEN_ACCOUNT = 2039280;

  var FLAG_KEY = 'one_solana_enabled';

  // Feature flag (default ON). Any of '0' / 'false' / 'off' switches the whole family off:
  // no Solana UI and no Solana work at load (the family registry skips registration).
  function enabled() {
    try {
      var v = localStorage.getItem(FLAG_KEY);
      return !(v === '0' || v === 'false' || v === 'off');
    } catch (e) { return true; }
  }

  function isSolChainId(id) { return Number(id) === CHAIN_ID; }

  // ── tiny event bus ──
  var _handlers = {};
  function on(evt, fn) {
    if (typeof fn !== 'function') return function () {};
    (_handlers[evt] = _handlers[evt] || []).push(fn);
    return function () { off(evt, fn); };
  }
  function off(evt, fn) {
    var l = _handlers[evt]; if (!l) return;
    var i = l.indexOf(fn); if (i >= 0) l.splice(i, 1);
  }
  function emit(evt, data) {
    var l = (_handlers[evt] || []).slice();
    for (var i = 0; i < l.length; i++) {
      try { l[i](data); } catch (e) { try { console.warn('[SOL] listener error on ' + evt); } catch (_) {} }
    }
  }

  // ── exact unit helpers (BigInt; never floats) ──
  function _toBig(raw) {
    if (typeof raw === 'bigint') return raw;
    if (typeof raw === 'number') {
      if (!isFinite(raw) || Math.floor(raw) !== raw) return null;
      return BigInt(raw);
    }
    if (typeof raw === 'string' && /^\d+$/.test(raw)) return BigInt(raw);
    return null;
  }

  // "1.5" -> 1500000000n (decimals 9). Returns null for anything that is not an exact, non-negative
  // decimal number with at most `decimals` fraction digits (no silent rounding, no exponent, no sign).
  function parseUnits(str, decimals) {
    if (typeof str !== 'string') return null;
    var d = Number(decimals);
    if (!Number.isInteger(d) || d < 0 || d > 36) return null;
    var s = str.trim();
    var m = /^(\d*)(?:\.(\d*))?$/.exec(s);
    if (!m) return null;
    var whole = m[1] || '', frac = m[2] || '';
    if (whole === '' && frac === '') return null;
    if (frac.length > d) return null;
    while (frac.length < d) frac += '0';
    return BigInt((whole || '0') + frac);
  }

  // 1500000000n -> "1.5" (trailing zeros trimmed). Returns null for an invalid amount.
  function formatUnits(raw, decimals) {
    var v = _toBig(raw);
    var d = Number(decimals);
    if (v === null || v < BigInt(0) || !Number.isInteger(d) || d < 0 || d > 36) return null;
    var s = v.toString();
    if (d === 0) return s;
    while (s.length <= d) s = '0' + s;
    var whole = s.slice(0, s.length - d);
    var frac = s.slice(s.length - d).replace(/0+$/, '');
    return frac ? whole + '.' + frac : whole;
  }

  function lamportsToSol(l) { return formatUnits(l, 9); }
  function solToLamports(s) { return parseUnits(s, 9); }

  function short(addr, n) {
    n = n || 4;
    if (typeof addr !== 'string' || addr.length <= n * 2 + 1) return addr || '';
    return addr.slice(0, n) + '…' + addr.slice(-n);
  }

  window.SOL = {
    CHAIN_ID: CHAIN_ID,
    CAIP2: CAIP2,
    CHAIN: CHAIN,
    PROGRAMS: PROGRAMS,
    MINTS: MINTS,
    LAMPORTS_PER_SOL: LAMPORTS_PER_SOL,
    RENT_EXEMPT_SYSTEM: RENT_EXEMPT_SYSTEM,
    RENT_EXEMPT_TOKEN_ACCOUNT: RENT_EXEMPT_TOKEN_ACCOUNT,
    FLAG_KEY: FLAG_KEY,
    enabled: enabled,
    isSolChainId: isSolChainId,
    on: on, off: off, emit: emit,
    parseUnits: parseUnits,
    formatUnits: formatUnits,
    lamportsToSol: lamportsToSol,
    solToLamports: solToLamports,
    short: short
  };
})();
