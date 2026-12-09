// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: dApp BROWSER ENGINE (P6)
// SOL.dapp (no DOM, no bridge calls; the request handler and the confirm sheets are in sol-dapp-ui.js).
//  * connections: which site (host as the browser shows it) was allowed to see which Solana address
//    (`one_sol_dapp_conn_v1`, addresses only, never a secret).
//  * messages: signMessage bytes are shown as text when they are readable UTF-8, as hex otherwise, and are REFUSED
//    when they parse as a transaction message (a site could otherwise get a valid transaction signature out of
//    signMessage).
//  * transactions (from a site, so untrusted): decode() reads legacy + versioned bytes, analyze() reads every
//    instruction it can (System, Token, Token-2022, ATA, ComputeBudget, Memo) and flags what a person must see:
//    SOL leaving the wallet, token transfers, delegate approvals, authority changes, account closes, programs that are
//    not on the known list, another fee payer, signatures still missing. simulate() runs the exact bytes.
//  * signing is the only secret use: SOL.store.keypairFor(account) (null while locked -> `locked`). Only the wallet's
//    own signature slot is filled; the check runs on the very object that is signed.
// Amounts are BigInt. Text from a site is only ever returned as data (cleaned), never as HTML.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || SOL.dapp) return;

  var ZERO = BigInt(0);
  var CONN_KEY = 'one_sol_dapp_conn_v1';
  var MAX_CONN = 100;
  var MAX_TX_BYTES = 1232;          // the network's packet limit for a serialized transaction
  var MAX_MSG_BYTES = 4096;
  var MAX_BATCH = 10;
  var P = SOL.PROGRAMS;
  var MEMO_V1 = 'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo';
  function W() { return window.solanaWeb3; }

  function _err(code, message) { var e = new Error(message); e.code = code; e.userMessage = message; return e; }
  function _b64(u8) { var s = ''; for (var i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
  function _fromB64(str) {
    if (typeof str !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(str)) throw _err('badtx', 'The site sent data that is not valid base64.');
    var bin = atob(str), u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  function _u64(d, off) {
    if (off + 8 > d.length) return null;
    var n = ZERO; for (var i = 7; i >= 0; i--) n = (n << BigInt(8)) | BigInt(d[off + i]);
    return n;
  }
  function _u32(d, off) { return off + 4 > d.length ? null : (d[off] | (d[off + 1] << 8) | (d[off + 2] << 16) | (d[off + 3] << 24)) >>> 0; }
  // Text that came from a site: strip control characters and bidi overrides, cap the length.
  function cleanText(s, max) {
    s = String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
    max = max || 200;
    return s.length > max ? s.slice(0, max) + '…' : s;
  }

  // ── connections (per site) ─────────────────────────────────────────────────────────────────────────────────
  function _readConn() {
    try { var o = JSON.parse(localStorage.getItem(CONN_KEY) || '{}'); return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {}; }
    catch (e) { return {}; }
  }
  function _writeConn(o) { try { localStorage.setItem(CONN_KEY, JSON.stringify(o)); return true; } catch (e) { return false; } }
  function _hostOk(h) { return typeof h === 'string' && h.length > 0 && h.length <= 253 && !/[\s]/.test(h); }
  // The connected address of a site, only while that address is still a wallet of this app.
  function connectionFor(host) {
    if (!_hostOk(host)) return null;
    var o = _readConn(), e = o[host];
    if (!e || typeof e.a !== 'string' || !SOL.isAddress(e.a)) return null;
    if (!SOL.store.findAddress(e.a)) return null;
    return { host: host, address: e.a, at: e.t || 0 };
  }
  function connect(host, address) {
    if (!_hostOk(host) || !SOL.isAddress(address) || !SOL.store.findAddress(address)) throw _err('invalid', 'Cannot connect this site.');
    var o = _readConn(), keys = Object.keys(o);
    if (!(host in o) && keys.length >= MAX_CONN) {
      keys.sort(function (a, b) { return ((o[a] && o[a].t) || 0) - ((o[b] && o[b].t) || 0); });
      delete o[keys[0]];
    }
    o[host] = { a: address, t: Date.now() };
    return _writeConn(o);
  }
  function disconnect(host) { var o = _readConn(); if (host in o) { delete o[host]; _writeConn(o); } return true; }
  function connections() {
    var o = _readConn(), out = [];
    Object.keys(o).forEach(function (h) { var c = connectionFor(h); if (c) out.push(c); });
    return out;
  }
  function clearConnections() { try { localStorage.removeItem(CONN_KEY); } catch (e) { /* ignore */ } }

  // ── messages ───────────────────────────────────────────────────────────────────────────────────────────────
  // -> { kind: 'text'|'binary', text, hex, size }; throws `txmessage` when the bytes are a transaction message.
  function describeMessage(bytes) {
    if (!(bytes instanceof Uint8Array)) throw _err('invalid', 'The message could not be read.');
    if (bytes.length === 0) throw _err('invalid', 'The site asked to sign an empty message.');
    if (bytes.length > MAX_MSG_BYTES) throw _err('toolarge', 'The message is too large to sign here.');
    var asTx = false;
    try { W().VersionedMessage.deserialize(bytes); asTx = true; } catch (e) { asTx = false; }
    if (asTx) throw _err('txmessage', 'This message is actually a transaction. It was not signed.');
    var hex = ''; for (var i = 0; i < Math.min(bytes.length, 96); i++) hex += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    var text = null;
    try {
      var t = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(t)) text = t;
    } catch (e) { text = null; }
    return text !== null
      ? { kind: 'text', text: cleanText(text, 2000), hex: hex, size: bytes.length }
      : { kind: 'binary', text: null, hex: hex + (bytes.length > 96 ? '…' : ''), size: bytes.length };
  }

  // ── transactions ───────────────────────────────────────────────────────────────────────────────────────────
  function decode(input) {
    var bytes = typeof input === 'string' ? _fromB64(input) : input;
    if (!(bytes instanceof Uint8Array) || !bytes.length) throw _err('badtx', 'The transaction was empty.');
    if (bytes.length > MAX_TX_BYTES) throw _err('badtx', 'The transaction is too large to be valid.');
    try { return W().VersionedTransaction.deserialize(bytes); }
    catch (e) { throw _err('badtx', 'The transaction could not be read, so it was not signed.'); }
  }

  var NAMES = Object.create(null);
  NAMES[P.system] = 'System'; NAMES[P.token] = 'Token'; NAMES[P.token2022] = 'Token-2022'; NAMES[P.ata] = 'Token accounts';
  NAMES[P.computeBudget] = 'Compute budget'; NAMES[P.memo] = 'Memo'; NAMES[MEMO_V1] = 'Memo';
  function _known(pid) {
    if (NAMES[pid]) return true;
    try { if (SOL.swap && SOL.swap.ALLOWED_PROGRAMS && SOL.swap.ALLOWED_PROGRAMS.indexOf(pid) >= 0) return true; } catch (e) { /* ignore */ }
    try { if (SOL.bridge && SOL.bridge.ALLOWED_PROGRAMS && SOL.bridge.ALLOWED_PROGRAMS.indexOf(pid) >= 0) return true; } catch (e) { /* ignore */ }
    return false;
  }
  function programName(pid) { return NAMES[pid] || (_known(pid) ? 'Swap / bridge program' : SOL.short(pid)); }

  // The wallet's view of a transaction a site wants signed.
  // -> { ok, reason, version, payer, mineIsSigner, feePayerIsMine, missing:[addr], solOut:BigInt, sol:[{to,lamports}],
  //      tokens:[{kind, amount, mint, decimals, to, delegate}], approvals:[], authority:[], closes:[], memo, programs:[names],
  //      unknown:[addr], viaLookup:bool, feeLamports:BigInt, flags:[{level:'danger'|'warn', text}] }
  function analyze(vtx, account) {
    function bad(reason) { return { ok: false, reason: reason }; }
    var msg = vtx && vtx.message;
    if (!msg || !msg.staticAccountKeys || !msg.compiledInstructions || !msg.header) return bad('The transaction could not be read.');
    var keys = msg.staticAccountKeys.map(function (k) { return k.toBase58(); });
    var nReq = msg.header.numRequiredSignatures;
    var mineIdx = keys.indexOf(account);
    if (nReq < 1 || mineIdx < 0 || mineIdx >= nReq) return bad('This transaction does not need your signature.');
    var ixs = msg.compiledInstructions;
    if (!ixs.length || ixs.length > 64) return bad('The transaction has an unexpected number of instructions.');
    var r = {
      ok: true, version: msg.version === 'legacy' ? 'legacy' : 0, payer: keys[0], mineIsSigner: true, feePayerIsMine: keys[0] === account,
      missing: [], solOut: ZERO, sol: [], tokens: [], approvals: [], authority: [], closes: [], memo: null, programs: [], unknown: [],
      viaLookup: !!(msg.addressTableLookups && msg.addressTableLookups.length), feeLamports: BigInt(5000) * BigInt(nReq), flags: []
    };
    var sigs = vtx.signatures || [];
    for (var s = 0; s < nReq; s++) {
      if (s === mineIdx) continue;
      var sig = sigs[s], present = false;
      if (sig) for (var q = 0; q < sig.length; q++) if (sig[q]) { present = true; break; }
      if (!present) r.missing.push(keys[s]);
    }
    function addr(i) { return i < keys.length ? keys[i] : null; }   // null = loaded from a lookup table
    function flag(level, text) { for (var f = 0; f < r.flags.length; f++) if (r.flags[f].text === text) return; r.flags.push({ level: level, text: text }); }
    var cuLimit = null, cuPrice = ZERO, seenProg = Object.create(null);
    for (var i = 0; i < ixs.length; i++) {
      var ix = ixs[i], d = ix.data, acc = ix.accountKeyIndexes;
      var pid = addr(ix.programIdIndex);
      if (pid === null) { r.viaLookup = true; flag('warn', 'Calls a program that is loaded from a lookup table and cannot be shown.'); continue; }
      if (!seenProg[pid]) { seenProg[pid] = 1; r.programs.push(programName(pid)); if (!_known(pid)) r.unknown.push(pid); }
      var A = function (n) { return n < acc.length ? addr(acc[n]) : null; };
      if (pid === P.system) {
        var disc = _u32(d, 0), lam;
        if (disc === 2 || disc === 0) {                           // Transfer, CreateAccount
          lam = _u64(d, 4);
          if (lam === null) { flag('warn', 'A system instruction could not be read.'); continue; }
          if (A(0) === account) { r.solOut += lam; r.sol.push({ to: A(1), lamports: lam }); }
        } else if (disc === 11) {                                  // TransferWithSeed
          lam = _u64(d, 4);
          if (lam === null) { flag('warn', 'A system instruction could not be read.'); continue; }
          if (A(0) === account || A(1) === account) { r.solOut += lam; r.sol.push({ to: A(2), lamports: lam }); }
        } else if (disc === 3) {                                   // CreateAccountWithSeed: base32, seed(len u64 + bytes), lamports
          var sl = _u64(d, 36);
          lam = sl === null || sl > BigInt(64) ? null : _u64(d, 44 + Number(sl));
          if (lam === null) { flag('warn', 'A system instruction could not be read.'); continue; }
          if (A(0) === account) { r.solOut += lam; r.sol.push({ to: A(1), lamports: lam }); }
        } else if (disc === 5) {                                   // WithdrawNonceAccount
          lam = _u64(d, 4);
          if (lam !== null && A(2) === account) { /* pays into the wallet */ } else flag('warn', 'Moves SOL out of a nonce account.');
        } else if (disc === 1 || disc === 10) {                    // Assign, AssignWithSeed
          if (A(0) === account) flag('danger', 'Hands ownership of your wallet account to another program.');
          else flag('warn', 'Changes the owner of an account.');
        } else if (disc === 7) {                                   // AuthorizeNonceAccount
          flag('warn', 'Changes the authority of a nonce account.');
        } else if (disc === 4 || disc === 6 || disc === 8 || disc === 9 || disc === 12 || disc === 13) {
          /* AdvanceNonce, InitializeNonce, Allocate, AllocateWithSeed, UpgradeNonce, ... : no value moves */
        } else { flag('warn', 'Contains a system instruction that is not recognised.'); }
      } else if (pid === P.token || pid === P.token2022) {
        var t = d.length ? d[0] : -1, amt;
        if (t === 3) {                                             // Transfer
          amt = _u64(d, 1);
          if (A(2) === account && amt !== null) r.tokens.push({ kind: 'transfer', amount: amt, mint: null, decimals: null, to: A(1) });
        } else if (t === 12) {                                     // TransferChecked
          amt = _u64(d, 1);
          if (A(3) === account && amt !== null) r.tokens.push({ kind: 'transfer', amount: amt, mint: A(1), decimals: d.length > 9 ? d[9] : null, to: A(2) });
        } else if (t === 4 || t === 13) {                          // Approve, ApproveChecked
          amt = _u64(d, 1);
          var ownerIdx = t === 4 ? 2 : 3, delIdx = t === 4 ? 1 : 2;
          if (A(ownerIdx) === account) {
            r.approvals.push({ delegate: A(delIdx), amount: amt, mint: t === 13 ? A(1) : null });
            flag('danger', 'Lets another account spend your tokens without asking again.');
          }
        } else if (t === 6) {                                      // SetAuthority
          var cur = A(1);
          if (cur === account) { r.authority.push({ account: A(0) }); flag('danger', 'Hands control of one of your accounts to someone else.'); }
          else flag('warn', 'Changes the authority of an account.');
        } else if (t === 9) {                                      // CloseAccount
          if (A(2) === account) { r.closes.push({ account: A(0), to: A(1) }); flag('warn', 'Closes a token account of yours.'); }
        } else if (t === 8 || t === 15) {                          // Burn, BurnChecked
          if (A(2) === account) flag('warn', 'Burns (destroys) some of your tokens.');
        } else if (t === 5 || t === 7 || t === 14 || t === 10 || t === 11 || t === 1 || t === 16 || t === 17 || t === 18 || t === 19 || t === 20 || t === 21 || t === 22 || t === 23) {
          /* Revoke, MintTo, MintToChecked, Freeze, Thaw, Initialize*, SyncNative, ...: no transfer out of the wallet */
        } else if (pid === P.token2022 && t >= 24) {
          flag('warn', 'Uses a Token-2022 extension instruction.');
        } else { flag('warn', 'Contains a token instruction that is not recognised.'); }
      } else if (pid === P.computeBudget) {
        if (d[0] === 2) { var cl = _u32(d, 1); if (cl !== null) cuLimit = cl; }
        else if (d[0] === 3) { var cp = _u64(d, 1); if (cp !== null) cuPrice = cp; }
      } else if (pid === P.memo || pid === MEMO_V1) {
        try { r.memo = cleanText(new TextDecoder('utf-8', { fatal: false }).decode(d), 200); } catch (e) { /* ignore */ }
      } else if (pid === P.ata) {
        /* create / create idempotent / recover nested: no value leaves the wallet */
      } else if (!_known(pid)) {
        /* shown through r.unknown below */
      }
    }
    // priority fee = ceil(limit x micro-lamports / 1e6); the default limit is 200k per instruction when none is set
    if (cuPrice > ZERO) {
      var lim = BigInt(cuLimit === null ? 200000 * Math.max(1, ixs.length) : cuLimit);
      r.feeLamports += (lim * cuPrice + BigInt(999999)) / BigInt(1000000);
    }
    if (!r.feePayerIsMine) flag('warn', 'The network fee is paid by another account.');
    if (r.missing.length) flag('warn', 'Needs ' + r.missing.length + ' more signature' + (r.missing.length > 1 ? 's' : '') + ' after yours.');
    if (r.unknown.length) flag('warn', 'Calls ' + r.unknown.length + ' program' + (r.unknown.length > 1 ? 's' : '') + ' that One Wallet does not recognise.');
    return r;
  }

  // Runs the exact bytes on the network without signatures. { ok: true|false|null, error, units }
  // ok === null means the check itself could not be done (no answer), which is shown as "could not be checked".
  async function simulate(vtx) {
    try {
      var v = await SOL.rpc.simulate(_b64(vtx.serialize()));
      if (!v) return { ok: null, error: null, units: null };
      if (v.err) return { ok: false, error: _simText(v.err), units: v.unitsConsumed == null ? null : Number(v.unitsConsumed) };
      return { ok: true, error: null, units: v.unitsConsumed == null ? null : Number(v.unitsConsumed) };
    } catch (e) { return { ok: null, error: null, units: null }; }
  }
  function _simText(err) {
    var s = ''; try { s = typeof err === 'string' ? err : JSON.stringify(err); } catch (e) { s = 'error'; }
    if (/InsufficientFunds/i.test(s)) return 'Not enough SOL or tokens for this transaction.';
    if (/BlockhashNotFound/i.test(s)) return 'The transaction is too old (its blockhash expired).';
    if (/AccountNotFound/i.test(s)) return 'An account needed by the transaction does not exist.';
    return 'The network says this transaction would fail.';
  }

  // ── signing (the only secret use) ──────────────────────────────────────────────────────────────────────────
  function _keypair(account) {
    var kp = SOL.store.keypairFor(account);
    if (!kp) throw _err('locked', 'The wallet is locked. Unlock the app and try again.');
    return kp;
  }
  async function signMessage(account, bytes) {
    describeMessage(bytes);                                   // refuses transaction bytes again right before signing
    var kp = _keypair(account);
    var secret = new Uint8Array(kp.secretKey);
    try { return await SOL.ed25519.sign(secret, bytes); }
    finally { secret.fill(0); try { kp.secretKey.fill(0); } catch (e) { /* ignore */ } }
  }
  // Fills only the wallet's own slot. Returns the serialized bytes.
  function signTransaction(account, vtx) {
    var a = analyze(vtx, account);
    if (!a.ok) throw _err('unsafe', a.reason);
    var kp = _keypair(account);
    try { vtx.sign([kp]); }
    finally { try { kp.secretKey.fill(0); } catch (e) { /* ignore */ } }
    return vtx.serialize();
  }
  async function signAndSend(account, vtx) {
    var raw = signTransaction(account, vtx);
    var a = analyze(vtx, account);
    if (a.missing.length) throw _err('partial', 'This transaction still needs another signature, so it cannot be sent from here.');
    var ownSig = a.feePayerIsMine ? SOL.b58.encode(vtx.signatures[0]) : null;
    try { return await SOL.rpc.sendRaw(_b64(raw), { skipPreflight: false }); }
    catch (e) {
      var seen = null;
      if (ownSig) { try { seen = (await SOL.rpc.getStatuses([ownSig]))[0]; } catch (e2) { seen = null; } }
      if (seen) return ownSig;                                // the network has it already
      throw e;
    }
  }

  function friendlyError(e) {
    if (e && e.userMessage) return e.userMessage;
    var msg = String((e && e.message) || e || '');
    if (/Failed to fetch|NetworkError|timeout|timed out|abort/i.test(msg)) return 'Couldn’t reach the network. Check your connection and try again.';
    try { return SOL.tx.friendlyError(e, { kind: 'sol' }); } catch (x) { return 'The request failed.'; }
  }

  SOL.dapp = {
    CONN_KEY: CONN_KEY, MAX_TX_BYTES: MAX_TX_BYTES, MAX_MSG_BYTES: MAX_MSG_BYTES, MAX_BATCH: MAX_BATCH,
    connectionFor: connectionFor, connect: connect, disconnect: disconnect, connections: connections, clearConnections: clearConnections,
    describeMessage: describeMessage, decode: decode, analyze: analyze, simulate: simulate, programName: programName,
    signMessage: signMessage, signTransaction: signTransaction, signAndSend: signAndSend,
    friendlyError: friendlyError, cleanText: cleanText, b64: _b64, fromB64: _fromB64
  };
})();
