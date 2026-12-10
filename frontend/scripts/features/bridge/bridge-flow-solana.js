// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — BRIDGE PAGE ON SOLANA (P9: Solana as the SOURCE chain)
// Solana is one more row in the existing Bridge "From" network picker. Once it is picked, the SAME page (token boxes,
// amount field, slider, recipient row, route list, Confirm modal, success overlay, History) is driven by this file:
// every bridge-*.js function takes one early branch `if (BridgeSol.active()) return BridgeSol.<x>()`, and the EVM code
// below that branch is unchanged.
//  * Quote / build / inspect / simulate / sign / send all go through SOL.bridge (LI.FI, sol-bridge.js). This file never
//    touches a secret key: the wallet is a base58 address and signing stays inside SOL.bridge.execute().
//  * The receiving address is always an EVM address (0x…): the one typed / picked in the existing recipient row, else
//    the EVM wallet linked to the Solana wallet. The engine refuses an answer that does not echo it.
//  * Text from the network (token symbol / name / bridge names) is cleaned here before it reaches the existing
//    renderers (some of them use innerHTML), and shown with textContent wherever this file writes the DOM itself.
//  * Solana as the DESTINATION (EVM -> Solana) is bridge-flow-solana-dest.js (P10): same page, same pickers.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || !SOL.bridge || window.BridgeSol) return;
  var ENG = SOL.bridge;

  var ZERO = BigInt(0);
  var NATIVE_ADDR = '11111111111111111111111111111111';   // LI.FI's address for native SOL
  var SOL_RESERVE = BigInt(20000000);                       // kept on Max for bridge fees + deposits, on top of the rent minimum
  var LOW_SOL = BigInt(10000000);
  var LOSS_BAD = 5, LOSS_BLOCK = 25;
  var PRIORITY = [8453, 1, 42161, 10, 137, 56, 43114, 59144, 534352, 324];
  var S = {
    from: null,         // base58 address of the bridge wallet (Solana)
    tokens: [],         // held tokens (rows) incl. native SOL
    extra: [],          // mints pasted this session (resolved on chain)
    lamports: null, loaded: false, loadFailed: false, loadSeq: 0, prices: {},
    evm: null,          // { addr, key } of the EVM sender, parked while Solana is the source
    ready: null,        // result of SOL.bridge.prepare for the open Confirm modal
    prepSeq: 0, quoteSeq: 0, preparing: false, sending: false, lastQuote: null, lastReq: null
  };

  function $(id) { return document.getElementById(id); }
  function toast(msg, icon) { try { if (typeof window.showToast === 'function') window.showToast(msg, icon || 'info'); } catch (e) { /* ignore */ } }
  function buzz() { try { if (typeof window.haptic === 'function') window.haptic(); } catch (e) { /* ignore */ } }
  function available() { try { return !!(SOL.enabled() && SOL.family); } catch (e) { return false; } }
  function isSol(chainId) { return available() && chainId !== null && chainId !== undefined && Number(chainId) === SOL.CHAIN_ID; }
  function active() { try { return typeof br !== 'undefined' && !!br.fromChain && isSol(br.fromChain.id); } catch (e) { return false; } }
  function safeColor(c) { return (typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c)) ? c : '#9945ff'; }
  // Text from the network that may end up inside innerHTML / an attribute of an existing renderer: no markup characters.
  function safe(s, n) { return SOL.tokens.cleanText(s, n).replace(/["'`\\&<>]/g, '').trim(); }
  function num(raw, dec) { var s = SOL.formatUnits(raw, dec); var v = s === null ? NaN : Number(s); return isFinite(v) ? v : 0; }
  function fmt(n) { return n <= 0 ? '0' : (n < 0.000001 ? n.toExponential(2) : n < 0.01 ? n.toFixed(6) : n < 1000 ? n.toFixed(4) : n.toLocaleString('en-US', { maximumFractionDigits: 2 })); }

  // ── the Solana row of the From network list ──
  function chainRow() {
    var d = (typeof window.getChainInfo === 'function') ? window.getChainInfo(SOL.CHAIN_ID) : null;
    var c = d || SOL.CHAIN || {};
    return { id: SOL.CHAIN_ID, name: safe(c.name, 24) || 'Solana', emoji: c.emoji || '◎', nativeSym: 'SOL', color: safeColor(c.color), logoURI: SOL.CHAIN.logoURI || null, family: 'svm' };
  }
  // The list a picker shows: the live EVM list as it is, plus Solana in the From and To pickers. Solana is never on both
  // sides (Solana -> Solana is not a bridge), so the row is left out of the picker of the side that cannot take it.
  function list(target, base) {
    var evm = base || [];
    if (!available()) return evm;
    var other = null;
    try { other = target === 'from' ? br.toChain : br.fromChain; } catch (e) { other = null; }
    if (other && isSol(other.id)) return evm;
    var out = evm.slice(), at = -1;
    for (var i = 0; i < out.length; i++) if (PRIORITY.indexOf(out[i].id) >= 0) at = i;
    out.splice(at + 1, 0, chainRow());
    return out;
  }

  // ── wallet ──
  function norm(k) { return String(k || '').trim().replace(/^0x/i, '').toLowerCase(); }
  function pickWallet() {
    if (!SOL.store.isLoaded()) return null;
    if (S.from && SOL.store.findAddress(S.from)) return S.from;
    var sel = SOL.store.getSelected();
    try {
      var pk = (S.evm && S.evm.key) || br.senderKey || '';
      if (pk) {
        var groups = loadWalletGroups();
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
    if (addr !== S.from) { S.from = addr; S.tokens = []; S.loaded = false; S.loadFailed = false; S.lamports = null; S.loadSeq++; S.ready = null; }
    br.senderAddr = addr || '';
    br.senderKey = '';     // a Solana wallet never exposes a key here
  }
  // The EVM wallet that receives by default: the one linked to the Solana wallet (same position), else the first one.
  function linkedEvm() {
    try {
      if (!S.from || typeof window.loadWalletGroups !== 'function' || !window.ethers) return [];
      var f = SOL.store.findAddress(S.from), g = f && SOL.store.getGroup(f.groupId), lid = g && g.linkedGroupId;
      if (!lid) return [];
      var groups = window.loadWalletGroups() || [], lg = null;
      for (var i = 0; i < groups.length; i++) if (groups[i] && groups[i].id === lid) { lg = groups[i]; break; }
      if (!lg || !Array.isArray(lg.keys)) return [];
      var out = [];
      lg.keys.forEach(function (k, n) {
        if (typeof k !== 'string' || !k || out.length >= 20) return;
        var a = null;
        try { a = window.ethers.computeAddress(k.indexOf('0x') === 0 ? k : '0x' + k); } catch (e) { a = null; }
        k = null;
        if (a) out.push({ address: a, idx: n });
      });
      return out;
    } catch (e2) { return []; }
  }
  function defaultRecipient() {
    var w = linkedEvm(); if (!w.length) return '';
    var f = SOL.store.findAddress(S.from);
    var aligned = f ? w.filter(function (x) { return x.idx === f.walletIdx; })[0] : null;
    return (aligned || w[0]).address;
  }
  // The receiving address that will be used: what the person typed or picked, else the linked EVM wallet.
  function recipient() {
    var typed = '';
    try { var inp = $('br-recipient'); typed = ((inp && inp.value) || '').trim() || br.recipientAddr || ''; } catch (e) { typed = br.recipientAddr || ''; }
    return typed ? ENG.evmAddress(typed) : ENG.evmAddress(defaultRecipient());
  }
  function recipientHint() {
    var d = defaultRecipient();
    return d ? 'Default: your linked wallet ' + d.slice(0, 6) + '…' + d.slice(-4) : 'Enter the 0x… address that receives';
  }

  // ── tokens in the shape the bridge page already uses ──
  function bridgeTok(row) {
    var native = !!row.native, dec = row.decimals == null ? null : row.decimals, sym = native ? 'SOL' : (safe(row.symbol, 12) || '?');
    var price = 0, m = S.prices[native ? SOL.MINTS.wsol : row.mint];
    if (m && typeof m.usd === 'number' && isFinite(m.usd) && m.usd > 0) price = m.usd;
    return {
      symbol: sym, name: native ? 'Solana' : (safe(row.name, 32) || sym), address: native ? NATIVE_ADDR : row.mint,
      decimals: dec, priceUSD: price, logoURI: native ? (SOL.CHAIN.logoURI || '') : '', color: safeColor(row.color) + ',' + safeColor(row.color),
      sol: { native: native, mint: native ? null : row.mint, program: row.program || null, amountRaw: row.amountRaw == null ? ZERO : row.amountRaw, unknown: !!row.unknown, warnings: row.warnings || [] }
    };
  }
  function nativeRow() { return { native: true, mint: null, symbol: 'SOL', name: 'Solana', decimals: 9, program: null, amountRaw: S.lamports == null ? ZERO : S.lamports, color: '#9945ff' }; }
  function catalog() {
    var out = [], seen = Object.create(null);
    function push(r) { var k = r.native ? 'native' : r.mint; if (seen[k]) return; seen[k] = 1; out.push(bridgeTok(r)); }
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
  function keyOf(t) { return t && t.sol ? (t.sol.native ? 'native' : t.sol.mint) : ''; }
  function byKey(key) { return catalog().filter(function (t) { return keyOf(t) === key; })[0] || null; }
  function tokenList() { return catalog(); }
  async function resolve(t) {
    if (t.sol.native || t.decimals != null) return t;
    var held = S.tokens.filter(function (r) { return r.mint === t.sol.mint; })[0];
    if (held && held.decimals != null) return bridgeTok(held);
    var info = await SOL.swap.mintInfo(t.sol.mint);
    var out = Object.assign({}, t, { decimals: info.decimals });
    out.sol = Object.assign({}, t.sol, { program: info.program, warnings: info.warnings || [] });
    return out;
  }
  function rowFor(t) {
    if (t.sol.native) return nativeRow();
    var held = S.tokens.filter(function (r) { return r.mint === t.sol.mint; })[0];
    return held || { native: false, mint: t.sol.mint, symbol: t.symbol, name: t.name, decimals: t.decimals, program: t.sol.program, amountRaw: ZERO, color: t.color.split(',')[0], unknown: t.sol.unknown };
  }

  // ── balances ──
  function paintBalance() {
    var valEl = $('br-from-balance-val'), rowEl = $('br-from-balance-row'), pct = $('br-pct-row'), t = br.fromToken;
    if (!valEl || !t || !t.sol) return;
    if (rowEl) rowEl.style.display = 'flex';
    if (pct) pct.style.display = 'flex';
    var txt, color, bal = null;
    if (!br.senderAddr) { txt = '—'; color = 'var(--text-muted)'; }
    else if (!S.loaded) { txt = S.loadFailed ? 'Fetch failed' : '…'; color = S.loadFailed ? 'var(--accent-red)' : 'var(--text-muted)'; }
    else {
      var row = rowFor(t);
      bal = (row.decimals != null) ? num(row.amountRaw, row.decimals) : 0;
      txt = (bal === 0 ? '0' : fmt(bal)) + ' ' + t.symbol;
      color = bal > 0 ? 'var(--accent-green)' : 'var(--accent-red)';
    }
    valEl.textContent = txt + ' ';
    var ic = document.createElement('span');
    ic.className = 'material-icons-round'; ic.textContent = 'refresh';
    ic.style.cssText = 'font-size:11px;pointer-events:none;opacity:.7;';
    valEl.appendChild(ic);
    valEl.style.color = color;
    br._fromBalance = bal;
    paintUsd();
  }
  function paintUsd() {
    var el = $('br-from-usd'), t = br.fromToken; if (!el || !t) return;
    var v = parseFloat(($('br-from-amount') || {}).value);
    if (!(v > 0)) { el.textContent = '≈ $0.00'; return; }
    el.textContent = t.priceUSD > 0 ? '≈ ' + _formatCurrencyDisplay(v * t.priceUSD) : '≈ $—';
  }
  var _loading = null;
  function loadBalances(force) {
    var from = S.from;
    if (!from) { paintBalance(); return Promise.resolve(); }
    if (_loading && !force) return _loading;
    var seq = ++S.loadSeq;
    S.loadFailed = false;
    _loading = (async function () {
      var lamports = null, byMint = null;
      try { lamports = await SOL.rpc.getBalance(from); } catch (e) { lamports = null; }
      try { byMint = (await SOL.tokens.fetchAccounts(from)).byMint; } catch (e2) { byMint = null; }
      if (seq !== S.loadSeq || S.from !== from) return;
      _loading = null;
      if (lamports === null) { S.loadFailed = true; paintBalance(); return; }
      S.lamports = lamports;
      var rows = [nativeRow()];
      if (byMint) SOL.tokens.buildRows(byMint).forEach(function (r) {
        if (r.decimals == null || !(r.amountRaw > ZERO)) return;
        rows.push({ native: false, mint: r.mint, symbol: r.symbol, name: r.name, decimals: r.decimals, program: r.program, amountRaw: r.amountRaw, color: r.color, unknown: !!r.unknown });
      });
      S.tokens = rows; S.loaded = true;
      refreshTokenObjects(); paintBalance();
      try {
        var mints = [SOL.MINTS.wsol]; catalog().forEach(function (t) { if (t.sol.mint) mints.push(t.sol.mint); });
        var r = await SOL.prices.get(mints);
        if (seq !== S.loadSeq) return;
        S.prices = (r && r.map) || {};
        refreshTokenObjects(); paintBalance();
        if (typeof brUpdateTokenBtn === 'function') brUpdateTokenBtn('from');
      } catch (e3) { /* no prices: the USD lines stay at zero */ }
    })();
    return _loading;
  }
  function refreshTokenObjects() {
    var t = br.fromToken; if (!t || !t.sol) return;
    var fresh = byKey(keyOf(t)); if (!fresh) return;
    if (t.decimals != null && fresh.decimals == null) fresh.decimals = t.decimals;
    if (t.sol.program && !fresh.sol.program) fresh.sol.program = t.sol.program;
    if ((t.sol.warnings || []).length && !(fresh.sol.warnings || []).length) fresh.sol.warnings = t.sol.warnings;
    br.fromToken = fresh;
  }
  function refreshBalance() { if (!S.from) { paintBalance(); return Promise.resolve(); } paintBalance(); return loadBalances(true); }

  // ── amount helpers (Max keeps the rent minimum and a fee + deposit reserve on SOL) ──
  function spendable() {
    var t = br.fromToken; if (!t || !t.sol) return ZERO;
    var have = t.sol.native ? (S.lamports == null ? ZERO : S.lamports) : t.sol.amountRaw;
    if (!t.sol.native) return have;
    var v = have - BigInt(SOL.RENT_EXEMPT_SYSTEM) - SOL_RESERVE;
    return v > ZERO ? v : ZERO;
  }
  function setPct(pct) {
    var t = br.fromToken; if (!t || !t.sol || t.decimals == null || !S.loaded) return;
    pct = Math.max(0, Math.min(100, parseInt(pct) || 0));
    var sp = spendable(), raw = pct >= 100 ? sp : (sp * BigInt(pct)) / BigInt(100), inp = $('br-from-amount'); if (!inp) return;
    if (pct > 0 && raw === ZERO) { toast(t.sol.native ? 'Not enough SOL to cover the bridge fees and the minimum balance Solana keeps.' : 'Nothing to bridge.', 'warning'); brUpdateSliderUI(0); return; }
    inp.value = pct === 0 ? '' : SOL.formatUnits(raw, t.decimals);
    brUpdateSliderUI(pct);
    br._fromSlider = true; inp.dispatchEvent(new Event('input', { bubbles: true })); br._fromSlider = false;
    buzz();
  }
  function onAmount() { paintUsd(); if (typeof brUpdateExecBtn === 'function') brUpdateExecBtn(false); }

  // ── From network picked / left ──
  function setChainButton() {
    var c = br.fromChain;
    if (typeof brSetChainBtnIcon === 'function') brSetChainBtnIcon('br-from-chain-emoji', c);
    var n = $('br-from-chain-name'); if (n) n.textContent = c.name;
  }
  function enter(chain) {
    if (!S.evm) S.evm = { addr: br.senderAddr || '', key: br.senderKey || '' };
    var c = Object.assign(chainRow(), { id: SOL.CHAIN_ID });
    br.fromChain = { id: c.id, name: c.name, emoji: c.emoji, logoURI: c.logoURI, nativeSym: 'SOL', color: c.color, family: 'svm' };
    S.ready = null;
    setWallet(pickWallet());
    br.fromToken = bridgeTok(nativeRow());
    setChainButton();
    if (typeof brUpdateSenderRow === 'function') brUpdateSenderRow();
    if (typeof brUpdateTokenBtn === 'function') brUpdateTokenBtn('from');
    br.allTokens.from = catalog();
    paintBalance();
    if (S.from) loadBalances(true);
    else toast(SOL.store.isLoaded() ? 'Add a Solana wallet in Settings → Wallet Groups' : 'Unlock the app to use your Solana wallets', 'info');
    var rec = $('br-recipient-display-text');
    if (typeof brUpdateRecipientDisplay === 'function') brUpdateRecipientDisplay(false);
    if (rec && !br.recipientAddr) rec.textContent = recipientHint();
    brResetRoutes(); brUpdateExecBtn(false); brCloseChainPicker();
    var amt = parseFloat($('br-from-amount').value);
    if (amt > 0) setTimeout(function () { brFetchRoutes(); }, 300);
  }
  // Leaving Solana (an EVM chain was picked in From): put the EVM sender back exactly as it was.
  function leave() {
    var e = S.evm; S.evm = null;
    S.ready = null;
    if (e) { br.senderAddr = e.addr; br.senderKey = e.key; }
    else { br.senderAddr = ''; br.senderKey = ''; }
    br._fromBalance = null;
    try { if (typeof brUpdateSenderRow === 'function') brUpdateSenderRow(); } catch (e2) { /* ignore */ }
    // the empty recipient row says "same as sender" again once the From chain is an EVM chain (brSelectChain sets it next)
    setTimeout(function () { try { if (typeof brUpdateRecipientDisplay === 'function') brUpdateRecipientDisplay(false); } catch (e3) { /* ignore */ } }, 0);
  }
  // Called first thing in brSelectChain: true = handled here. For an EVM pick it only restores / cleans what Solana changed (false).
  function onPick(chain) {
    if (!chain) return false;
    var toIsSol = false;
    try { toIsSol = !!br.toChain && isSol(br.toChain.id); } catch (e) { toIsSol = false; }
    if (br.pickerTarget === 'from') {
      if (isSol(chain.id)) {
        if (toIsSol) { toast('Solana can’t be on both sides. Pick another network in To first.', 'info'); return true; }
        enter(chain); return true;
      }
      if (active()) leave();
      return false;
    }
    if (isSol(chain.id)) {
      if (active()) { toast('Solana can’t be on both sides. Pick another network in From first.', 'info'); return true; }
      window.BridgeSol.enterDest(chain); return true;
    }
    if (active()) { S.ready = null; }
    if (toIsSol && window.BridgeSol.leaveDest) window.BridgeSol.leaveDest();
    return false;
  }
  // Flip is handled by BridgeSol.flip (bridge-flow-solana-dest.js) while Solana is on one side.
  function flipBlocked() { return false; }

  // ── token picker rows (same classes as the EVM rows, built with DOM calls) ──
  function renderTokens(tokens) {
    var listEl = $('br-token-list'); if (!listEl) return;
    listEl.textContent = '';
    if (!tokens.length) { var e = document.createElement('div'); e.className = 'sw-tp-empty'; e.textContent = 'No tokens found'; listEl.appendChild(e); return; }
    var cur = keyOf(br.fromToken);
    tokens.forEach(function (tok) {
      var on = keyOf(tok) === cur, row = rowFor(tok), bal = (S.loaded && row.decimals != null) ? num(row.amountRaw, row.decimals) : 0;
      var item = document.createElement('div'); item.className = 'sw-tp-row' + (on ? ' sel' : '');
      var ico = document.createElement('div'); ico.className = 'sw-tp-ico';
      if (tok.logoURI) { var img = document.createElement('img'); img.alt = ''; img.onerror = function () { img.remove(); ico.textContent = tok.symbol.charAt(0).toUpperCase(); }; img.src = tok.logoURI; ico.appendChild(img); }
      else ico.textContent = tok.symbol.charAt(0).toUpperCase();
      var main = document.createElement('div'); main.className = 'sw-tp-row-main';
      var sy = document.createElement('div'); sy.className = 'sw-tp-sym'; sy.textContent = tok.symbol + (tok.sol.unknown ? ' · unverified' : '');
      var nm = document.createElement('div'); nm.className = 'sw-tp-name'; nm.textContent = tok.name || '';
      main.appendChild(sy); main.appendChild(nm); item.appendChild(ico); item.appendChild(main);
      if (bal > 0) {
        var right = document.createElement('div'); right.className = 'sw-tp-right';
        var b = document.createElement('div'); b.className = 'sw-tp-bal has'; b.textContent = fmt(bal);
        right.appendChild(b);
        if (tok.priceUSD > 0) { var u = document.createElement('div'); u.className = 'sw-tp-usd has'; u.textContent = _formatCurrencyDisplay(bal * tok.priceUSD); right.appendChild(u); }
        item.appendChild(right);
      }
      if (on) { var chk = document.createElement('span'); chk.className = 'material-icons-round sw-tp-check'; chk.textContent = 'check'; item.appendChild(chk); }
      item.addEventListener('click', function () { pick(keyOf(tok)); });
      listEl.appendChild(item);
    });
  }
  async function pick(key) {
    var t = byKey(key); if (!t) return;
    try { t = await resolve(t); } catch (e) { toast('That token can’t be used here', 'warning'); return; }
    br.fromToken = t; S.ready = null;
    brUpdateTokenBtn('from'); brResetRoutes(); brCloseTokenPicker(); buzz();
    br._fromBalance = null; paintBalance(); brUpdateSliderUI(0);
    var inp = $('br-from-amount'); if (inp) { inp.value = ''; }
    brOnAmountChange();
  }
  var _pasteSeq = 0;
  function filter(raw) {
    var q = String(raw || '').trim(), listEl = $('br-token-list'), all = catalog();
    if (!q) { renderTokens(all); return; }
    if (SOL.isAddress(q)) {
      var have = all.filter(function (t) { return t.sol && t.sol.mint === q; });
      if (have.length) { renderTokens(have); return; }
      var seq = ++_pasteSeq;
      if (listEl) { listEl.textContent = ''; var l = document.createElement('div'); l.className = 'sw-tp-empty'; l.textContent = 'Checking the token on Solana…'; listEl.appendChild(l); }
      SOL.swap.mintInfo(q).then(function (info) {
        if (seq !== _pasteSeq) return;
        var k = SOL.tokens.known(q), sym = k ? k.symbol : SOL.tokens.shortMint(q);
        var tok = bridgeTok({ native: false, mint: q, symbol: sym, name: k ? k.name : 'Token', decimals: info.decimals, program: info.program, amountRaw: ZERO, color: k ? k.color : '#6b7280', unknown: !k, warnings: info.warnings });
        S.extra.push({ native: false, mint: q, symbol: sym, name: k ? k.name : 'Token', decimals: info.decimals, program: info.program, amountRaw: ZERO, color: k ? k.color : '#6b7280', unknown: !k, warnings: info.warnings });
        renderTokens([tok]);
      }).catch(function () {
        if (seq !== _pasteSeq || !listEl) return;
        listEl.textContent = ''; var e = document.createElement('div'); e.className = 'sw-tp-empty'; e.style.color = 'var(--accent-red)'; e.textContent = 'That address is not a token on Solana.'; listEl.appendChild(e);
      });
      return;
    }
    var lq = q.toLowerCase();
    renderTokens(all.filter(function (t) { return t.symbol.toLowerCase().indexOf(lq) >= 0 || (t.name || '').toLowerCase().indexOf(lq) >= 0 || t.address.toLowerCase().indexOf(lq) >= 0; }));
  }

  // ── sender wallet panel (existing #br-wallet-panel-body) ──
  function renderPanel(body) {
    if (!body || !SOL.ui || !SOL.ui.renderDrawer) return false;
    body._solOpen = undefined;
    SOL.ui.renderDrawer(body, {
      selected: S.from,
      onPick: function (addr) {
        setWallet(addr);
        br._fromBalance = null; S.ready = null;
        if (typeof brUpdateSenderRow === 'function') brUpdateSenderRow();
        brResetRoutes(); brUpdateExecBtn(false);
        paintBalance(); loadBalances(true);
        var rec = $('br-recipient-display-text'); if (rec && !br.recipientAddr) rec.textContent = recipientHint();
        brCloseWalletPanel(); buzz();
        var amt = parseFloat($('br-from-amount').value);
        if (amt > 0) setTimeout(function () { brFetchRoutes(); }, 300);
      }
    });
    return true;
  }

  // ── quote → one route card in the existing list ──
  function slipBps() { return br.slippageAuto ? null : Math.round((parseFloat(br.slippage) || 0.5) * 100); }
  function reqObj(amountRaw) {
    var t = br.fromToken, to = br.toToken, rcp = recipient();
    return { fromToken: t.sol.native ? 'native' : t.sol.mint, amountRaw: amountRaw, toChainId: br.toChain.id,
      toToken: (!to.address || /^0x0{40}$/i.test(to.address) || /^0xe{40}$/i.test(to.address)) ? 'native' : to.address,
      toAddress: rcp, taker: S.from, slippageBps: slipBps(), toDecimalsHint: to.decimals };
  }
  function lossPct(q) {
    if (!q || q.inUsd == null || q.outUsd == null || !(q.inUsd > 0)) return null;
    var p = (q.inUsd - q.outUsd) / q.inUsd * 100; return p < 0 ? 0 : p;
  }
  function routeFromQuote(q, req) {
    var steps = (q.steps && q.steps.length ? q.steps : [q.toolName]).map(function (n) { return { tool: safe(n, 20), toolDetails: { name: safe(n, 20), logoURI: '' }, estimate: {}, action: {} }; });
    var gas = q.gasUsd, fee = q.feeUsd;
    return {
      _provider: 'lifi', _sol: { req: req, lossPct: lossPct(q) }, id: q.id, tool: q.tool, toolDetails: { name: safe(q.toolName, 20) || 'Bridge', logoURI: '' }, steps: steps,
      _lifiProtocolFeeUsd: fee != null ? fee : 0, _feeOnTopUsd: 0,
      estimate: { toAmount: q.outRaw.toString(), toAmountMin: q.minOutRaw.toString(), toAmountUSD: q.outUsd != null ? String(q.outUsd) : undefined,
        executionDuration: q.executionSec != null ? q.executionSec : undefined, gasCosts: gas != null ? [{ amountUSD: String(gas) }] : [], feeCosts: [], slippage: q.slippage != null ? q.slippage * 100 : undefined }
    };
  }
  function showError(msg) { try { if (typeof _nxdm_brShowError === 'function') _nxdm_brShowError(msg); } catch (e) { /* ignore */ } }
  function amountState() {
    var t = br.fromToken, str = String(($('br-from-amount') || {}).value || '').trim();
    if (!str || !(parseFloat(str) > 0)) return { code: 'amount', msg: 'Enter an amount' };
    if (t.decimals == null) return { code: 'tok', msg: 'Choose the token to bridge.' };
    var raw = SOL.parseUnits(str, t.decimals);
    if (raw === null) return { code: 'dec', msg: t.decimals === 0 ? 'This token has no decimals.' : 'This token allows up to ' + t.decimals + ' decimals.' };
    if (raw === ZERO) return { code: 'amount', msg: 'Enter an amount' };
    if (S.loaded && raw > rowFor(t).amountRaw) return { code: 'bal', msg: 'Not enough ' + t.symbol };
    return { code: 'ok', raw: raw };
  }
  async function fetchRoutes() {
    var a = amountState();
    if (a.code !== 'ok') { showError(a.msg); return; }
    if (!S.from) { showError('Please connect a Solana wallet to fetch bridge routes.'); return; }
    if (!S.loaded && !S.loadFailed) await loadBalances(false);
    if (!active()) return;
    var rcp = recipient();
    if (!rcp) { showError(br.recipientAddr || (($('br-recipient') || {}).value || '').trim() ? 'The receiving address must be an Ethereum-style address (0x… with 40 characters).' : 'Enter the 0x… address that receives on ' + br.toChain.name + '.'); return; }
    var seq = ++br._routeSession, qseq = ++S.quoteSeq, req = reqObj(a.raw);
    $('br-quote-loading').style.display = 'flex'; brResetRoutes();
    var lab = $('br-provider-label'); if (lab) lab.textContent = 'LiFi · SOLANA';
    try {
      var q = await ENG.quote(req);
      if (seq !== br._routeSession || qseq !== S.quoteSeq || !active()) return;
      var route = routeFromQuote(q, req);
      S.lastQuote = q; S.lastReq = req; S.ready = null;
      br.routes = [route]; $('br-quote-loading').style.display = 'none';
      brRenderRoutes(br.routes, false);
      var lp = route._sol.lossPct;
      if (lp !== null && lp >= LOSS_BLOCK) { showError('This route would lose ' + (lp < 10 ? lp.toFixed(1) : Math.round(lp)) + '% of the value. Try a larger amount or another token.'); brUpdateExecBtn(false); }
    } catch (e) {
      if (seq !== br._routeSession || qseq !== S.quoteSeq) return;
      showError(ENG.friendlyError(e));
    } finally {
      if (seq === br._routeSession) { var ql = $('br-quote-loading'); if (ql) ql.style.display = 'none'; }
    }
  }

  // ── review: a fresh transaction is built, checked and simulated BEFORE the Confirm modal opens ──
  // The prepared transaction belongs to exactly these inputs; if anything the person can change differs, it is not used.
  function reqKey(r) {
    return r ? [r.fromToken, String(r.amountRaw), r.toChainId, r.toToken, String(r.toAddress).toLowerCase(), r.taker, r.slippageBps, r.toDecimalsHint].join('|') : '';
  }
  function sameInputs(rd) {
    try { var a = amountState(); return a.code === 'ok' && reqKey(rd.req) === reqKey(reqObj(a.raw)); } catch (e) { return false; }
  }
  function confirmReady() { return !!(S.ready && ENG.age(S.ready) <= ENG.MAX_AGE_MS() && sameInputs(S.ready)); }
  function setExecBusy(on, label) {
    var btn = $('br-exec-btn'), ic = $('br-exec-icon'), sp = $('br-exec-spin'), lb = $('br-exec-label');
    if (btn) { btn.disabled = !!on; btn.style.opacity = on ? '0.85' : '1'; btn.style.pointerEvents = on ? 'none' : ''; }
    if (ic) ic.style.display = on ? 'none' : 'block';
    if (sp) sp.style.display = on ? 'block' : 'none';
    if (lb && label) lb.textContent = label;
  }
  async function review() {
    if (S.preparing || S.sending) return;
    var a = amountState(); if (a.code !== 'ok') { showError(a.msg); return; }
    var rcp = recipient(); if (!rcp) { showError('Enter the 0x… address that receives.'); return; }
    var seq = ++S.prepSeq; S.preparing = true; setExecBusy(true, 'Checking…');
    var ready = null, failure = null;
    try { ready = await ENG.prepare(reqObj(a.raw)); } catch (e) { failure = e; }
    S.preparing = false;
    if (seq !== S.prepSeq || !active()) { setExecBusy(false, 'BRIDGE NOW'); return; }
    setExecBusy(false, 'BRIDGE NOW');
    if (failure) { S.ready = null; showError(ENG.friendlyError(failure)); brFetchRoutes(); return; }
    var lp = lossPct(ready.quote);
    if (lp !== null && lp >= LOSS_BLOCK) { S.ready = null; showError('This route would lose ' + (lp < 10 ? lp.toFixed(1) : Math.round(lp)) + '% of the value. Try a larger amount or another token.'); return; }
    S.ready = ready;
    // the page and the Confirm modal now show what will be signed, not the earlier preview
    var route = routeFromQuote(ready.quote, ready.req);
    br.routes = [route]; br.selectedRoute = 0;
    try { brRenderRoutes(br.routes, false); } catch (e2) { /* ignore */ }
    window.brOpenConfirm();
  }

  // Runs at the end of the existing Confirm modal fill, just before it is shown.
  function decorateConfirm() {
    var rd = S.ready; if (!rd) return;
    var q = rd.quote, t = br.fromToken, set = function (id, v) { var e = $(id); if (e) e.textContent = v; };
    set('brc-from-amt', SOL.formatUnits(q.inRaw, t.decimals) || '0');
    set('brc-to-amt', SOL.formatUnits(q.outRaw, q.toDecimals) || '—');
    set('brc-min', (SOL.formatUnits(q.minOutRaw, q.toDecimals) || '—') + ' ' + safe(q.toSymbol, 12));
    var fee = rd.sim && rd.sim.extraLamports > ZERO ? rd.sim.extraLamports : (BigInt(5000) * BigInt(rd.chk.nReq) + rd.chk.prioLamports);
    set('brc-gas', '≈ ' + (SOL.formatUnits(fee, 9) || '—') + ' SOL');
    set('brc-recipient', rd.req.toAddress);     // the full address: money goes here and nowhere else
    var box = $('brc-sol-notes'); if (!box) return;
    box.textContent = '';
    function note(kind, icon, text) {
      var n = document.createElement('div'); n.className = 'brc-sol-note' + (kind ? ' ' + kind : '');
      var i = document.createElement('span'); i.className = 'material-icons-round'; i.textContent = icon;
      var s = document.createElement('span'); s.textContent = text; n.appendChild(i); n.appendChild(s); box.appendChild(n);
    }
    note('warn', 'report_problem', 'Check the address and the network. Funds sent to an address you don’t control, or on the wrong network, can’t be recovered.');
    if (rd.sim && rd.sim.newAccounts > 0) note('', 'info', 'This transfer opens ' + rd.sim.newAccounts + ' token account' + (rd.sim.newAccounts > 1 ? 's' : '') + ' in your wallet. Each needs a one-time deposit of about 0.002 SOL that you can get back by closing the account.');
    var lp = lossPct(q); if (lp !== null && lp >= LOSS_BAD) note('warn', 'warning_amber', 'You would receive much less value than you send.');
    if (br.toToken && !(br.toToken.address && /^0x0{40}$/i.test(br.toToken.address)) && br.toToken.priceUSD === 0) note('warn', 'help_outline', 'Check that ' + safe(q.toSymbol, 12) + ' is the token you want on ' + safe(br.toChain.name, 24) + '.');
    if (S.lamports != null && S.lamports < LOW_SOL) note('warn', 'warning_amber', 'You have little SOL left. A bridge needs SOL for network fees and small refundable deposits.');
    if (rd.chk.usesLookupTables) note('', 'info', 'Some accounts of this route are loaded from lookup tables. Your balances were checked in a test run, but those accounts were not.');
    note('', 'verified_user', 'Checked before signing: the transaction only calls bridge programs and, in a test run, moves nothing but what is shown.');
  }

  // ── execute: sign + send through the engine, then the existing success overlay and History ──
  function history(rd, sig, state) {
    try {
      if (typeof window.saveTxToHistory !== 'function') return null;
      var q = rd.quote, t = br.fromToken;
      return window.saveTxToHistory({
        type: 'bridge', hash: sig || null, recvHash: null, pair: t.symbol + ' → ' + safe(q.toSymbol, 12),
        fromAmt: SOL.formatUnits(q.inRaw, t.decimals), fromToken: t.symbol, toAmt: SOL.formatUnits(q.outRaw, q.toDecimals), toToken: safe(q.toSymbol, 12),
        fromChain: 'Solana', toChain: br.toChain.name, fromChainId: SOL.CHAIN_ID, toChainId: q.toChainId, chainId: SOL.CHAIN_ID,
        pendingRecv: state === 'pending', isDry: false, failed: state === 'failed', provider: 'lifi', wallet: rd.req.taker, tool: q.tool || null, walletIndex: 1
      });
    } catch (e) { return null; }
  }
  function overlay(rd, sig) {
    try {
      if (typeof window._bsoOpen === 'function') {
        window._bsoOpen({ fromAmt: SOL.formatUnits(rd.quote.inRaw, br.fromToken.decimals), fromSym: br.fromToken.symbol, toSym: safe(rd.quote.toSymbol, 12), fromChain: 'Solana', toChain: br.toChain.name, isSameChain: false, provider: 'lifi' });
        if (sig && typeof window._bsoSetSentHash === 'function') window._bsoSetSentHash(sig, 'https://solscan.io/tx/');
      }
    } catch (e) { /* the transfer is already on its way: never fail here */ }
  }
  function status(text) {
    try {
      if (typeof _bsoSetStatus === 'function') { _bsoSetStatus(text); return; }
      var s = $('bso-subtitle'); if (s) s.textContent = String(text);
    } catch (e) { /* ignore */ }
  }
  function refreshHome() { try { if (SOL.home && SOL.home.refresh) SOL.home.refresh(true); } catch (e) { /* ignore */ } loadBalances(true); }
  var POLL = { ms: 8000, max: 120 };
  function pollArrival(rd, sig, histId) {
    var tries = 0, q = rd.quote;
    (function next() {
      setTimeout(async function () {
        tries++;
        var r = null;
        try { r = await ENG.status(sig, { tool: q.tool, toChainId: q.toChainId }); } catch (e) { r = null; }
        if (r && (r.state === 'done' || r.state === 'partial')) {
          patchHistory(sig, histId, { pendingRecv: false, recvHash: r.recvHash, failed: false });
          var exp = (window.BR_EXPLORERS && window.BR_EXPLORERS[q.toChainId]) || (window.getTHExplorerTx ? window.getTHExplorerTx(q.toChainId) : 'https://etherscan.io/tx/');
          if (r.recvHash && typeof _bsoSetRecvHash === 'function') _bsoSetRecvHash(r.recvHash, exp);
          if (r.recvRaw && typeof _bsoSetToAmt === 'function') _bsoSetToAmt((SOL.formatUnits(r.recvRaw, q.toDecimals) || '') + ' ' + safe(q.toSymbol, 12));
          status(r.state === 'done' ? '✅ Bridge confirmed!' : '✅ Arrived, as a different token than planned. Check your wallet.');
          if (typeof _bsoDone === 'function') _bsoDone(true);
          try { if (typeof brRefreshRecentTx === 'function') brRefreshRecentTx(); } catch (e1) { /* ignore */ }
          refreshHome(); return;
        }
        if (r && r.state === 'refunded') { patchHistory(sig, histId, { pendingRecv: false, failed: true }); status('❌ The bridge refunded your funds. Check your wallet.'); if (typeof _bsoDone === 'function') _bsoDone(false); refreshHome(); return; }
        if (r && r.state === 'failed') { patchHistory(sig, histId, { pendingRecv: false, failed: true }); status('❌ The bridge reported a problem. Funds are normally returned to your wallet. Check History and Solscan.'); if (typeof _bsoDone === 'function') _bsoDone(false); return; }
        if (tries >= POLL.max) { status('⏳ Still on its way. History updates when it arrives.'); return; }
        next();
      }, POLL.ms);
    })();
  }
  function patchHistory(sig, id, patch) {
    try {
      if (typeof window.loadTxHistory !== 'function' || typeof window.saveTxHistory !== 'function') return;
      var all = window.loadTxHistory() || [], hit = false;
      all.forEach(function (t) { if (t && t.type === 'bridge' && ((id && t.id === id) || t.hash === sig)) { Object.keys(patch).forEach(function (k) { t[k] = patch[k]; }); hit = true; } });
      if (hit) window.saveTxHistory(all);
    } catch (e) { /* ignore */ }
  }
  async function execute() {
    if (S.sending) return;
    var rd = S.ready;
    if (!rd) { showError('Review the transfer first.'); return; }
    // an old quote is refreshed first and shown again: the route the person agreed to must be the one that is signed
    if (ENG.age(rd) > ENG.MAX_AGE_MS()) { S.ready = null; showError('The quote expired. Review the transfer again.'); review(); return; }
    if (!sameInputs(rd)) { S.ready = null; showError('The transfer changed after it was checked. Review it again.'); return; }
    S.sending = true; S.ready = null;
    window.brRunning = true; window.brIsSameChain = false;
    try { if (window.OneBGGuard) window.OneBGGuard.txStart(); } catch (e0) { /* ignore */ }
    var labels = { signing: 'Signing…', sending: 'Sending…', confirming: 'Confirming…' };
    setExecBusy(true, 'Preparing…');
    var done = function () {
      S.sending = false; window.brRunning = false;
      try { if (window.OneBGGuard) window.OneBGGuard.txEnd(); } catch (e1) { /* ignore */ }
      setExecBusy(false, 'BRIDGE NOW'); brUpdateExecBtn(!!br.routes.length);
      try { if (typeof window._updateAllToolBadges === 'function') window._updateAllToolBadges(); if (typeof window._bgPillUpdate === 'function') window._bgPillUpdate(); } catch (e2) { /* ignore */ }
    };
    try {
      var res = await ENG.execute(rd, function (stage) { var lb = $('br-exec-label'); if (lb && labels[stage]) lb.textContent = labels[stage]; });
      if (res.status === 'confirmed') {
        br.txHash = res.signature;
        var h = history(rd, res.signature, 'pending');
        window._bsoPendingHistId = h && h.id ? h.id : null;
        overlay(rd, res.signature);
        status('⏳ Waiting for the destination…');
        try { if (typeof brRefreshRecentTx === 'function') brRefreshRecentTx(); } catch (e3) { /* ignore */ }
        refreshHome();
        done();
        pollArrival(rd, res.signature, window._bsoPendingHistId);
        return;
      }
      if (res.status === 'failed') {
        history(rd, res.signature, 'failed');
        overlay(rd, res.signature);
        status('❌ The transfer failed on Solana: ' + ENG.simError(res.err) + ' Nothing was bridged.');
        if (typeof _bsoDone === 'function') _bsoDone(false);
        refreshHome(); done(); return;
      }
      if (res.status === 'notsent') { showError((res.message || 'The transfer didn’t go through.') + ' Nothing was sent. You can review it again.'); done(); return; }
      // unknown: it may still land. Show the link so the person can check before bridging again.
      br.txHash = res.signature;
      var h2 = history(rd, res.signature, 'pending');
      overlay(rd, res.signature);
      status('⏳ Couldn’t confirm it yet. It may still go through. Check Solscan before bridging again.');
      setTimeout(refreshHome, 8000);
      if (h2 && h2.id) window._bsoPendingHistId = h2.id;
      done();
      pollArrival(rd, res.signature, window._bsoPendingHistId);
    } catch (e) {
      showError(ENG.friendlyError(e)); done();
    }
  }

  // ── pending History rows that started on Solana ──
  async function checkHistory(tx) {
    // -> { state, recvHash, recvRaw } | null. A Solana signature is never sent to an EVM status endpoint.
    if (!tx || !tx.hash) return null;
    try { return await ENG.status(tx.hash, { tool: tx.tool || null, toChainId: tx.toChainId || null }); } catch (e) { return null; }
  }

  SOL.on('store:locked', function () {
    S.from = null; S.tokens = []; S.loaded = false; S.lamports = null; S.loadSeq++; S.ready = null; _loading = null;
    if (active()) { br.senderAddr = ''; br.senderKey = ''; br._fromBalance = null; try { brUpdateSenderRow(); paintBalance(); brResetRoutes(); brUpdateExecBtn(false); } catch (e) { /* ignore */ } }
  });
  SOL.on('store:loaded', function () {
    if (active() && !S.from) { setWallet(pickWallet()); try { brUpdateSenderRow(); } catch (e) { /* ignore */ } if (S.from) loadBalances(true); }
  });

  // Success-card icon for a Solana token that has no logo: a tinted letter tile (same idea as the Send / Swap success cards).
  // Returns '' for anything that is not a Solana token, so the EVM icon helper stays in charge. Text is reduced to one safe character.
  var TILE = ['#9945ff', '#14f195', '#3b82f6', '#f59e0b', '#ef4444', '#06b6d4'];
  function iconHtml(tok, size) {
    try {
      if (!tok || tok.logoURI) return '';
      var br_ = window.br, isSolTok = !!tok.sol || (br_ && br_.toToken === tok && br_.toChain && br_.toChain.family === 'svm');
      if (!isSolTok) return '';
      var sym_ = safe(tok.symbol, 12) || '?', ch = /[A-Za-z0-9]/.test(sym_.charAt(0)) ? sym_.charAt(0).toUpperCase() : '?';
      var h = 0, seed = String(tok.address || sym_); for (var i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
      var col = tok.color ? safeColor(String(tok.color).split(',')[0]) : TILE[h % TILE.length];
      var n = Math.max(16, Math.min(64, Number(size) || 36)), r = Math.round(n * 0.3);
      return '<div style="width:' + n + 'px;height:' + n + 'px;border-radius:' + r + 'px;background:' + col + '33;border:1px solid ' + col + '66;display:flex;align-items:center;justify-content:center;font-size:' + Math.round(n * 0.5) + 'px;font-weight:800;color:' + col + ';flex-shrink:0;">' + ch + '</div>';
    } catch (e) { return ''; }
  }

  window.BridgeSol = {
    isSol: isSol, active: active, list: list, chainRow: chainRow, onPick: onPick, flipBlocked: flipBlocked, tokenList: tokenList, renderTokens: renderTokens, filter: filter,
    refreshBalance: refreshBalance, paintBalance: paintBalance, setPct: setPct, onAmount: onAmount, renderPanel: renderPanel, fetchRoutes: fetchRoutes,
    review: review, confirmReady: confirmReady, decorateConfirm: decorateConfirm, execute: execute, recipientHint: recipientHint, recipient: recipient,
    defaultRecipient: defaultRecipient, checkHistory: checkHistory, address: function () { return S.from; }, state: function () { return S; }, POLL: POLL,
    keyOf: keyOf, safe: safe, iconHtml: iconHtml
  };
})();
