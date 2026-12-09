// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: SWAP SCREENS (P4)
// Adds the Swap page to SOL.swap (engine in sol-swap.js): token pickers, debounced price preview, slippage, review
// (builds + checks + simulates the real transaction), confirm sheet and result handling. This file never touches a
// secret: signing happens inside SOL.swap.execute(). Everything that came from the network is written with textContent.
// Markup: html-src/partials/solana/sol-swap-overlays.html, styles: styles/features/solana/sol-swap.css.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL, ENG = SOL && SOL.swap;
  if (!SOL || !ENG || ENG.open) return;

  var UI = { quoteDelay: 650, refreshMs: 15000 }; // timings (the selftest shortens them)
  var SLIP_KEY = 'one_sol_swap_slip_v1', IMPACT_WARN = 1, IMPACT_BAD = 5, IMPACT_BLOCK = 25;
  var SLIPS = [{ id: 'auto', label: 'Auto', bps: null }, { id: '50', label: '0.5%', bps: 50 }, { id: '100', label: '1%', bps: 100 }, { id: '300', label: '3%', bps: 300 }];
  var ZERO = BigInt(0), WSOL = SOL.MINTS.wsol;
  var SOL_RESERVE = BigInt(3000000); // kept in the wallet on Max (fees + a possible token account), on top of the rent minimum
  var S = null; // state while the page is open

  function $(id) { return document.getElementById(id); }
  function toast(msg, icon) { try { if (typeof window.showToast === 'function') window.showToast(msg, icon || 'info'); } catch (e) { /* ignore */ } }
  function buzz() { try { if (typeof window.haptic === 'function') window.haptic(); } catch (e) { /* ignore */ } }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = String(text); return n; }
  function clear(n) { if (n) n.textContent = ''; }
  function icon(name) { return el('span', 'material-icons-round', name); }
  function safeColor(c) { return (typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c)) ? c : '#6b7280'; }
  function sym(t) { return SOL.tokens.cleanText(t && t.symbol, 12) || '?'; }
  function mintOf(t) { return t.native ? WSOL : t.mint; }

  // ── numbers ──
  function fmtUi(raw, dec, maxFrac) {
    var s = SOL.formatUnits(raw, dec);
    if (s === null) return '—';
    var i = s.indexOf('.');
    if (i >= 0 && maxFrac != null && s.length - i - 1 > maxFrac) s = s.slice(0, i + 1 + maxFrac).replace(/\.?0+$/, '');
    return s;
  }
  function priceOf(t) {
    var m = S && S.prices && S.prices[mintOf(t)];
    return (m && typeof m.usd === 'number' && isFinite(m.usd) && m.usd > 0) ? m.usd : null;
  }
  function usdText(t, raw) {
    var p = t && priceOf(t); if (p === null || raw == null) return '';
    var v = Number(SOL.formatUnits(raw, t.decimals)) * p; if (!isFinite(v)) return '';
    if (v > 0 && v < 0.01) return '≈ <$0.01';
    return '≈ $' + v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtRate(inRaw, inDec, outRaw, outDec) {
    var a = Number(SOL.formatUnits(inRaw, inDec)), b = Number(SOL.formatUnits(outRaw, outDec));
    if (!(a > 0) || !isFinite(b)) return '—';
    var r = b / a; if (!isFinite(r)) return '—';
    var s = r >= 1000 ? r.toLocaleString(undefined, { maximumFractionDigits: 2 }) : String(parseFloat(r.toPrecision(6)));
    return s;
  }
  function savedSlip() { try { var v = localStorage.getItem(SLIP_KEY); if (SLIPS.some(function (x) { return x.id === v; })) return v; } catch (e) { /* ignore */ } return 'auto'; }
  function slipBps() { var o = SLIPS.filter(function (x) { return x.id === S.slip; })[0]; return o ? o.bps : null; }

  // ── icons ──
  function makeIcon(t, size) {
    var ic = el('div', ''), col = safeColor(t.color);
    ic.style.cssText = 'width:' + size + 'px;height:' + size + 'px;border-radius:50%;overflow:hidden;display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:' + Math.round(size * 0.42) + 'px;font-weight:700;background:' + col + '22;color:' + col + ';';
    var fallback = function () { ic.textContent = t.native ? '◎' : sym(t).slice(0, 2).toUpperCase(); };
    if (t.native && SOL.CHAIN.logoURI) {
      var img = new Image(); img.width = size; img.height = size; img.alt = '';
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
      img.onerror = function () { if (img.parentNode) img.parentNode.removeChild(img); fallback(); };
      img.src = SOL.CHAIN.logoURI; ic.appendChild(img);
    } else fallback();
    return ic;
  }
  function walletName(addr) {
    var f = SOL.store.findAddress ? SOL.store.findAddress(addr) : null; if (!f) return null;
    var g = SOL.store.getGroup(f.groupId), w = g && g.wallets[f.walletIdx];
    return ((g && g.name) || 'Solana') + ' · ' + ((w && w.label) ? w.label : ('Wallet ' + (f.walletIdx + 1)));
  }

  // ── token model ──
  function isLoaded() { return !!S && S.loaded && !!S.pay; }
  function nativeRow(lamports) { return { native: true, mint: null, symbol: 'SOL', name: 'Solana', decimals: 9, program: null, amountRaw: lamports, color: '#9945ff' }; }
  function catalog() {
    var out = [], seen = Object.create(null);
    function push(t) { var m = mintOf(t); if (seen[m]) return; seen[m] = 1; out.push(t); }
    push(S.tokens[0] || nativeRow(ZERO));
    S.tokens.forEach(push);
    (S.extra || []).forEach(push);
    SOL.tokens.DEFAULTS.forEach(function (d) { push({ native: false, mint: d.mint, symbol: d.symbol, name: d.name, decimals: null, program: null, amountRaw: ZERO, color: d.color }); });
    SOL.tokens.userMints().forEach(function (u) { var k = SOL.tokens.known(u.mint); push({ native: false, mint: u.mint, symbol: k ? k.symbol : SOL.tokens.shortMint(u.mint), name: k ? k.name : 'Token', decimals: null, program: null, amountRaw: ZERO, color: k ? k.color : '#6b7280', unknown: !k }); });
    return out;
  }
  function heldVersion(t) { var m = mintOf(t); return S.tokens.filter(function (x) { return mintOf(x) === m; })[0] || null; }
  async function resolve(t) { // fill decimals / program from chain for tokens we only know by mint
    if (t.native || t.decimals != null) return t;
    var h = heldVersion(t); if (h) return h;
    var info = await ENG.mintInfo(t.mint);
    return Object.assign({}, t, { decimals: info.decimals, program: info.program, warnings: info.warnings });
  }

  // ── rendering ──
  function renderFrom() {
    var n = $('sol-sw-from-name'), a = $('sol-sw-from-addr');
    if (n) n.textContent = S ? (walletName(S.from) || 'Solana wallet') : '';
    if (a) a.textContent = S ? S.from : '';
  }
  function renderPill(prefix, t, emptyText) {
    var ic = $('sol-sw-' + prefix + '-icon'), s = $('sol-sw-' + prefix + '-sym');
    if (ic) { clear(ic); if (t) ic.appendChild(makeIcon(t, 22)); }
    if (s) s.textContent = t ? sym(t) : emptyText;
  }
  function renderBalance() {
    var b = $('sol-sw-bal'); if (!b) return;
    if (!isLoaded()) { b.textContent = S && S.loadFailed ? 'Couldn’t load your balance' : 'Loading balance…'; return; }
    b.textContent = 'Balance ' + fmtUi(S.pay.amountRaw, S.pay.decimals, 6) + ' ' + sym(S.pay);
  }
  function renderAmounts() {
    var pu = $('sol-sw-pay-usd'), ru = $('sol-sw-recv-usd'), ra = $('sol-sw-recv-amt');
    if (pu) pu.textContent = (isLoaded() && S.amountRaw != null) ? usdText(S.pay, S.amountRaw) : '';
    var q = S && S.quote;
    if (ra) { ra.textContent = q && S.recv ? fmtUi(q.outRaw, S.recv.decimals, 8) : '0'; ra.className = 'send-amount-input sol-sw-recv-amt' + (q ? '' : ' empty'); }
    if (ru) ru.textContent = (q && S.recv) ? usdText(S.recv, q.outRaw) : '';
  }
  function renderSlip() {
    var box = $('sol-sw-slip'), hint = $('sol-sw-slip-hint'); if (!box) return;
    clear(box);
    SLIPS.forEach(function (o) {
      var b = el('button', 'sol-tier' + (S && S.slip === o.id ? ' on' : '')); b.type = 'button';
      b.setAttribute('aria-label', 'Slippage ' + o.label);
      b.appendChild(el('span', 'sol-tier-n', o.label));
      b.onclick = function () { setSlip(o.id); };
      box.appendChild(b);
    });
    if (hint) hint.textContent = S && S.slip === 'auto' ? 'Jupiter picks the slippage that gives the swap the best chance to succeed.' : (S && slipBps() >= 300 ? 'High slippage: the final price can be worse than shown.' : '');
  }
  function addNote(box, kind, iconName, text) {
    var n = el('div', 'sol-send-note' + (kind ? ' ' + kind : '')); n.appendChild(icon(iconName)); n.appendChild(el('span', '', text)); box.appendChild(n);
  }
  function row(box, label, value, cls) {
    var r = el('div', 'sol-cf-row'); r.appendChild(el('span', '', label)); r.appendChild(el('span', cls || '', value)); box.appendChild(r);
  }
  function impactClass(p) { return p >= IMPACT_BAD ? 'sol-bad' : (p >= IMPACT_WARN ? 'sol-warn' : ''); }
  function impactText(p) { return p == null ? '—' : (p < 0.01 ? '<0.01%' : p.toFixed(p < 1 ? 2 : 1) + '%'); }
  function routeText(q) { return 'Jupiter' + (q.routeLabels.length ? ' · ' + q.routeLabels.join(', ') : ''); }
  function renderDetails() {
    var box = $('sol-sw-details'); if (!box) return;
    clear(box);
    var q = S && S.quote;
    if (!q || !S.recv) { box.style.display = 'none'; return; }
    box.style.display = '';
    row(box, 'Rate', '1 ' + sym(S.pay) + ' ≈ ' + fmtRate(q.inRaw, S.pay.decimals, q.outRaw, S.recv.decimals) + ' ' + sym(S.recv));
    row(box, 'Price impact', impactText(q.impactPct), impactClass(q.impactPct || 0));
    if (q.minOutRaw !== null) row(box, 'Minimum received', fmtUi(q.minOutRaw, S.recv.decimals, 8) + ' ' + sym(S.recv));
    row(box, 'Route', routeText(q));
  }
  function renderNotes() {
    var box = $('sol-sw-notes'); if (!box) return; clear(box);
    if (!S) return;
    [S.pay, S.recv].forEach(function (t) {
      if (!t) return;
      if (t.unknown && !t.native) addNote(box, 'warn', 'help_outline', sym(t) + ' isn’t on the verified list. Check the token address before you swap.');
      (t.warnings || []).forEach(function (w) { addNote(box, 'warn', 'warning_amber', w); });
    });
    if (S.quote && S.quote.impactPct != null && S.quote.impactPct >= IMPACT_BAD) addNote(box, 'warn', 'warning_amber', 'The price impact is high. You would get a much worse price than the market rate.');
    if (S.quote && S.quote.provider === 'v1') addNote(box, '', 'info', 'Using the backup swap service.');
  }
  function setStatus(text, kind) { var s = $('sol-sw-status'); if (!s) return; s.textContent = text || ''; s.className = 'send-status' + (text ? ' show ' + (kind || '') : ''); }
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
    if (!S.recv) return { label: 'Select a token', ok: false };
    if (mintOf(S.recv) === mintOf(S.pay)) return { label: 'Choose different tokens', ok: false };
    var a = amountState();
    if (a.code === 'amount') return { label: a.label, ok: false };
    if (a.code !== 'ok') return { label: a.label, ok: false, hint: a.hint };
    if (S.preparing) return { label: 'Checking…', ok: false };
    if (S.quoting && !S.quote) return { label: 'Getting price…', ok: false };
    if (S.quoteErr) return { label: 'Can’t swap', ok: false };
    if (!S.quote) return { label: 'Getting price…', ok: false };
    if (S.quote.impactPct != null && S.quote.impactPct >= IMPACT_BLOCK) return { label: 'Price impact too high', ok: false, hint: 'The price impact is ' + impactText(S.quote.impactPct) + '. Try a smaller amount.' };
    return { label: 'Review', ok: true };
  }
  function renderBtn() {
    var st = computeLabel(), b = $('sol-sw-btn'), l = $('sol-sw-btn-label');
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
    renderFrom(); renderPill('pay', S.pay, 'SOL'); renderPill('recv', S.recv, 'Select'); renderBalance(); renderAmounts(); renderSlip(); renderDetails(); renderNotes(); renderBtn();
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
    var want = S.pending && S.pending.inputMint ? list.filter(function (t) { return mintOf(t) === S.pending.inputMint; })[0] : null;
    var keep = S.pay ? list.filter(function (t) { return mintOf(t) === mintOf(S.pay); })[0] : null;
    S.pay = want || keep || list[0];
    if (S.recv) { var h = heldVersion(S.recv); if (h) S.recv = h; }
    S.loaded = true;
    var pend = S.pending; S.pending = null;
    if (pend && pend.amount && SOL.parseUnits(pend.amount, S.pay.decimals) !== null) { S.amountStr = pend.amount; var inp = $('sol-sw-amount'); if (inp) inp.value = pend.amount; }
    if (!S.recv) {
      var target = (pend && pend.outputMint) || (mintOf(S.pay) === SOL.MINTS.usdc ? WSOL : SOL.MINTS.usdc);
      try { var cat = catalog().filter(function (t) { return mintOf(t) === target; })[0] || { native: false, mint: target, symbol: SOL.tokens.shortMint(target), name: 'Token', decimals: null, color: '#6b7280', unknown: true };
        var r2 = await resolve(cat); if (S && seq === S.loadSeq) S.recv = r2; } catch (e3) { /* the person picks one */ }
    }
    if (!S || seq !== S.loadSeq) return;
    renderAll(); scheduleQuote(0); loadPrices(seq);
  }
  async function loadPrices(seq) {
    try {
      var mints = [WSOL]; catalog().forEach(function (t) { if (t.mint) mints.push(t.mint); });
      var r = await SOL.prices.get(mints);
      if (!S || seq !== S.loadSeq) return;
      S.prices = r && r.map ? r.map : {}; renderAmounts();
    } catch (e) { /* no prices: the USD lines stay empty */ }
  }

  // ── quote preview (debounced; stale answers are dropped by the sequence number) ──
  function stopTimers() { if (S) { clearTimeout(S.qtimer); clearTimeout(S.rtimer); } }
  function reqObj(withTaker) {
    var o = { inputMint: mintOf(S.pay), outputMint: mintOf(S.recv), amountRaw: S.amountRaw, slippageBps: slipBps() };
    if (withTaker) o.taker = S.from;
    return o;
  }
  function scheduleQuote(delay) {
    if (!S) return;
    stopTimers();
    S.quote = null; S.quoteErr = null; S.msg = null; S.quoteSeq++;
    var st = computeLabel();
    if (!isLoaded() || !S.recv || S.amountRaw == null || S.amountRaw === ZERO || mintOf(S.recv) === mintOf(S.pay) || st.label === 'Not enough ' + sym(S.pay) || st.label === 'Too many decimals') { S.quoting = false; renderAll(); return; }
    S.quoting = true; renderAll();
    S.qtimer = setTimeout(function () { fetchQuote(false); }, delay == null ? UI.quoteDelay : delay);
  }
  async function fetchQuote(refresh) {
    if (!S) return;
    var seq = ++S.quoteSeq;
    if (!refresh) S.quoting = true;
    try {
      var q = await ENG.quote(reqObj(false));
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
    var inp = $('sol-sw-amount'); if (inp) inp.value = S.amountStr;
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
    if (raw === ZERO) { S.msg = { text: S.pay.native ? 'Not enough SOL to cover the network fee and the minimum balance Solana keeps.' : 'Nothing to swap.', kind: 'error' }; renderAll(); return; }
    buzz(); scheduleQuote(0);
  }
  function setSlip(id) {
    if (!S || S.sending) return;
    S.slip = id; try { localStorage.setItem(SLIP_KEY, id); } catch (e) { /* ignore */ }
    buzz(); renderSlip(); scheduleQuote(0);
  }
  async function flip() {
    if (!isLoaded() || S.sending || !S.recv) return;
    var a = S.pay, b = S.recv;
    try { var rb = await resolve(b); S.pay = heldVersion(rb) || Object.assign({}, rb, { amountRaw: ZERO }); S.recv = a; } catch (e) { toast('That token can’t be used here', 'warning'); return; }
    S.amountStr = ''; S.amountRaw = null; var inp = $('sol-sw-amount'); if (inp) inp.value = '';
    buzz(); scheduleQuote(0);
  }

  // ── token sheet ──
  function openTokens(which) {
    var ov = $('sol-sw-token-overlay'), box = $('sol-sw-token-list'); if (!ov || !box || !isLoaded() || S.sending) return;
    S.pickFor = which === 'recv' ? 'recv' : 'pay';
    var title = $('sol-sw-token-title'); if (title) title.textContent = S.pickFor === 'pay' ? 'Pay with' : 'Receive';
    var mw = $('sol-sw-mint-wrap'); if (mw) mw.style.display = S.pickFor === 'recv' ? '' : 'none';
    var mh = $('sol-sw-mint-hint'); if (mh) mh.textContent = '';
    var mi = $('sol-sw-mint'); if (mi) mi.value = '';
    clear(box);
    var list = S.pickFor === 'pay' ? S.tokens : catalog(), cur = S.pickFor === 'pay' ? S.pay : S.recv;
    list.forEach(function (t) {
      var on = cur && mintOf(cur) === mintOf(t), held = heldVersion(t);
      var r = el('div', 'sol-wp-row' + (on ? ' on' : ''));
      r.appendChild(makeIcon(t, 30));
      var tx = el('div', 'sol-wp-txt');
      tx.appendChild(el('div', 'sol-wp-name', sym(t) + (t.unknown ? ' · unverified' : '')));
      tx.appendChild(el('div', 'sol-wp-addr', held ? fmtUi(held.amountRaw, held.decimals, 6) + ' ' + sym(t) : (t.native ? '' : SOL.tokens.shortMint(t.mint))));
      r.appendChild(tx);
      if (on) r.appendChild(icon('check'));
      r.onclick = function () { pick(t); };
      box.appendChild(r);
    });
    ov.classList.add('open'); buzz();
  }
  function closeTokens() { var ov = $('sol-sw-token-overlay'); if (ov) ov.classList.remove('open'); }
  async function pick(t) {
    if (!S) return;
    var which = S.pickFor, other = which === 'pay' ? S.recv : S.pay;
    var mh = $('sol-sw-mint-hint'); if (mh) mh.textContent = '';
    var tk;
    try { tk = await resolve(t); } catch (e) { if (mh) mh.textContent = ENG.friendlyError(e); toast('That token can’t be used here', 'warning'); return; }
    if (!S) return;
    closeTokens();
    if (which === 'pay') {
      S.pay = tk;
      if (other && mintOf(other) === mintOf(tk)) S.recv = null;
      S.amountStr = ''; S.amountRaw = null; var inp = $('sol-sw-amount'); if (inp) inp.value = '';
    } else {
      S.recv = tk;
      if (mintOf(S.pay) === mintOf(tk)) { S.msg = { text: 'Choose two different tokens.', kind: 'error' }; }
    }
    loadPrices(S.loadSeq); scheduleQuote(0);
  }
  async function addMint() {
    var inp = $('sol-sw-mint'), mh = $('sol-sw-mint-hint'); if (!S || !inp) return;
    var m = String(inp.value || '').trim();
    if (!SOL.isAddress(m)) { if (mh) mh.textContent = /^0x/i.test(m) ? 'That looks like an Ethereum-style address. Enter a Solana token address.' : 'That is not a valid Solana token address.'; return; }
    var known = catalog().filter(function (t) { return mintOf(t) === m; })[0];
    var t = known || { native: false, mint: m, symbol: SOL.tokens.shortMint(m), name: 'Token', decimals: null, program: null, amountRaw: ZERO, color: '#6b7280', unknown: true };
    if (!known) { S.extra = S.extra || []; if (S.extra.length < 10) S.extra.push(t); }
    await pick(t);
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
  // open({ inputMint?, outputMint?, amount? })
  function open(opts) {
    opts = opts || {};
    if (!SOL.enabled()) { toast('Solana is switched off', 'info'); return false; }
    var ov = $('sol-swap-overlay'); if (!ov) return false;
    var sel = selection();
    if (!sel) { toast('Add a Solana wallet first', 'info'); return false; }
    if (S && S.sending) { ov.classList.add('open'); return true; }
    var ok = function (m) { return (typeof m === 'string' && SOL.isAddress(m)) ? m : null; };
    S = { from: sel.address, tokens: [], extra: [], pay: null, recv: null, amountStr: '', amountRaw: null, slip: savedSlip(), quote: null, quoting: false, quoteErr: null, quoteSeq: 0, loadSeq: 0,
      qtimer: null, rtimer: null, loaded: false, loadFailed: false, lamports: null, prices: {}, sending: false, preparing: false, prepSeq: 0, ready: null, msg: null, pickFor: 'pay',
      pending: { inputMint: ok(opts.inputMint), outputMint: ok(opts.outputMint), amount: (typeof opts.amount === 'string' && /^\d+(\.\d+)?$/.test(opts.amount)) ? opts.amount : null } };
    var a = $('sol-sw-amount'); if (a) a.value = '';
    renderAll(); ov.classList.add('open'); buzz(); loadBalances();
    return true;
  }
  function close() {
    if (S && S.sending) { toast('Swapping… please wait', 'info'); return; }
    ['sol-swap-overlay', 'sol-sw-token-overlay', 'sol-sw-confirm-overlay'].forEach(function (id) { var o = $(id); if (o) o.classList.remove('open'); });
    if (S) stopTimers();
    S = null;
  }
  function isOpen() { return !!S; }
  // Home Swap button: on the Solana pill it opens this page (true = handled, the EVM swap page stays closed)
  function fromHome() {
    if (!(SOL.home && typeof SOL.home.isActive === 'function' && SOL.home.isActive())) return false;
    try { open(); } catch (e) { toast('Swap couldn’t open', 'error'); }
    return true;
  }

  // ── review: build, inspect and simulate the real transaction, then show the confirm sheet ──
  function setCfStatus(text, kind) { var s = $('sol-swcf-status'); if (!s) return; s.textContent = text || ''; s.className = 'send-status' + (text ? ' show ' + (kind || '') : ''); }
  function setCfLink(sig, addr) {
    var a = $('sol-swcf-link'); if (!a) return;
    if (sig && /^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(sig)) { a.href = SOL.CHAIN.explorerTx + sig; a.style.display = ''; }
    else if (addr && SOL.isAddress(addr)) { a.href = SOL.CHAIN.explorerAddr + addr; a.style.display = ''; }
    else { a.removeAttribute('href'); a.style.display = 'none'; }
  }
  function feeText(ready) {
    var o = ready.order;
    if (!ready.chk.feePayerIsTaker) return 'Paid by Jupiter or the market maker';
    var prio = ready.chk.prioLamports != null ? ready.chk.prioLamports : o.prioFeeLamports;
    var total = (o.sigFeeLamports > ZERO ? o.sigFeeLamports : BigInt(5000) * BigInt(ready.chk.nReq)) + prio;
    return '≈ ' + fmtUi(total, 9, 6) + ' SOL';
  }
  function fillConfirm(ready) {
    var o = ready.order, pay = S.pay, recv = S.recv;
    $('sol-swcf-pay').textContent = fmtUi(o.inRaw, pay.decimals) + ' ' + sym(pay);
    $('sol-swcf-pay-usd').textContent = usdText(pay, o.inRaw);
    $('sol-swcf-recv').textContent = fmtUi(o.outRaw, recv.decimals, 8) + ' ' + sym(recv);
    $('sol-swcf-recv-usd').textContent = usdText(recv, o.outRaw);
    var box = $('sol-swcf-rows'); clear(box);
    row(box, 'Rate', '1 ' + sym(pay) + ' ≈ ' + fmtRate(o.inRaw, pay.decimals, o.outRaw, recv.decimals) + ' ' + sym(recv));
    if (o.minOutRaw !== null) row(box, 'Minimum received', fmtUi(o.minOutRaw, recv.decimals, 8) + ' ' + sym(recv));
    row(box, 'Price impact', impactText(o.impactPct), impactClass(o.impactPct || 0));
    row(box, 'Slippage', S.slip === 'auto' ? 'Auto' + (o.slippageBps != null ? ' (' + (o.slippageBps / 100) + '%)' : '') : (slipBps() / 100) + '%');
    row(box, 'Route', routeText(o));
    row(box, 'Network', 'Solana');
    row(box, 'Network fee', feeText(ready));
    var w = $('sol-swcf-warn'); clear(w);
    if (ready.sim.newAccounts > 0) addNote(w, '', 'info', 'This swap opens ' + ready.sim.newAccounts + ' token account' + (ready.sim.newAccounts > 1 ? 's' : '') + ' in your wallet. Each needs a one-time deposit of about 0.002 SOL that you can get back by closing the account.');
    if (o.impactPct != null && o.impactPct >= IMPACT_BAD) addNote(w, 'warn', 'warning_amber', 'High price impact: you will get a much worse price than the market rate.');
    [pay, recv].forEach(function (t) {
      if (t.unknown && !t.native) addNote(w, 'warn', 'help_outline', sym(t) + ' isn’t on the verified list. Make sure this is the token you want.');
      (t.warnings || []).forEach(function (x) { addNote(w, 'warn', 'warning_amber', x); });
    });
    addNote(w, '', 'verified_user', 'Checked before signing: the transaction only calls swap programs and, in a test run, moves nothing but what is shown.');
    setCfStatus(''); setCfLink(null);
    var b = $('sol-swcf-btn'), l = $('sol-swcf-btn-label'), c = $('sol-swcf-cancel');
    if (b) b.disabled = false; if (l) l.textContent = 'Confirm swap'; if (c) c.disabled = false;
  }
  async function review() {
    if (!S || S.sending || S.preparing) return;
    var st = computeLabel(); if (!st.ok || !S.quote) return;
    var seq = ++S.prepSeq; S.preparing = true; S.msg = null; S.closeOnly = false; stopTimers(); renderAll();
    var ready = null, failure = null;
    try { ready = await ENG.prepare(reqObj(true)); } catch (e) { failure = e; }
    if (!S || seq !== S.prepSeq) return;
    S.preparing = false;
    if (failure) { S.ready = null; S.msg = { text: ENG.friendlyError(failure), kind: 'error' }; renderAll(); fetchQuote(true); return; }
    S.ready = ready; fillConfirm(ready);
    var ov = $('sol-sw-confirm-overlay'); if (ov) ov.classList.add('open');
    renderAll(); buzz();
  }
  function closeConfirm() {
    if (S && S.sending) return;
    if (S && S.unknown) { close(); return; } // the outcome is unknown: no second swap from this sheet
    var ov = $('sol-sw-confirm-overlay'); if (ov) ov.classList.remove('open');
    if (S) { S.ready = null; S.unknown = false; fetchQuote(true); }
  }

  // ── history + result ──
  function recordHistory(snap, res, failed) {
    try {
      if (typeof window.saveTxToHistory !== 'function') return;
      window.saveTxToHistory({
        type: 'swap', hash: res.signature || null, pair: snap.inUi + ' ' + snap.inSym + ' → ' + snap.outUi + ' ' + snap.outSym,
        fromAmt: snap.inUi, fromToken: snap.inSym, toAmt: snap.outUi, toToken: snap.outSym, dex: 'Jupiter',
        chainId: SOL.CHAIN_ID, fromChainId: SOL.CHAIN_ID, toChainId: SOL.CHAIN_ID, fromChain: 'Solana', toChain: 'Solana', wallet: snap.from, isDry: !!failed, failed: !!failed
      });
    } catch (e) { /* history must never break a finished swap */ }
  }
  function showResult(snap, res, ok, failMsg) {
    if (typeof window._ssoOpen !== 'function') { toast(ok ? 'Swap complete' : (failMsg || 'Swap failed'), ok ? 'check_circle' : 'error'); return; }
    window._ssoOpen({
      fromAmt: snap.inUi, fromSym: snap.inSym, fromIconBg: snap.inColor, fromIconText: snap.inSym.slice(0, 2).toUpperCase(),
      toAmt: snap.outUi, toSym: snap.outSym, toIconBg: snap.outColor, toIconText: snap.outSym.slice(0, 2).toUpperCase(),
      dex: 'Jupiter', hash: res.signature || '', chainId: SOL.CHAIN_ID, chainName: 'Solana', explorerBase: SOL.CHAIN.explorerTx, failed: !ok, failMsg: failMsg
    });
  }
  async function confirm() {
    if (S && S.unknown) { close(); return; }
    if (S && S.closeOnly) { S.closeOnly = false; closeConfirm(); return; }
    if (!S || S.sending || !S.ready) return;
    var ready = S.ready, o = ready.order, pay = S.pay, recv = S.recv;
    var b = $('sol-swcf-btn'), l = $('sol-swcf-btn-label'), c = $('sol-swcf-cancel');
    // an old quote is refreshed first and shown again: the price the person agreed to must be the price that is signed
    if (ENG.age(ready) > ENG.MAX_AGE_MS()) {
      if (b) b.disabled = true; if (l) l.textContent = 'Updating price…';
      try { var fresh = await ENG.prepare(reqObj(true)); if (!S) return; S.ready = fresh; fillConfirm(fresh); setCfStatus('The price was updated. Check it and confirm again.', 'error'); }
      catch (e) { if (!S) return; if (b) b.disabled = false; if (l) l.textContent = 'Try again'; setCfStatus(ENG.friendlyError(e), 'error'); }
      return;
    }
    var snap = { from: S.from, inUi: SOL.formatUnits(o.inRaw, pay.decimals), outUi: SOL.formatUnits(o.outRaw, recv.decimals), inSym: sym(pay), outSym: sym(recv), inColor: safeColor(pay.color), outColor: safeColor(recv.color) };
    S.sending = true; if (b) b.disabled = true; if (c) c.disabled = true; setCfStatus(''); setCfLink(null);
    var labels = { signing: 'Signing…', sending: 'Swapping…', confirming: 'Confirming…' };
    try {
      var res = await ENG.execute(ready, function (stage) { if (l && labels[stage]) l.textContent = labels[stage]; });
      S.sending = false;
      if (res.status === 'confirmed') {
        if (res.outRaw) snap.outUi = SOL.formatUnits(res.outRaw, recv.decimals);
        if (res.inRaw) snap.inUi = SOL.formatUnits(res.inRaw, pay.decimals);
        recordHistory(snap, res, false); close(); showResult(snap, res, true);
        try { if (SOL.home && SOL.home.refresh) SOL.home.refresh(true); } catch (e1) { /* ignore */ }
        return;
      }
      if (res.status === 'failed') {
        recordHistory(snap, res, true); close(); showResult(snap, res, false, ENG.simError(res.err));
        try { if (SOL.home && SOL.home.refresh) SOL.home.refresh(true); } catch (e2) { /* ignore */ }
        return;
      }
      if (res.status === 'notsent') {
        S.ready = null; if (l) l.textContent = 'Close'; if (b) b.disabled = false; if (c) c.disabled = false;
        setCfStatus((res.message || 'The swap didn’t go through.') + ' Nothing was swapped. You can review it again.', 'error');
        S.closeOnly = true;
        return;
      }
      // unknown: it may still land. Keep the sheet with a link so the person can check before swapping again.
      S.unknown = true; if (l) l.textContent = 'Close'; if (b) b.disabled = false; if (c) c.disabled = true;
      setCfStatus('Couldn’t confirm it yet. It may still go through. Check Solscan before swapping again.', 'error');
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
    if (!S || S.sending || !sel || !sel.address || sel.address === S.from) return;
    S.from = sel.address; S.tokens = []; S.pay = null; S.amountStr = ''; S.quote = null; S.ready = null; stopTimers();
    var a = $('sol-sw-amount'); if (a) a.value = '';
    renderAll(); loadBalances();
  });
  SOL.on('store:locked', function () { if (S && !S.sending) close(); });

  Object.assign(ENG, {
    ui: UI, open: open, close: close, isOpen: isOpen, fromHome: fromHome, pickFrom: pickFrom, openTokens: openTokens, closeTokens: closeTokens, addMint: addMint,
    onAmount: onAmount, setPct: setPct, setSlip: setSlip, flip: flip, review: review, closeConfirm: closeConfirm, confirm: confirm
  });
})();
