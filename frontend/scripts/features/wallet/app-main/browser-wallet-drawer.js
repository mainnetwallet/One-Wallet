function openBrowserWalletDrawer() {
  _brBwdOpen = new Set();
  _renderBrowserWalletDrawer();
  var ov = document.getElementById('br-browser-wallet-overlay');
  if (ov) { ov.style.opacity = '1'; ov.style.pointerEvents = 'all'; }
  var dr = document.getElementById('br-browser-wallet-drawer');
  if (dr) dr.style.transform = 'translateX(0)';
  haptic && haptic();
}

function closeBrowserWalletDrawer() {
  var ov = document.getElementById('br-browser-wallet-overlay');
  var dr = document.getElementById('br-browser-wallet-drawer');
  if (dr) dr.style.transform = 'translateX(100%)';
  if (ov) { ov.style.opacity = '0'; setTimeout(function(){ ov.style.pointerEvents = 'none'; }, 300); }
  _brBwdOpen = new Set();
  haptic && haptic();
  // Reject any pending eth_requestAccounts so dApp doesn't hang forever
  if (window._onePendingBrowserReqId) {
    try { OneAndroid.web3Reject(window._onePendingBrowserReqId, 'User rejected the request'); } catch(_) {}
    window._onePendingBrowserReqId = null;
  }
}

var _brBwdOpen = new Set();   // expanded group indices

// Called by InAppBrowserActivity via evaluateJavascript to get wallet data
// Returns JSON string: [{id, name, value:[text,cls], wallets:[{address, label, value:[text,cls]}]}]
// `value` is the USD value from WUV (same numbers as the web drawers); it also starts the background balance refresh,
// and the native drawer then polls getBrowserWalletValuesJson() until the numbers settle.
function getBrowserWalletDataJson() {
  try {
    var groups = loadWalletGroups().filter(function(g){ return g && g.keys && g.keys.length > 0; });
    var wuv = window.WUV || null;
    var result = groups.map(function(g, gi) {
      var wallets = [];
      g.keys.forEach(function(pk, i) {
        try {
          var addr = new ethers.Wallet(pk).address;
          var short = addr.slice(0,6) + '...' + addr.slice(-4);
          var w = { address: addr, short: short, label: g.labels && g.labels[i] ? g.labels[i] : ((window.WDU && WDU.defaultName) ? WDU.defaultName(g, i) : ('Wallet ' + (i+1))) };
          if (wuv) { try { var kc = wuv.keyCell(g, pk); w.value = [kc.text, kc.cls]; } catch(_) {} }
          wallets.push(w);
        } catch(e) {}
      });
      var out = { id: g.id || ('g'+gi), name: g.name || ('Group '+(gi+1)), wallets: wallets };
      if (wuv) { try { var gc = wuv.groupCell(g); out.value = [gc.text, gc.cls]; } catch(_) {} }
      return out;
    });
    if (wuv) { try { wuv.refresh(groups); } catch(_) {} }
    return JSON.stringify(result);
  } catch(e) { return '[]'; }
}

var _bwdAddrCache = {};   // private key -> lower-case address (so the poll below never re-derives keys)
function _bwdAddr(pk) {
  if (_bwdAddrCache[pk] !== undefined) return _bwdAddrCache[pk];
  var a = '';
  try { a = new ethers.Wallet(pk).address.toLowerCase(); } catch(_) {}
  _bwdAddrCache[pk] = a;
  return a;
}

// Called by InAppBrowserActivity while its native drawer is open: the current USD cells, keyed like the native rows.
// Returns JSON string: { busy: bool, v: { "g:<groupId>": [text,cls], "w:<groupId>:<address lower>": [text,cls] } }
function getBrowserWalletValuesJson() {
  try {
    var wuv = window.WUV;
    if (!wuv) return JSON.stringify({ busy: false, v: {} });
    var groups = loadWalletGroups().filter(function(g){ return g && g.keys && g.keys.length > 0; });
    var v = {};
    groups.forEach(function(g, gi) {
      var gid = g.id || ('g'+gi);
      var gc = wuv.groupCell(g);
      v['g:' + gid] = [gc.text, gc.cls];
      g.keys.forEach(function(pk) {
        var a = _bwdAddr(pk);
        if (!a) return;
        var kc = wuv.keyCell(g, pk);
        v['w:' + gid + ':' + a] = [kc.text, kc.cls];
      });
    });
    return JSON.stringify({ busy: !!(wuv.busy && wuv.busy()), v: v });
  } catch(e) { return JSON.stringify({ busy: false, v: {} }); }
}
// Called by InAppBrowserActivity to get the chain list (the same list the other pickers show: EVM chains plus Solana)
// Returns JSON string: [{name, chainId, hex}]; a family chain (Solana) carries family:'svm' and no hex id, so the browser
// switches that tab family without touching its EVM chain id.
function getBrowserChainListJson() {
  try {
    var chains = (typeof getPickerChains === 'function' ? getPickerChains() : (typeof getAllChains === 'function' ? getAllChains() : []))
      .filter(function(c){ return c.chainId !== null && c.chainId > 0; })
      .map(function(c){
        var fam = (typeof isFamilyChain === 'function' && isFamilyChain(c.chainId)) ? (c.family || 'svm') : '';
        var o = {
          name:    c.name || c.id || ('Chain ' + c.chainId),
          chainId: c.chainId,
          hex:     fam ? '' : '0x' + c.chainId.toString(16),
          emoji:   c.emoji || '🔗',
          color:   c.color || '#6366f1',
          logoURI: c.logoURI || null
        };
        if (fam) o.family = fam;
        return o;
      });
    return JSON.stringify(chains);
  } catch(e) { return '[]'; }
}



function brBwdGoBack() {
  _renderBrowserWalletDrawer();
  haptic && haptic();
}

// Single select: groups only expand, one wallet is connected to the dApp.
function _renderBrowserWalletDrawer() {
  var list     = document.getElementById('br-bwd-list');
  var badge    = document.getElementById('br-bwd-badge');
  var title    = document.getElementById('br-bwd-title');
  var backBtn  = document.getElementById('br-bwd-back-btn');
  var closeBtn = document.getElementById('br-bwd-close-btn');
  if (!list) return;

  var groups = loadWalletGroups().filter(function(g){ return g && g.keys && g.keys.length > 0; });

  if (badge)    badge.textContent  = groups.length + ' GROUP' + (groups.length !== 1 ? 'S' : '');
  if (title)    title.textContent  = 'My Wallets';
  if (backBtn)  backBtn.style.display  = 'none';
  if (closeBtn) closeBtn.style.display = 'flex';

  var selectedAddr = window._oneBrowserSelectedAddress || null;
  var selLower = selectedAddr ? selectedAddr.toLowerCase() : '';
  var banner = selectedAddr
    ? '<div class="wdu-hint" style="padding:8px 10px;margin-bottom:10px;border-radius:10px;background:rgba(16,185,129,0.08);border:1px solid rgba(16,185,129,0.25);color:#6ee7b7;">' +
        '<span class="material-icons-round" style="font-size:16px;color:#10b981;">check_circle</span>' +
        '<span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--font-mono);">Connected \u00b7 ' + selectedAddr.slice(0, 8) + '\u2026' + selectedAddr.slice(-6) + '</span>' +
      '</div>'
    : '';

  WDU.renderList(list, {
    mode: 'single',
    groups: groups,
    topHtml: banner,
    isOpen: function(gi) { return _brBwdOpen.has(gi); },
    isKeySel: function(gi, ki) {
      if (!selLower) return false;
      return WDU.addressOf(groups[gi].keys[ki]).toLowerCase() === selLower;
    },
    keyInfo: function(gi, ki, pk) {
      var g = groups[gi];
      var addr = WDU.addressOf(pk);
      var isSel = selLower && addr && addr.toLowerCase() === selLower;
      return {
        title: (g.labels && g.labels[ki]) || WDU.defaultName(g, ki),
        sub: WDU.short(addr, 8, 6) + (isSel ? ' \u00b7 connected' : '')
      };
    },
    onExpand: function(gi) { WDU.toggleExclusive(_brBwdOpen, gi); _renderBrowserWalletDrawer(); },
    onKey: function(gi, ki) {
      var addr = WDU.addressOf(groups[gi].keys[ki]);
      if (!addr || (selLower && addr.toLowerCase() === selLower)) return;
      brBwdSelectWallet(addr);
    }
  });
}

// Called when user taps "Connect" on a wallet in the browser wallet drawer
function brBwdSelectWallet(address) {
  if (!address) return;

  // 1. Get chainId directly from Java InAppBrowserActivity — single source of truth
  var chainId = '0x1';
  try {
    if (typeof OneAndroid !== 'undefined' && OneAndroid.getSelectedBrowserChainId) {
      var javaChain = OneAndroid.getSelectedBrowserChainId();
      if (javaChain && javaChain.length > 0) chainId = javaChain;
    }
  } catch(_) {}

  console.log('[OneWallet] brBwdSelectWallet addr=' + address + ' chain=' + chainId);

  // 2. Store as the active browser wallet. This goes through oneSetBrowserSelectedWallet (not a plain assignment)
  // so a confirmation still open for the PREVIOUS wallet is rejected, and _oneBrowserChainId is synced too.
  if (typeof window.oneSetBrowserSelectedWallet === 'function') {
    window.oneSetBrowserSelectedWallet(address, chainId);
  } else {
    window._oneBrowserSelectedAddress = address;
    window._oneBrowserChainId = chainId;
  }

  // 3. Notify Android (keeps the Java side in step)
  try {
    if (typeof OneAndroid !== 'undefined' && OneAndroid.web3SetSelectedWallet) {
      OneAndroid.web3SetSelectedWallet(address);
    }
  } catch(_) {}

  // 4. Update window.ethereum state FIRST — dApp needs chain before resolve
  try { OneAndroid.web3UpdateAccount(JSON.stringify([address]), chainId); } catch(_) {}

  // 5. Resolve pending eth_requestAccounts — dApp is waiting for this
  if (window._onePendingBrowserReqId) {
    try { OneAndroid.web3Resolve(window._onePendingBrowserReqId, JSON.stringify([address])); } catch(_) {}
    window._onePendingBrowserReqId = null;
  }

  // 6. Close drawer
  closeBrowserWalletDrawer();
  if (typeof haptic === 'function') haptic();
  if (typeof showToast === 'function') showToast('Wallet connected to dApp ✓', 'check');
}

