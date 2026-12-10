// ══════════════════════════════════════
// ── RECEIVE MODAL ──
// ══════════════════════════════════════

let _receiveQRInstance = null;

// Network selector (EVM networks | Solana). The EVM address is the same on every EVM chain, so the selector
// works per family; it only shows up when there are wallets of both kinds.
let _rcvFam = 'evm';
function _rcvSolOk() {
  try { return !!(window.SOL && SOL.ui && SOL.ui.rcvGroups && SOL.ui.rcvGroups().length); } catch (_) { return false; }
}
function _rcvIsSol() { return _rcvFam === 'sol' && _rcvSolOk(); }

function _receiveSetupNetwork(evmOk, solOk, wantFam) {
  const wrap = document.getElementById('receive-net-wrap');
  const sel = document.getElementById('receive-net-select');
  _rcvFam = (wantFam === 'sol' && solOk) || !evmOk ? 'sol' : 'evm';
  if (wrap) wrap.style.display = (evmOk && solOk) ? '' : 'none';
  if (sel) {
    sel.innerHTML = '';
    [['evm', 'EVM networks', evmOk], ['sol', 'Solana', solOk]].forEach(([v, t, ok]) => {
      if (!ok) return;
      const opt = document.createElement('option');
      opt.value = v; opt.textContent = t;
      sel.appendChild(opt);
    });
    sel.value = _rcvFam;
  }
  _receiveApplyFamilyText();
}

function _receiveApplyFamilyText() {
  const sol = _rcvIsSol();
  const lbl = document.getElementById('receive-addr-label');
  const note = document.getElementById('receive-note');
  if (lbl) lbl.textContent = sol ? 'SOLANA ADDRESS' : 'EVM ADDRESS';
  if (note) note.textContent = sol
    ? 'Only send SOL and Solana (SPL) tokens to this address.'
    : 'Same address works on Base, Ethereum, Arbitrum and other EVM networks.';
}

function receiveOnNetworkChange() {
  const v = document.getElementById('receive-net-select')?.value;
  _rcvFam = (v === 'sol') ? 'sol' : 'evm';
  _receiveApplyFamilyText();
  if (_rcvIsSol()) { _receivePopulateSolGroups(); }
  else { const groups = loadWalletGroups(); if (groups.length) _receiveEvmDefault(groups); }
  haptic();
}

function _receivePopulateSolGroups(selId) {
  const groupSel = document.getElementById('receive-group-select');
  if (groupSel) groupSel.innerHTML = '';
  const gs = SOL.ui.rcvGroups();
  const cur = SOL.ui.rcvSelected();
  const target = selId || ((cur && gs.some(g => g.id === cur.groupId)) ? cur.groupId : (gs[0] && gs[0].id));
  gs.forEach(g => {
    const opt = document.createElement('option');
    opt.value = g.id;
    opt.textContent = g.name + ' (' + g.count + ')';
    if (g.id === target) opt.selected = true;
    groupSel.appendChild(opt);
  });
  if (groupSel && target) groupSel.value = target;
  _receivePopulateSolWallets(target, selId ? null : (cur && cur.address));
}

function _receivePopulateSolWallets(groupId, targetAddr) {
  const walletSel = document.getElementById('receive-wallet-select');
  if (walletSel) walletSel.innerHTML = '';
  const ws = SOL.ui.rcvWallets(groupId);
  ws.forEach(w => {
    const opt = document.createElement('option');
    opt.value = w.address; // a public address, never a key
    opt.textContent = w.label + '  ' + w.address.slice(0, 6) + '...' + w.address.slice(-4);
    walletSel.appendChild(opt);
  });
  if (walletSel && ws.length) walletSel.value = (targetAddr && ws.some(w => w.address === targetAddr)) ? targetAddr : ws[0].address;
  _receiveUpdateQR();
}

// The wallet the Home pill uses decides the group that opens first (EVM side)
function _receiveEvmDefault(groups) {
  // ── FIX: hw-group-pill এর active wallet (hwSelectedKey) use করো ──
  // hwSelectedKey = home pill এ যেই wallet connect/selected আছে সেটার private key
  const pillKey = (typeof hwSelectedKey !== 'undefined' && hwSelectedKey) ? hwSelectedKey : null;

  // pillKey থেকে group খোঁজো
  let targetGroupId = groups[0].id;
  if (pillKey) {
    const pillGroup = groups.find(g => g.keys && g.keys.includes(pillKey));
    if (pillGroup) targetGroupId = pillGroup.id;
  }

  // pillKey সহ pass করো — _receivePopulateWallets options populate করার পরেই select করবে
  _receivePopulateGroups(groups, targetGroupId, pillKey);
}

function openReceiveModal() {
  const groups = loadWalletGroups();
  const noWallet = document.getElementById('receive-no-wallet');
  const section  = document.getElementById('receive-wallet-section');
  const solOk = _rcvSolOk();
  // The Home pill on Solana opens the Receive modal on Solana
  const startSol = !!(window.SOL && SOL.home && SOL.home.isActive && SOL.home.isActive());

  if (groups.length === 0 && !solOk) {
    if (noWallet) noWallet.style.display = 'block';
    if (section) section.style.display = 'none';
  } else {
    if (noWallet) noWallet.style.display = 'none';
    if (section) section.style.display = 'block';
    _receiveSetupNetwork(groups.length > 0, solOk, startSol ? 'sol' : 'evm');
    if (_rcvIsSol()) _receivePopulateSolGroups();
    else _receiveEvmDefault(groups);
  }

  document.getElementById('receive-overlay')?.classList.add('open');
  // Reset any stale inline transform left by swipe-to-close gesture
  const _rcvModalEl = document.querySelector('#receive-overlay .send-modal');
  if (_rcvModalEl) _rcvModalEl.style.transform = '';
  haptic();
}

function openReceiveForGroup(groupId) {
  const groups = loadWalletGroups();
  const noWallet = document.getElementById('receive-no-wallet');
  const section  = document.getElementById('receive-wallet-section');

  if (groups.length === 0) {
    if (noWallet) noWallet.style.display = 'block';
    if (section) section.style.display = 'none';
  } else {
    if (noWallet) noWallet.style.display = 'none';
    if (section) section.style.display = 'block';
    _receiveSetupNetwork(true, _rcvSolOk(), 'evm');
    _receivePopulateGroups(groups, groupId);
  }

  // Close wgm-overlay first, then open receive
  document.getElementById('wgm-overlay')?.classList.remove('open');
  setTimeout(() => {
    document.getElementById('receive-overlay')?.classList.add('open');
    // Reset any stale inline transform left by swipe-to-close gesture
    const _rcvModalEl2 = document.querySelector('#receive-overlay .send-modal');
    if (_rcvModalEl2) _rcvModalEl2.style.transform = '';
  }, 220);
  haptic();
}

function closeReceiveModal() {
  document.getElementById('receive-overlay')?.classList.remove('open');
  haptic();
}

function _receivePopulateGroups(groups, selectedGroupId, targetKey) {
  const groupSel = document.getElementById('receive-group-select');
  if (groupSel) groupSel.innerHTML = '';
  groups.forEach(g => {
    const opt = document.createElement('option');
    opt.value = g.id;
    if (opt) opt.textContent = g.name + ' (' + g.keys.length + ')';
    if (g.id === selectedGroupId) opt.selected = true;
    groupSel.appendChild(opt);
  });
  _receivePopulateWallets(selectedGroupId, targetKey);
}

function _receivePopulateWallets(groupId, targetKey) {
  const groups = loadWalletGroups();
  const g = groups.find(x => x.id === groupId);
  const walletSel = document.getElementById('receive-wallet-select');
  if (walletSel) walletSel.innerHTML = '';
  if (!g) return;
  g.keys.forEach((k, i) => {
    try {
      const addr = new ethers.Wallet(k).address;
      const opt = document.createElement('option');
      opt.value = k;
      if (opt) opt.textContent = ((window.WDU && (WDU.labelFor(g, i) || WDU.defaultName(g, i))) || ('Wallet ' + (i+1))) + '  ' + addr.slice(0,6) + '...' + addr.slice(-4);
      walletSel.appendChild(opt);
    } catch {}
  });
  // targetKey দেওয়া থাকলে options populate হওয়ার পরেই সেটা select করো
  if (targetKey && walletSel && Array.from(walletSel.options).some(o => o.value === targetKey)) {
    walletSel.value = targetKey;
  }
  _receiveUpdateQR();
}

function receiveOnGroupChange() {
  const groupId = document.getElementById('receive-group-select')?.value;
  if (_rcvIsSol()) { _receivePopulateSolWallets(groupId); return; }
  // User manually changed group — targetKey নেই, first wallet দেখাবে
  _receivePopulateWallets(groupId);
}

function receiveOnWalletChange() {
  _receiveUpdateQR();
}

function _receiveUpdateQR() {
  const walletSel = document.getElementById('receive-wallet-select');
  const pk = walletSel.value;
  if (!pk) return;
  let addr = '';
  if (_rcvIsSol()) addr = pk; // the option value is the bare base58 address
  else { try { addr = new ethers.Wallet(pk).address; } catch { return; } }

  (document.getElementById('receive-addr-text') || {}).textContent = addr;

  // Generate QR
  const canvas = document.getElementById('receive-qr-canvas');
  if (canvas) canvas.innerHTML = '';
  _receiveQRInstance = null;
  try {
    _receiveQRInstance = new QRCode(canvas, {
      text: addr,
      width: 200,
      height: 200,
      colorDark: '#000000',
      colorLight: '#ffffff',
      correctLevel: QRCode.CorrectLevel.M,
    });
  } catch(e) {
    if (canvas) canvas.innerHTML = '<div style="font-size:11px;color:#999;text-align:center;">QR unavailable</div>';
  }
}

function receiveCopyAddress() {
  const addr = document.getElementById('receive-addr-text')?.textContent;
  if (!addr) return;
  navigator.clipboard?.writeText(addr).catch(() => {
    const ta = document.createElement('textarea');
    ta.value = addr; document.body.appendChild(ta);
    ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
  });
  const btn = document.getElementById('receive-copy-btn');
  if (!btn) return;
  const orig = btn.innerHTML;
  btn.classList.add('copied');
  btn.innerHTML = '<span class="material-icons-round">check</span><span>COPIED</span>';
  setTimeout(() => {
    btn.classList.remove('copied');
    if (btn) btn.innerHTML = orig;
  }, 2000);
  showToast('Address copied!', 'content_copy');
  haptic();
}

function receiveShareAddress() {
  const addr = document.getElementById('receive-addr-text')?.textContent;
  if (!addr) return;
  if (navigator.share) {
    navigator.share({ title: _rcvIsSol() ? 'My Solana Address' : 'My EVM Address', text: addr }).catch(() => {});
  } else {
    receiveCopyAddress();
  }
  haptic();
}

