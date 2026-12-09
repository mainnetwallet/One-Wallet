
// ══════════════════════════════════════════
// ── HARDWARE BACK BUTTON SYSTEM (v2) ──
// Simple approach: always keep exactly 1 dummy state.
// On back press → close modal or go back a page
// Then immediately push a dummy state again.
// This prevents stack buildup.
// ══════════════════════════════════════════
(function () {

  // ── Helpers for the MODAL_MAP entries below ──
  // Really on screen? (display / visibility / opacity / pointer-events, also through parents)
  function _shown(el) {
    try {
      if (!el || !el.getClientRects().length) return false;
      var cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden' &&
             parseFloat(cs.opacity || '1') > 0.05 && cs.pointerEvents !== 'none';
    } catch (_) { return false; }
  }
  // Call window[name](...args) if it exists
  function _call(name) {
    var f = window[name];
    if (typeof f !== 'function') return false;
    f.apply(null, Array.prototype.slice.call(arguments, 1));
    return true;
  }
  function _exc(method) {
    if (window.EXC && typeof window.EXC[method] === 'function') window.EXC[method]();
  }
  // Sheets that build themselves in JS keep their close function inside a closure. Every one of them closes on a
  // tap of the dim area, so Back taps it. mode: 'remove' / 'hide' = if it is still on screen afterwards, take it
  // away; 'none' = trust the sheet's own close.
  function _dismiss(id, mode) {
    var el = document.getElementById(id);
    if (!el) return;
    try { el.click(); } catch (_) {}
    if (mode === 'none') return;
    setTimeout(function () {
      var e2 = document.getElementById(id);
      if (!e2 || !_shown(e2)) return;
      if (mode === 'hide') e2.style.display = 'none';
      else if (e2.parentNode) e2.parentNode.removeChild(e2);
    }, 450);
  }
  // Drawers with two levels (group list -> key list): Back first goes up one level, then closes the drawer
  function _cwBack() {
    if (typeof _cwExpandedGroupId !== 'undefined' && _cwExpandedGroupId && typeof cwDrawerGoBack === 'function') cwDrawerGoBack();
    else _call('closeConnectedWalletsDrawer');
  }
  function _delBack() {
    if (typeof _delExpandedGroupId !== 'undefined' && _delExpandedGroupId && typeof _delGoBack === 'function') _delGoBack();
    else _call('closeDelGroupDrawer');
  }
  function _swapDrawerBack() {
    if (typeof _swapWalletDrawerExpandedGroupId !== 'undefined' && _swapWalletDrawerExpandedGroupId && typeof swapWalletDrawerGoBack === 'function') swapWalletDrawerGoBack();
    else _call('closeSwapWalletDrawer');
  }
  function _rpcBack() {
    if (typeof _rpcDrawerChainId !== 'undefined' && _rpcDrawerChainId && typeof rpcDrawerGoBack === 'function') rpcDrawerGoBack();
    else _call('closeRpcManager');
  }
  // Bridge result screen: only closable once the Done button is there (while the bridge runs, Back is swallowed)
  function _bsoBack() {
    var d = document.getElementById('bso-done-btn');
    if (d && d.style.display !== 'none') _call('_bsoClose');
  }

  const MODAL_MAP = [
    { id: 'receive-overlay',         close: () => typeof closeReceiveModal      === 'function' && closeReceiveModal()      },
    { id: 'addr-list-overlay',        close: () => typeof closeAddrListModal     === 'function' && closeAddrListModal()     },
    { id: 'wg-import-overlay',        close: () => typeof closeWgImportModal     === 'function' && closeWgImportModal()     },
    { id: 'wg-create-overlay',        close: () => typeof closeWgCreateUI        === 'function' && closeWgCreateUI()        },
    { id: 'wg-keyinput-overlay',      close: () => typeof closeWgKeyInputUI      === 'function' && closeWgKeyInputUI()      },
    { id: 'wg-edit-overlay',          close: () => typeof closeWgEditModal       === 'function' && closeWgEditModal()       },
    { id: 'wgd-overlay',              close: () => typeof closeWgDetailUI        === 'function' && closeWgDetailUI()        },
    { id: 'wgak-overlay',             close: () => typeof closeWgakModal         === 'function' && closeWgakModal()         },
    { id: 'wgek-overlay',             close: () => typeof closeWgekModal         === 'function' && closeWgekModal()         },
    { id: 'wgm-overlay',              close: () => typeof closeWgManager         === 'function' && closeWgManager()         },
    { id: 'wg-picker-overlay',        close: () => typeof closeWgPicker          === 'function' && closeWgPicker()          },
    { id: 'pm-overlay',               close: () => typeof closePairManager       === 'function' && closePairManager()       },
    { id: 'tm-overlay',               close: () => typeof closeTokenManager      === 'function' && closeTokenManager()      },
    { id: 'txh-overlay',              close: () => typeof closeTxHistory         === 'function' && closeTxHistory()         },
    { id: 'send-confirm-overlay',     isOpen: el => el.style.pointerEvents === 'auto' && el.style.display !== 'none', close: () => typeof closeSendConfirmSheet === 'function' && closeSendConfirmSheet() },
    { id: 'wc-overlay',                close: () => typeof wcUiBack                === 'function' && wcUiBack()                },
    { id: 'one-w3-modal-overlay',      isOpen: el => el.classList.contains('active'), close: () => typeof window._oneW3ModalReject === 'function' && window._oneW3ModalReject() },
    { id: 'send-qr-modal-overlay',    close: () => typeof closeSendQrScanner     === 'function' && closeSendQrScanner()     },
    { id: 'send-token-sheet',         close: () => typeof closeSendTokenSheet    === 'function' && closeSendTokenSheet()    },
    { id: 'send-overlay',             close: () => typeof closeSendModal         === 'function' && closeSendModal()         },
    { id: 'br-chain-overlay',         close: () => typeof brCloseChainPicker     === 'function' && brCloseChainPicker()     },
    { id: 'br-token-overlay',         close: () => typeof brCloseTokenPicker     === 'function' && brCloseTokenPicker()     },
    { id: 'br-wallet-panel-overlay',  close: () => typeof brCloseWalletPanel     === 'function' && brCloseWalletPanel()     },
    { id: 'sol-send-overlay',           close: () => window.SOL && SOL.send && typeof SOL.send.back === 'function' && SOL.send.back() },   // Solana Send page + its token sheet / wallet drawers
    { id: 'send-from-wg-overlay',     close: () => typeof closeSendFromWgPicker  === 'function' && closeSendFromWgPicker()   },
    { id: 'send-to-wg-overlay',       close: () => typeof closeSendToWgPicker    === 'function' && closeSendToWgPicker()     },
    { id: 'hcp-overlay',              close: () => typeof closeHomeChainPicker   === 'function' && closeHomeChainPicker()    },
    { id: 'del-chain-overlay',        close: () => typeof closeDelChainPicker    === 'function' && closeDelChainPicker()     },
    { id: 'hw-group-overlay',         close: () => typeof hwCloseGroupPicker     === 'function' && hwCloseGroupPicker()      },
    { id: 'hw-wallet-overlay',        close: () => typeof hwCloseWalletPicker    === 'function' && hwCloseWalletPicker()     },
    { id: 'token-chart-full-overlay',  close: () => typeof closeTokenChartFull   === 'function' && closeTokenChartFull()   },
    { id: 'swap-wallet-drawer-overlay', close: _swapDrawerBack },
    { id: 'nx-console-modal',            isOpen: el => el.style.display === 'flex', close: () => typeof closeConsoleLogPanel === 'function' && closeConsoleLogPanel() },
    { id: 'rpc-manager-overlay',          close: _rpcBack },
    { id: 'wgm-delete-sheet',               close: () => { const s = document.getElementById('wgm-delete-sheet'); if (s) { s.classList.remove('open'); if (s.parentNode) s.parentNode.removeChild(s); } } },
    { id: 'sw-settings-modal',            close: () => typeof window.swCloseSettings  === 'function' && window.swCloseSettings()  },
    { id: 'sw-history-modal',             close: () => typeof window.swCloseHistory   === 'function' && window.swCloseHistory()   },
    { id: 'br-settings-modal',            close: () => typeof window.brCloseSettings  === 'function' && window.brCloseSettings()  },
    { id: 'br-history-modal',             close: () => typeof window.brCloseHistory   === 'function' && window.brCloseHistory()   },
    { id: 'sw-chain-overlay',             close: () => typeof closeSwapChainPicker    === 'function' && closeSwapChainPicker()    },
    { id: 'sw-confirm-modal',             close: () => typeof window.swCloseConfirm   === 'function' && window.swCloseConfirm()  },
    { id: 'currency-picker-overlay',      close: () => typeof closeCurrencyPicker     === 'function' && closeCurrencyPicker()     },
    { id: 'pcp-overlay',                  close: () => { const e = document.getElementById('pcp-overlay'); if (e) e.classList.remove('open'); } },
    { id: 'sup-wallet-picker-overlay',    close: () => typeof window.supCloseWalletPicker === 'function' && window.supCloseWalletPicker() },
    { id: 'th-chain-overlay',             close: () => typeof window.thCloseChainPicker  === 'function' && window.thCloseChainPicker()   },
    { id: 'one-lock-setup',             close: () => typeof oneLock !== 'undefined' && typeof oneLock.closeSetup === 'function' && oneLock.closeSetup(false) },
    // ── Sheets / drawers / dialogs that the Back button did not close before ──
    // Swap & Bridge
    { id: 'sw-token-modal',            close: () => _call('swCloseTokenPicker') },
    { id: 'sw-wallet-panel-overlay',   close: () => _call('swCloseWalletPanel') },
    { id: 'br-confirm-modal',          isOpen: el => el.classList.contains('brc-visible'), close: () => _call('brCloseConfirm') },
    { id: 'sw-success-overlay',        isOpen: el => el.classList.contains('sso-visible'), close: () => _call('_ssoClose') },
    { id: 'snd-success-overlay',       isOpen: el => el.classList.contains('snd-visible'), close: () => _call('_sndSsoClose') },
    { id: 'br-success-overlay',        isOpen: el => el.classList.contains('bso-visible'), close: _bsoBack },
    // Wallet drawers / token manager
    { id: 'cw-drawer-overlay',         close: _cwBack },
    { id: 'del-group-drawer-overlay',  close: _delBack },
    { id: 'br-browser-wallet-overlay', isOpen: _shown, close: () => _call('closeBrowserWalletDrawer') },   // also rejects the dApp's pending connect request
    { id: 'tm-chain-overlay',          close: () => _call('closeTmChainPicker') },
    { id: 'tm-chain-contract-overlay', isOpen: _shown, close: () => _dismiss('tm-chain-contract-overlay', 'remove') },
    { id: 'token-action-sheet',        isOpen: _shown, close: () => _dismiss('token-action-sheet', 'remove') },
    { id: 'tok-del-sheet',             isOpen: _shown, close: () => _dismiss('tok-del-sheet', 'remove') },
    { id: 'wdu-rename-overlay',        isOpen: el => el.classList.contains('open'), close: () => _dismiss('wdu-rename-overlay', 'none') },
    // Transfer Hub / Base Swap Bot / Smart-wallet transfer
    { id: 'th-wallet-picker-overlay',  isOpen: _shown, close: () => _call('thCloseWalletPicker') },
    { id: 'bsb-wallet-picker-overlay', isOpen: _shown, close: () => _call('bsbCloseWalletPicker') },
    { id: 'bsb-sheet-overlay',         isOpen: el => el.classList.contains('bsb-open'), close: () => _call('bsbCloseSheet') },
    { id: 'manualContractModal',       isOpen: el => el.classList.contains('active'), close: () => _call('closeManualContractModal') },
    { id: 'wdDeleteModal',             isOpen: el => el.style.display === 'flex', close: () => _call('wdDeleteCancel') },
    { id: 'cdmOverlay',                isOpen: el => el.style.display === 'block', close: () => _call('cdmClose') },
    { id: 'th-rpc-log-modal',          isOpen: _shown, close: () => _dismiss('th-rpc-log-modal', 'remove') },
    // Exchange
    { id: 'trf-acct-overlay',          isOpen: _shown, close: () => _call('trfCloseAccountPicker') },
    { id: 'trf-coin-overlay',          isOpen: _shown, close: () => _call('trfCloseCoinPicker') },
    { id: 'exc-selector-sheet',        isOpen: _shown, close: () => _exc('closeSelector') },
    { id: 'exc-apisetup-sheet',        isOpen: _shown, close: () => _exc('closeApiSetup') },
    { id: 'exc-pair-sheet',            isOpen: _shown, close: () => _exc('closePairPicker') },
    { id: 'exc-conv-picker-sheet',     isOpen: _shown, close: () => _exc('convClosePicker') },
    { id: 'exc-conv-preview-sheet',    isOpen: _shown, close: () => _exc('convClosePreview') },
    { id: 'exc-deposit-overlay',       isOpen: _shown, close: () => _call('excDepositCloseBtn') },
    { id: 'exc-dep-net-overlay',       isOpen: _shown, close: () => _call('excDepositNetModalClose', null, true) },
    { id: 'exc-dep-tok-overlay',       isOpen: _shown, close: () => _call('excDepTokenModalClose', null, true) },
    { id: 'exc-withdraw-overlay',      isOpen: _shown, close: () => _call('excWithdrawClose', null, true) },
    { id: 'exc-wd-net-overlay',        isOpen: _shown, close: () => _call('excWdNetModalClose', null, true) },
    { id: 'exc-wd-tok-overlay',        isOpen: _shown, close: () => _call('excWdTokModalClose', null, true) },
    { id: 'fut-lev-sheet',             isOpen: _shown, close: () => _dismiss('fut-lev-sheet', 'remove') },
    { id: 'fut-pair-sheet',            isOpen: _shown, close: () => _dismiss('fut-pair-sheet', 'hide') },
    // Clipboard permission dialogs
    { id: '_pastePermModal',           isOpen: _shown, close: () => _dismiss('_pastePermModal', 'remove') },
    { id: '_pasteDeniedModal',         isOpen: _shown, close: () => _dismiss('_pasteDeniedModal', 'remove') },
  ];

  // Find the topmost open modal by z-index
  function getTopOpenModal() {
    let top = null, topZ = -1;
    MODAL_MAP.forEach(m => {
      const el = document.getElementById(m.id);
      const isOpen = el && (
        (typeof m.isOpen === 'function' && m.isOpen(el)) ||
        el.classList.contains('open') ||
        el.classList.contains('sw-open') ||
        el.classList.contains('brh-open') ||
        el.style.pointerEvents === 'all'
      );
      if (isOpen) {
        const z = parseInt(el.style.zIndex || getComputedStyle(el).zIndex) || 0;
        if (z > topZ) { topZ = z; top = m; }
      }
    });
    return top;
  }

  // App lock screen on top? Then Back must not touch the screens behind it.
  function _isLocked() {
    var ov = document.getElementById('one-lock-overlay');
    return !!(ov && _shown(ov));
  }

  // Steps inside a page (wizards, sub-tabs): Back goes one step back before it leaves the page. true = handled.
  function _backInPage() {
    var page = window.currentPage || (typeof currentPage !== 'undefined' ? currentPage : '');
    // Delegation (EIP-7702): Execute -> Wallets -> Network
    if (page === 'delegation' && typeof _delCurrentStep !== 'undefined' && _delCurrentStep > 1 && typeof delGoToStep === 'function') {
      delGoToStep(_delCurrentStep - 1);
      return true;
    }
    // Base Swap Bot wizard (3 steps)
    if (page === 'base-swap-bot' && typeof window.bsbGoStep === 'function') {
      for (var n = 3; n > 1; n--) {
        if (_shown(document.getElementById('bsb-step' + n))) { window.bsbGoStep(n - 1); return true; }
      }
    }
    // Exchange: Back goes to the previous tab you visited (like Wallet pages).
    // On the first tab this returns false, so the normal "press Back again to exit" applies.
    if (page === 'exchange' && window.EXC && typeof EXC.switchTab === 'function') {
      var _eh = window._excTabHistory;
      if (_eh && _eh.length > 1) {
        _eh.pop();
        var _prev = _eh[_eh.length - 1];
        window._oneBackPressTime = 0;
        window._excTabBackNav = true;
        try { EXC.switchTab(_prev); } finally { window._excTabBackNav = false; }
        return true;
      }
      // Transfer tab with no earlier tab in the history -> Portfolio
      if (typeof window.trfBack === 'function' && _shown(document.getElementById('exc-panel-transfer'))) {
        window._excTabBackNav = true;
        try { window.trfBack(); } finally { window._excTabBackNav = false; }
        window._excTabHistory = ['portfolio'];
        return true;
      }
    }
    return false;
  }

  let _suppressing = false;
  window._onePageHistory = ['home'];
  window._oneBackNavInProgress = false;
  window._oneBackPressTime = 0;

  // ── Track page changes via window.currentPage setter ──
  // This fires regardless of which switchPage wrapper is active
  // Delete existing plain property first so defineProperty can install getter/setter
  try { delete window.currentPage; } catch(_) {}
  var _cpVal = window.currentPage || 'home';
  // Page history is now tracked directly inside switchPage() — no defineProperty needed

  // Always keep exactly 1 dummy pushState
  history.replaceState({ one: true }, '');
  history.pushState({ one: true }, '');

  function _doExitApp() {
    if (window.OneAndroid && typeof window.OneAndroid.exitApp === 'function') {
      window.OneAndroid.exitApp();
    } else if (window.android && typeof window.android.exitApp === 'function') {
      window.android.exitApp();
    } else if (navigator.app && navigator.app.exitApp) {
      navigator.app.exitApp();
    } else {
      history.go(-(history.length));
    }
  }

  window.addEventListener('popstate', function () {
    if (_suppressing) return;
    _suppressing = true;

    // ── App lock screen: swallow Back (press twice quickly to leave the app) ──
    if (_isLocked()) {
      var _nowL = Date.now();
      history.pushState({ one: true }, '');
      _suppressing = false;
      if (window._oneBackPressTime && (_nowL - window._oneBackPressTime) < 500) { _doExitApp(); return; }
      window._oneBackPressTime = _nowL;
      if (typeof showToast === 'function') showToast('Press back again to exit', 'exit_to_app');
      return;
    }

    // ── Token Chart fullscreen back handling ──
    var _tcOverlay = document.getElementById('token-chart-full-overlay');
    if (_tcOverlay && _tcOverlay.getAttribute('data-fs') === '1') {
      var _fsOrient = _tcOverlay.getAttribute('data-fs-orient') || 'portrait';
      if (_fsOrient === 'landscape') {
        // Landscape FS → back → Portrait FS
        if (typeof tcfToggleFullscreen === 'function') tcfToggleFullscreen();
      } else {
        // Portrait FS → back → exit fullscreen completely
        if (typeof tcfExitFullscreen === 'function') tcfExitFullscreen();
      }
      history.pushState({ one: true }, '');
      _suppressing = false;
      return;
    }

    // ── Token Chart overlay open (not fullscreen): back = close chart ──
    if (_tcOverlay) {
      if (typeof closeTokenChart === 'function') closeTokenChart();
      history.pushState({ one: true }, '');
      _suppressing = false;
      return;
    }

    // ── Transfer Hub internal back navigation ──
    if (typeof currentPage !== 'undefined' && currentPage === 'transfer-hub') {
      var _thSubUIs = ['batchTransferUI', 'multiKeyNativeUI', 'nftTransferUI', 'withdrawManagerUI', 'phraseToKeyUI', 'selfTransferUI', 'balanceCheckUI', 'tokenApprovalManagerUI', 'walletToWalletUI', 'swapKeyUI', 'keyToolsUI'];
      var _thSubOpen = _thSubUIs.some(function(id) {
        var el = document.getElementById(id);
        return el && el.style.display !== 'none' && el.style.display !== '';
      });
      if (_thSubOpen && typeof openDashboard === 'function') {
        openDashboard();
        history.pushState({ one: true }, '');
        _suppressing = false;
        return;
      }
    }

    const modal = getTopOpenModal();
    if (modal) {
      // Modal open — close it
      modal.close();
    } else if (_backInPage()) {
      // handled: one step back inside the page
    } else {
      // No modal — check page history stack
      if (!window._onePageHistory) window._onePageHistory = ['home'];
      var _ph = window._onePageHistory;

      if (_ph.length > 1) {
        // Pop current page, go to previous
        _ph.pop();
        var prevPage = _ph[_ph.length - 1];
        // Reset exit timer whenever navigating back through pages
        window._oneBackPressTime = 0;
        // Set flag so switchPage tracking skips this navigation
        window._oneBackNavInProgress = true;
        if (typeof switchPage === 'function') switchPage(prevPage);
        window._oneBackNavInProgress = false;
      } else {
        // Stack is at home — double-back to exit
        var now = Date.now();
        if (window._oneBackPressTime && (now - window._oneBackPressTime) < 500) {
          history.pushState({ one: true }, '');
          _suppressing = false;
          _doExitApp();
          return;
        } else {
          window._oneBackPressTime = now;
          if (typeof showToast === 'function') {
            showToast('Press back again to exit', 'exit_to_app');
          }
        }
      }
    }

    history.pushState({ one: true }, '');
    _suppressing = false;
  });

})();
