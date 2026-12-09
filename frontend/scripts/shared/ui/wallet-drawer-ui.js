// Shared wallet drawer list: one UI for every wallet picker drawer.
//
//   mode 'single' - radio rows; a group only expands, one wallet can be picked.
//   mode 'multi'  - checkboxes; tick a group for all its wallets (tri-state), or
//                   expand it and tick any wallets individually.
//
// This is a view layer only. Callers keep their own selection state and storage and
// pass callbacks, so key handling stays exactly where it was.
//
//   WDU.renderList(container, {
//     mode:      'single' | 'multi',
//     groups:    [{ id, name, emoji, keys: [privateKey, ...], labels?: [..] }],
//     isOpen:    function (gi) -> bool            group is expanded
//     isKeySel:  function (gi, ki) -> bool        wallet is selected
//     onExpand:  function (gi)                    tap on a group row
//     onGroup:   function (gi)                    tap on a group checkbox (multi only)
//     onKey:     function (gi, ki)                tap on a wallet row
//     keyInfo:   function (gi, ki, pk) -> { title, sub }      optional
//     groupSub:  function (gi, selCount, total) -> string     optional
//     keyAction: { icon, label, onTap(gi, ki, el) }           optional extra button per wallet
//     hint:      string | false                   optional, false hides the hint row
//     topHtml:   string                           optional html shown above the hint row
//     emptyHtml: string                           optional
//     addrOf:    function (pk) -> address         optional, for families whose "keys" are not EVM private keys (long-press copy)
//     values:    false                            optional, hides the USD value of each group and wallet
//   });
//
// Every group card shows the USD value of all its wallets (right side, before the arrow) and every wallet row shows
// its own USD value (right side, before the radio / checkbox). The numbers come from WUV (wallet-usd-values.js).
(function (global) {
  'use strict';

  var HINTS = {
    single: 'Open a group, then tap one wallet.',
    multi: 'Tick a group for every wallet in it, or open it to pick some.'
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function colorFor(i) {
    var pal = (typeof WG_COLORS !== 'undefined' && WG_COLORS && WG_COLORS.length) ? WG_COLORS : null;
    return pal ? pal[i % pal.length]
      : { num: 'linear-gradient(135deg,#6366f1,#8b5cf6)', glow: 'rgba(99,102,241,0.12)', accent: '#818cf8' };
  }

  // Private key -> address. `new ethers.Wallet(...)` is an elliptic-curve multiplication (several ms on a phone) and every
  // drawer redraw asks for the address of every visible wallet, so results are kept in memory (never stored) and
  // a wallet is derived once per app run. Only successful lookups are kept, so a key fixed later is picked up.
  var _addrMemo = new Map();
  function addressOf(pk) {
    var raw = String(pk || '');
    var hit = _addrMemo.get(raw);
    if (hit) return hit;
    var out = '';
    try {
      var t = raw.trim();
      if (global.ethers && ethers.isAddress && ethers.isAddress(t)) out = ethers.getAddress(t);
      else out = new ethers.Wallet(t.indexOf('0x') === 0 ? t : '0x' + t).address;
    } catch (_) { out = ''; }
    if (out) _addrMemo.set(raw, out);
    return out;
  }

  function short(addr, head, tail) {
    if (!addr) return '—';
    return addr.slice(0, head || 6) + '…' + addr.slice(-(tail || 4));
  }

  // ── Wallet names ──
  // A wallet can have a custom name. It is stored on the group as `labels` (an array aligned with `keys`,
  // '' = no custom name, so the default "Wallet N" is shown). Every wallet row shows the custom name when set.
  function liveGroup(id) {
    try {
      if (id == null || typeof loadWalletGroups !== 'function') return null;
      var list = loadWalletGroups() || [];
      for (var i = 0; i < list.length; i++) { if (list[i] && list[i].id === id) return list[i]; }
    } catch (_) {}
    return null;
  }

  // The labels array to read for group `g`: its own when it has names, else the saved group's (g may be a stale copy).
  function labelsOf(g) {
    if (g && Array.isArray(g.labels) && g.labels.some(function (l) { return !!l; })) return g.labels;
    var lg = g ? liveGroup(g.id) : null;
    return (lg && Array.isArray(lg.labels)) ? lg.labels : [];
  }

  function labelFor(g, ki) {
    var l = labelsOf(g)[ki];
    return l ? String(l) : '';
  }

  // Default name of wallet `ki` when it has no custom name: "Wallet N", where N counts only the wallets
  // without a custom name (so after naming the first two, the next default one is "Wallet 1", not "Wallet 3").
  // `style` 'hash' gives "Wallet #N". For a named wallet this is the name it gets back after a reset.
  function defaultNumber(g, ki) {
    var arr = labelsOf(g);
    var n = 1;
    for (var j = 0; j < ki; j++) { if (!arr[j]) n++; }
    return n;
  }

  // For lists of bare private keys (Receive, address list, bot chips): looks each key up in the saved groups and
  // gives the same name the wallet has everywhere else. `fb` is the number used when the key is in no group.
  //   var kl = WDU.keyLabeler(); kl.label(pk, i + 1)  ->  "Wallet 41" (or the custom name);  kl.number(pk, i + 1)  ->  41
  function keyLabeler() {
    var map = {};
    function norm(k) { return String(k || '').trim().replace(/^0x/i, '').toLowerCase(); }
    try {
      (loadWalletGroups() || []).forEach(function (g) {
        var arr = Array.isArray(g.labels) ? g.labels : [];
        var unnamed = 0;
        (g.keys || []).forEach(function (k, ki) {
          var named = !!arr[ki];
          if (!named) unnamed++;
          var n = norm(k);
          if (n && !map[n]) map[n] = { name: named ? String(arr[ki]) : '', num: unnamed + (named ? 1 : 0) };
        });
      });
    } catch (_) {}
    return {
      label: function (pk, fb) { var f = map[norm(pk)]; return f ? (f.name || ('Wallet ' + f.num)) : ('Wallet ' + fb); },
      number: function (pk, fb) { var f = map[norm(pk)]; return f ? f.num : fb; }
    };
  }
  function defaultName(g, ki, style) {
    return 'Wallet ' + (style === 'hash' ? '#' : '') + defaultNumber(g, ki);
  }

  var _rn = null;
  var QUICK_NAMES = ['Main', 'Trading', 'Savings', 'Gas', 'Bot'];

  function el(id) { return document.getElementById(id); }

  function closeRename() {
    var ov = el('wdu-rename-overlay');
    if (ov) ov.classList.remove('open');
    var inp = el('wdu-rename-input');
    if (inp) inp.blur();
    _rn = null;
  }

  function updateCounter() {
    var inp = el('wdu-rename-input');
    var cnt = el('wdu-rename-count');
    var clr = el('wdu-rename-clear');
    if (cnt && inp) cnt.textContent = inp.value.length + '/24';
    if (clr && inp) clr.style.visibility = inp.value ? 'visible' : 'hidden';
  }

  function commitRename(forceName) {
    if (!_rn) return;
    var inp = el('wdu-rename-input');
    var raw = (typeof forceName === 'string') ? forceName : ((inp && inp.value) || '');
    var name = raw.replace(/\s+/g, ' ').trim().slice(0, 24);
    var st = _rn;
    var groups = (typeof loadWalletGroups === 'function') ? loadWalletGroups() : [];
    var g = null;
    for (var i = 0; i < groups.length; i++) { if (groups[i] && groups[i].id === st.gid) { g = groups[i]; break; } }
    if (!g) { closeRename(); return; }
    var n = (g.keys || []).length;
    var labels = Array.isArray(g.labels) ? g.labels.slice(0, n) : [];
    while (labels.length < n) labels.push('');
    labels[st.ki] = name;
    var any = labels.some(function (l) { return !!l; });
    if (any) g.labels = labels; else delete g.labels;
    if (typeof saveWalletGroups === 'function') saveWalletGroups(groups);
    ['renderWalletGroupsList', 'renderSwapGroupList', 'renderWgManagerList'].forEach(function (fn) {
      try { if (typeof window[fn] === 'function') window[fn](); } catch (_) {}
    });
    if (typeof showToast === 'function') showToast(name ? 'Renamed to: ' + name : 'Name reset', 'edit');
    if (typeof haptic === 'function') { try { haptic(); } catch (_) {} }
    closeRename();
    if (typeof st.done === 'function') st.done(name);
  }

  // Built once and appended to <body>: #app is a stacking context, so a dialog inside it would sit under the
  // body-level overlays (wallet group detail, drawers) instead of on top of them.
  function ensureRenameModal() {
    var ov = el('wdu-rename-overlay');
    if (ov) return ov;
    ov = document.createElement('div');
    ov.id = 'wdu-rename-overlay';
    ov.className = 'wdu-rn-ov';
    var chips = QUICK_NAMES.map(function (q) {
      return '<button type="button" class="wdu-rn-chip" data-q="' + q + '">' + q + '</button>';
    }).join('');
    ov.innerHTML = '<div class="wdu-rn-card" role="dialog" aria-modal="true" aria-label="Rename wallet">'
      + '<div class="wdu-rn-head">'
      + '<span class="wdu-rn-ico"><i class="material-icons-round">vpn_key</i></span>'
      + '<span class="wdu-rn-ht"><span class="wdu-rn-title">Rename wallet</span>'
      + '<span class="wdu-rn-sub" id="wdu-rename-sub"></span></span>'
      + '<span class="wdu-rn-x" id="wdu-rename-x" role="button" aria-label="Close"><i class="material-icons-round">close</i></span>'
      + '</div>'
      + '<div class="wdu-rn-body">'
      + '<div class="wdu-rn-lbl"><span>WALLET NAME</span><span id="wdu-rename-count">0/24</span></div>'
      + '<div class="wdu-rn-field">'
      + '<input type="text" id="wdu-rename-input" maxlength="24" placeholder="Wallet name" autocomplete="off" spellcheck="false" />'
      + '<span class="wdu-rn-clear" id="wdu-rename-clear" role="button" aria-label="Clear"><i class="material-icons-round">cancel</i></span>'
      + '</div>'
      + '<div class="wdu-rn-chips">' + chips + '</div>'
      + '<button type="button" class="wdu-rn-reset" id="wdu-rename-reset"><i class="material-icons-round">restart_alt</i><span id="wdu-rename-reset-t"></span></button>'
      + '<div class="wdu-rn-btns">'
      + '<button type="button" class="wdu-rn-cancel" id="wdu-rename-cancel">Cancel</button>'
      + '<button type="button" class="wdu-rn-save" id="wdu-rename-save">Save name</button>'
      + '</div></div></div>';
    document.body.appendChild(ov);
    var inp = el('wdu-rename-input');
    ov.addEventListener('click', function (e) { if (e.target === ov) closeRename(); });
    el('wdu-rename-x').addEventListener('click', closeRename);
    el('wdu-rename-cancel').addEventListener('click', closeRename);
    el('wdu-rename-save').addEventListener('click', function () { commitRename(); });
    el('wdu-rename-reset').addEventListener('click', function () { commitRename(''); });
    el('wdu-rename-clear').addEventListener('click', function () { inp.value = ''; updateCounter(); inp.focus(); });
    ov.querySelectorAll('.wdu-rn-chip').forEach(function (b) {
      b.addEventListener('click', function () { inp.value = b.getAttribute('data-q'); updateCounter(); inp.focus(); });
    });
    inp.addEventListener('input', updateCounter);
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); commitRename(); }
      else if (e.key === 'Escape') { closeRename(); }
    });
    return ov;
  }

  // Opens the rename dialog for wallet `ki` of group `gid`. An empty name goes back to "Wallet N".
  function renameWallet(gid, ki, done) {
    var g = liveGroup(gid);
    if (!g || !g.keys || ki < 0 || ki >= g.keys.length) return;
    var ov = ensureRenameModal();
    _rn = { gid: gid, ki: ki, done: done };
    var cur = (g.labels && g.labels[ki]) ? String(g.labels[ki]) : '';
    var gi = 0;
    try { gi = Math.max(0, loadWalletGroups().indexOf(g)); } catch (_) {}
    var clr = colorFor(gi);
    var card = ov.querySelector('.wdu-rn-card');
    card.style.setProperty('--wdu-bg', clr.bg);
    card.style.setProperty('--wdu-bd', clr.border);
    card.style.setProperty('--wdu-ac', clr.accent);
    var inp = el('wdu-rename-input');
    inp.value = cur;
    inp.placeholder = defaultName(g, ki);
    el('wdu-rename-sub').textContent = (g.name || 'Group') + ' \u00b7 ' + short(addressOf(g.keys[ki]), 6, 4);
    el('wdu-rename-reset').style.display = cur ? 'flex' : 'none';
    el('wdu-rename-reset-t').textContent = 'Reset to ' + defaultName(g, ki);
    updateCounter();
    ov.classList.add('open');
    setTimeout(function () { try { inp.focus(); inp.select(); } catch (_) {} }, 120);
  }

  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }

  function defaultEmpty() {
    return '<div class="wdu-empty"><span class="material-icons-round" style="font-size:34px;display:block;margin-bottom:8px;">folder_off</span>'
      + 'No wallet groups<br><span style="font-size:11px;opacity:.6;">Import in Settings first</span></div>';
  }

  // One USD cell: `cell` is { text, cls } from WUV. data-base keeps the base class so WUV can swap the state classes.
  function valueSpan(base, attr, cell) {
    return '<span class="' + base + (cell.cls ? ' ' + cell.cls : '') + '" data-base="' + base + '" ' + attr + '>' + esc(cell.text) + '</span>';
  }

  function checkbox(state, small) {
    var cls = (state === 1 ? ' on' : (state === 2 ? ' part' : '')) + (small ? ' wdu-sm' : '');
    var icon = state === 2 ? 'remove' : 'check';
    return '<span class="wdu-chk' + cls + '"><i class="material-icons-round">' + icon + '</i></span>';
  }

  function radio(on) {
    return '<span class="wdu-radio' + (on ? ' on' : '') + '"></span>';
  }

  function renderList(container, o) {
    if (!container || !o) return;
    var groups = o.groups || [];
    var multi = o.mode === 'multi';
    var prevScroll = container.scrollTop;

    container._wduOpts = o;
    if (!container._wduBound) {
      container._wduBound = true;
      container.addEventListener('click', onClick);
      // Remember how far each group's wallet list is scrolled, so a redraw or reopening the drawer keeps it.
      container._wduKeyScroll = {};
      container.addEventListener('scroll', function (e) {
        var t = e.target;
        if (t && t.classList && t.classList.contains('wdu-keys')) container._wduKeyScroll[t.getAttribute('data-gid')] = t.scrollTop;
      }, true);
    }

    if (!groups.length) {
      container.innerHTML = o.emptyHtml || defaultEmpty();
      return;
    }

    var html = o.topHtml || '';
    var hintText = o.hint === false ? '' : (typeof o.hint === 'string' ? o.hint : HINTS[multi ? 'multi' : 'single']);
    if (hintText) {
      html += '<div class="wdu-hint"><span class="wdu-chip">' + (multi ? 'Multi select' : 'Single select') + '</span>'
        + '<span>' + esc(hintText) + '</span></div>';
    }

    var wuv = (o.values !== false && global.WUV) ? global.WUV : null;

    groups.forEach(function (g, gi) {
      var keys = g.keys || [];
      var total = keys.length;
      var clr = colorFor(gi);
      var open = !!(o.isOpen && o.isOpen(gi));
      var gtoks = wuv ? wuv.tokensFor(g) : null;      // once per group, not once per wallet row (it reads localStorage)

      var selCount = 0;
      for (var k = 0; k < total; k++) { if (o.isKeySel && o.isKeySel(gi, k)) selCount++; }
      var state = selCount === 0 ? 0 : (selCount === total ? 1 : 2);

      var sub;
      if (o.groupSub) sub = o.groupSub(gi, selCount, total);
      else if (multi && selCount > 0) sub = selCount + ' of ' + total + ' selected';
      else sub = plural(total, 'wallet') + (!multi && selCount > 0 ? ' · active' : '');

      html += '<div class="wdu-group' + (selCount > 0 ? ' wdu-has-sel' : '') + (open ? ' wdu-open' : '') + '"'
        + ' style="--wdu-bg:' + clr.bg + ';--wdu-bd:' + clr.border + ';--wdu-ac:' + clr.accent + ';">'
        + '<div class="wdu-ghead" data-act="expand" data-gi="' + gi + '">'
        + '<span class="wdu-num">' + (g.emoji ? esc(g.emoji) : '<i class="material-icons-round">account_balance_wallet</i>') + '</span>'
        + '<span class="wdu-gtxt"><span class="wdu-gname">' + esc(g.name || ('Group ' + (gi + 1))) + '</span>'
        + '<span class="wdu-gsub">' + esc(sub) + '</span></span>'
        + (wuv ? valueSpan('wdu-gval', 'data-gv="' + gi + '"', wuv.groupCell(g, gtoks)) : '')
        + (multi ? '<span class="wdu-hit" data-act="group" data-gi="' + gi + '" role="checkbox" aria-label="Select all wallets in group">' + checkbox(state) + '</span>' : '')
        + '<span class="wdu-cv"><i class="material-icons-round wdu-chev">expand_more</i></span>'
        + '</div>';

      if (open) {
        html += '<div class="wdu-keys" data-gid="' + esc(g.id != null ? g.id : gi) + '">';
        for (var ki = 0; ki < total; ki++) {
          var pk = keys[ki];
          var sel = !!(o.isKeySel && o.isKeySel(gi, ki));
          var info = o.keyInfo ? o.keyInfo(gi, ki, pk) : null;
          if (!info) {
            info = {
              title: defaultName(g, ki),
              sub: short(addressOf(pk), 6, 4)
            };
          }
          var custom = labelFor(g, ki);
          if (custom) info.title = custom;
          html += '<div class="wdu-key' + (sel ? ' wdu-sel' : '') + '" data-act="key" data-copy="wdu" data-gi="' + gi + '" data-ki="' + ki + '">'
            + '<i class="material-icons-round wdu-kn">vpn_key</i>'
            + '<span class="wdu-ktxt"><span class="wdu-ktitle">' + esc(info.title) + '</span>'
            + '<span class="wdu-ksub">' + esc(info.sub) + '</span></span>'
            + (wuv ? valueSpan('wdu-kval', 'data-kv="' + gi + ':' + ki + '"', wuv.keyCell(g, pk, gtoks)) : '')
            + (o.keyAction ? '<span class="wdu-kx" data-act="keyx" data-gi="' + gi + '" data-ki="' + ki + '" aria-label="' + esc(o.keyAction.label || 'Action') + '"><i class="material-icons-round">' + esc(o.keyAction.icon) + '</i></span>' : '')
            + (multi ? checkbox(sel ? 1 : 0, true) : radio(sel))
            + '</div>';
        }
        html += '</div>';
      }
      html += '</div>';
    });

    container.innerHTML = html;
    container.scrollTop = prevScroll;
    restoreKeyScroll(container, multi, prevScroll);

    // Fill the USD cells (from what is known now) and refresh the balances in the background; the cells update themselves.
    if (wuv) {
      var openFirst = [];
      groups.forEach(function (g, gi) { if (o.isOpen && o.isOpen(gi)) openFirst.push(gi); });
      try { wuv.attach(container, openFirst); } catch (_) {}
    }
  }

  // After a redraw: put every open group's wallet list back where it was. A group never scrolled before shows its
  // selected wallet in the middle instead of the top of a long list (and, single select, the drawer list scrolls to it).
  function restoreKeyScroll(container, multi, prevScroll) {
    var mem = container._wduKeyScroll || {};
    var placed = container._wduPlaced || (container._wduPlaced = {});   // groups already centred once
    var boxes = container.querySelectorAll('.wdu-keys');
    var firstSel = null;
    for (var i = 0; i < boxes.length; i++) {
      var box = boxes[i], id = box.getAttribute('data-gid');
      if (Object.prototype.hasOwnProperty.call(mem, id)) { box.scrollTop = mem[id]; continue; }
      if (placed[id]) continue;
      var sel = box.querySelector('.wdu-sel');
      if (!sel) continue;
      placed[id] = true;
      scrollToKey(box, sel, true);
      if (!firstSel) firstSel = sel;
    }
    if (firstSel && !multi && !prevScroll) scrollToKey(container, firstSel, true);
  }

  function onClick(e) {
    var container = e.currentTarget;
    var o = container._wduOpts;
    var t = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!o || !t || !container.contains(t)) return;
    var gi = parseInt(t.getAttribute('data-gi'), 10);
    var ki = parseInt(t.getAttribute('data-ki'), 10);
    var act = t.getAttribute('data-act');
    if (typeof haptic === 'function') { try { haptic(); } catch (_) {} }
    if (act === 'expand' && o.onExpand) o.onExpand(gi);
    else if (act === 'group' && o.onGroup) o.onGroup(gi);
    else if (act === 'key' && o.onKey) o.onKey(gi, ki);
    else if (act === 'keyx' && o.keyAction && o.keyAction.onTap) {
      e.stopPropagation();
      o.keyAction.onTap(gi, ki, t);
    }
  }

  // Centres wallet row `el` in the scrolling `list`, scrolling only the scroll boxes inside it (the group's own
  // key list first, then `list`). Do not use el.scrollIntoView(): it also scrolls every overflow:hidden ancestor,
  // which pushed the whole drawer (header included) upwards.
  function scrollToKey(list, el, instant) {
    if (!list || !el) return;
    function centre(box, smooth) {
      if (instant) smooth = false;
      var br = box.getBoundingClientRect(), er = el.getBoundingClientRect();
      var top = Math.max(0, box.scrollTop + (er.top - br.top) - (box.clientHeight - er.height) / 2);
      if (smooth) { try { box.scrollTo({ top: top, behavior: 'smooth' }); return; } catch (_) {} }
      box.scrollTop = top;
    }
    var inner = el.parentNode;
    if (inner && inner !== list && list.contains(inner)) centre(inner, false);
    centre(list, true);
  }

  // Set helper for callers that keep expanded groups in a Set.
  function toggleInSet(set, v) {
    if (set.has(v)) set.delete(v); else set.add(v);
  }

  // Accordion variant: opening a group closes every other one, so only one group is expanded at a time.
  function toggleExclusive(set, v) {
    if (set.has(v)) { set.delete(v); return; }
    set.clear();
    set.add(v);
  }


  // ── Hold a wallet row for 1 second to copy its full address ──
  // One document-level handler for every wallet list in the app (works for rows rendered later too).
  //   - WDU rows carry data-copy="wdu": the address is worked out only when the hold completes.
  //   - any other row can opt in with data-copy-addr="0x…" (+ optional data-copy-name="Wallet 3").
  // The tap that ends a completed hold is swallowed, so holding never also selects / toggles the row.
  var HOLD_MS = 1000, HOLD_MOVE_TOL = 10;
  var HOLD_SEL = '[data-copy-addr],[data-copy="wdu"]';
  var _hold = null, _holdDone = false, _holdSuppressUntil = 0;

  function copyText(text) {
    try {
      if (global.OneAndroid && typeof global.OneAndroid.copyToClipboard === 'function') {
        global.OneAndroid.copyToClipboard(text);          // native clipboard, shows its own "Copied!" toast
        return 'native';
      }
    } catch (_) {}
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).catch(function () { legacyCopy(text); });
        return 'web';
      }
    } catch (_) {}
    legacyCopy(text);
    return 'web';
  }

  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
      document.body.appendChild(ta);
      ta.select(); document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (_) {}
  }

  // Copies a wallet address and confirms it. `name` is the wallet's display name (optional).
  function copyAddress(addr, name) {
    if (!addr) return false;
    var how = copyText(addr);
    if (how !== 'native' && typeof showToast === 'function') {
      try { showToast((name || 'Address') + ' copied', 'content_copy'); } catch (_) {}
    }
    if (typeof haptic === 'function') { try { haptic(); } catch (_) {} }
    return true;
  }

  // Finds { addr, name } for a held row.
  function holdInfo(el) {
    var direct = el.getAttribute('data-copy-addr');
    if (direct) return { addr: direct, name: el.getAttribute('data-copy-name') || '' };
    if (el.getAttribute('data-copy') !== 'wdu') return null;
    var gi = parseInt(el.getAttribute('data-gi'), 10);
    var ki = parseInt(el.getAttribute('data-ki'), 10);
    var host = el.parentNode, o = null;
    while (host && !(o = host._wduOpts)) host = host.parentNode;
    var g = o && o.groups ? o.groups[gi] : null;
    if (!g || !g.keys || !g.keys[ki]) return null;
    var t = el.querySelector('.wdu-ktitle');
    return { addr: (o && typeof o.addrOf === 'function') ? o.addrOf(g.keys[ki]) : addressOf(g.keys[ki]), name: t ? t.textContent : '' };
  }

  function holdPoint(e) { return (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]) || e; }

  function holdCancel() {
    if (!_hold) return;
    clearTimeout(_hold.timer);
    try { _hold.el.classList.remove('wdu-holding'); } catch (_) {}
    _hold = null;
  }

  function holdStart(e) {
    if (e.type === 'mousedown' && e.button !== 0) return;
    var el = e.target && e.target.closest ? e.target.closest(HOLD_SEL) : null;
    holdCancel();
    _holdDone = false;
    if (!el) return;
    var pt = holdPoint(e);
    el.classList.add('wdu-holding');
    _hold = { el: el, x: pt.clientX, y: pt.clientY, timer: setTimeout(function () {
      var done = _hold; _hold = null;
      if (!done) return;
      done.el.classList.remove('wdu-holding');
      var info = holdInfo(done.el);
      if (info && info.addr) { _holdDone = true; copyAddress(info.addr, info.name); }
    }, HOLD_MS) };
  }

  function holdMove(e) {
    if (!_hold) return;
    var pt = holdPoint(e);
    if (Math.abs(pt.clientX - _hold.x) > HOLD_MOVE_TOL || Math.abs(pt.clientY - _hold.y) > HOLD_MOVE_TOL) holdCancel();
  }

  function holdEnd() {
    holdCancel();
    if (_holdDone) { _holdDone = false; _holdSuppressUntil = Date.now() + 500; }
  }

  function initHold() {
    if (global._wduHoldInit) return;
    global._wduHoldInit = true;
    var d = document, passive = { passive: true, capture: true };
    d.addEventListener('touchstart', holdStart, passive);
    d.addEventListener('touchmove', holdMove, passive);
    d.addEventListener('touchend', holdEnd, true);
    d.addEventListener('touchcancel', function () { holdCancel(); _holdDone = false; }, true);
    d.addEventListener('scroll', holdCancel, true);
    // mouse fallback (desktop / emulator)
    d.addEventListener('mousedown', holdStart, true);
    d.addEventListener('mousemove', holdMove, true);
    d.addEventListener('mouseup', holdEnd, true);
    // the tap that ends a finished hold must not also select / toggle the row
    d.addEventListener('click', function (e) {
      if (Date.now() < _holdSuppressUntil && e.target && e.target.closest && e.target.closest(HOLD_SEL)) {
        e.stopPropagation(); e.preventDefault();
      }
    }, true);
    // no text-selection menu while holding
    d.addEventListener('contextmenu', function (e) {
      if (e.target && e.target.closest && e.target.closest(HOLD_SEL)) e.preventDefault();
    }, true);
  }
  initHold();

  global.WDU = {
    renderList: renderList,
    addressOf: addressOf,
    short: short,
    esc: esc,
    colorFor: colorFor,
    labelFor: labelFor,
    defaultName: defaultName,
    defaultNumber: defaultNumber,
    keyLabeler: keyLabeler,
    renameWallet: renameWallet,
    toggleInSet: toggleInSet,
    toggleExclusive: toggleExclusive,
    scrollToKey: scrollToKey,
    copyAddress: copyAddress
  };
})(window);
