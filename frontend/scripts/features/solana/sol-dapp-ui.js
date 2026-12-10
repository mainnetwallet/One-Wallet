// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: dApp REQUEST HANDLER (P6)
// window.oneHandleSolanaRequest(reqId, method, paramsJson, originHost): the Solana twin of oneHandleWeb3Request.
// InAppBrowserActivity forwards every `sol_*` request of a tab here (same per-tab token, same reqId table); the answer
// goes back through OneAndroid.web3Resolve / web3Reject. Nothing is signed without a confirm sheet: the sheet is the
// existing dApp sheet (_openModal -> native sheet on top of the browser, script-less WebView, so the page cannot press
// Approve) and requests queue behind each other exactly like the EVM ones.
// Methods: sol_connect, sol_disconnect, sol_signMessage, sol_signTransaction, sol_signAllTransactions,
// sol_signAndSendTransaction. Request parameters are one object: { message } / { transaction, options } /
// { transactions }, bytes as base64. Results: { publicKey } / { signature, publicKey } (base64) /
// { signedTransaction } / { signedTransactions } / { signature } (base58, send).
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || !SOL.dapp || SOL.dappUi || window.oneHandleSolanaRequest) return;
  var D = SOL.dapp;

  function _label(addr) {
    try {
      var all = SOL.store.addresses();
      for (var i = 0; i < all.length; i++) if (all[i].address === addr) return all[i].label || 'Solana wallet';
    } catch (e) { /* ignore */ }
    return 'Solana wallet';
  }
  function _walletValue(addr) { return _label(addr) + '\n' + SOL.short(addr, 5); }
  function _sol(l) { return SOL.lamportsToSol(l); }


  // ── sheet content (shared with WalletConnect, P7: sol-walletconnect.js builds the same sheets) ──────────────
  // messageSheet(account, desc) -> { title, tone, approveLabel, spec }   desc = SOL.dapp.describeMessage(bytes)
  function messageSheet(account, desc) {
    var readable = desc.kind === 'text';
    var tone = readable ? 'info' : 'warn';
    return {
      title: 'Sign message', tone: tone, approveLabel: readable ? 'Sign' : 'Sign anyway',
      spec: {
        ic: 'signature', tone: tone, ttl: 'Sign message',
        sub: 'Proves you own this wallet. No fee and no transaction.', net: 'Solana',
        rows: [['Signing as', _walletValue(account)],
               [readable ? 'Message' : 'Message (hex)', readable ? desc.text : desc.hex, { code: 1 }]],
        note: readable ? 'Only sign on sites you opened yourself.' : 'This is not readable text, so you cannot see what you are signing.',
        nt: readable ? 'info' : 'warn'
      }
    };
  }

  // txSheet(account, txs, an, sims, send, batch) -> { title, tone, approveLabel, spec }
  // txs = decoded transactions, an = SOL.dapp.analyze results (all ok), sims = SOL.dapp.simulate results
  function txSheet(account, txs, an, sims, send, batch) {
    var danger = false, warn = false, flags = [], solOut = BigInt(0), fee = BigInt(0), programs = [], unknown = 0, simBad = 0, simUnknown = 0, simErr = null;
    an.forEach(function (a, k) {
      a.flags.forEach(function (f) { if (f.level === 'danger') danger = true; else warn = true; if (flags.indexOf(f.text) < 0) flags.push(f.text); });
      solOut += a.solOut; fee += a.feeLamports; unknown += a.unknown.length;
      a.programs.forEach(function (p) { if (programs.indexOf(p) < 0) programs.push(p); });
      if (sims[k].ok === false) { simBad++; simErr = simErr || sims[k].error; } else if (sims[k].ok === null) simUnknown++;
    });
    if (simBad) danger = true; else if (simUnknown) warn = true;
    var tone = danger ? 'danger' : (warn ? 'warn' : 'info');
    var n = txs.length;
    var title = send ? 'Send transaction' : (n > 1 ? 'Sign ' + n + ' transactions' : 'Sign transaction');

    var rows = [['Signing as', _walletValue(account)]];
    if (solOut > BigInt(0)) {
      var one = an.length === 1 && an[0].sol.length === 1 ? an[0].sol[0] : null;
      rows.push(['Sends', _sol(solOut) + ' SOL' + (one && one.to ? '\nto ' + SOL.short(one.to, 5) : ''), { b: 1, c: 'red' }]);
    }
    an.forEach(function (a) {
      a.tokens.slice(0, 4).forEach(function (t) {
        var amt = t.decimals != null ? SOL.formatUnits(t.amount, t.decimals) : String(t.amount) + ' (raw units)';
        rows.push(['Sends token', amt + (t.mint ? '\n' + SOL.short(t.mint, 5) : '') + (t.to ? '\nto ' + SOL.short(t.to, 5) : ''), { b: 1, c: 'red' }]);
      });
      a.approvals.slice(0, 3).forEach(function (p) {
        rows.push(['Token access', 'Lets ' + (p.delegate ? SOL.short(p.delegate, 5) : 'another account') + ' spend ' + (p.amount === null ? 'tokens' : String(p.amount) + ' (raw units)'), { c: 'red' }]);
      });
    });
    if (an.length === 1 && an[0].memo) rows.push(['Memo', an[0].memo, { code: 1 }]);
    rows.push(['Programs', programs.slice(0, 6).join(', ') + (programs.length > 6 ? ' +' + (programs.length - 6) : '')]);
    if (n > 1) rows.push(['Transactions', String(n)]);

    var checks = [
      [simBad === 0 && simUnknown === 0, simBad ? 'Simulation failed' : (simUnknown ? 'Could not be simulated' : 'Simulation succeeded')],
      [unknown === 0, unknown === 0 ? 'Only programs One Wallet knows' : 'Includes programs One Wallet does not know']
    ];
    var noteParts = flags.slice(0, 4);
    if (simBad && simErr) noteParts.unshift(simErr);
    if (!noteParts.length) noteParts.push('Only sign on sites you opened yourself.');

    return {
      title: title, tone: tone,
      approveLabel: tone === 'info' ? (send ? 'Send' : 'Sign') : (send ? 'Send anyway' : 'Sign anyway'),
      spec: {
        ic: 'arrows-exchange', tone: tone, ttl: title,
        sub: send ? 'This sends the transaction to the network.' : 'You sign it; the site decides what to do with it.', net: 'Solana',
        rows: rows, checks: checks, note: noteParts.join(' '), nt: tone === 'info' ? 'info' : (tone === 'danger' ? 'danger' : 'warn'),
        fee: 'Network fee ≈ ' + _sol(fee) + ' SOL'
      }
    };
  }

  SOL.dappUi = { messageSheet: messageSheet, txSheet: txSheet, walletValue: _walletValue };

  function _present(opts) {
    var reject = function (m) { try { OneAndroid.web3Reject(opts.reqId, m); } catch (_) { /* ignore */ } };
    if (typeof _w3mIsBusy === 'function' && _w3mIsBusy()) _w3mQueuePush(opts.reqId, reject, function () { _openModal(opts); });
    else _openModal(opts);
  }

  window.oneHandleSolanaRequest = async function (reqId, method, paramsJson, originHost) {
    var host = String(originHost || '');
    var params = []; try { params = JSON.parse(paramsJson || '[]'); } catch (_) { /* ignore */ }
    var p0 = (Array.isArray(params) ? params[0] : params);
    if (!p0 || typeof p0 !== 'object') p0 = {};

    function resolve(result) { try { OneAndroid.web3Resolve(reqId, JSON.stringify(result == null ? null : result)); } catch (_) { /* ignore */ } }
    function reject(msg) { try { OneAndroid.web3Reject(reqId, msg || 'Unknown error'); } catch (_) { /* ignore */ } }
    function rejectCode(code, msg) { reject(JSON.stringify({ code: code, message: msg })); }
    function userRejected() { reject('User rejected the request'); }
    // An approve that fails is shown in the sheet and answered with this text
    function fail(e) { return new Error(D.friendlyError(e)); }

    try {
      if (typeof SOL.enabled === 'function' && !SOL.enabled()) { rejectCode(4200, 'Solana is switched off in One Wallet.'); return; }
      if (!_hostOkLocal(host)) { reject('This site could not be identified.'); return; }

      // ── disconnect needs nothing from the wallet ──
      if (method === 'sol_disconnect') { D.disconnect(host); resolve({}); return; }

      if (!SOL.store.isUnlocked()) { rejectCode(4100, 'Unlock One Wallet first, then try again.'); return; }

      // ── connect ──
      if (method === 'sol_connect') {
        var existing = D.connectionFor(host);
        if (existing) { resolve({ publicKey: existing.address }); return; }
        if (p0.onlyIfTrusted) { rejectCode(4100, 'This site is not connected yet.'); return; }
        // P12: the wallet is the one chosen in the browser's wallet drawer; with no choice and several wallets the
        // drawer opens first (SOL.browser.ask) and this request continues from there
        var sel = null;
        if (SOL.browser) {
          var chosen = SOL.browser.walletForConnect();
          if (chosen) sel = { address: chosen };
          else if (SOL.browser.hasWallets()) { SOL.browser.ask(reqId, paramsJson, host); return; }
        } else sel = SOL.store.getSelected();
        if (!sel) { reject('There is no Solana wallet in One Wallet yet. Add one first.'); return; }
        _present({
          reqId: reqId, method: method, title: 'Connect wallet', actionLabel: 'Connect wallet', siteHost: host, tone: 'info', approveLabel: 'Connect',
          bodyHtml: _w3sBody({
            ic: 'plug-connected', tone: 'info', ttl: 'Connect wallet', sub: 'This site wants to see your Solana address.', net: 'Solana',
            rows: [['Wallet', _walletValue(sel.address)], ['Address', sel.address, { mo: 1 }]],
            note: 'The site can see this address and its balances. Every message or transaction still asks you first.', nt: 'info'
          }),
          onApprove: async function () {
            try { D.connect(host, sel.address); } catch (e) { throw fail(e); }
            resolve({ publicKey: sel.address });
          },
          onReject: userRejected
        });
        return;
      }

      // everything below acts for the address this site was connected with
      var conn = D.connectionFor(host);
      if (!conn) { rejectCode(4100, 'This site is not connected. Connect your wallet first.'); return; }
      var account = conn.address;

      // ── sign message ──
      if (method === 'sol_signMessage') {
        var bytes, desc;
        try { bytes = D.fromB64(p0.message); desc = D.describeMessage(bytes); }
        catch (e) { reject(D.friendlyError(e)); return; }
        var ms = messageSheet(account, desc);
        _present({
          reqId: reqId, method: method, title: ms.title, actionLabel: ms.title, siteHost: host, tone: ms.tone,
          approveLabel: ms.approveLabel,
          bodyHtml: _w3sBody(ms.spec),
          onApprove: async function () {
            if (D.connectionFor(host) === null || D.connectionFor(host).address !== account) throw new Error('The site is no longer connected.');
            var sig; try { sig = await D.signMessage(account, bytes); } catch (e) { throw fail(e); }
            resolve({ signature: D.b64(sig), publicKey: account });
          },
          onReject: userRejected
        });
        return;
      }

      // ── sign / sign + send transactions ──
      if (method === 'sol_signTransaction' || method === 'sol_signAllTransactions' || method === 'sol_signAndSendTransaction') {
        var batch = method === 'sol_signAllTransactions';
        var raws = batch ? p0.transactions : [p0.transaction];
        if (!Array.isArray(raws) || raws.length < 1 || raws.length > D.MAX_BATCH) { reject('The site sent an unexpected number of transactions.'); return; }
        var txs, an;
        try {
          txs = raws.map(function (r) { return D.decode(r); });
          an = txs.map(function (t) { return D.analyze(t, account); });
        } catch (e) { reject(D.friendlyError(e)); return; }
        for (var i = 0; i < an.length; i++) if (!an[i].ok) { reject(an[i].reason); return; }
        var sims = await Promise.all(txs.map(function (t) { return D.simulate(t); }));
        if (D.connectionFor(host) === null) { rejectCode(4100, 'This site is no longer connected.'); return; }
        var send = method === 'sol_signAndSendTransaction';
        if (send && an[0].missing.length) { reject('This transaction still needs another signature, so it cannot be sent from here.'); return; }

        var ts = txSheet(account, txs, an, sims, send, batch);
        _present({
          reqId: reqId, method: method, title: ts.title, actionLabel: ts.title, siteHost: host, tone: ts.tone,
          approveLabel: ts.approveLabel,
          bodyHtml: _w3sBody(ts.spec),
          onApprove: async function () {
            var c = D.connectionFor(host);
            if (!c || c.address !== account) throw new Error('The site is no longer connected.');
            try {
              if (send) { resolve({ signature: await D.signAndSend(account, txs[0]) }); return; }
              var out = txs.map(function (t) { return D.b64(D.signTransaction(account, t)); });
              resolve(batch ? { signedTransactions: out } : { signedTransaction: out[0] });
            } catch (e) { throw fail(e); }
          },
          onReject: userRejected
        });
        return;
      }

      rejectCode(4200, 'Unsupported method');
    } catch (e) {
      reject(D.friendlyError(e));
    }
  };

  function _hostOkLocal(h) { return typeof h === 'string' && h.length > 0 && h.length <= 253; }
})();
