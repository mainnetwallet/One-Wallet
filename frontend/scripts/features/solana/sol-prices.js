// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: PRICES
// USD price + 24h change for SOL and SPL mints. Sources in order: Jupiter price API, DexScreener
// (best-liquidity pair per mint), CoinGecko (SOL only). Prices are keyed by mint address; the symbol or
// name an API returns is never used to pick a price. Values are validated (finite, > 0, sane range).
// Short in-memory cache plus a localStorage snapshot so Home can paint instantly. If every source
// fails the previous snapshot is returned marked `stale`, never an invented number.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || SOL.prices) return;

  var SNAP_KEY = 'one_sol_prices_v1';
  var TTL_MS = 60 * 1000;
  var MAX_USD = 1e9;
  var NATIVE = SOL.MINTS.wsol; // SOL is priced as its wrapped mint

  var cfg = {
    jupiterUrl: 'https://lite-api.jup.ag/price/v3?ids=',
    dexUrl: 'https://api.dexscreener.com/tokens/v1/solana/',
    geckoUrl: 'https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true',
    timeoutMs: 8000,
    fetchJson: null,   // test hook: async (url) -> parsed JSON
    now: null          // test hook
  };
  var _mem = { t: 0, map: Object.create(null) };

  function _now() { return cfg.now ? cfg.now() : Date.now(); }

  async function _getJson(url) {
    if (cfg.fetchJson) return cfg.fetchJson(url);
    var res;
    if (typeof window.nxFetch === 'function') res = await window.nxFetch(url, { ms: cfg.timeoutMs });
    else {
      var ctl = (typeof AbortController === 'function') ? new AbortController() : null;
      var timer = ctl ? setTimeout(function () { ctl.abort(); }, cfg.timeoutMs) : null;
      try { res = await fetch(url, { signal: ctl ? ctl.signal : undefined }); } finally { if (timer) clearTimeout(timer); }
    }
    if (!res || res.ok === false) throw new Error('HTTP ' + (res && res.status));
    return res.json();
  }

  function _num(v) {
    var n = typeof v === 'string' ? parseFloat(v) : v;
    return (typeof n === 'number' && isFinite(n)) ? n : null;
  }
  function _price(v) { var n = _num(v); return (n !== null && n > 0 && n < MAX_USD) ? n : null; }
  function _change(v) { var n = _num(v); return (n !== null && Math.abs(n) < 1e6) ? n : 0; }

  // Jupiter price v3: { "<mint>": { usdPrice, priceChange24h, ... } }
  function parseJupiter(json, wanted) {
    var out = Object.create(null);
    if (!json || typeof json !== 'object') return out;
    wanted.forEach(function (m) {
      var e = json[m];
      var p = e && _price(e.usdPrice != null ? e.usdPrice : e.price);
      if (p) out[m] = { usd: p, change24h: _change(e.priceChange24h), src: 'jupiter' };
    });
    return out;
  }

  // DexScreener: [{ baseToken:{address,name,symbol}, priceUsd, priceChange:{h24}, liquidity:{usd} }]
  // The pair with the highest liquidity wins per base token; pairs where the mint is only the quote are ignored.
  function parseDex(json, wanted) {
    var out = Object.create(null), liq = Object.create(null);
    var arr = Array.isArray(json) ? json : (json && Array.isArray(json.pairs) ? json.pairs : []);
    var want = Object.create(null); wanted.forEach(function (m) { want[m] = 1; });
    arr.forEach(function (p) {
      var b = p && p.baseToken, mint = b && b.address;
      if (!mint || !want[mint]) return;
      var pr = _price(p.priceUsd);
      if (!pr) return;
      var l = _num(p.liquidity && p.liquidity.usd) || 0;
      if (out[mint] && l <= liq[mint]) return;
      liq[mint] = l;
      out[mint] = {
        usd: pr, change24h: _change(p.priceChange && p.priceChange.h24), src: 'dexscreener',
        symbol: SOL.tokens ? SOL.tokens.cleanText(b.symbol, 12) : '', name: SOL.tokens ? SOL.tokens.cleanText(b.name, 32) : ''
      };
    });
    return out;
  }

  function parseGecko(json) {
    var s = json && json.solana, p = s && _price(s.usd);
    return p ? { usd: p, change24h: _change(s.usd_24h_change), src: 'coingecko' } : null;
  }

  function _loadSnap() {
    try {
      var s = JSON.parse(localStorage.getItem(SNAP_KEY));
      if (s && typeof s.t === 'number' && s.p && typeof s.p === 'object') return s;
    } catch (e) { /* ignore */ }
    return null;
  }
  function _saveSnap(map) {
    try { localStorage.setItem(SNAP_KEY, JSON.stringify({ t: _now(), p: map })); } catch (e) { /* ignore */ }
  }
  function _cleanSnapMap(p) {
    var out = Object.create(null);
    Object.keys(p || {}).forEach(function (m) {
      if (!SOL.isAddress(m)) return;
      var e = p[m], u = e && _price(e.usd);
      if (u) out[m] = { usd: u, change24h: _change(e.change24h), src: String(e.src || '').slice(0, 16), symbol: SOL.tokens ? SOL.tokens.cleanText(e.symbol, 12) : '', name: SOL.tokens ? SOL.tokens.cleanText(e.name, 32) : '' };
    });
    return out;
  }

  // Last known prices (memory, then snapshot) without any network call.
  function cached() {
    if (_mem.t) return { map: _mem.map, t: _mem.t, stale: (_now() - _mem.t) >= TTL_MS };
    var s = _loadSnap();
    if (!s) return { map: Object.create(null), t: 0, stale: true };
    return { map: _cleanSnapMap(s.p), t: s.t, stale: true };
  }

  // get(mints) -> { map: { [mint]: {usd, change24h, src, symbol?, name?} }, t, stale }.
  // `mints` should include SOL.MINTS.wsol for the native price. Never rejects.
  async function get(mints, opts) {
    opts = opts || {};
    var want = [], seen = Object.create(null);
    (mints || []).forEach(function (m) { if (typeof m === 'string' && SOL.isAddress(m) && !seen[m]) { seen[m] = 1; want.push(m); } });
    if (want.indexOf(NATIVE) < 0) want.push(NATIVE);
    var c = cached();
    if (!opts.force && c.t && !c.stale && want.every(function (m) { return c.map[m]; })) return c;

    var got = Object.create(null);
    function merge(o) { Object.keys(o).forEach(function (m) { if (!got[m]) got[m] = o[m]; }); }
    // Jupiter and DexScreener are asked 30 mints at a time (URL length / API limits).
    for (var i = 0; i < want.length; i += 30) {
      var chunk = want.slice(i, i + 30);
      try { merge(parseJupiter(await _getJson(cfg.jupiterUrl + chunk.join(',')), chunk)); } catch (e) { /* next source */ }
      var missing = chunk.filter(function (m) { return !got[m]; });
      if (missing.length) {
        try { merge(parseDex(await _getJson(cfg.dexUrl + missing.join(',')), missing)); } catch (e2) { /* next source */ }
      }
    }
    if (!got[NATIVE]) {
      try { var g = parseGecko(await _getJson(cfg.geckoUrl)); if (g) got[NATIVE] = g; } catch (e3) { /* none */ }
    }

    var gotCount = Object.keys(got).length;
    if (!gotCount) return { map: c.map, t: c.t, stale: true, failed: true };
    // Keep older prices for mints this round could not price (marked by the overall `stale` flag of the older data).
    var merged = Object.assign(Object.create(null), c.map, got);
    _mem = { t: _now(), map: merged };
    _saveSnap(merged);
    return { map: merged, t: _mem.t, stale: false };
  }

  function configure(o) { Object.assign(cfg, o || {}); }
  function _reset() { _mem = { t: 0, map: Object.create(null) }; }

  SOL.prices = { get: get, cached: cached, parseJupiter: parseJupiter, parseDex: parseDex, parseGecko: parseGecko, configure: configure, _reset: _reset, TTL_MS: TTL_MS };
})();
