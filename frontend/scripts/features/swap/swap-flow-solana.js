// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SWAP PAGE ON SOLANA (P7: picker, wallet, tokens, balances)
// Solana is one more row in the existing Swap network picker. Once it is picked, the SAME page (token boxes, amount
// field, wallet panel, token sheet, button) is driven by this file: every swap-*.js function takes one early branch
// `if (SwapSol.active()) return SwapSol.<x>()`, and the EVM code below that branch is unchanged.
// This file never touches a secret key: the wallet is a base58 address and signing stays inside SOL.swap (P8).
// Everything that came from the network (token symbol/name) is cleaned with SOL.tokens.cleanText and written with
// textContent by the existing renderers (swRenderTokenList escapes through the same helpers).
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || window.SwapSol) return;

  var ZERO = BigInt(0);
  var S = {
    from: null,        // base58 address of the swap wallet (Solana)
    tokens: [],        // held tokens (rows from SOL.tokens.buildRows) incl. native SOL
    extra: [],         // mints pasted by the person this session (resolved)
    lamports: null,
    loaded: false,
    loadFailed: false,
    loadSeq: 0,
    prices: {},        // mint -> { usd }
    evm: null          // EVM wallet state saved while Solana is the swap chain
  };

  function $(id) { return document.getElementById(id); }
  function toast(msg, icon) { try { if (typeof window.showToast === 'function') window.showToast(msg, icon || 'info'); } catch (e) { /* ignore */ } }
  function available() { try { return !!(SOL.enabled() && SOL.family); } catch (e) { return false; } }
  function isSol(chainId) { return available() && chainId !== null && chainId !== undefined && Number(chainId) === SOL.CHAIN_ID; }
  function active() { try { return typeof SW !== 'undefined' && !!SW.network && isSol(SW.network.chainId); } catch (e) { return false; } }
  function safeColor(c) { return (typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c)) ? c : '#6b7280'; }
  function clean(s, n) { return SOL.tokens.cleanText(s, n); }
  function mintOf(t) { return t && t.sol ? (t.sol.native ? SOL.MINTS.wsol : t.sol.mint) : null; }
  function num(raw, dec) { var s = SOL.formatUnits(raw, dec); var v = s === null ? NaN : Number(s); return isFinite(v) ? v : 0; }

  // ── wallet ──
  // The Solana wallet to swap with: the one used here before, else Home's pick (Home on Solana), else the wallet linked
  // to the EVM swap wallet, else the selected Solana wallet, else the first one.
  function pickWallet() {
    if (!SOL.store.isLoaded()) return null;
    var homeSol = !!(SOL.home && SOL.home.isActive && SOL.home.isActive());
    var sel = SOL.store.getSelected();
    if (homeSol && sel) return sel.address;
    if (S.from && SOL.store.findAddress(S.from)) return S.from;
    try {
      var pk = (S.evm && S.evm.pk) || (typeof SW !== 'undefined' && SW.walletPK) || '';
      if (pk) {
        var groups = loadWalletGroups(), norm = function (k) { return String(k || '').trim().replace(/^0x/i, '').toLowerCase(); };
        for (var i = 0; i < groups.length; i++) {
          var ki = (groups[i].keys || []).map(norm).indexOf(norm(pk));
          if (ki < 0) continue;
          var linked = SOL.store.findByLinked(groups[i].id);
          if (linked && linked.wallets.length) return (linked.wallets[ki] || linked.wallets[0]).address;
          break;
        }
      }
    } catch (e) { /* fall back to the selected wallet */ }
    if (sel) return sel.address;
    var gs = SOL.store.getGroups();
    for (var g = 0; g < gs.length; g++) if (gs[g].wallets.length) return gs[g].wallets[0].address;
    return null;
  }
  function setWallet(addr) {
    if (addr !== S.from) { S.from = addr; S.tokens = []; S.loaded = false; S.loadFailed = false; S.lamports = null; S.loadSeq++; }
    SW.walletConnected = !!addr;
    SW.walletAddress = addr || '';
    SW.walletPK = null; // a Solana wallet never exposes a key here
  }

  // Called by setSwapChain when a chain has just been written to SW.network. Entering Solana parks the EVM wallet;
  // leaving it puts the EVM wallet back, exactly as it was.
  function onChainSet() {
    if (active()) {
      if (!S.evm) S.evm = { connected: SW.walletConnected, address: SW.walletAddress, pk: SW.walletPK };
      setWallet(pickWallet());
      if (S.from) loadBalances(true);
    } else if (S.evm) {
      var e = S.evm; S.evm = null;
      SW.walletConnected = e.connected; SW.walletAddress = e.address; SW.walletPK = e.pk;
    }
    try { if (typeof _swUpdateConnectBtn === 'function') _swUpdateConnectBtn(); } catch (e2) { /* ignore */ }
  }

  // ── tokens in the shape the swap page already uses ──
  function swapTok(row) {
    var native = !!row.native, col = safeColor(row.color), sym = native ? 'SOL' : (clean(row.symbol, 12) || '?');
    var price = 0, m = S.prices[native ? SOL.MINTS.wsol : row.mint];
    if (m && typeof m.usd === 'number' && isFinite(m.usd) && m.usd > 0) price = m.usd;
    var dec = row.decimals == null ? null : row.decimals;
    return {
      id: native ? 'sol' : row.mint, sym: sym, name: native ? 'Solana' : (clean(row.name, 32) || sym),
      icon: native ? '◎' : sym.slice(0, 2).toUpperCase(), color: col + ',' + col,
      decimals: dec, price: price, balance: (row.amountRaw != null && dec != null) ? num(row.amountRaw, dec) : 0,
      contract: native ? null : row.mint, cgId: null, isNative: native, isDefault: !row.unknown,
      logoURI: native ? (SOL.CHAIN.logoURI || null) : null,
      sol: { native: native, mint: native ? null : row.mint, program: row.program || null, amountRaw: row.amountRaw == null ? ZERO : row.amountRaw,
        warnings: row.warnings || [], unknown: !!row.unknown }
    };
  }
  function nativeRow() { return { native: true, mint: null, symbol: 'SOL', name: 'Solana', decimals: 9, program: null, amountRaw: S.lamports == null ? ZERO : S.lamports, color: '#9945ff' }; }
  // SOL, then USDC, then what the wallet holds, then the other default and saved tokens, then pasted mints.
  function catalog() {
    var out = [], seen = Object.create(null);
    function push(r) { var k = r.native ? 'native' : r.mint; if (seen[k]) return; seen[k] = 1; out.push(swapTok(r)); }
    var held = Object.create(null);
    S.tokens.forEach(function (r) { if (!r.native) held[r.mint] = r; });
    push(S.tokens[0] && S.tokens[0].native ? S.tokens[0] : nativeRow());
    var d0 = SOL.tokens.DEFAULTS[0];
    push(held[d0.mint] || { native: false, mint: d0.mint, symbol: d0.symbol, name: d0.name, decimals: 6, program: null, amountRaw: ZERO, color: d0.color });
    S.tokens.forEach(function (r) { if (!r.native) push(r); });
    SOL.tokens.DEFAULTS.forEach(function (d) { push({ native: false, mint: d.mint, symbol: d.symbol, name: d.name, decimals: null, program: null, amountRaw: ZERO, color: d.color }); });
    SOL.tokens.userMints().forEach(function (u) {
      var k = SOL.tokens.known(u.mint);
      push({ native: false, mint: u.mint, symbol: k ? k.symbol : SOL.tokens.shortMint(u.mint), name: k ? k.name : 'Token', decimals: null, program: null, amountRaw: ZERO, color: k ? k.color : '#6b7280', unknown: !k });
    });
    S.extra.forEach(push);
    return out;
  }
  function tokens() { return catalog(); }
  function byKey(key) { return catalog().filter(function (t) { return (t.sol.native ? 'native' : t.sol.mint) === key; })[0] || null; }
  function keyOf(t) { return t && t.sol ? (t.sol.native ? 'native' : t.sol.mint) : ''; }

  // Fill decimals / program of a token we only know by mint (the chain is the source, never the price API).
  async function resolve(t) {
    if (t.sol.native || t.decimals != null) return t;
    var held = S.tokens.filter(function (r) { return r.mint === t.sol.mint; })[0];
    if (held && held.decimals != null) return swapTok(held);
    var info = await SOL.swap.mintInfo(t.sol.mint);
    var out = Object.assign({}, t, { decimals: info.decimals });
    out.sol = Object.assign({}, t.sol, { program: info.program, warnings: info.warnings || [] });
    return out;
  }

  // ── balances ──
  function fmtBal(t) {
    if (!t || t.balance === undefined || t.decimals == null) return '—';
    return (typeof _swFmtBal === 'function' ? _swFmtBal(t.balance, t.decimals) : String(t.balance)) + ' ' + t.sym;
  }
  function paintBalances() {
    var fb = $('sw-from-bal'), tb = $('sw-to-bal');
    [['from', fb, SW.fromToken], ['to', tb, SW.toToken]].forEach(function (x) {
      var el = x[1], t = x[2]; if (!el || !t) return;
      var live = (t.sol && S.loaded) ? swapTok(rowFor(t)) : null;
      if (live) { t.balance = live.balance; t.price = live.price || t.price; }
      el.textContent = SW.walletConnected ? (S.loaded || t.balance ? fmtBal(t) : (S.loadFailed ? '—' : '…')) : '—';
      el.style.color = (SW.walletConnected && (S.loaded || t.balance)) ? 'var(--text-secondary)' : 'var(--text-muted)';
    });
    if (typeof swUpdateButton === 'function') swUpdateButton();
  }
  function rowFor(t) {
    if (t.sol.native) return nativeRow();
    var held = S.tokens.filter(function (r) { return r.mint === t.sol.mint; })[0];
    return held || { native: false, mint: t.sol.mint, symbol: t.sym, name: t.name, decimals: t.decimals, program: t.sol.program, amountRaw: ZERO, color: t.color.split(',')[0], unknown: t.sol.unknown };
  }
  var _loading = null;
  function loadBalances(force) {
    var from = S.from;
    if (!from) { paintBalances(); return Promise.resolve(); }
    if (_loading && !force) return _loading;
    var seq = ++S.loadSeq;
    S.loadFailed = false;
    _loading = (async function () {
      var lamports = null, byMint = null;
      try { lamports = await SOL.rpc.getBalance(from); } catch (e) { lamports = null; }
      try { byMint = (await SOL.tokens.fetchAccounts(from)).byMint; } catch (e2) { byMint = null; }
      if (seq !== S.loadSeq || S.from !== from) return;
      _loading = null;
      if (lamports === null) { S.loadFailed = true; paintBalances(); return; }
      S.lamports = lamports;
      var list = [nativeRow()];
      if (byMint) SOL.tokens.buildRows(byMint).forEach(function (r) {
        if (r.decimals == null || !(r.amountRaw > ZERO)) return;
        list.push({ native: false, mint: r.mint, symbol: r.symbol, name: r.name, decimals: r.decimals, program: r.program, amountRaw: r.amountRaw, color: r.color, unknown: !!r.unknown });
      });
      S.tokens = list; S.loaded = true;
      refreshTokenObjects();
      paintBalances(); rerenderSheet();
      try {
        var mints = [SOL.MINTS.wsol]; catalog().forEach(function (t) { if (t.sol.mint) mints.push(t.sol.mint); });
        var r = await SOL.prices.get(mints);
        if (seq !== S.loadSeq) return;
        S.prices = (r && r.map) || {};
        refreshTokenObjects(); paintBalances(); rerenderSheet();
        if (typeof swUpdateUI === 'function') swUpdateUI();
      } catch (e3) { /* no prices: the USD lines stay at zero */ }
    })();
    return _loading;
  }
  // Swap the token objects in the two boxes for fresh ones (same token, new balance / price / decimals).
  function refreshTokenObjects() {
    ['fromToken', 'toToken'].forEach(function (k) {
      var t = SW[k]; if (!t || !t.sol) return;
      var fresh = byKey(keyOf(t)); if (!fresh) return;
      if (t.decimals != null && fresh.decimals == null) fresh.decimals = t.decimals;
      if (t.sol.program && !fresh.sol.program) fresh.sol.program = t.sol.program;
      if ((t.sol.warnings || []).length && !(fresh.sol.warnings || []).length) fresh.sol.warnings = t.sol.warnings;
      SW[k] = fresh;
    });
  }
  function rerenderSheet() {
    try { if (typeof window._swSyncTokenList === 'function') window._swSyncTokenList(); } catch (e) { /* ignore */ }
  }
  function updateBalances() { paintBalances(); if (S.from && !S.loaded && !S.loadFailed) loadBalances(false); }

  // ── token sheet (existing #sw-token-modal) ──
  // The pasted-address box takes a base58 mint when Solana is the swap chain: checked on chain, never by the price API.
  var _pasteSeq = 0;
  function filter(q, ctx) {
    var statusEl = $('sw-contract-status'), previewEl = $('sw-contract-preview');
    var text = String(q || '').trim();
    if (previewEl) previewEl.style.display = 'none';
    if (statusEl) { statusEl.style.display = 'none'; statusEl.textContent = ''; }
    ctx.setPending(null);
    var all = ctx.all();
    if (SOL.isAddress(text)) {
      var have = all.filter(function (t) { return t.sol && t.sol.mint === text; });
      if (have.length) { ctx.render(have); return; }
      var seq = ++_pasteSeq;
      if (statusEl) { statusEl.style.display = 'block'; statusEl.style.color = 'var(--text-muted)'; statusEl.textContent = '⏳ Checking the token on Solana…'; }
      ctx.render([]);
      SOL.swap.mintInfo(text).then(function (info) {
        if (seq !== _pasteSeq) return;
        var k = SOL.tokens.known(text);
        var sym = k ? k.symbol : SOL.tokens.shortMint(text);
        var tok = swapTok({ native: false, mint: text, symbol: sym, name: k ? k.name : 'Token', decimals: info.decimals, program: info.program, amountRaw: ZERO, color: k ? k.color : '#6b7280', unknown: !k, warnings: info.warnings });
        ctx.setPending(tok);
        if (statusEl) { statusEl.style.color = 'var(--accent-green)'; statusEl.textContent = '✅ Token found — tap card to select'; }
        var ic = $('sw-contract-icon'), sy = $('sw-contract-sym'), nm = $('sw-contract-name');
        if (ic) ic.textContent = sym.slice(0, 2).toUpperCase();
        if (sy) sy.textContent = sym;
        if (nm) nm.textContent = (k ? k.name : 'Not on the verified list') + ' · ' + text.slice(0, 8) + '…' + text.slice(-6);
        if (previewEl) previewEl.style.display = 'block';
      }).catch(function () {
        if (seq !== _pasteSeq) return;
        if (statusEl) { statusEl.style.color = 'var(--accent-red)'; statusEl.textContent = 'That address is not a token on Solana.'; }
      });
      return;
    }
    var lq = text.toLowerCase();
    ctx.render(all.filter(function (t) { return t.sym.toLowerCase().indexOf(lq) >= 0 || t.name.toLowerCase().indexOf(lq) >= 0 || (t.contract && t.contract.toLowerCase().indexOf(lq) >= 0); }));
  }
  // The person taps the found card: keep it for this session and put it in the box.
  function usePasted(tok, side) {
    if (!tok || !tok.sol) return false;
    if (!S.extra.some(function (r) { return r.mint === tok.sol.mint; })) S.extra.push({ native: false, mint: tok.sol.mint, symbol: tok.sym, name: tok.name, decimals: tok.decimals, program: tok.sol.program, amountRaw: ZERO, color: tok.color.split(',')[0], unknown: tok.sol.unknown, warnings: tok.sol.warnings });
    setSide(side, tok);
    return true;
  }
  function setSide(side, tok) {
    if (side === 'from') {
      if (SW.toToken && keyOf(SW.toToken) === keyOf(tok)) SW.toToken = SW.fromToken;
      SW.fromToken = tok;
    } else {
      if (SW.fromToken && keyOf(SW.fromToken) === keyOf(tok)) SW.fromToken = SW.toToken;
      SW.toToken = tok;
    }
  }
  // Row picked in the sheet (by mint, never by symbol: two tokens can share a symbol on Solana).
  async function pick(key, side) {
    var t = byKey(key); if (!t) return false;
    try { t = await resolve(t); } catch (e) { toast('That token can’t be used here', 'warning'); return false; }
    setSide(side, t);
    return true;
  }

  // ── wallet panel (existing #sw-wallet-panel-body) ──
  function renderPanel(body) {
    if (!body || !SOL.ui || !SOL.ui.renderDrawer) return;
    body._solOpen = undefined;
    SOL.ui.renderDrawer(body, {
      selected: S.from,
      onPick: function (addr) {
        if (addr === S.from) { setWallet(null); } else { setWallet(addr); loadBalances(true); }
        try { if (typeof _swUpdateConnectBtn === 'function') _swUpdateConnectBtn(); } catch (e) { /* ignore */ }
        paintBalances();
        if (SW.walletConnected && typeof window.swCloseWalletPanel === 'function') window.swCloseWalletPanel();
        else renderPanel(body);
        try { if (typeof haptic === 'function') haptic(); } catch (e2) { /* ignore */ }
      }
    });
  }

  // ── amount helpers ──
  var RESERVE = BigInt(3000000); // kept on Max for fees + a possible token account, on top of the rent minimum
  function spendable() {
    var t = SW.fromToken; if (!t || !t.sol) return ZERO;
    var have = t.sol.native ? (S.lamports == null ? ZERO : S.lamports) : t.sol.amountRaw;
    if (!t.sol.native) return have;
    var v = have - BigInt(SOL.RENT_EXEMPT_SYSTEM) - RESERVE;
    return v > ZERO ? v : ZERO;
  }
  function spendableNum() { var t = SW.fromToken; return (t && t.decimals != null) ? num(spendable(), t.decimals) : 0; }

  // Max: everything the wallet can spend (SOL keeps the rent minimum and a fee reserve).
  function setMax() {
    var t = SW.fromToken; if (!SW.walletConnected || !t || !t.sol || t.decimals == null) return;
    var raw = spendable(), input = $('sw-from-amount'); if (!input) return;
    if (raw === ZERO) { toast(t.sol.native ? 'Not enough SOL to cover the network fee and the minimum balance Solana keeps.' : 'Nothing to swap.', 'warning'); return; }
    input.blur(); input.readOnly = true;
    input.value = SOL.formatUnits(raw, t.decimals);
    input.readOnly = false;
    swOnAmountChange();
  }
  // Quote for the amount in the box. P8 fills this in (SOL.swap.quote); until then the page only shows the amount.
  function fetchQuote() { /* P8 */ }
  // The big button, once the shared checks (wallet, amount, tokens, balance) have passed. P8 turns this into Review.
  function button(h) {
    if (!S.loaded) { h.dim(S.loadFailed ? 'Balance unavailable' : 'Loading\u2026', 'sync', false); return; }
    h.dim('Review', 'rocket_launch', false);
  }

  SOL.on('store:locked', function () { S.from = null; S.tokens = []; S.loaded = false; S.lamports = null; S.loadSeq++; _loading = null; if (active()) { SW.walletConnected = false; SW.walletAddress = ''; SW.walletPK = null; paintBalances(); } });
  SOL.on('store:loaded', function () { if (active() && !S.from) { setWallet(pickWallet()); if (S.from) loadBalances(true); try { if (typeof _swUpdateConnectBtn === 'function') _swUpdateConnectBtn(); } catch (e) { /* ignore */ } } });

  window.SwapSol = {
    isSol: isSol, active: active, onChainSet: onChainSet, tokens: tokens, updateBalances: updateBalances, loadBalances: loadBalances,
    filter: filter, usePasted: usePasted, pick: pick, keyOf: keyOf, renderPanel: renderPanel, spendable: spendable, spendableNum: spendableNum,
    setMax: setMax, fetchQuote: fetchQuote, button: button,
    address: function () { return S.from; }, state: function () { return S; }, mintOf: mintOf
  };
})();
