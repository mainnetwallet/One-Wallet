// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — BRIDGE PAGE ON SOLANA (P10: Solana as the DESTINATION chain)
// Extends window.BridgeSol (bridge-flow-solana.js). Solana is one more row in the existing Bridge "To" network picker.
// With an EVM From chain and Solana as To, the SAME page is used: same token boxes, amount field, recipient row, route
// list, Confirm modal, success overlay and History. The EVM source transaction goes through the existing EVM execution
// path (brExecute); this file only adds what a Solana destination needs, behind `BridgeSol.destActive()` checks.
//  * Routes come from LI.FI only (`/advanced/routes`, toChainId = Solana): Rubic / Rango / Socket are not asked, their
//    Solana destination answers cannot be checked here.
//  * The receiving address is always a Solana address (base58): the one typed / picked in the existing recipient row,
//    else the Solana wallet linked to the sender. It is NEVER the EVM sender address and a 0x address is never accepted.
//    Before a route is shown, before the Confirm modal opens and before anything is signed, the route (and the step
//    answer of /advanced/stepTransaction) must echo exactly this address, this chain and this token; else it is dropped.
//  * Text from the network (token symbol / name / logo) is cleaned here before it reaches the existing renderers.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL, B = window.BridgeSol;
  if (!SOL || !SOL.bridge || !B || B.destActive) return;

  var NATIVE_ADDR = '11111111111111111111111111111111';   // LI.FI's address for native SOL
  var MAX_TOKENS = 3000;

  function $(id) { return document.getElementById(id); }
  function toast(msg, icon) { try { if (typeof window.showToast === 'function') window.showToast(msg, icon || 'info'); } catch (e) { /* ignore */ } }
  function showError(msg) { try { if (typeof window._nxdm_brShowError === 'function') window._nxdm_brShowError(msg); } catch (e) { /* ignore */ } }
  function isSol(id) { return B.isSol(id); }
  function safe(s, n) { return B.safe(s, n); }
  function destActive() {
    try { return typeof br !== 'undefined' && !!br.toChain && isSol(br.toChain.id) && !B.active(); } catch (e) { return false; }
  }
  function short(a) { return a ? a.slice(0, 4) + '…' + a.slice(-4) : ''; }

  // ── tokens: what the To picker shows for Solana ──
  function nativeTok() { var c = SOL.CHAIN || {}; return { symbol: 'SOL', name: 'Solana', address: NATIVE_ADDR, decimals: 9, priceUSD: 0, logoURI: c.logoURI || '' }; }
  function usdcTok() { var d = SOL.tokens.DEFAULTS[0]; return { symbol: safe(d.symbol, 12) || 'USDC', name: safe(d.name, 32) || 'USD Coin', address: d.mint, decimals: 6, priceUSD: 1, logoURI: '' }; }
  function defaults() { return [nativeTok(), usdcTok()]; }
  function okLogo(u) { return (typeof u === 'string' && u.length < 300 && /^https:\/\/[^\s"'`<>\\]+$/.test(u)) ? u : ''; }
  // LI.FI's Solana token list, reduced to tokens the page can use: a real base58 mint, 1..18 decimals, clean text.
  function cleanDest(list) {
    var out = defaults(), seen = Object.create(null);
    out.forEach(function (t) { seen[t.address] = 1; });
    (Array.isArray(list) ? list : []).forEach(function (t) {
      if (out.length >= MAX_TOKENS || !t || typeof t.address !== 'string' || seen[t.address]) return;
      if (t.address !== NATIVE_ADDR && !SOL.isAddress(t.address)) return;
      var dec = Number(t.decimals);
      if (!(dec >= 1 && dec <= 18) || Math.floor(dec) !== dec) return;
      var sym = safe(t.symbol, 12); if (!sym) return;
      var price = parseFloat(t.priceUSD); if (!(price >= 0) || !isFinite(price)) price = 0;
      seen[t.address] = 1;
      out.push({ symbol: sym, name: safe(t.name, 32) || sym, address: t.address, decimals: dec, priceUSD: price, logoURI: okLogo(t.logoURI) });
    });
    // the default entries pick up LI.FI's logo / price when LI.FI lists them
    (Array.isArray(list) ? list : []).forEach(function (t) {
      if (!t || typeof t.address !== 'string') return;
      for (var i = 0; i < 2; i++) if (out[i].address === t.address) {
        if (!out[i].logoURI) out[i].logoURI = okLogo(t.logoURI);
        var p = parseFloat(t.priceUSD); if (out[i].priceUSD === 0 && p > 0 && isFinite(p)) out[i].priceUSD = p;
      }
    });
    return out;
  }
  var _pasteSeq = 0;
  // Token search box while To = Solana: symbol / name / mint filter, and a pasted mint is checked on chain.
  function destFilter(raw) {
    var q = String(raw || '').trim(), toks = br.allTokens.to || [], listEl = $('br-token-list');
    if (!q) { brRenderTokenList(toks, 'to'); return; }
    if (SOL.isAddress(q)) {
      var have = toks.filter(function (t) { return t.address === q; });
      if (have.length) { brRenderTokenList(have, 'to'); return; }
      var seq = ++_pasteSeq;
      if (listEl) { listEl.textContent = ''; var l = document.createElement('div'); l.className = 'sw-tp-empty'; l.textContent = 'Checking the token on Solana…'; listEl.appendChild(l); }
      SOL.swap.mintInfo(q).then(function (info) {
        if (seq !== _pasteSeq || !destActive()) return;
        if (!(info.decimals >= 1)) throw new Error('decimals');
        var k = SOL.tokens.known(q), sym = safe(k ? k.symbol : SOL.tokens.shortMint(q), 12) || 'TOKEN';
        brRenderTokenList([{ symbol: sym, name: k ? safe(k.name, 32) : 'Unverified token', address: q, decimals: info.decimals, priceUSD: 0, logoURI: '' }], 'to');
      }).catch(function () {
        if (seq !== _pasteSeq || !listEl) return;
        listEl.textContent = '';
        var e = document.createElement('div'); e.className = 'sw-tp-empty'; e.style.color = 'var(--accent-red)'; e.textContent = 'That address is not a usable token on Solana.'; listEl.appendChild(e);
      });
      return;
    }
    var lq = q.toLowerCase();
    brRenderTokenList(toks.filter(function (t) { return t.symbol.toLowerCase().indexOf(lq) >= 0 || (t.name || '').toLowerCase().indexOf(lq) >= 0; }), 'to');
  }

  // ── receiving address (Solana, base58) ──
  function norm(k) { return String(k || '').trim().replace(/^0x/i, '').toLowerCase(); }
  // The Solana wallet linked to the EVM sender (same position in the group), else the selected Solana wallet.
  function defaultRecipient() {
    try {
      if (!SOL.store.isLoaded()) return '';
      var pk = br.senderKey || '';
      if (pk && typeof window.loadWalletGroups === 'function') {
        var groups = window.loadWalletGroups() || [];
        for (var i = 0; i < groups.length; i++) {
          if (!groups[i] || !Array.isArray(groups[i].keys)) continue;
          var ki = groups[i].keys.map(norm).indexOf(norm(pk));
          if (ki < 0) continue;
          var linked = SOL.store.findByLinked(groups[i].id);
          if (linked && linked.wallets.length) return (linked.wallets[ki] || linked.wallets[0]).address;
          break;
        }
      }
      var sel = SOL.store.getSelected();
      return sel ? sel.address : '';
    } catch (e) { return ''; }
  }
  function typedRecipient() {
    try { var inp = $('br-recipient'); return ((inp && inp.value) || '').trim() || br.recipientAddr || ''; } catch (e) { return br.recipientAddr || ''; }
  }
  // -> { ok, addr } | { ok:false, msg }. Never falls back to the EVM sender.
  function destRecipient() {
    var typed = typedRecipient(), a = typed || defaultRecipient();
    if (!a) return { ok: false, msg: 'Enter the Solana address that receives on Solana.' };
    if (/^0x/i.test(a)) return { ok: false, msg: 'This is an Ethereum-style address. Enter a Solana address (base58).' };
    if (!SOL.isAddress(a) || a === NATIVE_ADDR) return { ok: false, msg: 'The receiving address must be a Solana address (base58, 32–44 characters).' };
    return { ok: true, addr: a };
  }
  function hint() {
    if (B.active()) return B.recipientHint();
    if (!destActive()) return null;
    var d = defaultRecipient();
    return d ? 'Default: your linked Solana wallet ' + short(d) : 'Enter the Solana address that receives';
  }
  function clearRecipient() {
    br.recipientAddr = '';
    try {
      var inp = $('br-recipient'); if (inp) inp.value = '';
      var c = $('br-recipient-clear'); if (c) c.style.display = 'none';
      if (typeof brUpdateRecipientDisplay === 'function') brUpdateRecipientDisplay(false);
    } catch (e) { /* ignore */ }
  }
  // A typed address belongs to one family: when the To family changes the box is emptied (never mixed).
  function dropMismatchedRecipient(wantSol) {
    var t = typedRecipient(); if (!t) return;
    var isEvm = /^0x/i.test(t);
    if (wantSol ? isEvm || !SOL.isAddress(t) : !isEvm) clearRecipient();
  }

  // ── a route must be exactly what was asked for (chain, address, token) ──
  function destCheckRoute(rt) {
    try {
      var r = destRecipient(); if (!r.ok) return { ok: false, msg: r.msg };
      if (!rt || typeof rt !== 'object') return { ok: false, msg: 'Bad route' };
      var steps = Array.isArray(rt.steps) ? rt.steps : [], last = steps[steps.length - 1] || null;
      var echoes = [];
      if (rt.toAddress !== undefined && rt.toAddress !== null) echoes.push(rt.toAddress);
      if (last && last.action && last.action.toAddress !== undefined && last.action.toAddress !== null) echoes.push(last.action.toAddress);
      if (!echoes.length) return { ok: false, msg: 'The route does not confirm the receiving address.' };
      for (var i = 0; i < echoes.length; i++) if (echoes[i] !== r.addr) return { ok: false, msg: 'The route has a different receiving address than the one you chose.' };
      if (rt.toChainId !== undefined && Number(rt.toChainId) !== SOL.CHAIN_ID) return { ok: false, msg: 'The route ends on a different network.' };
      if (last && last.action && last.action.toChainId !== undefined && Number(last.action.toChainId) !== SOL.CHAIN_ID) return { ok: false, msg: 'The route ends on a different network.' };
      var want = br.toToken && br.toToken.address;
      var got = [rt.toToken && rt.toToken.address, last && last.action && last.action.toToken && last.action.toToken.address];
      for (var j = 0; j < got.length; j++) if (typeof got[j] === 'string' && got[j] !== want) return { ok: false, msg: 'The route pays out a different token than the one you chose.' };
      if (rt.fromChainId !== undefined && Number(rt.fromChainId) !== br.fromChain.id) return { ok: false, msg: 'The route starts on a different network.' };
      if (rt.fromAddress && br.senderAddr && String(rt.fromAddress).toLowerCase() !== String(br.senderAddr).toLowerCase()) return { ok: false, msg: 'The route belongs to a different sending wallet.' };
      return { ok: true, addr: r.addr };
    } catch (e) { return { ok: false, msg: 'The route could not be checked.' }; }
  }
  // The /advanced/stepTransaction answer carries the step it built: same receiving address / chain, else nothing is signed.
  function destStepOk(step) {
    try {
      var r = destRecipient(); if (!r.ok || !step || typeof step !== 'object') return false;
      var a = step.action || {};
      if (a.toAddress !== undefined && a.toAddress !== null && a.toAddress !== r.addr) return false;
      if (a.toChainId !== undefined && Number(a.toChainId) !== SOL.CHAIN_ID) return false;
      return true;
    } catch (e) { return false; }
  }
  // Runs in brExecute right where the generic 0x check of the recipient was: -> true = go on.
  function destPrepareExec() {
    var r = destRecipient();
    if (!r.ok) { showError(r.msg); return false; }
    br.recipientAddr = r.addr;      // stepTransaction reads it: it must be the Solana address, never the sender
    var route = br.routes && br.selectedRoute !== null ? br.routes[br.selectedRoute] : null;
    var c = destCheckRoute(route);
    if (!c.ok) { showError(c.msg + ' Nothing was sent. Get new routes.'); return false; }
    if (!br.toToken || br.toToken.decimals == null) { showError('Choose the token you receive.'); return false; }
    return true;
  }
  // Runs in brOpenConfirm before the modal opens.
  function destGate() {
    var r = destRecipient();
    if (!r.ok) { showError(r.msg); return false; }
    var route = br.routes && br.selectedRoute !== null ? br.routes[br.selectedRoute] : null;
    var c = destCheckRoute(route);
    if (!c.ok) { showError(c.msg + ' Get new routes.'); return false; }
    return true;
  }
  // End of the existing Confirm modal fill: the FULL receiving address (the EVM sheet shortens it) and a few notes.
  function decorateDestConfirm() {
    var r = destRecipient(); if (!r.ok) return;
    var el = $('brc-recipient'); if (el) el.textContent = r.addr;
    var box = $('brc-sol-notes'); if (!box) return;
    box.textContent = '';
    function note(kind, icon, text) {
      var n = document.createElement('div'); n.className = 'brc-sol-note' + (kind ? ' ' + kind : '');
      var i = document.createElement('span'); i.className = 'material-icons-round'; i.textContent = icon;
      var s = document.createElement('span'); s.textContent = text; n.appendChild(i); n.appendChild(s); box.appendChild(n);
    }
    note('warn', 'report_problem', 'You receive on Solana. Check the address: funds sent to an address you don’t control can’t be recovered.');
    var t = br.toToken, known = t && (t.address === NATIVE_ADDR || (SOL.tokens.known && SOL.tokens.known(t.address)));
    if (t && !known) note('warn', 'help_outline', 'Check that ' + safe(t.symbol, 12) + ' is the token you want on Solana. Anyone can create a token with any name.');
    if (typedRecipient() && r.addr !== defaultRecipient()) note('warn', 'warning_amber', 'This is not your linked Solana wallet.');
    note('', 'info', 'The first transfer to a new Solana wallet can need a small one-time deposit that the route already counts in its quote.');
  }

  // ── network picks ──
  function destChainObj() {
    var c = B.chainRow();
    return { id: c.id, name: c.name, emoji: c.emoji, logoURI: c.logoURI, nativeSym: 'SOL', color: c.color, family: 'svm' };
  }
  function enterDest() {
    dropMismatchedRecipient(true);
    br.toChain = destChainObj();
    br.toToken = nativeTok();
    if (typeof brSetChainBtnIcon === 'function') brSetChainBtnIcon('br-to-chain-emoji', br.toChain);
    var n = $('br-to-chain-name'); if (n) n.textContent = br.toChain.name;
    br.allTokens.to = defaults();
    if (typeof brUpdateTokenBtn === 'function') brUpdateTokenBtn('to');
    if (typeof brLoadTokens === 'function') brLoadTokens('to', SOL.CHAIN_ID);
    try { if (typeof brUpdateRecipientDisplay === 'function') brUpdateRecipientDisplay(false); } catch (e) { /* ignore */ }
    brResetRoutes(); brUpdateExecBtn(false); brCloseChainPicker();
    if (!SOL.store.isLoaded()) toast('Unlock the app to use your Solana wallets as the receiver', 'info');
    var amt = parseFloat($('br-from-amount').value);
    if (amt > 0) setTimeout(function () { brFetchRoutes(); }, 300);
  }
  // An EVM chain was picked in To while it was Solana: the Solana address must not stay as an EVM recipient.
  function leaveDest() {
    dropMismatchedRecipient(false);
    br.allTokens.to = [];           // the Solana list must not show up under an EVM network while the new list loads
    setTimeout(function () { try { if (typeof brUpdateRecipientDisplay === 'function') brUpdateRecipientDisplay(false); } catch (e) { /* ignore */ } }, 0);
  }

  // Flip while Solana is on one side: both networks are picked again in the right order (EVM first on the side that
  // leaves Solana), so the sender / receiver wallets, the token lists and the recipient family are always consistent.
  function flip() {
    var fromSol = B.active(), toSol = destActive();
    if (!fromSol && !toSol) return false;
    var oldFrom = br.fromChain, oldTo = br.toChain;
    var amt = $('br-from-amount'); if (amt) amt.value = '';
    try { if (typeof brUpdateSliderUI === 'function') brUpdateSliderUI(0); } catch (e) { /* ignore */ }
    clearRecipient();
    function row(c) { return { id: c.id, name: c.name, emoji: c.emoji, logoURI: c.logoURI || null, nativeSym: c.nativeSym || 'ETH', color: c.color }; }
    try {
      if (fromSol) {          // Solana -> EVM  becomes  EVM -> Solana
        br.pickerTarget = 'from'; brSelectChain(row(oldTo));
        br.pickerTarget = 'to'; brSelectChain(B.chainRow());
      } else {                // EVM -> Solana  becomes  Solana -> EVM
        br.pickerTarget = 'to'; brSelectChain(row(oldFrom));
        br.pickerTarget = 'from'; brSelectChain(B.chainRow());
      }
    } catch (e2) { /* the page stays usable: both pickers still work */ }
    var fb = $('br-flip-btn'); if (fb) { fb.style.transform = 'rotate(180deg)'; setTimeout(function () { fb.style.transform = ''; }, 300); }
    return true;
  }

  // Home Bridge button on the Solana pill: the same Bridge page with Solana picked as From (runtime only, nothing saved).
  function fromHome() {
    try {
      if (!(SOL.enabled() && SOL.home && typeof SOL.home.isActive === 'function' && SOL.home.isActive())) return false;
      if (typeof window.switchPage !== 'function' || typeof brSelectChain !== 'function') return false;
      window.switchPage('bridge');
      if (!B.active()) {
        if (destActive()) {         // Solana can't be on both sides: To goes back to an EVM network first
          var pc = (typeof PRESET_CHAINS !== 'undefined' && Array.isArray(PRESET_CHAINS)) ? PRESET_CHAINS : [], base = null;
          for (var i = 0; i < pc.length; i++) { if (pc[i] && pc[i].id === 8453) { base = pc[i]; break; } }
          if (!base) base = pc.filter(function (c) { return c && !isSol(c.id); })[0];
          if (!base) return false;
          br.pickerTarget = 'to'; brSelectChain(base);
        }
        br.pickerTarget = 'from'; brSelectChain(B.chainRow());
      }
      return B.active();
    } catch (e) { return false; }   // the normal Bridge page opens
  }

  // ── recipient wallet drawer (existing #br-wallet-panel-body, target "recipient") ──
  function setRecipient(addr) {
    br.recipientAddr = addr;
    var inp = $('br-recipient'); if (inp) inp.value = addr;
    var c = $('br-recipient-clear'); if (c) c.style.display = 'flex';
    if (typeof brUpdateRecipientDisplay === 'function') brUpdateRecipientDisplay(false);
    brResetRoutes(); brUpdateExecBtn(false);
    var amt = parseFloat($('br-from-amount').value);
    if (amt > 0 && br.senderAddr) { clearTimeout(br.recipientDebounce); br.recipientDebounce = setTimeout(function () { brFetchRoutes(); }, 300); }
  }
  function renderRecipientPanel(body) {
    if (!destActive() || !body || !SOL.ui || !SOL.ui.renderDrawer) return false;
    body._solOpen = undefined;
    var cur = destRecipient();
    SOL.ui.renderDrawer(body, {
      selected: cur.ok ? cur.addr : null,
      onPick: function (addr) { setRecipient(addr); brCloseWalletPanel(); if (typeof window.haptic === 'function') window.haptic(); }
    });
    return true;
  }

  // The LI.FI request fields that differ for a Solana destination (used by brFetchRoutes).
  function destLifiFields() { var r = destRecipient(); return r.ok ? { toAddress: r.addr } : null; }

  B.destActive = destActive;
  B.cleanDest = cleanDest;
  B.destFilter = destFilter;
  B.destRecipient = destRecipient;
  B.destDefaultRecipient = defaultRecipient;
  B.destCheckRoute = destCheckRoute;
  B.destStepOk = destStepOk;
  B.destPrepareExec = destPrepareExec;
  B.destGate = destGate;
  B.decorateDestConfirm = decorateDestConfirm;
  B.enterDest = enterDest;
  B.leaveDest = leaveDest;
  B.flip = flip;
  B.fromHome = fromHome;
  B.hint = hint;
  B.renderRecipientPanel = renderRecipientPanel;
  B.destLifiFields = destLifiFields;
  B.destDefaults = defaults;
})();
