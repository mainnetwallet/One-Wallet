// Exchange Home tab: total balance card, quick actions, top movers, open-orders count.
// Part of the exchange spot engine (window.EXC) module.
// Read-only view: it only reads what the other tabs already loaded (portfolio
// cache, markets list, open-orders count) and makes no network calls itself.
// Quick actions reuse EXC.portAction(); rows reuse EXC.selectPairFromMarket().
(function (__NX) {
  __NX.renderHome = renderHome;
  __NX.homeToggleVis = homeToggleVis;
  __NX.homeCardTap = homeCardTap;

  var _hidden = false;
  try { _hidden = localStorage.getItem('one_exc_home_hidden') === '1'; } catch (e) {}

  function _el(id) { return document.getElementById(id); }

  function _esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function _fmtPrice(p) {
    if (!p || isNaN(p)) return '—';
    if (p >= 1000) return p.toLocaleString(undefined, { maximumFractionDigits: 2 });
    if (p >= 1) return p.toFixed(4);
    if (p >= 0.01) return p.toFixed(5);
    return p.toFixed(8);
  }

  function _applyVis() {
    var blur = _hidden ? 'blur(8px)' : '';
    var tot = _el('exc-home-total'); if (tot) tot.style.filter = blur;
    var sub = _el('exc-home-sub');   if (sub) sub.style.filter = _hidden ? 'blur(6px)' : '';
    var icon = _el('exc-home-vis');
    if (icon) icon.innerHTML = '<span class="material-icons-round" style="font-size:17px;color:var(--text-muted);">' + (_hidden ? 'visibility_off' : 'visibility') + '</span>';
  }

  function homeToggleVis() {
    _hidden = !_hidden;
    try { localStorage.setItem('one_exc_home_hidden', _hidden ? '1' : '0'); } catch (e) {}
    _applyVis();
  }

  // Card tap: no API key yet -> open the key setup; otherwise open Portfolio.
  function homeCardTap() {
    var id = __NX.state.activeExchange;
    if (!__NX.getExchangeKey(id)) { __NX.openApiSetup(); return; }
    __NX.switchTab('portfolio');
  }

  function _renderBalance() {
    var totalEl = _el('exc-home-total');
    var subEl = _el('exc-home-sub');
    if (!totalEl) return;
    var id = __NX.state.activeExchange;
    var exc = __NX.activeExc();
    var keys = __NX.getExchangeKey(id);
    var res = __NX._portfolioCache[id];
    if (!keys) {
      totalEl.textContent = '$0.00';
      if (subEl) subEl.textContent = 'No API key · tap to add one';
    } else if (res) {
      totalEl.textContent = '$' + (res.total || 0).toFixed(2);
      if (subEl) subEl.textContent = exc.name + ' · ' + (res.assets ? res.assets.length : 0) + ' assets';
    } else {
      totalEl.textContent = '—';
      if (subEl) subEl.textContent = 'Loading balance…';
    }
    _applyVis();
  }

  function _renderMovers() {
    var el = _el('exc-home-movers');
    if (!el) return;
    var st = __NX.state;
    var msg = function (t) {
      return '<div style="padding:18px 0;text-align:center;font-size:12px;color:var(--text-muted);font-family:var(--font-mono);">' + t + '</div>';
    };
    if (st.homeMarketsLoading) { el.innerHTML = msg('Loading markets…'); return; }
    var q = st.activeQuote || 'USDT';
    var list = (st.markets || []).filter(function (m) {
      return m && m.symbol && m.symbol.endsWith(q) && isFinite(m.change) && isFinite(m.price) &&
        /^[A-Za-z0-9_.\-]+$/.test(m.symbol);
    });
    if (!list.length) { el.innerHTML = msg(st.markets && st.markets.length ? 'No ' + _esc(q) + ' pairs' : 'Loading markets…'); return; }
    // Biggest movers among the most-traded pairs, so thin illiquid pairs do not dominate.
    list.sort(function (a, b) { return (b.volume || 0) - (a.volume || 0); });
    var top = list.slice(0, 30);
    top.sort(function (a, b) { return Math.abs(b.change) - Math.abs(a.change); });
    top = top.slice(0, 3);
    var logos = st.logoMap || {};
    el.innerHTML = top.map(function (m) {
      var up = m.change >= 0;
      var base = m.symbol.slice(0, -q.length);
      var logoUrl = logos[base.toUpperCase()];
      return '<div class="exc-mkt-row" onclick="EXC.selectPairFromMarket(\'' + m.symbol + '\')">' +
        '<div style="flex:1;display:flex;align-items:center;gap:10px;">' +
          '<div style="width:32px;height:32px;border-radius:50%;background:rgba(99,102,241,0.15);border:1px solid rgba(99,102,241,0.2);display:flex;align-items:center;justify-content:center;flex-shrink:0;overflow:hidden;position:relative;">' +
            '<span style="font-size:9px;font-weight:800;color:var(--accent-primary);font-family:var(--font-mono);">' + _esc(base.slice(0, 3)) + '</span>' +
            (logoUrl ? '<img src="' + _esc(logoUrl) + '" alt="" loading="lazy" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:50%;" onerror="this.remove()" />' : '') +
          '</div>' +
          '<div>' +
            '<div style="font-size:13px;font-weight:700;color:var(--text-primary);font-family:var(--font-mono);">' + _esc(base) + '</div>' +
            '<div style="font-size:10px;color:var(--text-muted);font-family:var(--font-mono);">/' + _esc(q) + '</div>' +
          '</div>' +
        '</div>' +
        '<div style="width:90px;text-align:right;"><div style="font-size:13px;font-weight:700;color:var(--text-primary);font-family:var(--font-mono);">' + _fmtPrice(m.price) + '</div></div>' +
        '<div style="width:72px;text-align:right;"><div style="font-size:12px;font-weight:700;color:' + (up ? '#22c55e' : '#ef4444') + ';font-family:var(--font-mono);">' + (up ? '+' : '') + m.change.toFixed(2) + '%</div></div>' +
      '</div>';
    }).join('');
  }

  function _renderOrdersCount() {
    var el = _el('exc-home-orders');
    if (!el) return;
    var n = __NX.state.openOrdersCount;
    el.textContent = (n == null) ? '—' : String(n);
  }

  // Idempotent and cheap: called whenever balance, markets or open orders change.
  function renderHome() {
    try {
      _renderBalance();
      _renderMovers();
      _renderOrdersCount();
    } catch (e) {
      console.warn('[EXC] renderHome failed:', e && e.message);
    }
  }
})((window.__nxp = window.__nxp || {}).mod_exc_spot_engine = window.__nxp.mod_exc_spot_engine || {});
