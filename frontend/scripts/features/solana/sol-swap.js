// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: SWAP ENGINE (P4, Jupiter)
// SOL.swap (engine part): quote, build, check, sign and execute a same-chain swap. No DOM here (see sol-swap-ui.js).
//  * Provider: Jupiter Swap API v2 (`/order` returns quote + unsigned transaction, `/execute` lands it). If v2 is
//    unreachable / refuses (401, 403, 404, 429, 5xx, bad JSON) the same swap is retried on Swap API v1 (`/quote` +
//    `/swap`) and broadcast through our own RPC. An optional Jupiter API key (`one_sol_jup_key`) is only ever sent to v2.
//  * The transaction comes from a third party, so it is never signed on trust:
//      inspect()  static checks: fee payer, signers, every program on an allow-list, only the system / token /
//                 compute-budget instructions a swap needs, no SOL moved out beyond the swap amount.
//      verify()   simulates the exact bytes and compares the wallet's SOL, wSOL and token balances before / after:
//                 input token cannot drop by more than the amount, output must arrive (>= quote minus the slippage
//                 cap), no other token of the wallet may decrease, no authority / delegate change, fees + rent bounded.
//  * execute() is the only place a secret is used: SOL.store.keypairFor(taker) (null while locked -> error).
// Amounts are BigInt end to end. Text from the network is only returned as data, never HTML.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || SOL.swap) return;

  var ZERO = BigInt(0), BPS = BigInt(10000);
  var P = SOL.PROGRAMS;
  var WSOL = SOL.MINTS.wsol;

  // Programs a Jupiter / Dflow / OKX / JupiterZ swap transaction may call at the top level (DEX programs are only
  // reached through these routers via CPI). Anything else is refused.
  var JUP_V6 = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
  var JUPITERZ = '61DFfeTKM7trxYcPQCM78bJ794ddZprZpAwAnLiwTpYH';
  var DFLOW = 'DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH';
  var OKX_DEX = '6m2CDdhRgxpH4WjvdzxAYbGxwdGUz5MziiL5jek2kBma';
  var OKX_ROUTER = 'HV1KXxWFaSeriyFvXyx48FqG9BoFfbinB8njCJonqP7K';
  var MEMO_V2 = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
  var MEMO_V1 = 'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo';
  var ROUTERS = [JUP_V6, JUPITERZ, DFLOW, OKX_DEX, OKX_ROUTER];
  var ALLOWED = Object.create(null);
  [P.system, P.token, P.token2022, P.ata, P.computeBudget, MEMO_V1, MEMO_V2].concat(ROUTERS).forEach(function (a) { ALLOWED[a] = 1; });

  var BASE_FEE = BigInt(5000);
  var PRIO_CAP = BigInt(10000000);     // 0.01 SOL: more priority fee than this and the order is refused
  var RENT_UNIT = BigInt(2500000);     // allowance per token account the transaction creates (rent deposit, 0.0025 SOL)
  var TOL = BigInt(200000);            // rounding / compute-price slack (0.0002 SOL)
  var MIN_FLOOR_BPS = 300;             // the simulated output may be this far below the quote (3%) unless the user chose more
  var MAX_TX_BYTES = 1232;
  var MAX_ADDRS = 60;
  var cfg = {
    v2Base: 'https://api.jup.ag/swap/v2', v1Base: 'https://lite-api.jup.ag/swap/v1',
    provider: 'auto',          // 'auto' | 'v2' | 'v1'
    apiKey: null, timeoutMs: 12000, minGapMs: 1100, maxAgeMs: 20000, execAttempts: 8, execPollMs: 2500,
    http: null, sleep: null, now: null   // test hooks
  };

  function _now() { return cfg.now ? cfg.now() : Date.now(); }
  function _sleep(ms) { return cfg.sleep ? cfg.sleep(ms) : new Promise(function (r) { setTimeout(r, ms); }); }
  function _err(code, userMessage, extra) { var e = new Error(userMessage || code); e.code = code; e.userMessage = userMessage || null; if (extra) Object.keys(extra).forEach(function (k) { e[k] = extra[k]; }); return e; }
  function W() { return window.solanaWeb3; }
  function _u(v) {
    if (typeof v === 'number') { if (!isFinite(v) || v < 0 || Math.floor(v) !== v || v > 9007199254740991) return null; return BigInt(v); }
    if (typeof v === 'string' && /^\d{1,24}$/.test(v)) return BigInt(v);
    return null;
  }
  function _b64(u8) { var s = ''; for (var i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
  function _fromB64(str) { var bin = atob(str), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  function _u32(d, o) { return (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16)) + d[o + 3] * 16777216; }
  function _u64(d, o) { var v = ZERO; for (var i = 7; i >= 0; i--) v = (v << BigInt(8)) | BigInt(d[o + i]); return v; }
  function _qs(o) { return Object.keys(o).filter(function (k) { return o[k] != null; }).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(o[k]); }).join('&'); }
  function _clean(s, n) { return SOL.tokens && SOL.tokens.cleanText ? SOL.tokens.cleanText(s, n) : String(s || '').slice(0, n || 20); }
  function apiKey() {
    var k = cfg.apiKey;
    if (k == null) { try { k = localStorage.getItem('one_sol_jup_key'); } catch (e) { k = null; } }
    return (typeof k === 'string' && /^[A-Za-z0-9._-]{8,120}$/.test(k)) ? k : null;
  }

  // ── HTTP (native bridge first, plain fetch otherwise) ──
  async function _http(method, url, body) {
    if (cfg.http) return cfg.http(method, url, body);
    var headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    var key = apiKey();
    if (key && url.indexOf(cfg.v2Base) === 0) headers['x-api-key'] = key;
    var bodyStr = body !== undefined ? JSON.stringify(body) : undefined;
    var bridge = window.OneBridge;
    if (bridge && method === 'GET' && typeof window.nxFetch === 'function' && typeof bridge.httpGet === 'function') {
      try { var r1 = await window.nxFetch(url, { headers: headers, ms: cfg.timeoutMs }); return { status: r1.status, text: await r1.text() }; } catch (e) { /* fall through to fetch */ }
    } else if (bridge && method === 'POST' && typeof window.nxPost === 'function' && typeof bridge.httpPost === 'function') {
      try { var r2 = await window.nxPost(url, { headers: headers, body: bodyStr, ms: cfg.timeoutMs }); return { status: r2.status, text: await r2.text() }; } catch (e2) { /* fall through to fetch */ }
    }
    var ctl = (typeof AbortController === 'function') ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, cfg.timeoutMs) : null;
    try {
      var res = await fetch(url, { method: method, headers: headers, body: bodyStr, signal: ctl ? ctl.signal : undefined });
      return { status: res.status, text: await res.text() };
    } finally { if (timer) clearTimeout(timer); }
  }
  async function _json(method, url, body) {
    var r = await _http(method, url, body), j = null;
    if (r && r.json !== undefined) j = r.json;
    else { try { j = JSON.parse(r.text); } catch (e) { j = null; } }
    return { status: r.status, json: j };
  }
  // Keyless Jupiter allows about one /order per second: serialise and space the calls.
  var _chain = Promise.resolve(), _lastAt = 0;
  function _gate() {
    var p = _chain.then(async function () {
      var gap = apiKey() ? 0 : cfg.minGapMs, w = _lastAt + gap - _now();
      if (w > 0) await _sleep(w);
      _lastAt = _now();
    });
    _chain = p.catch(function () { /* keep the chain alive */ });
    return p;
  }
  function _fallbackable(status) { return !status || status === 401 || status === 403 || status === 404 || status === 429 || status >= 500; }

  // ── normalising an answer (v2 /order or v1 /quote) ──
  function _norm(j, provider, req, extra) {
    if (!j || typeof j !== 'object') throw _err('badreply', 'The swap service sent an unreadable answer.', { fallback: true });
    var inRaw = _u(j.inAmount), outRaw = _u(j.outAmount);
    if (inRaw === null || outRaw === null) throw _err('badreply', 'The swap service sent an unreadable answer.', { fallback: true });
    if ((j.inputMint != null && j.inputMint !== req.inputMint) || (j.outputMint != null && j.outputMint !== req.outputMint) || inRaw !== req.amountRaw) {
      throw _err('mismatch', 'The swap service returned a different swap than the one requested, so it was ignored.');
    }
    if (outRaw === ZERO) throw _err('noroute', 'No route found for this amount.');
    var slip = (typeof j.slippageBps === 'number' && isFinite(j.slippageBps) && j.slippageBps >= 0 && j.slippageBps <= 10000) ? Math.floor(j.slippageBps) : null;
    var minOut = _u(j.otherAmountThreshold);
    if (minOut === null && slip !== null) minOut = (outRaw * BigInt(10000 - slip)) / BPS;
    if (minOut !== null && minOut > outRaw) throw _err('mismatch', 'The swap service returned inconsistent amounts, so it was ignored.');
    var impact = null;
    if (typeof j.priceImpact === 'number' && isFinite(j.priceImpact)) impact = Math.abs(j.priceImpact);
    else if (j.priceImpactPct != null && isFinite(parseFloat(j.priceImpactPct))) impact = Math.abs(parseFloat(j.priceImpactPct)) * 100; // decimal ratio -> percent
    var labels = [];
    (Array.isArray(j.routePlan) ? j.routePlan : []).forEach(function (s) {
      var l = s && s.swapInfo && _clean(s.swapInfo.label, 18);
      if (l && labels.indexOf(l) < 0 && labels.length < 3) labels.push(l);
    });
    var fee = function (v) { var n = _u(v); return n === null ? ZERO : n; };
    var o = {
      provider: provider, router: typeof j.router === 'string' ? _clean(j.router, 12).toLowerCase() : (provider === 'v1' ? 'metis' : ''),
      requestId: typeof j.requestId === 'string' ? j.requestId.slice(0, 80) : null,
      inputMint: req.inputMint, outputMint: req.outputMint, inRaw: inRaw, outRaw: outRaw, minOutRaw: minOut, slippageBps: slip,
      impactPct: impact, routeLabels: labels,
      feeBps: (typeof j.feeBps === 'number' && isFinite(j.feeBps) && j.feeBps >= 0 && j.feeBps < 10000) ? j.feeBps : null,
      sigFeeLamports: fee(j.signatureFeeLamports), prioFeeLamports: fee(j.prioritizationFeeLamports), rentFeeLamports: fee(j.rentFeeLamports),
      gasless: j.gasless === true, signatureFeePayer: typeof j.signatureFeePayer === 'string' ? j.signatureFeePayer : null,
      lastValidBlockHeight: _u(j.lastValidBlockHeight), expireAt: typeof j.expireAt === 'string' ? j.expireAt.slice(0, 40) : null,
      tx64: null, buildError: null
    };
    if (extra) Object.keys(extra).forEach(function (k) { o[k] = extra[k]; });
    return o;
  }
  function _orderCodeMessage(j) {
    var router = String(j.router || ''), code = Number(j.errorCode);
    if (router === 'jupiterz') {
      if (code === 1) return 'Not enough balance for this swap.';
      if (code === 2) return 'The receiving token account is missing. Try again.';
      return 'This quote could not be turned into a transaction. Try again.';
    }
    if (code === 1) return 'Not enough balance for this swap.';
    if (code === 2) return 'Not enough SOL to pay the network fee.';
    if (code === 3) return 'This amount is too small to swap.';
    return 'This swap could not be built right now. Try again.';
  }
  function _httpUserError(status, json) {
    var t = json && typeof json === 'object' ? String(json.error || json.errorMessage || '') : '';
    if (/route|liquid|tradable|tradeable|no.*market/i.test(t)) return _err('noroute', 'No route found for this pair and amount.');
    if (/amount|too small|minimum/i.test(t)) return _err('amount', 'This amount can’t be swapped. Try a different amount.');
    return _err('rejected', 'The swap service couldn’t price this swap.');
  }

  // ── providers ──
  async function _orderV2(req, withTaker) {
    await _gate();
    var q = { inputMint: req.inputMint, outputMint: req.outputMint, amount: req.amountRaw.toString() };
    if (req.slippageBps != null) q.slippageBps = req.slippageBps;
    if (withTaker) q.taker = req.taker;
    var r;
    try { r = await _json('GET', cfg.v2Base + '/order?' + _qs(q)); } catch (e) { throw _err('network', 'Couldn’t reach the swap service.', { fallback: true }); }
    if (_fallbackable(r.status)) throw _err('http' + r.status, 'The swap service is busy right now.', { fallback: true });
    if (r.status >= 400) throw _httpUserError(r.status, r.json);
    var o = _norm(r.json, 'v2', req);
    if (withTaker) {
      var tx = r.json.transaction;
      if (typeof tx === 'string' && tx.length > 0) { if (tx.length > 2000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(tx) || !o.requestId) throw _err('badreply', 'The swap service sent an unreadable answer.', { fallback: true }); o.tx64 = tx; }
      else o.buildError = _orderCodeMessage(r.json);
    }
    return o;
  }
  async function _orderV1(req, withTaker) {
    var q = { inputMint: req.inputMint, outputMint: req.outputMint, amount: req.amountRaw.toString(), slippageBps: req.slippageBps != null ? req.slippageBps : 50, restrictIntermediateTokens: 'true' };
    var r;
    try { r = await _json('GET', cfg.v1Base + '/quote?' + _qs(q)); } catch (e) { throw _err('network', 'Couldn’t reach the swap service. Check your connection and try again.'); }
    if (r.status >= 400 || !r.json) { if (r.status === 429 || r.status >= 500 || !r.status) throw _err('busy', 'The swap service is busy. Try again in a moment.'); throw _httpUserError(r.status, r.json); }
    var o = _norm(r.json, 'v1', req);
    o.gasless = false; o.signatureFeePayer = req.taker || null;
    if (withTaker) {
      var s;
      try {
        s = await _json('POST', cfg.v1Base + '/swap', {
          quoteResponse: r.json, userPublicKey: req.taker, dynamicComputeUnitLimit: true, wrapAndUnwrapSol: true,
          prioritizationFeeLamports: { priorityLevelWithMaxLamports: { maxLamports: 2000000, priorityLevel: 'high' } }
        });
      } catch (e2) { throw _err('network', 'Couldn’t reach the swap service. Check your connection and try again.'); }
      if (s.status >= 400 || !s.json || typeof s.json.swapTransaction !== 'string' || s.json.swapTransaction.length > 2000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(s.json.swapTransaction)) throw _err('rejected', 'The swap service couldn’t build this swap. Try again.');
      o.tx64 = s.json.swapTransaction;
      o.lastValidBlockHeight = _u(s.json.lastValidBlockHeight);
      var pf = _u(s.json.prioritizationFeeLamports); if (pf !== null) o.prioFeeLamports = pf;
      o.sigFeeLamports = BASE_FEE;
    }
    return o;
  }
  // req: { inputMint, outputMint, amountRaw (BigInt), slippageBps|null, taker? }
  async function getOrder(req, withTaker) {
    if (!SOL.isAddress(req.inputMint) || !SOL.isAddress(req.outputMint) || req.inputMint === req.outputMint) throw _err('pair', 'Choose two different tokens.');
    if (typeof req.amountRaw !== 'bigint' || req.amountRaw <= ZERO) throw _err('amount', 'Enter an amount.');
    if (req.slippageBps != null && !(req.slippageBps >= 0 && req.slippageBps <= 10000 && Math.floor(req.slippageBps) === req.slippageBps)) throw _err('slippage', 'Slippage must be between 0% and 100%.');
    if (withTaker && !SOL.isAddress(req.taker)) throw _err('taker', 'Choose a Solana wallet.');
    var prov = cfg.provider;
    if (prov !== 'v1') {
      try { return await _orderV2(req, withTaker); } catch (e) { if (!e || !e.fallback || prov === 'v2') { if (e && e.fallback) e.userMessage = e.userMessage || 'The swap service is busy right now.'; throw e; } }
    }
    return _orderV1(req, withTaker);
  }
  function quote(req) { return getOrder(req, false); }

  // ── decoding + static inspection ──
  function decode(tx64) {
    if (typeof tx64 !== 'string' || !tx64) throw _err('badtx', 'The swap transaction was empty.');
    var bytes = _fromB64(tx64);
    if (bytes.length > MAX_TX_BYTES) throw _err('badtx', 'The swap transaction was too large to be valid.');
    try { return W().VersionedTransaction.deserialize(bytes); } catch (e) { throw _err('badtx', 'The swap transaction could not be read, so it was not signed.'); }
  }
  function inspect(vtx, order, req) {
    function bad(reason) { return { ok: false, reason: reason }; }
    var msg = vtx && vtx.message; if (!msg || !msg.staticAccountKeys || !msg.compiledInstructions) return bad('unreadable transaction');
    var keys = msg.staticAccountKeys.map(function (k) { return k.toBase58(); });
    var nReq = msg.header.numRequiredSignatures, taker = req.taker;
    if (nReq < 1 || nReq > 3) return bad('unexpected number of signers');
    var takerIdx = keys.indexOf(taker);
    if (takerIdx < 0 || takerIdx >= nReq) return bad('your wallet is not a signer');
    var payer = keys[0];
    if (payer !== taker && !(order.gasless && order.signatureFeePayer && payer === order.signatureFeePayer)) return bad('unexpected fee payer');
    var ixs = msg.compiledInstructions;
    if (!ixs.length || ixs.length > 24) return bad('unexpected number of instructions');
    var inIsSol = req.inputMint === WSOL, sysOut = ZERO, cuLimit = null, cuPrice = ZERO;
    for (var i = 0; i < ixs.length; i++) {
      var ix = ixs[i];
      if (ix.programIdIndex >= keys.length) return bad('a program was loaded from a lookup table');
      var pid = keys[ix.programIdIndex], d = ix.data, acc = ix.accountKeyIndexes;
      var A = function (n) { var k = acc[n]; return (k != null && k < keys.length) ? keys[k] : null; };
      if (!ALLOWED[pid]) return bad('unexpected program ' + SOL.short(pid));
      if (pid === P.system) {
        if (d.length < 4) return bad('unexpected system instruction');
        var t = _u32(d, 0);
        if (t === 2) {            // Transfer { lamports }
          if (d.length !== 12) return bad('unexpected system instruction');
          if (A(0) === taker) sysOut += _u64(d, 4);
        } else if (t === 0) {     // CreateAccount { lamports, space, owner }: the funder pays `lamports`
          if (d.length !== 52) return bad('unexpected system instruction');
          if (A(0) === taker) sysOut += _u64(d, 4);
        } else if (t === 3) {     // CreateAccountWithSeed { base, seed, lamports, space, owner }
          if (d.length < 44) return bad('unexpected system instruction');
          var seedLen = Number(_u64(d, 36)), lo = 44 + seedLen;
          if (seedLen > 32 || d.length !== lo + 48) return bad('unexpected system instruction');
          if (A(0) === taker) sysOut += _u64(d, lo);
        } else return bad('unexpected system instruction');
      } else if (pid === P.token || pid === P.token2022) {
        var tt = d[0];
        if (tt === 9) { if (A(1) !== taker) return bad('a token account would be closed to another address'); }
        else if (tt === 1) { if (A(2) !== taker) return bad('a token account would be created for another owner'); }
        else if (tt === 18) { if (d.length < 33 || SOL.b58.encode(d.slice(1, 33)) !== taker) return bad('a token account would be created for another owner'); }
        else if (tt !== 17 && tt !== 22) return bad('unexpected token instruction');
      } else if (pid === P.ata) {
        if (!(d.length === 0 || (d.length === 1 && (d[0] === 0 || d[0] === 1)))) return bad('unexpected account creation');
      } else if (pid === P.computeBudget) {
        if (!(d.length >= 1 && d[0] >= 1 && d[0] <= 4)) return bad('unexpected compute budget instruction');
        if (d[0] === 2) { if (d.length !== 5) return bad('unexpected compute budget instruction'); cuLimit = _u32(d, 1); }
        else if (d[0] === 3) { if (d.length !== 9) return bad('unexpected compute budget instruction'); cuPrice = _u64(d, 1); }
      }
    }
    var cap = (inIsSol ? req.amountRaw : ZERO) + RENT_UNIT * BigInt(2);
    if (sysOut > cap) return bad('moves more SOL than the swap amount');
    // priority fee = compute limit x price (micro-lamports); without a limit instruction the runtime allows up to 1.4M units
    var units = BigInt(cuLimit === null ? 1400000 : cuLimit);
    var prioLamports = (units * cuPrice + BigInt(999999)) / BigInt(1000000);
    if (payer === taker && prioLamports > PRIO_CAP) return bad('priority fee too high');
    var writable = [];
    for (var k = 0; k < keys.length; k++) {
      if (k >= nReq && msg.isAccountWritable(k) && !ALLOWED[keys[k]] && writable.indexOf(keys[k]) < 0) writable.push(keys[k]);
    }
    return { ok: true, keys: keys, nReq: nReq, feePayerIsTaker: payer === taker, writable: writable, prioLamports: prioLamports };
  }

  // ── simulation: what actually happens to the wallet's balances ──
  function _tok(acc) {
    var d = acc && acc.data, p = d && typeof d === 'object' && !Array.isArray(d) && d.parsed;
    if (!p || p.type !== 'account' || !p.info || !p.info.tokenAmount) return null;
    var amt = _u(p.info.tokenAmount.amount); if (amt === null) return null;
    return { owner: p.info.owner, mint: p.info.mint, amount: amt, delegate: p.info.delegate || null, closeAuth: p.info.closeAuthority || null };
  }
  function _customCode(err) {
    if (err && typeof err === 'object' && Array.isArray(err.InstructionError)) { var c = err.InstructionError[1]; if (c && typeof c === 'object' && c.Custom != null) return Number(c.Custom); }
    return null;
  }
  function simError(err) {
    var c = _customCode(err);
    if (c === 6001) return 'The price moved more than the slippage allows. Refresh the quote or allow more slippage.';
    return SOL.tx.friendlyError({ data: { err: err } }, { kind: 'spl' });
  }
  function outFloor(order, req) {
    var bps = Math.max(MIN_FLOOR_BPS, req.slippageBps != null ? req.slippageBps : 0);
    if (bps > 10000) bps = 10000;
    return (order.outRaw * BigInt(10000 - bps)) / BPS;
  }
  async function verify(vtx, order, req, chk) {
    var taker = req.taker;
    var addrs = [taker];
    function add(a) { if (a && addrs.indexOf(a) < 0) addrs.push(a); }
    [req.inputMint, req.outputMint].forEach(function (m) { if (m !== WSOL) { add(SOL.tx.ataAddress(taker, m, P.token)); add(SOL.tx.ataAddress(taker, m, P.token2022)); } });
    add(SOL.tx.ataAddress(taker, WSOL, P.token));
    chk.writable.forEach(add);
    if (addrs.length > MAX_ADDRS) throw _err('unsafe', 'The swap touches too many accounts to be checked, so it was not signed.');
    var pre = await SOL.rpc.getMultipleAccounts(addrs, { encoding: 'jsonParsed' });
    var sim = await SOL.rpc.simulate(_b64(vtx.serialize()), { accounts: addrs });
    if (!sim) throw _err('simfail', 'The swap could not be simulated. Try again.');
    if (sim.err) throw _err('simerr', simError(sim.err), { err: sim.err });
    var post = sim.accounts;
    if (!Array.isArray(post) || post.length !== addrs.length) throw _err('simfail', 'The swap could not be checked. Try again.');
    if (!pre[0] || !post[0] || post[0].owner !== P.system) throw _err('unsafe', 'The swap would change your wallet account, so it was not signed.');
    var dLam = BigInt(post[0].lamports) - BigInt(pre[0].lamports);
    var wsolDelta = ZERO, byMint = Object.create(null), created = 0;
    for (var i = 1; i < addrs.length; i++) {
      var ta = _tok(pre[i]), tb = _tok(post[i]);
      if (!ta && !tb) continue;
      if (!((ta && ta.owner === taker) || (tb && tb.owner === taker))) continue;
      var bad = function (m) { return _err('unsafe', 'The swap would change one of your token accounts in an unexpected way (' + m + '), so it was not signed.'); };
      if (ta && tb && (ta.owner !== tb.owner || ta.delegate !== tb.delegate || ta.closeAuth !== tb.closeAuth)) throw bad('authority');
      if (ta && !tb && ta.owner !== taker) throw bad('owner');
      var mint = (ta || tb).mint, before = ta ? ta.amount : ZERO, after = tb ? tb.amount : ZERO;
      if (ta && !tb && mint !== WSOL && ta.amount > ZERO) throw bad('closed');
      if (!ta && tb) created++;
      if (mint === WSOL) wsolDelta += (after - before); else byMint[mint] = (byMint[mint] || ZERO) + (after - before);
    }
    var E = dLam + wsolDelta;
    var inIsSol = req.inputMint === WSOL, outIsSol = req.outputMint === WSOL;
    var prio = chk.prioLamports != null ? chk.prioLamports : order.prioFeeLamports;
    if (prio > PRIO_CAP) prio = PRIO_CAP;
    var budget = (chk.feePayerIsTaker ? BASE_FEE * BigInt(chk.nReq) + prio : ZERO) + RENT_UNIT * BigInt(created) + TOL;
    var floor = outFloor(order, req);
    if (inIsSol) { if (E < -(req.amountRaw + budget)) throw _err('unsafe', 'The swap would use more SOL than the amount and fees shown, so it was not signed.'); }
    else if (outIsSol) { if (E < floor - budget) throw _err('lowout', 'The swap would return less SOL than quoted, so it was not signed. Refresh the quote and try again.'); }
    else if (E < -budget) throw _err('unsafe', 'The swap would use more SOL than the fees shown, so it was not signed.');
    if (!inIsSol) { var din = byMint[req.inputMint] || ZERO; if (din < -req.amountRaw) throw _err('unsafe', 'The swap would use more of your token than the amount shown, so it was not signed.'); }
    if (!outIsSol) { var dout = byMint[req.outputMint] || ZERO; if (dout < floor) throw _err('lowout', 'The swap would return less than quoted, so it was not signed. Refresh the quote and try again.'); }
    Object.keys(byMint).forEach(function (m) {
      if (m !== req.inputMint && m !== req.outputMint && byMint[m] < ZERO) throw _err('unsafe', 'The swap would also move another token of yours, so it was not signed.');
    });
    return { solDelta: dLam, wsolDelta: wsolDelta, simOut: outIsSol ? E : (byMint[req.outputMint] || ZERO), simIn: inIsSol ? E : (byMint[req.inputMint] || ZERO), newAccounts: created, floorRaw: floor, budgetLamports: budget, units: sim.unitsConsumed == null ? null : Number(sim.unitsConsumed) };
  }

  // prepare(req) -> { order, vtx, chk, sim, req, createdAt }. Nothing here touches a secret.
  async function prepare(req) {
    var order = await getOrder(req, true);
    if (order.buildError || !order.tx64) throw _err('nobuild', order.buildError || 'This swap could not be built right now. Try again.', { order: order });
    var vtx = decode(order.tx64);
    var chk = inspect(vtx, order, req);
    if (!chk.ok) throw _err('unsafe', 'This swap did not pass the safety check, so it was not signed.', { reason: chk.reason });
    var sim = await verify(vtx, order, req, chk);
    return { order: order, vtx: vtx, chk: chk, sim: sim, req: req, createdAt: _now() };
  }

  // ── sign + execute ──
  var NOT_SENT = { '-1': 'The quote expired before it was sent.', '-1004': 'The swap took too long to start.', '-1005': 'The swap took too long to land.', '-2003': 'The market maker’s quote expired.', '-2004': 'The market maker declined the swap because the price moved.' };
  async function _execV2(ready, raw64, ownSig, say) {
    var body = { signedTransaction: raw64, requestId: ready.order.requestId }, sawNetworkError = false;
    for (var n = 0; n < cfg.execAttempts; n++) {
      var r = null;
      try { r = await _json('POST', cfg.v2Base + '/execute', body); } catch (e) { r = null; }
      if (!r || !r.status || r.status === 429 || r.status >= 500) { sawNetworkError = true; await _sleep(cfg.execPollMs); say('confirming'); continue; }
      var j = r.json && typeof r.json === 'object' ? r.json : {};
      var sig = (typeof j.signature === 'string' && /^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(j.signature)) ? j.signature : ownSig;
      if (r.status === 200 && j.status === 'Success') {
        return { status: 'confirmed', signature: sig, inRaw: _u(j.totalInputAmount), outRaw: _u(j.totalOutputAmount) };
      }
      if (r.status >= 400 && j.status !== 'Failed') return { status: 'notsent', signature: null, message: NOT_SENT[String(j.code)] || 'The swap service refused the swap, so nothing was swapped.' };
      // status 'Failed': did it land on chain with an error, or never land?
      var st = null;
      if (sig) { try { st = (await SOL.rpc.getStatuses([sig]))[0]; } catch (e2) { st = null; } }
      if (st && !st.err && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return { status: 'confirmed', signature: sig, slot: st.slot };
      if (st && st.err) return { status: 'failed', signature: sig, err: st.err, slot: st.slot };
      return { status: 'notsent', signature: null, message: NOT_SENT[String(j.code)] || 'The swap didn’t go through, so nothing was swapped.' };
    }
    return { status: 'unknown', signature: ownSig, network: sawNetworkError };
  }
  async function execute(ready, onStatus) {
    var say = function (s) { try { if (typeof onStatus === 'function') onStatus(s); } catch (e) { /* ignore */ } };
    var order = ready.order, req = ready.req;
    if (_now() - ready.createdAt > cfg.maxAgeMs) throw _err('stale', 'The price expired. Review the swap again.');
    say('signing');
    var kp = SOL.store.keypairFor(req.taker);
    if (!kp) throw _err('locked', 'The wallet is locked. Unlock the app and try again.');
    var chk = inspect(ready.vtx, order, req);   // the very object that is signed
    if (!chk.ok) throw _err('unsafe', 'This swap did not pass the safety check, so it was not signed.');
    ready.vtx.sign([kp]);
    var raw = ready.vtx.serialize(), raw64 = _b64(raw);
    var ownSig = chk.feePayerIsTaker ? SOL.b58.encode(ready.vtx.signatures[0]) : null;
    say('sending');
    if (order.provider === 'v2') return _execV2(ready, raw64, ownSig, say);
    try { await SOL.rpc.sendRaw(raw64, { skipPreflight: false }); }
    catch (e) {
      var maybe = null;
      try { maybe = (await SOL.rpc.getStatuses([ownSig]))[0]; } catch (e2) { maybe = null; }
      if (!maybe) { e.signature = ownSig; throw e; }
    }
    say('confirming');
    var lv = order.lastValidBlockHeight === null ? Number.MAX_SAFE_INTEGER : Number(order.lastValidBlockHeight);
    var r = await SOL.tx.confirm(ownSig, lv, raw64, say);
    r.signature = ownSig;
    if (r.status === 'expired') { r.status = 'notsent'; r.message = 'The network didn’t confirm it in time, so nothing was swapped.'; }
    return r;
  }

  function friendlyError(e) {
    if (e && e.userMessage) return e.userMessage;
    var msg = String((e && e.message) || e || '');
    if (e && e.code === 'locked') return 'The wallet is locked. Unlock the app and try again.';
    if (/Failed to fetch|NetworkError|timeout|timed out|abort/i.test(msg)) return 'Couldn’t reach the network. Check your connection and try again.';
    return SOL.tx.friendlyError(e, { kind: 'spl' });
  }

  // ── mint metadata for tokens that are not in the wallet (decimals are always read from chain) ──
  var _mintCache = Object.create(null);
  async function mintInfo(mint) {
    if (!SOL.isAddress(mint)) throw _err('mint', 'That is not a valid token address.');
    if (_mintCache[mint]) return _mintCache[mint];
    var acc = await SOL.rpc.getAccountInfo(mint, { encoding: 'jsonParsed' });
    var prog = acc && acc.owner, p = acc && acc.data && acc.data.parsed;
    if (!acc || (prog !== P.token && prog !== P.token2022) || !p || p.type !== 'mint' || !p.info || typeof p.info.decimals !== 'number' || p.info.decimals < 0 || p.info.decimals > 18) throw _err('mint', 'That address is not a token.');
    var ext = {}, warnings = [];
    (Array.isArray(p.info.extensions) ? p.info.extensions : []).forEach(function (x) { if (x && typeof x.extension === 'string') ext[x.extension] = 1; });
    if (ext.nonTransferable || ext.transferHook) throw _err('mint', 'This token can’t be swapped because of its token-2022 settings.');
    if (ext.permanentDelegate) warnings.push('The token creator can move this token out of any account.');
    if (ext.transferFeeConfig) warnings.push('This token charges a fee on every transfer, so you may receive less than quoted.');
    var info = { mint: mint, decimals: p.info.decimals, program: prog, warnings: warnings, freezable: !!p.info.freezeAuthority };
    _mintCache[mint] = info;
    return info;
  }

  function configure(o) { Object.assign(cfg, o || {}); }
  function _reset() { _chain = Promise.resolve(); _lastAt = 0; Object.keys(_mintCache).forEach(function (k) { delete _mintCache[k]; }); }

  SOL.swap = {
    ALLOWED_PROGRAMS: Object.freeze(Object.keys(ALLOWED)), ROUTER_PROGRAMS: Object.freeze(ROUTERS.concat([MEMO_V1, MEMO_V2])),
    MIN_FLOOR_BPS: MIN_FLOOR_BPS, MAX_AGE_MS: function () { return cfg.maxAgeMs; }, age: function (ready) { return _now() - ready.createdAt; },
    getOrder: getOrder, quote: quote, decode: decode, inspect: inspect, verify: verify, prepare: prepare, execute: execute,
    outFloor: outFloor, simError: simError, friendlyError: friendlyError, mintInfo: mintInfo, configure: configure, _reset: _reset
  };
})();
