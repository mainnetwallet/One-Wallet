// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: WALLET SCREENS (KEY HANDLING — review carefully)
// DOM side of SOL.wallets (sol-wallets.js). It adds, next to the existing EVM import / create / group screens:
//   - a family selector on the key tab (rule 3: the user picks EVM or Solana for a key),
//   - a Solana path selector on the phrase tab (rule 2: a phrase always makes EVM + Solana wallets),
//   - linked saves (SOL.wallets.saveLinked) for phrase import and Create,
//   - a list / detail screen for Solana-only groups, a "+ SOL" chip and a Solana button for linked groups,
//   - Receive (QR of the bare address), copy, rename (group / wallet) and delete, export of secret key / phrase.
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
  var detailId = null;         // Solana group id shown in the detail screen
  var receiveAddr = '';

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
    refresh(); buzz();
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

  // ── lists: stats, Solana-only groups, chips ───────────────────────────────
  function groupBadge(evmId) {
    try { return (on() && SOL.store.findByLinked(evmId)) ? ' · <span class="sol-chip">+ SOL</span>' : ''; } catch (e) { return ''; }
  }

  function refresh() {
    try {
      var sec = $('sol-wg-section'), stats = $('sol-wg-stats');
      if (!sec || !stats) return;
      if (!on()) { sec.style.display = 'none'; stats.style.display = 'none'; return; }
      var c = SOL.store.counts();
      stats.style.display = c.groups ? 'grid' : 'none';
      var g = $('sol-stat-groups'), w = $('sol-stat-wallets'); if (g) g.textContent = String(c.groups); if (w) w.textContent = String(c.wallets);
      var only = SOL.wallets.unionGroups().filter(function (u) { return !u.evmId && u.solId; });
      sec.style.display = only.length ? 'flex' : 'none';
      var list = $('sol-wg-list'); if (!list) return;
      list.innerHTML = '';
      only.forEach(function (u) {
        var sg = SOL.store.getGroup(u.solId); if (!sg) return;
        var first = sg.wallets[0] ? short(sg.wallets[0].address) : '';
        var row = document.createElement('div'); row.className = 'wg-row sol-wg-row';
        row.innerHTML = '<div class="wg-row-ico" style="background:rgba(153,69,255,0.18);"><span style="color:#c4a1ff;font-weight:700;">◎</span></div>'
          + '<div class="wg-row-txt"><div class="wg-row-title">' + esc(sg.name) + '</div><div class="wg-row-sub">' + plural(sg.count, 'wallet') + (first ? ' · <span class="wg-mono">' + esc(first) + '</span>' : '') + '</div></div>'
          + '<span class="material-icons-round wg-row-chev">chevron_right</span>';
        row.addEventListener('click', function () { openDetail(sg.id); });
        list.appendChild(row);
      });
    } catch (e) { /* the list is cosmetic; never break the EVM screen */ }
  }

  // EVM group detail: show a button to the linked Solana wallets.
  function onEvmDetailOpened(evmId) {
    var b = $('wgd-sol-btn'); if (!b) return;
    var s = on() ? SOL.store.findByLinked(evmId) : null;
    b.style.display = s ? 'flex' : 'none';
    b.dataset.solId = s ? s.id : '';
    var sub = $('wgd-sol-sub'); if (sub && s) sub.textContent = plural(s.count, 'wallet');
  }
  function openLinkedDetail() { var b = $('wgd-sol-btn'); if (b && b.dataset.solId) openDetail(b.dataset.solId); }

  // ── Solana group detail ───────────────────────────────────────────────────
  function openDetail(id) {
    var g = SOL.store.getGroup(id); if (!g) return;
    detailId = id;
    $('sol-wgd-title').textContent = g.name;
    $('sol-wgd-sub').textContent = g.linkedGroupId ? 'SOLANA · LINKED TO EVM GROUP' : 'SOLANA WALLET GROUP';
    $('sol-wgd-count').textContent = plural(g.count, 'wallet').toUpperCase();
    // rename / delete a linked group from the wallet group list (it owns the name and the delete)
    $('sol-wgd-rename').style.display = g.linkedGroupId ? 'none' : 'flex';
    $('sol-wgd-delete').style.display = g.linkedGroupId ? 'none' : 'flex';
    $('sol-wgd-note').style.display = g.linkedGroupId ? 'block' : 'none';
    renderDetail();
    $('sol-wgd-overlay').classList.add('open'); buzz();
  }
  function closeDetail() { var o = $('sol-wgd-overlay'); if (o) o.classList.remove('open'); detailId = null; refresh(); }

  function renderDetail() {
    var g = detailId ? SOL.store.getGroup(detailId) : null, list = $('sol-wgd-list');
    if (!list) return;
    list.innerHTML = '';
    if (!g) return;
    g.wallets.forEach(function (w, i) {
      var row = document.createElement('div'); row.className = 'sol-w';
      var name = w.label || ('Wallet #' + (i + 1));
      row.innerHTML = '<div class="sol-w-top"><div class="sol-w-n">' + (i + 1) + '</div><div class="sol-w-name">' + esc(name) + '</div><div style="flex:1"></div>'
        + '<button type="button" class="sol-ib" data-a="rename" aria-label="Rename wallet"><span class="material-icons-round" aria-hidden="true">edit</span></button>'
        + '<button type="button" class="sol-ib" data-a="scan" aria-label="Open in Solscan"><span class="material-icons-round" aria-hidden="true">open_in_new</span></button></div>'
        + '<div class="sol-w-addr"><div class="wg-mono sol-w-a">' + esc(w.address) + '</div>'
        + '<button type="button" class="sol-ib" data-a="copy" aria-label="Copy address"><span class="material-icons-round" aria-hidden="true">content_copy</span></button>'
        + '<button type="button" class="sol-ib" data-a="qr" aria-label="Receive"><span class="material-icons-round" aria-hidden="true">qr_code_2</span></button></div>'
        + '<div class="sol-w-exp"><button type="button" class="sol-xb" data-a="key"><span class="material-icons-round" aria-hidden="true">vpn_key</span>Secret key</button>'
        + (w.hasPhrase ? '<button type="button" class="sol-xb" data-a="phrase"><span class="material-icons-round" aria-hidden="true">menu_book</span>Recovery phrase</button>' : '') + '</div>';
      row.addEventListener('click', function (ev) {
        var b = ev.target.closest ? ev.target.closest('[data-a]') : null; if (!b) return;
        ev.stopPropagation();
        var a = b.getAttribute('data-a');
        if (a === 'copy') copy(w.address, 'Address copied');
        else if (a === 'qr') openReceive(w.address, name);
        else if (a === 'scan') { try { window.open(SOL.CHAIN.explorerAddr + encodeURIComponent(w.address), '_blank'); } catch (e) { /* ignore */ } }
        else if (a === 'rename') renameWallet(i, w.label || '');
        else if (a === 'key') exportSecret(w.address, 'key');
        else if (a === 'phrase') exportSecret(w.address, 'phrase');
      });
      list.appendChild(row);
    });
  }

  function copy(text, msg) {
    try {
      navigator.clipboard.writeText(text).then(function () { toast(msg, 'content_copy'); buzz(); }, function () { toast('Copy failed', 'error'); });
    } catch (e) { toast('Copy failed', 'error'); }
  }
  function copyAll() {
    var g = detailId ? SOL.store.getGroup(detailId) : null; if (!g) return;
    copy(g.wallets.map(function (w) { return w.address; }).join('\n'), 'All addresses copied (' + g.count + ')');
  }

  async function renameGroup() {
    var g = detailId ? SOL.store.getGroup(detailId) : null; if (!g || g.linkedGroupId) return;
    var r = await sheet({ title: 'Rename group', input: { value: g.name, placeholder: 'Group name', max: 60 }, confirm: 'Save' });
    if (!r.ok) return;
    try { await SOL.store.renameGroup(g.id, r.value); $('sol-wgd-title').textContent = (SOL.store.getGroup(g.id) || g).name; refresh(); toast('Group renamed', 'check_circle'); }
    catch (e) { toast(friendly(e), 'error'); }
  }
  async function renameWallet(i, cur) {
    if (!detailId) return;
    var r = await sheet({ title: 'Rename wallet', input: { value: cur, placeholder: 'Wallet name (empty = default)', max: 40 }, confirm: 'Save' });
    if (!r.ok) return;
    try { await SOL.store.setLabel(detailId, i, r.value); renderDetail(); toast('Wallet renamed', 'check_circle'); }
    catch (e) { toast(friendly(e), 'error'); }
  }
  async function deleteGroup() {
    var g = detailId ? SOL.store.getGroup(detailId) : null; if (!g || g.linkedGroupId) return;
    var r = await sheet({ title: 'Delete "' + g.name + '"?', text: 'This removes ' + plural(g.count, 'Solana wallet') + ' from this device. Without a backup of the secret keys the funds cannot be recovered.', confirm: 'Delete', danger: true });
    if (!r.ok) return;
    try { await SOL.store.removeGroup(g.id); closeDetail(); refresh(); toast('Group removed', 'delete'); }
    catch (e) { toast(friendly(e), 'error'); }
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

  // ── Receive sheet (QR of the bare address) ────────────────────────────────
  function openReceive(address, name) {
    receiveAddr = address;
    $('sol-rcv-name').textContent = name || 'Solana wallet';
    $('sol-rcv-addr').textContent = address;
    var q = $('sol-rcv-qr'); q.innerHTML = '';
    try { new QRCode(q, { text: address, width: 200, height: 200, colorDark: '#000000', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M }); }
    catch (e) { q.textContent = 'QR unavailable'; }
    $('sol-receive-overlay').classList.add('open'); buzz();
  }
  function closeReceive() { var o = $('sol-receive-overlay'); if (o) o.classList.remove('open'); }
  function copyReceive() { if (receiveAddr) copy(receiveAddr, 'Address copied'); }

  // keep the lists in step with the store
  ['store:loaded', 'store:change', 'wallets-changed'].forEach(function (ev) {
    SOL.on(ev, function () { refresh(); if (detailId) { if (SOL.store.getGroup(detailId)) renderDetail(); else closeDetail(); } });
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', refresh); else setTimeout(refresh, 0);

  SOL.ui.wallets = true;
  SOL.ui.onImportOpen = onImportOpen; SOL.ui.setKeyFamily = setKeyFamily; SOL.ui.keyFamilyIsSol = keyFamilyIsSol;
  SOL.ui.keyCount = keyCount; SOL.ui.renderKeyPreview = renderKeyPreview; SOL.ui.saveKeys = saveKeys;
  SOL.ui.phraseLinkedSave = phraseLinkedSave; SOL.ui.createdLinkedSave = createdLinkedSave;
  SOL.ui.groupBadge = groupBadge; SOL.ui.refresh = refresh; SOL.ui.onEvmDetailOpened = onEvmDetailOpened; SOL.ui.openLinkedDetail = openLinkedDetail;
  SOL.ui.openDetail = openDetail; SOL.ui.closeDetail = closeDetail; SOL.ui.copyAll = copyAll;
  SOL.ui.renameGroup = renameGroup; SOL.ui.deleteGroup = deleteGroup;
  SOL.ui.openReceive = openReceive; SOL.ui.closeReceive = closeReceive; SOL.ui.copyReceive = copyReceive;
  SOL.ui.sheetOk = sheetOk; SOL.ui.sheetCancel = sheetCancel;
  SOL.ui.sheet = sheet;
})();
