(function () {
  // One Wallet — Solana provider for the in-app browser (P6). Injected by InAppBrowserActivity into the top document, right
  // after the EVM provider, with __ONE_ORIGIN__ / __ONE_BRIDGE_TOKEN__ filled in per page. Registers with the Wallet
  // Standard and exposes a Phantom-compatible subset as window.solana (isPhantom stays false). Every call goes through
  // OneWeb3Bridge.handleRequest as `sol_<method>`; the answer to the person happens in a native confirm sheet.
  // Nothing here ever sees a key. Bytes travel as base64.
  if (String(window.location.origin) !== __ONE_ORIGIN__) return;
  if (window._oneSolInjected) return;
  window._oneSolInjected = true;
  var _token = '__ONE_BRIDGE_TOKEN__';

  // Same pending table / id counter as the EVM provider (page ids must be unique across both). Defined here only if the
  // EVM script did not run in this document.
  window._oneW3Pending = window._oneW3Pending || {};
  if (!window._oneW3Resolve) {
    window._oneW3Resolve = function (id, json) { var p = window._oneW3Pending[id]; if (!p) return; delete window._oneW3Pending[id]; try { p.resolve(JSON.parse(json)); } catch (e) { p.resolve(json); } };
    window._oneW3Reject = function (id, msg) {
      var p = window._oneW3Pending[id]; if (!p) return; delete window._oneW3Pending[id];
      var m = msg, code;
      if (typeof m === 'string' && m.charAt(0) === '{') { try { var o = JSON.parse(m); if (o && typeof o === 'object') { if (typeof o.code === 'number') code = o.code; if (o.message) m = String(o.message); } } catch (e) {} }
      if (code === undefined && (!m || /^user rejected/i.test(m))) code = 4001;
      var err = new Error(m || 'User rejected'); if (code !== undefined) err.code = code; p.reject(err);
    };
  }

  var ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  function b58decode(s) {
    var bytes = [0], i, j;
    for (i = 0; i < s.length; i++) {
      var c = ALPHABET.indexOf(s[i]); if (c < 0) throw new Error('bad base58');
      for (j = 0; j < bytes.length; j++) bytes[j] *= 58;
      bytes[0] += c;
      var carry = 0;
      for (j = 0; j < bytes.length; j++) { bytes[j] += carry; carry = bytes[j] >> 8; bytes[j] &= 255; }
      while (carry) { bytes.push(carry & 255); carry >>= 8; }
    }
    for (i = 0; s[i] === '1' && i < s.length - 1; i++) bytes.push(0);
    return new Uint8Array(bytes.reverse());
  }
  function b64(u8) { var s = ''; for (var i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
  function unb64(str) { var bin = atob(str), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }

  function request(method, param) {
    return new Promise(function (resolve, reject) {
      var id = (window._oneW3ReqCounter = (window._oneW3ReqCounter || 0) + 1);
      window._oneW3Pending[id] = { resolve: resolve, reject: reject, method: method };
      try { window.OneWeb3Bridge.handleRequest(_token, id, method, JSON.stringify([param || {}])); }
      catch (e) { delete window._oneW3Pending[id]; reject(new Error('OneWeb3Bridge not available')); }
    });
  }

  // A minimal PublicKey look-alike (the page has its own web3.js; adapters only read these members)
  function makePublicKey(address) {
    var bytes = b58decode(address);
    return Object.freeze({
      toBase58: function () { return address; }, toString: function () { return address; }, toJSON: function () { return address; },
      toBytes: function () { return new Uint8Array(bytes); }, toBuffer: function () { return new Uint8Array(bytes); },
      equals: function (o) { try { return !!o && String(o.toBase58 ? o.toBase58() : o) === address; } catch (e) { return false; } }
    });
  }

  function serialize(tx) {
    if (tx instanceof Uint8Array) return tx;
    if (tx && typeof tx.serialize === 'function') {
      if (tx.message && typeof tx.version !== 'undefined') return tx.serialize();
      return tx.serialize({ requireAllSignatures: false, verifySignatures: false });
    }
    throw new TypeError('Unsupported transaction');
  }
  function rebuild(tx, bytes) {
    if (tx instanceof Uint8Array) return bytes;
    var C = tx && tx.constructor;
    if (tx.message && typeof tx.version !== 'undefined' && C && typeof C.deserialize === 'function') return C.deserialize(bytes);
    if (C && typeof C.from === 'function') return C.from(bytes);
    throw new TypeError('Unsupported transaction');
  }

  var listeners = {}, wsListeners = [];
  function emit(ev, data) { (listeners[ev] || []).slice().forEach(function (cb) { try { cb(data); } catch (e) {} }); }
  var address = null, pk = null;
  var ACCOUNT_FEATURES = ['solana:signMessage', 'solana:signTransaction', 'solana:signAndSendTransaction'];
  var wallet;
  function setAccount(a) {
    var prev = address;
    address = a || null; pk = address ? makePublicKey(address) : null;
    wallet.accounts = address ? [Object.freeze({ address: address, publicKey: pk.toBytes(), chains: Object.freeze(['solana:mainnet']), features: Object.freeze(ACCOUNT_FEATURES.slice()), label: 'One Wallet' })] : [];
    if (prev === address) return;
    if (address && !prev) emit('connect', pk); else if (!address && prev) emit('disconnect'); else emit('accountChanged', pk);
    wsListeners.slice().forEach(function (cb) { try { cb({ accounts: wallet.accounts }); } catch (e) {} });
  }
  function connect(opts) {
    return request('sol_connect', { onlyIfTrusted: !!(opts && opts.onlyIfTrusted) }).then(function (r) {
      if (!r || typeof r.publicKey !== 'string') throw new Error('Connection failed');
      setAccount(r.publicKey);
      return { publicKey: pk };
    });
  }
  function disconnect() { return request('sol_disconnect', {}).then(function () { setAccount(null); }); }
  // every public call answers with a promise, also when it fails before anything was sent
  function safe(fn) { return function () { try { return fn.apply(this, arguments); } catch (e) { return Promise.reject(e); } }; }
  function need(acc) {
    if (!address) { var e = new Error('Wallet not connected'); e.code = 4100; throw e; }
    if (acc && acc.address && acc.address !== address) { var e2 = new Error('Unknown account'); e2.code = 4100; throw e2; }
  }
  function signMessage(message) {
    need();
    if (!(message instanceof Uint8Array)) return Promise.reject(new TypeError('message must be a Uint8Array'));
    return request('sol_signMessage', { message: b64(message) }).then(function (r) { return { signature: unb64(r.signature), publicKey: pk }; });
  }
  function signTransaction(tx) {
    need();
    var bytes; try { bytes = serialize(tx); } catch (e) { return Promise.reject(e); }
    return request('sol_signTransaction', { transaction: b64(bytes) }).then(function (r) { return rebuild(tx, unb64(r.signedTransaction)); });
  }
  function signAllTransactions(txs) {
    need();
    var arr; try { arr = txs.map(serialize); } catch (e) { return Promise.reject(e); }
    return request('sol_signAllTransactions', { transactions: arr.map(b64) }).then(function (r) { return r.signedTransactions.map(function (s, i) { return rebuild(txs[i], unb64(s)); }); });
  }
  function signAndSendTransaction(tx, options) {
    need();
    var bytes; try { bytes = serialize(tx); } catch (e) { return Promise.reject(e); }
    return request('sol_signAndSendTransaction', { transaction: b64(bytes), options: options || {} }).then(function (r) { return { signature: r.signature, publicKey: pk.toBase58() }; });
  }

  // ── window.solana (Phantom-compatible subset) ──
  var provider = {
    isPhantom: false, isOneWallet: true,
    get publicKey() { return pk; },
    get isConnected() { return !!address; },
    connect: connect, disconnect: disconnect,
    signMessage: safe(signMessage), signTransaction: safe(signTransaction), signAllTransactions: safe(signAllTransactions), signAndSendTransaction: safe(signAndSendTransaction),
    on: function (e, cb) { (listeners[e] = listeners[e] || []).push(cb); return provider; },
    off: function (e, cb) { listeners[e] = (listeners[e] || []).filter(function (c) { return c !== cb; }); return provider; },
    removeListener: function (e, cb) { return provider.off(e, cb); },
    emit: function (e, d) { emit(e, d); },
    // for the app (the wallet was changed, or the app was locked): it only mirrors state. A page that is NOT connected
    // ignores an address (it must ask with connect() first); null always disconnects.
    _oneUpdate: function (a) { try { if (a === null || (address && typeof a === 'string' && b58decode(a).length === 32)) setAccount(a); } catch (e) {} }
  };

  // ── Wallet Standard ──
  var ICON = 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#5b5bf0"/><circle cx="32" cy="32" r="14" fill="none" stroke="#fff" stroke-width="6"/></svg>');
  function each(inputs, fn) { return Promise.all(inputs.map(fn)); }
  wallet = {
    version: '1.0.0', name: 'One Wallet', icon: ICON, chains: ['solana:mainnet'], accounts: [],
    features: {
      'standard:connect': { version: '1.0.0', connect: function (o) { return connect({ onlyIfTrusted: !!(o && o.silent) }).then(function () { return { accounts: wallet.accounts }; }); } },
      'standard:disconnect': { version: '1.0.0', disconnect: disconnect },
      'standard:events': { version: '1.0.0', on: function (ev, cb) { if (ev !== 'change') return function () {}; wsListeners.push(cb); return function () { wsListeners = wsListeners.filter(function (c) { return c !== cb; }); }; } },
      'solana:signMessage': { version: '1.0.0', signMessage: safe(function () {
        var inputs = Array.prototype.slice.call(arguments);
        return each(inputs, function (i) { need(i.account); return signMessage(i.message).then(function (r) { return { signedMessage: i.message, signature: r.signature }; }); });
      }) },
      'solana:signTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy', 0], signTransaction: safe(function () {
        var inputs = Array.prototype.slice.call(arguments);
        inputs.forEach(function (i) { need(i.account); });
        if (inputs.length > 1) {
          return request('sol_signAllTransactions', { transactions: inputs.map(function (i) { return b64(i.transaction); }) }).then(function (r) { return r.signedTransactions.map(function (s) { return { signedTransaction: unb64(s) }; }); });
        }
        return request('sol_signTransaction', { transaction: b64(inputs[0].transaction) }).then(function (r) { return [{ signedTransaction: unb64(r.signedTransaction) }]; });
      }) },
      'solana:signAndSendTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy', 0], signAndSendTransaction: safe(function () {
        var inputs = Array.prototype.slice.call(arguments);
        // one confirm per transaction, in order (each shows its own sheet)
        var out = [], p = Promise.resolve();
        inputs.forEach(function (i) {
          p = p.then(function () { need(i.account); return request('sol_signAndSendTransaction', { transaction: b64(i.transaction), options: i.options || {} }); })
               .then(function (r) { out.push({ signature: b58decode(r.signature) }); });
        });
        return p.then(function () { return out; });
      }) }
    }
  };
  function register() {
    var cb = function (api) { try { api.register(wallet); } catch (e) {} };
    try { window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { bubbles: false, cancelable: false, detail: cb })); } catch (e) {}
    try { window.addEventListener('wallet-standard:app-ready', function (ev) { cb(ev.detail); }); } catch (e) {}
  }

  if (!window.solana) { try { window.solana = provider; } catch (e) {} }
  try { window.phantom = window.phantom || {}; if (!window.phantom.solana) window.phantom.solana = provider; } catch (e) {}
  register();
  console.log('[OneWallet] Solana provider injected (Wallet Standard + window.solana)');
})();
