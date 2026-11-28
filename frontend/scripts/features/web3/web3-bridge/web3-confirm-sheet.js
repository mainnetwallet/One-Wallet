'use strict';
// ════════════════════════════════════════════════════════════
// dApp confirmation sheet — content builder (design v4)
//
// Builds the static HTML of a confirmation (hero, site/network pill, details card, note, fee line) and the small
// helpers around it. The same markup is shown in two places:
//   • the native sheet of the in-app browser (a script-less WebView; Java adds the slide-to-confirm control and the
//     Reject button, and fills the site pill from the host it recorded itself), and
//   • the overlay inside the wallet page (fallback when the browser is not on screen; _w3sMountSlider below).
// Everything the site controls is escaped here. No script and no external file is needed to draw the markup: icons
// are inline SVG and fonts are system fonts, because the native WebView forbids scripts and network.
// ════════════════════════════════════════════════════════════

var _W3S_ICONS = {
  'arrow-up-right': '<path d="M17 7l-10 10"/><path d="M8 7l9 0l0 9"/>',
  'lock-open': '<path d="M5 11m0 2a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v6a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2z"/><path d="M12 16m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/><path d="M8 11v-5a4 4 0 0 1 8 0"/>',
  'code': '<path d="M7 8l-4 4l4 4"/><path d="M17 8l4 4l-4 4"/><path d="M14 4l-4 16"/>',
  'photo': '<path d="M15 8h.01"/><path d="M3 6a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v12a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3v-12z"/><path d="M3 16l5 -5c.928 -.893 2.072 -.893 3 0l5 5"/><path d="M14 14l1 -1c.928 -.893 2.072 -.893 3 0l3 3"/>',
  'signature': '<path d="M3 17c3.333 -3.333 5 -6 5 -8c0 -3 -1 -3 -2 -3s-2.032 1.085 -2 3c.034 2.048 1.658 4.877 2.5 6c1.5 2 2.5 2.5 3.5 1l2 -3c.333 2.667 1.333 4 3 4c.53 0 2.639 -2 3 -2c.517 0 1.517 .667 3 2"/>',
  'certificate': '<path d="M15 15m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"/><path d="M13 17.5v4.5l2 -1.5l2 1.5v-4.5"/><path d="M10 19h-5a2 2 0 0 1 -2 -2v-10c0 -1.1 .9 -2 2 -2h14a2 2 0 0 1 2 2v10a2 2 0 0 1 -1 1.73"/><path d="M6 9l12 0"/><path d="M6 12l3 0"/><path d="M6 15l2 0"/>',
  'alert-octagon': '<path d="M12.802 2.165l5.575 2.389c.48 .206 .863 .589 1.07 1.07l2.388 5.574c.22 .512 .22 1.092 0 1.604l-2.389 5.575c-.206 .48 -.589 .863 -1.07 1.07l-5.574 2.388c-.512 .22 -1.092 .22 -1.604 0l-5.575 -2.389a2.036 2.036 0 0 1 -1.07 -1.07l-2.388 -5.574a2.036 2.036 0 0 1 0 -1.604l2.389 -5.575c.206 -.48 .589 -.863 1.07 -1.07l5.574 -2.388a2.036 2.036 0 0 1 1.604 0z"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  'plug-connected': '<path d="M7 12l5 5l-1.5 1.5a3.536 3.536 0 1 1 -5 -5l1.5 -1.5z"/><path d="M17 12l-5 -5l1.5 -1.5a3.536 3.536 0 1 1 5 5l-1.5 1.5z"/><path d="M3 21l2.5 -2.5"/><path d="M18.5 5.5l2.5 -2.5"/><path d="M10 11l-2 2"/><path d="M13 14l-2 2"/>',
  'arrows-exchange': '<path d="M7 10h14l-4 -4"/><path d="M17 14h-14l4 4"/>',
  'plus': '<path d="M12 5l0 14"/><path d="M5 12l14 0"/>',
  'coin': '<path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"/><path d="M14.8 9a2 2 0 0 0 -1.8 -1h-2a2 2 0 1 0 0 4h2a2 2 0 1 1 0 4h-2a2 2 0 0 1 -1.8 -1"/><path d="M12 7v10"/>',
  'check': '<path d="M5 12l5 5l10 -10"/>',
  'x': '<path d="M18 6l-12 12"/><path d="M6 6l12 12"/>',
  'lock': '<path d="M5 13a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v6a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2v-6z"/><path d="M11 16a1 1 0 1 0 2 0a1 1 0 0 0 -2 0"/><path d="M8 11v-4a4 4 0 1 1 8 0v4"/>',
  'alert-triangle': '<path d="M12 9v4"/><path d="M10.363 3.591l-8.106 13.534a1.914 1.914 0 0 0 1.636 2.871h16.214a1.914 1.914 0 0 0 1.636 -2.87l-8.106 -13.536a1.914 1.914 0 0 0 -3.274 0z"/><path d="M12 16h.01"/>',
  'info-circle': '<path d="M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0"/><path d="M12 9h.01"/><path d="M11 12h1v4h1"/>',
  'gas-station': '<path d="M14 11h1a2 2 0 0 1 2 2v3a1.5 1.5 0 0 0 3 0v-7l-3 -3"/><path d="M4 20v-14a2 2 0 0 1 2 -2h6a2 2 0 0 1 2 2v14"/><path d="M3 20l12 0"/><path d="M18 7v1a1 1 0 0 0 1 1h1"/><path d="M4 11l10 0"/>',
  'chevrons-right': '<path d="M7 7l5 5l-5 5"/><path d="M13 7l5 5l-5 5"/>',
  'loader-2': '<path d="M12 3a9 9 0 1 0 9 9"/>'
};

// tone → [icon colour, icon tile tint, solid colour, text on solid colour]
var _W3S_TONES = {
  info:   ['#4c8dff', 'rgba(76,141,255,0.15)',  '#2563eb', '#ffffff'],
  ok:     ['#34d399', 'rgba(52,211,153,0.15)',  '#10b981', '#04261b'],
  warn:   ['#fbbf24', 'rgba(251,191,36,0.15)',  '#fbbf24', '#3b2a02'],
  danger: ['#f87171', 'rgba(248,113,113,0.15)', '#dc2626', '#ffffff']
};
// tone → [slider track, slider fill / thumb border, slider label]
var _W3S_SLIDER = {
  info:   ['#e3e3f9', '#5b5bf0', '#4a46c8'],
  ok:     ['#d6f3e7', '#10b981', '#0a7a56'],
  warn:   ['#fbeccb', '#d99a06', '#8a5a00'],
  danger: ['#fbdede', '#dc2626', '#b91c1c']
};
// Named colours a row may use (a row never carries a free-form colour value)
var _W3S_COLORS = { red: '#f87171', green: '#34d399', violet: '#a78bfa' };

// Every rule is scoped under .w3s, so this block is safe to place inside the wallet page too.
var _W3S_CSS =
  '<style>' +
  '.w3s{padding:0 0 4px;color:#eceef3;font-family:-apple-system,BlinkMacSystemFont,Roboto,"Segoe UI",sans-serif;' +
    'font-size:14px;line-height:1.3;word-break:break-word}' +
  '.w3s .m{color:#8d93a3}' +
  '.w3s .mo{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px}' +
  '.w3s svg{display:inline-block;vertical-align:middle;flex-shrink:0}' +
  '.w3s .hero{text-align:center;padding:6px 8px 14px}' +
  '.w3s .tile{width:60px;height:60px;border-radius:20px;display:flex;align-items:center;justify-content:center;margin:0 auto 12px}' +
  '.w3s .ttl{font-size:19px;font-weight:500;line-height:1.3}' +
  '.w3s .sub{font-size:13px;line-height:1.5;margin-top:4px}' +
  '.w3s .prow{display:flex;justify-content:center;margin:-2px 0 14px}' +
  '.w3s .pill{display:inline-flex;align-items:center;gap:6px;font-size:12px;padding:5px 12px;border-radius:20px;background:#181b21;max-width:100%}' +
  '.w3s .host{word-break:break-all}' +
  '.w3s .dot{width:7px;height:7px;border-radius:50%;background:#4c8dff;display:inline-block}' +
  '.w3s .cd{background:#181b21;border-radius:16px;padding:2px 14px}' +
  '.w3s .rw{display:flex;justify-content:space-between;align-items:flex-start;gap:14px;padding:11px 0;font-size:13px}' +
  '.w3s .rw+.rw{border-top:0.5px solid rgba(255,255,255,0.07)}' +
  '.w3s .rv{text-align:right;max-width:68%;word-break:break-all}' +
  '.w3s .tag{display:inline-block;margin-top:3px;font-size:11px;padding:1px 8px;border-radius:10px;background:rgba(255,255,255,0.07)}' +
  '.w3s .rc{flex-direction:column;align-items:stretch;gap:6px}' +
  '.w3s .code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;background:#0f1115;border-radius:10px;padding:10px 12px;' +
    'line-height:1.6;color:#c4c9d6;white-space:pre-wrap;word-break:break-all;max-height:190px;overflow-y:auto;scrollbar-width:none;-ms-overflow-style:none;overscroll-behavior:contain}' +
  '.w3s .code::-webkit-scrollbar{display:none;width:0;height:0}' +
  '.w3s .ck{justify-content:flex-start;align-items:center;gap:10px}' +
  '.w3s .note{display:flex;gap:9px;align-items:flex-start;margin-top:10px;padding:10px 12px;border-radius:14px}' +
  '.w3s .note span{font-size:12px;line-height:1.5}' +
  '.w3s .fee{font-size:12px;text-align:center;margin-top:12px}' +
  '</style>';

function _w3sIcon(name, size, style) {
  var p = _W3S_ICONS[name] || '';
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" ' +
    'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"' +
    (style ? ' style="' + style + '"' : '') + '>' + p + '</svg>';
}

function _w3sShortAddr(a) {
  return (a && a.length > 12) ? a.slice(0, 6) + '…' + a.slice(-4) : (a || '');
}

// "Main Group · Wallet 2" + short address, in the two-line value format used by the rows
function _w3sWalletValue(addr) {
  var label = null;
  try { label = (typeof _getWalletLabelForAddress === 'function') ? _getWalletLabelForAddress(addr) : null; } catch(_) {}
  return (label || 'Wallet') + '\n' + _w3sShortAddr(addr);
}

// row = [label, value, { mo: monospace, b: bold, c: 'red'|'green'|'violet', tag, tc, code }]
function _w3sRow(r) {
  var o = r[2] || {};
  if (o.code) {
    return '<div class="rw rc"><span class="m">' + _escHtml(r[0]) + '</span><div class="code">' + _escHtml(r[1]) + '</div></div>';
  }
  var col = o.c && _W3S_COLORS[o.c] ? _W3S_COLORS[o.c] : '';
  var lines = String(r[1] == null ? '' : r[1]).split('\n');
  var val = lines.map(function(x, i) {
    if (i === 0) {
      return '<div' + (o.mo ? ' class="mo"' : '') + ' style="' + (o.b ? 'font-weight:500;' : '') + (col ? 'color:' + col : '') + '">' + _escHtml(x) + '</div>';
    }
    return '<div class="m mo" style="font-size:12px">' + _escHtml(x) + '</div>';
  }).join('');
  var tag = '';
  if (o.tag) {
    var tc = _W3S_COLORS[o.tc] || '#8d93a3';
    tag = '<span class="tag" style="color:' + tc + '">' + _escHtml(o.tag) + '</span>';
  }
  return '<div class="rw"><span class="m">' + _escHtml(r[0]) + '</span><span class="rv">' + val + tag + '</span></div>';
}

// spec: { ic, tone, ttl, sub, net, rows:[row], checks:[[bool,text]], note, nt, fee }
// The site pill is written with a placeholder: the native sheet replaces it with the host the browser itself recorded
// for the tab (the page cannot choose what is shown there). _w3sFillHost does the same for the in-page overlay.
function _w3sBody(spec) {
  var t = _W3S_TONES[spec.tone] || _W3S_TONES.info;
  var h = _W3S_CSS + '<div class="w3s">';
  h += '<div class="hero"><div class="tile" style="background:' + t[1] + ';color:' + t[0] + '">' + _w3sIcon(spec.ic || 'code', 30) + '</div>' +
       '<div class="ttl">' + _escHtml(spec.ttl) + '</div>' +
       '<div class="sub m">' + _escHtml(spec.sub || '') + '</div></div>';
  h += '<div class="prow"><span class="pill">' + _w3sIcon('lock', 13, 'color:#8d93a3') +
       '<span class="host"><!--ONE_HOST--></span><span class="m">·</span><span class="dot"></span>' + _escHtml(spec.net || '') + '</span></div>';
  h += '<div class="cd">' + (spec.rows || []).map(_w3sRow).join('') +
    (spec.checks || []).map(function(c) {
      return '<div class="rw ck">' + _w3sIcon(c[0] ? 'check' : 'x', 17, 'color:' + (c[0] ? '#34d399' : '#8d93a3')) +
        '<span style="color:' + (c[0] ? '#eceef3' : '#8d93a3') + '">' + _escHtml(c[1]) + '</span></div>';
    }).join('') + '</div>';
  if (spec.note) {
    var nt = spec.nt || 'info', bad = nt !== 'info', nc = _W3S_TONES[nt] || _W3S_TONES.info;
    h += '<div class="note" style="background:' + (bad ? nc[1] : '#181b21') + '">' +
      _w3sIcon(bad ? 'alert-triangle' : 'info-circle', 17, 'margin-top:1px;color:' + (bad ? nc[0] : '#8d93a3')) +
      '<span style="color:' + (bad ? nc[0] : '#aab0be') + '">' + _escHtml(spec.note) + '</span></div>';
  }
  if (spec.fee) {
    h += '<div class="fee m">' + _w3sIcon('gas-station', 14, 'vertical-align:-2px') + ' ' + _escHtml(spec.fee) + '</div>';
  }
  return h + '</div>';
}

// "Transaction sent" screen
function _w3sResultBody(title, sub, net, hash) {
  var t = _W3S_TONES.ok;
  var h = _W3S_CSS + '<div class="w3s">';
  h += '<div class="hero"><div class="tile" style="background:' + t[1] + ';color:' + t[0] + '">' + _w3sIcon('check', 30) + '</div>' +
       '<div class="ttl">' + _escHtml(title) + '</div><div class="sub m">' + _escHtml(sub) + '</div></div>';
  h += '<div class="cd">' +
    (hash ? '<div class="rw"><span class="m">Hash</span><span class="mo">' + _escHtml(_w3sShortAddr(hash)) + '</span></div>' : '') +
    '<div class="rw"><span class="m">Network</span><span>' + _escHtml(net || '') + '</span></div></div>';
  return h + '</div>';
}

// Label on the slide control: "Slide to confirm", or "Slide to approve anyway" for the risky variants
function _w3sSlideLabel(btn) {
  return /anyway/i.test(btn || '') ? 'Slide to ' + String(btn).toLowerCase() : 'Slide to confirm';
}

// The site pill for the in-page overlay (the native sheet does this in Java)
function _w3sFillHost(html, host) {
  return String(html).replace('<!--ONE_HOST-->', _escHtml(host || 'dApp'));
}

// ── Slide-to-confirm for the in-page overlay ───────────────
// el: empty container. Returns { setProcessing(), reset() }.
function _w3sMountSlider(el, tone, btn, onDone) {
  var s = _W3S_SLIDER[tone] || _W3S_SLIDER.info, label = _w3sSlideLabel(btn);
  el.className = 'w3s-sl';
  el.style.background = s[0];
  el.innerHTML =
    '<div class="w3s-fill" style="background:' + s[1] + '"></div>' +
    '<div class="w3s-lb" style="color:' + s[2] + '">' + _escHtml(label) + '</div>' +
    '<div class="w3s-th" role="slider" tabindex="0" aria-label="' + _escHtml(label) + '" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" ' +
      'style="background:' + s[0] + ';border-color:' + s[1] + ';color:' + s[1] + '">' + _w3sIcon('chevrons-right', 22) + '</div>';
  var fill = el.querySelector('.w3s-fill'), lb = el.querySelector('.w3s-lb'), th = el.querySelector('.w3s-th');
  var busy = false, dr = null;
  function setProcessing() {
    busy = true;
    fill.style.transition = 'none'; fill.style.width = '100%';
    lb.style.opacity = 1;
    lb.innerHTML = '<span class="w3s-spin">' + _w3sIcon('loader-2', 17) + '</span> Processing…';
    th.style.left = 'auto'; th.style.right = '0'; th.style.cursor = 'default';
    th.innerHTML = '<span class="w3s-spin">' + _w3sIcon('loader-2', 22) + '</span>';
    th.setAttribute('aria-valuenow', '100');
  }
  function reset() {
    busy = false; dr = null;
    fill.style.transition = 'width 0.2s'; fill.style.width = '56px';
    lb.style.opacity = 1; lb.textContent = label;
    th.style.right = 'auto'; th.style.left = '0'; th.style.cursor = '';
    th.innerHTML = _w3sIcon('chevrons-right', 22);
    th.setAttribute('aria-valuenow', '0');
  }
  function complete() {
    th.style.left = (el.clientWidth - 56) + 'px'; fill.style.width = '100%';
    setProcessing();
    try { onDone(); } catch(_) {}
  }
  th.addEventListener('pointerdown', function(e) {
    if (busy) return;
    dr = { sx: e.clientX, max: el.clientWidth - 56, x: 0 };
    th.style.transition = 'none'; fill.style.transition = 'none';
    try { th.setPointerCapture(e.pointerId); } catch(_) {}
  });
  th.addEventListener('pointermove', function(e) {
    if (!dr) return;
    var x = Math.max(0, Math.min(dr.max, e.clientX - dr.sx));
    dr.x = x; th.style.left = x + 'px'; fill.style.width = (x + 56) + 'px';
    lb.style.opacity = Math.max(0, 1 - x / dr.max * 1.3);
    th.setAttribute('aria-valuenow', String(Math.round(x / dr.max * 100)));
  });
  function end() {
    if (!dr) return;
    var d = dr; dr = null;
    if (d.x >= d.max * 0.85) { complete(); return; }
    th.style.transition = 'left 0.2s'; fill.style.transition = 'width 0.2s'; lb.style.transition = 'opacity 0.2s';
    th.style.left = '0px'; fill.style.width = '56px'; lb.style.opacity = 1;
    th.setAttribute('aria-valuenow', '0');
  }
  th.addEventListener('pointerup', end);
  th.addEventListener('pointercancel', end);
  th.addEventListener('keydown', function(e) {
    if (!busy && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight')) { e.preventDefault(); complete(); }
  });
  return { setProcessing: setProcessing, reset: reset };
}

// After a transaction was sent: turn the native sheet into the "Transaction sent" screen. If that sheet is no longer
// the one for this request (the dApp already asked for something else, the sheet was closed, older app build),
// fall back to closing it and showing the success toast inside the dApp.
function _w3sTxDone(reqId, chainName, hash, explorerUrl) {
  var shown = false;
  try {
    if (window.OneAndroid && OneAndroid.showTxResult) {
      shown = !!OneAndroid.showTxResult(String(reqId),
        _w3sResultBody('Transaction sent', 'Waiting for confirmation on ' + chainName + '.', chainName, hash),
        explorerUrl || '');
    }
  } catch(_) {}
  if (shown) return;
  try { if (window.OneAndroid) OneAndroid.dismissTxModal(reqId); } catch(_) {}
  try { if (window.OneAndroid && OneAndroid.showDappTxSuccess) OneAndroid.showDappTxSuccess(hash, explorerUrl); } catch(_) {}
}
