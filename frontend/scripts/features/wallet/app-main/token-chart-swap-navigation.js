// ── Shared helper: navigate to Swap page with a home token pre-filled as FROM ──
// Always uses getTokens() so decimal/contract/isNative are correct.
function _swNavigateWithToken(t) {
  if (!t) return;
  const SW = window.SW;
  if (!SW) { switchPage('swap'); return; }

  const chainId = t.chainId || SW.chainId || 8453;
  const sym     = (t.sub || t.symbol || '').toUpperCase();

  // 0. The token belongs to the Home wallet → make it the Swap wallet for this visit.
  //     Runtime only: one_sw_signer (manual Swap selection) is NOT overwritten.
  let _swHomeWalletConnected = false;
  try {
    let _hk = (typeof homeActiveKey !== 'undefined' && homeActiveKey) ? homeActiveKey : null;
    if (!_hk && typeof _oneGetSelectedKey === 'function') _hk = _oneGetSelectedKey();
    if (_hk) {
      const _pk   = String(_hk).startsWith('0x') ? String(_hk) : '0x' + _hk;
      const _addr = new ethers.Wallet(_pk).address;
      if (!(SW.walletConnected && SW.walletAddress && SW.walletAddress.toLowerCase() === _addr.toLowerCase())) {
        SW.walletConnected = true;
        SW.walletAddress   = _addr;
        SW.walletPK        = _pk;
      }
      _swHomeWalletConnected = true;
    }
  } catch (_e) {}

  // 1. Switch page — swInit runs, resets to defaults. The Home wallet is already connected
  //    (SW.walletConnected = true), so swInit's saved-signer restore is skipped.
  switchPage('swap');
  if (typeof haptic === 'function') haptic();

  // 1a. Switch the Swap page to the token's own chain (swap-only, runtime — not persisted),
  //     otherwise a zkSync/Polygon/... token opens the Swap page on the old chain (Base).
  try {
    const _curChain = (SW.network && SW.network.chainId) || SW.chainId;
    if (typeof setSwapChain === 'function' && String(_curChain) !== String(chainId)) {
      const _chain = (typeof getAllChains === 'function' ? getAllChains() : [])
        .find(c => c.chainId !== null && String(c.chainId) === String(chainId));
      if (_chain) setSwapChain(_chain, false);
    }
  } catch (_e) {}

  // 2. After swInit, override with chosen tokens
  // Tokens of the (now switched) Swap chain. NOTE: getTokens() does not exist — use _nxsw_getTokens().
  const allToks = (typeof _nxsw_getTokens === 'function') ? _nxsw_getTokens()
                : (typeof getTokens === 'function') ? getTokens() : [];

  let fromTok = (t.id && allToks.find(tk => tk.id === t.id))
             || allToks.find(tk => (tk.sym || '').toUpperCase() === sym) || null;
  if (!fromTok) {
    const addr = t.contract || t.address || t.contractAddress || '';
    fromTok = {
      id:       t.id || sym,
      sym:      t.sub || t.symbol || sym,
      name:     t.name || sym,
      decimals: t.decimals || 18,
      contract: addr,
      address:  addr || '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE',
      isNative: t.isNative || (!addr),
      price:    t.price || 0,
      balance:  0,
      logoURI:  t.logoUrl || t.logo || t.logoURI || t.image || '',
      chainId:  chainId,
    };
  }

  let toTok = null;
  if (fromTok.isNative) {
    toTok = allToks.find(tk => (tk.sym||'').toUpperCase() === 'USDC') || null;
  } else {
    toTok = allToks.find(tk => tk.isNative === true) || null;
  }

  SW.fromToken = fromTok;
  SW.toToken   = toTok;

  if (typeof swRenderTokenBox === 'function') {
    swRenderTokenBox('from', SW.fromToken);
    swRenderTokenBox('to',   SW.toToken);
  }
  if (typeof swUpdateButton === 'function') swUpdateButton();
  if (_swHomeWalletConnected) {
    if (typeof _swUpdateConnectBtn === 'function') _swUpdateConnectBtn();
    if (typeof _nxsw_swUpdateBalances === 'function') _nxsw_swUpdateBalances();
  }
}

