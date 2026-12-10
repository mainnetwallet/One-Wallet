// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: WalletConnect REQUESTS (P7)
// SOL.wc.onRequest(ctx, session): the Solana twin of the EVM branch of _wcOnRequest (wc-engine.js hands every request whose chain
// starts with `solana:` over to it). Connecting (the `solana` namespace of a proposal) is in wc-engine.js / wc-ui.js; this file only
// answers requests of a session that already exists.
//  * methods: solana_signMessage, solana_signTransaction, solana_signAllTransactions, solana_signAndSendTransaction.
//    solana_signIn, solana_getAccounts and the old "instructions" form of solana_signTransaction are answered 4200 / -32602.
//  * the checks are the in-app browser's (SOL.dapp, P6): a message that is really a transaction is refused, a transaction is decoded and
//    analysed (SOL / token leaving the wallet, approvals, authority changes, unknown programs, another fee payer, missing signatures) and
//    simulated, and only the wallet's own signature slot is filled. The sheet is the same one (SOL.dappUi, P6) inside the WalletConnect
//    confirmation (_wcOpenConfirm), plus the app's name and the WalletConnect domain check rows.
//  * the account is the one the session was approved for; it must still be a wallet of this app, and the wallet must be unlocked.
//  * no key is read here: signing goes through SOL.dapp (SOL.store.keypairFor is its only key exit).
// Request params (WalletConnect Solana): { message: base58, pubkey } / { transaction: base64 } / { transactions: [base64] }, as an object
// or wrapped in a one-item array. Results: { signature } (base58) / { signature, transaction } (base64 signed bytes) / { transactions }.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || !SOL.dapp || !SOL.dappUi || SOL.wc) return;
  var D = SOL.dapp, UI = SOL.dappUi;

  var METHODS = ['solana_signTransaction', 'solana_signMessage', 'solana_signAndSendTransaction', 'solana_signAllTransactions'];
  var CODE = { rejected: 4001, unauthorized: 4100, unsupported: 4200, chain: 5100, invalid: -32602, internal: -32603 };

  // ── pure helpers (unit-tested in tools/sol-wc-selftest.js) ──────────────────────────────────────────────────
  function _params(raw) {
    var p = Array.isArray(raw) ? raw[0] : raw;
    return (p && typeof p === 'object' && !Array.isArray(p)) ? p : null;
  }
  function _fail(code, message) { return { ok: false, code: code, message: message }; }

  // Methods that apps send but One Wallet does not handle on purpose: a clear answer for the app (shown to its user) and for the person
  var REFUSED = {
    solana_signIn: 'Sign-in with Solana (solana_signIn) is not supported by One Wallet. Use "sign message" in the app, or connect another wallet.',
    solana_getAccounts: 'solana_getAccounts is not supported by One Wallet. The account was given when the app connected.'
  };
  function unsupportedMessage(method) {
    return REFUSED[method] || ('Method not supported: ' + String(method).slice(0, 40));
  }

  // Request parameters -> { ok:true, kind:'message', bytes } | { ok:true, kind:'tx', raws:[b64], batch, send } | { ok:false, code, message }
  // account = the session's account: a request that names another public key is refused.
  function parseRequest(method, raw, account) {
    if (METHODS.indexOf(method) < 0) return _fail(CODE.unsupported, unsupportedMessage(method));
    var p = _params(raw);
    if (!p) return _fail(CODE.invalid, 'The app sent no request details.');
    if (method === 'solana_signMessage') {
      if (p.pubkey != null && p.pubkey !== account) return _fail(CODE.unauthorized, 'The app asked for a different account than the one it was connected to.');
      if (typeof p.message !== 'string' || !p.message || p.message.length > 8192) return _fail(CODE.invalid, 'The message is missing or too large.');
      var bytes;
      try { bytes = SOL.b58.decode(p.message); } catch (e) { return _fail(CODE.invalid, 'The message is not valid base58.'); }
      return { ok: true, kind: 'message', bytes: bytes };
    }
    var batch = method === 'solana_signAllTransactions';
    var raws = batch ? p.transactions : [p.transaction];
    if (!batch && typeof p.transaction !== 'string' && (p.instructions || p.feePayer)) {
      return _fail(CODE.invalid, 'This app uses an older Solana request format that One Wallet does not support. Update the app or use another wallet.');
    }
    if (!Array.isArray(raws) || raws.length < 1 || raws.length > D.MAX_BATCH) return _fail(CODE.invalid, 'The app sent an unexpected number of transactions.');
    for (var i = 0; i < raws.length; i++) if (typeof raws[i] !== 'string' || !raws[i]) return _fail(CODE.invalid, 'The transaction is missing.');
    return { ok: true, kind: 'tx', raws: raws, batch: batch, send: method === 'solana_signAndSendTransaction' };
  }

  // The first Solana account of a session: "solana:<chain>:<address>" -> { chain, address } or null
  function sessionAccount(session) {
    try {
      var acc = String(session.namespaces.solana.accounts[0] || '').split(':');
      return (acc.length === 3 && acc[0] === 'solana' && SOL.isAddress(acc[2])) ? { chain: acc[0] + ':' + acc[1], address: acc[2] } : null;
    } catch (e) { return null; }
  }

  // The WalletConnect domain check as extra rows in front of the sheet's rows; a suspicious domain turns the sheet red.
  // vr = _wcVerifyRows(ctx) -> { level, warn, rows }.  Returns the sheet with `rows`, `tone`, `note`, `approveLabel` adjusted.
  function withVerify(sheet, vr) {
    var spec = Object.assign({}, sheet.spec), out = { title: sheet.title, tone: sheet.tone, approveLabel: sheet.approveLabel };
    spec.rows = (vr.rows || []).concat(spec.rows || []);
    if (vr.level === 'bad') {
      out.tone = 'danger'; spec.tone = 'danger'; spec.note = vr.warn; spec.nt = 'danger';
      if (!/anyway/i.test(out.approveLabel)) out.approveLabel += ' anyway';
    }
    out.spec = spec;
    return out;
  }

  // The base58 signature a signed transaction carries for `account` (the wallet's own slot), or ''.
  function ownSignature(vtx, account) {
    try {
      var keys = vtx.message.staticAccountKeys.map(function (k) { return k.toBase58(); });
      var idx = keys.indexOf(account);
      return (idx >= 0 && vtx.signatures[idx]) ? SOL.b58.encode(vtx.signatures[idx]) : '';
    } catch (e) { return ''; }
  }

  // History row for a transaction the app asked One Wallet to send (same shape as a Send entry, so History lists it under "Sent")
  // o: { signature, account, an (analysis), peer, walletIdx }
  function historyEntry(o) {
    var an = o.an || {}, peer = o.peer || {};
    var host = ''; try { host = new URL(peer.url).hostname.replace(/^www\./, ''); } catch (e) { host = ''; }
    var out = (an.solOut && an.solOut > BigInt(0)) ? SOL.lamportsToSol(an.solOut) : '';
    var to = (an.sol && an.sol.length === 1 && an.sol[0].to) ? ' → ' + SOL.short(an.sol[0].to, 4) : '';
    var e = {
      type: 'send', hash: o.signature, chainId: SOL.CHAIN_ID, fromChainId: SOL.CHAIN_ID,
      pair: out ? out + ' SOL' + to : 'Solana transaction', wallet: o.account, walletIndex: (o.walletIdx || 0) + 1,
      isDry: false, failed: false, dapp: peer.name || host || 'WalletConnect', source: 'walletconnect'
    };
    if (out) { e.fromAmt = out; e.fromToken = 'SOL'; e.amount = out; e.symbol = 'SOL'; }
    return e;
  }

  // ── request flow ──────────────────────────────────────────────────────────────────────────────────────────
  function _respondError(ctx, code, message) { try { _wcRespondError(ctx.topic, ctx.id, code, message); } catch (e) { /* ignore */ } }
  function _stillConnected(ctx) {
    try { return !!(_wcKit && _wcKit.getActiveSessions()[ctx.topic]); } catch (e) { return false; }
  }
  function _toast(msg, icon) { try { if (typeof _wcToast === 'function') _wcToast(msg, icon); } catch (e) { /* ignore */ } }

  async function onRequest(ctx, session) {
    var method = ctx.method;
    try {
      if (typeof SOL.enabled === 'function' && !SOL.enabled()) { _respondError(ctx, CODE.unsupported, 'Solana is switched off in One Wallet.'); return; }
      if (METHODS.indexOf(method) < 0) {
        _respondError(ctx, CODE.unsupported, unsupportedMessage(method));
        if (method === 'solana_signIn') _toast('This app asked to sign in with Solana. One Wallet does not support that.', 'info');
        return;
      }
      if (ctx.chainRef !== SOL.CHAIN.caip2) { _respondError(ctx, CODE.chain, 'This Solana network is not supported by One Wallet.'); return; }
      if (!SOL.store.isUnlocked()) { _respondError(ctx, CODE.unauthorized, 'Unlock One Wallet first, then try again.'); return; }
      var acct = sessionAccount(session);
      var account = acct && acct.address;
      if (!account || account !== ctx.from || !SOL.store.findAddress(account)) { _respondError(ctx, CODE.unauthorized, 'This wallet is no longer in One Wallet.'); return; }

      var req = parseRequest(method, ctx.params, account);
      if (!req.ok) { _respondError(ctx, req.code, req.message); return; }
      var vr = _wcVerifyRows(ctx);

      // ── sign message ──
      if (req.kind === 'message') {
        var desc;
        try { desc = D.describeMessage(req.bytes); } catch (e) { _respondError(ctx, CODE.invalid, D.friendlyError(e)); return; }
        var ms = withVerify(UI.messageSheet(account, desc), vr);
        _wcOpenConfirm(ctx, {
          spec: ms.spec, actionLabel: ms.title, approveLabel: ms.approveLabel, tone: ms.tone,
          onApprove: async function () {
            if (!_stillConnected(ctx)) throw new Error('This app is no longer connected.');
            var sig; try { sig = await D.signMessage(account, req.bytes); } catch (e) { throw new Error(D.friendlyError(e)); }
            await _wcRespond(ctx.topic, ctx.id, { signature: SOL.b58.encode(sig) });
            _toast('Signed', 'draw');
          }
        });
        return;
      }

      // ── sign / sign all / sign and send ──
      var txs, an;
      try {
        txs = req.raws.map(function (r) { return D.decode(r); });
        an = txs.map(function (t) { return D.analyze(t, account); });
      } catch (e) { _respondError(ctx, CODE.invalid, D.friendlyError(e)); return; }
      for (var i = 0; i < an.length; i++) if (!an[i].ok) { _respondError(ctx, CODE.invalid, an[i].reason); return; }
      if (req.send && an[0].missing.length) { _respondError(ctx, CODE.invalid, 'This transaction still needs another signature, so it cannot be sent from here.'); return; }
      var sims = await Promise.all(txs.map(function (t) { return D.simulate(t); }));
      if (!_stillConnected(ctx)) return;                       // disconnected while simulating: nobody is waiting any more

      var ts = withVerify(UI.txSheet(account, txs, an, sims, req.send, req.batch), vr);
      var peer = ctx.peer || {};
      _wcOpenConfirm(ctx, {
        spec: ts.spec, actionLabel: ts.title, approveLabel: ts.approveLabel, tone: ts.tone,
        onApprove: async function () {
          if (!_stillConnected(ctx)) throw new Error('This app is no longer connected.');
          var result;
          try {
            if (req.send) {
              var signature = await D.signAndSend(account, txs[0]);
              result = { signature: signature };
              try {
                if (typeof window.saveTxToHistory === 'function') {
                  var at = SOL.store.findAddress(account);
                  window.saveTxToHistory(historyEntry({ signature: signature, account: account, an: an[0], peer: peer, walletIdx: at ? at.walletIdx : 0 }));
                }
              } catch (e) { /* History must never stop the answer to the app */ }
            } else {
              var out = txs.map(function (t) { var raw = D.signTransaction(account, t); return { b64: D.b64(raw), sig: ownSignature(t, account) }; });
              result = req.batch ? { transactions: out.map(function (o) { return o.b64; }) } : { signature: out[0].sig, transaction: out[0].b64 };
            }
          } catch (e) { throw new Error(D.friendlyError(e)); }
          await _wcRespond(ctx.topic, ctx.id, result);
          _toast(req.send ? 'Transaction sent' : 'Signed', req.send ? 'send' : 'draw');
        }
      });
    } catch (e) {
      _respondError(ctx, CODE.internal, (D.friendlyError && D.friendlyError(e)) || 'The request failed.');
    }
  }

  SOL.wc = {
    METHODS: METHODS, CODE: CODE,
    onRequest: onRequest, parseRequest: parseRequest, sessionAccount: sessionAccount, unsupportedMessage: unsupportedMessage,
    withVerify: withVerify, ownSignature: ownSignature, historyEntry: historyEntry
  };
})();
