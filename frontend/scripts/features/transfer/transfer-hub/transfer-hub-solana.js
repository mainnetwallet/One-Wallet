
// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA IN THE EXISTING TRANSFER HUB TOOLS (window.ThSol)
// Transfer Hub decision per tool (docs/solana.md, "Transfer Hub"):
//   supported  Balance Check          Solana is one more row in its own network picker (thRenderChainList, section
//                                     'balanceCheck' only); addresses / secret keys -> SOL or one SPL mint, read-only.
//              Phrase to Key          a Solana derivation path (m/44'/501'/0'/0' or m/44'/501'/0') in the existing
//                                     "Derivation path" box makes the same screen show base58 addresses and keys.
//              Key to Address         a pasted 64-byte Solana secret key (base58 or [..] JSON) shows its address.
//   unsupported (Solana never listed: they keep getAllTHChains()/getAllChains(), which never contain Solana)
//              Batch, Multi Key Native, Wallet to Wallet, Self Transfer, NFT Transfer, Token Approval Manager,
//              Withdraw Manager. They sign with raw private keys pasted into the page and with EVM contracts / ethers;
//              the Solana rule is "a secret only leaves the store through SOL.store.keypairFor", so no Transfer Hub
//              tool may sign Solana transactions from pasted keys. Sending from your own Solana wallets is Send / Swap / Bridge.
// Nothing here signs or sends. A pasted secret key is turned into its address and zero-filled at once; nothing is
// stored or logged. Every text that came from the network goes through SOL.tokens.cleanText (the Balance Check log uses innerHTML).
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || window.ThSol) return;

  var MAX_INPUTS = 2000;

  function $(id) { return document.getElementById(id); }
  function clean(s, n) { return SOL.tokens.cleanText(s, n || 80); }

  function isSvm(c) { return !!c && c.family === 'svm'; }

  // ── network row for the Transfer Hub picker (same shape as getAllTHChains() rows) ──
  function rows() {
    if (typeof getPickerChains !== 'function' || typeof isFamilyChain !== 'function') return [];
    var out = [];
    getPickerChains().forEach(function (c) {
      if (!c || !isFamilyChain(c.chainId) || !isSvm(c)) return;
      var ep = [];
      try { ep = SOL.rpc.endpoints() || []; } catch (e) { ep = []; }
      out.push({
        name: c.name, symbol: c.nativeSym, chainId: c.chainId, rpc: ep[0] || '', rpcs: ep,
        explorer: String(c.explorerTx || '').replace(/\/tx\/?$/, ''), logoURI: c.logoURI || null, emoji: c.emoji || null,
        isFamily: true, family: c.family
      });
    });
    return out;
  }

  // True while the Balance Check network is Solana (the picker wrote the chain id into the hidden RPC input).
  function isBalanceCheck() {
    try {
      if (typeof isFamilyChain !== 'function') return false;
      var el = $('rpcUrlBalanceCheck');
      var id = el ? parseInt(el.getAttribute('data-chainid') || '', 10) : NaN;
      return !!id && isFamilyChain(id) && isSvm(getChainInfo(id));
    } catch (e) { return false; }
  }

  // ── input parsing: addresses and 64-byte secret keys, everything else (labels, junk) is ignored ──
  function tokens(text) {
    var s = String(text == null ? '' : text);
    // a JSON byte array has commas and spaces inside: it is one token (in its place); everything else splits on space , ;
    var parts = s.match(/\[[\s\d,]{20,}\]|[^\s,;]+/g) || [];
    var out = [];
    parts.forEach(function (t) {
      t = t.replace(/^[("'`]+|[)"'`:]+$/g, '');
      if (t) out.push(t);
    });
    return out;
  }

  // Returns the address a text stands for, or null. A 32-byte base58 text is an ADDRESS here (never a seed).
  function addressOf(t, wantKeyOnly) {
    if (!wantKeyOnly && SOL.isAddress(t)) return { address: t, fromKey: false };
    if (t.length < 80 && t.charAt(0) !== '[') return null; // a 64-byte base58 key is 86-88 characters
    var r = SOL.parseSecretEx(t);
    if (!r) return null;
    try {
      if (r.kind === 'base58-32') return null;
      var a = r.keypair.publicKey.toBase58();
      return { address: a, fromKey: true };
    } finally {
      try { r.keypair.secretKey.fill(0); } catch (e) {}
    }
  }

  function parse(text, keyOnly) {
    var seen = Object.create(null), items = [], keys = 0, addrs = 0;
    var toks = tokens(text);
    for (var i = 0; i < toks.length && items.length < MAX_INPUTS; i++) {
      var r = addressOf(toks[i], keyOnly);
      if (!r || seen[r.address]) continue;
      seen[r.address] = 1;
      if (r.fromKey) keys++; else addrs++;
      items.push(r);
    }
    return { items: items, keys: keys, addrs: addrs };
  }

  function found(text) {
    var p = parse(text, false);
    return { n: p.items.length, keys: p.keys, addrs: p.addrs };
  }

  // ── Balance Check ──
  // ctx = { log(type, msg), stopped(), fmt(str), setResults(list), show() } from multikey-balance-check.js
  async function bcRun(ctx) {
    var p = parse(($('inputBalanceCheck') || {}).value || '', false);
    var mint = String((($('tokenAddressBalanceCheck') || {}).value) || '').trim();
    if (!p.items.length) { ctx.log('error', '❌ No valid Solana addresses or secret keys found'); return; }
    ctx.log('info', '✅ Parsed ' + p.items.length + ' valid input(s)...');

    var tok = null;
    if (mint) {
      if (!SOL.isAddress(mint)) { ctx.log('error', '❌ The token field needs a Solana token mint address (or leave it empty for SOL)'); return; }
      try {
        var info = await SOL.rpc.getAccountInfo(mint, { encoding: 'jsonParsed' });
        var parsed = info && info.data && info.data.parsed;
        var prog = info && info.owner;
        var dec = parsed && parsed.info ? Number(parsed.info.decimals) : NaN;
        if (!info || (prog !== SOL.PROGRAMS.token && prog !== SOL.PROGRAMS.token2022) || !parsed || parsed.type !== 'mint' || !Number.isInteger(dec) || dec < 0 || dec > 18) {
          ctx.log('error', '❌ This address is not a token mint on Solana. Balance check cancelled.');
          return;
        }
        var known = SOL.tokens.known(mint);
        tok = { mint: mint, decimals: dec, symbol: known ? clean(known.symbol, 12) : SOL.tokens.shortMint(mint) };
        ctx.log('success', '✅ Token mint found: ' + tok.symbol + ' (' + dec + ' decimals)');
      } catch (e) {
        ctx.log('error', '❌ Could not verify the token mint (RPC error): ' + clean(e && e.message, 60));
        return;
      }
    } else {
      ctx.log('info', '💰 Checking SOL balances');
    }

    var results = [], total = BigInt(0), n = p.items.length;
    for (var i = 0; i < n; i++) {
      if (ctx.stopped()) { ctx.log('warning', '⛔ Stopped'); break; }
      var addr = p.items[i].address;
      try {
        var raw, decimals;
        if (tok) {
          var r = await SOL.tokens.fetchAccounts(addr);
          var held = r.byMint[tok.mint];
          // one token program unreachable and nothing found: a "0" would be a guess
          if (!held && r.partial) throw new Error('token accounts partly unavailable');
          raw = held ? held.amountRaw : BigInt(0);
          decimals = tok.decimals;
        } else {
          raw = await SOL.rpc.getBalance(addr);
          decimals = 9;
        }
        var bal = SOL.formatUnits(raw, decimals);
        results.push({ index: i + 1, address: addr, balance: bal, symbol: tok ? tok.symbol : 'SOL', raw: raw });
        total += raw;
        ctx.log('success', '[' + (i + 1) + '/' + n + '] ' + addr + ' : ' + ctx.fmt(bal) + (tok ? ' ' + tok.symbol : ''));
      } catch (e) {
        ctx.log('error', '❌ [' + (i + 1) + '/' + n + '] ' + addr + ' : Failed - ' + clean(e && e.message, 50));
      }
    }

    var tot = SOL.formatUnits(total, tok ? tok.decimals : 9);
    var sumEl = $('totalBalanceSum'); if (sumEl) sumEl.textContent = ctx.fmt(tot) + (tok ? ' ' + tok.symbol : '');
    var cntEl = $('totalAddressesBalance'); if (cntEl) cntEl.textContent = String(n);
    ctx.setResults(results);
    ctx.show();
    if (!ctx.stopped()) ctx.log('success', '✅ Balance check complete! Total: ' + n + ' addresses');
  }

  // ── Phrase to Key ──
  // null = not a Solana path (the EVM code runs); { scheme } or { error } for a path that starts with m/44'/501'.
  function phrasePath(path) {
    var p = String(path == null ? '' : path).replace(/\s+/g, '');
    if (!/^m\/44'\/501'(\/|$)/.test(p)) return null;
    if (!SOL.derive) return { error: 'Solana derivation is not available' };
    var m = /^m\/44'\/501'\/\d+'(?:\/(\d+)')?$/.exec(p);
    if (m && m[1] === undefined) return { scheme: 'bip44' };
    if (m && m[1] === '0') return { scheme: 'bip44change' };
    return { error: "Solana path must be m/44'/501'/0'/0' (Phantom) or m/44'/501'/0' (legacy)" };
  }

  function seed(mnemonic) { return SOL.derive.seedFromPhrase(mnemonic); }

  function derive(seedHex, index, scheme) {
    var kp = SOL.derive.fromSeed(seedHex, index, scheme);
    try {
      return { address: kp.publicKey.toBase58(), secret: SOL.b58.encode(kp.secretKey), path: SOL.derive.path(index, scheme) };
    } finally {
      try { kp.secretKey.fill(0); } catch (e) {}
    }
  }

  // ── Key to Address: only 64-byte secret keys count (a 32-byte base58 text is an address) ──
  function keyAddresses(text) {
    return parse(text, true).items.map(function (x) { return { address: x.address }; });
  }

  window.ThSol = {
    rows: rows,
    isBalanceCheck: isBalanceCheck,
    parse: parse,
    found: found,
    bcRun: bcRun,
    phrasePath: phrasePath,
    seed: seed,
    derive: derive,
    keyAddresses: keyAddresses,
    MAX_INPUTS: MAX_INPUTS
  };
})();
