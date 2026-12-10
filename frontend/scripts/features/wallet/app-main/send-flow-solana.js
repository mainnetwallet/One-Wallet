// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SEND: SOLANA BRANCH OF THE EXISTING SEND SCREEN
// No Solana screen of its own: the existing Send page, wallet drawers, token sheet, confirm sheet and success card
// are driven here while the picked chain is Solana (SendSol.on()). The existing send-*.js functions each take one
// early branch into this file; their EVM path is unchanged.
// All chain work and every signature go through SOL.tx (this file never touches a secret). Everything that came
// from the network or a QR code is written with textContent. Amounts are BigInt end to end.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || window.SendSol) return;

  var TIER_KEY = 'one_sol_fee_tier_v1', RECENT_KEY = 'one_sol_recent_v1', MAX_RECENT = 8, PLAN_DELAY = 450;
  var TIERS = ['slow', 'standard', 'fast', 'turbo'];
  var NATIVE_ID = 'sol-native';
  var ZERO = BigInt(0);

  // from = sending address, mint = picked token (null = SOL)
  var S = { from: null, mint: null, tokens: [], loaded: false, loadFailed: false, tokenFail: false, lamports: null, prices: {}, loadSeq: 0,
    plan: null, planErr: null, planning: false, planSeq: 0, planKey: '', timer: null, maxMode: false, maxTries: 0, sending: false };

  function $(id) { return document.getElementById(id); }
  function toast(msg, icon) { try { if (typeof window.showToast === 'function') window.showToast(msg, icon || 'info'); } catch (e) { /* ignore */ } }
  function buzz() { try { if (typeof window.haptic === 'function') window.haptic(); } catch (e) { /* ignore */ } }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  }
  function short(a) { a = String(a || ''); return a.length > 12 ? a.slice(0, 6) + '…' + a.slice(-4) : a; }
  function safeColor(c) { return (typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c)) ? c : '#6b7280'; }

  function available() { try { return !!(SOL.enabled() && SOL.family); } catch (e) { return false; } }
  function isSol(chainId) { return available() && chainId !== null && chainId !== undefined && Number(chainId) === SOL.CHAIN_ID; }
  function on() { try { return typeof sendSelectedChainId !== 'undefined' && isSol(sendSelectedChainId); } catch (e) { return false; } }
  function isOpenModal() { var o = $('send-overlay'); return !!(o && o.classList.contains('open')); }

  // ── persisted choices (public values only) ──
  function tierId() {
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

  // ── wallets ──
  function walletInfo(addr) {
    if (!addr || !SOL.store.isLoaded()) return null;
    var f = SOL.store.findAddress(addr);
    if (!f) return null;
    var g = SOL.store.getGroup(f.groupId), w = g && g.wallets[f.walletIdx];
    if (!g || !w) return null;
    return { group: g.name, idx: f.walletIdx, label: w.label || ('Wallet ' + (f.walletIdx + 1)), address: w.address };
  }
  // The Solana wallet to start from: the one picked here before, else Home's pick (Home on Solana), else the wallet
  // linked to the EVM wallet the Send screen was showing, else the selected Solana wallet, else the first one.
  function pickFromDefault() {
    if (!SOL.store.isLoaded()) return null;
    var homeSol = !!(SOL.home && SOL.home.isActive && SOL.home.isActive());
    var sel = SOL.store.getSelected();
    if (homeSol && sel) return sel.address;
    if (S.from && SOL.store.findAddress(S.from)) return S.from;
    try {
      var pk = (typeof _sendFromSelectedPk !== 'undefined' && _sendFromSelectedPk) || '';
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

  // ── number display ──
  function fmtUi(raw, dec, maxFrac) {
    var s = SOL.formatUnits(raw, dec);
    if (s === null) return '—';
    var i = s.indexOf('.');
    if (i >= 0 && maxFrac != null && s.length - i - 1 > maxFrac) s = s.slice(0, i + 1 + maxFrac).replace(/\.?0+$/, '');
    return s;
  }
  function fmtSol(l, maxFrac) { return fmtUi(l, 9, maxFrac == null ? 6 : maxFrac); }
  function money(v) {
    try { if (typeof _formatCurrencyDisplay === 'function') return _formatCurrencyDisplay(v); } catch (e) { /* ignore */ }
    return '$' + v.toFixed(2);
  }
  function priceOf(tok) {
    var m = tok && S.prices[tok.mint || SOL.MINTS.wsol];
    return (m && typeof m.usd === 'number' && isFinite(m.usd) && m.usd > 0) ? m.usd : 0;
  }
  function usdOf(tok, raw) {
    if (!tok || raw == null) return 0;
    var v = Number(SOL.formatUnits(raw, tok.decimals)) * priceOf(tok);
    return isFinite(v) ? v : 0;
  }

  // ── tokens ──
  var NATIVE_META = function (raw) { return { native: true, mint: null, symbol: 'SOL', name: 'Solana', decimals: 9, program: null, amountRaw: raw, color: '#9945ff' }; };
  function curTok() {
    for (var i = 0; i < S.tokens.length; i++) if (S.tokens[i].mint === S.mint) return S.tokens[i];
    return S.mint ? null : NATIVE_META(S.lamports === null ? ZERO : S.lamports);
  }
  function symOf(t) { return SOL.tokens.cleanText(t && t.symbol, 12) || '?'; }
  function iconEl(tok) {
    var col = safeColor(tok.color);
    var ic = el('div');
    ic.style.cssText = 'width:100%;height:100%;border-radius:50%;overflow:hidden;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:800;color:' + col + ';';
    var fallback = function () { ic.textContent = tok.native ? '◎' : symOf(tok).slice(0, 2).toUpperCase(); };
    if (tok.native && SOL.CHAIN.logoURI) {
      var img = new Image(); img.alt = '';
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
      img.onerror = function () { if (img.parentNode) img.parentNode.removeChild(img); fallback(); };
      img.src = SOL.CHAIN.logoURI;
      ic.appendChild(img);
    } else fallback();
    return ic;
  }

  // ── balances ──
  var _loading = null, _loadingFor = null;
  function load(force) {
    var from = S.from;
    if (!from) return Promise.resolve();
    if (_loading && _loadingFor === from && !force) return _loading;
    var seq = ++S.loadSeq;
    S.loadFailed = false;
    _loadingFor = from;
    _loading = (async function () {
      var lamports = null, byMint = null, tokenFail = false;
      try { lamports = await SOL.rpc.getBalance(from); } catch (e) { lamports = null; }
      try { byMint = (await SOL.tokens.fetchAccounts(from)).byMint; } catch (e) { tokenFail = true; }
      if (seq !== S.loadSeq || S.from !== from) return;
      _loading = null;
      if (lamports === null) { S.loadFailed = true; refresh(); return; }
      S.lamports = lamports;
      var list = [NATIVE_META(lamports)];
      if (byMint) {
        SOL.tokens.buildRows(byMint).forEach(function (r) {
          if (r.decimals == null || !(r.amountRaw > ZERO)) return;
          list.push({ native: false, mint: r.mint, symbol: r.symbol, name: r.name, decimals: r.decimals, program: r.program, amountRaw: r.amountRaw, color: r.color, unknown: !!r.unknown });
        });
      }
      S.tokens = list; S.tokenFail = tokenFail; S.loaded = true;
      applyPending();
      refresh();
      try {
        var r = await SOL.prices.get(list.map(function (t) { return t.mint || SOL.MINTS.wsol; }));
        if (seq !== S.loadSeq) return;
        S.prices = (r && r.map) || {};
        refresh();
      } catch (e) { /* no prices: the USD line stays at zero */ }
    })();
    return _loading;
  }
  function setFrom(addr) {
    if (addr === S.from) return;
    S.from = addr; S.tokens = []; S.loaded = false; S.loadFailed = false; S.lamports = null; S.loadSeq++; _loading = null;
  }

  // a token / amount asked for by a QR code or payment link, applied once the balances are known
  var _pending = null;
  function applyPending() {
    var p = _pending; if (!p || !S.loaded) return;
    _pending = null;
    var want = null;
    if (p.mint) {
      want = S.tokens.filter(function (t) { return t.mint === p.mint; })[0] || null;
      if (!want) { status('You don’t hold the token this QR code asks for.', 'error'); return; }
      if (S.mint !== want.mint) setToken(want.mint);
    }
    var tok = curTok();
    if (p.amount && tok && SOL.parseUnits(p.amount, tok.decimals) !== null) setAmount(p.amount);
  }

  // ── DOM pieces of the existing screen ──
  function amountInput() { return $('send-amount'); }
  function amountStr() { var a = amountInput(); return a ? String((a.dataset && a.dataset.fullVal) || a.value || '').trim() : ''; }
  function setAmount(s) {
    var a = amountInput(); if (!a) return;
    a.value = s; a.dataset.fullVal = s;
    if (typeof _updateSendSliderUI === 'function') _updateSendSliderUI(0);
    schedulePlan(0);
  }
  function toStr() { var t = $('send-to'); return t ? String(t.value || '').trim() : ''; }
  function toValid() { return SOL.isAddress(toStr()); }
  function status(text, kind, link) {
    var s = $('send-status'); if (!s) return;
    s.textContent = text || '';
    s.className = 'send-status' + (text ? ' show ' + (kind || '') : '');
    if (link) {
      var a = el('a', 'sol-cf-link', 'View on Solscan');
      a.href = link; a.target = '_blank'; a.rel = 'noopener noreferrer';
      s.appendChild(a);
    }
  }
  function notes(box, plan, extra) {
    if (!box) return;
    box.textContent = '';
    var list = [];
    if (plan && plan.createAta) list.push({ icon: 'info', text: '+' + fmtSol(plan.rentLamports, 6) + ' SOL rent for the recipient’s token account (one time, paid by you).' });
    if (plan) plan.warnings.forEach(function (w) { list.push({ warn: true, icon: 'warning_amber', text: w }); });
    (extra || []).forEach(function (x) { list.push(x); });
    list.forEach(function (n) {
      var row = el('div', 'sol-send-note' + (n.warn ? ' warn' : ''));
      row.appendChild(el('span', 'material-icons-round', n.icon));
      row.appendChild(el('span', '', n.text));
      box.appendChild(row);
    });
    box.style.display = list.length ? 'flex' : 'none';
  }

  function renderBalance() {
    var b = $('send-bal-display'); if (!b) return;
    var tok = curTok();
    if (!S.from) { b.textContent = 'Balance —'; return; }
    if (!S.loaded || !tok) { b.textContent = S.loadFailed ? 'Couldn’t load your balance' : 'Balance —'; return; }
    b.textContent = 'Balance ' + fmtUi(tok.amountRaw, tok.decimals, 6) + ' ' + symOf(tok);
  }
  function renderPill() {
    var tok = curTok() || NATIVE_META(ZERO);
    var s = $('send-pill-sym'); if (s) s.textContent = symOf(tok);
    var i = $('send-pill-icon');
    if (i) { i.textContent = ''; i.style.background = safeColor(tok.color) + '22'; i.appendChild(iconEl(tok)); }
    try { _sendPillKey = ''; } catch (e) { /* the EVM pill is redrawn after leaving */ }
  }
  function renderFromBox() {
    var box = $('send-selected-wallet-box'); if (!box) return;
    var sel = $('send-key-selector'); if (sel) sel.style.display = 'none';
    var badge = $('send-key-count-badge'); if (badge) badge.style.display = 'none';
    var w = walletInfo(S.from);
    var num = $('send-sel-wallet-num'), label = $('send-sel-wallet-label'), addr = $('send-sel-wallet-addr');
    if (num) num.textContent = w ? String(w.idx + 1) : '◎';
    if (label) label.textContent = w ? (w.group + ' · ' + w.label) : (SOL.store.isLoaded() ? 'No Solana wallet' : 'Solana wallets are locked');
    if (addr) addr.textContent = w ? short(w.address) : '';
    if (typeof _showSendSelectedBox === 'function') _showSendSelectedBox();
  }
  function renderUsd() {
    var u = $('send-amount-usd'); if (!u) return;
    var tok = curTok(), raw = tok ? SOL.parseUnits(amountStr(), tok.decimals) : null;
    u.textContent = '≈ ' + money(raw === null ? 0 : usdOf(tok, raw));
  }
  function tierObj() { return S.plan ? SOL.tx.tierById(S.plan, tierId()) : null; }
  function renderFee() {
    var def = SOL.tx.TIER_DEFS.filter(function (d) { return d.id === tierId(); })[0];
    var g = $('send-gas-mode'); if (g) g.textContent = def ? def.label : 'Standard';
    var n = $('send-fee-note'); if (n) n.textContent = tierObj() ? fmtSol(tierObj().totalLamports, 6) + ' SOL' : '';
  }

  // ── form state ──
  function amountState() {
    var tok = curTok(), s = amountStr();
    if (!s) return { code: 'amount', label: 'Enter an amount' };
    var raw = tok ? SOL.parseUnits(s, tok.decimals) : null;
    if (tok && raw === null) return { code: 'decimals', label: 'Too many decimals', hint: tok.decimals === 0 ? 'This token has no decimals.' : 'This token allows up to ' + tok.decimals + ' decimals.' };
    if (raw === null || raw === ZERO) return { code: 'amount', label: 'Enter an amount' };
    if (S.loaded && raw > tok.amountRaw) return { code: 'balance', label: 'Not enough ' + symOf(tok), raw: raw };
    return { code: 'ok', raw: raw };
  }
  function computeState() {
    var a = amountState();
    if (a.code === 'amount') return { label: a.label, ok: false };
    if (!toStr()) return { label: 'Enter recipient address', ok: false };
    if (!toValid()) return { label: 'Invalid address', ok: false };
    if (!S.from) return { label: 'Select a wallet', ok: false };
    if (!S.loaded) return { label: S.loadFailed ? 'Balance unavailable' : 'Loading…', ok: false };
    if (a.code !== 'ok') return { label: a.label, ok: false, hint: a.hint };
    if (S.planErr) return { label: 'Can’t send', ok: false };
    if (S.planning || !S.plan) return { label: 'Checking…', ok: false };
    return { label: 'Review', ok: true };
  }
  function renderBtn() {
    var btn = $('send-btn'); if (!btn || S.sending) return;
    var st = computeState();
    btn.classList.remove('sending', 'confirming');
    btn.style.cssText = '';
    var lab = $('send-btn-label');
    if (!lab) {
      btn.innerHTML = '<span class="material-icons-round">send</span><span id="send-btn-label"></span>';
      lab = $('send-btn-label');
    }
    if (lab) lab.textContent = st.label;
    btn.disabled = !st.ok;
    btn.onclick = function () { openSendConfirmSheet(); };
  }
  function toHint() {
    var v = toStr();
    if (/^0x[0-9a-fA-F]{20,}$/.test(v)) return 'That looks like an Ethereum-style address. Enter a Solana address.';
    if (v.length >= 32 && !SOL.isAddress(v)) return 'Not a valid Solana address.';
    return '';
  }
  var _statusAuto = false; // the status line currently holds a form hint (safe to clear on the next change)
  function renderHints() {
    var msg = toHint() || S.planErr || (computeState().hint) || (S.loadFailed ? 'Couldn’t load your balance. Check your connection.' : '');
    if (msg) { status(msg, 'error'); _statusAuto = true; }
    else if (_statusAuto) { status(''); _statusAuto = false; }
  }
  function refresh() {
    if (!on()) return;
    renderFromBox(); renderPill(); renderBalance(); renderUsd(); renderFee(); renderBtn(); renderHints();
    notes($('send-sol-notes'), S.plan);
    if (S.loaded && !S.plan && !S.planning && !S.planErr && computeState().label === 'Checking…') schedulePlan(0);
    var sheet = $('send-token-sheet');
    if (sheet && sheet.classList.contains('open') && typeof _renderSendSheet === 'function') _renderSendSheet();
  }

  // ── planning (debounced; stale answers are dropped by the sequence number) ──
  function planKey() { var a = amountState(); return [S.from, toStr(), S.mint, a.raw == null ? '' : a.raw.toString()].join('|'); }
  function schedulePlan(delay) {
    clearTimeout(S.timer);
    var key = planKey();
    if (key === S.planKey && (S.plan || S.planning)) { refreshLight(); return; }
    S.planKey = key; S.plan = null; S.planErr = null; S.planSeq++;
    var a = amountState();
    if (!S.loaded || a.code !== 'ok' || !toValid()) { S.planning = false; refreshLight(); return; }
    S.planning = true; refreshLight();
    S.timer = setTimeout(replan, delay == null ? PLAN_DELAY : delay);
  }
  function refreshLight() { renderUsd(); renderFee(); renderBtn(); renderHints(); notes($('send-sol-notes'), S.plan); }
  async function replan() {
    var seq = S.planSeq, tok = curTok(), a = amountState();
    if (!tok || a.code !== 'ok') return;
    try {
      var plan = await SOL.tx.prepare({ from: S.from, to: toStr(), mint: tok.mint, amountRaw: a.raw, decimals: tok.decimals, program: tok.program });
      if (seq !== S.planSeq) return;
      if (plan.simErr) { var se = new Error('simulation'); se.data = { err: plan.simErr }; throw se; }
      S.plan = plan; S.planning = false;
      if (S.maxMode && !tok.mint && S.maxTries < 3) {
        var nr = SOL.tx.maxSol(S.lamports, SOL.tx.tierById(plan, tierId()).totalLamports);
        if (nr !== a.raw) { S.maxTries++; setAmount(SOL.formatUnits(nr, 9)); return; }
      }
    } catch (e) {
      if (seq !== S.planSeq) return;
      S.plan = null; S.planning = false;
      S.planErr = (e && e.userMessage) ? e.userMessage : SOL.tx.friendlyError(e, { kind: tok.mint ? 'spl' : 'sol' });
    }
    refreshLight();
  }
  function resetPlan() { clearTimeout(S.timer); S.plan = null; S.planErr = null; S.planning = false; S.planKey = ''; S.planSeq++; }

  // ── amount / recipient events ──
  function onAmount() {
    var a = amountInput(); if (!a) return;
    var typed = a.dataset.userTyped === '1';
    a.dataset.userTyped = '';
    if (typed) {
      var v = String(a.value || '').replace(/,/g, '.').replace(/[^0-9.]/g, '');
      var dot = v.indexOf('.');
      if (dot >= 0) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, '');
      if (v !== a.value) a.value = v;
      a.dataset.fullVal = v;
      S.maxMode = false; S.maxTries = 0;
      if (typeof _updateSendSliderUI === 'function') _updateSendSliderUI(0);
    }
    var l = a.value.length;
    a.style.fontSize = l > 14 ? '24px' : l > 10 ? '30px' : '';
    status(''); schedulePlan();
  }
  function onTo() {
    var inp = $('send-to'); if (!inp) return;
    var v = toStr();
    inp.className = !v ? 'send-input' : (SOL.isAddress(v) ? 'send-input valid' : 'send-input invalid');
    if (typeof sendFitToAddress === 'function') sendFitToAddress();
    S.maxTries = 0; status(''); schedulePlan();
  }
  function spendable() {
    var tok = curTok();
    if (!tok) return ZERO;
    if (tok.mint) return tok.amountRaw;
    var fee = tierObj() ? tierObj().totalLamports : (SOL.tx.BASE_FEE_PER_SIG + BigInt(2000));
    return SOL.tx.maxSol(tok.amountRaw, fee);
  }
  function setPct(p) {
    p = parseInt(p, 10) || 0;
    if (!S.loaded || S.sending) { if (typeof _updateSendSliderUI === 'function') _updateSendSliderUI(0); return; }
    var tok = curTok(), sp = spendable();
    var raw = p >= 100 ? sp : (sp * BigInt(p)) / BigInt(100);
    S.maxMode = (p >= 100 && !tok.mint); S.maxTries = 0;
    var s = raw > ZERO ? SOL.formatUnits(raw, tok.decimals) : '';
    var a = amountInput(); if (a) { a.value = s; a.dataset.fullVal = s; }
    if (typeof _updateSendSliderUI === 'function') _updateSendSliderUI(raw > ZERO ? p : 0);
    schedulePlan(0);
    if (p > 0 && raw === ZERO) { status(tok.mint ? 'Nothing to send.' : 'Not enough SOL to cover the network fee and the minimum balance Solana keeps.', 'error'); _statusAuto = false; }
    buzz();
  }
  function cycleFee() {
    if (S.sending) return;
    saveTier(TIERS[(TIERS.indexOf(tierId()) + 1) % TIERS.length]);
    if (S.maxMode && S.plan && !S.mint) {
      var nr = SOL.tx.maxSol(S.lamports, SOL.tx.tierById(S.plan, tierId()).totalLamports);
      if (SOL.formatUnits(nr, 9) !== amountStr()) { S.maxTries = 0; setAmount(SOL.formatUnits(nr, 9)); }
    }
    renderFee(); buzz();
  }

  // ── entering / leaving the Solana network on the Send screen ──
  function clearForm() {
    var a = amountInput(); if (a) { a.value = ''; a.dataset.fullVal = ''; a.style.fontSize = ''; }
    var t = $('send-to'); if (t) { t.value = ''; t.className = 'send-input'; t.style.fontSize = ''; }
    if (typeof _updateSendSliderUI === 'function') _updateSendSliderUI(0);
    S.maxMode = false; S.maxTries = 0;
    resetPlan();
  }
  var _entered = false;
  function enter(mint) {
    sendSelectedChainId = SOL.CHAIN_ID;   // not persisted: the saved Send chain stays an EVM id
    _entered = true;
    try { _sendBoxLocked = true; } catch (e) { /* stops a pending EVM wallet restore from redrawing the box */ }
    sendWallet = null; sendProvider = null; sendBalances = {};
    var pk = $('send-pk'); if (pk) pk.value = '';
    var name = $('send-network-name'); if (name) name.textContent = SOL.CHAIN.name;
    setFrom(pickFromDefault());
    S.mint = mint || null;
    _pending = null;
    clearForm();
    status(''); _statusAuto = false;
    refresh();
    load(true);
  }
  // Puts back what the EVM path expects before it runs (the picked key and its box).
  function leave() {
    if (!_entered) return;
    _entered = false;
    resetPlan(); clearForm(); status(''); _statusAuto = false;
    notes($('send-sol-notes'), null);
    var n = $('send-fee-note'); if (n) n.textContent = '';
    var a = amountInput(); if (a) a.style.fontSize = '';
    var btn = $('send-btn'); if (btn) { btn.style.cssText = ''; btn.disabled = true; btn.onclick = function () { openSendConfirmSheet(); }; }
    try { _sendPillKey = ''; } catch (e) { /* ignore */ }
    try {
      var pk = _sendFromSelectedPk || (sendSelectedKeyIndex >= 0 ? validatedKeys[sendSelectedKeyIndex] : null);
      _sendBoxLocked = false;
      var box = $('send-selected-wallet-box');
      if (pk) {
        var inp = $('send-pk'); if (inp) inp.value = pk;
        var meta = _getWalletGroupMeta(pk);
        _updateSendSelectedBox(pk, meta ? meta.groupName : null, meta ? meta.walletNum : 1, meta ? meta.walletNum : 1);
      } else if (box) { box.style.display = 'none'; _clearSendSelectedBox(); }
    } catch (e) { /* the EVM screen rebuilds the box on the next pick */ }
  }

  // openSendModal() branch: true when this call should open on Solana
  function takesOver(preChainId) {
    if (!available()) return false;
    if (preChainId) return isSol(preChainId);
    if (SOL.home && SOL.home.isActive && SOL.home.isActive()) return true;
    return on();
  }
  function openModal(preTokenId) {
    var ov = $('send-overlay'); if (!ov) return false;
    var mint = null;
    if (typeof preTokenId === 'string' && preTokenId.indexOf('sol:') === 0 && SOL.isAddress(preTokenId.slice(4))) mint = preTokenId.slice(4);
    ov.classList.add('open');
    var modal = document.querySelector('#send-overlay .send-modal'); if (modal) modal.style.transform = '';
    if (S.sending) { buzz(); return true; }
    enter(mint);
    buzz();
    return true;
  }
  function close() { resetPlan(); }

  // ── wallet drawers (existing From / To drawers, same list component) ──
  function openDrawer(prefix) {
    var o = $(prefix + '-overlay'), m = $(prefix + '-modal');
    if (o) { o.style.opacity = '1'; o.style.pointerEvents = 'all'; }
    if (m) m.style.transform = 'translateX(0)';
    buzz();
  }
  function openFrom() {
    var list = $('send-from-wg-list'); if (!list) return;
    list._solOpen = undefined;
    SOL.ui.renderDrawer(list, {
      selected: S.from,
      onPick: function (addr) {
        closeSendFromWgPicker();
        if (addr === S.from) return;
        setFrom(addr); S.mint = null; S.maxMode = false;
        var a = amountInput(); if (a) { a.value = ''; a.dataset.fullVal = ''; }
        resetPlan(); refresh(); load(true);
      }
    });
    openDrawer('send-from-wg');
  }
  function openTo() {
    var list = $('send-to-wg-list'); if (!list) return;
    list._solOpen = undefined;
    SOL.ui.renderDrawer(list, {
      selected: toStr(), exclude: S.from, recents: recents(),
      onPick: function (addr) {
        var inp = $('send-to'); if (inp) inp.value = (toStr() === addr) ? '' : addr;
        closeSendToWgPicker();
        onTo(); buzz();
      }
    });
    openDrawer('send-to-wg');
  }

  // ── token sheet ──
  // Rows for the existing "Select token" sheet. Loads the Solana balances on first use and redraws the sheet.
  function sheetRows(query) {
    if (!available() || !SOL.store.isLoaded()) return [];
    if (!S.from) setFrom(pickFromDefault());
    if (!S.from) return [];
    if (!S.loaded) {
      if (!S.loadFailed && !(_loading && _loadingFor === S.from)) {
        load().then(function () {
          var sheet = $('send-token-sheet');
          if (sheet && sheet.classList.contains('open') && typeof _renderSendSheet === 'function') _renderSendSheet();
        });
      }
      return [];
    }
    var rows = [];
    S.tokens.forEach(function (t) {
      var sym = symOf(t), name = SOL.tokens.cleanText(t.name, 32) || sym;
      if (query && (sym + ' ' + name + ' ' + (t.mint || '') + ' ' + SOL.CHAIN.name).toLowerCase().indexOf(query) === -1) return;
      var bal = Number(SOL.formatUnits(t.amountRaw, t.decimals));
      rows.push({
        t: { id: t.native ? NATIVE_ID : 'sol:' + t.mint, sub: sym, name: t.unknown ? name + ' (unverified)' : name, color: safeColor(t.color), isNative: !!t.native, chainId: SOL.CHAIN_ID, sol: t },
        cid: SOL.CHAIN_ID, chain: SOL.CHAIN.name, bal: bal, usd: bal * priceOf(t)
      });
    });
    return rows;
  }
  function isPicked(t) { return on() && !!t.sol && (t.sol.mint || null) === S.mint; }
  function setToken(mint) {
    S.mint = mint || null; S.maxMode = false; S.maxTries = 0;
    var a = amountInput(); if (a) { a.value = ''; a.dataset.fullVal = ''; a.style.fontSize = ''; }
    if (typeof _updateSendSliderUI === 'function') _updateSendSliderUI(0);
    resetPlan(); refresh();
  }
  function pickToken(t) {
    var mint = t.sol.mint || null;
    if (!on()) { enter(mint); buzz(); return; }
    if (mint === S.mint) { load(true); buzz(); return; }
    setToken(mint); buzz();
  }

  // ── confirm sheet ──
  function openConfirm() {
    var st = computeState();
    if (!st.ok || !S.plan || S.sending) return;
    var plan = S.plan, tok = curTok(), tier = tierObj(), to = toStr();
    var set = function (id, text) { var n = $(id); if (n) n.textContent = text; };
    set('csheet-amount', fmtUi(plan.amountRaw, tok.decimals));
    set('csheet-usd', '≈ ' + money(usdOf(tok, plan.amountRaw)));
    set('csheet-token-sym', symOf(tok));
    var ic = $('csheet-token-icon');
    if (ic) { ic.textContent = ''; ic.style.background = safeColor(tok.color) + '22'; ic.appendChild(iconEl(tok)); }
    set('csheet-from', S.from);
    set('csheet-to', to);
    set('csheet-network', SOL.CHAIN.name);
    var gas = $('csheet-gas');
    if (gas) { gas.textContent = fmtSol(tier.totalLamports, 9) + ' SOL · ' + tier.label; gas.style.color = ''; }
    var own = walletInfo(to);
    var extra = [];
    if (own) extra.push({ icon: 'account_balance_wallet', text: 'Your wallet: ' + own.group + ' · ' + own.label });
    else if (to === S.from) extra.push({ icon: 'info', text: 'This is your own address.' });
    if (!own && to !== S.from && recents().indexOf(to) < 0) extra.push({ warn: true, icon: 'help_outline', text: 'You haven’t sent to this address before. Check every character: transfers can’t be reversed.' });
    notes($('csheet-sol-notes'), plan, extra);

    var overlay = $('send-confirm-overlay'), sheet = $('send-confirm-sheet'), c = $('confirm-send-btn');
    if (c) {
      c.style.cssText = ''; c.disabled = false;
      c.innerHTML = '<span class="material-icons-round" style="font-size:18px;">send</span> Confirm and send';
      c.onclick = confirmAndSend;
    }
    if (overlay) {
      overlay.style.display = ''; overlay.style.pointerEvents = 'auto'; overlay.style.background = 'rgba(0,0,0,0.6)';
      overlay.style.backdropFilter = 'blur(4px)'; overlay.style.webkitBackdropFilter = 'blur(4px)';
    }
    if (sheet) sheet.style.transform = 'translateY(0%)';
    S.confirm = { plan: plan, tok: tok, tier: tier, from: S.from, to: to };
    buzz();
  }

  // ── send ──
  function stepButton(step, sub) {
    var btn = $('send-btn'); if (!btn) return;
    btn.disabled = true;
    btn.style.cssText = '';
    btn.classList.remove('sending', 'confirming');
    btn.classList.add(step === 'confirming' ? 'confirming' : 'sending');
    btn.textContent = '';
    var row = el('div', 'send-btn-step');
    var sp = el('span', 'del-spinner'); sp.style.cssText = 'width:14px;height:14px;border-width:2px;flex-shrink:0;';
    row.appendChild(sp);
    row.appendChild(document.createTextNode(step === 'confirming' ? ' CONFIRMING…' : ' SENDING…'));
    btn.appendChild(row);
    btn.appendChild(el('div', 'send-btn-sub', sub || ''));
  }
  function recordHistory(snap, res, failed, pending) {
    try {
      if (typeof window.saveTxToHistory !== 'function') return;
      window.saveTxToHistory({
        type: 'send', hash: res.signature, chainId: SOL.CHAIN_ID, fromChainId: SOL.CHAIN_ID,
        pair: snap.ui + ' ' + snap.sym + ' → ' + short(snap.to), wallet: snap.from, walletIndex: 1,
        block: res.slot || null, isDry: false, failed: !!failed, solPending: !!pending, fromAmt: snap.ui, fromToken: snap.sym, amount: snap.ui, symbol: snap.sym
      });
    } catch (e) { /* history must never break a finished send */ }
  }
  function showResult(snap, res, ok, failMsg) {
    if (typeof window._sndSsoOpen !== 'function') { toast(ok ? 'Sent' : (failMsg || 'Send failed'), ok ? 'check_circle' : 'error'); return; }
    window._sndSsoOpen({
      amt: snap.ui, sym: snap.sym, logoURI: snap.native ? SOL.CHAIN.logoURI : '', iconBg: snap.color, iconText: snap.sym.slice(0, 4),
      fromAddr: snap.from, toAddr: snap.to, chainName: SOL.CHAIN.name, gasMode: snap.tierLabel, block: res.slot || '', hash: res.signature,
      explorerBase: SOL.CHAIN.explorerTx, chainId: SOL.CHAIN_ID, failed: !ok, failMsg: failMsg
    });
  }
  function afterChange(delay) {
    var go = function () {
      try { if (SOL.home && SOL.home.refresh) SOL.home.refresh(true); } catch (e) { /* ignore */ }
      if (on() && isOpenModal()) load(true);
    };
    if (delay) setTimeout(go, delay); else go();
  }
  function running(v) {
    S.sending = v; window.sendRunning = v;
    try { if (window.OneBGGuard) { if (v) window.OneBGGuard.txStart(); else window.OneBGGuard.txEnd(); } } catch (e) { /* ignore */ }
    try { if (typeof window._updateAllToolBadges === 'function') window._updateAllToolBadges(); } catch (e) { /* ignore */ }
  }

  async function execute() {
    var cf = S.confirm;
    if (!cf || S.sending) return;
    S.confirm = null;
    var plan = cf.plan, tok = cf.tok, tier = cf.tier;
    var snap = { from: cf.from, to: cf.to, ui: SOL.formatUnits(plan.amountRaw, tok.decimals), sym: symOf(tok), native: !tok.mint, color: safeColor(tok.color), tierLabel: tier.label };
    running(true);
    status(''); _statusAuto = false;
    stepButton('sending', 'Signing…');
    var labels = { signing: 'Signing…', sending: 'Broadcasting transaction…', confirming: 'Waiting for confirmation…' };
    var done = function () {
      running(false);
      var a = amountInput(); if (a) { a.value = ''; a.dataset.fullVal = ''; a.style.fontSize = ''; }
      if (typeof _updateSendSliderUI === 'function') _updateSendSliderUI(0);
      resetPlan(); S.maxMode = false;
    };
    try {
      var res = await SOL.tx.send(plan, tier.id, function (stage) { if (labels[stage]) stepButton(stage === 'confirming' ? 'confirming' : 'sending', labels[stage]); });
      if (res.status === 'confirmed' || res.status === 'failed') {
        var ok = res.status === 'confirmed';
        var fm = ok ? undefined : SOL.tx.friendlyError({ data: { err: res.err } }, plan);
        recordHistory(snap, res, !ok);
        if (ok) addRecent(snap.to);
        done(); refreshLight();
        showResult(snap, res, ok, fm);
        afterChange();
        return;
      }
      if (res.status === 'expired') {
        running(false); refreshLight();
        status('The network didn’t confirm it in time, so nothing was sent. You can try again.', 'error'); _statusAuto = false;
        return;
      }
      // unknown: it may still land. Clear the amount so it is not sent twice by one tap, and link to the explorer.
      // History shows it as Pending and resolves it from the chain by its signature.
      if (/^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(res.signature || '')) { recordHistory(snap, res, false, true); if (SOL.history) SOL.history.checkSoon(20000); }
      done(); refreshLight();
      status('Couldn’t confirm it yet. It may still go through. Check Solscan before sending again.', 'error',
        /^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(res.signature || '') ? SOL.CHAIN.explorerTx + res.signature : null);
      _statusAuto = false;
      afterChange(8000);
    } catch (e) {
      running(false); refreshLight();
      status(SOL.tx.friendlyError(e, plan), 'error'); _statusAuto = false;
    }
  }

  // ── QR / payment links (also the API other screens use) ──
  // res: { address, token?, amount? } from qrClassify (family 'svm')
  function applyScan(res) {
    if (!res || !res.address || !SOL.isAddress(res.address)) { toast('That QR code is not a valid Solana address', 'warning'); return; }
    if (!isOpenModal() || !on()) openSendModal(null, SOL.CHAIN_ID);
    var inp = $('send-to'); if (inp) inp.value = res.address;
    _pending = (res.token || res.amount) ? {
      mint: (typeof res.token === 'string' && SOL.isAddress(res.token)) ? res.token : null,
      amount: (typeof res.amount === 'string' && /^\d+(\.\d+)?$/.test(res.amount)) ? res.amount : null
    } : null;
    onTo();
    applyPending();
  }

  SOL.on('store:locked', function () { if (on() && isOpenModal() && !S.sending) closeSendModal(); setFrom(null); S.mint = null; });

  window.SendSol = {
    on: on, isSol: isSol, enter: enter, leave: leave, takesOver: takesOver, openModal: openModal, close: close,
    onAmount: onAmount, onTo: onTo, setPct: setPct, cycleFee: cycleFee, refresh: refresh,
    openFrom: openFrom, openTo: openTo, sheetRows: sheetRows, pickToken: pickToken, isPicked: isPicked, iconEl: iconEl,
    openConfirm: openConfirm, confirm: execute, applyScan: applyScan, isSending: function () { return S.sending; }
  };
})();
