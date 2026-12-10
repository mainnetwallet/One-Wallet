// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: BRIDGE ENGINE (P5, LI.FI, Solana -> EVM)
// SOL.bridge (engine part): quote, build, check, sign and send a cross-chain transfer that starts on Solana. No DOM
// here (the screens are the existing Bridge page: features/bridge/bridge-flow-solana.js and bridge-flow-solana-dest.js).
//  * Provider: LI.FI `GET /quote` (fromChain = Solana 1151111081099710). For a Solana source the answer carries the
//    unsigned transaction as base64 in `transactionRequest.data`. Progress after sending comes from `GET /status`.
//  * The transaction comes from a third party, so it is never signed on trust:
//      inspect()  static checks: fee payer is the wallet, every other required signer has already signed, every
//                 program on an allow-list (system / token / ATA / compute budget / memo, Jupiter-style routers and
//                 the Mayan + Wormhole + CCTP programs), only the system / token / ATA instructions a bridge needs, SOL
//                 only moves into accounts the wallet owns (or a tip of at most 0.001 SOL), account creation and the
//                 priority fee are bounded.
//      verify()   simulates the exact bytes and compares the wallet's SOL, wSOL and token balances before / after:
//                 the input cannot drop by more than the amount, no other token may decrease, no authority / delegate
//                 change, fees + deposits bounded.
//    A route whose transaction fails the static check is dropped and the quote is asked again without that bridge
//    (`denyBridges`), up to 3 times, so an unsupported bridge never blocks the others.
//  * execute() is the only place a secret is used: SOL.store.keypairFor(taker) (null while locked -> error).
// The destination is always an EVM address the person confirmed; the answer must echo it, else it is ignored.
// Amounts are BigInt end to end. Text from the network is only returned as data, never HTML.
// Program ids: Mayan / Wormhole / CCTP ids are the constants shipped in @mayanfinance/swap-sdk 16.2.0.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || SOL.bridge) return;

  var ZERO = BigInt(0);
  var P = SOL.PROGRAMS;
  var LIFI_NATIVE_SOL = '11111111111111111111111111111111';
  var EVM_NATIVE = '0x0000000000000000000000000000000000000000';

  // Programs a bridge transaction may call at the top level. Anything else is refused (and that bridge is skipped).
  var MEMO_V2 = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
  var MEMO_V1 = 'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo';
  var ROUTERS = ['JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', 'DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH', 'T1TANpTeScyeqVzzgNViGDNrkQ6qHz9KrSBS4aNXvGT'];
  var MAYAN = [
    'FC4eXxkyrMPTjiYUpp4EAnkmwMbQyZ6NDCh1kfLn6vsf', // Mayan
    'dkpZqrxHFrhziEMQ931GLtfy11nFkCsfMftH9u6QwBU',  // MCTP
    'Gx9rivpS3YR8pBFwMuP6omYqVxunpLvLkNn7ubNyuZZ5', // Fast MCTP
    'BLZRi6frs4X4DNLw56V4EXai1b6QVESN1BhHBTYM9VcY', // Swift
    'mayan34VedncxdK2XobtvWFDXQASUTBXhUVzt2kKgny',  // Swift v2
    '5VtQHnhs2pfVEr68qQsbTRwKh4JV5GTu9mBHgHFxpHeQ', // fee manager
    'worm2ZoG2kUd4vFXhvjh93UUH596ayRfgQ2MgjNMTth',  // Wormhole core
    'EtZMZM22ViKMo4r5y4Anovs3wKQ2owUmDpjygnMMcdEX', // Wormhole post-message shim
    'CCTPmbSD7gX1bxKPAmg77w8oFzNFpaQiQUWD43TKaecd', // CCTP message transmitter
    'CCTPiPYPc6AsJuwueEnWgSgucamXDZwBd53dQ11YiKX3', // CCTP token messenger minter
    'CCTPV2Sm4AdWt5296sk4P66VBZ7bEhcARwFaaS9YPbeC', // CCTP v2 message transmitter
    'CCTPV2vPZJS2u2BBsUoscuikbYjnpFmbFsvVuJdgUMQe', // CCTP v2 token messenger minter
    'B96dV3Luxzo6SokJx3xt8i5y8Mb7HRR6Eec8hCjJDT69', // Mayan SPL utils
    'GFRP4yXUjvcQemf2zRJN8w9sPNaDk5PyBUQdPHD1AzLp', // Mayan MPS
    'DwMLtdtJqJQkHzNcrdTBuWHJByJfgpKBnvFvzyKdy3cU', // payload writer
    'D8C8iW6zmoKg5TRr8nQ7h14TMWqQX8FiBdj2ju5MF3wa'  // CPI proxy
  ];
  var ALLOWED = Object.create(null);
  [P.system, P.token, P.token2022, P.ata, P.computeBudget, MEMO_V1, MEMO_V2].concat(ROUTERS, MAYAN).forEach(function (a) { ALLOWED[a] = 1; });

  var BASE_FEE = BigInt(5000);
  var PRIO_CAP = BigInt(10000000);        // 0.01 SOL of priority fee at most
  var RENT_UNIT = BigInt(2500000);        // per token account the transaction creates for the wallet (0.0025 SOL)
  var EXTRA_CAP = BigInt(15000000);       // fees + refundable deposits the bridge may take on top of the amount (0.015 SOL)
  var ACCT_RENT_CAP = BigInt(10000000);   // one non-token account the wallet funds (message / state account) (0.01 SOL)
  var TIP_ALLOW = BigInt(1000000);        // a transfer to an account that is not the wallet's, at most 0.001 SOL (tips)
  var TOL = BigInt(200000);
  var MAX_TX_BYTES = 1232;
  var MAX_ADDRS = 60;
  var MAX_IXS = 30;
  var MAX_DENY = 3;
  var LIFI_SCAN = 'https://scan.li.fi/';

  // ── destination chains (EVM) and their default tokens. Decimals are a cross-check of the answer, never the source.
  // Every address here must pass ethers.getAddress (the selftest checks it); a token whose address could not be
  // verified is left out and can be pasted on the screen instead (checked by LI.FI /token). ──
  var CHAINS = [
    { id: 1, name: 'Ethereum', emoji: '⟠', color: '#627eea', explorerTx: 'https://etherscan.io/tx/', tokens: [
      { symbol: 'ETH', name: 'Ether', native: true, decimals: 18 },
      { symbol: 'USDC', name: 'USD Coin', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 },
      { symbol: 'USDT', name: 'Tether USD', address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6 }] },
    { id: 8453, name: 'Base', emoji: '🔵', color: '#0052ff', explorerTx: 'https://basescan.org/tx/', tokens: [
      { symbol: 'ETH', name: 'Ether', native: true, decimals: 18 },
      { symbol: 'USDC', name: 'USD Coin', address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 }] },
    { id: 42161, name: 'Arbitrum', emoji: '🔷', color: '#28a0f0', explorerTx: 'https://arbiscan.io/tx/', tokens: [
      { symbol: 'ETH', name: 'Ether', native: true, decimals: 18 },
      { symbol: 'USDC', name: 'USD Coin', address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6 }] },
    { id: 10, name: 'Optimism', emoji: '🔴', color: '#ff0420', explorerTx: 'https://optimistic.etherscan.io/tx/', tokens: [
      { symbol: 'ETH', name: 'Ether', native: true, decimals: 18 },
      { symbol: 'USDC', name: 'USD Coin', address: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', decimals: 6 },
      { symbol: 'USDT', name: 'Tether USD', address: '0x94b008aA00579c1307B0EF2c499aD98a8ce58e58', decimals: 6 }] },
    { id: 137, name: 'Polygon', emoji: '🟣', color: '#8247e5', explorerTx: 'https://polygonscan.com/tx/', tokens: [
      { symbol: 'POL', name: 'POL', native: true, decimals: 18 },
      { symbol: 'USDC', name: 'USD Coin', address: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', decimals: 6 },
      { symbol: 'USDT', name: 'Tether USD', address: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', decimals: 6 }] },
    { id: 56, name: 'BNB Chain', emoji: '🟡', color: '#f0b90b', explorerTx: 'https://bscscan.com/tx/', tokens: [
      { symbol: 'BNB', name: 'BNB', native: true, decimals: 18 },
      { symbol: 'USDC', name: 'USD Coin', address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18 },
      { symbol: 'USDT', name: 'Tether USD', address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18 }] },
    { id: 43114, name: 'Avalanche', emoji: '🔺', color: '#e84142', explorerTx: 'https://snowtrace.io/tx/', tokens: [
      { symbol: 'AVAX', name: 'Avalanche', native: true, decimals: 18 },
      { symbol: 'USDC', name: 'USD Coin', address: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', decimals: 6 },
      { symbol: 'USDT', name: 'Tether USD', address: '0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7', decimals: 6 }] }
  ];

  var cfg = {
    base: 'https://li.quest/v1', timeoutMs: 15000, minGapMs: 700, maxAgeMs: 20000, integrator: null,
    http: null, sleep: null, now: null   // test hooks
  };

  function _now() { return cfg.now ? cfg.now() : Date.now(); }
  function _sleep(ms) { return cfg.sleep ? cfg.sleep(ms) : new Promise(function (r) { setTimeout(r, ms); }); }
  function _err(code, userMessage, extra) { var e = new Error(userMessage || code); e.code = code; e.userMessage = userMessage || null; if (extra) Object.keys(extra).forEach(function (k) { e[k] = extra[k]; }); return e; }
  function W() { return window.solanaWeb3; }
  function _u(v) {
    if (typeof v === 'number') { if (!isFinite(v) || v < 0 || Math.floor(v) !== v || v > 9007199254740991) return null; return BigInt(v); }
    if (typeof v === 'string' && /^\d{1,40}$/.test(v)) return BigInt(v);
    return null;
  }
  function _b64(u8) { var s = ''; for (var i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
  function _fromB64(str) { var bin = atob(str), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  function _u32(d, o) { return (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16)) + d[o + 3] * 16777216; }
  function _u64(d, o) { var v = ZERO; for (var i = 7; i >= 0; i--) v = (v << BigInt(8)) | BigInt(d[o + i]); return v; }
  function _qs(o) { return Object.keys(o).filter(function (k) { return o[k] != null; }).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(o[k]); }).join('&'); }
  function _clean(s, n) { return SOL.tokens && SOL.tokens.cleanText ? SOL.tokens.cleanText(s, n) : String(s || '').slice(0, n || 20); }
  function _num(v) { var n = typeof v === 'string' ? parseFloat(v) : v; return (typeof n === 'number' && isFinite(n) && n >= 0) ? n : null; }
  function apiKey() {
    var k = null;
    try { k = localStorage.getItem('one_sol_lifi_key'); } catch (e) { k = null; }
    return (typeof k === 'string' && /^[A-Za-z0-9._-]{8,120}$/.test(k)) ? k : null;
  }
  function integrator() {
    var v = cfg.integrator;
    if (v == null) { try { v = (typeof window.getActiveIntegrator === 'function') ? window.getActiveIntegrator() : null; } catch (e) { v = null; } }
    return (typeof v === 'string' && /^[A-Za-z0-9._-]{1,40}$/.test(v)) ? v : 'OneWallet';
  }

  // ── addresses ──
  // A valid, non-zero EVM address in checksum form, or null. A wrong mixed-case checksum is refused.
  function evmAddress(a) {
    if (typeof a !== 'string') return null;
    a = a.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return null;
    var c;
    try { c = window.ethers.getAddress(a); } catch (e) { return null; }
    if (/^0x0{40}$/i.test(c)) return null;
    return c;
  }
  function chainById(id) { id = Number(id); for (var i = 0; i < CHAINS.length; i++) if (CHAINS[i].id === id) return CHAINS[i]; return null; }

  // ── HTTP (native bridge first, plain fetch otherwise) ──
  async function _http(method, url) {
    if (cfg.http) return cfg.http(method, url);
    var headers = { Accept: 'application/json' }, key = apiKey();
    if (key) headers['x-lifi-api-key'] = key;
    var bridge = window.OneBridge;
    if (bridge && typeof window.nxFetch === 'function' && typeof bridge.httpGet === 'function') {
      try { var r1 = await window.nxFetch(url, { headers: headers, ms: cfg.timeoutMs }); return { status: r1.status, text: await r1.text() }; } catch (e) { /* fall through to fetch */ }
    }
    var ctl = (typeof AbortController === 'function') ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, cfg.timeoutMs) : null;
    try {
      var res = await fetch(url, { method: method, headers: headers, signal: ctl ? ctl.signal : undefined });
      return { status: res.status, text: await res.text() };
    } finally { if (timer) clearTimeout(timer); }
  }
  async function _json(url) {
    var r = await _http('GET', url), j = null;
    if (r && r.json !== undefined) j = r.json;
    else { try { j = JSON.parse(r.text); } catch (e) { j = null; } }
    return { status: r.status, json: j };
  }
  var _chain = Promise.resolve(), _lastAt = 0;
  function _gate() {
    var p = _chain.then(async function () {
      var w = _lastAt + cfg.minGapMs - _now();
      if (w > 0) await _sleep(w);
      _lastAt = _now();
    });
    _chain = p.catch(function () { /* keep the chain alive */ });
    return p;
  }
  function _httpError(status, j) {
    var t = j && typeof j === 'object' ? String(j.message || j.error || '') : '';
    if (!status || status === 429 || status >= 500) return _err('busy', 'The bridge service is busy. Try again in a moment.');
    if (/no available quotes|no route|no routes|not.*(supported|available)|insufficient liquidity|liquidity/i.test(t)) return _err('noroute', 'No bridge route found for this token and amount. Try a different amount or token.');
    if (/amount.*(low|small|minimum|less)|too low|too small|minimum/i.test(t)) return _err('amount', 'This amount is too small to bridge. Try a larger amount.');
    if (/too high|too large|maximum|exceed/i.test(t)) return _err('amount', 'This amount is too large for the available routes. Try a smaller amount.');
    return _err('rejected', 'The bridge service couldn’t price this transfer.');
  }

  // ── request check ──
  // req: { fromToken: 'native' | <mint>, amountRaw (BigInt), toChainId, toToken: 'native' | <0x address>, toAddress (0x), taker (Solana address), slippageBps|null, toDecimalsHint? }
  function _checkReq(req, needTaker) {
    if (!req || typeof req !== 'object') throw _err('pair', 'Choose what to bridge.');
    if (req.fromToken !== 'native' && !SOL.isAddress(req.fromToken)) throw _err('pair', 'Choose the token to bridge.');
    if (typeof req.amountRaw !== 'bigint' || req.amountRaw <= ZERO) throw _err('amount', 'Enter an amount.');
    var ch = chainById(req.toChainId); if (!ch && !(Number.isSafeInteger(req.toChainId) && req.toChainId > 0 && req.toChainId !== SOL.CHAIN_ID)) throw _err('pair', 'Choose where to send it.');
    if (req.toToken !== 'native' && !evmAddress(req.toToken)) throw _err('pair', 'Choose the token to receive.');
    if (!evmAddress(req.toAddress)) throw _err('dest', 'Enter a valid Ethereum-style address (0x…) to receive on.');
    if (req.slippageBps != null && !(req.slippageBps >= 0 && req.slippageBps <= 5000 && Math.floor(req.slippageBps) === req.slippageBps)) throw _err('slippage', 'Slippage must be between 0% and 50%.');
    if (needTaker && !SOL.isAddress(req.taker)) throw _err('taker', 'Choose a Solana wallet.');
  }
  function _sameEvm(a, b) { return typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase(); }

  // ── normalising an answer (LI.FI /quote) ──
  function _norm(j, req) {
    var bad = function () { return _err('badreply', 'The bridge service sent an unreadable answer.'); };
    if (!j || typeof j !== 'object') throw bad();
    var a = j.action, e = j.estimate, tr = j.transactionRequest;
    if (!a || typeof a !== 'object' || !e || typeof e !== 'object' || !tr || typeof tr !== 'object') throw bad();
    var inRaw = _u(a.fromAmount), outRaw = _u(e.toAmount), minOut = _u(e.toAmountMin);
    if (inRaw === null || outRaw === null) throw bad();
    var fromTok = a.fromToken, toTok = a.toToken;
    if (!fromTok || !toTok || typeof fromTok !== 'object' || typeof toTok !== 'object') throw bad();
    var wantFrom = req.fromToken === 'native' ? LIFI_NATIVE_SOL : req.fromToken;
    var wantTo = req.toToken === 'native' ? EVM_NATIVE : req.toToken;
    var mismatch = function () { return _err('mismatch', 'The bridge service returned a different transfer than the one requested, so it was ignored.'); };
    if (Number(a.fromChainId) !== SOL.CHAIN_ID || Number(a.toChainId) !== Number(req.toChainId)) throw mismatch();
    if (fromTok.address !== wantFrom || !_sameEvm(toTok.address, wantTo)) throw mismatch();
    if (inRaw !== req.amountRaw) throw mismatch();
    if (a.fromAddress !== req.taker) throw mismatch();
    if (!_sameEvm(a.toAddress, req.toAddress)) throw mismatch();   // the money goes to the address the person confirmed, nowhere else
    if (outRaw === ZERO) throw _err('noroute', 'No bridge route found for this token and amount. Try a different amount or token.');
    if (minOut === null) minOut = outRaw;
    if (minOut > outRaw) throw _err('mismatch', 'The bridge service returned inconsistent amounts, so it was ignored.');
    var dec = toTok.decimals;
    if (!(typeof dec === 'number' && Math.floor(dec) === dec && dec >= 0 && dec <= 36)) throw bad();
    if (req.toDecimalsHint != null && req.toDecimalsHint !== dec) throw _err('mismatch', 'The receiving token doesn’t match what was expected, so it was ignored.');
    var data = tr.data;
    if (typeof data !== 'string' || !data || data.length > 1800 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw _err('badreply', 'The bridge service sent a transaction that can’t be used.');
    var steps = [];
    (Array.isArray(j.includedSteps) ? j.includedSteps : []).forEach(function (s) {
      var n = s && s.toolDetails && _clean(s.toolDetails.name, 20);
      if (n && steps.indexOf(n) < 0 && steps.length < 3) steps.push(n);
    });
    var costUsd = function (list) { var t = 0, any = false; (Array.isArray(list) ? list : []).forEach(function (c) { var n = c && _num(c.amountUSD); if (n !== null) { t += n; any = true; } }); return any ? t : null; };
    var dur = _num(e.executionDuration);
    var slip = _num(a.slippage);
    return {
      provider: 'lifi', id: typeof j.id === 'string' ? j.id.slice(0, 80) : null,
      tool: typeof j.tool === 'string' && /^[A-Za-z0-9._-]{1,40}$/.test(j.tool) ? j.tool : null,
      toolName: _clean((j.toolDetails && j.toolDetails.name) || j.tool, 20) || 'Bridge', steps: steps,
      fromChainId: SOL.CHAIN_ID, toChainId: Number(req.toChainId), fromToken: req.fromToken, toToken: req.toToken, toAddress: req.toAddress,
      inRaw: inRaw, outRaw: outRaw, minOutRaw: minOut, toDecimals: dec, toSymbol: _clean(toTok.symbol, 12) || '?', toName: _clean(toTok.name, 30) || '',
      executionSec: dur !== null ? Math.min(Math.round(dur), 86400) : null,
      feeUsd: costUsd(e.feeCosts), gasUsd: costUsd(e.gasCosts), inUsd: _num(e.fromAmountUSD), outUsd: _num(e.toAmountUSD),
      slippage: slip !== null && slip <= 1 ? slip : null, tx64: data
    };
  }

  // ── transaction: decode + static check ──
  function decode(tx64) {
    if (typeof tx64 !== 'string' || !tx64) throw _err('badtx', 'The bridge transaction was empty.');
    var bytes = _fromB64(tx64);
    if (bytes.length > MAX_TX_BYTES) throw _err('badtx', 'The bridge transaction was too large to be valid.');
    try { return W().VersionedTransaction.deserialize(bytes); } catch (e) { throw _err('badtx', 'The bridge transaction could not be read, so it was not signed.'); }
  }
  function _signed(sig) { if (!sig) return false; for (var i = 0; i < sig.length; i++) if (sig[i] !== 0) return true; return false; }
  function _ataSet(taker, mints) {
    var out = Object.create(null);
    mints.forEach(function (m) { [P.token, P.token2022].forEach(function (pr) { out[SOL.tx.ataAddress(taker, m, pr)] = 1; }); });
    return out;
  }
  function inspect(vtx, req) {
    function bad(reason) { return { ok: false, reason: reason }; }
    var msg = vtx && vtx.message; if (!msg || !msg.staticAccountKeys || !msg.compiledInstructions) return bad('unreadable transaction');
    var keys = msg.staticAccountKeys.map(function (k) { return k.toBase58(); });
    var nReq = msg.header.numRequiredSignatures, taker = req.taker;
    if (nReq < 1 || nReq > 3) return bad('unexpected number of signers');
    var takerIdx = keys.indexOf(taker);
    if (takerIdx < 0 || takerIdx >= nReq) return bad('your wallet is not a signer');
    if (keys[0] !== taker) return bad('unexpected fee payer');
    for (var s = 0; s < nReq; s++) if (s !== takerIdx && !_signed(vtx.signatures && vtx.signatures[s])) return bad('a required signature is missing');
    var ixs = msg.compiledInstructions;
    if (!ixs.length || ixs.length > MAX_IXS) return bad('unexpected number of instructions');
    var inIsSol = req.fromToken === 'native' || req.fromToken === SOL.MINTS.wsol;
    var mine = _ataSet(taker, [SOL.MINTS.wsol].concat(req.fromToken === 'native' ? [] : [req.fromToken]));
    var cuLimit = null, cuPrice = ZERO, sysOut = ZERO;
    var A = function (ix, n) { var k = ix.accountKeyIndexes[n]; return (k != null && k < keys.length) ? keys[k] : null; };
    // pass 1: programs, token / ATA / compute budget instructions; collect accounts the wallet owns
    for (var i = 0; i < ixs.length; i++) {
      var ix = ixs[i];
      if (ix.programIdIndex >= keys.length) return bad('a program was loaded from a lookup table');
      var pid = keys[ix.programIdIndex], d = ix.data;
      if (!ALLOWED[pid]) return bad('unexpected program ' + SOL.short(pid));
      if (pid === P.system) {
        if (d.length < 4) return bad('unexpected system instruction');
        var t = _u32(d, 0);
        if (t !== 2 && t !== 0 && t !== 3) return bad('unexpected system instruction');
      } else if (pid === P.token || pid === P.token2022) {
        var tt = d[0];
        if (tt === 9) { if (A(ix, 1) !== taker) return bad('a token account would be closed to another address'); }
        else if (tt === 1) { if (A(ix, 2) !== taker) return bad('a token account would be created for another owner'); if (A(ix, 0)) mine[A(ix, 0)] = 1; }
        else if (tt === 18) {
          if (d.length < 33 || SOL.b58.encode(d.slice(1, 33)) !== taker) return bad('a token account would be created for another owner');
          if (A(ix, 0)) mine[A(ix, 0)] = 1;
        } else if (tt !== 17 && tt !== 22) return bad('unexpected token instruction');
      } else if (pid === P.ata) {
        if (!(d.length === 0 || (d.length === 1 && (d[0] === 0 || d[0] === 1)))) return bad('unexpected account creation');
      } else if (pid === P.computeBudget) {
        if (!(d.length >= 1 && d[0] >= 1 && d[0] <= 4)) return bad('unexpected compute budget instruction');
        if (d[0] === 2) { if (d.length !== 5) return bad('unexpected compute budget instruction'); cuLimit = _u32(d, 1); }
        else if (d[0] === 3) { if (d.length !== 9) return bad('unexpected compute budget instruction'); cuPrice = _u64(d, 1); }
      }
    }
    // pass 2: SOL the wallet funds. Transfers may only go to accounts the wallet owns (a tip up to 0.001 SOL is allowed).
    var amountIfSol = inIsSol ? req.amountRaw : ZERO;
    for (var j = 0; j < ixs.length; j++) {
      var x = ixs[j], pj = keys[x.programIdIndex], dd = x.data;
      if (pj !== P.system) continue;
      var ty = _u32(dd, 0);
      if (ty === 2) {                       // Transfer { lamports }
        if (dd.length !== 12) return bad('unexpected system instruction');
        if (A(x, 0) !== taker) continue;
        var amt = _u64(dd, 4);
        if (!mine[A(x, 1)] && amt > TIP_ALLOW) return bad('SOL would be sent to an account that is not yours');
        sysOut += amt;
      } else if (ty === 0) {                // CreateAccount { lamports, space, owner }
        if (dd.length !== 52) return bad('unexpected system instruction');
        if (A(x, 0) !== taker) continue;
        var l0 = _u64(dd, 4), o0 = SOL.b58.encode(dd.slice(20, 52));
        var isTok0 = o0 === P.token || o0 === P.token2022;
        if (l0 > (isTok0 ? amountIfSol + RENT_UNIT : ACCT_RENT_CAP)) return bad('an account would be funded with too much SOL');
        sysOut += l0;
      } else {                              // CreateAccountWithSeed { base, seed, lamports, space, owner }
        if (dd.length < 44) return bad('unexpected system instruction');
        var seedLen = Number(_u64(dd, 36)), lo = 44 + seedLen;
        if (seedLen > 32 || dd.length !== lo + 48) return bad('unexpected system instruction');
        if (A(x, 0) !== taker) continue;
        var l3 = _u64(dd, lo), o3 = SOL.b58.encode(dd.slice(lo + 16, lo + 48));
        var isTok3 = o3 === P.token || o3 === P.token2022;
        if (l3 > (isTok3 ? amountIfSol + RENT_UNIT : ACCT_RENT_CAP)) return bad('an account would be funded with too much SOL');
        sysOut += l3;
      }
    }
    if (sysOut > amountIfSol + EXTRA_CAP) return bad('moves more SOL than the bridge amount');
    var units = BigInt(cuLimit === null ? 1400000 : cuLimit);
    var prioLamports = (units * cuPrice + BigInt(999999)) / BigInt(1000000);
    if (prioLamports > PRIO_CAP) return bad('priority fee too high');
    var writable = [];
    for (var k = 0; k < keys.length; k++) {
      if (k >= nReq && msg.isAccountWritable(k) && !ALLOWED[keys[k]] && writable.indexOf(keys[k]) < 0) writable.push(keys[k]);
    }
    return { ok: true, keys: keys, nReq: nReq, writable: writable, prioLamports: prioLamports, usesLookupTables: !!(msg.addressTableLookups && msg.addressTableLookups.length) };
  }

  // ── simulation: what actually happens to the wallet's balances ──
  function _tok(acc) {
    var d = acc && acc.data, p = d && typeof d === 'object' && !Array.isArray(d) && d.parsed;
    if (!p || p.type !== 'account' || !p.info || !p.info.tokenAmount) return null;
    var amt = _u(p.info.tokenAmount.amount); if (amt === null) return null;
    return { owner: p.info.owner, mint: p.info.mint, amount: amt, delegate: p.info.delegate || null, closeAuth: p.info.closeAuthority || null };
  }
  function simError(err) { return SOL.tx.friendlyError({ data: { err: err } }, { kind: 'spl' }); }
  async function verify(vtx, req, chk) {
    var taker = req.taker, WSOL = SOL.MINTS.wsol;
    var addrs = [taker];
    function add(a) { if (a && addrs.indexOf(a) < 0) addrs.push(a); }
    if (req.fromToken !== 'native' && req.fromToken !== WSOL) { add(SOL.tx.ataAddress(taker, req.fromToken, P.token)); add(SOL.tx.ataAddress(taker, req.fromToken, P.token2022)); }
    add(SOL.tx.ataAddress(taker, WSOL, P.token));
    chk.writable.forEach(add);
    if (addrs.length > MAX_ADDRS) throw _err('unsafe', 'The transfer touches too many accounts to be checked, so it was not signed.');
    var pre = await SOL.rpc.getMultipleAccounts(addrs, { encoding: 'jsonParsed' });
    var sim = await SOL.rpc.simulate(_b64(vtx.serialize()), { accounts: addrs });
    if (!sim) throw _err('simfail', 'The transfer could not be simulated. Try again.');
    if (sim.err) throw _err('simerr', simError(sim.err), { err: sim.err });
    var post = sim.accounts;
    if (!Array.isArray(post) || post.length !== addrs.length) throw _err('simfail', 'The transfer could not be checked. Try again.');
    if (!pre[0] || !post[0] || post[0].owner !== P.system) throw _err('unsafe', 'The transfer would change your wallet account, so it was not signed.');
    var dLam = BigInt(post[0].lamports) - BigInt(pre[0].lamports);
    var wsolDelta = ZERO, byMint = Object.create(null), created = 0;
    for (var i = 1; i < addrs.length; i++) {
      var ta = _tok(pre[i]), tb = _tok(post[i]);
      if (!ta && !tb) continue;
      if (!((ta && ta.owner === taker) || (tb && tb.owner === taker))) continue;
      var bad = function (m) { return _err('unsafe', 'The transfer would change one of your token accounts in an unexpected way (' + m + '), so it was not signed.'); };
      if (ta && tb && (ta.owner !== tb.owner || ta.delegate !== tb.delegate || ta.closeAuth !== tb.closeAuth)) throw bad('authority');
      if (ta && !tb && ta.owner !== taker) throw bad('owner');
      var mint = (ta || tb).mint, before = ta ? ta.amount : ZERO, after = tb ? tb.amount : ZERO;
      if (ta && !tb && mint !== WSOL && ta.amount > ZERO) throw bad('closed');
      if (!ta && tb) created++;
      if (mint === WSOL) wsolDelta += (after - before); else byMint[mint] = (byMint[mint] || ZERO) + (after - before);
    }
    var E = dLam + wsolDelta;                                  // net change of the wallet's SOL (wSOL counts as SOL)
    var inIsSol = req.fromToken === 'native' || req.fromToken === WSOL;
    var prio = chk.prioLamports > PRIO_CAP ? PRIO_CAP : chk.prioLamports;
    var feeBudget = BASE_FEE * BigInt(chk.nReq) + prio + RENT_UNIT * BigInt(created) + EXTRA_CAP + TOL;
    if (inIsSol) { if (E < -(req.amountRaw + feeBudget)) throw _err('unsafe', 'The transfer would use more SOL than the amount and fees shown, so it was not signed.'); }
    else if (E < -feeBudget) throw _err('unsafe', 'The transfer would use more SOL than the fees shown, so it was not signed.');
    if (!inIsSol) { var din = byMint[req.fromToken] || ZERO; if (din < -req.amountRaw) throw _err('unsafe', 'The transfer would use more of your token than the amount shown, so it was not signed.'); }
    Object.keys(byMint).forEach(function (m) {
      if (m !== req.fromToken && byMint[m] < ZERO) throw _err('unsafe', 'The transfer would also move another token of yours, so it was not signed.');
    });
    var spent = inIsSol ? -E : (byMint[req.fromToken] ? -byMint[req.fromToken] : ZERO);
    var extraLamports = inIsSol ? (-E > req.amountRaw ? -E - req.amountRaw : ZERO) : (-E > ZERO ? -E : ZERO);
    return { solDelta: dLam, wsolDelta: wsolDelta, spentRaw: spent < ZERO ? ZERO : spent, extraLamports: extraLamports, newAccounts: created, budgetLamports: feeBudget, units: sim.unitsConsumed == null ? null : Number(sim.unitsConsumed) };
  }

  // ── quote (+ static check, dropping bridges whose transaction is not supported) ──
  async function _fetchQuote(req, deny) {
    await _gate();
    var q = {
      fromChain: SOL.CHAIN_ID, toChain: req.toChainId, fromToken: req.fromToken === 'native' ? LIFI_NATIVE_SOL : req.fromToken,
      toToken: req.toToken === 'native' ? EVM_NATIVE : req.toToken, fromAmount: req.amountRaw.toString(), fromAddress: req.taker, toAddress: req.toAddress,
      integrator: integrator(), order: 'RECOMMENDED'
    };
    if (req.slippageBps != null) q.slippage = (req.slippageBps / 10000).toString();
    if (deny.length) q.denyBridges = deny.join(',');
    var r;
    try { r = await _json(cfg.base + '/quote?' + _qs(q)); } catch (e) { throw _err('network', 'Couldn’t reach the bridge service. Check your connection and try again.'); }
    if (r.status >= 400 || !r.json) throw _httpError(r.status, r.json);
    return _norm(r.json, req);
  }
  async function _build(req) {
    _checkReq(req, true);
    var deny = [], firstReason = null;
    for (var n = 0; n <= MAX_DENY; n++) {
      var q = await _fetchQuote(req, deny);
      var vtx = decode(q.tx64), chk = inspect(vtx, req);
      if (chk.ok) { q.denied = deny.slice(); return { quote: q, vtx: vtx, chk: chk }; }
      if (firstReason === null) firstReason = chk.reason;
      if (!q.tool || deny.indexOf(q.tool) >= 0 || n === MAX_DENY) break;
      deny.push(q.tool);
    }
    throw _err('unsafe', 'No route passed the safety check, so nothing was signed. Try a different token or amount.', { reason: firstReason });
  }
  async function quote(req) { var b = await _build(req); var q = b.quote; q.tx64 = null; return q; }

  // prepare(req) -> { quote, vtx, chk, sim, req, createdAt }. Asks for a fresh transaction, checks and simulates it.
  // Nothing here touches a secret.
  async function prepare(req) {
    var b = await _build(req);
    var sim = await verify(b.vtx, req, b.chk);
    return { quote: b.quote, vtx: b.vtx, chk: b.chk, sim: sim, req: req, createdAt: _now() };
  }

  // ── sign + send ──
  async function execute(ready, onStatus) {
    var say = function (s) { try { if (typeof onStatus === 'function') onStatus(s); } catch (e) { /* ignore */ } };
    var req = ready.req;
    if (_now() - ready.createdAt > cfg.maxAgeMs) throw _err('stale', 'The quote expired. Review the transfer again.');
    say('signing');
    var kp = SOL.store.keypairFor(req.taker);
    if (!kp) throw _err('locked', 'The wallet is locked. Unlock the app and try again.');
    var chk = inspect(ready.vtx, req);   // the very object that is signed
    if (!chk.ok) throw _err('unsafe', 'This transfer did not pass the safety check, so it was not signed.');
    ready.vtx.sign([kp]);
    var raw64 = _b64(ready.vtx.serialize()), ownSig = SOL.b58.encode(ready.vtx.signatures[0]);
    say('sending');
    try { await SOL.rpc.sendRaw(raw64, { skipPreflight: false }); }
    catch (e) {
      var maybe = null;
      try { maybe = (await SOL.rpc.getStatuses([ownSig]))[0]; } catch (e2) { maybe = null; }
      if (!maybe) { e.signature = ownSig; throw e; }
    }
    say('confirming');
    var r = await SOL.tx.confirm(ownSig, Number.MAX_SAFE_INTEGER, raw64, say);
    r.signature = ownSig;
    if (r.status === 'expired') { r.status = 'notsent'; r.message = 'The network didn’t confirm it in time, so nothing was sent.'; }
    return r;
  }

  // ── progress after the Solana transaction landed ──
  // status(signature, { tool, toChainId }) -> { state: 'pending'|'done'|'partial'|'refunded'|'failed'|'notfound', recvHash, recvRaw, scanUrl }
  async function status(sig, ctx) {
    if (typeof sig !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(sig)) throw _err('badsig', 'That is not a transaction signature.');
    var q = { txHash: sig, fromChain: SOL.CHAIN_ID, toChain: ctx && ctx.toChainId ? ctx.toChainId : null, bridge: ctx && ctx.tool && /^[A-Za-z0-9._-]{1,40}$/.test(ctx.tool) ? ctx.tool : null };
    var r;
    try { r = await _json(cfg.base + '/status?' + _qs(q)); } catch (e) { throw _err('network', 'Couldn’t reach the bridge service.'); }
    if (r.status === 404 || (r.json && String(r.json.status || '').toUpperCase() === 'NOT_FOUND')) return { state: 'notfound', recvHash: null, recvRaw: null, scanUrl: null };
    if (r.status >= 400 || !r.json || typeof r.json !== 'object') throw _httpError(r.status, r.json);
    var j = r.json, st = String(j.status || '').toUpperCase(), sub = String(j.substatus || '').toUpperCase(), state;
    if (st === 'DONE') state = sub === 'PARTIAL' ? 'partial' : (sub === 'REFUNDED' ? 'refunded' : 'done');
    else if (st === 'FAILED') state = 'failed';
    else if (st === 'PENDING') state = 'pending';
    else state = 'notfound';
    var rc = j.receiving && typeof j.receiving === 'object' ? j.receiving : {};
    var recvHash = (typeof rc.txHash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(rc.txHash)) ? rc.txHash : null;
    var scan = (typeof j.lifiExplorerLink === 'string' && j.lifiExplorerLink.indexOf(LIFI_SCAN) === 0 && j.lifiExplorerLink.length < 300 && !/[\s"'<>]/.test(j.lifiExplorerLink)) ? j.lifiExplorerLink : null;
    return { state: state, recvHash: recvHash, recvRaw: _u(rc.amount), scanUrl: scan };
  }

  // Facts about a token the person pasted on the destination chain (decimals and symbol come from LI.FI, not from us).
  async function tokenInfo(chainId, address) {
    var ch = chainById(chainId);
    if (!ch) throw _err('pair', 'Choose where to send it.');
    var a = evmAddress(address);
    if (!a) throw _err('mint', 'That is not a valid token address (0x…).');
    await _gate();
    var r;
    try { r = await _json(cfg.base + '/token?' + _qs({ chain: chainId, token: a })); } catch (e) { throw _err('network', 'Couldn’t reach the bridge service. Check your connection and try again.'); }
    if (r.status >= 400 || !r.json || typeof r.json !== 'object') throw _err('mint', 'That token isn’t available for bridging.');
    var j = r.json;
    if (!_sameEvm(j.address, a) || Number(j.chainId) !== ch.id || !(typeof j.decimals === 'number' && Math.floor(j.decimals) === j.decimals && j.decimals >= 0 && j.decimals <= 36)) throw _err('mint', 'That token isn’t available for bridging.');
    return { chainId: ch.id, address: a, symbol: _clean(j.symbol, 12) || '?', name: _clean(j.name, 30) || '', decimals: j.decimals };
  }

  function friendlyError(e) {
    if (e && e.userMessage) return e.userMessage;
    var msg = String((e && e.message) || e || '');
    if (e && e.code === 'locked') return 'The wallet is locked. Unlock the app and try again.';
    if (/Failed to fetch|NetworkError|timeout|timed out|abort/i.test(msg)) return 'Couldn’t reach the network. Check your connection and try again.';
    return SOL.tx.friendlyError(e, { kind: 'spl' });
  }

  function configure(o) { Object.assign(cfg, o || {}); }
  function _reset() { _chain = Promise.resolve(); _lastAt = 0; }

  SOL.bridge = {
    CHAINS: CHAINS, chainById: chainById, evmAddress: evmAddress, ALLOWED_PROGRAMS: Object.freeze(Object.keys(ALLOWED)), MAYAN_PROGRAMS: Object.freeze(MAYAN.slice()),
    EXTRA_CAP: EXTRA_CAP, MAX_AGE_MS: function () { return cfg.maxAgeMs; }, age: function (ready) { return _now() - ready.createdAt; },
    quote: quote, decode: decode, inspect: inspect, verify: verify, prepare: prepare, execute: execute, status: status, tokenInfo: tokenInfo, simError: simError,
    friendlyError: friendlyError, configure: configure, _reset: _reset
  };
})();
