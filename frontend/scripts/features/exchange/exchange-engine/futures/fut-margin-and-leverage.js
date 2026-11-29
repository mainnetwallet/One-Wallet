// Futures: margin mode and leverage pickers, exchange sync
// Part of the futures engine (FUT) module (split by topic; no logic change).
(function (__NX) {
  __NX._syncMarginModeFromExchange = _syncMarginModeFromExchange;
  __NX._applyMarginModeToExchange = _applyMarginModeToExchange;
  __NX._setLeverageValue = _setLeverageValue;
  __NX.openLeveragePicker = openLeveragePicker;
  __NX._fetchMaxLeverage = _fetchMaxLeverage;
  __NX._fetchLeverageFromExchange = _fetchLeverageFromExchange;


  // ── Sync actual margin mode from exchange on tab open ──
  async function _syncMarginModeFromExchange() {
    var excId = __NX.state.exchangeId;
    var cfg = __NX.getFutCfg();
    if (!cfg) return;
    var keys = __NX.getApiKeys();
    if (!keys || !keys.apiKey) return;
    var exSym = __NX.toExSym(__NX.state.symbol, cfg);
    try {
      if (excId === 'binance') {
        var r = await __NX.signedFetch(cfg, '/fapi/v2/positionRisk', { symbol: exSym }, 'GET');
        var pos = Array.isArray(r) ? r[0] : null;
        if (pos && pos.marginType) {
          var mode = pos.marginType === 'isolated' ? 'Isolated' : 'Cross';
          __NX.state.marginMode = mode;
          var el = document.getElementById('fut-margin-mode'); if (el) el.textContent = mode;
        }
      } else if (excId === 'bybit') {
        var r = await __NX.signedFetch(cfg, '/v5/position/list', { category: 'linear', symbol: exSym }, 'GET');
        var pos = r && r.result && r.result.list && r.result.list[0];
        if (pos && pos.tradeMode !== undefined) {
          var mode = pos.tradeMode === 1 ? 'Isolated' : 'Cross';
          __NX.state.marginMode = mode;
          var el = document.getElementById('fut-margin-mode'); if (el) el.textContent = mode;
        }
      } else if (excId === 'bitget') {
        var r = await __NX.signedFetch(cfg, '/api/v2/mix/account/account', { symbol: exSym, productType: 'USDT-FUTURES', marginCoin: 'USDT' }, 'GET');
        if (r && r.data && r.data.marginMode) {
          var mode = r.data.marginMode === 'isolated' ? 'Isolated' : 'Cross';
          __NX.state.marginMode = mode;
          var el = document.getElementById('fut-margin-mode'); if (el) el.textContent = mode;
        }
      } else if (excId === 'kucoin') {
        var r = await __NX.signedFetch(cfg, '/api/v1/position', { symbol: exSym }, 'GET');
        if (r && r.data && r.data.crossMode !== undefined) {
          var mode = r.data.crossMode ? 'Cross' : 'Isolated';
          __NX.state.marginMode = mode;
          var el = document.getElementById('fut-margin-mode'); if (el) el.textContent = mode;
        }
      }
      // Other exchanges: margin mode is per-order or not queryable — leave as-is
    } catch(e) {
      // Sync failure is silent — user can still toggle manually
    }
  }

  async function _applyMarginModeToExchange(newMode) {
    var excId = __NX.state.exchangeId;
    var cfg = __NX.getFutCfg();
    if (!cfg) return;
    var exSym = __NX.toExSym(__NX.state.symbol, cfg);
    try {
      if (excId === 'binance') {
        var r = await __NX.signedFetch(cfg, '/fapi/v1/marginType', null, 'POST', {
          symbol: exSym,
          marginType: newMode === 'Isolated' ? 'ISOLATED' : 'CROSSED',
        });
        if (r.code && r.code !== 200) throw new Error(r.msg || r.code);

      } else if (excId === 'bybit') {
        var lev = String(__NX.state.leverage || 20);
        var r = await __NX.signedFetch(cfg, '/v5/position/switch-isolated', null, 'POST', {
          category: 'linear',
          symbol: exSym,
          tradeMode: newMode === 'Isolated' ? 1 : 0,
          buyLeverage: lev,
          sellLeverage: lev,
        });
        if (r.retCode !== 0) throw new Error(r.retMsg || r.retCode);

      } else if (excId === 'bitget') {
        var r = await __NX.signedFetch(cfg, '/api/v2/mix/account/set-margin-mode', null, 'POST', {
          symbol: exSym,
          productType: 'USDT-FUTURES',
          marginCoin: 'USDT',
          marginMode: newMode === 'Isolated' ? 'isolated' : 'crossed',
        });
        if (r.code !== '00000') throw new Error(r.msg || r.code);

      } else if (excId === 'bingx') {
        var r = await __NX.signedFetch(cfg, '/openApi/swap/v2/trade/marginType', null, 'POST', {
          symbol: exSym,
          marginType: newMode === 'Isolated' ? 'ISOLATED' : 'CROSSED',
        });
        if (r.code !== 0) throw new Error(r.msg || r.code);

      } else if (excId === 'kucoin') {
        var r = await __NX.signedFetch(cfg, '/api/v2/position/changeMarginMode', null, 'POST', {
          symbol: exSym,
          marginMode: newMode === 'Isolated' ? 'ISOLATED' : 'CROSS',
        });
        // KuCoin returns code '200000' on success
        if (r.code && r.code !== '200000') throw new Error(r.msg || r.code);

      } else if (excId === 'mexc' || excId === 'gateio' || excId === 'htx' ||
                 excId === 'phemex' || excId === 'bitmart' || excId === 'digifinex' ||
                 excId === 'kraken' || excId === 'lbank' || excId === 'bitfinex') {
        // These exchanges: margin mode is set per-order or at account level (no switch endpoint)
        if (typeof showToast === 'function') showToast(
          (cfg.name || excId) + ': ' + newMode + ' mode set locally — applied per order', 'info'
        );
        return;
      } else {
        return;
      }
      if (typeof showToast === 'function') showToast('\u2705 ' + newMode + ' margin mode set', 'check_circle');
    } catch(e) {
      // Revert UI on failure
      var prev = newMode === 'Cross' ? 'Isolated' : 'Cross';
      __NX.state.marginMode = prev;
      var el = document.getElementById('fut-margin-mode'); if (el) el.textContent = prev;
      var _em = e.message || String(e);
      var _isApiKey = /api.?key|ip.*perm|invalid.*key|signature/i.test(_em);
      if (typeof showToast === 'function') showToast(
        _isApiKey ? 'API key has no Futures permission' : ('Margin mode not set: ' + _em.split(',')[0].trim()),
        _isApiKey ? 'vpn_key_off' : 'sync_problem',
        {type:'error'}
      );
    }
  }

  function _setLeverageValue(n) {
    if (isNaN(n) || n < 1) n = 1;
    if (n > 125) n = 125;
    __NX.state.leverage = n;
    var _lvKey = (__NX.state.exchangeId || '') + ':' + (__NX.state.symbol || '');
    __NX.state._leverageCache[_lvKey] = n;
    try { localStorage.setItem('fut_lev_' + (__NX.state.exchangeId || '') + '_' + (__NX.state.symbol || ''), String(n)); } catch(e) {}
    var txt = document.getElementById('fut-lev-text');
    if (txt) txt.textContent = n + 'x';
    var el = document.getElementById('fut-leverage-btn');
    if (el) el.setAttribute('data-lev', n);
    __NX.calcCost();
    __NX.state._leverageApplyPromise = _applyLeverageToExchange(n);
    __NX.state._leverageApplyPromise.catch(function(){});
  }

  // ── Leverage picker: centered card (slider + / − + risk pill + estimated liquidation prices) ──
  function openLeveragePicker() {
    var existing = document.getElementById('fut-lev-sheet');
    if (existing) existing.remove();

    var MAX = Math.max(1, parseInt(__NX.state.maxLeverage) || 125);
    var UP = '#0ecb81', MID = '#f6a000', DN = '#f6465d';
    // Risk zones (1-10 low, 10-50 medium, 50+ high), clipped to this pair's max leverage
    var ZONES = [[1, 10, UP], [10, 50, MID], [50, MAX, DN]].filter(function (z) { return z[0] < MAX; });
    ZONES.forEach(function (z) { if (z[1] > MAX) z[1] = MAX; });
    var MMR = 0.005; // same ballpark maintenance margin as the Est. Liq. Price in the order form
    var PRICE = __NX.state.lastPrice || 0;
    var cur = Math.max(1, Math.min(MAX, parseInt(__NX.state.leverage) || 20));
    var symTxt = String(__NX.state.displaySym || __NX.state.symbol || '').replace('/', '');
    var cross = __NX.state.marginMode !== 'Isolated';

    function frac(n) { return MAX > 1 ? (n - 1) / (MAX - 1) : 0; }
    function colorFor(n) { return n <= 10 ? UP : n <= 50 ? MID : DN; }
    function fmtP(v) { return __NX.fmt ? __NX.fmt(v, 1) : v.toFixed(1); }
    function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

    var sheet = document.createElement('div');
    sheet.id = 'fut-lev-sheet';
    sheet.innerHTML =
      '<div class="exl-card" role="dialog" aria-label="Leverage" onclick="event.stopPropagation()">' +
        '<div class="exl-head">' +
          '<div><div class="exl-title">Leverage</div>' +
            '<div class="exl-tags"><span class="exl-sym">' + esc(symTxt) + '</span><span class="exl-tag exl-perp">Perp</span><span class="exl-tag">' + (cross ? 'Cross' : 'Isolated') + '</span></div></div>' +
          '<button type="button" class="exl-close" id="exl-close" aria-label="Close"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>' +
        '</div>' +
        '<div class="exl-hero">' +
          '<button type="button" class="exl-rb" id="exl-minus" aria-label="Decrease leverage"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14"/></svg></button>' +
          '<div class="exl-mid"><div class="exl-val" id="exl-val" aria-live="polite"></div>' +
            '<div class="exl-pill" id="exl-pill"><span class="exl-dot" id="exl-dot"></span><span class="exl-risk" id="exl-risk"></span></div></div>' +
          '<button type="button" class="exl-rb" id="exl-plus" aria-label="Increase leverage"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></button>' +
        '</div>' +
        '<div class="exl-slider">' +
          '<div class="exl-track" id="exl-track" role="slider" tabindex="0" aria-label="Leverage" aria-valuemin="1" aria-valuemax="' + MAX + '"><div id="exl-zones"></div><div class="exl-thumb" id="exl-thumb"></div></div>' +
          '<div class="exl-scale"><span style="color:' + UP + '">1x Low</span><span style="color:' + MID + '">20x Mid</span><span style="color:' + DN + '">' + MAX + 'x Max</span></div>' +
        '</div>' +
        '<div class="exl-info">' +
          '<div class="exl-row"><span>Current price</span><b id="exl-price"></b></div>' +
          '<div class="exl-row"><span>Long liquidates at</span><span><b id="exl-long" style="color:' + DN + '"></b><small id="exl-longp"></small></span></div>' +
          '<div class="exl-row"><span>Short liquidates at</span><span><b id="exl-short" style="color:' + DN + '"></b><small id="exl-shortp"></small></span></div>' +
        '</div>' +
        '<p class="exl-note">Estimate only. The exchange\u2019s own maintenance margin, fees and funding can move the real price.</p>' +
        '<button type="button" class="exl-ok" id="exl-ok">Confirm</button>' +
      '</div>';

    function $(id) { return sheet.querySelector('#' + id); }
    var track = $('exl-track'), zonesEl = $('exl-zones'), thumb = $('exl-thumb'), okBtn = $('exl-ok');
    var bars = [], closing = false;

    ZONES.forEach(function (z) {
      var a = frac(z[0]), b = frac(z[1]);
      var d = document.createElement('div');
      d.className = 'exl-z';
      d.style.left = (a * 100) + '%';
      d.style.width = ((b - a) * 100) + '%';
      d.innerHTML = '<i style="background:' + z[2] + '"></i><b style="background:' + z[2] + '"></b>';
      zonesEl.appendChild(d);
      bars.push(d.querySelector('b'));
    });

    $('exl-price').textContent = PRICE > 0 ? fmtP(PRICE) + ' USDT' : '-- USDT';

    function set(n) {
      n = Math.max(1, Math.min(MAX, Math.round(Number(n)) || 1));
      cur = n;
      var f = frac(n), c = colorFor(n);
      ZONES.forEach(function (z, i) {
        var a = frac(z[0]), b = frac(z[1]);
        var w = f <= a ? 0 : f >= b ? 100 : (f - a) / (b - a) * 100;
        bars[i].style.width = 'calc(' + w + '% - ' + (w >= 100 ? 4 : w > 0 ? 2 : 0) + 'px)';
      });
      thumb.style.left = (f * 100) + '%';
      thumb.style.borderColor = c;
      track.setAttribute('aria-valuenow', n);

      $('exl-val').textContent = n + 'x';
      $('exl-risk').textContent = n <= 10 ? 'Low risk' : n <= 50 ? 'Medium risk' : 'High risk';
      $('exl-risk').style.color = c;
      $('exl-dot').style.background = c;
      $('exl-pill').style.background = n <= 10 ? 'rgba(14,203,129,.14)' : n <= 50 ? 'rgba(246,160,0,.14)' : 'rgba(246,70,93,.14)';

      if (PRICE > 0) {
        var lg = PRICE * (1 - 1 / n + MMR);
        var sh = PRICE * (1 + 1 / n - MMR);
        $('exl-long').textContent = lg > 0 ? fmtP(lg) + ' USDT' : '-- USDT';
        $('exl-longp').textContent = lg > 0 ? '\u2212' + ((1 - lg / PRICE) * 100).toFixed(1) + '%' : '';
        $('exl-short').textContent = fmtP(sh) + ' USDT';
        $('exl-shortp').textContent = '+' + ((sh / PRICE - 1) * 100).toFixed(1) + '%';
      } else {
        $('exl-long').textContent = '-- USDT'; $('exl-longp').textContent = '';
        $('exl-short').textContent = '-- USDT'; $('exl-shortp').textContent = '';
      }
      okBtn.classList.remove('done');
      okBtn.textContent = 'Confirm';
    }

    function close() {
      if (closing) return;
      closing = true;
      sheet.classList.remove('on');
      setTimeout(function () { if (sheet.parentNode) sheet.parentNode.removeChild(sheet); }, 200);
    }

    function fromX(e) {
      var r = track.getBoundingClientRect();
      var f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      set(1 + f * (MAX - 1));
    }
    var dragging = false;
    track.addEventListener('pointerdown', function (e) { dragging = true; try { track.setPointerCapture(e.pointerId); } catch (_) {} fromX(e); });
    track.addEventListener('pointermove', function (e) { if (dragging) fromX(e); });
    track.addEventListener('pointerup', function () { dragging = false; });
    track.addEventListener('pointercancel', function () { dragging = false; });
    track.addEventListener('keydown', function (e) {
      var step = e.shiftKey ? 10 : 1;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { set(cur + step); e.preventDefault(); }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { set(cur - step); e.preventDefault(); }
      else if (e.key === 'Home') { set(1); e.preventDefault(); }
      else if (e.key === 'End') { set(MAX); e.preventDefault(); }
    });

    $('exl-minus').addEventListener('click', function () { set(cur - 1); });
    $('exl-plus').addEventListener('click', function () { set(cur + 1); });
    $('exl-close').addEventListener('click', close);
    okBtn.addEventListener('click', function () {
      if (closing) return;
      _setLeverageValue(cur);
      okBtn.classList.add('done');
      okBtn.textContent = 'Leverage set to ' + cur + 'x';
      setTimeout(close, 450);
    });

    // tap outside the card to close (also what the Android Back button triggers)
    sheet.addEventListener('click', function (e) { if (e.target === sheet) close(); });

    set(cur);
    document.body.appendChild(sheet);
    requestAnimationFrame(function () { requestAnimationFrame(function () { sheet.classList.add('on'); }); });
  }

  async function _applyLeverageToExchange(n) {
    var excId = __NX.state.exchangeId;
    var cfg = __NX.getFutCfg();
    var exSym = __NX.toExSym(__NX.state.symbol, cfg);
    try {
      if (excId === 'bybit') {
        var r = await __NX.signedFetch(cfg, '/v5/position/set-leverage', null, 'POST', {
          category: 'linear', symbol: exSym, buyLeverage: String(n), sellLeverage: String(n),
        });
        // retCode 110043 = "leverage not modified" — harmless, already at that value
        if (r.retCode !== 0 && r.retCode !== 110043) throw new Error(r.retMsg || r.retCode);

      } else if (excId === 'binance') {
        // Binance: success returns {leverage, symbol, maxNotionalValue} (no code); error returns {code: negative, msg}
        var r = await __NX.signedFetch(cfg, '/fapi/v1/leverage', { symbol: exSym, leverage: n }, 'POST');
        if (r.code && r.code < 0) throw new Error(r.msg || r.code);

      } else if (excId === 'bitget') {
        var r = await __NX.signedFetch(cfg, '/api/v2/mix/account/set-leverage', null, 'POST', {
          symbol: exSym, productType: 'USDT-FUTURES', marginCoin: 'USDT', leverage: String(n),
        });
        if (r.code !== '00000') throw new Error(r.msg || r.code);

      } else if (excId === 'gateio') {
        var r = await __NX.signedFetch(cfg, '/api/v4/futures/usdt/positions/' + exSym + '/leverage', { leverage: String(n) }, 'POST');
        if (r && r.label) throw new Error(r.message || r.label);

      } else if (excId === 'htx') {
        var r = await __NX.signedFetch(cfg, '/linear-swap-api/v1/swap_cross_switch_lever_rate', null, 'POST', {
          contract_code: exSym, lever_rate: n,
        });
        if (r.status !== 'ok') throw new Error((r.err_msg) || r.status);

      } else if (excId === 'bingx') {
        var r = await __NX.signedFetch(cfg, '/openApi/swap/v2/trade/leverage', { symbol: exSym, side: 'BOTH', leverage: n }, 'POST');
        if (r.code !== 0) throw new Error(r.msg || r.code);

      } else if (excId === 'phemex') {
        // Confirmed docs: PUT /g-positions/leverage; leverageRr is the Rr-scaled param
        var r = await __NX.signedFetch(cfg, '/g-positions/leverage', null, 'PUT', {
          symbol: exSym, leverageRr: n,
        });
        if (r.code !== 0) throw new Error(r.msg || r.code);

      } else if (excId === 'bitmart') {
        var r = await __NX.signedFetch(cfg, '/contract/private/submit-leverage', null, 'POST', {
          symbol: exSym, leverage: String(n), open_type: __NX.state.marginMode === 'Isolated' ? 'isolated' : 'cross',
        });
        if (r.code !== 1000) throw new Error(r.message || r.code);

      } else if (excId === 'digifinex') {
        var r = await __NX.signedFetch(cfg, '/swap/v2/account/leverage', null, 'POST', {
          instrument_id: exSym, leverage: n,
        });
        if (r.code !== 0) throw new Error(r.msg || r.code);

      } else if (excId === 'kucoin') {
        // KuCoin Futures does have a standalone cross-margin leverage endpoint:
        // POST /api/v2/changeCrossUserLeverage  body: {symbol, leverage: String}
        // Confirmed: kucoin.com/docs-new/rest/futures-trading/positions/modify-cross-margin-leverage
        var r = await __NX.signedFetch(cfg, '/api/v2/changeCrossUserLeverage', null, 'POST', {
          symbol: exSym, leverage: String(n),
        });
        if (r.code !== '200000') throw new Error((r.msg) || r.code);

      } else if (excId === 'kraken') {
        // Confirmed: PUT /leveragepreferences — sets max leverage (ceiling) for isolated margin
        // docs.kraken.com/api/docs/futures-api/trading/set-leverage-setting
        // signedFetch supports PUT; maxLeverage omitted = cross/no-isolation mode
        var r = await __NX.signedFetch(cfg, '/derivatives/api/v3/leveragepreferences', null, 'PUT', {
          symbol: exSym, maxLeverage: n,
        });
        if (r.result !== 'success') throw new Error(r.error || r.result);

      } else if (excId === 'mexc') {
        // Confirmed: POST /api/v1/private/position/change_leverage
        // mexc.com/api-docs/futures/account-and-trading-endpoints/modify-leverage
        // When no open position: requires symbol + leverage + openType + positionType
        var mexcBody = { leverage: n };
        mexcBody.symbol = exSym;
        mexcBody.openType = (__NX.state.marginMode === 'Isolated') ? 1 : 2;
        mexcBody.positionType = (__NX.state.side === 'Short') ? 2 : 1;
        var r = await __NX.signedFetch(cfg, '/api/v1/private/position/change_leverage', null, 'POST', mexcBody);
        if (!r.success) throw new Error(r.message || ('code ' + r.code));

      } else if (excId === 'bitfinex' || excId === 'lbank' || excId === 'coinbase') {
        // Bitfinex: leverage is per-order collateral, no plain set-leverage endpoint.
        // LBank: futures API set-leverage endpoint not publicly documented.
        // Coinbase INTX: portfolio-margin system, no per-symbol leverage endpoint.
        if (typeof showToast === 'function') showToast('⚠️ Leverage shown here is local only — not yet wired for ' + (cfg && cfg.name || excId));
        return;
      }
    } catch (e) {
      if (typeof showToast === 'function') {
        var _em = (e.message || String(e));
        var _isApiKey = /api.?key|ip.*permission|permission.*ip|invalid.*key|signature/i.test(_em);
        if (_isApiKey) {
          showToast('API key has no Futures permission', 'vpn_key_off', {type:'error'});
        } else {
          showToast('Leverage not synced: ' + _em.split(',')[0].trim(), 'sync_problem', {type:'error'});
        }
      }
    }
  }


  // ── Fetch per-symbol max leverage from exchange (public endpoints where possible) ──
  async function _fetchMaxLeverage() {
    var excId = __NX.state.exchangeId;
    var cfg = __NX.getFutCfg();
    var sym = __NX.state.symbol;
    var exSym = __NX.toExSym(sym, cfg);
    var maxLev = 125; // safe fallback
    try {
      if (excId === 'binance') {
        // Public: GET /fapi/v1/leverageBracket — returns max leverage for the symbol
        var r = await __NX.signedFetch(cfg, '/fapi/v1/leverageBracket', { symbol: exSym }, 'GET');
        if (r && Array.isArray(r) && r[0] && r[0].brackets && r[0].brackets[0])
          maxLev = parseInt(r[0].brackets[0].initialLeverage);
      } else if (excId === 'bybit') {
        // Public: GET /v5/market/instruments-info — maxLeverage field
        var r = await fetch('https://api.bybit.com/v5/market/instruments-info?category=linear&symbol=' + exSym).then(function(x){return x.json();});
        var item = r && r.result && r.result.list && r.result.list[0];
        if (item && item.leverageFilter && item.leverageFilter.maxLeverage)
          maxLev = parseInt(item.leverageFilter.maxLeverage);
      } else if (excId === 'bitget') {
        // Public: GET /api/v2/mix/market/instruments-info
        var r = await fetch('https://api.bitget.com/api/v2/mix/market/instruments-info?productType=USDT-FUTURES&symbol=' + exSym).then(function(x){return x.json();});
        var item = r && r.data && r.data[0];
        if (item && item.maxLever) maxLev = parseInt(item.maxLever);
      } else if (excId === 'gateio') {
        // Public: GET /api/v4/futures/usdt/contracts/{contract}
        var r = await fetch('https://api.gateio.ws/api/v4/futures/usdt/contracts/' + exSym).then(function(x){return x.json();});
        if (r && r.leverage_max) maxLev = parseInt(r.leverage_max);
      } else if (excId === 'htx') {
        // Public: GET /linear-swap-ex/market/contract/contract_info
        var r = await fetch('https://api.hbdm.com/linear-swap-api/v1/swap_info?contract_code=' + exSym).then(function(x){return x.json();});
        var item = r && r.data && r.data[0];
        if (item && item.support_margin_mode) {
          // lever_rate is array of supported rates; max is last
          var rates = item.lever_rate || [];
          if (rates.length) maxLev = Math.max.apply(null, rates);
        }
      } else if (excId === 'bingx') {
        // Public: GET /openApi/swap/v2/quote/contracts
        var r = await fetch('https://open-api.bingx.com/openApi/swap/v2/quote/contracts').then(function(x){return x.json();});
        var list = (r && r.data) || [];
        var item = list.find(function(c){ return c.symbol === exSym; });
        if (item && item.maxLeverage) maxLev = parseInt(item.maxLeverage);
      } else if (excId === 'mexc') {
        // Public: GET /api/v1/contract/detail
        var r = await fetch('https://contract.mexc.com/api/v1/contract/detail?symbol=' + exSym).then(function(x){return x.json();});
        var item = r && r.data;
        if (item && item.maxLeverage) maxLev = parseInt(item.maxLeverage);
      } else if (excId === 'kucoin') {
        // Public: GET /api/v1/contracts/{symbol}
        var r = await fetch('https://api-futures.kucoin.com/api/v1/contracts/' + exSym).then(function(x){return x.json();});
        var item = r && r.data;
        if (item && item.maxRiskLimit) {
          // maxLeverage field directly available in newer API
          if (item.maxLeverage) maxLev = parseInt(item.maxLeverage);
        }
      } else if (excId === 'bitmart') {
        // Public: GET /contract/public/details
        var r = await fetch('https://api-cloud-v2.bitmart.com/contract/public/details?symbol=' + exSym).then(function(x){return x.json();});
        var item = r && r.data && r.data.symbols && r.data.symbols[0];
        if (item && item.max_leverage) maxLev = parseInt(item.max_leverage);
      } else if (excId === 'phemex') {
        // Public: GET /public/products
        var r = await fetch('https://api.phemex.com/public/products').then(function(x){return x.json();});
        var list = (r && r.data && r.data.perpProductsV2) || [];
        var item = list.find(function(c){ return c.symbol === exSym; });
        if (item && item.maxLeverage) maxLev = parseInt(item.maxLeverage);
      } else if (excId === 'kraken') {
        // Public: GET /derivatives/api/v3/instruments
        var r = await fetch('https://futures.kraken.com/derivatives/api/v3/instruments').then(function(x){return x.json();});
        var list = (r && r.instruments) || [];
        var item = list.find(function(c){ return c.symbol === exSym; });
        if (item && item.maxLeverage) maxLev = parseInt(item.maxLeverage);
      } else if (excId === 'digifinex') {
        // Public: GET /swap/v2/public/instruments
        var r = await fetch('https://openapi.digifinex.com/swap/v2/public/instruments').then(function(x){return x.json();});
        var list = (r && r.data) || [];
        var item = list.find(function(c){ return c.instrument_id === exSym; });
        if (item && item.max_leverage) maxLev = parseInt(item.max_leverage);
      } else if (excId === 'lbank') {
        maxLev = 100; // LBank futures max is 100x
      } else if (excId === 'bitfinex') {
        maxLev = 100; // Bitfinex derivatives max
      } else if (excId === 'coinbase') {
        maxLev = 10;  // Coinbase INTX max is 10x for most perps
      }
    } catch(e) {
      // keep fallback
    }
    if (maxLev < 1) maxLev = 125;
    __NX.state.maxLeverage = maxLev;
    // Cap current leverage if it exceeds new max
    if (__NX.state.leverage > maxLev) {
      __NX.state.leverage = maxLev;
      var _ck = (excId||'') + ':' + sym;
      __NX.state._leverageCache[_ck] = maxLev;
      var lvTxt = document.getElementById('fut-lev-text');
      if (lvTxt) lvTxt.textContent = maxLev + 'x';
    }
    return maxLev;
  }

  // ── Fetch actual leverage from exchange for current (exchange, symbol) ──
  async function _fetchLeverageFromExchange() {
    var excId = __NX.state.exchangeId;
    var cfg = __NX.getFutCfg();
    var keys = __NX.getApiKeys();
    var sym = __NX.state.symbol;
    var exSym = __NX.toExSym(sym, cfg);
    var DEFAULT_LEV = 20;
    var fetched = null;
    try {
      if (excId === 'binance') {
        var r = await __NX.signedFetch(cfg, '/fapi/v1/leverageBracket', { symbol: exSym }, 'GET');
        if (r && Array.isArray(r) && r[0] && r[0].brackets && r[0].brackets[0])
          fetched = parseInt(r[0].brackets[0].initialLeverage);
      } else if (excId === 'bybit') {
        var r = await __NX.signedFetch(cfg, '/v5/position/list', { category: 'linear', symbol: exSym }, 'GET');
        if (r && r.result && r.result.list && r.result.list[0] && r.result.list[0].leverage)
          fetched = parseInt(r.result.list[0].leverage);
      } else if (excId === 'bitget') {
        var r = await __NX.signedFetch(cfg, '/api/v2/mix/account/account', { symbol: exSym, productType: 'USDT-FUTURES', marginCoin: 'USDT' }, 'GET');
        if (r && r.data && r.data.crossedMaxAvailableAmount !== undefined) {
          // leverage in crossedRiskRate or use positions endpoint
          var rp = await __NX.signedFetch(cfg, '/api/v2/mix/position/single-position', { symbol: exSym, productType: 'USDT-FUTURES', marginCoin: 'USDT' }, 'GET');
          if (rp && rp.data && rp.data[0] && rp.data[0].leverage)
            fetched = parseInt(rp.data[0].leverage);
        }
      } else if (excId === 'gateio') {
        var r = await __NX.signedFetch(cfg, '/api/v4/futures/usdt/positions/' + exSym, {}, 'GET');
        if (r && r.leverage) fetched = parseInt(r.leverage);
      } else if (excId === 'htx') {
        // HTX: POST /linear-swap-api/v1/swap_cross_position_info with body
        var r = await __NX.signedFetch(cfg, '/linear-swap-api/v1/swap_cross_position_info', null, 'POST', { contract_code: exSym });
        if (r && r.data && r.data[0] && r.data[0].lever_rate)
          fetched = parseInt(r.data[0].lever_rate);
      } else if (excId === 'bingx') {
        var r = await __NX.signedFetch(cfg, '/openApi/swap/v2/trade/openOrders', { symbol: exSym }, 'GET');
        // BingX: get position for leverage
        var rp = await __NX.signedFetch(cfg, '/openApi/swap/v2/user/positions', { symbol: exSym }, 'GET');
        if (rp && rp.data && rp.data[0] && rp.data[0].leverage)
          fetched = parseInt(rp.data[0].leverage);
      } else if (excId === 'mexc') {
        // MEXC: GET /api/v1/private/account/settings — returns leverage per symbol
        var r = await __NX.signedFetch(cfg, '/api/v1/private/account/risk_limit', { symbol: exSym }, 'GET');
        if (r && r.data && r.data[0] && r.data[0].initLeverage)
          fetched = parseInt(r.data[0].initLeverage);
      } else if (excId === 'kucoin') {
        var r = await __NX.signedFetch(cfg, '/api/v1/position', { symbol: exSym }, 'GET');
        if (r && r.data && r.data.realLeverage)
          fetched = Math.round(r.data.realLeverage);
      } else if (excId === 'bitmart') {
        var r = await __NX.signedFetch(cfg, '/contract/private/position', { symbol: exSym }, 'GET');
        if (r && r.data && r.data.positions && r.data.positions[0] && r.data.positions[0].leverage)
          fetched = parseInt(r.data.positions[0].leverage);
      } else if (excId === 'phemex') {
        var r = await __NX.signedFetch(cfg, '/g-accounts/accountPositions', { currency: 'USDT' }, 'GET');
        if (r && r.data && r.data.positions) {
          var pos = r.data.positions.find(function(p){ return p.symbol === exSym; });
          if (pos && pos.leverageRr) fetched = Math.round(parseFloat(pos.leverageRr));
        }
      } else if (excId === 'digifinex') {
        var r = await __NX.signedFetch(cfg, '/swap/v2/account/positions', { instrument_id: exSym }, 'GET');
        if (r && r.data && r.data[0] && r.data[0].leverage)
          fetched = parseInt(r.data[0].leverage);
      } else if (excId === 'kraken') {
        var r = await __NX.signedFetch(cfg, '/derivatives/api/v3/openpositions', {}, 'GET');
        if (r && r.openPositions) {
          var pos = r.openPositions.find(function(p){ return p.symbol === exSym; });
          if (pos && pos.maxFixedLeverage) fetched = Math.round(pos.maxFixedLeverage);
        }
      }
      // bitfinex, lbank, coinbase: no per-symbol leverage fetch
    } catch(e) {
      // silently fall back to default
    }
    var lev = (fetched && fetched > 0) ? fetched : DEFAULT_LEV;
    // Only update if user hasn't manually set it for this pair yet
    var _cacheKey = (excId || '') + ':' + sym;
    if (__NX.state._leverageCache[_cacheKey] == null) {
      __NX.state.leverage = lev;
      __NX.state._leverageCache[_cacheKey] = lev;
      var lvEl = document.getElementById('fut-leverage-btn');
      if (lvEl) lvEl.setAttribute('data-lev', lev);
      var lvTxt = document.getElementById('fut-lev-text'); if (lvTxt) lvTxt.textContent = lev + 'x';
    }
  }
})((window.__nxp = window.__nxp || {}).mod_fut_futures_engine = window.__nxp.mod_fut_futures_engine || {});
