// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: SEND SCREENS (P3)
// SOL.send: the Send page (token, amount, recipient, fee tier), pickers, confirm sheet, result handling.
// All chain work and every signature go through SOL.tx (this file never touches a secret). Everything that came
// from the network or a QR code is written with textContent. Own overlays only: the EVM send flow is not reused.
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
    u.textContent = (isLoaded() && S.amountRaw != null) ? usdText(S.tok, S.amountRaw) : '';
  }
  function renderTiers() {
    var box = $('sol-send-tiers'), hint = $('sol-send-tier-hint'); if (!box) return;
    clear(box);
    var defs = S && S.plan ? S.plan.tiers : SOL.tx.TIER_DEFS.map(function (d) { return { id: d.id, label: d.label, hint: d.hint, totalLamports: null }; });
    defs.forEach(function (t) {
      var b = el('button', 'sol-tier' + (S && S.tier === t.id ? ' on' : ''));
      b.type = 'button';
      b.setAttribute('aria-label', t.label + ' fee');
      b.appendChild(el('span', 'sol-tier-n', t.label));
      b.appendChild(el('span', 'sol-tier-c', t.totalLamports == null ? '—' : fmtSol(t.totalLamports, 6)));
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
  function openRecipients() {
    var ov = $('sol-send-to-overlay'), box = $('sol-send-to-list'); if (!ov || !box || !S) return;
    clear(box);
    var mine = [];
    SOL.store.getGroups().forEach(function (g) {
      g.wallets.forEach(function (w, i) { if (w.address !== S.from) mine.push({ addr: w.address, name: g.name + ' · ' + (w.label ? w.label : 'Wallet ' + (i + 1)) }); });
    });
    var rec = recents().filter(function (a) { return a !== S.from && !mine.some(function (m) { return m.addr === a; }); });
    function row(name, addr) {
      var r = el('div', 'sol-wp-row'); var t = el('div', 'sol-wp-txt');
      t.appendChild(el('div', 'sol-wp-name', name)); t.appendChild(el('div', 'sol-wp-addr', shortAddr(addr)));
      r.appendChild(t);
      r.onclick = function () { setTo(addr); closeRecipients(); buzz(); };
      box.appendChild(r);
    }
    if (mine.length) { box.appendChild(el('div', 'sol-sub', 'My wallets')); mine.forEach(function (m) { row(m.name, m.addr); }); }
    if (rec.length) { box.appendChild(el('div', 'sol-sub', 'Recent')); rec.forEach(function (a) { row(shortAddr(a), a); }); }
    if (!mine.length && !rec.length) box.appendChild(el('div', 'sol-sheet-text', 'No other Solana wallets or recent recipients yet. Paste or scan an address.'));
    ov.classList.add('open'); buzz();
  }
  function closeRecipients() { var ov = $('sol-send-to-overlay'); if (ov) ov.classList.remove('open'); }

  // ── token sheet ──
  function openTokens() {
    var ov = $('sol-send-token-overlay'), box = $('sol-send-token-list'); if (!ov || !box || !isLoaded() || S.sending) return;
    clear(box);
    S.tokens.forEach(function (t) {
      var r = el('div', 'sol-wp-row' + (S.tok.mint === t.mint ? ' on' : ''));
      r.appendChild(makeIcon(t, 30));
      var tx = el('div', 'sol-wp-txt');
      tx.appendChild(el('div', 'sol-wp-name', sym(t) + (t.unknown ? ' · unverified' : '')));
      tx.appendChild(el('div', 'sol-wp-addr', fmtUi(t.amountRaw, t.decimals, 6) + ' ' + sym(t)));
      r.appendChild(tx);
      if (S.tok.mint === t.mint) r.appendChild(icon('check'));
      r.onclick = function () { selectToken(t); closeTokens(); };
      box.appendChild(r);
    });
    if (S.tokenFail) box.appendChild(el('div', 'sol-sheet-text', 'Some tokens may be missing: the token list could not be loaded completely.'));
    ov.classList.add('open'); buzz();
  }
  function closeTokens() { var ov = $('sol-send-token-overlay'); if (ov) ov.classList.remove('open'); }
  function selectToken(t) {
    if (!S) return;
    S.tok = t; S.amountStr = ''; S.amountRaw = null; S.maxMode = false; S.maxTries = 0;
    var inp = $('sol-send-amount'); if (inp) inp.value = '';
    schedulePlan(0);
  }

  // ── open / close ──
  function pickFrom() { if (S && !S.sending && SOL.home && SOL.home.openPicker) SOL.home.openPicker(); }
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
    ['sol-send-overlay', 'sol-send-token-overlay', 'sol-send-to-overlay', 'sol-send-confirm-overlay'].forEach(function (id) { var o = $(id); if (o) o.classList.remove('open'); });
    if (S) clearTimeout(S.timer);
    S = null;
  }
  function isOpen() { return !!S; }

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

  // ── confirm sheet ──
  function setCfStatus(text, kind) {
    var s = $('sol-cf-status'); if (!s) return;
    s.textContent = text || ''; s.className = 'send-status' + (text ? ' show ' + (kind || '') : '');
  }
  function setCfLink(sig) {
    var a = $('sol-cf-link'); if (!a) return;
    if (sig && /^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(sig)) { a.href = SOL.CHAIN.explorerTx + sig; a.style.display = ''; } else { a.removeAttribute('href'); a.style.display = 'none'; }
  }
  function review() {
    if (!S || S.sending) return;
    var st = computeLabel();
    if (!st.ok || !S.plan) return;
    var plan = S.plan, tok = S.tok, tier = tierObj();
    $('sol-cf-amount').textContent = fmtUi(plan.amountRaw, tok.decimals) + ' ' + sym(tok);
    $('sol-cf-usd').textContent = usdText(tok, plan.amountRaw);
    $('sol-cf-from').textContent = S.from;
    $('sol-cf-to').textContent = S.to;
    var own = walletName(S.to);
    $('sol-cf-to-tag').textContent = own ? 'Your wallet: ' + own : (S.to === S.from ? 'Your own address' : '');
    $('sol-cf-fee').textContent = fmtSol(tier.totalLamports, 9) + ' SOL · ' + tier.label;
    var rentRow = $('sol-cf-rent-row');
    if (rentRow) rentRow.style.display = plan.createAta ? '' : 'none';
    $('sol-cf-rent').textContent = plan.createAta ? '+' + fmtSol(plan.rentLamports, 6) + ' SOL' : '';
    var total = tier.totalLamports + plan.rentLamports + (tok.mint ? ZERO : plan.amountRaw);
    $('sol-cf-total').textContent = fmtSol(total, 9) + ' SOL';
    var w = $('sol-cf-warn'); clear(w);
    if (plan.createAta) addNote(w, '', 'info', 'The recipient doesn’t hold this token yet, so a token account is created for them. The rent is a one-time cost.');
    plan.warnings.forEach(function (x) { addNote(w, 'warn', 'warning_amber', x); });
    if (!own && S.to !== S.from && recents().indexOf(S.to) < 0) addNote(w, 'warn', 'help_outline', 'You haven’t sent to this address before. Check every character: transfers can’t be reversed.');
    setCfStatus(''); setCfLink(null);
    var b = $('sol-cf-btn'); if (b) b.disabled = false;
    var l = $('sol-cf-btn-label'); if (l) l.textContent = 'Confirm and send';
    var c = $('sol-cf-cancel'); if (c) c.disabled = false;
    var ov = $('sol-send-confirm-overlay'); if (ov) ov.classList.add('open');
    buzz();
  }
  function closeConfirm() {
    if (S && S.sending) return;
    var ov = $('sol-send-confirm-overlay'); if (ov) ov.classList.remove('open');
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
    var b = $('sol-cf-btn'), l = $('sol-cf-btn-label'), c = $('sol-cf-cancel');
    if (b) b.disabled = true; if (c) c.disabled = true;
    setCfStatus(''); setCfLink(null);
    var labels = { signing: 'Signing…', sending: 'Sending…', confirming: 'Confirming…' };
    try {
      var res = await SOL.tx.send(plan, S.tier, function (stage) { if (l && labels[stage]) l.textContent = labels[stage]; });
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
        if (l) l.textContent = 'Try again'; if (b) b.disabled = false; if (c) c.disabled = false;
        setCfStatus('The network didn’t confirm it in time, so nothing was sent. You can try again.', 'error');
        return;
      }
      // unknown: it may still land. Keep the sheet open with a link so the person can check before sending again.
      S.unknown = true;
      if (l) l.textContent = 'Close'; if (b) b.disabled = false; if (c) c.disabled = true;
      setCfStatus('Couldn’t confirm it yet. It may still go through. Check Solscan before sending again.', 'error');
      setCfLink(res.signature);
      try { if (SOL.home && SOL.home.refresh) setTimeout(function () { SOL.home.refresh(true); }, 8000); } catch (e) { /* ignore */ }
    } catch (e) {
      S.sending = false;
      if (l) l.textContent = 'Try again'; if (b) b.disabled = false; if (c) c.disabled = false;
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
    open: open, openWithAddress: openWithAddress, close: close, isOpen: isOpen, applyScan: applyScan,
    pickFrom: pickFrom, openTokens: openTokens, closeTokens: closeTokens, openRecipients: openRecipients, closeRecipients: closeRecipients,
    onAmount: onAmount, setPct: setPct, onTo: onTo, paste: paste, scan: scan, review: review, closeConfirm: closeConfirm, confirm: confirm
  };
})();
