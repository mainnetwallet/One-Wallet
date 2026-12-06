// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: ENCRYPTED WALLET STORE (KEY HANDLING — review carefully)
// localStorage['one_sol_groups_v1'] holds Solana wallet groups. Every secret (the base58 64-byte secret key and,
// for phrase wallets, the recovery phrase) is stored ONLY as an OneCrypto 'ncx4:' ciphertext, same master secret and
// same lock as the EVM store (one_wallet_groups, whose shape is intentionally left alone).
//
//   stored group: { id:'sg-…', name, source:'imported'|'created', createdAt,
//                   derivation:'bip44change'|'bip44'|'import', linkedGroupId:<EVM group id>|null,
//                   keys:[ncx4], mnemonics:[ncx4|''], addrs:[base58], idx:[int|null], labels:[str] }   (parallel arrays)
//
// Rules (docs/solana-integration-report.md section 11, docs/adding-a-chain.md rules 2/3/7):
//  * Plaintext secrets exist only in this closure after unlock; nothing else in the app reads them. The only
//    exits are keypairFor() (signing), revealSecret() / revealPhrase() (export UI, behind re-auth).
//  * Locked or undecryptable -> keypairFor() returns null, never a plaintext fallback.
//  * Writes never overwrite ciphertext we could not decrypt: entries are kept verbatim, and any change is refused
//    while the store is locked, corrupt or partly undecryptable (the EVM store's BUG-011 lesson).
//  * A write is built completely, checked to contain only ciphertext, stored with one setItem and read back.
//  * Selection (one_sol_selected_v1) is just { g: groupId, i: walletIndex } — no secrets.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || SOL.store) return;

  var KEY = 'one_sol_groups_v1';
  var SEL_KEY = 'one_sol_selected_v1';
  var CORRUPT_KEY = 'one_sol_groups_v1_corrupt'; // verbatim copy of an unreadable store (ciphertext only)
  var PFX = 'ncx4:';
  var MAX_WALLETS_PER_GROUP = 2000;
  var DERIVATIONS = { bip44change: 1, bip44: 1, 'import': 1 };

  // internal group: { id, name, source, createdAt, derivation, linkedGroupId,
  //                   wallets:[{ address, ct, secret, phraseCt, phrase, index, label }] }
  // `secret` / `phrase` are plaintext (null while locked); `ct` / `phraseCt` are what is persisted.
  var _groups = [];
  var _opaque = [];        // stored entries we could not interpret: written back untouched, never dropped
  var _loaded = false;
  var _corrupt = false;
  var _undecryptable = 0;  // wallets whose ciphertext could not be opened with the current secret
  var _unlocked = false;   // true only after a load that decrypted everything; cleared by clearCache() / wipe()
  var _gen = 0;            // bumped by clearCache(): a load requested before it must not resurrect plaintext
  var _queue = Promise.resolve();

  function _err(code, message) { var e = new Error(message); e.code = code; return e; }

  function _crypto() { return (typeof OneCrypto !== 'undefined') ? OneCrypto : null; }
  function _applySecretIfNoLock() {
    try { if (window.oneLock && typeof window.oneLock._applySecretIfNoLock === 'function') window.oneLock._applySecretIfNoLock(); } catch (e) { /* ignore */ }
  }
  function _hasSecret() {
    _applySecretIfNoLock();
    var c = _crypto();
    return !!(c && typeof c.hasSecret === 'function' && c.hasSecret());
  }

  // run store operations one at a time (load / change / re-encrypt / wipe never interleave)
  function _serial(fn) {
    var p = _queue.then(fn, fn);
    _queue = p.then(function () {}, function () {});
    return p;
  }

  // ── stored <-> internal ──
  function _fromStored(e) {
    try {
      if (!e || typeof e !== 'object' || typeof e.id !== 'string' || typeof e.name !== 'string') return null;
      if (!Array.isArray(e.keys) || !Array.isArray(e.addrs) || e.keys.length !== e.addrs.length || e.keys.length === 0) return null;
      var mn = Array.isArray(e.mnemonics) ? e.mnemonics : [];
      var ix = Array.isArray(e.idx) ? e.idx : [];
      var lb = Array.isArray(e.labels) ? e.labels : [];
      var wallets = [];
      for (var i = 0; i < e.keys.length; i++) {
        var ct = e.keys[i], addr = e.addrs[i];
        if (typeof ct !== 'string' || ct.indexOf(PFX) !== 0 || !SOL.isAddress(addr)) return null;
        var pc = typeof mn[i] === 'string' ? mn[i] : '';
        if (pc && pc.indexOf(PFX) !== 0) return null;
        wallets.push({
          address: addr, ct: ct, secret: null, phraseCt: pc, phrase: null,
          index: Number.isInteger(ix[i]) && ix[i] >= 0 ? ix[i] : null,
          label: typeof lb[i] === 'string' ? lb[i] : ''
        });
      }
      return {
        id: e.id, name: e.name,
        source: e.source === 'created' ? 'created' : 'imported',
        createdAt: Number(e.createdAt) || 0,
        derivation: DERIVATIONS[e.derivation] ? e.derivation : 'import',
        linkedGroupId: typeof e.linkedGroupId === 'string' && e.linkedGroupId ? e.linkedGroupId : null,
        wallets: wallets
      };
    } catch (err) { return null; }
  }

  async function _toStored(g) {
    var c = _crypto();
    var keys = [], mns = [], addrs = [], idx = [], labels = [];
    for (var i = 0; i < g.wallets.length; i++) {
      var w = g.wallets[i];
      if (!w.ct) {
        if (!w.secret) throw _err('INVALID', 'Wallet has no secret to store');
        w.ct = await c.encrypt(w.secret);
      }
      if (!w.phraseCt && w.phrase) w.phraseCt = await c.encrypt(w.phrase);
      keys.push(w.ct); mns.push(w.phraseCt || '');
      addrs.push(w.address); idx.push(w.index); labels.push(w.label || '');
    }
    return {
      id: g.id, name: g.name, source: g.source, createdAt: g.createdAt, derivation: g.derivation,
      linkedGroupId: g.linkedGroupId || null, keys: keys, mnemonics: mns, addrs: addrs, idx: idx, labels: labels
    };
  }

  // Last line of defence before storage: only ciphertext may leave this file.
  function _assertOnlyCiphertext(stored) {
    for (var i = 0; i < stored.length; i++) {
      var g = stored[i];
      if (!g || !Array.isArray(g.keys)) continue; // opaque entries are written back as they were read
      for (var k = 0; k < g.keys.length; k++) {
        if (typeof g.keys[k] !== 'string' || g.keys[k].indexOf(PFX) !== 0) throw _err('PLAINTEXT', 'Refusing to store a key that is not encrypted');
      }
      var m = Array.isArray(g.mnemonics) ? g.mnemonics : [];
      for (var j = 0; j < m.length; j++) {
        if (m[j] !== '' && (typeof m[j] !== 'string' || m[j].indexOf(PFX) !== 0)) throw _err('PLAINTEXT', 'Refusing to store a phrase that is not encrypted');
      }
    }
  }

  function _writeStored(stored) {
    _assertOnlyCiphertext(stored);
    var s = JSON.stringify(stored);
    try { localStorage.setItem(KEY, s); }
    catch (e) {
      if (e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22)) throw _err('STORAGE_FULL', 'Storage full — wallets not saved');
      throw _err('STORAGE', 'Could not write wallets');
    }
    var back = null;
    try { back = localStorage.getItem(KEY); } catch (e2) { /* ignore */ }
    if (back !== s) throw _err('STORAGE', 'Wallet storage did not accept the write');
  }

  async function _persist(groups) {
    var stored = [];
    for (var i = 0; i < groups.length; i++) stored.push(await _toStored(groups[i]));
    _writeStored(stored.concat(_opaque));
  }

  function _clone(gs) {
    return gs.map(function (g) {
      return Object.assign({}, g, { wallets: g.wallets.map(function (w) { return Object.assign({}, w); }) });
    });
  }

  // ── load / decrypt ──
  async function _loadImpl(gen) {
    _applySecretIfNoLock();
    var raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { raw = null; }
    var groups = [], opaque = [], corrupt = false;
    if (raw) {
      var parsed = null;
      try { parsed = JSON.parse(raw); } catch (e2) { parsed = null; }
      if (!Array.isArray(parsed)) {
        corrupt = true;
        try { localStorage.setItem(CORRUPT_KEY, raw); } catch (e3) { /* ignore */ }
      } else {
        parsed.forEach(function (entry) {
          var g = _fromStored(entry);
          if (g) groups.push(g); else opaque.push(entry);
        });
      }
    }
    var c = _crypto();
    var canDecrypt = !!(c && typeof c.hasSecret === 'function' && c.hasSecret());
    var bad = 0;
    if (canDecrypt) {
      for (var gi = 0; gi < groups.length; gi++) {
        var ws = groups[gi].wallets;
        for (var wi = 0; wi < ws.length; wi++) {
          var w = ws[wi];
          var secret = await c.decrypt(w.ct);
          var kp = secret ? SOL.parseSecret(secret) : null;
          // integrity: the decrypted secret must be the key of the address we show
          if (kp && kp.publicKey.toBase58() === w.address) w.secret = secret; else bad++;
          if (w.phraseCt) {
            var ph = await c.decrypt(w.phraseCt);
            if (ph) w.phrase = ph; else bad++;
          }
        }
      }
    }
    if (gen !== _gen) { // cleared (re-lock) while decrypting: keep the public data, drop every secret
      groups.forEach(function (g) { g.wallets.forEach(function (w) { w.secret = null; w.phrase = null; }); });
      canDecrypt = false;
    }
    _groups = groups; _opaque = opaque; _corrupt = corrupt; _undecryptable = bad; _loaded = true;
    _unlocked = canDecrypt && bad === 0 && !corrupt;
    SOL.emit('store:loaded', { unlocked: _unlocked });
    return _unlocked;
  }

  // The generation is captured when the load is REQUESTED, so a clearCache() (re-lock) issued after the request wins.
  function loadAsync() {
    var gen = _gen;
    return _serial(function () { return _loadImpl(gen); });
  }

  // Runs `build(next)` on a copy, persists the copy, then commits it. A failed write leaves memory and storage as they were.
  function _mutate(build, opts) {
    opts = opts || {};
    return _serial(async function () {
      if (!_loaded) await _loadImpl(_gen);
      if (_corrupt) throw _err('STORE_CORRUPT', 'Solana wallet storage is unreadable — nothing was changed');
      if (!_hasSecret()) throw _err('LOCKED', 'Unlock the app before changing Solana wallets');
      if (!_unlocked && !opts.allowBroken) {
        throw _err('LOCKED', _undecryptable > 0
          ? 'Some Solana wallets could not be decrypted — restart the app and unlock before changing wallets'
          : 'Unlock the app before changing Solana wallets');
      }
      var next = _clone(_groups);
      var result = await build(next);
      await _persist(next);
      _groups = next;
      SOL.emit('store:change', {});
      return result;
    });
  }

  // ── public views (never contain secrets) ──
  function _pub(g) {
    return {
      id: g.id, name: g.name, source: g.source, createdAt: g.createdAt, derivation: g.derivation,
      linkedGroupId: g.linkedGroupId, count: g.wallets.length,
      wallets: g.wallets.map(function (w, i) {
        return { address: w.address, label: w.label || '', index: w.index, hasPhrase: !!w.phraseCt, unlocked: !!w.secret, walletIdx: i };
      })
    };
  }
  function getGroups() { return _groups.map(_pub); }
  function getGroup(id) {
    for (var i = 0; i < _groups.length; i++) if (_groups[i].id === id) return _pub(_groups[i]);
    return null;
  }
  function findByLinked(evmGroupId) {
    if (!evmGroupId) return null;
    for (var i = 0; i < _groups.length; i++) if (_groups[i].linkedGroupId === evmGroupId) return _pub(_groups[i]);
    return null;
  }
  function hasWallets() { return _groups.length > 0 && _groups.some(function (g) { return g.wallets.length > 0; }); }
  function counts() {
    var n = 0; _groups.forEach(function (g) { n += g.wallets.length; });
    return { groups: _groups.length, wallets: n };
  }
  function addresses() {
    var out = [];
    _groups.forEach(function (g) {
      g.wallets.forEach(function (w, i) { out.push({ address: w.address, groupId: g.id, walletIdx: i, label: w.label || '' }); });
    });
    return out;
  }
  function findAddress(address) {
    for (var i = 0; i < _groups.length; i++) {
      for (var j = 0; j < _groups[i].wallets.length; j++) {
        if (_groups[i].wallets[j].address === address) return { groupId: _groups[i].id, walletIdx: j };
      }
    }
    return null;
  }
  function isLoaded() { return _loaded; }
  function isUnlocked() { return _unlocked; }

  // ── secrets: the only exits ──
  function _walletFor(address) {
    for (var i = 0; i < _groups.length; i++) {
      for (var j = 0; j < _groups[i].wallets.length; j++) if (_groups[i].wallets[j].address === address) return _groups[i].wallets[j];
    }
    return null;
  }
  // Signing: a fresh Keypair, or null while locked / undecryptable. Callers must treat null as "ask the user to unlock".
  function keypairFor(address) {
    var w = _walletFor(address);
    return (w && w.secret) ? SOL.parseSecret(w.secret) : null;
  }
  // Export UI only (after the existing re-auth confirmation). Returns the base58 secret key / the phrase, or null.
  function revealSecret(address) { var w = _walletFor(address); return (w && w.secret) || null; }
  function revealPhrase(address) { var w = _walletFor(address); return (w && w.phrase) || null; }

  // ── selection ──
  function getSelected() {
    var sel = null;
    try { sel = JSON.parse(localStorage.getItem(SEL_KEY)); } catch (e) { return null; }
    if (!sel || typeof sel.g !== 'string') return null;
    for (var i = 0; i < _groups.length; i++) {
      if (_groups[i].id !== sel.g) continue;
      var ws = _groups[i].wallets;
      if (!ws.length) return null;
      var idx = (Number.isInteger(sel.i) && sel.i >= 0 && sel.i < ws.length) ? sel.i : 0;
      return { groupId: sel.g, idx: idx, address: ws[idx].address };
    }
    return null;
  }
  function setSelected(groupId, idx) {
    var g = null;
    for (var i = 0; i < _groups.length; i++) if (_groups[i].id === groupId) g = _groups[i];
    if (!g) return false;
    idx = idx == null ? 0 : idx;
    if (!Number.isInteger(idx) || idx < 0 || idx >= g.wallets.length) return false;
    try { localStorage.setItem(SEL_KEY, JSON.stringify({ g: groupId, i: idx })); } catch (e) { return false; }
    SOL.emit('store:selected', { groupId: groupId, idx: idx, address: g.wallets[idx].address });
    return true;
  }
  function clearSelected() {
    try { localStorage.removeItem(SEL_KEY); } catch (e) { /* ignore */ }
    SOL.emit('store:selected', null);
  }

  // ── changes ──
  function _cleanName(n) {
    var s = String(n == null ? '' : n).replace(/\s+/g, ' ').trim();
    if (!s || s.length > 60) throw _err('INVALID', 'Wallet group name must be 1–60 characters');
    return s;
  }
  function _nameTaken(groups, name, exceptId) {
    var l = name.toLowerCase();
    return groups.some(function (g) { return g.id !== exceptId && g.name.toLowerCase() === l; });
  }
  function _newId(groups) {
    var t = Date.now(), id;
    do { id = 'sg-' + t; t++; } while (groups.some(function (g) { return g.id === id; }));
    return id;
  }

  // spec wallet: { keypair | secret, phrase?, index?, label? }  (secret = base58 64-byte key, base58 seed or JSON array)
  function _toWallet(spec) {
    var kp = spec && spec.keypair;
    if (!kp && spec && typeof spec.secret === 'string') kp = SOL.parseSecret(spec.secret);
    if (!kp || !kp.secretKey || !kp.publicKey) throw _err('INVALID', 'Invalid Solana key');
    var secret = SOL.b58.encode(kp.secretKey);
    var address = kp.publicKey.toBase58();
    var phrase = '';
    if (spec.phrase) {
      phrase = SOL.derive.normalizePhrase(spec.phrase);
      if (!SOL.derive.isValidPhrase(phrase)) throw _err('INVALID', 'Invalid recovery phrase');
    }
    // (a derived wallet may carry no phrase here when the phrase lives in the linked EVM group)
    var index = (spec.index == null) ? null : spec.index;
    if (index !== null && (!Number.isInteger(index) || index < 0)) throw _err('INVALID', 'Invalid wallet index');
    var label = typeof spec.label === 'string' ? spec.label.trim().slice(0, 40) : '';
    return { address: address, ct: '', secret: secret, phraseCt: '', phrase: phrase, index: index, label: label };
  }

  // spec: { name, source?, derivation?, linkedGroupId?, wallets:[…] }  -> { id, added, skipped }
  function addGroup(spec) {
    return _mutate(async function (next) {
      spec = spec || {};
      var name = _cleanName(spec.name);
      if (_nameTaken(next, name, null)) throw _err('NAME_TAKEN', 'A Solana wallet group with this name already exists');
      var derivation = DERIVATIONS[spec.derivation] ? spec.derivation : 'import';
      var list = Array.isArray(spec.wallets) ? spec.wallets : [];
      if (!list.length) throw _err('INVALID', 'No wallets to add');
      if (list.length > MAX_WALLETS_PER_GROUP) throw _err('INVALID', 'Too many wallets in one group');
      var seen = Object.create(null), wallets = [], skipped = 0;
      for (var i = 0; i < list.length; i++) {
        var w = _toWallet(list[i]);
        if (seen[w.address]) { skipped++; continue; }
        seen[w.address] = 1; wallets.push(w);
      }
      var id = _newId(next);
      next.push({
        id: id, name: name, source: spec.source === 'created' ? 'created' : 'imported', createdAt: Date.now(),
        derivation: derivation, linkedGroupId: (typeof spec.linkedGroupId === 'string' && spec.linkedGroupId) ? spec.linkedGroupId : null,
        wallets: wallets
      });
      return { id: id, added: wallets.length, skipped: skipped };
    });
  }

  function addWallets(groupId, wallets) {
    return _mutate(async function (next) {
      var g = next.filter(function (x) { return x.id === groupId; })[0];
      if (!g) throw _err('NOT_FOUND', 'Wallet group not found');
      var seen = Object.create(null); g.wallets.forEach(function (w) { seen[w.address] = 1; });
      var added = 0, skipped = 0;
      (wallets || []).forEach(function (spec) {
        var w = _toWallet(spec);
        if (seen[w.address]) { skipped++; return; }
        if (g.wallets.length >= MAX_WALLETS_PER_GROUP) throw _err('INVALID', 'Too many wallets in one group');
        seen[w.address] = 1; g.wallets.push(w); added++;
      });
      return { added: added, skipped: skipped };
    });
  }

  function removeGroup(groupId) {
    return _mutate(async function (next) {
      var i = next.findIndex(function (g) { return g.id === groupId; });
      if (i < 0) throw _err('NOT_FOUND', 'Wallet group not found');
      next.splice(i, 1);
      return true;
    }, { allowBroken: true }).then(function (r) {
      // clear the selection only after the removal was stored
      var sel = null; try { sel = JSON.parse(localStorage.getItem(SEL_KEY)); } catch (e) { /* ignore */ }
      if (sel && sel.g === groupId) { try { localStorage.removeItem(SEL_KEY); } catch (e2) { /* ignore */ } }
      return r;
    });
  }

  function renameGroup(groupId, name) {
    return _mutate(async function (next) {
      var g = next.filter(function (x) { return x.id === groupId; })[0];
      if (!g) throw _err('NOT_FOUND', 'Wallet group not found');
      var n = _cleanName(name);
      if (_nameTaken(next, n, groupId)) throw _err('NAME_TAKEN', 'A Solana wallet group with this name already exists');
      g.name = n; return true;
    });
  }

  function setLabel(groupId, walletIdx, label) {
    return _mutate(async function (next) {
      var g = next.filter(function (x) { return x.id === groupId; })[0];
      if (!g || !g.wallets[walletIdx]) throw _err('NOT_FOUND', 'Wallet not found');
      g.wallets[walletIdx].label = String(label == null ? '' : label).trim().slice(0, 40);
      return true;
    });
  }

  function setLinked(groupId, evmGroupId) {
    return _mutate(async function (next) {
      var g = next.filter(function (x) { return x.id === groupId; })[0];
      if (!g) throw _err('NOT_FOUND', 'Wallet group not found');
      g.linkedGroupId = (typeof evmGroupId === 'string' && evmGroupId) ? evmGroupId : null;
      return true;
    });
  }

  // After the master secret changed: write every readable secret again under the current secret.
  // Wallets that could not be decrypted keep their old ciphertext untouched.
  function reencryptAsync() {
    return _serial(async function () {
      if (!_loaded || _corrupt || !_unlocked || !_hasSecret()) return false;
      var next = _clone(_groups), any = false;
      next.forEach(function (g) {
        g.wallets.forEach(function (w) {
          if (w.secret) { w.ct = ''; any = true; }
          if (w.phrase) w.phraseCt = '';
        });
      });
      if (!any) return false;
      await _persist(next);
      _groups = next;
      return true;
    });
  }

  // Drop every plaintext secret from memory (re-lock). Addresses stay visible; signing returns null until the next load.
  function clearCache() {
    _gen++;
    _unlocked = false;
    _groups.forEach(function (g) { g.wallets.forEach(function (w) { w.secret = null; w.phrase = null; }); });
    SOL.emit('store:locked', {});
  }

  // Remove every Solana wallet from this device ("forget wallets" / reset paths mirror the EVM ones).
  function wipe() {
    return _serial(async function () {
      _gen++;
      try { localStorage.removeItem(KEY); localStorage.removeItem(SEL_KEY); localStorage.removeItem(CORRUPT_KEY); } catch (e) { /* ignore */ }
      _groups = []; _opaque = []; _loaded = true; _corrupt = false; _undecryptable = 0; _unlocked = _hasSecret();
      SOL.emit('store:change', {});
      return true;
    });
  }

  SOL.store = {
    KEY: KEY, SEL_KEY: SEL_KEY,
    loadAsync: loadAsync, isLoaded: isLoaded, isUnlocked: isUnlocked,
    getGroups: getGroups, getGroup: getGroup, findByLinked: findByLinked, hasWallets: hasWallets,
    counts: counts, addresses: addresses, findAddress: findAddress,
    getSelected: getSelected, setSelected: setSelected, clearSelected: clearSelected,
    keypairFor: keypairFor, revealSecret: revealSecret, revealPhrase: revealPhrase,
    addGroup: addGroup, addWallets: addWallets, removeGroup: removeGroup, renameGroup: renameGroup,
    setLabel: setLabel, setLinked: setLinked,
    reencryptAsync: reencryptAsync, clearCache: clearCache, wipe: wipe
  };
})();
