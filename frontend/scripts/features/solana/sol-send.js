// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: SEND SCREENS (P3)
// SOL.send: the Send page (token, amount, recipient, fee tier), pickers, confirm sheet, result handling.
// All chain work and every signature go through SOL.tx (this file never touches a secret). Everything that came
// from the network or a QR code is written with textContent. The page, token sheet, wallet drawers and confirm sheet use
// the EVM send markup / classes (send-*, sw-tp-*, WDU wallet list, #send-confirm-sheet via showSendConfirmShell).
// Markup: html-src/partials/solana/sol-send-overlays.html, styles: styles/features/solana/sol-send.css.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || SOL.send) return;

  var TIER_KEY = 'one_sol_fee_tier_v1', RECENT_KEY = 'one_sol_recent_v1', MAX_RECENT = 8, PLAN_DELAY = 450;
  var TIERS = ['slow', 'standard', 'fast', 'turbo'];
  var ZERO = BigInt(0);
  var S = null; // state while the page is open

  function $(id) { return document.getElementById(id); }
  function toast(msg, icon) { try { if (typeof window.showToast === 'function') window.showToast(msg, icon || 'info'); } catch (e) { /* ignore */ } }
  function buzz() { try { if (typeof window.haptic === 'function') window.haptic(); } catch (e) { /* ignore */ } }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  }
  function clear(n) { if (n) n.textContent = ''; }
  function icon(name) { return el('span', 'material-icons-round', name); }
  function safeColor(c) { return (typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c)) ? c : '#6b7280'; }
  function sym(tok) { return SOL.tokens.cleanText(tok && tok.symbol, 12) || '?'; }
  function shortAddr(a) { a = String(a || ''); return a.length > 12 ? a.slice(0, 5) + '…' + a.slice(-5) : a; }

  // ── persisted choices (public values only) ──
  function savedTier() {
    try { var t = localStorage.getItem(TIER_KEY); if (TIERS.indexOf(t) >= 0) return t; } catch (e) { /* ignore */ }
    return 'standard';
  }
  function saveTier(t) { try { localStorage.setItem(TIER_KEY, t); } catch (e) { /* ignore */ } }
  function recents() {
    var out = [];
    try {
      var a = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
      if (Array.isArray(a)) a.forEach(function (x) { if (typeof x === 'string' && SOL.isAddress(x) && out.indexOf(x) < 0) out.push(x); });
    } catch (e) { /* ignore */ }
    return out.slice(0, MAX_RECENT);
  }
  function addRecent(addr) {
    var cur = recents().filter(function (x) { return x !== addr; });
    cur.unshift(addr);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(cur.slice(0, MAX_RECENT))); } catch (e) { /* ignore */ }
  }

  // ── number display ──
  function fmtUi(raw, dec, maxFrac) {
    var s = SOL.formatUnits(raw, dec);
    if (s === null) return '—';
    var i = s.indexOf('.');
    if (i >= 0 && maxFrac != null && s.length - i - 1 > maxFrac) { s = s.slice(0, i + 1 + maxFrac).replace(/\.?0+$/, ''); }
    return s;
  }
  function fmtSol(l, maxFrac) { return fmtUi(l, 9, maxFrac == null ? 6 : maxFrac); }
  function priceOf(tok) {
    var m = S && S.prices && S.prices[tok.mint || SOL.MINTS.wsol];
    return (m && typeof m.usd === 'number' && isFinite(m.usd) && m.usd > 0) ? m.usd : null;
  }
  function usdText(tok, raw) {
    var p = priceOf(tok);
    if (p === null || raw == null) return '';
    var v = Number(SOL.formatUnits(raw, tok.decimals)) * p;
    if (!isFinite(v)) return '';
    if (v > 0 && v < 0.01) return '≈ <$0.01';
    return '≈ $' + v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  // ── token icon ──
  function makeIcon(tok, size) {
    var ic = el('div', '');
    var col = safeColor(tok.color);
    ic.style.cssText = 'width:' + size + 'px;height:' + size + 'px;border-radius:50%;overflow:hidden;display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:' + Math.round(size * 0.42) + 'px;font-weight:700;background:' + col + '22;color:' + col + ';';
    var fallback = function () { ic.textContent = tok.native ? '◎' : sym(tok).slice(0, 2).toUpperCase(); };
    if (tok.native && SOL.CHAIN.logoURI) {
      var img = new Image(); img.width = size; img.height = size; img.alt = '';
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
      img.onerror = function () { if (img.parentNode) img.parentNode.removeChild(img); fallback(); };
      img.src = SOL.CHAIN.logoURI;
      ic.appendChild(img);
    } else fallback();
    return ic;
  }

  // ── state helpers ──
  function tierObj() { return S && S.plan ? SOL.tx.tierById(S.plan, S.tier) : null; }
  function walletName(addr) {
    var f = SOL.store.findAddress ? SOL.store.findAddress(addr) : null;
    if (!f) return null;
    var g = SOL.store.getGroup(f.groupId), w = g && g.wallets[f.walletIdx];
    return ((g && g.name) || 'Solana') + ' · ' + ((w && w.label) ? w.label : ('Wallet ' + (f.walletIdx + 1)));
  }
  function toValid() { return !!S.to && SOL.isAddress(S.to); }
  function isLoaded() { return !!S && S.loaded && !!S.tok; }

  function amountState() {
    var tok = S.tok;
    S.amountRaw = null;
    if (!S.amountStr) return { code: 'amount', label: 'Enter an amount' };
    var raw = SOL.parseUnits(S.amountStr, tok.decimals);
    if (raw === null) return { code: 'decimals', label: 'Too many decimals', hint: tok.decimals === 0 ? 'This token has no decimals.' : 'This token allows up to ' + tok.decimals + ' decimals.' };
    S.amountRaw = raw;
    if (raw === ZERO) return { code: 'amount', label: 'Enter an amount' };
    if (raw > tok.amountRaw) return { code: 'balance', label: 'Not enough ' + sym(tok) };
    return { code: 'ok' };
  }

  // ── rendering ──
  function renderFrom() {
    var n = $('sol-send-from-name'), a = $('sol-send-from-addr');
    if (n) n.textContent = S ? (walletName(S.from) || 'Solana wallet') : '';
    if (a) a.textContent = S ? S.from : '';
  }
  function renderToken() {
    var pill = $('sol-send-pill-icon'), s = $('sol-send-pill-sym');
    if (!S || !S.tok) { if (s) s.textContent = 'SOL'; return; }
    if (pill) { clear(pill); pill.appendChild(makeIcon(S.tok, 22)); }
    if (s) s.textContent = sym(S.tok);
  }
  function renderBalance() {
    var b = $('sol-send-bal'); if (!b) return;
    if (!isLoaded()) { b.textContent = S && S.loadFailed ? 'Couldn’t load your balance' : 'Loading balance…'; return; }
    b.textContent = 'Balance ' + fmtUi(S.tok.amountRaw, S.tok.decimals, 6) + ' ' + sym(S.tok);
  }
  function renderUsd() {
    var u = $('sol-send-usd'); if (!u) return;
    u.textContent = ((isLoaded() && S.amountRaw != null) ? usdText(S.tok, S.amountRaw) : '') || '≈ $0.00';
  }
  function renderTiers() {
    var box = $('sol-send-tiers'), hint = $('sol-send-tier-hint'); if (!box) return;
    clear(box);
    var defs = S && S.plan ? S.plan.tiers : SOL.tx.TIER_DEFS.map(function (d) { return { id: d.id, label: d.label, hint: d.hint, totalLamports: null }; });
    defs.forEach(function (t) {
      var b = el('button', 'send-gas-pill' + (S && S.tier === t.id ? ' on' : ''), t.label);
      b.type = 'button';
      b.setAttribute('aria-label', t.label + ' fee');
      b.setAttribute('aria-pressed', S && S.tier === t.id ? 'true' : 'false');
      b.title = t.totalLamports == null ? t.label : t.label + ' · ' + fmtSol(t.totalLamports, 6) + ' SOL';
      b.onclick = function () { setTier(t.id); };
      box.appendChild(b);
    });
    var cur = defs.filter(function (t) { return S && t.id === S.tier; })[0];
    if (hint) hint.textContent = cur ? cur.hint : '';
    var note = $('sol-send-fee-note');
    if (note) note.textContent = tierObj() ? fmtSol(tierObj().totalLamports, 6) + ' SOL' : '';
  }
  function addNote(box, kind, iconName, text) {
    var n = el('div', 'sol-send-note' + (kind ? ' ' + kind : ''));
    n.appendChild(icon(iconName));
    n.appendChild(el('span', '', text));
    box.appendChild(n);
  }
  function renderNotes() {
    var box = $('sol-send-notes'); if (!box) return;
    clear(box);
    if (!S || !S.plan) return;
    if (S.plan.createAta) addNote(box, '', 'info', '+' + fmtSol(S.plan.rentLamports, 6) + ' SOL rent for the recipient’s token account (one time, paid by you).');
    S.plan.warnings.forEach(function (w) { addNote(box, 'warn', 'warning_amber', w); });
  }
  function setStatus(text, kind) {
    var s = $('sol-send-status'); if (!s) return;
    s.textContent = text || '';
    s.className = 'send-status' + (text ? ' show ' + (kind || '') : '');
  }
  function computeLabel() {
    if (!S) return { label: 'Enter an amount', ok: false };
    if (!isLoaded()) return { label: S.loadFailed ? 'Balance unavailable' : 'Loading…', ok: false };
    var a = amountState();
    if (a.code === 'amount') return { label: a.label, ok: false };
    if (!S.to) return { label: 'Enter a recipient', ok: false };
    if (!toValid()) return { label: 'Invalid address', ok: false };
    if (a.code !== 'ok') return { label: a.label, ok: false, hint: a.hint };
    if (S.planning) return { label: 'Checking…', ok: false };
    if (S.planErr) return { label: 'Can’t send', ok: false };
    if (!S.plan) return { label: 'Checking…', ok: false };
    return { label: 'Review', ok: true };
  }
  function renderBtn() {
    var st = computeLabel();
    var b = $('sol-send-btn'), l = $('sol-send-btn-label');
    if (l) l.textContent = st.label;
    if (b) b.disabled = !st.ok || !!S.sending;
    // hints under the fields
    var th = $('sol-send-to-hint');
    if (th) {
      var msg = '', bad = false;
      if (S && S.to && !toValid()) {
        if (/^0x[0-9a-fA-F]{20,}$/.test(S.to)) { msg = 'That looks like an Ethereum-style address. Enter a Solana address.'; bad = true; }
        else if (S.to.length >= 32) { msg = 'Not a valid Solana address.'; bad = true; }
      } else if (S && toValid() && S.to === S.from) { msg = 'This is your own address.'; }
      th.textContent = msg; th.className = 'sol-send-hint' + (bad ? ' err' : '');
    }
    if (st.hint) setStatus(st.hint, 'error');
    else if (S && S.planErr && !S.planning) setStatus(S.planErr, 'error');
    else if (S && S.msg) setStatus(S.msg.text, S.msg.kind);
    else setStatus('');
    return st;
  }
  function renderAll() {
    if (!S) return;
    renderFrom(); renderToken(); renderBalance(); renderUsd(); renderTiers(); renderNotes(); renderBtn();
  }

  // ── balances ──
  async function loadBalances() {
    var from = S.from, seq = ++S.loadSeq;
    S.loadFailed = false; S.loaded = false; renderAll();
    var lamports = null, byMint = null, tokenFail = false;
    try { lamports = await SOL.rpc.getBalance(from); } catch (e) { lamports = null; }
    try { byMint = (await SOL.tokens.fetchAccounts(from)).byMint; } catch (e) { tokenFail = true; }
    if (!S || S.from !== from || seq !== S.loadSeq) return;
    if (lamports === null) { S.loadFailed = true; renderAll(); setStatus('Couldn’t load your balance. Check your connection.', 'error'); return; }
    S.lamports = lamports;
    var list = [{ native: true, mint: null, symbol: 'SOL', name: 'Solana', decimals: 9, program: null, amountRaw: lamports, color: '#9945ff' }];
    if (byMint) {
      SOL.tokens.buildRows(byMint).forEach(function (r) {
        if (r.decimals == null || !(r.amountRaw > ZERO)) return;
        list.push({ native: false, mint: r.mint, symbol: r.symbol, name: r.name, decimals: r.decimals, program: r.program, amountRaw: r.amountRaw, color: r.color, unknown: !!r.unknown });
      });
    }
    S.tokens = list; S.tokenFail = tokenFail;
    var want = S.pending && S.pending.mint ? list.filter(function (t) { return t.mint === S.pending.mint; })[0] : null;
    var keep = S.tok ? list.filter(function (t) { return t.mint === S.tok.mint; })[0] : null;
    S.tok = want || keep || list[0];
    S.loaded = true;
    if (S.pending) {
      if (S.pending.mint && !want) S.msg = { text: 'You don’t hold the token this payment link asks for. Pick a token to continue.', kind: 'error' };
      if (S.pending.amount && S.tok && SOL.parseUnits(S.pending.amount, S.tok.decimals) !== null && (!S.pending.mint || want)) { S.amountStr = S.pending.amount; $('sol-send-amount').value = S.amountStr; }
      S.pending = null;
    }
    renderAll(); schedulePlan(0);
    loadPrices(seq);
  }
  async function loadPrices(seq) {
    try {
      var mints = [SOL.MINTS.wsol];
      (S.tokens || []).forEach(function (t) { if (t.mint) mints.push(t.mint); });
      var r = await SOL.prices.get(mints);
      if (!S || seq !== S.loadSeq) return;
      S.prices = r && r.map ? r.map : {};
      renderUsd();
    } catch (e) { /* no prices: the USD line stays empty */ }
  }

  // ── planning (debounced; stale answers are dropped by the sequence number) ──
  function schedulePlan(delay) {
    if (!S) return;
    clearTimeout(S.timer);
    S.plan = null; S.planErr = null; S.msg = null;
    var st = computeLabel();
    if (!isLoaded() || !(st.ok || st.label === 'Checking…') || !toValid() || S.amountRaw == null || S.amountRaw === ZERO) { S.planning = false; S.planSeq++; renderAll(); return; }
    S.planning = true; renderAll();
    S.timer = setTimeout(replan, delay == null ? PLAN_DELAY : delay);
  }
  async function replan() {
    if (!S) return;
    var seq = ++S.planSeq, tok = S.tok;
    try {
      var plan = await SOL.tx.prepare({ from: S.from, to: S.to, mint: tok.mint, amountRaw: S.amountRaw, decimals: tok.decimals, program: tok.program });
      if (!S || seq !== S.planSeq) return;
      if (plan.simErr) { var se = new Error('simulation'); se.data = { err: plan.simErr }; throw se; }
      S.plan = plan; S.planning = false; S.planErr = null;
      if (S.maxMode && !tok.mint && S.maxTries < 3) {
        var nr = SOL.tx.maxSol(S.lamports, SOL.tx.tierById(plan, S.tier).totalLamports);
        if (nr !== S.amountRaw) { S.maxTries++; setAmountRaw(nr, true); S.planning = true; S.plan = null; renderAll(); S.timer = setTimeout(replan, 0); return; }
      }
    } catch (e) {
      if (!S || seq !== S.planSeq) return;
      S.plan = null; S.planning = false;
      S.planErr = (e && e.userMessage) ? e.userMessage : SOL.tx.friendlyError(e, { kind: tok.mint ? 'spl' : 'sol' });
    }
    renderAll();
  }

  // ── amount ──
  function setAmountRaw(raw, keepMax) {
    S.amountStr = raw > ZERO ? SOL.formatUnits(raw, S.tok.decimals) : '';
    S.amountRaw = raw;
    if (!keepMax) S.maxMode = false;
    var inp = $('sol-send-amount'); if (inp) inp.value = S.amountStr;
  }
  function onAmount(inp) {
    if (!S) return;
    var v = String(inp.value || '').replace(/,/g, '.').replace(/[^0-9.]/g, '');
    var dot = v.indexOf('.');
    if (dot >= 0) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, '');
    if (v !== inp.value) inp.value = v;
    S.amountStr = v; S.maxMode = false; S.maxTries = 0;
    schedulePlan();
  }
  function spendable() {
    var tok = S.tok;
    if (tok.mint) return tok.amountRaw;
    var fee = tierObj() ? tierObj().totalLamports : (SOL.tx.BASE_FEE_PER_SIG + BigInt(2000));
    return SOL.tx.maxSol(tok.amountRaw, fee);
  }
  function setPct(p) {
    if (!isLoaded() || S.sending) return;
    var sp = spendable();
    var raw = p >= 100 ? sp : (sp * BigInt(p)) / BigInt(100);
    S.maxMode = (p >= 100 && !S.tok.mint); S.maxTries = 0;
    setAmountRaw(raw, true);
    if (raw === ZERO) { S.msg = { text: S.tok.mint ? 'Nothing to send.' : 'Not enough SOL to cover the network fee and the minimum balance Solana keeps.', kind: 'error' }; renderAll(); return; }
    buzz(); schedulePlan(0);
  }
  function setTier(id) {
    if (!S || TIERS.indexOf(id) < 0) return;
    S.tier = id; saveTier(id); buzz();
    if (S.maxMode && S.plan) { var nr = SOL.tx.maxSol(S.lamports, SOL.tx.tierById(S.plan, id).totalLamports); if (nr !== S.amountRaw) { S.maxTries = 0; setAmountRaw(nr, true); schedulePlan(0); return; } }
    renderAll();
  }

  // ── recipient ──
  function onTo(v) {
    if (!S) return;
    S.to = String(v || '').trim(); S.maxTries = 0;
    schedulePlan();
  }
  function setTo(addr) {
    var inp = $('sol-send-to'); if (inp) inp.value = addr;
    onTo(addr);
  }
  async function paste() {
    try {
      var t = await navigator.clipboard.readText();
      if (t) setTo(String(t).trim());
    } catch (e) { toast('Paste isn’t available here. Long-press the field to paste.', 'info'); }
  }
  function scan() {
    if (typeof window.openSendQrScanner !== 'function') { toast('The scanner isn’t available', 'warning'); return; }
    window._qrSolSend = true;
    window.openSendQrScanner(false);
  }
  // ── wallet drawers (FROM / TO): the EVM right-hand drawer + the shared wallet list (WDU) ──
  function walletGroups() {
    return SOL.store.getGroups().map(function (g) {
      return { id: g.id, name: g.name, emoji: g.emoji, keys: g.wallets.map(function (w) { return w.address; }), labels: g.wallets.map(function (w) { return w.label || ''; }) };
    });
  }
  function drawer(idp, open) {
    var ov = $(idp + '-overlay'), md = $(idp + '-modal');
    if (ov) { ov.style.opacity = open ? '1' : '0'; ov.style.pointerEvents = open ? 'all' : 'none'; }
    if (md) md.style.transform = open ? 'translateX(0)' : 'translateX(100%)';
    if (open && md && !md._swipe && typeof window.attachDrawerSwipeClose === 'function') {
      md._swipe = true;
      window.attachDrawerSwipeClose(md, { closeFn: idp === 'sol-send-from' ? closeFrom : closeRecipients, overlay: ov });
    }
  }
  function wduOpts(extra) {
    var o = {
      mode: 'single', values: false,
      emptyHtml: '<div class="wdu-empty">No Solana wallet groups<br><span style="font-size:11px;opacity:.6;">Add them in Settings \u2192 Wallet Groups</span></div>',
      addrOf: function (a) { return a; }
    };
    Object.keys(extra).forEach(function (k) { o[k] = extra[k]; });
    o.keyInfo = function (gi, ki, a) { return { title: o.groups[gi].labels[ki] || ('Wallet ' + (ki + 1)), sub: shortAddr(a) }; };
    return o;
  }
  function groupIndexOf(groups, addr) {
    for (var i = 0; i < groups.length; i++) { if (groups[i].keys.indexOf(addr) >= 0) return i; }
    return -1;
  }

  function renderFromList() {
    var list = $('sol-send-from-list'); if (!list || !S || !window.WDU) return;
    var groups = walletGroups();
    window.WDU.renderList(list, wduOpts({
      groups: groups,
      isOpen: function (gi) { return gi === S.fromOpen; },
      isKeySel: function (gi, ki) { return groups[gi].keys[ki] === S.from; },
      onExpand: function (gi) { S.fromOpen = (S.fromOpen === gi) ? -1 : gi; renderFromList(); },
      onKey: function (gi, ki) {
        var g = groups[gi];
        if (g.keys[ki] !== S.from && SOL.store.setSelected(g.id, ki)) toast((g.name || 'Solana') + ' #' + (ki + 1) + ' selected', 'key');
        closeFrom();
      }
    }));
  }
  function pickFrom() {
    if (!S || S.sending || !window.WDU) return;
    S.fromOpen = groupIndexOf(walletGroups(), S.from);
    renderFromList(); drawer('sol-send-from', true); buzz();
  }
  function closeFrom() { drawer('sol-send-from', false); if (S) S.fromOpen = -1; buzz(); }

  function renderToList() {
    var list = $('sol-send-to-list'); if (!list || !S || !window.WDU) return;
    var groups = walletGroups();
    var rec = recents();
    var top = '';
    if (rec.length) {
      top = '<div class="wdu-hint"><span class="wdu-chip">Recent</span><span>Addresses you sent to before.</span></div>';
      rec.forEach(function (a) {
        top += '<div class="wdu-key sol-recent" role="button" data-sol-recent="' + window.WDU.esc(a) + '" data-copy-addr="' + window.WDU.esc(a) + '" data-copy-name="Recent">'
          + '<i class="material-icons-round wdu-kn">history</i><span class="wdu-ktxt"><span class="wdu-ktitle">' + window.WDU.esc(shortAddr(a)) + '</span><span class="wdu-ksub">Recent recipient</span></span></div>';
      });
    }
    window.WDU.renderList(list, wduOpts({
      groups: groups, hint: false, topHtml: top,
      isOpen: function (gi) { return gi === S.toOpen; },
      isKeySel: function (gi, ki) { return !!S.to && groups[gi].keys[ki] === S.to; },
      onExpand: function (gi) { S.toOpen = (S.toOpen === gi) ? -1 : gi; renderToList(); },
      onKey: function (gi, ki) {
        var a = groups[gi].keys[ki];
        if (a === S.to) { var inp = $('sol-send-to'); if (inp) inp.value = ''; onTo(''); } else setTo(a);   // tapping the selected address clears it, like EVM
        closeRecipients();
      }
    }));
    if (!list._solRecentBound && typeof list.addEventListener === 'function') {
      list._solRecentBound = true;
      list.addEventListener('click', function (e) {
        var t = e.target && e.target.closest ? e.target.closest('[data-sol-recent]') : null;
        if (!t) return;
        var a = t.getAttribute('data-sol-recent');
        if (a && SOL.isAddress(a)) { setTo(a); closeRecipients(); buzz(); }
      });
    }
  }
  function openRecipients() {
    if (!S || !window.WDU) return;
    S.toOpen = S.to ? groupIndexOf(walletGroups(), S.to) : -1;
    renderToList(); drawer('sol-send-to', true); buzz();
  }
  function closeRecipients() { drawer('sol-send-to', false); if (S) S.toOpen = -1; }

  // ── token sheet: the EVM "Select token" sheet (sw-tp-* rows, All/network chips, highest value first) ──
  function usdValue(t) {
    var p = priceOf(t); if (p === null) return 0;
    var v = Number(SOL.formatUnits(t.amountRaw, t.decimals)) * p;
    return isFinite(v) ? v : 0;
  }
  function fmtCurrency(v) {
    try { if (typeof window._formatCurrencyDisplay === 'function') return window._formatCurrencyDisplay(v); } catch (e) { /* ignore */ }
    return '$' + v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function renderTokenSheet() {
    var chips = $('sol-send-sheet-chains'), list = $('sol-send-sheet-list'); if (!chips || !list || !S) return;
    clear(chips);
    var chip = el('div', 'send-sheet-chip on', 'Solana'); chip.setAttribute('role', 'button'); chips.appendChild(chip);
    var prevTop = list.scrollTop; clear(list);
    var q = String(S.tokQuery || '').toLowerCase();
    var rows = S.tokens.filter(function (t) {
      if (!q) return true;
      return (sym(t) + ' ' + String(t.name || '') + ' ' + String(t.mint || '')).toLowerCase().indexOf(q) !== -1;
    }).map(function (t) { return { t: t, usd: usdValue(t) }; });
    rows.sort(function (a, b) { return (b.usd - a.usd) || (a.t.native ? -1 : b.t.native ? 1 : 0); });
    if (!rows.length) { list.appendChild(el('div', 'sw-tp-empty', q ? 'No tokens found' : 'No tokens on this network yet.')); return; }
    rows.forEach(function (r) {
      var t = r.t, isSel = S.tok && S.tok.mint === t.mint;
      var row = el('div', 'sw-tp-row' + (isSel ? ' sel' : '')); row.setAttribute('role', 'button');
      var ico = el('div', 'sw-tp-ico'); ico.appendChild(makeIcon(t, 36));
      var info = el('div', 'sw-tp-row-main');
      info.appendChild(el('div', 'sw-tp-sym', sym(t)));
      info.appendChild(el('div', 'sw-tp-name', (t.name ? SOL.tokens.cleanText(t.name, 24) : sym(t)) + (t.unknown ? ' · unverified' : '')));
      var has = t.amountRaw > ZERO;
      var right = el('div', 'sw-tp-right');
      right.appendChild(el('div', 'sw-tp-bal' + (has ? ' has' : ''), has ? fmtUi(t.amountRaw, t.decimals, 4) : '0'));
      right.appendChild(el('div', 'sw-tp-usd' + (has ? ' has' : ''), has && r.usd > 0 ? fmtCurrency(r.usd) : ''));
      row.appendChild(ico); row.appendChild(info); row.appendChild(right);
      if (isSel) row.appendChild(el('span', 'material-icons-round sw-tp-check', 'check'));
      row.onclick = function () { selectToken(t); closeTokens(); };
      list.appendChild(row);
    });
    if (S.tokenFail) list.appendChild(el('div', 'sw-tp-empty', 'Some tokens may be missing: the token list could not be loaded completely.'));
    list.scrollTop = prevTop;
  }
  function openTokens() {
    var sheet = $('sol-send-token-sheet'), back = $('sol-send-sheet-backdrop'); if (!sheet || !isLoaded() || S.sending) return;
    S.tokQuery = '';
    var inp = $('sol-send-sheet-search'); if (inp) inp.value = '';
    if (!sheet._swipe && typeof window.attachSheetSwipeClose === 'function') {
      sheet._swipe = true;
      window.attachSheetSwipeClose(sheet, { closeFn: closeTokens, scroller: 'sol-send-sheet-list' });
      if (typeof window.attachBackdropSwipeClose === 'function') window.attachBackdropSwipeClose(back, closeTokens);
    }
    if (sheet._sheetSwipe) sheet._sheetSwipe.reset(); else { sheet.style.transform = ''; sheet.style.transition = ''; }
    renderTokenSheet();
    sheet.classList.add('open'); if (back) back.classList.add('open'); buzz();
  }
  function closeTokens() {
    var sheet = $('sol-send-token-sheet'), back = $('sol-send-sheet-backdrop');
    try { var ae = document.activeElement; if (ae && ae.id === 'sol-send-sheet-search') ae.blur(); } catch (e) { /* ignore */ }
    if (sheet) sheet.classList.remove('open');
    if (back) back.classList.remove('open');
  }
  function tokenFilter(v) { if (!S) return; S.tokQuery = String(v || '').trim(); renderTokenSheet(); }
  async function tokenPaste() {
    var inp = $('sol-send-sheet-search'); if (!inp) return;
    try {
      var txt = (typeof window.oneReadClipboard === 'function') ? await window.oneReadClipboard() : await navigator.clipboard.readText();
      if (txt) { inp.value = String(txt).trim(); tokenFilter(inp.value); return; }
    } catch (e) { /* fall through to focus */ }
    inp.focus();
  }
  function selectToken(t) {
    if (!S) return;
    S.tok = t; S.amountStr = ''; S.amountRaw = null; S.maxMode = false; S.maxTries = 0;
    var inp = $('sol-send-amount'); if (inp) inp.value = '';
    schedulePlan(0);
  }

  // ── open / close ──
  function selection() {
    if (!SOL.store.isLoaded()) return null;
    var sel = SOL.store.getSelected();
    if (sel) return sel;
    var gs = SOL.store.getGroups();
    for (var i = 0; i < gs.length; i++) { if (gs[i].count > 0 && SOL.store.setSelected(gs[i].id, 0)) return SOL.store.getSelected(); }
    return null;
  }
  // open({ to?, mint?, amount? })
  function open(opts) {
    opts = opts || {};
    if (!SOL.enabled()) { toast('Solana is switched off', 'info'); return false; }
    var ov = $('sol-send-overlay'); if (!ov) return false;
    var sel = selection();
    if (!sel) { toast('Add a Solana wallet first', 'info'); return false; }
    if (S && S.sending) { ov.classList.add('open'); return true; }
    S = { from: sel.address, tokens: [], tok: null, amountStr: '', amountRaw: null, to: '', plan: null, planErr: null, planning: false, planSeq: 0, loadSeq: 0,
      tier: savedTier(), maxMode: false, maxTries: 0, loaded: false, loadFailed: false, lamports: null, prices: {}, timer: null, sending: false, msg: null,
      pending: (opts.mint || opts.amount) ? { mint: (typeof opts.mint === 'string' && SOL.isAddress(opts.mint)) ? opts.mint : null, amount: (typeof opts.amount === 'string' && /^\d+(\.\d+)?$/.test(opts.amount)) ? opts.amount : null } : null };
    var a = $('sol-send-amount'); if (a) a.value = '';
    var t = $('sol-send-to'); if (t) t.value = '';
    if (typeof opts.to === 'string' && SOL.isAddress(opts.to)) { S.to = opts.to; if (t) t.value = opts.to; }
    renderAll();
    ov.classList.add('open'); buzz();
    loadBalances();
    return true;
  }
  function openWithAddress(addr, extra) {
    extra = extra || {};
    return open({ to: addr, mint: extra.mint, amount: extra.amount });
  }
  function close() {
    if (S && S.sending) { toast('Sending… please wait', 'info'); return; }
    var ov = $('sol-send-overlay'); if (ov) ov.classList.remove('open');
    closeTokens(); drawer('sol-send-from', false); drawer('sol-send-to', false);
    window.SendConfirmOwner = null;
    if (typeof window.closeSendConfirmSheet === 'function') window.closeSendConfirmSheet();
    if (S) clearTimeout(S.timer);
    S = null;
  }
  function isOpen() { return !!S; }
  // Android Back: close the topmost Send surface first (drawers, token sheet), then the page itself
  function back() {
    var fo = $('sol-send-from-overlay'), to = $('sol-send-to-overlay'), sh = $('sol-send-token-sheet');
    if (fo && fo.style.pointerEvents === 'all') { closeFrom(); return; }
    if (to && to.style.pointerEvents === 'all') { closeRecipients(); return; }
    if (sh && sh.classList.contains('open')) { closeTokens(); return; }
    close();
  }

  // QR result routed here by the scanner (see qr-scanner.js). `res` comes from qrClassify with family 'svm'.
  function applyScan(res) {
    if (!res || !res.address || !SOL.isAddress(res.address)) { toast('That QR code is not a valid Solana address', 'warning'); return; }
    if (S) {
      setTo(res.address);
      if (typeof res.token === 'string' && SOL.isAddress(res.token) && S.loaded) {
        var t = S.tokens.filter(function (x) { return x.mint === res.token; })[0];
        if (t) selectToken(t); else { S.msg = { text: 'You don’t hold the token this QR code asks for.', kind: 'error' }; renderAll(); }
      }
      if (typeof res.amount === 'string' && S.loaded && SOL.parseUnits(res.amount, S.tok.decimals) !== null) {
        S.amountStr = res.amount; var inp = $('sol-send-amount'); if (inp) inp.value = res.amount; S.maxMode = false; schedulePlan(0);
      }
      return;
    }
    openWithAddress(res.address, { mint: res.token, amount: res.amount });
  }

  // ── confirm sheet: the EVM #send-confirm-sheet (csheet-* fields); rent / total / notes go in its extra block ──
  function setCfStatus(text, kind) {
    var x = $('csheet-xstatus'); if (!x) return;
    x.textContent = text || ''; x.className = 'csheet-xstatus' + (kind ? ' ' + kind : '');
    var ex = $('csheet-extra'); if (ex && text) ex.style.display = '';
  }
  function setCfLink(sig) {
    var a = $('csheet-xlink'); if (!a) return;
    if (sig && /^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(sig)) { a.href = SOL.CHAIN.explorerTx + sig; a.textContent = 'View on Solscan'; a.style.display = ''; } else { a.removeAttribute('href'); a.textContent = ''; a.style.display = 'none'; }
  }
  function cfRow(box, label, value, id) {
    var r = el('div', 'csheet-xrow'); if (id) r.id = id;
    r.appendChild(el('span', '', label)); r.appendChild(el('span', '', value)); box.appendChild(r);
  }
  function cfBtn(label, disabled) {
    var b = $('confirm-send-btn'); if (!b) return;
    b.disabled = !!disabled;
    clear(b);
    var ic = el('span', 'material-icons-round', 'send'); ic.style.fontSize = '18px'; b.appendChild(ic);
    b.appendChild(el('span', '', label));
  }
  function shortMid(a, h, t) { a = String(a || ''); return a.length > h + t + 1 ? a.slice(0, h) + '…' + a.slice(-t) : a; }
  function review() {
    if (!S || S.sending) return;
    var st = computeLabel();
    if (!st.ok || !S.plan || typeof window.showSendConfirmShell !== 'function') return;
    var plan = S.plan, tok = S.tok, tier = tierObj();
    var own = walletName(S.to);
    // csheet-* fields of the shared EVM sheet
    var amt = $('csheet-amount'); if (amt) amt.textContent = fmtUi(plan.amountRaw, tok.decimals);
    var usd = $('csheet-usd'); if (usd) usd.textContent = usdText(tok, plan.amountRaw) || '≈ $0.00';
    var ts = $('csheet-token-sym'); if (ts) ts.textContent = sym(tok);
    var ti = $('csheet-token-icon'); if (ti) { clear(ti); ti.style.background = 'transparent'; ti.appendChild(makeIcon(tok, 24)); }
    var fr = $('csheet-from'); if (fr) fr.textContent = shortMid(S.from, 8, 6);
    var to = $('csheet-to'); if (to) to.textContent = shortMid(S.to, 10, 8);
    var nw = $('csheet-network'); if (nw) nw.textContent = 'Solana';
    var gas = $('csheet-gas'); if (gas) { gas.textContent = fmtSol(tier.totalLamports, 9) + ' SOL · ' + tier.label; gas.style.color = ''; }
    // extra block
    var rows = $('csheet-xrows'), notes = $('csheet-xnotes');
    clear(rows); clear(notes);
    if (plan.createAta) cfRow(rows, 'Token account rent', '+' + fmtSol(plan.rentLamports, 6) + ' SOL', 'csheet-xrent');
    var total = tier.totalLamports + plan.rentLamports + (tok.mint ? ZERO : plan.amountRaw);
    cfRow(rows, 'Total SOL used', fmtSol(total, 9) + ' SOL', 'csheet-xtotal');
    if (own) addNote(notes, '', 'account_balance_wallet', 'Your wallet: ' + own);
    else if (S.to === S.from) addNote(notes, '', 'account_balance_wallet', 'Your own address');
    if (plan.createAta) addNote(notes, '', 'info', 'The recipient doesn’t hold this token yet, so a token account is created for them. The rent is a one-time cost.');
    plan.warnings.forEach(function (x) { addNote(notes, 'warn', 'warning_amber', x); });
    if (!own && S.to !== S.from && recents().indexOf(S.to) < 0) addNote(notes, 'warn', 'help_outline', 'You haven’t sent to this address before. Check every character: transfers can’t be reversed.');
    setCfStatus(''); setCfLink(null);
    var ex = $('csheet-extra'); if (ex) ex.style.display = '';
    window.SendConfirmOwner = { canClose: function () { return !(S && S.sending); }, onClose: function () { if (ex) ex.style.display = 'none'; } };
    window.showSendConfirmShell(confirm);
    if (S.unknown) cfBtn('Close', false);   // an earlier attempt may still land: this button only closes
  }
  function closeConfirm() {
    if (S && S.sending) return;
    if (typeof window.closeSendConfirmSheet === 'function') window.closeSendConfirmSheet();
  }

  function recordHistory(snap, res, failed) {
    try {
      if (typeof window.saveTxToHistory !== 'function') return;
      window.saveTxToHistory({
        type: 'send', hash: res.signature, chainId: SOL.CHAIN_ID, fromChainId: SOL.CHAIN_ID,
        pair: snap.ui + ' ' + snap.sym + ' → ' + shortAddr(snap.to), wallet: snap.from, walletIndex: 1,
        block: res.slot || null, isDry: false, failed: !!failed, fromAmt: snap.ui, fromToken: snap.sym, amount: snap.ui, symbol: snap.sym
      });
    } catch (e) { /* history must never break a finished send */ }
  }
  function showResult(snap, res, ok, failMsg) {
    if (typeof window._sndSsoOpen !== 'function') { toast(ok ? 'Sent' : (failMsg || 'Send failed'), ok ? 'check_circle' : 'error'); return; }
    window._sndSsoOpen({
      amt: snap.ui, sym: snap.sym, logoURI: snap.native ? SOL.CHAIN.logoURI : '', iconBg: snap.color, iconText: sym(snap.tok).slice(0, 2).toUpperCase(),
      fromAddr: snap.from, toAddr: snap.to, chainName: 'Solana', gasMode: snap.tierLabel, block: res.slot || '', hash: res.signature,
      explorerBase: SOL.CHAIN.explorerTx, chainId: SOL.CHAIN_ID, failed: !ok, failMsg: failMsg
    });
  }

  async function confirm() {
    if (S && S.unknown) { close(); return; }
    if (!S || S.sending || !S.plan) return;
    var plan = S.plan, tok = S.tok, tier = tierObj();
    var snap = { from: S.from, to: S.to, ui: SOL.formatUnits(plan.amountRaw, tok.decimals), sym: sym(tok), native: !tok.mint, tok: tok, color: '#' + (safeColor(tok.color).slice(1)), tierLabel: tier.label };
    S.sending = true;
    cfBtn('Signing…', true);
    setCfStatus(''); setCfLink(null);
    var labels = { signing: 'Signing…', sending: 'Sending…', confirming: 'Confirming…' };
    try {
      var res = await SOL.tx.send(plan, S.tier, function (stage) { if (labels[stage]) cfBtn(labels[stage], true); });
      S.sending = false;
      if (res.status === 'confirmed') {
        recordHistory(snap, res, false); addRecent(snap.to);
        close(); // closes every Send overlay
        showResult(snap, res, true);
        try { if (SOL.home && SOL.home.refresh) SOL.home.refresh(true); } catch (e) { /* ignore */ }
        return;
      }
      if (res.status === 'failed') {
        var fm = SOL.tx.friendlyError({ data: { err: res.err } }, plan);
        recordHistory(snap, res, true);
        close(); showResult(snap, res, false, fm);
        try { if (SOL.home && SOL.home.refresh) SOL.home.refresh(true); } catch (e) { /* ignore */ }
        return;
      }
      if (res.status === 'expired') {
        cfBtn('Try again', false);
        setCfStatus('The network didn’t confirm it in time, so nothing was sent. You can try again.', 'error');
        return;
      }
      // unknown: it may still land. Keep the sheet open with a link so the person can check before sending again.
      S.unknown = true;
      cfBtn('Close', false);
      setCfStatus('Couldn’t confirm it yet. It may still go through. Check Solscan before sending again.', 'error');
      setCfLink(res.signature);
      try { if (SOL.home && SOL.home.refresh) setTimeout(function () { SOL.home.refresh(true); }, 8000); } catch (e) { /* ignore */ }
    } catch (e) {
      S.sending = false;
      cfBtn('Try again', false);
      setCfStatus(SOL.tx.friendlyError(e, plan), 'error');
      if (e && e.signature) setCfLink(null);
    }
  }

  // ── events ──
  SOL.on('store:selected', function (sel) {
    if (!S || S.sending || !sel || !sel.address || sel.address === S.from) return;
    S.from = sel.address; S.tok = null; S.tokens = []; S.amountStr = ''; S.maxMode = false;
    var a = $('sol-send-amount'); if (a) a.value = '';
    renderAll(); loadBalances();
  });
  SOL.on('store:locked', function () { if (S && !S.sending) close(); });

  SOL.send = {
    open: open, openWithAddress: openWithAddress, close: close, back: back, isOpen: isOpen, applyScan: applyScan,
    pickFrom: pickFrom, closeFrom: closeFrom, openTokens: openTokens, closeTokens: closeTokens, tokenFilter: tokenFilter, tokenPaste: tokenPaste,
    openRecipients: openRecipients, closeRecipients: closeRecipients,
    onAmount: onAmount, setPct: setPct, onTo: onTo, paste: paste, scan: scan, review: review, closeConfirm: closeConfirm, confirm: confirm
  };
})();
