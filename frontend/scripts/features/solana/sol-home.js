// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: HOME (P2)
// Renders SOL + SPL balances into #token-list when the Home chain pill is on Solana, and below the EVM cards when the
// pill is on All Networks (one list, one portfolio total), using the same CSS classes as renderTokenCard so the list
// looks identical. Everything from chain / price APIs is written with
// textContent (never innerHTML). Cards carry data-sol="1" so EVM snapshot / restore code can tell them apart.
// Public data only: balances come from the selected Solana address, no secret is touched here.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || SOL.home) return;

  var CACHE_KEY = 'one_sol_home_cache_v1';
  var CACHE_MAX = 20;
  var PICK_MAX_ROWS = 100;

  var _gen = 0;          // own generation counter (the EVM session id is checked too)
  var _addr = '';        // address currently shown
  var _ctx = null;       // last { lamports, rows, prices } for re-render on price / token changes
  var _pickFilter = '';

  function $(id) { return document.getElementById(id); }
  function listEl() { return $('token-list'); }
  function toast(msg, icon) { try { if (typeof window.showToast === 'function') window.showToast(msg, icon || 'info'); } catch (e) { /* ignore */ } }
  function buzz() { try { if (typeof window.haptic === 'function') window.haptic(); } catch (e) { /* ignore */ } }
  function short(a) { a = String(a || ''); return a.length > 12 ? a.slice(0, 5) + '…' + a.slice(-5) : a; }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function safeColor(c) { return (typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c)) ? c : '#6b7280'; }

  function active() {
    try { return !!(SOL.family && typeof activeHomeChainId !== 'undefined' && Number(activeHomeChainId) === SOL.CHAIN_ID); } catch (e) { return false; }
  }
  // "All Networks" pill: the EVM list is rendered by the existing code, Solana cards are added below it (afterLoad)
  function allActive() {
    try { return !!(SOL.family && typeof activeHomeChainId !== 'undefined' && activeHomeChainId === null); } catch (e) { return false; }
  }
  function fmtUsd(v) {
    try { if (typeof _formatCurrencyDisplay === 'function') return _formatCurrencyDisplay(v); } catch (e) { /* fall through */ }
    return '$' + v.toFixed(2);
  }
  function fmtAmount(ui) {
    var n = Number(ui);
    if (!isFinite(n)) return '—';
    if (n === 0) return '0';
    if (n < 0.0001) return n.toExponential(3);
    return n.toLocaleString('en-US', { maximumFractionDigits: 4 });
  }
  function setTotal(usd, all) {
    try {
      // All Networks: the total is the sum of every card in the list (EVM + Solana), computed by the existing code
      if (all && typeof _recalcPortfolioTotal === 'function') { _recalcPortfolioTotal(); return; }
      if (typeof _portfolioTotalUsd !== 'undefined') _portfolioTotalUsd = usd;
      if (typeof updatePortfolioTotal === 'function') updatePortfolioTotal();
    } catch (e) { /* ignore */ }
  }

  // ── per-address cache (public data: balances + token rows) ──
  function _readCache() {
    try { var c = JSON.parse(localStorage.getItem(CACHE_KEY)); return (c && typeof c === 'object' && !Array.isArray(c)) ? c : {}; } catch (e) { return {}; }
  }
  function loadCache(addr) {
    var e = _readCache()[addr];
    if (!e || typeof e.lamports !== 'string' || !/^\d+$/.test(e.lamports) || !Array.isArray(e.rows)) return null;
    var rows = [];
    e.rows.forEach(function (r) {
      if (!r || typeof r.mint !== 'string' || !SOL.isAddress(r.mint) || typeof r.amountRaw !== 'string' || !/^\d+$/.test(r.amountRaw)) return;
      var d = r.decimals == null ? null : Number(r.decimals);
      if (d !== null && (!Number.isInteger(d) || d < 0 || d > 18)) return;
      var raw = BigInt(r.amountRaw);
      rows.push({
        mint: r.mint, symbol: SOL.tokens.cleanText(r.symbol, 12), name: SOL.tokens.cleanText(r.name, 32), color: safeColor(r.color),
        decimals: d, amountRaw: raw, ui: d === null ? '0' : SOL.formatUnits(raw, d),
        program: (r.program === SOL.PROGRAMS.token2022) ? SOL.PROGRAMS.token2022 : SOL.PROGRAMS.token,
        frozen: !!r.frozen, isDefault: !!r.isDefault, isUser: !!r.isUser, unknown: !!r.unknown
      });
    });
    return { lamports: BigInt(e.lamports), rows: rows };
  }
  function saveCache(addr, lamports, rows) {
    try {
      var all = _readCache();
      all[addr] = {
        t: Date.now(), lamports: lamports.toString(),
        rows: rows.map(function (r) {
          return { mint: r.mint, symbol: r.symbol, name: r.name, color: r.color, decimals: r.decimals, amountRaw: r.amountRaw.toString(), program: r.program, frozen: r.frozen, isDefault: r.isDefault, isUser: r.isUser, unknown: r.unknown };
        })
      };
      var keys = Object.keys(all);
      if (keys.length > CACHE_MAX) {
        keys.sort(function (a, b) { return (all[a].t || 0) - (all[b].t || 0); });
        keys.slice(0, keys.length - CACHE_MAX).forEach(function (k) { delete all[k]; });
      }
      localStorage.setItem(CACHE_KEY, JSON.stringify(all));
    } catch (e) { /* storage full: cache is optional */ }
  }

  // ── selection ──
  function ensureSelected() {
    if (!SOL.store.isLoaded()) return null;
    var sel = SOL.store.getSelected();
    if (sel) return sel;
    var gs = SOL.store.getGroups();
    for (var i = 0; i < gs.length; i++) {
      if (gs[i].count > 0 && SOL.store.setSelected(gs[i].id, 0)) return SOL.store.getSelected();
    }
    return null;
  }
  function selectedNames(sel) {
    var g = SOL.store.getGroup(sel.groupId), w = g && g.wallets[sel.idx];
    var wname = (w && w.label) ? w.label : ('Wallet ' + (sel.idx + 1));
    return { group: g ? g.name : 'Solana', wallet: wname, count: g ? g.count : 1 };
  }

  // All Networks shows the selected wallet GROUP: when the Home group has a linked Solana group (phrase import adds both),
  // the Solana side follows it, like every other screen (docs/adding-a-chain.md rule 4). The Solana pill keeps its own pick.
  function followEvmGroup() {
    try {
      var gid = (typeof _resolveActiveGroupId === 'function') ? _resolveActiveGroupId() : null;
      if (!gid || !SOL.store.isLoaded()) return;
      var linked = SOL.store.findByLinked(gid);
      var cur = SOL.store.getSelected();
      if (!linked || (cur && cur.groupId === linked.id)) return;
      SOL.wallets.selectForEvmGroup(gid, 0);
    } catch (e) { /* keep the current Solana selection */ }
  }

  // ── model ──
  // Cards: native SOL first in ties, tokens by USD value. Unknown mints without a price are hidden (airdrop spam).
  function buildModel(lamports, rows, priceMap) {
    var cards = [], hidden = 0, total = 0, pm = priceMap || {};
    var nativeP = pm[SOL.MINTS.wsol] || null;
    var nativeUi = lamports === null ? null : SOL.formatUnits(lamports, 9);
    var nUsd = (nativeP && nativeUi !== null) ? Number(nativeUi) * nativeP.usd : null;
    if (nUsd) total += nUsd;
    cards.push({ key: 'native', native: true, name: 'Solana', symbol: 'SOL', color: '#9945ff', mint: '', amountUi: nativeUi, price: nativeP, usd: nUsd, order: 0 });
    rows.forEach(function (r, i) {
      var p = pm[r.mint] || null;
      var held = r.amountRaw > BigInt(0);
      if (r.unknown && !p) { if (held) hidden++; return; }
      var symbol = r.symbol, name = r.name;
      if (r.unknown && p && p.symbol) { symbol = p.symbol; if (p.name) name = p.name; }
      var usd = (p && held && r.decimals !== null) ? Number(r.ui) * p.usd : null;
      if (usd) total += usd;
      cards.push({ key: r.mint, native: false, name: name, symbol: symbol, color: r.color, mint: r.mint, program: r.program, amountUi: r.decimals === null ? '0' : r.ui, price: p, usd: usd, isUser: r.isUser, order: i + 1 });
    });
    cards.sort(function (a, b) { return ((b.usd || 0) - (a.usd || 0)) || (a.order - b.order); });
    return { cards: cards, hidden: hidden, total: total };
  }

  // ── DOM ──
  function prepareList(list) {
    if (list.dataset.solFamily !== '1') {
      list.innerHTML = '';             // drops EVM cards, skeletons and the EVM empty state
      list.dataset.solFamily = '1';
      try { if (typeof _portfolioLastDisplayed !== 'undefined') _portfolioLastDisplayed = null; } catch (e) { /* ignore */ }
    }
    ['skel1', 'skel2', 'skel3'].forEach(function (id) { var s = $(id); if (s) s.remove(); });
  }

  function makeIcon(c) {
    var ic = el('div', 'token-icon');
    var col = safeColor(c.color);
    ic.style.cssText = 'background:' + col + '22;color:' + col + ';font-size:16px;overflow:hidden;cursor:pointer;position:relative;display:flex;align-items:center;justify-content:center;font-weight:700;';
    var fallback = function () { ic.textContent = c.native ? '◎' : String(c.symbol || '?').slice(0, 2).toUpperCase(); };
    if (c.native && SOL.CHAIN.logoURI) {
      var img = new Image(); img.width = 28; img.height = 28; img.alt = '';
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:50%;';
      img.onerror = function () { if (img.parentNode) img.parentNode.removeChild(img); fallback(); };
      img.src = SOL.CHAIN.logoURI;
      ic.appendChild(img);
    } else fallback();
    return ic;
  }

  function makeCard(c) {
    var card = el('div', 'token-card');
    card.id = 'token-card-sol-' + c.key;
    card.dataset.sol = '1';
    var ic = makeIcon(c);
    ic.onclick = function (ev) {
      ev.stopPropagation();
      if (c.mint) copyText(c.mint, 'Token address copied'); else copyText(_addr, 'Address copied');
    };
    var info = el('div', 'token-info');
    info.appendChild(el('div', 'token-name', c.name));
    var sub = el('div', 'token-sub');
    sub.style.cssText = 'display:flex;align-items:center;gap:6px;';
    var sym = el('span', null, c.symbol); sym.style.cssText = 'font-weight:700;color:var(--text-secondary);';
    sub.appendChild(sym);
    if (c.program === SOL.PROGRAMS.token2022) { var ch = el('span', 'sol-chip', 'Token-2022'); sub.appendChild(ch); }
    info.appendChild(sub);
    var live = el('div', 'token-live-price');
    live.style.cssText = 'font-family:var(--font-mono);font-size:10px;color:var(--text-secondary);margin-top:2px;display:flex;align-items:center;gap:4px;opacity:1;';
    var pr = el('span', 'tlp-price', '—'); var chg = el('span', 'tlp-change', ''); chg.style.cssText = 'font-size:9px;font-weight:700;';
    live.appendChild(pr); live.appendChild(chg); info.appendChild(live);
    var val = el('div', 'token-value');
    var amt = el('div', 'token-amount', '—'); amt.title = 'Tap to refresh balance'; amt.style.cursor = 'pointer';
    amt.onclick = function (ev) { ev.stopPropagation(); refresh(true); };
    val.appendChild(amt); val.appendChild(el('div', 'token-usd', ''));
    var badge = el('div', 'token-badge'); badge.style.background = safeColor(c.color) + '44';
    card.appendChild(ic); card.appendChild(info); card.appendChild(val); card.appendChild(badge);
    bindLongPress(card, c);
    // Tap on a card: the existing Swap page on Solana with this token in the Pay box (a long press removes, it never swaps)
    card.addEventListener('click', function () {
      if (card._lpAt && Date.now() - card._lpAt < 900) { card._lpAt = 0; return; }
      try { if (window.SwapSol && SwapSol.openToken) SwapSol.openToken(c.native ? 'native' : c.mint); } catch (e) { /* ignore */ }
    });
    return card;
  }

  function bindLongPress(card, c) {
    if (c.native) return;
    var t = null;
    function clear() { if (t) { clearTimeout(t); t = null; } }
    card.addEventListener('touchstart', function () { clear(); t = setTimeout(function () { t = null; card._lpAt = Date.now(); buzz(); askRemove(c); }, 650); }, { passive: true });
    card.addEventListener('touchend', function () { clear(); if (card._lpAt) card._lpAt = Date.now(); }, { passive: true }); // the click (if any) follows the release
    card.addEventListener('touchmove', clear, { passive: true });
    card.addEventListener('contextmenu', function (e) { e.preventDefault(); askRemove(c); });
  }
  async function askRemove(c) {
    if (!c.isUser) { toast('Default tokens can\u2019t be removed', 'info'); return; }
    var sheet = SOL.ui && SOL.ui.sheet;
    if (!sheet) return;
    var r = await sheet({ title: 'Remove ' + c.symbol + '?', text: 'It disappears from this list. Your balance is not affected, and you can add it again by its address.', confirm: 'Remove', danger: true });
    if (r && r.ok) { SOL.tokens.removeMint(c.mint); }
  }

  // Same chain badge the EVM cards show on the All Networks list
  function setBadge(card, on) {
    var sub = card.querySelector('.token-sub'), b = card.querySelector('.sol-chain-badge');
    if (!sub) return;
    if (!on) { if (b) b.remove(); return; }
    if (b) return;
    b = el('span', 'sol-chain-badge', SOL.CHAIN.name);
    b.style.cssText = 'font-size:9px;padding:1px 5px;border-radius:4px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);color:var(--text-muted);';
    sub.appendChild(b);
  }

  function updateCard(card, c, all) {
    card.dataset.search = [c.name, c.symbol, c.mint].join(' ').toLowerCase();
    setBadge(card, !!all);
    var amt = card.querySelector('.token-amount'), usd = card.querySelector('.token-usd');
    var pr = card.querySelector('.tlp-price'), chg = card.querySelector('.tlp-change');
    if (amt) amt.textContent = c.amountUi === null ? '—' : fmtAmount(c.amountUi);
    if (pr) pr.textContent = c.price ? fmtUsd(c.price.usd) : '—';
    if (chg) {
      var ch = c.price ? c.price.change24h : 0;
      chg.textContent = ch ? ((ch > 0 ? '+' : '') + ch.toFixed(2) + '%') : '';
      chg.style.color = ch > 0 ? 'var(--accent-green)' : ch < 0 ? 'var(--accent-red)' : 'var(--text-muted)';
    }
    if (usd) usd.textContent = c.usd ? fmtUsd(c.usd) : '';
    card.dataset.usdValue = (c.usd || 0).toFixed(6);
  }

  function renderHead(list, sel) {
    var head = list.querySelector('.sol-home-head');
    if (!head) {
      head = el('div', 'sol-home-head');
      var ic = el('div', 'sol-hh-ic', '◎');
      var mid = el('div', 'sol-hh-mid');
      mid.appendChild(el('div', 'sol-hh-name', ''));
      mid.appendChild(el('div', 'sol-hh-addr', ''));
      var cp = el('button', 'sol-ib'); cp.type = 'button'; cp.setAttribute('aria-label', 'Copy address');
      var cpi = el('span', 'material-icons-round', 'content_copy'); cp.appendChild(cpi);
      cp.onclick = function (ev) { ev.stopPropagation(); copyText(_addr, 'Address copied'); };
      var rc = el('button', 'sol-ib'); rc.type = 'button'; rc.setAttribute('aria-label', 'Receive');
      rc.appendChild(el('span', 'material-icons-round', 'qr_code_2'));
      rc.onclick = function (ev) { ev.stopPropagation(); openReceive(); };
      var chev = el('span', 'material-icons-round sol-hh-chev', 'expand_more');
      head.appendChild(ic); head.appendChild(mid); head.appendChild(cp); head.appendChild(rc); head.appendChild(chev);
      head.onclick = function () { openPicker(); };
      list.insertBefore(head, list.firstChild);
    }
    var n = selectedNames(sel);
    head.querySelector('.sol-hh-name').textContent = n.count > 1 ? (n.group + ' · ' + n.wallet) : n.group;
    head.querySelector('.sol-hh-addr').textContent = short(sel.address);
  }

  function renderNote(list, text, retry) {
    var note = list.querySelector('.sol-home-note');
    if (!text) { if (note) note.remove(); return; }
    if (!note) { note = el('div', 'sol-home-note'); list.appendChild(note); }
    note.textContent = text;
    note.onclick = retry ? function () { refresh(true); } : null;
    note.style.cursor = retry ? 'pointer' : '';
    list.appendChild(note); // keep it last
  }

  function paint(sel, lamports, rows, priceMap, flags) {
    var list = listEl(); if (!list) return;
    flags = flags || {};
    var all = !!flags.all;
    _ctx = { sel: sel, lamports: lamports, rows: rows, prices: priceMap };
    var m = buildModel(lamports, rows, priceMap);
    var want = Object.create(null);
    var after;
    if (all) {
      // All Networks: no Solana header; cards sit after the last EVM card
      var evmCards = Array.prototype.filter.call(list.querySelectorAll('.token-card'), function (n) { return !n.dataset.sol; });
      after = evmCards.length ? evmCards[evmCards.length - 1] : null;
    } else {
      renderHead(list, sel);
      after = list.querySelector('.sol-home-head');
    }
    m.cards.forEach(function (c) {
      var id = 'token-card-sol-' + c.key;
      want[id] = 1;
      var card = document.getElementById(id);
      if (!card) card = makeCard(c);
      updateCard(card, c, all);
      // keep DOM order = model order without recreating nodes
      if (card.previousSibling !== after || card.parentNode !== list) list.insertBefore(card, after ? after.nextSibling : list.firstChild);
      after = card;
    });
    Array.prototype.slice.call(list.querySelectorAll('.token-card')).forEach(function (n) { if (!want[n.id] && (!all || n.dataset.sol)) n.remove(); });
    var oldEmpty = list.querySelector('.sol-home-empty'); if (oldEmpty) oldEmpty.remove();
    var msg = '';
    if (flags.error) msg = 'Couldn\u2019t load Solana balances. Tap to retry.';
    else if (flags.partial) msg = 'Some tokens may be missing. Tap to refresh.';
    else if (m.hidden > 0 && !all) msg = m.hidden + ' unrecognised token' + (m.hidden !== 1 ? 's' : '') + ' hidden (no known price). Add one by its address with MANAGE.';
    renderNote(list, msg, !!(flags.error || flags.partial));
    setTotal(m.total, all);
    // an active Home search also filters the Solana cards
    try { if (all && typeof _homeTokenSearchQuery !== 'undefined' && _homeTokenSearchQuery && typeof _renderFilteredTokenCards === 'function') _renderFilteredTokenCards(); } catch (e) { /* ignore */ }
  }

  function renderEmpty(list, kind) {
    prepareList(list);
    list.innerHTML = '';
    var box = el('div', 'sol-home-empty');
    box.appendChild(el('div', 'sol-he-ic', '◎'));
    if (kind === 'locked') {
      box.appendChild(el('div', 'sol-he-t', 'Solana wallets are locked'));
      box.appendChild(el('div', 'sol-he-s', 'Unlock the app to see your Solana balances.'));
    } else {
      box.appendChild(el('div', 'sol-he-t', 'No Solana wallet yet'));
      box.appendChild(el('div', 'sol-he-s', 'Import a phrase or a Solana key, or create a wallet. A new or imported phrase adds Solana automatically.'));
      var b = el('button', 'sol-act primary', 'Import / Create'); b.type = 'button';
      b.onclick = function () { try { if (typeof window.openWgImportModal === 'function') window.openWgImportModal(); } catch (e) { /* ignore */ } };
      box.appendChild(b);
    }
    list.appendChild(box);
    setTotal(0);
  }

  // ── load / refresh ──
  // Drops every Solana card / note from the list (All Networks with no Solana wallet, or left for an EVM chain)
  function dropCards(list) {
    var had = false;
    Array.prototype.slice.call(list.querySelectorAll('.token-card')).forEach(function (n) { if (n.dataset.sol) { n.remove(); had = true; } });
    var note = list.querySelector('.sol-home-note'); if (note) note.remove();
    if (had) setTotal(0, true);
  }

  async function loadMode(all, mySession) {
    var gen = ++_gen;
    var list = listEl(); if (!list) return;
    function stale() {
      if (gen !== _gen || !(all ? allActive() : active())) return true;
      try { if (mySession != null && typeof _loadTokensSession !== 'undefined' && mySession !== _loadTokensSession) return true; } catch (e) { /* ignore */ }
      return false;
    }
    if (all) followEvmGroup();
    var sel = (all && !SOL.store.isLoaded()) ? null : ensureSelected();
    if (!sel) {
      _addr = ''; _ctx = null;
      if (all) { dropCards(list); return; }
      renderEmpty(list, SOL.store.isLoaded() ? 'none' : 'locked'); return;
    }
    if (!all) {
      prepareList(list);
      list.dataset.nxWallet = 'sol:' + sel.address.slice(-8);
    }
    var addr = sel.address;
    _addr = addr;

    var cache = loadCache(addr);
    var pc = SOL.prices.cached();
    if (cache) paint(sel, cache.lamports, cache.rows, pc.map, { all: all });
    else paint(sel, null, SOL.tokens.buildRows(Object.create(null)), pc.map, { all: all });

    var err = null;
    var res = await Promise.all([
      SOL.rpc.getBalance(addr).then(function (v) { return v; }, function (e) { err = e; return null; }),
      SOL.tokens.fetchAccounts(addr).then(function (v) { return v; }, function (e) { err = e; return null; })
    ]);
    if (stale()) return;
    var lamports = res[0], acc = res[1];
    if (lamports === null && acc === null) { if (!cache) paint(sel, null, _ctx ? _ctx.rows : [], pc.map, { error: true, all: all }); else renderNote(list, 'Showing saved balances. Tap to retry.', true); return; }
    var rows = acc ? SOL.tokens.buildRows(acc.byMint) : (cache ? cache.rows : SOL.tokens.buildRows(Object.create(null)));
    var lam = lamports !== null ? lamports : (cache ? cache.lamports : null);
    paint(sel, lam, rows, pc.map, { partial: !!(acc && acc.partial) || lamports === null || !acc, all: all });
    if (lam !== null && acc && !acc.partial) saveCache(addr, lam, rows);

    var held = rows.filter(function (r) { return r.amountRaw > BigInt(0) || r.isDefault || r.isUser; }).map(function (r) { return r.mint; });
    var pr = await SOL.prices.get(held.concat([SOL.MINTS.wsol]));
    if (stale()) return;
    paint(sel, lam, rows, pr.map, { partial: !!(acc && acc.partial) || lamports === null || !acc, all: all });
  }
  function load(mySession) { return loadMode(false, mySession); }

  // Called after every EVM list render (loadTokens): All Networks gets the Solana cards below the EVM ones, an EVM chain
  // gets none, the Solana pill is handled by load() itself.
  function afterLoad() {
    var list = listEl(); if (!list) return Promise.resolve();
    if (active()) return Promise.resolve();
    if (allActive()) return loadMode(true, null);
    ++_gen; dropCards(list); // an EVM chain: a Solana request still in flight must not paint
    return Promise.resolve();
  }

  function refresh(force) {
    var all = allActive();
    if (!all && !active()) return Promise.resolve();
    if (force) { try { SOL.prices._reset(); } catch (e) { /* ignore */ } }
    return loadMode(all, null);
  }

  // ── clipboard ──
  function copyText(text, msg) {
    if (!text) return;
    function ok() { toast(msg || 'Copied', 'content_copy'); buzz(); }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(ok, function () { legacyCopy(text, ok); }); return; }
    } catch (e) { /* fall through */ }
    legacyCopy(text, ok);
  }
  function legacyCopy(text, ok) {
    try {
      var ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0;';
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); ok();
    } catch (e) { /* ignore */ }
  }

  function openReceive() { // the existing Receive modal opens on Solana while the Home pill is on Solana
    try { if (typeof window.openReceiveModal === 'function') window.openReceiveModal(); } catch (e) { /* ignore */ }
  }

  // ── wallet picker ──
  function openPicker() {
    var ov = $('sol-wpick-overlay'); if (!ov) return;
    _pickFilter = '';
    var f = $('sol-wpick-filter'); if (f) f.value = '';
    renderPicker();
    ov.classList.add('open'); buzz();
  }
  function closePicker() { var ov = $('sol-wpick-overlay'); if (ov) ov.classList.remove('open'); }
  function setPickFilter(v) { _pickFilter = String(v || '').trim().toLowerCase(); renderPicker(); }
  function renderPicker() {
    var box = $('sol-wpick-list'); if (!box) return;
    box.innerHTML = '';
    var sel = SOL.store.getSelected();
    var shown = 0, total = 0;
    SOL.store.getGroups().forEach(function (g) {
      var rowsEl = [];
      g.wallets.forEach(function (w) {
        total++;
        var label = w.label || ('Wallet ' + (w.walletIdx + 1));
        if (_pickFilter && label.toLowerCase().indexOf(_pickFilter) < 0 && w.address.toLowerCase().indexOf(_pickFilter) < 0 && g.name.toLowerCase().indexOf(_pickFilter) < 0) return;
        if (shown >= PICK_MAX_ROWS) return;
        shown++;
        var on = !!(sel && sel.address === w.address);
        var row = el('div', 'sol-wp-row' + (on ? ' on' : ''));
        var txt = el('div', 'sol-wp-txt');
        txt.appendChild(el('div', 'sol-wp-name', label));
        txt.appendChild(el('div', 'sol-wp-addr', short(w.address)));
        row.appendChild(txt);
        if (on) row.appendChild(el('span', 'material-icons-round sol-wp-ck', 'check_circle'));
        row.onclick = function () { pickWallet(g.id, w.walletIdx); };
        rowsEl.push(row);
      });
      if (!rowsEl.length) return;
      box.appendChild(el('div', 'sol-sub', g.name + ' · ' + g.count));
      rowsEl.forEach(function (r) { box.appendChild(r); });
    });
    if (!shown) box.appendChild(el('div', 'sol-note', total ? 'No wallet matches your search.' : 'No Solana wallets yet.'));
    else if (shown >= PICK_MAX_ROWS) box.appendChild(el('div', 'sol-note', 'Showing the first ' + PICK_MAX_ROWS + '. Use search to find another wallet.'));
  }
  function pickWallet(groupId, idx) {
    if (SOL.store.setSelected(groupId, idx)) { closePicker(); }
  }

  // ── add / remove tokens by mint ──
  function openManage() {
    var ov = $('sol-tm-overlay'); if (!ov) return;
    var inp = $('sol-tm-input'); if (inp) inp.value = '';
    setTmMsg('');
    renderManage();
    ov.classList.add('open'); buzz();
  }
  function closeManage() { var ov = $('sol-tm-overlay'); if (ov) ov.classList.remove('open'); }
  function setTmMsg(t, bad) { var m = $('sol-tm-msg'); if (m) { m.textContent = t || ''; m.style.color = bad ? 'var(--accent-red)' : 'var(--text-secondary)'; } }
  function renderManage() {
    var box = $('sol-tm-list'); if (!box) return;
    box.innerHTML = '';
    var ms = SOL.tokens.userMints();
    if (!ms.length) { box.appendChild(el('div', 'sol-note', 'No added tokens. Default tokens (USDC, USDT, JUP, BONK) are always shown.')); return; }
    ms.forEach(function (u) {
      var k = SOL.tokens.known(u.mint);
      var row = el('div', 'sol-wp-row');
      var txt = el('div', 'sol-wp-txt');
      txt.appendChild(el('div', 'sol-wp-name', k ? k.symbol : 'Token'));
      txt.appendChild(el('div', 'sol-wp-addr', short(u.mint)));
      row.appendChild(txt);
      var rm = el('button', 'sol-ib'); rm.type = 'button'; rm.setAttribute('aria-label', 'Remove');
      rm.appendChild(el('span', 'material-icons-round', 'delete'));
      rm.onclick = function () { SOL.tokens.removeMint(u.mint); renderManage(); };
      row.appendChild(rm);
      box.appendChild(row);
    });
  }
  var _adding = false;
  async function addFromInput() {
    if (_adding) return;
    var inp = $('sol-tm-input'); if (!inp) return;
    var v = inp.value.trim();
    if (!v) { setTmMsg('Paste a token mint address', true); return; }
    _adding = true; setTmMsg('Checking…');
    try {
      await SOL.tokens.addMint(v);
      inp.value = ''; setTmMsg('Token added'); renderManage();
    } catch (e) {
      setTmMsg(e && e.code ? e.message : 'Couldn\u2019t check this token. Check your connection and try again.', true);
    } finally { _adding = false; }
  }

  // ── events ──
  function guardRefresh() { try { if (typeof window.homeWalletGuardRefresh === 'function') window.homeWalletGuardRefresh(); } catch (e) { /* ignore */ } }
  ['store:loaded', 'store:change', 'store:locked'].forEach(function (n) { SOL.on(n, guardRefresh); });
  function rerenderIfActive() { if ((active() || allActive()) && typeof window.loadTokens === 'function') window.loadTokens(); }
  SOL.on('store:selected', rerenderIfActive);
  SOL.on('store:change', rerenderIfActive);
  SOL.on('store:loaded', rerenderIfActive);
  SOL.on('store:locked', rerenderIfActive);
  SOL.on('tokens:change', function () {
    if (!(active() || allActive()) || !_ctx) return;
    // re-run (the rows depend on the user-added list)
    rerenderIfActive();
  });

  function tokenCount() { return 1 + SOL.tokens.DEFAULTS.length + SOL.tokens.userMints().length; }

  // Home buttons for features Solana does not have yet: on the Solana pill they say so instead of opening an EVM screen.
  function notYet(name) {
    if (!active()) return false;
    toast((String(name || 'This feature')) + ' isn’t available for Solana yet', 'info');
    return true;
  }

  SOL.home = {
    notYet: notYet,
    isActive: active, isAll: allActive, load: load, loadAll: function () { return loadMode(true, null); }, afterLoad: afterLoad, refresh: refresh, tokenCount: tokenCount,
    buildModel: buildModel, copyText: copyText, openReceive: openReceive,
    openPicker: openPicker, closePicker: closePicker, setPickFilter: setPickFilter,
    openManage: openManage, closeManage: closeManage, addFromInput: addFromInput
  };

  // The Home chain list asks the family adapter for its token count (no Solana special case in renderHcpList)
  if (SOL.family) SOL.family.home = { tokenCount: tokenCount };
})();
