// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA IN THE EXISTING TOKEN MANAGER (window.TmSol)
// With Solana picked in the Manage tokens chain selector, the same overlay lists SOL + SPL tokens and its search box
// takes a mint address, checked on chain (SOL.tokens) before it can be added. All Networks lists the Solana tokens
// after the EVM ones. token-manager.js, token-removal-and-manager-list.js and onTmSearch() take one early branch each;
// the EVM code is unchanged. Token names / symbols come from price APIs: textContent only.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || window.TmSol) return;

  var DEBOUNCE_MS = 400;
  var _gen = 0;

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function toast(m, i) { if (typeof showToast === 'function') showToast(m, i || 'info'); }
  function buzz() { if (typeof haptic === 'function') haptic(); }
  function on() { return !!(SOL.family && isFamilyChain(_tmSelectedChainId)); }
  function hasAll() { return !!(SOL.family && _tmSelectedChainId === null && SOL.store.hasWallets()); }

  // ── token list ──
  function meta(mint) {
    var k = SOL.tokens.known(mint);
    if (k) return k;
    var p = SOL.prices.cached().map[mint];
    return {
      symbol: (p && p.symbol) || SOL.tokens.shortMint(mint),
      name: (p && p.name) || 'Token ' + SOL.tokens.shortMint(mint),
      color: '#6b7280'
    };
  }
  // SOL and the default tokens cannot be removed; tokens the user added can.
  function rows() {
    var out = [{ mint: '', symbol: 'SOL', name: 'Solana', color: '#9945ff', removable: false }];
    SOL.tokens.DEFAULTS.forEach(function (d) { out.push({ mint: d.mint, symbol: d.symbol, name: d.name, color: d.color, removable: false }); });
    SOL.tokens.userMints().forEach(function (u) {
      var m = meta(u.mint);
      out.push({ mint: u.mint, symbol: m.symbol, name: m.name, color: m.color, removable: true });
    });
    return out;
  }
  function row(t) {
    var item = el('div', 'tm-token-item');
    var ic = el('div', 'tm-token-icon', String(t.symbol).slice(0, 2).toUpperCase());
    ic.style.cssText = 'background:' + t.color + '22;color:' + t.color + ';';
    var info = el('div', 'tm-token-info');
    info.appendChild(el('div', 'tm-token-name', t.name));
    info.appendChild(el('div', 'tm-token-sub', t.symbol + ' · ' + SOL.CHAIN.name));
    item.appendChild(ic);
    item.appendChild(info);
    if (t.removable) {
      var rm = el('div', 'tm-remove-btn');
      var x = el('span', 'material-icons-round', 'delete');
      rm.appendChild(x);
      rm.onclick = function () {
        if (!SOL.tokens.removeMint(t.mint)) return;
        renderTmActiveList();
        toast('Token removed', 'delete');
        buzz();
      };
      item.appendChild(rm);
    }
    return item;
  }
  function setCount(badge, n) { if (badge) badge.textContent = n + ' TOKENS'; }

  // Solana picked: the whole active list. False = the EVM code renders it.
  function renderActive(list, badge) {
    if (!on()) return false;
    var all = rows();
    setCount(badge, all.length);
    all.forEach(function (t) { list.appendChild(row(t)); });
    return true;
  }
  // All Networks: the Solana tokens after the EVM rows
  function appendAll(list, badge, evmCount) {
    if (!hasAll()) return;
    var all = rows();
    setCount(badge, evmCount + all.length);
    all.forEach(function (t) { list.appendChild(row(t)); });
  }

  // ── search box: a mint address ──
  function status(text, color) {
    var s = $('tm-contract-status');
    if (s) { s.textContent = text || ''; s.style.color = color || 'var(--text-muted)'; }
  }
  function hide(id) { var n = $(id); if (n) n.style.display = 'none'; }
  function flashChainSelector() {
    var cs = $('tm-chain-selector');
    if (!cs) return;
    cs.style.borderColor = 'rgba(245,158,11,0.6)';
    cs.style.background = 'rgba(245,158,11,0.07)';
    setTimeout(function () { cs.style.borderColor = ''; cs.style.background = ''; }, 2500);
  }
  function listed(mint) {
    return mint === SOL.MINTS.wsol || SOL.tokens.isUserMint(mint) || SOL.tokens.DEFAULTS.some(function (d) { return d.mint === mint; });
  }
  function fresh(gen, q) {
    var inp = $('tm-search');
    return gen === _gen && on() && !!inp && inp.value.trim() === q;
  }
  function showPreview(rec) {
    var card = $('tm-contract-preview-card'), wrap = $('tm-contract-preview');
    if (!card || !wrap) return;
    var m = meta(rec.mint);
    card.textContent = '';
    var info = el('div', 'tm-token-info');
    info.appendChild(el('div', 'tm-token-name', m.name));
    info.appendChild(el('div', 'tm-token-sub', m.symbol + ' · ' + SOL.CHAIN.name + ' · ' + rec.decimals + ' decimals'));
    info.appendChild(el('div', 'tm-token-sub', 'Unverified token: check the mint address'));
    var add = el('button', 'sol-act primary', 'ADD TOKEN');
    add.type = 'button';
    add.style.cssText = 'flex:0 0 auto;';
    add.onclick = function () { addMint(rec.mint, m.symbol); };
    card.appendChild(info);
    card.appendChild(add);
    hide('tm-contract-preview-warn');
    wrap.style.display = 'block';
  }
  function failText(e) { return e && e.code ? e.message : 'Couldn’t check this token. Check your connection and try again.'; }

  async function lookup(q, gen) {
    var rec;
    try {
      rec = await SOL.tokens.checkMint(q);
      await SOL.prices.get([rec.mint]);   // only for the name shown; never rejects
    } catch (e) {
      if (fresh(gen, q)) status('❌ ' + failText(e), 'var(--accent-red)');
      return;
    }
    if (!fresh(gen, q)) return;
    status('🔗 Loaded from blockchain', 'var(--neon-cyan)');
    showPreview(rec);
  }

  var _adding = false;
  async function addMint(mint, symbol) {
    if (_adding) return;
    _adding = true;
    try {
      await SOL.tokens.addMint(mint);
      clearTmSearch();
      renderTmActiveList();
      toast(symbol + ' added!', 'add_circle');
      buzz();
    } catch (e) {
      status('❌ ' + failText(e), 'var(--accent-red)');
    } finally { _adding = false; }
  }

  // Called by onTmSearch(). False = the EVM search handles the text.
  function onSearch(q) {
    if (!SOL.family) return false;
    var isMint = SOL.isAddress(q);
    if (!on() && !(isMint && _tmSelectedChainId === null)) return false;
    var gen = ++_gen;
    clearTimeout(tmSearchTimer);
    var clear = $('tm-clear-search');
    if (clear) clear.style.display = q.length > 0 ? 'block' : 'none';
    hide('tm-search-results');
    hide('tm-contract-preview');
    window._tmContractPending = null;
    var icon = $('tm-search-icon');
    if (icon) icon.textContent = isMint ? 'receipt_long' : 'search';
    if (!on()) {
      status('⬆️ Please select a blockchain chain above first', 'var(--accent-amber)');
      flashChainSelector();
    } else if (!q) {
      status('');
    } else if (!isMint) {
      status(/^0x/i.test(q) ? '⚠️ That is an EVM address. Paste a Solana mint address.' : '⚠️ Paste the token mint address', 'var(--accent-amber)');
    } else if (listed(q)) {
      status('⚠️ Already in your list', 'var(--accent-amber)');
    } else {
      status('Reading from blockchain RPC…');
      setTimeout(function () { if (fresh(gen, q)) lookup(q, gen); }, DEBOUNCE_MS);
    }
    return true;
  }

  // A network was picked in the selector: redo the search when it is, or was, Solana. True = done here.
  function picked(prevChainId) {
    if (!SOL.family || !(on() || isFamilyChain(prevChainId))) return false;
    _gen++;
    onTmSearch();
    return true;
  }

  // Manage tokens opened while Home is on Solana, or with Solana wallets only: start on Solana.
  function openFromHome() {
    if (!SOL.family || !SOL.store.hasWallets()) return false;
    var homeSol = !!(SOL.home && SOL.home.isActive && SOL.home.isActive());
    var noEvm = !((typeof loadWalletGroups === 'function' ? loadWalletGroups() : []) || []).length;
    if (!homeSol && !noEvm) return false;
    var ov = $('tm-overlay');
    if (!ov) return false;
    ov.classList.add('open');
    clearTmSearch();
    _tmSelectedChainId = SOL.CHAIN_ID;
    _tmUpdateChainSelector();
    renderTmActiveList();
    buzz();
    return true;
  }

  window.TmSol = {
    active: on, hasAll: hasAll, rows: rows, renderActive: renderActive, appendAll: appendAll,
    onSearch: onSearch, picked: picked, openFromHome: openFromHome
  };
})();
