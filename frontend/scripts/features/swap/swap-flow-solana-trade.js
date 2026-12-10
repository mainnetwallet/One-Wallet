// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SWAP PAGE ON SOLANA (P8: quote, review, execute)
// Adds the trading half to window.SwapSol (picker / wallet / tokens / balances are in swap-flow-solana.js).
// Everything shows up in the EXISTING swap page: the quote is one row in the Live Router list (#sw-dex-list), the TO box
// is filled like an EVM quote, the big button is #sw-action-btn, the review is the existing Confirm swap sheet
// (#sw-confirm-modal) and the result is the existing success overlay (_ssoOpen).
// Safety chain (PR #12 rules): SOL.swap.prepare = build + inspect + simulate -> shown in the sheet -> SOL.swap.execute
// re-inspects the very transaction it signs. A Solana swap always goes through the sheet (Expert mode does not skip it).
// This file never touches a secret key. All network text (token names, route labels, errors) is written with textContent.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL, SS = window.SwapSol;
  if (!SOL || !SS || !SOL.swap || SS.review) return;
  var ENG = SOL.swap, ZERO = BigInt(0);
  var IMPACT_BAD = 5, IMPACT_BLOCK = 25;
  var UI = { refreshMs: 15000 };

  // T = state of the trade half. `key` ties a quote to the exact inputs it was made for, so a quote can never be shown
  // or reviewed for other tokens / amount / slippage.
  var T = { quote: null, key: null, quoting: false, err: null, errKey: null, seq: 0, rtimer: null, btimer: null,
    ready: null, tok: null, preparing: false, prepSeq: 0, sending: false, unknown: false, closeOnly: false, suppress: false, slipUser: false };

  function $(id) { return document.getElementById(id); }
  function toast(msg, icon) { try { if (typeof window.showToast === 'function') window.showToast(msg, icon || 'info'); } catch (e) { /* ignore */ } }
  function buzz() { try { if (typeof window.haptic === 'function') window.haptic(); } catch (e) { /* ignore */ } }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = String(text); return n; }
  function clear(n) { if (n) n.textContent = ''; }
  function sym(t) { return (t && t.sym) ? String(t.sym) : '?'; }
  function mintOf(t) { return t.sol.native ? SOL.MINTS.wsol : t.sol.mint; }
  function paintButton() { try { if (typeof swUpdateButton === 'function') swUpdateButton(); } catch (e) { /* ignore */ } }

  // ── numbers ──
  function fmtUi(raw, dec, maxFrac) {
    var s = SOL.formatUnits(raw, dec);
    if (s === null) return '—';
    var i = s.indexOf('.');
    if (i >= 0 && maxFrac != null && s.length - i - 1 > maxFrac) s = s.slice(0, i + 1 + maxFrac).replace(/\.?0+$/, '');
    return s;
  }
  function fmtRate(inRaw, inDec, outRaw, outDec) {
    var a = Number(SOL.formatUnits(inRaw, inDec)), b = Number(SOL.formatUnits(outRaw, outDec));
    if (!(a > 0) || !isFinite(b)) return '—';
    var r = b / a; if (!isFinite(r)) return '—';
    return r >= 1000 ? r.toLocaleString(undefined, { maximumFractionDigits: 2 }) : String(parseFloat(r.toPrecision(6)));
  }
  function usd(t, raw) {
    if (!t || !(t.price > 0) || raw == null || t.decimals == null) return '';
    var v = Number(SOL.formatUnits(raw, t.decimals)) * t.price; if (!isFinite(v)) return '';
    return (typeof _formatCurrencyDisplay === 'function') ? '≈ ' + _formatCurrencyDisplay(v) : '≈ $' + v.toFixed(2);
  }
  function impactSigned(p) { return p == null ? null : -Math.abs(p); } // the swap page shows impact signed (negative = you lose)
  function impactText(p) { var v = impactSigned(p); if (v === null) return '—'; return Math.abs(v) < 0.01 ? '<-0.01%' : v.toFixed(3) + '%'; }
  function impactColor(p) { return p >= IMPACT_BAD ? 'var(--accent-red)' : p >= 1 ? 'var(--accent-amber)' : p >= 0.3 ? 'var(--accent-amber)' : 'var(--text-secondary)'; }

  // ── slippage: the existing settings sheet (chips + custom). Until the person picks one, Jupiter chooses (Auto). ──
  function slipBps() { return T.slipUser ? Math.round((parseFloat(SW.slippage) || 0.5) * 100) : null; }
  function slipLabel(o) {
    if (!T.slipUser) return 'auto' + (o && o.slippageBps != null ? ' ' + (o.slippageBps / 100) + '%' : '');
    return (slipBps() / 100) + '%';
  }
  function onSlippage() {
    if (!SS.active()) return;
    T.slipUser = true;
    var i = $('sw-from-amount');
    if (i && parseFloat(i.value) > 0) swOnAmountChange();
  }

  // ── what the page asks for right now ──
  function amountStr() { var i = $('sw-from-amount'); return i ? String(i.value || '').trim() : ''; }
  function build() {
    var f = SW.fromToken, r = SW.toToken, S = SS.state();
    if (!f || !f.sol || !r || !r.sol) return { state: 'token', label: 'Select Token' };
    if (f.decimals == null) return { state: 'wait', label: 'Loading…' };
    var str = amountStr(); if (!str) return { state: 'amount', label: 'Enter Amount' };
    var raw = SOL.parseUnits(str, f.decimals);
    if (raw === null) return { state: 'decimals', label: 'Too many decimals' };
    if (raw === ZERO) return { state: 'amount', label: 'Enter Amount' };
    if (mintOf(f) === mintOf(r)) return { state: 'same', label: 'Select Different Token' };
    var bps = slipBps();
    var req = { inputMint: mintOf(f), outputMint: mintOf(r), amountRaw: raw, slippageBps: bps };
    return { state: r.decimals == null ? 'resolve' : 'ok', req: req, key: [req.inputMint, req.outputMint, raw.toString(), bps === null ? 'a' : bps, S.from || ''].join('|') };
  }
  function currentQuote() { var b = build(); return (b.state === 'ok' && T.quote && T.key === b.key) ? T.quote : null; }

  // ── page pieces ──
  function showLoading(on) { var n = $('sw-quote-loading'); if (n) n.style.display = on ? 'flex' : 'none'; }
  function showError(text) {
    var b = $('sw-error-box'); if (!b) return;
    b.textContent = text || ''; b.style.display = text ? 'block' : 'none';
  }
  function hideRouter() { var c = $('sw-dex-compare'); if (c) c.style.display = 'none'; }
  function addNote(box, kind, iconName, text) {
    var n = el('div', 'sw-sol-note' + (kind ? ' ' + kind : ''));
    var ic = el('span', 'material-icons-round', iconName); n.appendChild(ic); n.appendChild(el('span', '', text)); box.appendChild(n);
  }
  function pageNotes(q) {
    var box = $('sw-sol-notes'); if (!box) return; clear(box);
    if (!SS.active()) { box.style.display = 'none'; return; }
    [SW.fromToken, SW.toToken].forEach(function (t) {
      if (!t || !t.sol) return;
      if (t.sol.unknown && !t.sol.native) addNote(box, 'warn', 'help_outline', sym(t) + ' isn’t on the verified list. Check the token address before you swap.');
      (t.sol.warnings || []).forEach(function (w) { addNote(box, 'warn', 'warning_amber', w); });
    });
    if (q && q.impactPct != null && q.impactPct >= IMPACT_BAD) addNote(box, 'warn', 'warning_amber', 'The price impact is high. You would get a much worse price than the market rate.');
    if (q && q.provider === 'v1') addNote(box, '', 'info', 'Using the backup swap service.');
    box.style.display = box.firstChild ? 'flex' : 'none';
  }
  function feeEstimate(q) {
    var lam = (q.sigFeeLamports > ZERO ? q.sigFeeLamports : BigInt(5000)) + q.prioFeeLamports;
    return '≈ ' + fmtUi(lam, 9, 6) + ' SOL';
  }
  // The quote becomes one row of the Live Router list, with the numbers the EVM rows have (output, impact, fee).
  function applyQuote(q, f, r) {
    var out = Number(SOL.formatUnits(q.outRaw, r.decimals));
    var item = { dex: 'Jupiter', apiSource: 'jupiter', color: '#c7f284', output: isFinite(out) ? out : 0, impact: impactSigned(q.impactPct) || 0,
      gasFee: feeEstimate(q), txData: null, routerLogoURI: null, solQuote: true };
    SW.quotes = [item]; SW.bestDex = item; SW.toAmount = item.output;
    SW._userSelectedDexIdx = 0; SW._manualDexName = null; SW._manualDexIdx = null; SW._manualRouteKey = null; SW._cachedSwapTx = null; SW._routeFetching = false;
    var u = usd(r, q.outRaw);
    _swSetToAmount(swFormatAmount(item.output, r.decimals), u || '≈ —');
    var ta = $('sw-to-amount'); if (ta) ta.style.color = 'var(--accent-green)';
    swRenderDexComparison();
    var c = $('sw-dex-compare'); if (c) c.style.display = 'block';
    var bt = $('sw-badge-text'); if (bt) bt.textContent = 'LIVE · Jupiter';
    var cb = $('sw-compare-badge');
    if (cb) { cb.style.background = 'rgba(16,185,129,0.12)'; cb.style.borderColor = 'rgba(16,185,129,0.3)'; cb.style.color = 'var(--accent-green)'; }
  }
  function clearQuoteUi() {
    SW.quotes = []; SW.bestDex = null; SW.toAmount = 0; SW._cachedSwapTx = null;
    hideRouter(); showLoading(false);
    var ta = $('sw-to-amount'); if (ta) { ta.textContent = '—'; ta.style.color = 'var(--accent-green)'; }
    var tu = $('sw-to-usd'); if (tu) tu.textContent = '≈ $0.00';
  }

  // ── quote (called by swFetchQuotes after the page's own debounce) ──
  function scheduleRefresh() {
    clearTimeout(T.rtimer);
    T.rtimer = setTimeout(function () {
      if (!SS.active() || T.ready || T.sending || T.preparing || document.hidden) { if (SS.active() && !T.ready && !T.sending) scheduleRefresh(); return; }
      fetchQuote(true);
    }, UI.refreshMs);
  }
  async function fetchQuote(refresh) {
    clearTimeout(T.rtimer);
    var seq = ++T.seq, b = build();
    if (!SS.active()) return;
    if (!SW.walletConnected || (b.state !== 'ok' && b.state !== 'resolve')) { T.quote = null; T.quoting = false; T.err = null; showLoading(false); pageNotes(null); paintButton(); return; }
    var r = SW.toToken;
    if (b.state === 'resolve') { // the token we receive is known by mint only: decimals come from the chain
      try { var rr = await SS.resolve(r); if (seq !== T.seq) return; SW.toToken = rr; }
      catch (e) { if (seq !== T.seq) return; T.quote = null; T.quoting = false; T.err = ENG.friendlyError(e); T.errKey = null; showLoading(false); showError(T.err); paintButton(); return; }
      b = build(); r = SW.toToken;
      if (b.state !== 'ok') { paintButton(); return; }
    }
    if (!refresh) { T.quote = null; hideRouter(); showError(''); showLoading(true); }
    T.quoting = true; T.err = null; paintButton();
    var q = null, failure = null;
    try { q = await ENG.quote(b.req); } catch (e2) { failure = e2; }
    if (seq !== T.seq || !SS.active()) return;
    var now = build();
    if (now.state !== 'ok' || now.key !== b.key) return; // the inputs changed while we waited: that newer request owns the screen
    T.quoting = false; showLoading(false);
    if (failure) {
      if (!refresh) T.quote = null;
      T.err = ENG.friendlyError(failure); T.errKey = b.key;
      if (!refresh) { clearQuoteUi(); } showError(T.err); pageNotes(null); paintButton(); scheduleRefresh(); return;
    }
    T.quote = q; T.key = b.key; T.err = null; showError('');
    applyQuote(q, SW.fromToken, r); pageNotes(q); paintButton(); scheduleRefresh();
  }

  // ── the big button, once the shared checks (wallet, amount, tokens, balance) have passed ──
  function button(h) {
    var S = SS.state();
    if (!S.loaded) { h.dim(S.loadFailed ? 'Balance unavailable' : 'Loading…', 'sync', false); return; }
    if (T.sending) { h.dim('Swapping…', 'sync', false); return; }
    if (T.preparing) { h.dim('Checking…', 'sync', false); return; }
    var b = build();
    if (b.state === 'decimals' || b.state === 'amount' || b.state === 'token' || b.state === 'same' || b.state === 'wait') { h.dim(b.label, b.state === 'decimals' ? 'error_outline' : 'edit', false); return; }
    if (T.err && T.errKey === b.key) { h.dim('Can’t swap', 'error_outline', false); return; }
    var q = currentQuote();
    if (!q) { h.dim('Finding route…', 'sync', false); return; }
    if (q.impactPct != null && q.impactPct >= IMPACT_BLOCK) { h.dim('Price impact too high', 'error_outline', false); return; }
    h.active('SWAP NOW', 'rocket_launch', function () { swHandleAction(); });
  }

  // ── review: build + inspect + simulate the real transaction, then the existing Confirm swap sheet ──
  function setSheetStatus(text, kind) {
    var s = $('sw-conf-sol-status'); if (!s) return;
    s.textContent = text || ''; s.style.display = text ? 'block' : 'none'; s.className = 'sw-sol-status' + (kind ? ' ' + kind : '');
  }
  function setSheetLink(sig, addr) {
    var a = $('sw-conf-sol-link'); if (!a) return;
    if (sig && /^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(sig)) { a.href = SOL.CHAIN.explorerTx + sig; a.style.display = 'block'; }
    else if (addr && SOL.isAddress(addr)) { a.href = SOL.CHAIN.explorerAddr + addr; a.style.display = 'block'; }
    else { a.removeAttribute('href'); a.style.display = 'none'; }
  }
  function resetExecBtn(label) {
    var b = $('sw-conf-execute-btn'); if (!b) return;
    b.disabled = false; b.style.opacity = ''; b.textContent = label || 'Confirm swap';
  }
  function setExecBtn(label) { var b = $('sw-conf-execute-btn'); if (b) { b.disabled = true; b.style.opacity = '0.7'; b.textContent = label; } }
  function confIcon(box, t) {
    if (!box) return; clear(box);
    var col = SS.safeColor((t.color || '').split(',')[0]);
    if (t.sol.native && SOL.CHAIN.logoURI) {
      box.style.background = 'transparent';
      var img = new Image(); img.width = 40; img.height = 40; img.alt = '';
      img.style.cssText = 'width:40px;height:40px;border-radius:50%;object-fit:cover;display:block;';
      img.onerror = function () { if (img.parentNode) img.parentNode.removeChild(img); box.style.background = col; box.appendChild(el('span', '', '◎')); };
      img.src = SOL.CHAIN.logoURI; box.appendChild(img);
    } else {
      box.style.background = col;
      var s = el('span', '', t.sol.native ? '◎' : sym(t).slice(0, 2).toUpperCase()); s.style.cssText = 'font-size:15px;font-weight:500;color:#fff;'; box.appendChild(s);
    }
  }
  function totalFee(ready) {
    var o = ready.order;
    if (!ready.chk.feePayerIsTaker) return 'Paid by Jupiter or the market maker';
    var prio = ready.chk.prioLamports != null ? ready.chk.prioLamports : o.prioFeeLamports;
    var sig = o.sigFeeLamports > ZERO ? o.sigFeeLamports : BigInt(5000) * BigInt(ready.chk.nReq);
    return '≈ ' + fmtUi(sig + prio, 9, 6) + ' SOL';
  }
  function fillConfirm(ready, f, r) {
    var o = ready.order;
    function set(id, v) { var n = $(id); if (n) n.textContent = v; }
    set('sw-conf-from-sym', sym(f)); set('sw-conf-to-sym', sym(r));
    set('sw-conf-from-amt', fmtUi(o.inRaw, f.decimals)); set('sw-conf-to-amt', fmtUi(o.outRaw, r.decimals, 8));
    set('sw-conf-from-usd', usd(f, o.inRaw)); set('sw-conf-to-usd', usd(r, o.outRaw));
    set('sw-conf-rate', '1 ' + sym(f) + ' = ' + fmtRate(o.inRaw, f.decimals, o.outRaw, r.decimals) + ' ' + sym(r));
    set('sw-conf-slip', slipLabel(o));
    set('sw-conf-min', o.minOutRaw !== null ? fmtUi(o.minOutRaw, r.decimals, 8) + ' ' + sym(r) : '—');
    set('sw-conf-gas', totalFee(ready));
    var im = $('sw-conf-impact'); if (im) { im.textContent = impactText(o.impactPct); im.style.color = impactColor(o.impactPct || 0); }
    var ic = $('sw-conf-dex-icon'); if (ic) { ic.textContent = 'verified'; ic.style.color = 'var(--accent-green)'; }
    var lab = $('sw-conf-dex-label');
    if (lab) { clear(lab); lab.appendChild(document.createTextNode('Best price · ')); lab.appendChild(el('strong', '', 'Jupiter' + (o.routeLabels.length ? ' · ' + o.routeLabels.join(', ') : ''))); }
    confIcon($('sw-conf-from-icon'), f); confIcon($('sw-conf-to-icon'), r);
    var box = $('sw-conf-sol-notes');
    if (box) {
      clear(box);
      if (ready.sim.newAccounts > 0) addNote(box, '', 'info', 'This swap opens ' + ready.sim.newAccounts + ' token account' + (ready.sim.newAccounts > 1 ? 's' : '') + ' in your wallet. Each needs a one-time deposit of about 0.002 SOL that you can get back by closing the account.');
      if (o.impactPct != null && o.impactPct >= IMPACT_BAD) addNote(box, 'warn', 'warning_amber', 'High price impact: you will get a much worse price than the market rate.');
      [f, r].forEach(function (t) {
        if (t.sol.unknown && !t.sol.native) addNote(box, 'warn', 'help_outline', sym(t) + ' isn’t on the verified list. Make sure this is the token you want.');
        (t.sol.warnings || []).forEach(function (x) { addNote(box, 'warn', 'warning_amber', x); });
      });
      addNote(box, '', 'verified_user', 'Checked before signing: the transaction only calls swap programs and, in a test run, moves nothing but what is shown.');
      box.style.display = 'flex';
    }
    setSheetStatus(''); setSheetLink(null);
  }
  function openSheet() { if (typeof window.swOpenConfirm === 'function') window.swOpenConfirm(); }
  function closeSheetQuiet() { T.suppress = true; try { if (typeof window.swCloseConfirm === 'function') window.swCloseConfirm(); } finally { T.suppress = false; } }

  async function review() {
    var S = SS.state();
    if (T.sending || T.preparing || !S.from) return;
    var b = build(), q = currentQuote(); if (b.state !== 'ok' || !q) return;
    if (q.impactPct != null && q.impactPct >= IMPACT_BLOCK) return;
    var seq = ++T.prepSeq; T.preparing = true; clearTimeout(T.rtimer); showError(''); paintButton();
    var f = SW.fromToken, r = SW.toToken, ready = null, failure = null;
    try { ready = await ENG.prepare(Object.assign({}, b.req, { taker: S.from })); } catch (e) { failure = e; }
    if (seq !== T.prepSeq) return;
    T.preparing = false;
    if (failure) { T.ready = null; showError(ENG.friendlyError(failure)); paintButton(); fetchQuote(true); return; }
    T.ready = ready; T.tok = { f: f, r: r, from: S.from }; T.closeOnly = false; T.unknown = false;
    fillConfirm(ready, f, r); resetExecBtn(); openSheet(); paintButton(); buzz();
  }

  // The sheet's Confirm button (swExecuteSwap): sign + send, or just close after a result that needs no second try.
  var STAGE = { signing: 'Signing…', sending: 'Swapping…', confirming: 'Confirming…' };
  async function confirm() {
    var S = SS.state();
    if (T.unknown || T.closeOnly) { var wasUnknown = T.unknown; T.unknown = false; T.closeOnly = false; T.ready = null; closeSheetQuiet(); afterClose(wasUnknown); return; }
    if (!T.ready || T.sending) return;
    var ready = T.ready, o = ready.order, f = T.tok.f, r = T.tok.r;
    if (S.from !== ready.req.taker) { setSheetStatus('The wallet changed. Review the swap again.', 'error'); T.closeOnly = true; resetExecBtn('Close'); return; }
    // an old quote is refreshed and shown again: the price the person agreed to must be the price that is signed
    if (ENG.age(ready) > ENG.MAX_AGE_MS()) {
      setExecBtn('Updating price…');
      try { var fresh = await ENG.prepare(ready.req); if (T.ready !== ready) return; T.ready = fresh; fillConfirm(fresh, f, r); setSheetStatus('The price was updated. Check it and confirm again.', 'error'); resetExecBtn(); }
      catch (e) { if (T.ready !== ready) return; setSheetStatus(ENG.friendlyError(e), 'error'); resetExecBtn('Try again'); }
      return;
    }
    var snap = { from: S.from, inUi: SOL.formatUnits(o.inRaw, f.decimals), outUi: SOL.formatUnits(o.outRaw, r.decimals), f: f, r: r };
    T.sending = true; setSheetStatus(''); setSheetLink(null); setExecBtn('Signing…'); paintButton();
    try {
      var res = await ENG.execute(ready, function (stage) { if (STAGE[stage]) setExecBtn(STAGE[stage]); });
      T.sending = false; T.ready = null;
      if (res.status === 'confirmed') {
        if (res.outRaw) snap.outUi = SOL.formatUnits(res.outRaw, r.decimals);
        if (res.inRaw) snap.inUi = SOL.formatUnits(res.inRaw, f.decimals);
        closeSheetQuiet(); record(snap, res, false); finish(); showResult(snap, res, true); return;
      }
      if (res.status === 'failed') { closeSheetQuiet(); record(snap, res, true); finish(); showResult(snap, res, false, ENG.simError(res.err)); return; }
      if (res.status === 'notsent') {
        T.closeOnly = true; resetExecBtn('Close');
        setSheetStatus((res.message || 'The swap didn’t go through.') + ' Nothing was swapped. You can review it again.', 'error'); paintButton(); return;
      }
      // unknown: it may still land. Keep the sheet with a link so the person can check before swapping again.
      T.unknown = true; resetExecBtn('Close');
      if (/^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(res.signature || '')) { record(snap, res, false, true); if (SOL.history) SOL.history.checkSoon(20000); }
      setSheetStatus('Couldn’t confirm it yet. It may still go through. Check Solscan before swapping again.', 'error'); setSheetLink(res.signature, S.from);
      clearTimeout(T.btimer); T.btimer = setTimeout(function () { try { SS.loadBalances(true); } catch (e1) { /* ignore */ } }, 8000); paintButton();
    } catch (e2) {
      T.sending = false; T.ready = null; T.closeOnly = true; resetExecBtn('Close'); setSheetStatus(ENG.friendlyError(e2), 'error'); paintButton();
    }
  }
  function record(snap, res, failed, pending) {
    try {
      if (typeof window.saveTxToHistory !== 'function') return;
      var inSym = sym(snap.f), outSym = sym(snap.r);
      window.saveTxToHistory({
        type: 'swap', hash: res.signature || null, pair: snap.inUi + ' ' + inSym + ' → ' + snap.outUi + ' ' + outSym,
        fromAmt: snap.inUi, fromToken: inSym, toAmt: snap.outUi, toToken: outSym, dex: 'Jupiter',
        chainId: SOL.CHAIN_ID, fromChainId: SOL.CHAIN_ID, toChainId: SOL.CHAIN_ID, fromChain: 'Solana', toChain: 'Solana', wallet: snap.from, isDry: !!failed, failed: !!failed, solPending: !!pending
      });
    } catch (e) { /* history must never break a finished swap */ }
  }
  function iconBg(t) { var c = SS.safeColor((t.color || '').split(',')[0]); return c; }
  function showResult(snap, res, ok, failMsg) {
    var f = snap.f, r = snap.r;
    if (typeof window._ssoOpen !== 'function') { toast(ok ? 'Swap complete' : (failMsg || 'Swap failed'), ok ? 'check_circle' : 'error'); return; }
    window._ssoOpen({
      fromAmt: snap.inUi, fromSym: sym(f), fromIconBg: iconBg(f), fromIconText: sym(f).slice(0, 2).toUpperCase(), fromLogoURI: f.sol.native ? (SOL.CHAIN.logoURI || null) : null,
      toAmt: snap.outUi, toSym: sym(r), toIconBg: iconBg(r), toIconText: sym(r).slice(0, 2).toUpperCase(), toLogoURI: r.sol.native ? (SOL.CHAIN.logoURI || null) : null,
      dex: 'Jupiter', hash: res.signature || '', chainId: SOL.CHAIN_ID, chainName: 'Solana', explorerBase: SOL.CHAIN.explorerTx, failed: !ok, failMsg: failMsg
    });
  }
  // After a finished swap: empty the amount and quote, refresh balances (same reset the EVM flow does).
  function finish() {
    T.quote = null; T.key = null; T.err = null; clearTimeout(T.rtimer);
    if (typeof _swResetAmount === 'function') _swResetAmount();
    clearQuoteUi(); pageNotes(null);
    var fu = $('sw-from-usd'); if (fu) fu.textContent = '≈ —';
    try { SS.loadBalances(true); } catch (e) { /* ignore */ }
    try { if (SOL.home && SOL.home.refresh) SOL.home.refresh(true); } catch (e2) { /* ignore */ }
    paintButton();
  }
  function afterClose(wasUnknown) {
    if (wasUnknown) { finish(); return; }
    fetchQuote(true);
  }

  // Called by the existing swCloseConfirm (X, backdrop) and blocked while the swap is being sent.
  function closeBlocked() { return SS.active() && T.sending; }
  function onSheetClosed() {
    if (!SS.active() || T.suppress || T.sending) return;
    var wasUnknown = T.unknown; T.unknown = false; T.closeOnly = false; T.ready = null;
    afterClose(wasUnknown);
  }

  function reset() {
    clearTimeout(T.rtimer); clearTimeout(T.btimer); T.seq++; T.prepSeq++;
    T.quote = null; T.key = null; T.quoting = false; T.err = null; T.errKey = null;
    if (!T.sending) { T.ready = null; T.tok = null; T.preparing = false; T.unknown = false; T.closeOnly = false; }
    var n = $('sw-sol-notes'); if (n) { clear(n); n.style.display = 'none'; }
  }
  var _onChainSet = SS.onChainSet;
  SS.onChainSet = function () { _onChainSet(); reset(); };

  SOL.on('store:locked', function () { if (!T.sending && T.ready) { T.ready = null; closeSheetQuiet(); } reset(); });

  // Home Swap button / token card: open the Swap page with Solana as its chain (the page itself stays the same page).
  // Order as in the EVM token shortcut: open the page first (swInit runs), then switch its chain for this visit only.
  function solanaChain() {
    return (typeof getPickerChains === 'function' ? getPickerChains() : []).filter(function (c) { return c && c.chainId === SOL.CHAIN_ID; })[0] || null;
  }
  function showSolana() {
    if (typeof switchPage !== 'function' || typeof setSwapChain !== 'function') return false;
    var ch = solanaChain(); if (!ch) return false;
    switchPage('swap');
    if (!SS.active()) setSwapChain(ch, false); // runtime only: the saved Swap network is not overwritten
    return SS.active();
  }
  function fromHome() {
    try {
      if (!(SOL.enabled() && SOL.home && SOL.home.isActive && SOL.home.isActive())) return false;
      return showSolana();
    } catch (e) { return false; } // the normal swap page opens
  }

  // Tap on a Solana token card on Home: the same Swap page, on Solana, with that token in the Pay box.
  async function openToken(key) {
    try {
      if (!SOL.enabled() || !showSolana()) return false;
      await SS.loadBalances(false);
      if (SS.active() && key && await SS.pick(key, 'from')) {
        if (typeof swUpdateUI === 'function') swUpdateUI();
        var i = $('sw-from-amount'); if (i && i.value) swOnAmountChange(); else paintButton();
      }
    } catch (e) { /* the page opens with its own tokens */ }
    return true;
  }

  Object.assign(SS, {
    openToken: openToken, fetchQuote: fetchQuote, button: button, review: review, confirm: confirm, onSlippage: onSlippage, closeBlocked: closeBlocked, onSheetClosed: onSheetClosed,
    fromHome: fromHome, reset: reset, trade: function () { return T; }, ui: UI, slipBps: slipBps
  });
})();
