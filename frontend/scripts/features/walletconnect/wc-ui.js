// ── WalletConnect sheets ──────────────────────────────────────
// One bottom-sheet container (#wc-overlay > #wc-sheet) renders the WalletConnect management screens:
// connecting spinner, connect-confirm, connected apps, project-id setup.
// Requests that ask for an answer (sign, typed data, transaction, add network) do NOT have a sheet of their own: they use
// the same confirmation sheet as the in-app browser (_w3sBody + _openModal, see section 3 below), so every dApp request
// looks and behaves the same (slide to confirm, Reject, Reject all) and shares one queue.
// Engine calls (wc-engine.js): wcApproveProposal, wcRejectProposal, wcExecuteRequest, wcDisconnect ...
var WCUI = { screen: null, state: null, queue: [], busy: false };

function _wcEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function _wcShort(a) { a = String(a || ''); return a.length > 14 ? a.slice(0, 6) + '...' + a.slice(-4) : a; }
function _wcHost(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return String(u || ''); } }

function _wcDappIcon(peer, size) {
  var icon = peer && peer.icons && peer.icons.filter(function (i) { return /^https:\/\//i.test(i); })[0];
  var letter = _wcEsc(((peer && peer.name) || '?').trim().charAt(0).toUpperCase() || '?');
  var cls = 'wc-dapp-ico' + (size === 'sm' ? ' sm' : '');
  if (!icon) return '<div class="' + cls + '"><span>' + letter + '</span></div>';
  return '<div class="' + cls + '"><span>' + letter + '</span><img src="' + _wcEsc(icon) + '" alt="" referrerpolicy="no-referrer" ' +
         'onerror="this.remove()" onload="this.previousSibling.style.display=\'none\'"></div>';
}

function _wcVerifyBadge(v, peer) {
  var host = _wcHost(peer && peer.url);
  if (v && (v.isScam || v.validation === 'INVALID')) {
    return { level: 'bad', html: '<div class="wc-badge bad"><span class="material-icons-round">gpp_bad</span>' + (v.isScam ? 'Flagged as malicious' : 'Domain does not match') + '</div>',
             warn: v.isScam ? 'This site is flagged as malicious. Do not connect.' : 'The site that showed this QR code does not match the app it claims to be. It may be a phishing site.' };
  }
  if (v && v.validation === 'VALID') return { level: 'ok', html: '<div class="wc-badge ok"><span class="material-icons-round">verified_user</span>Verified</div>', warn: '' };
  return { level: 'warn', html: '<div class="wc-badge warn"><span class="material-icons-round">help_outline</span>Unverified</div>', warn: '' };
}

function _wcChainChip(cid) {
  var id = parseInt(String(cid).split(':')[1], 10);
  var name = (typeof _getChainName === 'function') ? _getChainName(id) : ('Chain ' + id);
  var logo = (typeof _resolveChainLogoUri === 'function') ? _resolveChainLogoUri(id) : '';
  var emo = (typeof _resolveChainEmoji === 'function') ? _resolveChainEmoji(id) : '🔗';
  return '<span class="wc-chip"><span class="wc-chip-ico"><span>' + _wcEsc(emo) + '</span>' +
    (logo ? '<img src="' + _wcEsc(logo) + '" alt="" onerror="this.remove()" onload="this.previousSibling.style.display=\'none\'">' : '') +
    '</span>' + _wcEsc(name) + '</span>';
}

// Solana methods an app may ask for that One Wallet does not handle, as plain words (the method name stays in brackets)
var WC_SOL_FEATURE_NAMES = { solana_signIn: 'Sign in with Solana', solana_getAccounts: 'account list' };
function _wcSolFeatureName(m) { m = String(m); return WC_SOL_FEATURE_NAMES[m] ? WC_SOL_FEATURE_NAMES[m] + ' (' + m + ')' : m; }

// A Solana network as a chip (only mainnet is offered)
function _wcSolChip() {
  return '<span class="wc-chip"><span class="wc-chip-ico"><span>◎</span></span>Solana</span>';
}

// ── sheet plumbing ──
function _wcOpen(screen, html, state) {
  var ov = document.getElementById('wc-overlay'), sh = document.getElementById('wc-sheet');
  if (!ov || !sh) return;
  WCUI.screen = screen; WCUI.state = state || null;
  sh.innerHTML = '<div class="wc-grab"></div>' + html;
  ov.classList.add('open');
  if (typeof haptic === 'function') haptic();
}
function _wcRender(html) {
  var sh = document.getElementById('wc-sheet');
  if (sh) sh.innerHTML = '<div class="wc-grab"></div>' + html;
}
function wcCloseSheet() {
  // Whatever closes a request / connect / add-network sheet WITHOUT answering it (any code path, not only the buttons)
  // rejects it: the app must never be left waiting for an answer nobody can give any more. The answering paths mark the
  // state `_answered` first; a send in progress (busy) is never rejected.
  var _pend = (!WCUI.busy && WCUI.state && !WCUI.state._answered) ? _wcRejectCurrent() : null;
  var ov = document.getElementById('wc-overlay');
  if (ov) ov.classList.remove('open');
  WCUI.screen = null; WCUI.state = null; WCUI.busy = false;
  if (_pend) { try { _pend(); } catch (e) {} }
  var next = WCUI.queue.shift();
  if (next) setTimeout(next, 280);
}
// rejectFn (optional): how to answer this entry with a rejection if the user taps "Reject all" or closes everything.
function _wcEnqueueOrRun(fn, rejectFn) {
  if (rejectFn) fn.rejectFn = rejectFn;
  if (WCUI.screen && WCUI.screen !== 'connecting') { WCUI.queue.push(fn); _wcUpdateRejectAll(); return; }
  fn();
}
// Connect proposals that wait behind the sheet that is open now
function _wcWaitingCount() { return WCUI.queue.filter(function (f) { return f && f.rejectFn; }).length; }
// "Reject all (N)" under the open connect sheet while more than one proposal is waiting; N counts the open one too.
function _wcUpdateRejectAll() {
  var old = document.getElementById('wc-rejall'); if (old && old.parentNode) old.parentNode.removeChild(old);
  var sh = document.getElementById('wc-sheet'); if (!sh) return;
  if (WCUI.screen !== 'connect' || WCUI.busy) return;
  var n = _wcWaitingCount(); if (n < 1) return;
  var row = document.createElement('div');
  row.id = 'wc-rejall'; row.className = 'wc-actions'; row.style.marginTop = '8px';
  row.innerHTML = '<button class="wc-btn ghost" onclick="WCUI.rejectAll()">Reject all (' + (n + 1) + ')</button>';
  sh.appendChild(row);
}
// How to answer the entry that is on screen with a rejection (null when it is not a proposal that waits for an answer)
function _wcRejectCurrent() {
  var st = WCUI.state; if (!st) return null;
  if (WCUI.screen === 'connect') {
    var proposal = st.proposal, unsupported = wcIsUnsupported(st.info);
    return function () { wcRejectProposal(proposal, unsupported); };
  }
  return null;
}
WCUI.rejectAll = function () {
  if (WCUI.busy) return;
  var cur = _wcRejectCurrent();
  var keep = [], drop = [];
  WCUI.queue.forEach(function (f) { (f && f.rejectFn ? drop : keep).push(f); });
  WCUI.queue = keep;                  // screens that are not proposals (connected apps, ...) stay queued
  if (WCUI.state) WCUI.state._answered = true;
  wcCloseSheet();
  if (cur) { try { cur(); } catch (e) {} }
  drop.forEach(function (f) { try { f.rejectFn(); } catch (e) {} });
};
// Back button / tap outside: treated as "reject" on the connect screen
function wcUiBack() {
  if (WCUI.busy) return;
  if (WCUI.screen === 'connect') return WCUI.reject();
  wcCloseSheet();
}

// ── 1. Connecting ──
function wcShowConnecting() {
  if (WCUI.screen) return;
  _wcOpen('connecting',
    '<div class="wc-center"><div class="wc-spin"></div><div class="wc-h">Connecting...</div>' +
    '<div class="wc-sub">Waiting for the app to respond</div>' +
    '<button class="wc-btn ghost" onclick="wcCloseSheet()">Cancel</button></div>');
}
function wcHideConnecting(onlyIfShowing) {
  if (WCUI.screen !== 'connecting') return false;
  wcCloseSheet(); return true;
}

// ── 2. Connect confirm ──
function wcShowConnectSheet(proposal, info) {
  _wcEnqueueOrRun(function () {
    if (WCUI.screen === 'connecting') { var ov = document.getElementById('wc-overlay'); if (ov) ov.classList.remove('open'); WCUI.screen = null; }
    var all = _wcAllWallets(), solAll = (typeof _wcSolWallets === 'function') ? _wcSolWallets() : [];
    var home = (typeof _wcHomeAddress === 'function') ? _wcHomeAddress() : null;
    var solHome = (typeof _wcSolHomeAddress === 'function') ? _wcSolHomeAddress() : null;
    var st = { proposal: proposal, info: info, wallets: all, solWallets: solAll,
               address: home || (all[0] && all[0].address) || null, solAddress: solHome || (solAll[0] && solAll[0].address) || null, picker: false };
    _wcOpen('connect', '', st);
    _wcRenderConnect();
  }, function () { wcRejectProposal(proposal, wcIsUnsupported(info)); });
}
// One wallet row (and its picker) for a family: 'evm' or 'sol'
function _wcWalletCard(fam, st, title) {
  var list = fam === 'sol' ? st.solWallets : st.wallets, addr = fam === 'sol' ? st.solAddress : st.address;
  var w = list.filter(function (x) { return x.address === addr; })[0];
  var open = st.picker === fam;
  var row = w
    ? '<div class="wc-card wc-tap" onclick="WCUI.togglePicker(\'' + fam + '\')"><div class="wc-wicon"><span class="material-icons-round">account_balance_wallet</span></div>' +
      '<div class="wc-grow"><div class="wc-k">' + _wcEsc(title) + '</div><div class="wc-v">' + _wcEsc(w.group + ' · ' + w.label) + '</div><div class="wc-mono">' + _wcEsc(_wcShort(w.address)) + '</div></div>' +
      '<span class="material-icons-round wc-chev">' + (open ? 'expand_less' : 'expand_more') + '</span></div>'
    : '<div class="wc-card"><div class="wc-v">' + (fam === 'sol' ? 'No Solana wallet available' : 'No wallet available') + '</div></div>';
  var picker = '';
  if (open) {
    picker = '<div class="wc-picker">' + list.map(function (x, i) {
      return '<div class="wc-pick' + (x.address === addr ? ' sel' : '') + '" onclick="WCUI.pick(' + i + ',\'' + fam + '\')">' +
        '<div class="wc-grow"><div class="wc-v">' + _wcEsc(x.group + ' · ' + x.label) + '</div><div class="wc-mono">' + _wcEsc(_wcShort(x.address)) + '</div></div>' +
        (x.address === addr ? '<span class="material-icons-round">check</span>' : '') + '</div>';
    }).join('') + '</div>';
  }
  return row + picker;
}
function _wcRenderConnect() {
  var st = WCUI.state; if (!st) return;
  var peer = st.proposal.params.proposer.metadata || {};
  var vb = _wcVerifyBadge(st.proposal.verifyContext && st.proposal.verifyContext.verified, peer);
  var info = st.info;
  var solApproved = info.solApprovedChains || [], solRequired = info.solRequiredChains || [], solMissing = info.solMissingRequired || [], solUnsup = info.solUnsupported || [];
  var showSol = solApproved.length > 0 || solRequired.length > 0;
  var showEvm = !showSol || info.approvedChains.length > 0 || info.requiredChains.length > 0;
  var plan = wcPlanApproval(info, st.address, st.solAddress, _wcSupportedChainIds()[0]);
  var blocked = !!plan.blocked;

  var chains = info.approvedChains.length ? info.approvedChains : [];
  var chipHtml = chains.map(_wcChainChip).join('') + (showSol && solApproved.length ? _wcSolChip() : '');
  var missingHtml = info.missingRequired.map(function (c) {
    var id = parseInt(c.split(':')[1], 10); return '<span class="wc-chip miss"><span class="material-icons-round">error_outline</span>' + _wcEsc((typeof _getChainName === 'function') ? _getChainName(id) : c) + '</span>';
  }).join('') + solMissing.map(function (c) {
    return '<span class="wc-chip miss"><span class="material-icons-round">error_outline</span>Solana network ' + _wcEsc(_wcShort(String(c).split(':')[1] || c)) + '</span>';
  }).join('');

  var cards = '';
  if (showEvm) cards += _wcWalletCard('evm', st, showSol ? 'EVM wallet' : 'Wallet');
  if (showSol) cards += _wcWalletCard('sol', st, 'Solana wallet');

  var warn = '';
  if (vb.warn) warn = '<div class="wc-warn bad"><span class="material-icons-round">warning_amber</span><div>' + _wcEsc(vb.warn) + '</div></div>';
  function note(t) { return '<div class="wc-warn"><span class="material-icons-round">info</span><div>' + _wcEsc(t) + '</div></div>'; }
  if (plan.blocked === 'network') {
    if (info.missingRequired.length) warn += note('This app needs a network that is not added in One Wallet. Add it from Home > network picker, then scan again.');
    if (solMissing.length) warn += note('This app needs a Solana network that One Wallet does not offer. One Wallet supports Solana mainnet only.');
  } else if (plan.blocked === 'unsupported') {
    if (info.unsupportedNamespaces.length) warn += note('This app needs a blockchain that One Wallet does not support (' + info.unsupportedNamespaces.join(', ') + ').');
    if (solUnsup.length) warn += note('This app needs Solana features that One Wallet does not support (' + solUnsup.map(_wcSolFeatureName).join(', ') + ').');
  } else if (plan.blocked === 'evmwallet') {
    warn += note('This app needs an EVM wallet. Add one in One Wallet, then scan again.');
  } else if (plan.blocked === 'solwallet' || (plan.blocked === 'nowallet' && showSol && !st.solAddress)) {
    warn += note('Add a Solana wallet in One Wallet, then scan again.');
  } else if (plan.blocked === 'nowallet') {
    warn += note('Add a wallet in One Wallet first, then scan again.');
  }

  _wcRender(
    '<div class="wc-head">' + _wcDappIcon(peer) +
      '<div class="wc-h">' + _wcEsc(peer.name || 'Unknown app') + '</div>' +
      '<div class="wc-sub">wants to connect to your wallet</div>' +
      '<div class="wc-host">' + _wcEsc(_wcHost(peer.url)) + '</div>' + vb.html +
    '</div>' + warn +
    cards +
    '<div class="wc-card col"><div class="wc-k">Networks</div><div class="wc-chips">' + (chipHtml || '<span class="wc-sub">Default network</span>') + missingHtml + '</div></div>' +
    '<div class="wc-card col"><div class="wc-k">This app will be able to</div>' +
      '<div class="wc-perm"><span class="material-icons-round ok">check_circle</span>See your wallet address</div>' +
      '<div class="wc-perm"><span class="material-icons-round ok">check_circle</span>Ask you to approve transactions and signatures</div>' +
      '<div class="wc-perm no"><span class="material-icons-round">cancel</span>Cannot move funds without your approval</div></div>' +
    '<div class="wc-actions"><button class="wc-btn ghost" onclick="WCUI.reject()">Reject</button>' +
    '<button id="wc-go" class="wc-btn ' + (vb.level === 'bad' ? 'danger' : 'primary') + '"' + (blocked ? ' disabled' : '') + ' onclick="WCUI.approve()">' +
    (vb.level === 'bad' ? 'Connect anyway' : 'Connect') + '</button></div>');
  _wcUpdateRejectAll();
}
// fam: 'evm' (default) or 'sol'
WCUI.togglePicker = function (fam) {
  var st = WCUI.state; if (!st) return;
  fam = fam === 'sol' ? 'sol' : 'evm';
  st.picker = (st.picker === fam ? false : fam); _wcRenderConnect();
};
WCUI.pick = function (i, fam) {
  var st = WCUI.state; if (!st) return;
  if (fam === 'sol') { if (st.solWallets[i]) st.solAddress = st.solWallets[i].address; }
  else if (st.wallets[i]) st.address = st.wallets[i].address;
  st.picker = false; _wcRenderConnect();
};
WCUI.reject = async function () {
  var st = WCUI.state; if (!st || WCUI.busy) return;
  var unsupported = wcIsUnsupported(st.info);
  st._answered = true;
  wcCloseSheet();
  wcRejectProposal(st.proposal, unsupported);
};
WCUI.approve = async function () {
  var st = WCUI.state; if (!st || WCUI.busy) return;
  WCUI.busy = true;
  var b = document.getElementById('wc-go'); if (b) { b.disabled = true; b.innerHTML = '<span class="wc-spin sm"></span>'; }
  try {
    await wcApproveProposal(st.proposal, st.info, st.address, st.solAddress);
    var name = (st.proposal.params.proposer.metadata || {}).name || 'app';
    st._answered = true;
    WCUI.busy = false; wcCloseSheet();
    _wcToast('Connected to ' + name, 'link');
  } catch (e) {
    WCUI.busy = false;
    var msg = String((e && e.message) || e).slice(0, 120);
    _wcToast('Could not connect: ' + msg, 'error');
    if (b) { b.disabled = false; b.textContent = 'Connect'; }
  }
};

// ── 3. Sign / transaction / add-network requests: the in-app browser's confirmation sheet ──
// The content is built by _w3sBody (web3-confirm-sheet.js) and shown by _openModal (web3-modal-open-close-and-approve.js):
// hero, site pill, details card, note, slide-to-confirm + Reject, "Reject all (N)", and one queue shared with the in-app
// browser's own requests. `inPage` keeps it in the wallet page's overlay (the native sheet only knows the browser's requests).
var _wcReqSeq = 0;
// Numeric (the Java bridge reads sheet ids as ints) and far above the ids the in-app browser hands out.
function _wcNextReqId() { _wcReqSeq = (_wcReqSeq + 1) % 99999999; return 2000000000 + _wcReqSeq; }

function _wcDecodeMsg(m) {
  try {
    if (typeof m === 'string' && /^0x([0-9a-fA-F]{2})*$/.test(m)) return new TextDecoder('utf-8', { fatal: false }).decode(ethers.getBytes(m));
  } catch (e) {}
  return String(m);
}

// The app's name and the WalletConnect domain check as two rows of the details card (+ a red note when it looks like phishing)
function _wcVerifyRows(ctx) {
  var peer = ctx.peer || {}, vb = _wcVerifyBadge(ctx.verified, peer), v = ctx.verified;
  var label = vb.level === 'bad' ? (v && v.isScam ? 'Flagged as malicious' : 'Domain does not match') : (vb.level === 'ok' ? 'Verified' : 'Unverified');
  return {
    level: vb.level, warn: vb.warn,
    rows: [['App', (peer.name || 'App') + ' (app-reported)'], ['Domain check', label, { b: true, c: vb.level === 'bad' ? 'red' : (vb.level === 'ok' ? 'green' : '') }]]
  };
}

// Opens `o` = { spec, actionLabel, approveLabel, tone, onApprove } for a WalletConnect request, or queues it behind the one on screen.
function _wcOpenConfirm(ctx, o) {
  var peer = ctx.peer || {};
  var reqId = _wcNextReqId();
  var rej = function () { _wcRespondError(ctx.topic, ctx.id, 4001, 'User rejected'); };
  if (typeof _w3sBody !== 'function' || typeof _openModal !== 'function') { rej(); return; }
  var open = function () {
    _openModal({
      reqId: reqId, method: ctx.method, actionLabel: o.actionLabel, siteHost: _wcHost(peer.url) || 'WalletConnect',
      bodyHtml: _w3sBody(o.spec), tone: o.tone, approveLabel: o.approveLabel,
      inPage: true, isWc: true, keepOpenOnError: true,
      onApprove: o.onApprove, onReject: rej
    });
  };
  open.isWc = true;
  if (typeof _w3mIsBusy === 'function' && _w3mIsBusy()) _w3mQueuePush(reqId, rej, open); else open();
}

function wcShowRequestSheet(ctx) {
  var peer = ctx.peer || {};
  var vr = _wcVerifyRows(ctx), bad = vr.level === 'bad';
  var chainName = (typeof _getChainName === 'function') ? _getChainName(ctx.chainId) : ('Chain ' + ctx.chainId);
  var from = [['Wallet', (typeof _w3sWalletValue === 'function') ? _w3sWalletValue(ctx.from) : String(ctx.from || '')]];
  var spec, tone = 'info', btn = 'Sign', label = ctx.method;

  if (ctx.method === 'personal_sign') {
    var a0 = String(ctx.params[0] || ''), a1 = String(ctx.params[1] || '');
    var m = /^0x[0-9a-fA-F]{40}$/.test(a1) ? a0 : (/^0x[0-9a-fA-F]{40}$/.test(a0) ? a1 : a0);
    var msg = _wcDecodeMsg(m);
    spec = {
      ic: 'signature', tone: 'info', ttl: 'Sign message', sub: 'Proves you own this wallet. No gas and no transaction.', net: chainName,
      rows: vr.rows.concat(from, [['Message', msg.slice(0, 1500) + (msg.length > 1500 ? '\n...' : ''), { code: 1 }]]),
      note: 'Only sign on sites you opened yourself.', nt: 'info'
    };
  } else if (ctx.method.indexOf('eth_signTypedData') === 0) {
    var typed = {}; try { typed = typeof ctx.params[1] === 'string' ? JSON.parse(ctx.params[1]) : ctx.params[1]; } catch (e) {}
    var dom = (typed && typed.domain) || {};
    var pretty = ''; try { pretty = JSON.stringify((typed && typed.message) || typed, null, 2); } catch (e) { pretty = ''; }
    var perm = /permit|approval|order|seaport/i.test((typed && typed.primaryType) || '');
    var trows = vr.rows.concat(from);
    if (dom.name) trows.push(['Contract', String(dom.name)]);
    if (typed && typed.primaryType) trows.push(['Type', String(typed.primaryType)]);
    trows.push(['Data', pretty.slice(0, 1500) + (pretty.length > 1500 ? '\n...' : ''), { code: 1 }]);
    tone = perm ? 'warn' : 'info';
    spec = {
      ic: perm ? 'certificate' : 'signature', tone: tone, ttl: 'Sign data', sub: perm ? 'This signature can give permission over your tokens.' : 'No gas and no transaction.', net: chainName,
      rows: trows,
      note: perm ? 'This signature can give another address permission over your tokens. Make sure you trust this app.' : 'Only sign data you understand.', nt: perm ? 'warn' : 'info'
    };
  } else {
    // eth_sendTransaction
    var t = ctx.params[0] || {};
    var sym = (typeof _getChainSymbol === 'function') ? _getChainSymbol(ctx.chainId) : 'ETH';
    var val = (typeof _fmtValue === 'function') ? _fmtValue(t.value, ctx.chainId) : (t.value || '0');
    var data = String(t.data || t.input || '0x');
    var sel = data.length >= 10 ? data.slice(0, 10).toLowerCase() : '';
    var fn = WC_FN_NAMES[sel];
    var xrows = vr.rows.concat(from);
    xrows.push(['To', _wcShort(t.to || 'New contract'), { mo: 1 }]);
    if (val !== '0' || data === '0x') xrows.push(['Value', val + ' ' + sym, { b: true }]);
    if (data !== '0x') xrows.push(['Action', fn ? fn + '()' : 'Contract call (' + (sel || 'data') + ')']);
    var note = 'Network fees are paid from your wallet balance.', nt = 'info', ic = data === '0x' ? 'arrow-up-right' : 'code';
    if (sel === '0x095ea7b3' && data.length >= 138) {
      var amt = BigInt('0x' + data.slice(74, 138));
      xrows.push(['Spender', _wcShort('0x' + data.slice(34, 74)), { mo: 1 }]);
      if (amt >= (1n << 200n)) { note = 'Unlimited token approval: this lets the spender use ALL of that token in your wallet.'; nt = 'danger'; ic = 'lock-open'; }
    } else if (sel === '0xa22cb465') {
      note = 'This gives the operator access to ALL your NFTs in this collection.'; nt = 'danger'; ic = 'lock-open';
    }
    tone = nt === 'danger' ? 'danger' : 'info';
    btn = 'Confirm';
    spec = { ic: ic, tone: tone, ttl: 'Confirm transaction', sub: 'Sent from your wallet when you confirm.', net: chainName, rows: xrows, note: note, nt: nt, fee: 'Network fee is paid from your wallet balance.' };
    // While the user reads the sheet, warm the gas engine so "Confirm" has fewer network calls left.
    try { if (window.OneGas && window.OneGas.prewarm) window.OneGas.prewarm(Number(ctx.chainId), null); } catch (e) {}
    label = 'SEND TX';
  }

  // A suspicious domain turns the sheet red and puts the reason first
  if (bad) { tone = 'danger'; spec.tone = 'danger'; spec.note = vr.warn; spec.nt = 'danger'; btn = (btn === 'Sign' ? 'Sign' : 'Confirm') + ' anyway'; }

  _wcOpenConfirm(ctx, {
    spec: spec, actionLabel: label, approveLabel: btn, tone: tone,
    onApprove: async function () {
      var result;
      try { result = await wcExecuteRequest(ctx); }
      catch (e) { throw new Error(String((e && (e.w3Retryable !== undefined ? e.message : (e.shortMessage || e.message))) || e).slice(0, 320)); }
      await _wcRespond(ctx.topic, ctx.id, result);
      if (ctx.method === 'eth_sendTransaction') _wcToast('Transaction sent: ' + _wcShort(result), 'send');
      else _wcToast('Signed', 'draw');
    }
  });
}

// ── 4. wallet_addEthereumChain: confirm a network an app wants to add ──
function wcShowAddChainSheet(ctx, c) {
  var vr = _wcVerifyRows(ctx), bad = vr.level === 'bad';
  var rows = vr.rows.concat([
    ['Name', c.name + ' (app-reported)'],
    ['Chain ID', String(c.chainId), { mo: 1 }],
    ['Currency', c.symbol],
    ['RPC', c.rpcs[0], { mo: 1 }]
  ]);
  if (c.rpcs.length > 1) rows.push(['More RPCs', String(c.rpcs.length - 1)]);
  if (c.explorer) rows.push(['Explorer', c.explorer, { mo: 1 }]);
  var tone = bad ? 'danger' : 'warn';
  var spec = {
    ic: 'plus', tone: tone, ttl: 'Add network', sub: 'Network details come from the app. Only add networks you trust.', net: 'New', rows: rows,
    note: bad ? vr.warn : 'A bad RPC can show wrong balances and see your wallet address and activity.', nt: bad ? 'danger' : 'warn'
  };
  _wcOpenConfirm(ctx, {
    spec: spec, actionLabel: 'ADD NETWORK', approveLabel: bad ? 'Add network anyway' : 'Add network', tone: tone,
    onApprove: async function () {
      try { await wcApplyAddChain(ctx, c); }
      catch (e) { throw new Error(String((e && e.message) || e).slice(0, 160)); }
      _wcToast('Network added: ' + c.name, 'add_circle');
    }
  });
}

// ── 5. Connected apps (each app has its own network) ──
function wcOpenSessions() {
  _wcEnqueueOrRun(function () {
    _wcOpen('sessions', '', { pick: null });
    _wcRenderSessions();
    if (wcGetProjectId()) wcInit().then(function () { if (WCUI.screen === 'sessions') _wcRenderSessions(); }).catch(function () {});
  });
}
function _wcRenderSessions() {
  if (WCUI.screen !== 'sessions') return;
  var st = WCUI.state || (WCUI.state = { pick: null });
  var sup = _wcSupportedChainIds();
  var items = wcListSessions().map(function (s) {
    var p = (s.peer && s.peer.metadata) || {}, evmA = wcSessionAddress(s), solA = wcSessionSolAddress(s);
    var addr = [evmA, solA].filter(Boolean).map(_wcShort).join(' · ');
    var chains = wcSessionChains(s, sup), active = wcGetSessionChain(s), topic = _wcEsc(s.topic);
    var multi = chains.length > 1, open = multi && st.pick === s.topic;
    var net = active ? '<div class="wc-net' + (multi ? ' wc-tap' : '') + '"' + (multi ? ' onclick="WCUI.toggleChains(\'' + topic + '\')"' : '') + '>' +
      '<span class="wc-k">Network</span><span class="wc-net-r">' + _wcChainChip('eip155:' + active) +
      (multi ? '<span class="material-icons-round wc-chev">' + (open ? 'expand_less' : 'expand_more') + '</span>' : '') + '</span></div>' : '';
    var solNet = solA ? '<div class="wc-net"><span class="wc-k">Network</span><span class="wc-net-r">' + _wcSolChip() + '</span></div>' : '';
    // Solana account of this app: tap to give the app another Solana wallet of this app (only when there is a choice)
    var solRow = '', solPick = '';
    if (solA) {
      var solList = (typeof _wcSolWallets === 'function') ? _wcSolWallets() : [];
      var curW = solList.filter(function (w) { return w.address === solA; })[0];
      var sOpen = st.solPick === s.topic, canPick = solList.length > 1 && !!curW;
      solRow = '<div class="wc-net' + (canPick ? ' wc-tap' : '') + '"' + (canPick ? ' onclick="WCUI.toggleSol(\'' + topic + '\')"' : '') + '>' +
        '<span class="wc-k">Solana wallet</span><span class="wc-net-r"><span class="wc-v">' +
        _wcEsc(curW ? (curW.group + ' · ' + curW.label) : 'Not in One Wallet') + '</span>' +
        (canPick ? '<span class="material-icons-round wc-chev">' + (sOpen ? 'expand_less' : 'expand_more') + '</span>' : '') + '</span></div>';
      if (sOpen && canPick) {
        solPick = '<div class="wc-picker">' + solList.map(function (w, i) {
          return '<div class="wc-pick' + (w.address === solA ? ' sel' : '') + '" onclick="WCUI.chooseSol(\'' + topic + '\',' + i + ')">' +
            '<div class="wc-grow"><div class="wc-v">' + _wcEsc(w.group + ' · ' + w.label) + '</div><div class="wc-mono">' + _wcEsc(_wcShort(w.address)) + '</div></div>' +
            (w.address === solA ? '<span class="material-icons-round">check</span>' : '') + '</div>';
        }).join('') + '</div>';
      }
    }
    var picker = open ? '<div class="wc-picker">' + chains.map(function (id) {
      var nm = (typeof _getChainName === 'function') ? _getChainName(id) : ('Chain ' + id);
      return '<div class="wc-pick' + (id === active ? ' sel' : '') + '" onclick="WCUI.chooseChain(\'' + topic + '\',' + id + ')">' +
        '<div class="wc-grow"><div class="wc-v">' + _wcEsc(nm) + '</div></div>' + (id === active ? '<span class="material-icons-round">check</span>' : '') + '</div>';
    }).join('') + '</div>' : '';
    return '<div class="wc-card col"><div class="wc-srow">' + _wcDappIcon(p, 'sm') + '<div class="wc-grow"><div class="wc-v">' + _wcEsc(p.name || 'App') + '</div>' +
      '<div class="wc-mono">' + _wcEsc(_wcHost(p.url)) + ' · ' + _wcEsc(addr) + '</div></div>' +
      '<button class="wc-mini" onclick="WCUI.disconnect(\'' + topic + '\')">Disconnect</button></div>' + net + picker + solNet + solRow + solPick + '</div>';
  }).join('');
  _wcRender('<div class="wc-h left" style="margin:2px 0 12px">Connected apps</div>' +
    (items || '<div class="wc-empty"><span class="material-icons-round">link_off</span><div>No connected apps</div><div class="wc-sub">Scan a WalletConnect QR code from any app or website to connect.</div></div>') +
    '<div class="wc-actions"><button class="wc-btn ghost" onclick="wcCloseSheet()">Close</button>' +
    '<button class="wc-btn primary" onclick="wcCloseSheet();setTimeout(homeScanBtnClick,250)">Scan QR</button></div>');
}
WCUI.toggleChains = function (topic) {
  var st = WCUI.state; if (!st || WCUI.screen !== 'sessions') return;
  st.pick = (st.pick === topic ? null : topic); _wcRenderSessions();
};
WCUI.chooseChain = async function (topic, chainId) {
  try {
    await wcSwitchSessionChain(topic, chainId);
    var st = WCUI.state; if (st && WCUI.screen === 'sessions') { st.pick = null; _wcRenderSessions(); }
    _wcToast('Network: ' + ((typeof _getChainName === 'function') ? _getChainName(chainId) : chainId), 'swap_horiz');
  } catch (e) { _wcToast(String((e && e.message) || e).slice(0, 80), 'error'); }
};
WCUI.toggleSol = function (topic) {
  var st = WCUI.state; if (!st || WCUI.screen !== 'sessions') return;
  st.solPick = (st.solPick === topic ? null : topic); _wcRenderSessions();
};
// i = index in _wcSolWallets() (the list the picker drew); the engine checks the wallet again
WCUI.chooseSol = async function (topic, i) {
  var w = _wcSolWallets()[i];
  try {
    if (!w) throw new Error('That Solana wallet is not available');
    await wcSwitchSolAccount(topic, w.address);
    var st = WCUI.state; if (st && WCUI.screen === 'sessions') { st.solPick = null; _wcRenderSessions(); }
    _wcToast('Solana wallet: ' + w.label, 'swap_horiz');
  } catch (e) { _wcToast(String((e && e.message) || e).slice(0, 80), 'error'); }
};
WCUI.disconnect = async function (topic) { await wcDisconnect(topic); _wcRenderSessions(); };
function wcSessionsChanged() { _wcRenderSessions(); }

// ── 6. Project ID setup ──
function wcOpenProjectIdSheet(pendingUri) {
  _wcEnqueueOrRun(function () {
    _wcOpen('pid', '', { uri: pendingUri || null });
    _wcRender(
      '<div class="wc-head"><div class="wc-wicon big"><span class="material-icons-round">hub</span></div>' +
      '<div class="wc-h">Set up WalletConnect</div>' +
      '<div class="wc-sub">One-time setup. Paste a free Project ID from cloud.reown.com (create a project, copy its ID).</div></div>' +
      '<input id="wc-pid-input" class="wc-input" placeholder="32-character Project ID" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="32">' +
      '<div id="wc-err" class="wc-err" style="display:none">Project ID must be 32 letters and numbers</div>' +
      '<div class="wc-actions"><button class="wc-btn ghost" onclick="wcCloseSheet()">Cancel</button>' +
      '<button class="wc-btn primary" onclick="WCUI.savePid()">Save</button></div>');
  });
}
WCUI.savePid = function () {
  var inp = document.getElementById('wc-pid-input'), er = document.getElementById('wc-err');
  var ok = inp && wcSetProjectId(inp.value);
  if (!ok) { if (er) er.style.display = 'flex'; return; }
  var uri = WCUI.state && WCUI.state.uri;
  wcCloseSheet();
  _wcToast('WalletConnect ready', 'link');
  if (uri) setTimeout(function () { wcPair(uri); }, 300);
};
