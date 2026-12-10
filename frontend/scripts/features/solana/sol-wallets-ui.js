// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: WALLET SCREENS (KEY HANDLING — review carefully)
// DOM side of SOL.wallets (sol-wallets.js). It adds, next to the existing EVM import / create / group screens:
//   - a family selector on the key tab (rule 3: the user picks EVM or Solana for a key),
//   - a Solana path selector on the phrase tab (rule 2: a phrase always makes EVM + Solana wallets),
//   - linked saves (SOL.wallets.saveLinked) for phrase import and Create,
//   - Solana-only groups as cards / items inside the existing group list, Manage modal and group detail overlay,
//     linked Solana wallets as extra rows of a linked group, a "+ SOL" chip,
//   - data for the existing Receive modal, address lists and wallet drawers (renderDrawer),
//   - rename and delete, export of secret key / phrase (copy after the shared confirm sheet).
// Secrets rules (docs/solana-integration-report.md section 11): this file never shows a secret on screen, never puts
// one in a data-* attribute, toast, error or log; export only copies to the clipboard after an explicit confirmation,
// and only while SOL.store is unlocked (revealSecret / revealPhrase return null otherwise).
// All user / chain supplied text reaches the DOM through textContent or esc().
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || !SOL.wallets || !SOL.store || (SOL.ui && SOL.ui.wallets)) return;
  SOL.ui = SOL.ui || {};

  var keyFamily = 'evm';       // 'evm' | 'sol' — only consulted inside the key tab
  var busy = false;            // one save at a time

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function short(a) { a = String(a || ''); return a.length > 12 ? a.slice(0, 5) + '…' + a.slice(-5) : a; }
  function toast(msg, icon) { try { if (typeof window.showToast === 'function') window.showToast(msg, icon || 'info'); } catch (e) { /* ignore */ } }
  function buzz() { try { if (typeof window.haptic === 'function') window.haptic(); } catch (e) { /* ignore */ } }
  function on() { return !!(SOL.enabled && SOL.enabled()); }
  function plural(n, w) { return n + ' ' + w + (n !== 1 ? 's' : ''); }

  // Messages only ever come from our own error codes, never from key material.
  function friendly(e) {
    var c = e && e.code;
    if (c === 'LOCKED') return 'Unlock the app to change Solana wallets';
    if (c === 'NAME_TAKEN') return 'A Solana wallet group with this name already exists';
    if (c === 'STORAGE_FULL') return 'Storage full — Solana wallets not saved';
    if (c === 'EVM_SAVE_FAILED') return 'The wallet group could not be saved';
    if (c === 'STORE_CORRUPT') return 'Solana wallet storage is unreadable — nothing was changed';
    if (c === 'INVALID' && e.message) return e.message;
    return 'Could not save Solana wallets';
  }

  // ── generic sheet: confirm / text input (no browser dialogs) ─────────────
  var _sheetDone = null;
  function sheet(o) {
    return new Promise(function (resolve) {
      var ov = $('sol-sheet-overlay'); if (!ov) return resolve({ ok: false });
      $('sol-sheet-title').textContent = o.title || '';
      $('sol-sheet-text').textContent = o.text || '';
      var inp = $('sol-sheet-input');
      inp.style.display = o.input ? 'block' : 'none';
      if (o.input) { inp.value = o.input.value || ''; inp.placeholder = o.input.placeholder || ''; inp.maxLength = o.input.max || 60; }
      var ok = $('sol-sheet-ok'); ok.textContent = o.confirm || 'OK';
      ok.classList.toggle('danger', !!o.danger);
      _sheetDone = function (r) { _sheetDone = null; ov.classList.remove('open'); resolve(r); };
      ov.classList.add('open');
      if (o.input) setTimeout(function () { try { inp.focus(); inp.select(); } catch (e) { /* ignore */ } }, 120);
    });
  }
  function sheetOk() { if (_sheetDone) { var i = $('sol-sheet-input'); _sheetDone({ ok: true, value: i ? i.value : '' }); } }
  function sheetCancel() { if (_sheetDone) _sheetDone({ ok: false }); }

  // ── import screen: key family + phrase path ──────────────────────────────
  function onImportOpen() {
    keyFamily = 'evm';
    var fam = $('sol-fam'), box = $('sol-phrase-box');
    if (fam) fam.style.display = on() ? 'flex' : 'none';
    if (box) box.style.display = on() ? 'flex' : 'none';
    var sc = $('sol-deriv-scheme'); if (sc) sc.value = 'bip44change';
    setKeyFamily('evm', true);
  }

  function setKeyFamily(f, silent) {
    keyFamily = (f === 'sol' && on()) ? 'sol' : 'evm';
    var isSol = keyFamily === 'sol';
    var a = $('wg-fam-evm'), b = $('wg-fam-sol'); if (a) a.classList.toggle('active', !isSol); if (b) b.classList.toggle('active', isSol);
    var h = $('sol-fam-hint');
    if (h) h.textContent = isSol ? 'Solana secret key (base58) or a Solana CLI JSON array. Only Solana wallets are created.' : 'Works on every EVM chain. Use a phrase to get EVM and Solana wallets together.';
    var ta = $('wg-key-textarea');
    if (ta) ta.placeholder = isSol ? 'Base58 secret key…\n[12,34,…] (Solana CLI)\n\nOne key per line.' : '0xabc123...\n0xdef456...\n\nPaste up to 200 private keys,\none per line.';
    if (!silent) { buzz(); if (typeof window.onWgKeyInput === 'function') window.onWgKeyInput(); }
  }
  function keyFamilyIsSol() { return keyFamily === 'sol' && on(); }

  function _keys() { var ta = $('wg-key-textarea'); return SOL.wallets.parseKeys(ta ? ta.value : ''); }
  function keyCount() { return _keys().keys.length; }

  // Same markup / classes as the EVM key preview, fed by the Solana parser.
  function renderKeyPreview() {
    var sumEl = $('wg-key-summary'), wrap = $('wg-key-preview-wrap'), box = $('wg-key-preview');
    if (!sumEl || !wrap || !box) return;
    var a = _keys();
    var any = a.keys.length + a.invalid.length + a.duplicates > 0;
    sumEl.classList.toggle('show', any); wrap.classList.toggle('show', any);
    if (!any) { sumEl.innerHTML = ''; box.innerHTML = ''; return; }
    function dot(c, t) { return '<span><i style="background:' + c + ';"></i>' + t + '</span>'; }
    var sum = dot('#34d399', a.keys.length + ' valid');
    if (a.invalid.length) sum += dot('#fb7185', a.invalid.length + ' invalid');
    if (a.duplicates) sum += dot('#fbbf24', a.duplicates + ' duplicate');
    sumEl.innerHTML = sum;
    var rows = '';
    a.addresses.slice(0, 3).forEach(function (addr, i) {
      rows += '<div class="wg-prow"><span class="material-icons-round" style="color:#34d399;">check_circle</span><div class="wg-prow-name">Wallet ' + (i + 1) + '</div><div class="wg-prow-addr wg-mono">' + esc(short(addr)) + '</div></div>';
    });
    if (a.keys.length > 3) {
      var more = a.keys.length - 3;
      rows += '<div class="wg-prow more"><span class="material-icons-round" style="color:var(--text-secondary);">more_horiz</span><div class="wg-prow-name">and ' + plural(more, 'more wallet') + '</div></div>';
    }
    if (a.invalid.length) {
      var msg = a.invalid.length === 1 ? 'Line ' + a.invalid[0] + " isn't a valid Solana key" : 'Line ' + a.invalid[0] + ' and ' + (a.invalid.length - 1) + " more aren't valid Solana keys";
      rows += '<div class="wg-prow err"><span class="material-icons-round" style="color:#fb7185;">error</span><div class="wg-prow-name">' + msg + '</div><div class="wg-prow-addr">Skipped</div></div>';
    }
    box.innerHTML = rows;
  }

  function _afterSave(overlayIds) {
    (overlayIds || []).forEach(function (id) { var o = $(id); if (o) o.classList.remove('open'); });
    try { if (typeof window.renderWalletGroupsList === 'function') window.renderWalletGroupsList(); } catch (e) { /* ignore */ }
    try { if (typeof window._wgRefreshModalGroupList === 'function') window._wgRefreshModalGroupList(); } catch (e2) { /* ignore */ }
    refreshLists(); buzz();
  }

  // Key import for the Solana family. Called from saveWalletGroup() when the key tab is on Solana.
  async function saveKeys(name) {
    if (busy) return; busy = true;
    try {
      var parsed = _keys();
      if (!parsed.keys.length) { toast(parsed.empty ? 'Please enter at least one secret key' : 'No valid Solana keys found', 'error'); return; }
      var r = await SOL.wallets.saveSolOnly(SOL.wallets.buildKeyGroup(name, parsed.keys));
      parsed.keys.length = 0;
      var ta = $('wg-key-textarea'); if (ta) ta.value = '';
      var nm = $('wg-name-input'); if (nm) nm.value = '';
      try { if (!SOL.store.getSelected()) SOL.store.setSelected(r.id, 0); } catch (e) { /* ignore */ }
      try { if (typeof window._wgRenderKeyPreview === 'function') window._wgRenderKeyPreview(); if (typeof window._wgUpdateSaveBtn === 'function') window._wgUpdateSaveBtn(); } catch (e3) { /* ignore */ }
      _afterSave(['wg-keyinput-overlay']);
      toast(name + ' saved (' + plural(r.added, 'Solana wallet') + ')', 'check_circle');
    } catch (e2) { toast(friendly(e2), 'error'); }
    finally { busy = false; }
  }

  // ── phrase import / Create: Solana + EVM as one action ───────────────────
  function _evmRange() {
    var f = parseInt(($('wg-mn-from') || {}).value, 10) || 0;
    var t = parseInt(($('wg-mn-to') || {}).value, 10);
    if (isNaN(t)) t = f;
    var start = Math.max(0, Math.min(f, 999)), end = Math.max(start, Math.min(t, 999));
    return { from: start, count: end - start + 1 };
  }

  function _evmPhrases() {
    var out = [], seen = Object.create(null), res = [];
    try { res = (typeof window._wgParsePhrases === 'function') ? window._wgParsePhrases() : []; } catch (e) { res = []; }
    res.forEach(function (r) {
      if (!r || !r.valid) return;
      var p = SOL.derive.normalizePhrase(r.phrase);
      if (!p || seen[p]) return; // the EVM side drops identical phrases too (same derived keys)
      seen[p] = 1; out.push(p);
    });
    return out;
  }

  function _skip(msg) { toast(msg, 'info'); return false; }

  // Returns true when it took over the save (the caller must return); false = save EVM only, as before.
  // saveEvm() runs the existing EVM save and returns the new group's id.
  function phraseLinkedSave(name, saveEvm) {
    if (!on() || !SOL.store.isUnlocked()) { if (on()) toast('Solana wallets not added — unlock the app and import the phrase again', 'info'); return false; }
    var phrases = _evmPhrases(), rg = _evmRange();
    if (!phrases.length) return false;
    if (phrases.length > SOL.wallets.MAX_PHRASES || rg.count > SOL.wallets.MAX_INDEX_SPAN || phrases.length * rg.count > 2000) {
      return _skip('Too many wallets for Solana in one go — saved EVM only');
    }
    if (busy) return true;
    busy = true;
    var btn = $('wg-save-btn'), label = $('wg-save-label'), prev = label ? label.textContent : '';
    if (btn) btn.style.pointerEvents = 'none'; if (label) label.textContent = 'Importing…';
    var scheme = ($('sol-deriv-scheme') || {}).value === 'bip44' ? 'bip44' : 'bip44change';
    setTimeout(async function () { // let the button repaint before the derivation work
      try {
        var spec = SOL.wallets.buildPhraseGroup(name, phrases, { from: rg.from, count: rg.count, scheme: scheme });
        var r = await SOL.wallets.saveLinked({ solGroup: spec, saveEvm: saveEvm, removeEvm: _removeEvmQuiet });
        try { SOL.wallets.selectForEvmGroup(r.evmId, 0); } catch (e) { /* ignore */ }
        _afterSave(['wg-keyinput-overlay']);
        toast(name + ' saved — EVM + Solana (' + plural(r.added, 'wallet') + ')', 'check_circle');
      } catch (e2) { toast(friendly(e2), 'error'); }
      finally { busy = false; if (btn) btn.style.pointerEvents = ''; if (label) label.textContent = prev; try { window._wgUpdateSaveBtn(); } catch (e3) { /* ignore */ } }
    }, 30);
    return true;
  }

  function _removeEvmQuiet(id) { if (typeof window.removeWalletGroup === 'function') window.removeWalletGroup(id); }

  // Create: each wallet keeps its own phrase (index 0). onDone() runs the EVM screen's own clean-up after both saved.
  function createdLinkedSave(name, phrases, saveEvm, onDone) {
    if (!on() || !SOL.store.isUnlocked()) { if (on()) toast('Solana wallets not added — unlock the app first', 'info'); return false; }
    var list = [];
    for (var i = 0; i < (phrases || []).length; i++) {
      var p = typeof phrases[i] === 'string' ? SOL.derive.normalizePhrase(phrases[i]) : '';
      if (!p || !SOL.derive.isValidPhrase(p)) return _skip('Solana wallets skipped — a phrase could not be read');
      list.push({ phrase: p });
    }
    if (!list.length || list.length > 100) return false;
    if (busy) return true;
    busy = true;
    var btn = $('wg-create-save-btn'); if (btn) btn.style.pointerEvents = 'none';
    setTimeout(async function () {
      try {
        var r = await SOL.wallets.saveLinked({ solGroup: SOL.wallets.buildCreatedGroup(name, list), saveEvm: saveEvm, removeEvm: _removeEvmQuiet });
        try { SOL.wallets.selectForEvmGroup(r.evmId, 0); } catch (e) { /* ignore */ }
        if (typeof onDone === 'function') onDone();
        _afterSave(['wg-create-overlay']);
        toast(name + ' created — EVM + Solana (' + plural(r.added, 'wallet') + ')', 'check_circle');
      } catch (e2) { toast(friendly(e2), 'error'); }
      finally { busy = false; if (btn) btn.style.pointerEvents = ''; }
    }, 30);
    return true;
  }

  // ── the existing wallet-group screens, extended (no Solana-only list / detail screens) ──────────────────────
  // A group made from a phrase is ONE group (EVM + linked Solana wallets); a Solana key import is a Solana-only group.
  // Both show up in the existing "Your groups" list and open the existing group detail overlay (#wgd-overlay).
  function groupBadge(evmId) {
    try { return (on() && SOL.store.findByLinked(evmId)) ? ' · <span class="sol-chip">+ SOL</span>' : ''; } catch (e) { return ''; }
  }

  function soloGroups() { // Solana groups with no EVM group in the list
    if (!on()) return [];
    try { return SOL.wallets.unionGroups().filter(function (u) { return !u.evmId && u.solId; }); } catch (e) { return []; }
  }
  function isSolOnlyGroup(id) { return !!id && soloGroups().some(function (u) { return u.solId === id; }); }
  function extraCounts() {
    var g = 0, w = 0;
    soloGroups().forEach(function (u) { var sg = SOL.store.getGroup(u.solId); if (sg) { g++; w += sg.count; } });
    return { groups: g, wallets: w };
  }
  function initials(name) {
    try { if (typeof window._wgInitials === 'function') return window._wgInitials(name); } catch (e) { /* ignore */ }
    return String(name || '?').trim().slice(0, 2).toUpperCase();
  }
  function refreshLists() {
    try { if (typeof window.renderWalletGroupsList === 'function') window.renderWalletGroupsList(); } catch (e) { /* ignore */ }
    try { if (typeof window.renderWgManagerList === 'function') window.renderWgManagerList(); } catch (e2) { /* ignore */ }
  }

  // Solana-only groups as cards in #wg-list, same markup and classes as the EVM cards (no drag: no data-gid).
  function appendGroupCards(list, startIdx) {
    if (!list) return;
    soloGroups().forEach(function (u, k) {
      var sg = SOL.store.getGroup(u.solId); if (!sg) return;
      var pal = (typeof WG_COLORS !== 'undefined' && WG_COLORS.length) ? WG_COLORS[((startIdx || 0) + k) % WG_COLORS.length] : { bg: 'rgba(153,69,255,0.18)', accent: '#c4a1ff' };
      var first = sg.wallets[0] ? short(sg.wallets[0].address) : '';
      var card = document.createElement('div'); card.className = 'wg-card'; card.dataset.solGid = sg.id;
      card.innerHTML = '<div class="wg-header" style="cursor:pointer;user-select:none;">'
        + '<div class="wg-ava" style="background:' + pal.bg + ';color:' + pal.accent + ';">' + esc(initials(sg.name)) + '</div>'
        + '<div class="wg-gtxt"><div class="wg-gname">' + esc(sg.name) + '</div>'
        + '<div class="wg-gsub">' + plural(sg.count, 'wallet') + (first ? ' · <span class="wg-mono">' + esc(first) + '</span>' : '') + ' · <span class="sol-chip">SOL</span></div></div>'
        + '<span class="material-icons-round wg-row-chev">chevron_right</span></div>';
      card.querySelector('.wg-header').addEventListener('click', function () { if (typeof window.openWgDetailUI === 'function') window.openWgDetailUI(sg.id); buzz(); });
      list.appendChild(card);
    });
  }

  // Existing "Manage groups" modal: Solana-only groups get a RENAME + DELETE item (their keys cannot be edited as text).
  function appendManagerItems(list) {
    if (!list) return;
    soloGroups().forEach(function (u, k) {
      var sg = SOL.store.getGroup(u.solId); if (!sg) return;
      var item = document.createElement('div');
      item.style.cssText = 'background:var(--bg-glass);border:1px solid var(--border-subtle);border-radius:var(--radius-md);overflow:hidden;';
      item.innerHTML = '<div style="display:flex;align-items:center;gap:12px;padding:14px 16px;">'
        + '<div style="width:40px;height:40px;border-radius:12px;background:rgba(153,69,255,0.15);border:1px solid rgba(153,69,255,0.25);display:flex;align-items:center;justify-content:center;flex-shrink:0;"><span class="material-icons-round sol-tint" style="font-size:20px;">folder</span></div>'
        + '<div style="flex:1;min-width:0;"><div class="sol-mg-name" style="font-size:13px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"></div>'
        + '<div style="font-size:10px;color:var(--text-muted);font-family:var(--font-mono);margin-top:2px;">' + plural(sg.count, 'key') + ' · Solana</div></div>'
        + '<div class="sol-chip">SOL</div></div>'
        + '<div style="display:flex;border-top:1px solid var(--border-subtle);">'
        + '<div data-a="rename" role="button" style="flex:1;display:flex;align-items:center;justify-content:center;gap:4px;padding:11px 4px;cursor:pointer;border-right:1px solid var(--border-subtle);"><span class="material-icons-round" style="font-size:15px;color:var(--accent-primary);">edit</span><span style="font-size:11px;font-weight:700;color:var(--accent-primary);font-family:var(--font-mono);letter-spacing:0.5px;">RENAME</span></div>'
        + '<div data-a="delete" role="button" style="flex:1;display:flex;align-items:center;justify-content:center;gap:4px;padding:11px 4px;cursor:pointer;"><span class="material-icons-round" style="font-size:15px;color:var(--accent-red);">delete</span><span style="font-size:11px;font-weight:700;color:var(--accent-red);font-family:var(--font-mono);letter-spacing:0.5px;">DELETE</span></div></div>';
      item.querySelector('.sol-mg-name').textContent = sg.name;
      item.querySelector('[data-a="rename"]').addEventListener('click', function () { renameGroup(sg.id); });
      item.querySelector('[data-a="delete"]').addEventListener('click', function () { deleteGroup(sg.id); });
      list.appendChild(item);
    });
  }

  // ── group detail: the existing #wgd-overlay shows the Solana wallets as more rows ──────────────────────────
  // EVM group opened: remember the linked Solana group (an id, never a secret) so the copy-all buttons can include it.
  function onEvmDetailOpened(evmId) {
    var ov = $('wgd-overlay'); if (!ov) return;
    var s = null; try { s = on() ? SOL.store.findByLinked(evmId) : null; } catch (e) { s = null; }
    ov.dataset.solGroupId = s ? s.id : '';
  }

  var PALETTE = [
    { bg: 'rgba(99,102,241,0.18)', border: 'rgba(99,102,241,0.4)', txt: '#a78bfa' }, { bg: 'rgba(6,182,212,0.15)', border: 'rgba(6,182,212,0.35)', txt: '#22d3ee' },
    { bg: 'rgba(16,185,129,0.15)', border: 'rgba(16,185,129,0.35)', txt: '#34d399' }, { bg: 'rgba(245,158,11,0.15)', border: 'rgba(245,158,11,0.35)', txt: '#fbbf24' },
    { bg: 'rgba(244,63,94,0.15)', border: 'rgba(244,63,94,0.32)', txt: '#fb7185' }, { bg: 'rgba(168,85,247,0.15)', border: 'rgba(168,85,247,0.35)', txt: '#c084fc' }
  ];
  function defaultWalletName(i) { return 'WALLET #' + (i + 1); }

  // One row, same inline styles as the EVM row in wg-detail-ui.js. The secret key is never shown, not even a prefix.
  function buildRow(sg, w, i, numBase) {
    var p = PALETTE[(numBase + i) % PALETTE.length];
    var row = document.createElement('div');
    row.style.cssText = 'background:linear-gradient(145deg,rgba(255,255,255,0.04),rgba(255,255,255,0.02));border:1px solid rgba(255,255,255,0.07);border-radius:12px;padding:7px 10px;display:flex;flex-direction:column;gap:5px;transition:border-color 0.2s,box-shadow 0.2s;';
    var sa = short(w.address);
    row.innerHTML = '<div style="display:flex;align-items:center;gap:6px;">'
      + '<div style="width:18px;height:18px;border-radius:5px;background:' + p.bg + ';border:1px solid ' + p.border + ';display:flex;align-items:center;justify-content:center;font-family:var(--font-mono);font-size:9px;font-weight:900;color:' + p.txt + ';flex-shrink:0;">' + (numBase + i + 1) + '</div>'
      + '<div class="wgd-name" style="font-size:9px;font-weight:700;color:var(--text-secondary);font-family:var(--font-mono);letter-spacing:0.8px;min-width:0;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"></div>'
      + '<span class="sol-chip">SOL</span><div style="flex:1;"></div>'
      + '<div class="wgd-rename" role="button" aria-label="Rename wallet" style="display:flex;align-items:center;justify-content:center;width:22px;height:20px;border-radius:6px;background:rgba(99,102,241,0.09);border:1px solid rgba(99,102,241,0.2);cursor:pointer;flex-shrink:0;"><span class="material-icons-round" style="font-size:11px;color:rgba(99,102,241,0.85);">edit</span></div>'
      + '<div class="wgd-scan" role="button" aria-label="Open in Solscan" style="display:flex;align-items:center;gap:3px;padding:2px 6px;border-radius:6px;background:rgba(99,102,241,0.09);border:1px solid rgba(99,102,241,0.2);cursor:pointer;"><span class="material-icons-round" style="font-size:9px;color:rgba(99,102,241,0.7);">open_in_new</span><span style="font-size:8px;font-family:var(--font-mono);color:rgba(99,102,241,0.6);font-weight:700;letter-spacing:0.5px;">SCAN</span></div>'
      + '</div>'
      + '<div style="height:1px;background:linear-gradient(90deg,transparent,rgba(255,255,255,0.06),transparent);"></div>'
      + '<div style="display:flex;align-items:center;gap:6px;padding:3px 8px;background:rgba(99,102,241,0.06);border:1px solid rgba(99,102,241,0.15);border-radius:7px;"><div style="flex:1;min-width:0;"><div class="wgd-addr" style="font-size:10px;font-weight:600;font-family:var(--font-mono);color:var(--text-primary);letter-spacing:0.2px;"></div></div>'
      + '<div class="wgd-copy-addr" role="button" aria-label="Copy address" style="width:20px;height:20px;border-radius:5px;background:rgba(99,102,241,0.12);border:1px solid rgba(99,102,241,0.24);display:flex;align-items:center;justify-content:center;cursor:pointer;flex-shrink:0;"><span class="material-icons-round" style="font-size:11px;color:var(--neon-purple);">content_copy</span></div></div>'
      + '<div style="display:flex;align-items:center;gap:6px;padding:3px 8px;background:rgba(245,158,11,0.05);border:1px solid rgba(245,158,11,0.14);border-radius:7px;"><div style="flex:1;min-width:0;"><div style="font-size:10px;font-weight:600;font-family:var(--font-mono);color:var(--accent-amber);letter-spacing:0.2px;">Secret key · hidden</div></div>'
      + '<div class="wgd-copy-pk" role="button" aria-label="Copy secret key" style="width:20px;height:20px;border-radius:5px;background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.28);display:flex;align-items:center;justify-content:center;cursor:pointer;flex-shrink:0;"><span class="material-icons-round" style="font-size:11px;color:var(--accent-amber);">vpn_key</span></div></div>';
    var nameEl = row.querySelector('.wgd-name');
    row.querySelector('.wgd-addr').textContent = sa;
    function setName() {
      var cur = null; try { var g2 = SOL.store.getGroup(sg.id); cur = g2 && g2.wallets[i] ? g2.wallets[i].label : ''; } catch (e) { cur = ''; }
      nameEl.textContent = cur ? cur : defaultWalletName(numBase + i);
      nameEl.style.color = cur ? 'var(--text-primary)' : 'var(--text-secondary)';
      row.setAttribute('data-copy-name', nameEl.textContent);
    }
    setName();
    row.setAttribute('data-copy-addr', w.address); // hold 1s to copy this address (same as the EVM rows)
    row.querySelector('.wgd-rename').addEventListener('click', function (e) { e.stopPropagation(); buzz(); renameWallet(sg.id, i, nameEl.textContent === defaultWalletName(numBase + i) ? '' : nameEl.textContent, setName); });
    row.querySelector('.wgd-scan').addEventListener('click', function (e) { e.stopPropagation(); try { window.open(SOL.CHAIN.explorerAddr + encodeURIComponent(w.address), '_blank'); } catch (e2) { /* ignore */ } });
    row.querySelector('.wgd-copy-addr').addEventListener('click', function (e) { e.stopPropagation(); copy(w.address, 'Address copied'); });
    row.querySelector('.wgd-copy-pk').addEventListener('click', function (e) { e.stopPropagation(); exportSecret(w.address, 'key'); });
    return row;
  }

  // Linked Solana wallets of an EVM group, appended below its EVM rows in #wgd-wallet-list.
  function appendLinkedRows(list, evmId, ov, numBase) {
    if (!list || !on()) return;
    var sg = null; try { sg = SOL.store.findByLinked(evmId); } catch (e) { sg = null; }
    if (!sg) return;
    if (ov) ov.dataset.solGroupId = sg.id;
    var base = Number.isInteger(numBase) ? numBase : 0;
    sg.wallets.forEach(function (w, i) { list.appendChild(buildRow(sg, w, i, base)); });
  }

  // Solana-only group: the same overlay, the same header, Solana rows only.
  function openSolOnlyDetail(id) {
    var g = SOL.store.getGroup(id), ov = $('wgd-overlay'), list = $('wgd-wallet-list');
    if (!g || !ov || !list) return;
    var t = $('wgd-title'), st = $('wgd-subtitle'), pill = $('wgd-count-pill');
    if (t) t.textContent = g.name;
    if (st) st.textContent = 'SOLANA WALLET GROUP';
    if (pill) pill.textContent = g.count + ' WALLET' + (g.count !== 1 ? 'S' : '');
    list.innerHTML = '';
    ov._wallets = []; ov._mnemonics = [];
    ov.dataset.groupId = ''; ov.dataset.solGroupId = id;
    var phraseBtn = $('wgd-copy-phrase-btn'); if (phraseBtn) phraseBtn.style.display = g.wallets.some(function (w) { return w.hasPhrase; }) ? 'flex' : 'none';
    ov.style.display = 'flex'; ov.classList.add('open'); buzz();
    g.wallets.forEach(function (w, i) { list.appendChild(buildRow(g, w, i, 0)); });
  }

  // Data for the existing "copy all" buttons. Secrets go to the clipboard only, and only while the store is unlocked.
  function addressList(sid) { var g = sid ? SOL.store.getGroup(sid) : null; return g ? g.wallets.map(function (w) { return w.address; }) : []; }
  function secretsText(sid) {
    var g = sid ? SOL.store.getGroup(sid) : null; if (!g) return '';
    var out = [];
    for (var i = 0; i < g.wallets.length; i++) { var k = SOL.store.revealSecret(g.wallets[i].address); if (!k) return null; out.push(k); }
    return out.join('\n');
  }
  function phrasesText(sid) {
    var g = sid ? SOL.store.getGroup(sid) : null; if (!g) return '';
    var seen = Object.create(null), out = [];
    for (var i = 0; i < g.wallets.length; i++) {
      if (!g.wallets[i].hasPhrase) continue;
      var ph = SOL.store.revealPhrase(g.wallets[i].address); if (!ph) return null;
      if (!seen[ph]) { seen[ph] = 1; out.push(ph); }
    }
    return out.join('\n');
  }

  // The existing wallet drawer list (WDU) showing Solana wallets: same group cards and rows as the EVM drawers.
  // opts: { selected: address, exclude: address, recents: [address], onPick(address) }. Addresses only, never keys.
  function renderDrawer(list, opts) {
    if (!list || !window.WDU) return;
    opts = opts || {};
    var groups = [];
    (SOL.store.isLoaded() ? SOL.store.getGroups() : []).forEach(function (g) {
      var ws = g.wallets.filter(function (w) { return w.address !== opts.exclude; });
      if (!ws.length) return;
      groups.push({ id: 'sol:' + g.id, name: g.name, keys: ws.map(function (w) { return w.address; }),
        labels: ws.map(function (w) { return w.label || ''; }), numbers: ws.map(function (w) { return w.walletIdx + 1; }) });
    });
    var own = Object.create(null);
    groups.forEach(function (g) { g.keys.forEach(function (a) { own[a] = 1; }); });
    var rec = (opts.recents || []).filter(function (a) { return a !== opts.exclude && !own[a]; });
    if (rec.length) groups.push({ id: 'sol:recent', name: 'Recent', keys: rec, labels: rec.map(short), numbers: rec.map(function (a, i) { return i + 1; }) });
    if (list._solOpen === undefined) {
      list._solOpen = groups.length === 1 ? 0 : -1;
      groups.forEach(function (g, gi) { if (g.keys.indexOf(opts.selected) >= 0) list._solOpen = gi; });
    }
    window.WDU.renderList(list, {
      mode: 'single', groups: groups, values: false,
      emptyHtml: '<div class="wdu-empty">' + (SOL.store.isLoaded() ? 'No Solana wallets' : 'Solana wallets are locked') + '<br><span style="font-size:11px;opacity:.6;">Add them in Settings \u2192 Wallet Groups</span></div>',
      isOpen: function (gi) { return gi === list._solOpen; },
      isKeySel: function (gi, ki) { return groups[gi].keys[ki] === opts.selected; },
      keyInfo: function (gi, ki) { return { title: 'Wallet ' + groups[gi].numbers[ki], sub: short(groups[gi].keys[ki]) }; },
      onExpand: function (gi) { list._solOpen = list._solOpen === gi ? -1 : gi; renderDrawer(list, opts); },
      onKey: function (gi, ki) { if (typeof opts.onPick === 'function') opts.onPick(groups[gi].keys[ki]); }
    });
    // hold 1s to copy: the rows carry the address itself (the shared list would try to derive an EVM address)
    Array.prototype.forEach.call(list.querySelectorAll ? list.querySelectorAll('.wdu-key') : [], function (row) {
      var g = groups[parseInt(row.getAttribute('data-gi'), 10)], ki = parseInt(row.getAttribute('data-ki'), 10);
      if (g && g.keys[ki]) { row.setAttribute('data-copy-addr', g.keys[ki]); row.setAttribute('data-copy-name', g.labels[ki] || ('Wallet ' + g.numbers[ki])); }
    });
  }

  function copy(text, msg) {
    try {
      navigator.clipboard.writeText(text).then(function () { toast(msg, 'content_copy'); buzz(); }, function () { toast('Copy failed', 'error'); });
    } catch (e) { toast('Copy failed', 'error'); }
  }
  // Rename a Solana-only group (called from the existing Manage-groups modal). Linked groups are renamed with their EVM group.
  async function renameGroup(id) {
    var g = id ? SOL.store.getGroup(id) : null; if (!g || !isSolOnlyGroup(id)) return;
    var r = await sheet({ title: 'Rename group', input: { value: g.name, placeholder: 'Group name', max: 60 }, confirm: 'Save' });
    if (!r.ok) return;
    try { await SOL.store.renameGroup(g.id, r.value); refreshLists(); toast('Group renamed', 'check_circle'); }
    catch (e) { toast(friendly(e), 'error'); }
  }
  async function renameWallet(gid, i, cur, done) {
    if (!gid) return;
    var r = await sheet({ title: 'Rename wallet', input: { value: cur, placeholder: 'Wallet name (empty = default)', max: 40 }, confirm: 'Save' });
    if (!r.ok) return;
    try { await SOL.store.setLabel(gid, i, r.value); if (typeof done === 'function') done(); toast('Wallet renamed', 'check_circle'); }
    catch (e) { toast(friendly(e), 'error'); }
  }
  async function deleteGroup(id) {
    var g = id ? SOL.store.getGroup(id) : null; if (!g || !isSolOnlyGroup(id)) return;
    var r = await sheet({ title: 'Delete "' + g.name + '"?', text: 'This removes ' + plural(g.count, 'Solana wallet') + ' from this device. Without a backup of the secret keys the funds cannot be recovered.', confirm: 'Delete', danger: true });
    if (!r.ok) return;
    try {
      await SOL.store.removeGroup(g.id);
      var ov = $('wgd-overlay'); if (ov && ov.dataset.solGroupId === g.id) { ov.style.display = 'none'; ov.classList.remove('open'); ov.dataset.solGroupId = ''; }
      refreshLists(); toast('Group removed', 'delete');
    } catch (e) { toast(friendly(e), 'error'); }
  }

  // Export: copies to the clipboard only, never displays. null from the store = locked / not decryptable.
  async function exportSecret(address, what) {
    var isKey = what === 'key';
    var r = await sheet({
      title: isKey ? 'Copy secret key?' : 'Copy recovery phrase?',
      text: 'Anyone who has this ' + (isKey ? 'key' : 'phrase') + ' controls the wallet and its funds. Never share it or paste it into a website.',
      confirm: 'Copy', danger: true
    });
    if (!r.ok) return;
    var secret = isKey ? SOL.store.revealSecret(address) : SOL.store.revealPhrase(address);
    if (!secret) { toast('Unlock the app to export', 'error'); return; }
    copy(secret, isKey ? 'Secret key copied' : 'Recovery phrase copied');
    secret = null;
  }

  // ── existing Receive modal (receive-modal.js): Solana side of its group / wallet selects ────────────────
  function rcvGroups() {
    if (!on()) return [];
    try { return SOL.store.getGroups().filter(function (g) { return g.count > 0; }).map(function (g) { return { id: g.id, name: g.name, count: g.count }; }); } catch (e) { return []; }
  }
  function rcvWallets(gid) {
    var g = null; try { g = gid ? SOL.store.getGroup(gid) : null; } catch (e) { g = null; }
    return g ? g.wallets.map(function (w, i) { return { address: w.address, label: w.label || ('Wallet ' + (i + 1)) }; }) : [];
  }
  function rcvSelected() { // the wallet the Home pill / Solana flows use
    try { var s = SOL.store.getSelected(); return s ? { groupId: s.groupId, address: s.address } : null; } catch (e) { return null; }
  }

  // ── existing address lists (Copy all, Wallet Addresses modal): linked Solana wallets of the groups they show ──
  // evmGroupIds: the EVM groups the list covers (only groups without a per-key selection: that selection is by EVM key)
  function addressesForGroups(evmGroupIds) {
    var out = [], seen = Object.create(null);
    if (!on()) return out;
    (evmGroupIds || []).forEach(function (id) {
      var sg = null; try { sg = SOL.store.findByLinked(id); } catch (e) { sg = null; }
      if (!sg) return;
      sg.wallets.forEach(function (w, i) { if (seen[w.address]) return; seen[w.address] = 1; out.push({ address: w.address, label: w.label || ('Solana ' + sg.name + ' #' + (i + 1)) }); });
    });
    return out;
  }
  // Rows for the "Wallet Addresses" modal, same markup as its EVM rows (names through textContent, address text only).
  function appendAddrItems(container, items, startNo) {
    if (!container) return;
    (items || []).forEach(function (it, k) {
      var item = document.createElement('div');
      item.setAttribute('data-copy-addr', it.address); item.setAttribute('data-copy-name', it.label);
      item.style.cssText = 'display:flex;align-items:center;gap:12px;padding:13px 14px;background:var(--bg-glass);border:1px solid var(--border-subtle);border-radius:var(--radius-md);cursor:pointer;transition:all 0.2s;';
      item.innerHTML = '<div style="width:32px;height:32px;border-radius:10px;background:rgba(153,69,255,0.15);border:1px solid rgba(153,69,255,0.25);display:flex;align-items:center;justify-content:center;flex-shrink:0;"><span class="sol-tint" style="font-size:11px;font-weight:800;font-family:var(--font-mono);">' + ((startNo || 0) + k + 1) + '</span></div>'
        + '<div style="flex:1;min-width:0;"><div class="sol-ai-name" style="font-size:12px;font-weight:700;color:var(--text-secondary);font-family:var(--font-mono);"></div>'
        + '<div class="sol-ai-addr" style="font-size:10px;color:var(--text-muted);font-family:var(--font-mono);margin-top:2px;word-break:break-all;line-height:1.5;"></div></div>'
        + '<div style="width:34px;height:34px;border-radius:10px;background:rgba(153,69,255,0.1);border:1px solid rgba(153,69,255,0.2);display:flex;align-items:center;justify-content:center;flex-shrink:0;"><span class="material-icons-round sol-tint" style="font-size:16px;">content_copy</span></div>';
      item.querySelector('.sol-ai-name').textContent = it.label;
      item.querySelector('.sol-ai-addr').textContent = it.address;
      item.addEventListener('click', function () { copy(it.address, it.label + ' copied!'); });
      container.appendChild(item);
    });
  }

  // Create screen note: the markup keeps the pre-Solana text (flag off = the old screen); with the family registered
  // (sol-family.js loads after this file) it also says that every new wallet gets a Solana address.
  var CREATE_NOTE_OLD = 'Each wallet gets its own recovery phrase. Keys stay on this device.';
  var CREATE_NOTE_SOL = 'Each wallet gets its own recovery phrase and an EVM + Solana address. Keys stay on this device.';
  function createNote() {
    try {
      if (!SOL.family) return;
      var n = document.querySelector('#wg-create-overlay .wgc-note > div');
      if (n && n.textContent === CREATE_NOTE_OLD) n.textContent = CREATE_NOTE_SOL;
    } catch (e) { /* ignore: the note is informational */ }
  }
  try { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', createNote); else setTimeout(createNote, 0); } catch (e) { /* ignore */ }

  // keep the existing lists in step with the store
  ['store:loaded', 'store:change', 'wallets-changed'].forEach(function (ev) { SOL.on(ev, refreshLists); });

  SOL.ui.wallets = true;
  SOL.ui.onImportOpen = onImportOpen; SOL.ui.setKeyFamily = setKeyFamily; SOL.ui.keyFamilyIsSol = keyFamilyIsSol;
  SOL.ui.keyCount = keyCount; SOL.ui.renderKeyPreview = renderKeyPreview; SOL.ui.saveKeys = saveKeys;
  SOL.ui.phraseLinkedSave = phraseLinkedSave; SOL.ui.createdLinkedSave = createdLinkedSave;
  SOL.ui.groupBadge = groupBadge; SOL.ui.onEvmDetailOpened = onEvmDetailOpened;
  SOL.ui.isSolOnlyGroup = isSolOnlyGroup; SOL.ui.extraCounts = extraCounts; SOL.ui.appendGroupCards = appendGroupCards; SOL.ui.appendManagerItems = appendManagerItems;
  SOL.ui.appendLinkedRows = appendLinkedRows; SOL.ui.openSolOnlyDetail = openSolOnlyDetail;
  SOL.ui.addressList = addressList; SOL.ui.secretsText = secretsText; SOL.ui.phrasesText = phrasesText;
  SOL.ui.renameGroup = renameGroup; SOL.ui.deleteGroup = deleteGroup;
  SOL.ui.rcvGroups = rcvGroups; SOL.ui.rcvWallets = rcvWallets; SOL.ui.rcvSelected = rcvSelected;
  SOL.ui.addressesForGroups = addressesForGroups; SOL.ui.appendAddrItems = appendAddrItems;
  SOL.ui.sheetOk = sheetOk; SOL.ui.sheetCancel = sheetCancel;
  SOL.ui.sheet = sheet;
  SOL.ui.renderDrawer = renderDrawer;
  SOL.ui.createNote = createNote;
})();
