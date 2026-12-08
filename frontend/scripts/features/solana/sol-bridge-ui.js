// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: BRIDGE SCREENS (P5)
// Adds the Bridge page to SOL.bridge (engine in sol-bridge.js): token / network pickers, the receiving address (typed,
// pasted or one of your own Ethereum-style wallets), debounced route preview, slippage, review (builds + checks +
// simulates the real transaction), confirm sheet, then progress until the funds arrive. This file never touches a
// Solana secret: signing happens inside SOL.bridge.execute(). The only EVM data read here are the *addresses* of your
// own wallets (derived and dropped at once, see ownEvm()). Everything from the network is written with textContent.
// Markup: html-src/partials/solana/sol-bridge-overlays.html, styles: styles/features/solana/sol-bridge.css.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL, ENG = SOL && SOL.bridge;
  if (!SOL || !ENG || ENG.open) return;

  var UI = { quoteDelay: 800, refreshMs: 30000, pollMs: 8000, pollMax: 120 }; // timings (the selftest shortens them)
  var SLIP_KEY = 'one_sol_bridge_slip_v1', DEST_KEY = 'one_sol_bridge_dest_v1', LOSS_WARN = 1, LOSS_BAD = 5, LOSS_BLOCK = 25;
  var SLIPS = [{ id: 'auto', label: 'Auto', bps: null }, { id: '50', label: '0.5%', bps: 50 }, { id: '100', label: '1%', bps: 100 }, { id: '300', label: '3%', bps: 300 }];
  var ZERO = BigInt(0);
  var SOL_RESERVE = BigInt(20000000);      // kept in the wallet on Max (bridge fees + deposits), on top of the rent minimum
  var LOW_SOL = BigInt(10000000);          // below this a note warns that fees + deposits may not be covered
  var WALLET_LIST_MAX = 20;
  var S = null; // state while the page is open

  function $(id) { return document.getElementById(id); }
  function toast(msg, icon) { try { if (typeof window.showToast === 'function') window.showToast(msg, icon || 'info'); } catch (e) { /* ignore */ } }
  function buzz() { try { if (typeof window.haptic === 'function') window.haptic(); } catch (e) { /* ignore */ } }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = String(text); return n; }
  function clear(n) { if (n) n.textContent = ''; }
  function icon(name) { return el('span', 'material-icons-round', name); }
  function safeColor(c) { return (typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c)) ? c : '#6b7280'; }
  function sym(t) { return SOL.tokens.cleanText(t && t.symbol, 12) || '?'; }
  function mintOf(t) { return t.native ? 'native' : t.mint; }
  function recvKey(t) { return t.native ? 'native' : String(t.address).toLowerCase(); }

  // ── numbers ──
  function fmtUi(raw, dec, maxFrac) {
    var s = SOL.formatUnits(raw, dec);
    if (s === null) return '—';
    var i = s.indexOf('.');
    if (i >= 0 && maxFrac != null && s.length - i - 1 > maxFrac) s = s.slice(0, i + 1 + maxFrac).replace(/\.?0+$/, '');
    return s;
  }
  function priceOf(t) {
    var m = S && S.prices && S.prices[t.native ? SOL.MINTS.wsol : t.mint];
    return (m && typeof m.usd === 'number' && isFinite(m.usd) && m.usd > 0) ? m.usd : null;
  }
  function usdFmt(v) { return v == null ? '' : '≈ $' + (v >= 1 ? v.toFixed(2) : v.toPrecision(2)); }
  function payUsdText(raw) {
    var p = priceOf(S.pay), ui = parseFloat(SOL.formatUnits(raw, S.pay.decimals));
    return (p !== null && isFinite(ui)) ? usdFmt(p * ui) : '';
  }
  function fmtRate(inRaw, inDec, outRaw, outDec) {
    var a = parseFloat(SOL.formatUnits(inRaw, inDec)), b = parseFloat(SOL.formatUnits(outRaw, outDec));
    if (!isFinite(a) || !isFinite(b) || a <= 0) return '—';
    var r = b / a;
    return String(parseFloat(r >= 1000 ? r.toFixed(2) : r.toPrecision(5)));
  }
  function fmtDuration(sec) {
    if (sec == null) return '—';
    if (sec < 60) return '< 1 min';
    var m = Math.round(sec / 60);
    return m < 60 ? '≈ ' + m + ' min' : '≈ ' + Math.round(m / 6) / 10 + ' h';
  }
  function lossPct(q) {
    if (!q || q.inUsd == null || q.outUsd == null || !(q.inUsd > 0)) return null;
    var p = (q.inUsd - q.outUsd) / q.inUsd * 100;
    return p < 0 ? 0 : p;
  }
  function lossText(p) { return p == null ? '—' : (p < 0.1 ? '< 0.1%' : p.toFixed(p < 10 ? 1 : 0) + '%'); }
  function lossClass(p) { return p >= LOSS_BAD ? 'sol-bad' : (p >= LOSS_WARN ? 'sol-warn' : ''); }

  // ── settings ──
  function savedSlip() { try { var v = localStorage.getItem(SLIP_KEY); if (SLIPS.some(function (x) { return x.id === v; })) return v; } catch (e) { /* ignore */ } return 'auto'; }
  function slipBps() { var o = SLIPS.filter(function (x) { return x.id === S.slip; })[0]; return o ? o.bps : null; }
  function savedDest() { try { var d = JSON.parse(localStorage.getItem(DEST_KEY)); if (d && typeof d === 'object') return d; } catch (e) { /* ignore */ } return null; }
  function saveDest() { try { localStorage.setItem(DEST_KEY, JSON.stringify({ chainId: S.toChain.id, token: S.toTok.native ? 'native' : S.toTok.address })); } catch (e) { /* ignore */ } }

  // ── icons ──
  function circle(size, col, text) {
    var ic = el('div', ''); col = safeColor(col);
    ic.style.cssText = 'width:' + size + 'px;height:' + size + 'px;border-radius:50%;overflow:hidden;display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:' + Math.round(size * 0.42) + 'px;font-weight:700;background:' + col + '22;color:' + col + ';';
    ic.textContent = text; return ic;
  }
  function makeIcon(t, size) {
    var ic = circle(size, t.color, t.native ? '◎' : sym(t).slice(0, 2).toUpperCase());
    if (t.native && SOL.CHAIN.logoURI) {
      var img = new Image(); img.width = size; img.height = size; img.alt = '';
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
      img.onerror = function () { if (img.parentNode) img.parentNode.removeChild(img); ic.textContent = '◎'; };
      img.src = SOL.CHAIN.logoURI; ic.textContent = ''; ic.appendChild(img);
    }
    return ic;
  }
  function recvIcon(t, size) { return circle(size, '#627eea', sym(t).slice(0, 2).toUpperCase()); }
  function chainIcon(c, size) { return circle(size, c.color, c.emoji); }
  function walletName(addr) {
    var f = SOL.store.findAddress ? SOL.store.findAddress(addr) : null; if (!f) return null;
    var g = SOL.store.getGroup(f.groupId), w = g && g.wallets[f.walletIdx];
    return ((g && g.name) || 'Solana') + ' · ' + ((w && w.label) ? w.label : ('Wallet ' + (f.walletIdx + 1)));
  }

  // ── your own Ethereum-style wallets (addresses only) ──
  // The EVM store keeps private keys. This reads them only to compute the public address and returns addresses and
  // names; no key is stored in the page state or written anywhere. Only the group linked to the selected Solana
  // wallet group is used, at most WALLET_LIST_MAX wallets.
  function ownEvm() {
    var out = [];
    try {
      var sel = SOL.store.getSelected(), sg = sel && SOL.store.getGroup(sel.groupId), linked = sg && sg.linkedGroupId;
      if (!linked || typeof window.loadWalletGroups !== 'function' || !window.ethers) return out;
      var groups = window.loadWalletGroups() || [], g = null;
      for (var i = 0; i < groups.length; i++) if (groups[i] && groups[i].id === linked) { g = groups[i]; break; }
      if (!g || !Array.isArray(g.keys)) return out;
      for (var n = 0; n < g.keys.length && out.length < WALLET_LIST_MAX; n++) {
        var k = g.keys[n]; if (typeof k !== 'string' || !k) continue;
        var a = null;
        try { a = window.ethers.computeAddress(k.indexOf('0x') === 0 ? k : '0x' + k); } catch (e) { a = null; }
        k = null;
        if (a) out.push({ address: a, label: (g.labels && typeof g.labels[n] === 'string' && g.labels[n]) ? SOL.tokens.cleanText(g.labels[n], 24) : ('Wallet ' + (n + 1)), idx: n, group: SOL.tokens.cleanText(g.name, 24) });
      }
    } catch (e2) { return []; }
    return out;
  }

  // ── token model ──
  function isLoaded() { return !!S && S.loaded && !!S.pay; }
  function nativeRow(lamports) { return { native: true, mint: null, symbol: 'SOL', name: 'Solana', decimals: 9, program: null, amountRaw: lamports, color: '#9945ff' }; }
  function recvTokens() {
    var list = S.toChain.tokens.slice();
    (S.extraRecv || []).forEach(function (t) { if (t.chainId === S.toChain.id && !list.some(function (x) { return recvKey(x) === recvKey(t); })) list.push(t); });
    return list;
  }

  // ── rendering ──
  function renderFrom() {
    var n = $('sol-br-from-name'), a = $('sol-br-from-addr');
    if (n) n.textContent = S ? (walletName(S.from) || 'Solana wallet') : '';
    if (a) a.textContent = S ? S.from : '';
  }
  function renderPill(prefix, t, emptyText, maker) {
    var ic = $('sol-br-' + prefix + '-icon'), s = $('sol-br-' + prefix + '-sym');
    if (ic) { clear(ic); if (t) ic.appendChild(maker(t, 22)); }
    if (s) s.textContent = t ? sym(t) : emptyText;
  }
  function renderNet() {
    var ic = $('sol-br-net-icon'), nm = $('sol-br-net-name');
    if (ic) { clear(ic); if (S && S.toChain) ic.appendChild(chainIcon(S.toChain, 22)); }
    if (nm) nm.textContent = S && S.toChain ? S.toChain.name : 'Select network';
    var lab = $('sol-br-dest-label'); if (lab) lab.textContent = S && S.toChain ? 'Receiving address on ' + S.toChain.name : 'Receiving address';
  }
  function renderBalance() {
    var b = $('sol-br-bal'); if (!b) return;
    if (!isLoaded()) { b.textContent = S && S.loadFailed ? 'Couldn’t load your balance' : 'Loading balance…'; return; }
    b.textContent = 'Balance ' + fmtUi(S.pay.amountRaw, S.pay.decimals, 6) + ' ' + sym(S.pay);
  }
  function renderAmounts() {
    var pu = $('sol-br-pay-usd'), ru = $('sol-br-recv-usd'), ra = $('sol-br-recv-amt');
    if (pu) pu.textContent = (isLoaded() && S.amountRaw != null) ? payUsdText(S.amountRaw) : '';
    var q = S && S.quote;
    if (ra) { ra.textContent = q ? fmtUi(q.outRaw, q.toDecimals, 8) : '0'; ra.className = 'send-amount-input sol-sw-recv-amt' + (q ? '' : ' empty'); }
    if (ru) ru.textContent = q ? usdFmt(q.outUsd) : '';
  }
  function renderDest() {
    var inp = $('sol-br-dest'), hint = $('sol-br-dest-hint'), wb = $('sol-br-wallets-btn');
    if (inp && S && inp.value !== S.destStr) inp.value = S.destStr;
    if (wb) wb.style.display = S && S.evmWallets && S.evmWallets.length ? '' : 'none';
    if (!hint || !S) return;
    hint.className = 'sol-send-hint';
    if (!S.destStr) { hint.textContent = 'Paste the address you control on ' + (S.toChain ? S.toChain.name : 'the other network') + '. A Solana address does not work here.'; return; }
    if (!S.destOk) { hint.className = 'sol-send-hint err'; hint.textContent = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(S.destStr) ? 'That is a Solana address. Enter an Ethereum-style address (0x…).' : 'Not a valid Ethereum-style address (0x… with 40 characters).'; return; }
    var own = (S.evmWallets || []).filter(function (w) { return w.address === S.destOk; })[0];
    hint.textContent = own ? 'Your wallet: ' + own.label : 'Not one of your wallets. Make sure you control this address.';
  }
  function renderSlip() {
    var box = $('sol-br-slip'), hint = $('sol-br-slip-hint'); if (!box) return;
    clear(box);
    SLIPS.forEach(function (o) {
      var b = el('button', 'sol-tier' + (S && S.slip === o.id ? ' on' : '')); b.type = 'button';
      b.setAttribute('aria-label', 'Slippage ' + o.label);
      b.appendChild(el('span', 'sol-tier-n', o.label));
      b.onclick = function () { setSlip(o.id); };
      box.appendChild(b);
    });
    if (hint) hint.textContent = S && S.slip === 'auto' ? 'The bridge service picks a slippage that gives the transfer the best chance to succeed.' : (S && slipBps() >= 300 ? 'High slippage: the final amount can be lower than shown.' : '');
  }
  function addNote(box, kind, iconName, text) {
    var n = el('div', 'sol-send-note' + (kind ? ' ' + kind : '')); n.appendChild(icon(iconName)); n.appendChild(el('span', '', text)); box.appendChild(n);
  }
  function row(box, label, value, cls) {
    var r = el('div', 'sol-cf-row'); r.appendChild(el('span', '', label)); r.appendChild(el('span', cls || '', value)); box.appendChild(r);
  }
  function routeText(q) { return q.toolName + (q.steps.length ? ' · ' + q.steps.join(', ') : ''); }
  function renderDetails() {
    var box = $('sol-br-details'); if (!box) return;
    clear(box);
    var q = S && S.quote;
    if (!q || !S.pay) { box.style.display = 'none'; return; }
    box.style.display = '';
    row(box, 'Rate', '1 ' + sym(S.pay) + ' ≈ ' + fmtRate(q.inRaw, S.pay.decimals, q.outRaw, q.toDecimals) + ' ' + q.toSymbol);
    var lp = lossPct(q); if (lp !== null) row(box, 'Value lost to fees', lossText(lp), lossClass(lp));
    row(box, 'Minimum received', fmtUi(q.minOutRaw, q.toDecimals, 8) + ' ' + q.toSymbol);
    row(box, 'Estimated time', fmtDuration(q.executionSec));
    if (q.feeUsd !== null) row(box, 'Bridge fees', usdFmt(q.feeUsd));
    row(box, 'Route', routeText(q));
  }
  function renderNotes() {
    var box = $('sol-br-notes'); if (!box) return; clear(box);
    if (!S) return;
    if (S.toTok && S.toTok.unknown) addNote(box, 'warn', 'help_outline', sym(S.toTok) + ' isn’t on the default list. Check the token address before you bridge.');
    if (S.pay && S.lamports != null && S.lamports < LOW_SOL) addNote(box, 'warn', 'warning_amber', 'You have little SOL left. A bridge needs SOL for network fees and small refundable deposits.');
    if (S.quote) {
      var lp = lossPct(S.quote);
      if (lp !== null && lp >= LOSS_BAD) addNote(box, 'warn', 'warning_amber', 'You would receive much less value than you send. Try a different amount or token.');
      if (S.quote.denied && S.quote.denied.length) addNote(box, '', 'info', 'Some routes were skipped because their transactions can’t be checked here yet.');
    }
  }
  function setStatus(text, kind) { var s = $('sol-br-status'); if (!s) return; s.textContent = text || ''; s.className = 'send-status' + (text ? ' show ' + (kind || '') : ''); }
  function amountState() {
    S.amountRaw = null;
    if (!S.amountStr) return { code: 'amount', label: 'Enter an amount' };
    var raw = SOL.parseUnits(S.amountStr, S.pay.decimals);
    if (raw === null) return { code: 'decimals', label: 'Too many decimals', hint: S.pay.decimals === 0 ? 'This token has no decimals.' : 'This token allows up to ' + S.pay.decimals + ' decimals.' };
    S.amountRaw = raw;
    if (raw === ZERO) return { code: 'amount', label: 'Enter an amount' };
    if (raw > S.pay.amountRaw) return { code: 'balance', label: 'Not enough ' + sym(S.pay) };
    return { code: 'ok' };
  }
  function computeLabel() {
    if (!S) return { label: 'Enter an amount', ok: false };
    if (!isLoaded()) return { label: S.loadFailed ? 'Balance unavailable' : 'Loading…', ok: false };
    if (!S.toChain || !S.toTok) return { label: 'Select a network', ok: false };
    var a = amountState();
    if (a.code === 'amount') return { label: a.label, ok: false };
    if (a.code !== 'ok') return { label: a.label, ok: false, hint: a.hint };
    if (!S.destStr) return { label: 'Enter receiving address', ok: false };
    if (!S.destOk) return { label: 'Invalid address', ok: false };
    if (S.preparing) return { label: 'Checking…', ok: false };
    if (S.quoting && !S.quote) return { label: 'Finding a route…', ok: false };
    if (S.quoteErr) return { label: 'Can’t bridge', ok: false };
    if (!S.quote) return { label: 'Finding a route…', ok: false };
    var lp = lossPct(S.quote);
    if (lp !== null && lp >= LOSS_BLOCK) return { label: 'Too much value lost', ok: false, hint: 'This route would lose ' + lossText(lp) + ' of the value. Try a larger amount or another token.' };
    return { label: 'Review', ok: true };
  }
  function renderBtn() {
    var st = computeLabel(), b = $('sol-br-btn'), l = $('sol-br-btn-label');
    if (l) l.textContent = st.label;
    if (b) b.disabled = !st.ok || !!S.sending || !!S.preparing;
    if (st.hint) setStatus(st.hint, 'error');
    else if (S && S.quoteErr && !S.quoting) setStatus(S.quoteErr, 'error');
    else if (S && S.msg) setStatus(S.msg.text, S.msg.kind);
    else setStatus('');
    return st;
  }
  function renderAll() {
    if (!S) return;
    renderFrom(); renderPill('pay', S.pay, 'SOL', makeIcon); renderNet(); renderPill('recv', S.toTok, 'Select', recvIcon); renderBalance(); renderAmounts(); renderDest(); renderSlip(); renderDetails(); renderNotes(); renderBtn();
  }

  // ── loading balances ──
  async function loadBalances() {
    var from = S.from, seq = ++S.loadSeq;
    S.loadFailed = false; S.loaded = false; renderAll();
    var lamports = null, byMint = null;
    try { lamports = await SOL.rpc.getBalance(from); } catch (e) { lamports = null; }
    try { byMint = (await SOL.tokens.fetchAccounts(from)).byMint; } catch (e2) { byMint = null; }
    if (!S || S.from !== from || seq !== S.loadSeq) return;
    if (lamports === null) { S.loadFailed = true; renderAll(); setStatus('Couldn’t load your balance. Check your connection.', 'error'); return; }
    S.lamports = lamports;
    var list = [nativeRow(lamports)];
    if (byMint) SOL.tokens.buildRows(byMint).forEach(function (r) {
      if (r.decimals == null || !(r.amountRaw > ZERO)) return;
      list.push({ native: false, mint: r.mint, symbol: r.symbol, name: r.name, decimals: r.decimals, program: r.program, amountRaw: r.amountRaw, color: r.color, unknown: !!r.unknown });
    });
    S.tokens = list;
    var keep = S.pay ? list.filter(function (t) { return mintOf(t) === mintOf(S.pay); })[0] : null;
    S.pay = keep || list[0];
    S.loaded = true;
    renderAll(); scheduleQuote(0); loadPrices(seq);
  }
  async function loadPrices(seq) {
    try {
      var mints = [SOL.MINTS.wsol]; (S.tokens || []).forEach(function (t) { if (t.mint) mints.push(t.mint); });
      var r = await SOL.prices.get(mints);
      if (!S || seq !== S.loadSeq) return;
      S.prices = r && r.map ? r.map : {}; renderAmounts();
    } catch (e) { /* no prices: the USD lines stay empty */ }
  }

  // ── route preview (debounced; stale answers are dropped by the sequence number) ──
  function stopTimers() { if (S) { clearTimeout(S.qtimer); clearTimeout(S.rtimer); } }
  function reqObj() {
    return { fromToken: S.pay.native ? 'native' : S.pay.mint, amountRaw: S.amountRaw, toChainId: S.toChain.id, toToken: S.toTok.native ? 'native' : S.toTok.address,
      toAddress: S.destOk, taker: S.from, slippageBps: slipBps(), toDecimalsHint: S.toTok.decimals };
  }
  function scheduleQuote(delay) {
    if (!S) return;
    stopTimers();
    S.quote = null; S.quoteErr = null; S.msg = null; S.quoteSeq++;
    var st = computeLabel();
    if (!isLoaded() || !S.toChain || !S.toTok || S.amountRaw == null || S.amountRaw === ZERO || !S.destOk || st.label === 'Not enough ' + sym(S.pay) || st.label === 'Too many decimals') { S.quoting = false; renderAll(); return; }
    S.quoting = true; renderAll();
    S.qtimer = setTimeout(function () { fetchQuote(false); }, delay == null ? UI.quoteDelay : delay);
  }
  async function fetchQuote(refresh) {
    if (!S) return;
    var seq = ++S.quoteSeq;
    if (!refresh) S.quoting = true;
    try {
      var q = await ENG.quote(reqObj());
      if (!S || seq !== S.quoteSeq) return;
      S.quote = q; S.quoteErr = null; S.quoting = false;
    } catch (e) {
      if (!S || seq !== S.quoteSeq) return;
      if (!refresh) S.quote = null;
      S.quoting = false; S.quoteErr = ENG.friendlyError(e);
    }
    renderAll();
    clearTimeout(S.rtimer);
    if (S && !S.sending && !S.preparing && !S.ready) S.rtimer = setTimeout(function () { if (S && !S.sending && !S.preparing && !S.ready) fetchQuote(true); }, UI.refreshMs);
  }

  // ── inputs ──
  function setAmountRaw(raw) {
    S.amountStr = raw > ZERO ? SOL.formatUnits(raw, S.pay.decimals) : ''; S.amountRaw = raw;
    var inp = $('sol-br-amount'); if (inp) inp.value = S.amountStr;
  }
  function onAmount(inp) {
    if (!S) return;
    var v = String(inp.value || '').replace(/,/g, '.').replace(/[^0-9.]/g, ''), dot = v.indexOf('.');
    if (dot >= 0) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, '');
    if (v !== inp.value) inp.value = v;
    S.amountStr = v; scheduleQuote();
  }
  function spendable() {
    var t = S.pay; if (!t.native) return t.amountRaw;
    var v = t.amountRaw - BigInt(SOL.RENT_EXEMPT_SYSTEM) - SOL_RESERVE;
    return v > ZERO ? v : ZERO;
  }
  function setPct(p) {
    if (!isLoaded() || S.sending) return;
    var sp = spendable(), raw = p >= 100 ? sp : (sp * BigInt(p)) / BigInt(100);
    setAmountRaw(raw);
    if (raw === ZERO) { S.msg = { text: S.pay.native ? 'Not enough SOL to cover the bridge fees and the minimum balance Solana keeps.' : 'Nothing to bridge.', kind: 'error' }; renderAll(); return; }
    buzz(); scheduleQuote(0);
  }
  function setSlip(id) {
    if (!S || S.sending) return;
    S.slip = id; try { localStorage.setItem(SLIP_KEY, id); } catch (e) { /* ignore */ }
    buzz(); renderSlip(); scheduleQuote(0);
  }
  function onDest(inp) {
    if (!S) return;
    S.destStr = String(inp.value || '').trim(); S.destOk = ENG.evmAddress(S.destStr); S.destTouched = true;
    renderDest(); scheduleQuote();
  }
  function setDest(addr, touched) {
    S.destStr = addr || ''; S.destOk = ENG.evmAddress(S.destStr); S.destTouched = !!touched;
    var inp = $('sol-br-dest'); if (inp) inp.value = S.destStr;
  }
  async function pasteDest() {
    if (!S || S.sending) return;
    try {
      var txt = await navigator.clipboard.readText();
      setDest(String(txt || '').trim(), true); renderDest(); scheduleQuote(0);
    } catch (e) { toast('Paste the address into the box', 'info'); }
  }
  function defaultDest() {
    var sel = SOL.store.getSelected(), w = S.evmWallets || [];
    if (!sel || !w.length) return '';
    var aligned = w.filter(function (x) { return x.idx === sel.idx; })[0];
    return (aligned || w[0]).address;
  }

  // ── sheets: tokens, networks, own wallets ──
  function closeSheets() { ['sol-br-token-overlay', 'sol-br-chain-overlay', 'sol-br-wallet-overlay'].forEach(function (id) { var o = $(id); if (o) o.classList.remove('open'); }); }
  function sheetRow(box, iconNode, name, sub, on, onclick) {
    var r = el('div', 'sol-wp-row' + (on ? ' on' : ''));
    r.appendChild(iconNode);
    var tx = el('div', 'sol-wp-txt'); tx.appendChild(el('div', 'sol-wp-name', name)); tx.appendChild(el('div', 'sol-wp-addr', sub || ''));
    r.appendChild(tx);
    if (on) r.appendChild(icon('check'));
    r.onclick = onclick; box.appendChild(r);
  }
  function openTokens(which) {
    var ov = $('sol-br-token-overlay'), box = $('sol-br-token-list'); if (!ov || !box || !isLoaded() || S.sending) return;
    S.pickFor = which === 'recv' ? 'recv' : 'pay';
    var title = $('sol-br-token-title'); if (title) title.textContent = S.pickFor === 'pay' ? 'Send' : 'Receive on ' + S.toChain.name;
    var aw = $('sol-br-addr-wrap'); if (aw) aw.style.display = S.pickFor === 'recv' ? '' : 'none';
    var ah = $('sol-br-taddr-hint'); if (ah) ah.textContent = '';
    var ai = $('sol-br-taddr'); if (ai) ai.value = '';
    clear(box);
    if (S.pickFor === 'pay') {
      S.tokens.forEach(function (t) {
        var on = mintOf(t) === mintOf(S.pay);
        sheetRow(box, makeIcon(t, 30), sym(t) + (t.unknown ? ' · unverified' : ''), fmtUi(t.amountRaw, t.decimals, 6) + ' ' + sym(t), on, function () { pickPay(t); });
      });
    } else {
      recvTokens().forEach(function (t) {
        var on = recvKey(t) === recvKey(S.toTok);
        sheetRow(box, recvIcon(t, 30), sym(t) + (t.unknown ? ' · unverified' : ''), t.native ? 'Native' : SOL.short(t.address, 6), on, function () { pickRecv(t); });
      });
    }
    ov.classList.add('open'); buzz();
  }
  function pickPay(t) {
    if (!S) return;
    closeSheets();
    S.pay = t; S.amountStr = ''; S.amountRaw = null; var inp = $('sol-br-amount'); if (inp) inp.value = '';
    loadPrices(S.loadSeq); scheduleQuote(0);
  }
  function pickRecv(t) {
    if (!S) return;
    closeSheets(); S.toTok = t; saveDest(); scheduleQuote(0);
  }
  async function addToken() {
    var inp = $('sol-br-taddr'), hint = $('sol-br-taddr-hint'); if (!S || !inp) return;
    var a = ENG.evmAddress(inp.value);
    if (!a) { if (hint) hint.textContent = 'That is not a valid token address (0x…).'; return; }
    var known = recvTokens().filter(function (t) { return !t.native && t.address.toLowerCase() === a.toLowerCase(); })[0];
    if (known) { pickRecv(known); return; }
    if (hint) hint.textContent = 'Checking…';
    var info;
    try { info = await ENG.tokenInfo(S.toChain.id, a); } catch (e) { if (hint) hint.textContent = ENG.friendlyError(e); return; }
    if (!S) return;
    var t = { symbol: info.symbol, name: info.name, address: info.address, decimals: info.decimals, unknown: true, chainId: info.chainId };
    S.extraRecv = S.extraRecv || []; if (S.extraRecv.length < 10) S.extraRecv.push(t);
    pickRecv(t);
  }
  function openChains() {
    var ov = $('sol-br-chain-overlay'), box = $('sol-br-chain-list'); if (!ov || !box || !isLoaded() || S.sending) return;
    clear(box);
    ENG.CHAINS.forEach(function (c) {
      sheetRow(box, chainIcon(c, 30), c.name, '', S.toChain && S.toChain.id === c.id, function () { pickChain(c); });
    });
    ov.classList.add('open'); buzz();
  }
  function pickChain(c) {
    if (!S) return;
    closeSheets();
    if (!S.toChain || S.toChain.id !== c.id) {
      S.toChain = c;
      // keep the kind of token (native / USDC / USDT) when the new network has it, otherwise USDC, otherwise the first
      var want = S.toTok ? (S.toTok.native ? 'native' : S.toTok.symbol) : 'USDC';
      S.toTok = c.tokens.filter(function (x) { return want === 'native' ? x.native : (!x.native && x.symbol === want); })[0] || c.tokens.filter(function (x) { return x.symbol === 'USDC'; })[0] || c.tokens[0];
      saveDest();
    }
    scheduleQuote(0);
  }
  function openWallets() {
    var ov = $('sol-br-wallet-overlay'), box = $('sol-br-wallet-list'); if (!ov || !box || !S || S.sending) return;
    clear(box);
    var hint = $('sol-br-wallet-hint'); if (hint) hint.textContent = '';
    (S.evmWallets || []).forEach(function (w) {
      sheetRow(box, circle(30, '#627eea', '⟠'), w.label, w.address, S.destOk === w.address, function () { closeSheets(); setDest(w.address, true); renderDest(); scheduleQuote(0); });
    });
    if (!(S.evmWallets || []).length && hint) hint.textContent = 'This Solana wallet group has no linked Ethereum-style wallets. Paste an address instead.';
    ov.classList.add('open'); buzz();
  }

  // ── pickers / open / close ──
  function pickFrom() { if (S && !S.sending && SOL.home && SOL.home.openPicker) SOL.home.openPicker(); }
  function selection() {
    if (!SOL.store.isLoaded()) return null;
    var sel = SOL.store.getSelected(); if (sel) return sel;
    var gs = SOL.store.getGroups();
    for (var i = 0; i < gs.length; i++) { if (gs[i].count > 0 && SOL.store.setSelected(gs[i].id, 0)) return SOL.store.getSelected(); }
    return null;
  }
  function pickInitial(cid, tokenKey) {
    var c = ENG.chainById(cid) || ENG.chainById(8453) || ENG.CHAINS[0], t = null;
    if (tokenKey && tokenKey !== 'native') t = c.tokens.filter(function (x) { return !x.native && x.address.toLowerCase() === String(tokenKey).toLowerCase(); })[0] || null;
    if (!t) t = c.tokens.filter(function (x) { return x.symbol === 'USDC'; })[0] || c.tokens[0];
    return { chain: c, tok: t };
  }
  // open({ amount? })
  function open(opts) {
    opts = opts || {};
    if (!SOL.enabled()) { toast('Solana is switched off', 'info'); return false; }
    var ov = $('sol-bridge-overlay'); if (!ov) return false;
    var sel = selection();
    if (!sel) { toast('Add a Solana wallet first', 'info'); return false; }
    if (S && S.sending) { ov.classList.add('open'); return true; }
    var d = savedDest() || {}, init = pickInitial(d.chainId, d.token);
    S = { from: sel.address, tokens: [], extraRecv: [], pay: null, toChain: init.chain, toTok: init.tok, destStr: '', destOk: null, destTouched: false, evmWallets: [],
      amountStr: '', amountRaw: null, slip: savedSlip(), quote: null, quoting: false, quoteErr: null, quoteSeq: 0, loadSeq: 0,
      qtimer: null, rtimer: null, loaded: false, loadFailed: false, lamports: null, prices: {}, sending: false, preparing: false, prepSeq: 0, ready: null, msg: null, pickFor: 'pay', sent: null };
    S.evmWallets = ownEvm();
    var dd = defaultDest(); if (dd) setDest(dd, false);
    var a = $('sol-br-amount'); if (a) a.value = '';
    var di = $('sol-br-dest'); if (di) di.value = S.destStr;
    renderAll(); ov.classList.add('open'); buzz(); loadBalances();
    return true;
  }
  function stopProgress() { if (S && S.pollTimer) { clearTimeout(S.pollTimer); S.pollTimer = null; } }
  function close() {
    if (S && S.sending) { toast('Bridging… please wait', 'info'); return; }
    ['sol-bridge-overlay', 'sol-br-token-overlay', 'sol-br-chain-overlay', 'sol-br-wallet-overlay', 'sol-br-confirm-overlay'].forEach(function (id) { var o = $(id); if (o) o.classList.remove('open'); });
    if (S) { stopTimers(); stopProgress(); }
    S = null;
  }
  function isOpen() { return !!S; }
  // Home Bridge button: on the Solana pill it opens this page (true = handled, the EVM bridge page stays closed)
  function fromHome() {
    if (!(SOL.home && typeof SOL.home.isActive === 'function' && SOL.home.isActive())) return false;
    try { open(); } catch (e) { toast('Bridge couldn’t open', 'error'); }
    return true;
  }

  // ── review: build, inspect and simulate the real transaction, then show the confirm sheet ──
  function setCfStatus(text, kind) { var s = $('sol-brcf-status'); if (!s) return; s.textContent = text || ''; s.className = 'send-status' + (text ? ' show ' + (kind || '') : ''); }
  function setCfLink(sig, addr) {
    var a = $('sol-brcf-link'); if (!a) return;
    if (sig && /^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(sig)) { a.href = SOL.CHAIN.explorerTx + sig; a.style.display = ''; }
    else if (addr && SOL.isAddress(addr)) { a.href = SOL.CHAIN.explorerAddr + addr; a.style.display = ''; }
    else { a.removeAttribute('href'); a.style.display = 'none'; }
  }
  function setCfLink2(hash) {
    var a = $('sol-brcf-link2'); if (!a) return;
    if (hash && /^0x[0-9a-fA-F]{64}$/.test(hash) && S && S.toChain) { a.href = S.toChain.explorerTx + hash; a.style.display = ''; }
    else { a.removeAttribute('href'); a.style.display = 'none'; }
  }
  function feeText(ready) {
    var x = ready.sim.extraLamports;
    return x > ZERO ? '≈ ' + fmtUi(x, 9, 6) + ' SOL' : '≈ ' + fmtUi(BigInt(5000) * BigInt(ready.chk.nReq) + ready.chk.prioLamports, 9, 6) + ' SOL';
  }
  function fillConfirm(ready) {
    var q = ready.quote, pay = S.pay, ch = S.toChain;
    var t = $('sol-brcf-title'); if (t) t.textContent = 'Confirm bridge';
    $('sol-brcf-pay').textContent = fmtUi(q.inRaw, pay.decimals) + ' ' + sym(pay);
    $('sol-brcf-pay-usd').textContent = payUsdText(q.inRaw);
    var rl = $('sol-brcf-recv-label'); if (rl) rl.textContent = 'You receive on ' + ch.name + ' (estimated)';
    $('sol-brcf-recv').textContent = fmtUi(q.outRaw, q.toDecimals, 8) + ' ' + q.toSymbol;
    $('sol-brcf-recv-usd').textContent = usdFmt(q.outUsd);
    $('sol-brcf-dest').textContent = ready.req.toAddress;
    var box = $('sol-brcf-rows'); clear(box);
    row(box, 'From', 'Solana');
    row(box, 'To', ch.name);
    row(box, 'Rate', '1 ' + sym(pay) + ' ≈ ' + fmtRate(q.inRaw, pay.decimals, q.outRaw, q.toDecimals) + ' ' + q.toSymbol);
    row(box, 'Minimum received', fmtUi(q.minOutRaw, q.toDecimals, 8) + ' ' + q.toSymbol);
    var lp = lossPct(q); if (lp !== null) row(box, 'Value lost to fees', lossText(lp), lossClass(lp));
    row(box, 'Estimated time', fmtDuration(q.executionSec));
    if (q.feeUsd !== null) row(box, 'Bridge fees', usdFmt(q.feeUsd));
    row(box, 'Route', routeText(q));
    row(box, 'Slippage', S.slip === 'auto' ? 'Auto' + (q.slippage != null ? ' (' + (Math.round(q.slippage * 10000) / 100) + '%)' : '') : (slipBps() / 100) + '%');
    row(box, 'Solana fee + deposits', feeText(ready));
    var w = $('sol-brcf-warn'); clear(w);
    addNote(w, 'warn', 'report_problem', 'Check the address and the network. Funds sent to an address you don’t control, or on the wrong network, can’t be recovered.');
    if (ready.sim.newAccounts > 0) addNote(w, '', 'info', 'This transfer opens ' + ready.sim.newAccounts + ' token account' + (ready.sim.newAccounts > 1 ? 's' : '') + ' in your wallet. Each needs a one-time deposit of about 0.002 SOL that you can get back by closing the account.');
    if (lp !== null && lp >= LOSS_BAD) addNote(w, 'warn', 'warning_amber', 'You would receive much less value than you send.');
    if (S.toTok.unknown) addNote(w, 'warn', 'help_outline', sym(S.toTok) + ' isn’t on the default list. Make sure this is the token you want.');
    if (ready.chk.usesLookupTables) addNote(w, '', 'info', 'Some accounts of this route are loaded from lookup tables. Your balances were checked in a test run, but those accounts were not.');
    addNote(w, '', 'verified_user', 'Checked before signing: the transaction only calls bridge programs and, in a test run, moves nothing but what is shown.');
    setCfStatus(''); setCfLink(null); setCfLink2(null);
    var b = $('sol-brcf-btn'), l = $('sol-brcf-btn-label'), c = $('sol-brcf-cancel');
    if (b) b.disabled = false; if (l) l.textContent = 'Confirm bridge'; if (c) { c.disabled = false; c.style.display = ''; }
  }
  async function review() {
    if (!S || S.sending || S.preparing) return;
    var st = computeLabel(); if (!st.ok || !S.quote) return;
    var seq = ++S.prepSeq; S.preparing = true; S.msg = null; S.closeOnly = false; stopTimers(); renderAll();
    var ready = null, failure = null;
    try { ready = await ENG.prepare(reqObj()); } catch (e) { failure = e; }
    if (!S || seq !== S.prepSeq) return;
    S.preparing = false;
    if (failure) { S.ready = null; S.msg = { text: ENG.friendlyError(failure), kind: 'error' }; renderAll(); fetchQuote(true); return; }
    S.ready = ready; fillConfirm(ready);
    var ov = $('sol-br-confirm-overlay'); if (ov) ov.classList.add('open');
    renderAll(); buzz();
  }
  function closeConfirm() {
    if (S && S.sending) return;
    if (S && (S.unknown || S.sent)) { close(); return; }   // after sending the sheet only closes the page
    var ov = $('sol-br-confirm-overlay'); if (ov) ov.classList.remove('open');
    if (S) { S.ready = null; S.unknown = false; fetchQuote(true); }
  }

  // ── history + progress ──
  function recordHistory(snap, res, failed) {
    try {
      if (typeof window.saveTxToHistory !== 'function') return;
      window.saveTxToHistory({
        type: 'bridge', hash: res.signature || null, recvHash: null, pair: snap.inSym + ' → ' + snap.outSym, fromAmt: snap.inUi, fromToken: snap.inSym, toAmt: snap.outUi, toToken: snap.outSym,
        fromChain: 'Solana', toChain: snap.chainName, fromChainId: SOL.CHAIN_ID, toChainId: snap.chainId, chainId: SOL.CHAIN_ID, pendingRecv: !failed, isDry: !!failed, failed: !!failed,
        provider: 'lifi', wallet: snap.from
      });
    } catch (e) { /* history must never break a sent bridge */ }
  }
  function updateHistory(sig, patch) {
    try {
      if (typeof window.loadTxHistory !== 'function' || typeof window.saveTxHistory !== 'function') return;
      var all = window.loadTxHistory(), hit = false;
      (all || []).forEach(function (t) { if (t && t.type === 'bridge' && t.hash === sig) { Object.keys(patch).forEach(function (k) { t[k] = patch[k]; }); hit = true; } });
      if (hit) window.saveTxHistory(all);
    } catch (e) { /* ignore */ }
  }
  function showProgress(snap, res) {
    var t = $('sol-brcf-title'), b = $('sol-brcf-btn'), l = $('sol-brcf-btn-label'), c = $('sol-brcf-cancel');
    if (t) t.textContent = 'Bridge started';
    if (c) c.style.display = 'none';
    if (b) b.disabled = false; if (l) l.textContent = 'Done';
    S.sent = { sig: res.signature, tool: snap.tool, tries: 0 };
    setCfLink(res.signature, S.from); setCfLink2(null);
    setCfStatus('Sent from Solana. Waiting for it to arrive on ' + snap.chainName + '. This can take a few minutes. You can close this: the History shows when it arrives.', '');
    pollProgress(snap, res.signature);
  }
  function pollProgress(snap, sig) {
    if (!S || !S.sent || S.sent.sig !== sig) return;
    S.pollTimer = setTimeout(async function () {
      if (!S || !S.sent || S.sent.sig !== sig) return;
      S.sent.tries++;
      var r = null;
      try { r = await ENG.status(sig, { tool: snap.tool, toChainId: snap.chainId }); } catch (e) { r = null; }
      if (!S || !S.sent || S.sent.sig !== sig) return;
      if (r && (r.state === 'done' || r.state === 'partial')) {
        updateHistory(sig, { pendingRecv: false, recvHash: r.recvHash, failed: false });
        setCfStatus(r.state === 'done' ? 'Arrived on ' + snap.chainName + '.' : 'It arrived on ' + snap.chainName + ', but as a different token than planned. Check your wallet there.', 'success');
        setCfLink2(r.recvHash);
        try { if (SOL.home && SOL.home.refresh) SOL.home.refresh(true); } catch (e1) { /* ignore */ }
        return;
      }
      if (r && r.state === 'refunded') { updateHistory(sig, { pendingRecv: false, failed: true }); setCfStatus('The bridge refunded your funds. Check your wallet.', 'error'); try { if (SOL.home && SOL.home.refresh) SOL.home.refresh(true); } catch (e2) { /* ignore */ } return; }
      if (r && r.state === 'failed') { updateHistory(sig, { pendingRecv: false, failed: true }); setCfStatus('The bridge reported a problem with this transfer. Funds are normally returned to your wallet. Check History and Solscan.', 'error'); return; }
      if (S.sent.tries >= UI.pollMax) { setCfStatus('Still on its way. You can close this: the History updates when it arrives.', ''); return; }
      pollProgress(snap, sig);
    }, UI.pollMs);
  }
  async function confirm() {
    if (S && (S.unknown || S.sent)) { close(); return; }
    if (S && S.closeOnly) { S.closeOnly = false; closeConfirm(); return; }
    if (!S || S.sending || !S.ready) return;
    var ready = S.ready, q = ready.quote, pay = S.pay, ch = S.toChain;
    var b = $('sol-brcf-btn'), l = $('sol-brcf-btn-label'), c = $('sol-brcf-cancel');
    // an old quote is refreshed first and shown again: the route the person agreed to must be the one that is signed
    if (ENG.age(ready) > ENG.MAX_AGE_MS()) {
      if (b) b.disabled = true; if (l) l.textContent = 'Updating route…';
      try { var fresh = await ENG.prepare(reqObj()); if (!S) return; S.ready = fresh; fillConfirm(fresh); setCfStatus('The route was updated. Check it and confirm again.', 'error'); }
      catch (e) { if (!S) return; if (b) b.disabled = false; if (l) l.textContent = 'Try again'; setCfStatus(ENG.friendlyError(e), 'error'); }
      return;
    }
    var snap = { from: S.from, inUi: SOL.formatUnits(q.inRaw, pay.decimals), outUi: SOL.formatUnits(q.outRaw, q.toDecimals), inSym: sym(pay), outSym: q.toSymbol, chainName: ch.name, chainId: ch.id, tool: q.tool };
    S.sending = true; if (b) b.disabled = true; if (c) c.disabled = true; setCfStatus(''); setCfLink(null);
    var labels = { signing: 'Signing…', sending: 'Sending…', confirming: 'Confirming…' };
    try {
      var res = await ENG.execute(ready, function (stage) { if (l && labels[stage]) l.textContent = labels[stage]; });
      S.sending = false;
      if (res.status === 'confirmed') {
        recordHistory(snap, res, false);
        try { if (SOL.home && SOL.home.refresh) SOL.home.refresh(true); } catch (e1) { /* ignore */ }
        showProgress(snap, res);
        return;
      }
      if (res.status === 'failed') {
        recordHistory(snap, res, true);
        S.unknown = true; if (l) l.textContent = 'Close'; if (b) b.disabled = false; if (c) c.disabled = true;
        setCfStatus('The transfer failed on Solana: ' + ENG.simError(res.err) + ' Nothing was bridged.', 'error'); setCfLink(res.signature, S.from);
        try { if (SOL.home && SOL.home.refresh) SOL.home.refresh(true); } catch (e2) { /* ignore */ }
        return;
      }
      if (res.status === 'notsent') {
        S.ready = null; if (l) l.textContent = 'Close'; if (b) b.disabled = false; if (c) c.disabled = false;
        setCfStatus((res.message || 'The transfer didn’t go through.') + ' Nothing was sent. You can review it again.', 'error');
        S.closeOnly = true;
        return;
      }
      // unknown: it may still land. Keep the sheet with a link so the person can check before bridging again.
      S.unknown = true; if (l) l.textContent = 'Close'; if (b) b.disabled = false; if (c) c.disabled = true;
      setCfStatus('Couldn’t confirm it yet. It may still go through. Check Solscan before bridging again.', 'error');
      setCfLink(res.signature, S.from);
      try { if (SOL.home && SOL.home.refresh) setTimeout(function () { SOL.home.refresh(true); }, 8000); } catch (e3) { /* ignore */ }
    } catch (e) {
      S.sending = false; S.ready = null;
      if (l) l.textContent = 'Close'; if (b) b.disabled = false; if (c) c.disabled = false;
      setCfStatus(ENG.friendlyError(e), 'error'); S.closeOnly = true;
    }
  }

  // ── events ──
  SOL.on('store:selected', function (sel) {
    if (!S || S.sending || S.sent || !sel || !sel.address || sel.address === S.from) return;
    S.from = sel.address; S.tokens = []; S.pay = null; S.amountStr = ''; S.quote = null; S.ready = null; stopTimers();
    S.evmWallets = ownEvm(); if (!S.destTouched) { var dd = defaultDest(); setDest(dd, false); }
    var a = $('sol-br-amount'); if (a) a.value = '';
    renderAll(); loadBalances();
  });
  SOL.on('store:locked', function () { if (S && !S.sending) close(); });

  Object.assign(ENG, {
    ui: UI, open: open, close: close, isOpen: isOpen, fromHome: fromHome, pickFrom: pickFrom, openTokens: openTokens, closeSheets: closeSheets, addToken: addToken,
    openChains: openChains, openWallets: openWallets, onAmount: onAmount, onDest: onDest, pasteDest: pasteDest, setPct: setPct, setSlip: setSlip, review: review,
    closeConfirm: closeConfirm, confirm: confirm
  });
})();
