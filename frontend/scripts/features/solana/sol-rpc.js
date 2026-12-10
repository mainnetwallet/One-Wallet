// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: JSON-RPC CLIENT
// HTTPS JSON-RPC with an endpoint list (user custom RPCs first, then built-ins), a health index that
// remembers the last good endpoint, per-endpoint throttling (public nodes rate-limit hard), retry with
// rotation on 429 / 403 / 5xx / timeouts / lagging-node errors, and immediate failure on deterministic
// errors (invalid params, failed simulation). Requests go through the native OneBridge HTTP stack
// (window.nxPost: https only, no private addresses) when available, plain fetch otherwise.
// Never reaches ethers. Never logs request bodies (they can contain signed transactions).
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || SOL.rpc) return;

  var DEFAULT_ENDPOINTS = [
    'https://api.mainnet-beta.solana.com',
    'https://solana-rpc.publicnode.com',
    'https://rpc.ankr.com/solana'
  ];
  var CUSTOM_STORE_KEY = 'one_custom_rpcs_v1'; // { [chainId]: { rpcs: [], defaultRpc } } — shared with the EVM RPC drawer

  // Server-side "try another node" JSON-RPC codes: node unhealthy / behind, block or slot not available yet,
  // min-context-slot not reached, method not offered by this provider.
  var ROTATE_CODES = { '-32005': 1, '-32004': 1, '-32009': 1, '-32014': 1, '-32016': 1, '-32601': 1, '-32603': 1 };

  var cfg = {
    timeoutMs: 10000,
    minIntervalMs: 250,        // <= 4 requests / second / endpoint
    backoffMs: 400,            // base for exponential backoff between attempts
    maxAttempts: 6,
    badMs: 10 * 60 * 1000,     // endpoint cool-down after an auth / quota rejection
    transport: null,           // test hook: async (url, bodyStr, timeoutMs) -> { status, text }
    sleep: null,               // test hook
    now: null                  // test hook
  };

  var _seq = 0;
  var _healthIdx = 0;
  var _badUntil = Object.create(null);
  var _nextSlot = Object.create(null);

  function _now() { return cfg.now ? cfg.now() : Date.now(); }
  function _sleep(ms) {
    if (cfg.sleep) return cfg.sleep(ms);
    return new Promise(function (r) { setTimeout(r, ms); });
  }

  function _validEndpoint(u) {
    if (typeof u !== 'string') return null;
    var s = u.trim();
    if (!/^https:\/\//i.test(s)) return null;
    try {
      var p = new URL(s);
      if (p.protocol !== 'https:' || p.username || p.password) return null;
    } catch (e) { return null; }
    return s.replace(/\/+$/, '');
  }

  // Custom endpoints (default first) then built-ins, https only, de-duplicated.
  function endpoints() {
    var custom = [];
    try {
      var all = JSON.parse(localStorage.getItem(CUSTOM_STORE_KEY)) || {};
      var mine = all[String(SOL.CHAIN_ID)] || {};
      if (mine.defaultRpc) custom.push(mine.defaultRpc);
      if (Array.isArray(mine.rpcs)) custom = custom.concat(mine.rpcs);
    } catch (e) { /* ignore a corrupt store */ }
    var seen = Object.create(null), out = [];
    custom.concat(DEFAULT_ENDPOINTS).forEach(function (u) {
      var v = _validEndpoint(u);
      if (v && !seen[v]) { seen[v] = 1; out.push(v); }
    });
    return out;
  }

  async function _throttle(ep) {
    if (!cfg.minIntervalMs) return;
    var now = _now();
    var slot = Math.max(_nextSlot[ep] || 0, now);
    _nextSlot[ep] = slot + cfg.minIntervalMs;
    if (slot > now) await _sleep(slot - now);
  }

  async function _post(url, bodyStr, timeoutMs) {
    if (cfg.transport) return cfg.transport(url, bodyStr, timeoutMs);
    var native = typeof window.nxPost === 'function' && window.OneBridge && typeof window.OneBridge.httpPost === 'function';
    if (native) {
      try {
        var r = await window.nxPost(url, { headers: { 'Content-Type': 'application/json' }, body: bodyStr, ms: timeoutMs });
        return { status: r.status, text: await r.text() };
      } catch (e) { /* bridge failure (not an HTTP status): fall through to fetch */ }
    }
    var ctl = (typeof AbortController === 'function') ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, timeoutMs) : null;
    try {
      var res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: bodyStr, signal: ctl ? ctl.signal : undefined });
      return { status: res.status, text: await res.text() };
    } finally { if (timer) clearTimeout(timer); }
  }

  function RpcError(message, code, data) {
    var e = new Error(message);
    e.name = 'SolRpcError'; e.code = code; e.data = data;
    return e;
  }

  // Calls `method`. Rotates through endpoints on transient failures; throws immediately on deterministic
  // JSON-RPC errors (e.g. -32602 invalid params, -32002 failed simulation) with .code / .data attached.
  async function call(method, params, opts) {
    opts = opts || {};
    var list = endpoints();
    if (!list.length) throw new Error('No Solana RPC endpoint available');
    var timeoutMs = opts.timeoutMs || cfg.timeoutMs;
    var attempts = Math.min(opts.maxAttempts || cfg.maxAttempts, Math.max(list.length * 2, 2));
    var body = JSON.stringify({ jsonrpc: '2.0', id: ++_seq, method: method, params: params || [] });
    var start = Math.min(_healthIdx, list.length - 1);
    var lastErr = null;

    for (var a = 0; a < attempts; a++) {
      var ep = null;
      // next endpoint in rotation that is not cooling down (fall back to the plain rotation slot)
      for (var t = 0; t < list.length; t++) {
        var cand = list[(start + a + t) % list.length];
        if ((_badUntil[cand] || 0) <= _now()) { ep = cand; break; }
      }
      if (!ep) ep = list[(start + a) % list.length];
      var idx = list.indexOf(ep);

      try {
        await _throttle(ep);
        var res = await _post(ep, body, timeoutMs);
        var st = res.status;
        if (st === 429 || st === 408 || st >= 500) throw Object.assign(new Error('HTTP ' + st), { _rotate: true });
        if (st === 401 || st === 403) {
          _badUntil[ep] = _now() + cfg.badMs;
          throw Object.assign(new Error('HTTP ' + st), { _rotate: true });
        }
        if (st < 200 || st >= 300) throw Object.assign(new Error('HTTP ' + st), { _rotate: true });
        var json;
        try { json = JSON.parse(res.text); } catch (pe) { throw Object.assign(new Error('Invalid JSON from RPC'), { _rotate: true }); }
        if (json && json.error) {
          var code = json.error.code, msg = json.error.message || 'RPC error';
          if (ROTATE_CODES[String(code)]) throw Object.assign(RpcError(msg, code, json.error.data), { _rotate: true });
          throw RpcError(msg, code, json.error.data); // deterministic: do not rotate
        }
        if (!json || !('result' in json)) throw Object.assign(new Error('Malformed RPC response'), { _rotate: true });
        _healthIdx = idx >= 0 ? idx : 0;
        return json.result;
      } catch (e) {
        if (!e._rotate && e.name === 'SolRpcError') throw e;
        lastErr = e;
        if (idx >= 0) _healthIdx = (idx + 1) % list.length;
        if (a < attempts - 1) await _sleep(cfg.backoffMs * Math.pow(2, Math.min(a, 4)));
      }
    }
    var out = new Error('Solana RPC unavailable' + (lastErr && lastErr.message ? ' (' + lastErr.message + ')' : ''));
    out.name = 'SolRpcUnavailable';
    out.cause = lastErr;
    throw out;
  }

  function _cm(commitment, extra) {
    var o = extra ? Object.assign({}, extra) : {};
    if (commitment) o.commitment = commitment;
    return o;
  }

  // Lamports as BigInt. Note: getBalance returns a JSON number, so an account above 2^53 lamports
  // (about 9 million SOL) would lose precision in JSON.parse. Retail wallets are far below that.
  async function getBalance(address, commitment) {
    var r = await call('getBalance', [address, _cm(commitment || 'confirmed')]);
    return BigInt(r.value);
  }

  async function getLatestBlockhash(commitment) {
    var r = await call('getLatestBlockhash', [_cm(commitment || 'confirmed')]);
    return { blockhash: r.value.blockhash, lastValidBlockHeight: r.value.lastValidBlockHeight, slot: r.context && r.context.slot };
  }

  async function getBlockHeight(commitment) { return call('getBlockHeight', [_cm(commitment || 'confirmed')]); }

  // Raw tokenAccountsByOwner (jsonParsed) for one token program id; sol-tokens normalises it.
  async function getTokenAccountsByOwner(owner, programId, commitment) {
    var r = await call('getTokenAccountsByOwner', [owner, { programId: programId }, _cm(commitment || 'confirmed', { encoding: 'jsonParsed' })]);
    return (r && r.value) || [];
  }

  async function getMultipleAccounts(addresses, opts) {
    opts = opts || {};
    var out = [];
    for (var i = 0; i < addresses.length; i += 100) { // protocol limit: 100 accounts per call
      var chunk = addresses.slice(i, i + 100);
      var r = await call('getMultipleAccounts', [chunk, _cm(opts.commitment || 'confirmed', { encoding: opts.encoding || 'jsonParsed' })]);
      out = out.concat((r && r.value) || []);
    }
    return out;
  }

  async function getAccountInfo(address, opts) {
    opts = opts || {};
    var r = await call('getAccountInfo', [address, _cm(opts.commitment || 'confirmed', { encoding: opts.encoding || 'base64' })]);
    return r ? r.value : null;
  }

  async function getMinimumBalanceForRentExemption(bytes) { return call('getMinimumBalanceForRentExemption', [bytes]); }

  async function getRecentPrioritizationFees(addresses) { return call('getRecentPrioritizationFees', [addresses || []]); }

  async function sendRaw(base64Tx, opts) {
    opts = opts || {};
    return call('sendTransaction', [base64Tx, {
      encoding: 'base64',
      skipPreflight: !!opts.skipPreflight,
      preflightCommitment: opts.preflightCommitment || 'confirmed',
      maxRetries: opts.maxRetries == null ? 0 : opts.maxRetries
    }]);
  }

  async function getStatuses(signatures) {
    var r = await call('getSignatureStatuses', [signatures, { searchTransactionHistory: false }]);
    return (r && r.value) || [];
  }

  async function simulate(base64Tx, opts) {
    opts = opts || {};
    var o = { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: opts.commitment || 'confirmed' };
    // accounts: return these accounts' state after the simulated run (jsonParsed), in the same order
    if (Array.isArray(opts.accounts) && opts.accounts.length) o.accounts = { encoding: 'jsonParsed', addresses: opts.accounts.slice() };
    var r = await call('simulateTransaction', [base64Tx, o]);
    return r && r.value;
  }

  function configure(o) { Object.assign(cfg, o || {}); }
  function _reset() {
    _healthIdx = 0; _seq = 0;
    Object.keys(_badUntil).forEach(function (k) { delete _badUntil[k]; });
    Object.keys(_nextSlot).forEach(function (k) { delete _nextSlot[k]; });
  }

  SOL.rpc = {
    DEFAULT_ENDPOINTS: DEFAULT_ENDPOINTS.slice(),
    endpoints: endpoints,
    isEndpoint: function (u) { return !!_validEndpoint(u); },
    call: call,
    getBalance: getBalance,
    getLatestBlockhash: getLatestBlockhash,
    getBlockHeight: getBlockHeight,
    getTokenAccountsByOwner: getTokenAccountsByOwner,
    getMultipleAccounts: getMultipleAccounts,
    getAccountInfo: getAccountInfo,
    getMinimumBalanceForRentExemption: getMinimumBalanceForRentExemption,
    getRecentPrioritizationFees: getRecentPrioritizationFees,
    sendRaw: sendRaw,
    getStatuses: getStatuses,
    simulate: simulate,
    configure: configure,
    _reset: _reset
  };
})();
