// Trade minimums, logo map, market list rendering and preloading
// Part of the exchange spot engine (window.EXC) module (split by topic; no logic change).
(function (__NX) {
  __NX.getTradeMinimums = getTradeMinimums;
  __NX.fmtPrice = fmtPrice;
  __NX.filterAndRender = filterAndRender;
  __NX.loadMarkets = loadMarkets;
  __NX.preloadAllMarkets = preloadAllMarkets;


  // ── Per-exchange minimum order size / notional ──
  // Every exchange enforces its own minimum trade size (a min base-asset
  // quantity and/or a min order value in quote currency) — nothing in this
  // app fetched or checked that before, so an order below the minimum
  // would just get silently rejected by the exchange with a cryptic error.
  var _minTradeCache = {};

  // ── Official static fallback minimums (used when API fetch fails) ──
  // Sources: each exchange's official trading rules page (2025)
  var _STATIC_MIN = {
    binance:    { minQty: 0,       minNotional: 5,   stepSize: 0.00001  },  // binance: LOT_SIZE stepSize typical for major pairs
    mexc:       { minQty: 0,       minNotional: 1,   stepSize: 0.000001 },  // MEXC: 6 decimal precision common
    kucoin:     { minQty: 0,       minNotional: 0.1, stepSize: 0.000001 },  // KuCoin: baseIncrement typically 0.000001
    bybit:      { minQty: 0,       minNotional: 1,   stepSize: 0.000001 },  // Bybit: basePrecision 6 decimals common
    gateio:     { minQty: 0,       minNotional: 1,   stepSize: 0.0001   },  // Gate.io: amount_precision typically 4
    bitget:     { minQty: 0,       minNotional: 1,   stepSize: 0.0001   },  // Bitget: quantityPrecision 4 common
    bitmart:    { minQty: 0,       minNotional: 5,   stepSize: 0.000001 },  // BitMart: 6 decimal precision common
    bingx:      { minQty: 0,       minNotional: 1,   stepSize: 0.0001   },  // BingX: stepSize 4 decimals typical
    htx:        { minQty: 0,       minNotional: 1,   stepSize: 0.000001 },  // HTX (Huobi): amount-precision 6 common
    kraken:     { minQty: 0.0001,  minNotional: 1,   stepSize: 0.0001   },  // Kraken: ordermin BTC=0.0001, 4 dec typical
    phemex:     { minQty: 0,       minNotional: 1,   stepSize: 0.000001 },  // Phemex: 6 decimal precision common
    coinbase:   { minQty: 0,       minNotional: 1,   stepSize: 0.000001 },  // Coinbase: base_increment typically 0.000001
    digifinex:  { minQty: 0,       minNotional: 1,   stepSize: 0.0001   },  // Digifinex: 4 decimal conservative
    lbank:      { minQty: 0,       minNotional: 1,   stepSize: 0.0001   },  // LBank: 4 decimal conservative
    bitfinex:   { minQty: 0,       minNotional: 5,   stepSize: 0.000001 },  // Bitfinex: minimum_order_size 6 dec common
  };

  async function getTradeMinimums(exc, symbol) {
    var cacheKey = exc.id + '_' + symbol;
    if (_minTradeCache[cacheKey]) return _minTradeCache[cacheKey];

    // Start with official static fallback so we always have a safe floor
    var staticFallback = _STATIC_MIN[exc.id] || { minQty: 0, minNotional: 1, stepSize: 0.000001 };
    var result = { minQty: staticFallback.minQty, minNotional: staticFallback.minNotional, stepSize: staticFallback.stepSize };

    try {
      if (exc.id === 'binance' || exc.id === 'mexc') {
        var data = await __NX.fetchJsonWithFallback(exc.baseUrl + '/api/v3/exchangeInfo?symbol=' + symbol);
        var sym = (data.symbols || [])[0];
        (sym ? sym.filters || [] : []).forEach(function(f) {
          if (f.filterType === 'LOT_SIZE') {
            result.minQty = parseFloat(f.minQty) || 0;
            result.stepSize = parseFloat(f.stepSize) || 0;
          }
          if (f.filterType === 'MIN_NOTIONAL' || f.filterType === 'NOTIONAL') {
            result.minNotional = parseFloat(f.minNotional || f.minNotionalValue || 0) || 0;
          }
        });
      } else if (exc.id === 'kucoin') {
        var data = await __NX.fetchJsonWithFallback(exc.baseUrl + '/api/v2/symbols');
        var dashSym = __NX.toKucoinSymbol(symbol);
        var sym = (data.data || []).find(function(s) { return s.symbol === dashSym; });
        if (sym) {
          result.minQty = parseFloat(sym.baseMinSize) || 0;
          result.minNotional = parseFloat(sym.minFunds) || staticFallback.minNotional;
          result.stepSize = parseFloat(sym.baseIncrement) || 0;
        }
      } else if (exc.id === 'bybit') {
        var data = await __NX.fetchJsonWithFallback(exc.baseUrl + '/v5/market/instruments-info?category=spot&symbol=' + symbol);
        var sym = ((data.result||{}).list||[])[0];
        if (sym && sym.lotSizeFilter) {
          result.minQty = parseFloat(sym.lotSizeFilter.minOrderQty) || 0;
          result.minNotional = parseFloat(sym.lotSizeFilter.minOrderAmt) || staticFallback.minNotional;
          result.stepSize = parseFloat(sym.lotSizeFilter.basePrecision) || staticFallback.stepSize;
        }
      } else if (exc.id === 'gateio') {
        var gateSym = symbol.replace(/^([A-Z0-9]+)(USDT|BTC|ETH)$/, '$1_$2');
        var data = await __NX.fetchJsonWithFallback(exc.baseUrl + '/api/v4/spot/currency_pairs/' + gateSym);
        if (data) {
          result.minQty = parseFloat(data.min_base_amount) || 0;
          result.minNotional = parseFloat(data.min_quote_amount) || staticFallback.minNotional;
          // Gate.io amount_precision is decimal places, convert to stepSize
          var amtPrec = parseInt(data.amount_precision);
          result.stepSize = (!isNaN(amtPrec) && amtPrec >= 0) ? Math.pow(10, -amtPrec) : staticFallback.stepSize;
        }
      } else if (exc.id === 'bitget') {
        var data = await __NX.fetchJsonWithFallback(exc.baseUrl + '/api/v2/spot/public/symbols?symbol=' + symbol);
        var sym = ((data.data) || [])[0];
        if (sym) {
          result.minQty = parseFloat(sym.minTradeAmount) || 0;
          result.minNotional = parseFloat(sym.minTradeUSDT) || staticFallback.minNotional;
          // quantityPrecision is decimal places
          var qPrec = parseInt(sym.quantityPrecision);
          result.stepSize = (!isNaN(qPrec) && qPrec >= 0) ? Math.pow(10, -qPrec) : staticFallback.stepSize;
        }
      } else if (exc.id === 'bitmart') {
        var bmSym = symbol.replace(/^([A-Z0-9]+)(USDT|BTC|ETH)$/, '$1_$2');
        var data = await __NX.fetchJsonWithFallback(exc.baseUrl + '/spot/v1/symbols/details');
        var sym = ((data.data && data.data.symbols) || []).find(function(s){ return s.symbol === bmSym; });
        if (sym) {
          result.minQty = parseFloat(sym.min_buy_amount) || 0;
          result.minNotional = parseFloat(sym.min_buy_amount) || staticFallback.minNotional;
          // trade_step is the step size string e.g. "0.000001"
          result.stepSize = parseFloat(sym.trade_step) || staticFallback.stepSize;
        }
      } else if (exc.id === 'bingx') {
        var data = await __NX.fetchJsonWithFallback(exc.baseUrl + '/openApi/spot/v1/common/symbols?symbol=' + symbol);
        var sym = ((data.data && data.data.symbols) || [])[0];
        if (sym) {
          result.minQty = parseFloat(sym.minQty) || 0;
          result.minNotional = parseFloat(sym.minNotional) || staticFallback.minNotional;
          result.stepSize = parseFloat(sym.stepSize) || staticFallback.stepSize;
        }
      } else if (exc.id === 'htx') {
        var data = await __NX.fetchJsonWithFallback(exc.baseUrl + '/v1/settings/common/symbols');
        var sym = ((data.data) || []).find(function(s){ return s['sc'] === symbol.toLowerCase(); });
        var htxStepResolved = false;
        if (sym) {
          result.minQty = parseFloat(sym['minoa']) || 0;
          result.minNotional = parseFloat(sym['minov']) || staticFallback.minNotional;
          // New endpoint: 'tap' = trade amount precision (decimal places)
          // Also try 'ap' as alternate abbreviation in case 'tap' is missing
          var tapRaw = (sym['tap'] != null) ? sym['tap'] : sym['ap'];
          var tap = parseInt(tapRaw);
          if (!isNaN(tap) && tap >= 0) {
            result.stepSize = Math.pow(10, -tap);
            htxStepResolved = true;
          }
        }
        // Fallback: old /v1/common/symbols endpoint — 'amount-precision' field (confirmed in official docs)
        if (!htxStepResolved) {
          try {
            var oldData = await __NX.fetchJsonWithFallback(exc.baseUrl + '/v1/common/symbols');
            var oldSym = ((oldData.data) || []).find(function(s){ return s['symbol'] === symbol.toLowerCase(); });
            if (oldSym) {
              var amtPrec = parseInt(oldSym['amount-precision']);
              if (!isNaN(amtPrec) && amtPrec >= 0) {
                result.stepSize = Math.pow(10, -amtPrec);
                htxStepResolved = true;
              }
            }
          } catch(e2) { /* keep staticFallback */ }
        }
      } else if (exc.id === 'kraken') {
        var kSym = symbol.replace('BTC','XBT');
        var data = await __NX.fetchJsonWithFallback(exc.baseUrl + '/0/public/AssetPairs?pair=' + kSym);
        var pairs = data.result || {};
        var pairKey = Object.keys(pairs)[0];
        if (pairKey && pairs[pairKey]) {
          result.minQty = parseFloat(pairs[pairKey].ordermin) || staticFallback.minQty;
          result.minNotional = staticFallback.minNotional; // Kraken = ~1 USD equiv
          // lot_decimals = decimal places for lot size
          var lotDec = parseInt(pairs[pairKey].lot_decimals);
          result.stepSize = (!isNaN(lotDec) && lotDec >= 0) ? Math.pow(10, -lotDec) : staticFallback.stepSize;
        }
      } else if (exc.id === 'phemex') {
        var data = await __NX.fetchJsonWithFallback(exc.baseUrl + '/public/products');
        var sym = ((data.data && data.data.products) || []).find(function(s){ return s.symbol === symbol && s.type === 'Spot'; });
        if (sym) {
          result.minQty = parseFloat(sym.minOrderValue) || 0;
          result.minNotional = staticFallback.minNotional;
          // baseQtyPrecision = decimal places
          var bqp = parseInt(sym.baseQtyPrecision);
          result.stepSize = (!isNaN(bqp) && bqp >= 0) ? Math.pow(10, -bqp) : staticFallback.stepSize;
        }
      } else if (exc.id === 'coinbase') {
        // Public, unauthenticated — GET /products/{product_id} on the same
        // legacy Exchange API (api.exchange.coinbase.com) the rest of the
        // Coinbase integration uses.
        var cbDashSym = __NX.toDashSymbol(symbol);
        var data = await __NX.fetchJsonWithFallback(exc.baseUrl + '/products/' + cbDashSym);
        if (data && data.base_increment) {
          result.minQty = parseFloat(data.base_min_size) || 0;
          result.minNotional = parseFloat(data.min_market_funds) || staticFallback.minNotional;
          result.stepSize = parseFloat(data.base_increment) || staticFallback.stepSize;
        }
      }
      // For any exchange not listed above, staticFallback of 1 USDT applies
    } catch(e) {
      // API fetch failed — staticFallback already set as result, keep it
    }
    _minTradeCache[cacheKey] = result;
    return result;
  }

  // Shows the current pair's minimum order size/value under the Avbl/Max
  // row, and re-fetches whenever the pair or exchange changes.

  // Logo sources, best first:
  //   1. CoinGecko top-500 by market cap (c.image)
  //   2. CoinMarketCap symbol -> id map (top 5000, cached 24h) + CMC's static image CDN,
  //      which covers the long tail CoinGecko's first two pages miss
  //   3. CoinCap icon CDN, tried by the <img> itself when a symbol is in neither map
  var _CMC_LOGO_LS  = 'one_exc_cmc_logo_v1';
  var _CMC_LOGO_TTL = 24 * 60 * 60 * 1000;
  var _logoDone = false, _logoPromise = null;

  function cmcLogoUrl(id) { return 'https://s2.coinmarketcap.com/static/img/coins/64x64/' + id + '.png'; }

  async function loadCmcIdMap() {
    try {
      var raw = localStorage.getItem(_CMC_LOGO_LS);
      if (raw) {
        var o = JSON.parse(raw);
        if (o && o.ids && Date.now() - o.ts < _CMC_LOGO_TTL) return o.ids;
      }
    } catch (e) {}
    try {
      var key = (typeof _API_KEYS !== 'undefined') ? _API_KEYS.CMC_PRO : '';
      if (!key || !window.nxFetch) return {};
      var res = await window.nxFetch('https://pro-api.coinmarketcap.com/v1/cryptocurrency/map?listing_status=active&limit=5000&sort=cmc_rank', {
        headers: { 'X-CMC_PRO_API_KEY': key, 'Accept': 'application/json' }, ms: 12000
      });
      if (!res.ok) return {};
      var j = await res.json();
      var ids = {};
      (j.data || []).forEach(function(c) {          // sorted by rank: the best-ranked coin keeps a shared symbol
        var sym = (c.symbol || '').toUpperCase();
        if (sym && !ids[sym]) ids[sym] = c.id;
      });
      if (Object.keys(ids).length) {
        try { localStorage.setItem(_CMC_LOGO_LS, JSON.stringify({ ts: Date.now(), ids: ids })); } catch (e) {}
      }
      return ids;
    } catch (e) { console.error('[EXC] loadCmcIdMap error:', e); return {}; }
  }

  function fetchLogoMap() {
    if (_logoDone) return Promise.resolve(__NX.state.logoMap);
    if (_logoPromise) return _logoPromise;
    _logoPromise = (async function() {
      var map = __NX.state.logoMap || {};
      try {
        for (var p = 1; p <= 2; p++) {
          var data = await (typeof _cgFetch === 'function'
            ? _cgFetch('coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=' + p + '&sparkline=false')
            : fetch('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=' + p + '&sparkline=false').then(function(r){ return r.json(); }));
          if (!Array.isArray(data) || !data.length) break;
          data.forEach(function(c) {
            var sym = (c.symbol || '').toUpperCase();
            if (sym && c.image && !map[sym]) map[sym] = c.image;
          });
        }
      } catch(e) { console.error('[EXC] fetchLogoMap error:', e); }
      var ids = await loadCmcIdMap();
      Object.keys(ids).forEach(function(sym) { if (!map[sym]) map[sym] = cmcLogoUrl(ids[sym]); });
      __NX.state.logoMap = map;
      _logoDone = Object.keys(map).length > 50;     // a failed/partial load is retried on the next call
      return map;
    })();
    var clear = function() { _logoPromise = null; };
    _logoPromise.then(clear, clear);
    return _logoPromise;
  }

  // Loads logos in the background and redraws the lists once they arrive (never blocks the markets list)
  function refreshLogos() {
    var before = Object.keys(__NX.state.logoMap || {}).length;
    return fetchLogoMap().then(function(map) {
      if (Object.keys(map || {}).length !== before) filterAndRender();
    }).catch(function() {});
  }

  // ── Render markets list ──
  function renderMarkets(list) {
    var el = document.getElementById('exc-markets-list');
    if (!el) return;
    if (!list || !list.length) {
      el.innerHTML = '<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;padding:40px 0;gap:10px;"><span style="font-size:13px;color:var(--text-muted);font-family:var(--font-mono);">No pairs found</span><span onclick="EXC.loadMarkets()" style="font-size:12px;color:var(--accent-primary);font-family:var(--font-mono);cursor:pointer;text-decoration:underline;">Retry</span></div>';
      return;
    }
    var html = '';
    var logos = __NX.state.logoMap || {};
    // 1st failure -> try the CoinCap icon, 2nd failure (or a symbol with no known logo) -> drop the <img>, initials stay
    var imgFallback = "if(!this.dataset.fb){this.dataset.fb=1;this.src='https://assets.coincap.io/assets/icons/'+this.dataset.s+'@2x.png'}else{this.remove()}";
    list.forEach(function(m, i) {
      var up = m.change >= 0;
      var baseSym = m.symbol.endsWith(__NX.state.activeQuote) ? m.symbol.slice(0, -__NX.state.activeQuote.length) : m.symbol;
      var logoUrl = logos[baseSym.toUpperCase()];
      var symKey = encodeURIComponent(baseSym.toLowerCase());
      var coincapUrl = 'https://assets.coincap.io/assets/icons/' + symKey + '@2x.png';
      html += '<div class="exc-mk-row" onclick="EXC.selectPairFromMarket(\''+m.symbol+'\')">' +
        '<span class="exc-mk-rank">'+(i+1)+'</span>' +
        '<div class="exc-mk-logo">' +
          '<span>'+baseSym.slice(0,3)+'</span>' +
          '<img src="'+(logoUrl || coincapUrl)+'" alt="" loading="lazy"'+(logoUrl ? '' : ' data-fb="1"')+' data-s="'+symKey+'" onerror="'+imgFallback+'" />' +
        '</div>' +
        '<div class="exc-mk-pair">' +
          '<div class="exc-mk-base">'+baseSym+'</div>' +
          '<div class="exc-mk-quote">/'+__NX.state.activeQuote+'</div>' +
        '</div>' +
        '<div class="exc-mk-price">'+fmtPrice(m.price)+'</div>' +
        '<div class="exc-mk-chg '+(up?'exc-mk-up':'exc-mk-dn')+'">'+(up?'+':'')+m.change.toFixed(2)+'%</div>' +
      '</div>';
    });
    el.innerHTML = html;
  }

  // ── Markets chrome: sort arrows + "Moving" line (derived from the live markets list) ──
  function updateMarketsChrome() {
    var col = __NX.state.sortCol, dir = __NX.state.sortDir;
    [['price','exc-sort-price'],['change','exc-sort-change']].forEach(function(p) {
      var s = document.getElementById(p[1]);
      if (!s) return;
      var on = col === p[0];
      s.textContent = on ? (dir < 0 ? '↓' : '↑') : '↕';
      if (s.parentNode) s.parentNode.classList.toggle('exc-mk-sort-on', on);
    });
    var mv = document.getElementById('exc-mk-moving');
    if (!mv) return;
    var q = __NX.state.activeQuote;
    var pool = (__NX.state.markets || []).filter(function(m) {
      return m.symbol.endsWith(q) && isFinite(m.change) && m.price > 0;
    });
    pool.sort(function(a, b) { return (b.volume || 0) - (a.volume || 0); });
    pool = pool.slice(0, 30);                       // liquid pairs only
    pool.sort(function(a, b) { return Math.abs(b.change) - Math.abs(a.change); });
    var top = pool.slice(0, 2);
    if (!top.length) { mv.style.display = 'none'; mv.innerHTML = ''; return; }
    var h = '<span class="material-icons-round" style="font-size:16px;color:#fbbf24;">local_fire_department</span><span class="exc-mk-mv-label">Moving</span>';
    top.forEach(function(m) {
      var up = m.change >= 0;
      var base = m.symbol.endsWith(q) ? m.symbol.slice(0, -q.length) : m.symbol;
      h += '<span class="exc-mk-mv-item" onclick="EXC.selectPairFromMarket(\''+m.symbol+'\')"><b>'+base+'</b><i class="'+(up?'exc-mk-up':'exc-mk-dn')+'">'+(up?'+':'')+m.change.toFixed(2)+'%</i></span>';
    });
    mv.innerHTML = h;
    mv.style.display = 'flex';
  }

  function fmtPrice(p) {
    if (!p || isNaN(p)) return '—';
    if (p >= 1000) return p.toLocaleString(undefined, {maximumFractionDigits:2});
    if (p >= 1) return p.toFixed(4);
    if (p >= 0.001) return p.toFixed(6);
    return p.toFixed(8);
  }

  // ── Filter / sort markets ──
  var _topTokens = ['BTCUSDT','ETHUSDT','BNBUSDT','SOLUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','TRXUSDT','AVAXUSDT','DOTUSDT'];
  function filterAndRender() {
    var q = (document.getElementById('exc-mkt-search')||{}).value || '';
    q = q.toUpperCase().trim();
    // Delisted / not-trading pairs come back with price 0 (e.g. BCC, VEN, PAX on Binance): hide them
    var list = __NX.state.markets.filter(function(m) {
      return m.symbol.endsWith(__NX.state.activeQuote) && isFinite(m.price) && m.price > 0 && (!q || m.symbol.includes(q));
    });
    // Sort: sortDir -1 = high to low (default: most traded first), 1 = low to high
    var _n = function(v) { return isFinite(v) ? v : 0; };
    list.sort(function(a,b) { return (_n(a[__NX.state.sortCol]) - _n(b[__NX.state.sortCol])) * __NX.state.sortDir; });
    // Pin top tokens at top (only when no search query)
    if (!q) {
      var pinned = [], rest = [];
      list.forEach(function(m) {
        if (_topTokens.indexOf(m.symbol) !== -1) pinned.push(m);
        else rest.push(m);
      });
      pinned.sort(function(a,b) { return _topTokens.indexOf(a.symbol) - _topTokens.indexOf(b.symbol); });
      list = pinned.concat(rest);
    }
    __NX.state.marketsFiltered = list;
    updateMarketsChrome();
    renderMarkets(list);
    if (__NX.renderHome) __NX.renderHome();   // Home "Top movers" follow the live markets list
  }

  // ── Load markets ──
  async function loadMarkets() {
    var exc = __NX.activeExc();

    // Instant path: this exchange was already preloaded on app start (or a
    // previous visit), so show it immediately with no spinner/network wait,
    // then quietly refresh in the background to keep prices current.
    if (__NX._marketsCache[exc.id]) {
      __NX.state.markets = __NX._marketsCache[exc.id];
      filterAndRender();
      __NX.updateTradePairPrice();
      refreshLogos();
      __NX.fetchMarkets(exc).then(function(list) {
        __NX._marketsCache[exc.id] = list;
        if (__NX.state.activeExchange === exc.id) {
          __NX.state.markets = list;
          filterAndRender();
          __NX.updateTradePairPrice();
        }
      });
      return;
    }

    // Fallback path: not preloaded yet (e.g. preload is still in flight) —
    // show a spinner and wait on the network like before.
    var el = document.getElementById('exc-markets-list');
    if (el) el.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;padding:40px 0;gap:10px;"><div class="exc-spinner"></div><span style="font-size:13px;color:var(--text-muted);font-family:var(--font-mono);">Loading markets…</span></div>';
    var list = await __NX.fetchMarkets(exc);
    __NX.state.markets = list;
    __NX._marketsCache[exc.id] = __NX.state.markets;
    filterAndRender();
    __NX.updateTradePairPrice();
    refreshLogos();
  }

  // ── Preload every exchange's market list up front ──
  // Called as soon as the app loads (see bottom of this script), so all four
  // exchanges are sitting in _marketsCache before the user ever opens the
  // exchange tab or switches exchanges — no waiting, no spinner.
  async function preloadAllMarkets() {
    if (__NX._marketsPreloaded) return;
    __NX._marketsPreloaded = true;
    // Skip the currently-active exchange — selectExchange()/loadMarkets()
    // already fetched its market list before this runs, so fetching it
    // again here would just be a duplicate network hit. If it's somehow
    // not in cache yet (edge case), still fetch it as a safety net.
    var activeId = __NX.state.activeExchange;
    var toPreload = __NX.EXCHANGES.filter(function(exc) {
      return exc.id !== activeId || !__NX._marketsCache[activeId];
    });
    // Batch in small groups instead of all 17 at once — firing every
    // exchange's ticker fetch simultaneously makes the exchanges later in the
    // list the most likely to get rate-limited and silently come back empty.
    var batchSize = 4;
    for (var i = 0; i < toPreload.length; i += batchSize) {
      var batch = toPreload.slice(i, i + batchSize);
      await Promise.all(batch.map(function(exc) {
        return __NX.fetchMarkets(exc).then(function(list) {
          __NX._marketsCache[exc.id] = list || [];
        }).catch(function(e) {
          console.error('[EXC] preload failed for', exc.id, e);
          __NX._marketsCache[exc.id] = __NX._marketsCache[exc.id] || [];
        });
      }));
      // If the exchange tab is already open, render whatever's ready so far
      // instead of waiting for every batch to finish.
      if (__NX.state.activeTab === 'markets' && __NX._marketsCache[__NX.state.activeExchange] && !__NX.state.markets.length) {
        __NX.state.markets = __NX._marketsCache[__NX.state.activeExchange];
        filterAndRender();
        __NX.updateTradePairPrice();
      }
    }
  }
})((window.__nxp = window.__nxp || {}).mod_exc_spot_engine = window.__nxp.mod_exc_spot_engine || {});
