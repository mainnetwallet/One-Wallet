// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: WALLET MANAGEMENT LOGIC (KEY HANDLING — review carefully)
// No DOM here. The screens (sol-wallets-ui.js) call these functions; everything that creates, links, derives or
// removes Solana wallets goes through them, and every secret still ends up in SOL.store as 'ncx4:' ciphertext only.
//
// Product rules this file implements (docs/adding-a-chain.md section 1):
//   rule 2  phrase import / create = every family. importPhrases() / generate() build the Solana side, and
//           saveLinked() writes it together with the EVM group (the caller supplies the EVM save).
//   rule 3  key import = the user picks the family. importKeys() is the Solana side only.
//   rule 1  one entry per group in the picker: unionGroups() merges the EVM store and the Solana store (linked
//           entries appear once). Deleting a group deletes both sides: removeLinked().
//   after unlock: existing EVM groups that kept their recovery phrases gain Solana wallets: autoDeriveExisting().
//           EVM groups imported from a phrase never stored the phrase (only the derived keys), so they cannot gain
//           it automatically; the user re-imports the phrase and the Solana group is linked to the EVM group by name.
// Wallet order inside a Solana group follows the EVM import order (phrase by phrase, index low to high) so
// wallet i of a linked Solana group is wallet i of the EVM group.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || SOL.wallets || !SOL.store || !SOL.derive || !SOL.b58) return;

  var EVM_KEY = 'one_wallet_groups';
  var MAX_PHRASES = 50;
  var MAX_KEYS = 500;
  var MAX_INDEX_SPAN = 200; // wallets derived per phrase in one import

  function _err(code, message) { var e = new Error(message); e.code = code; return e; }

  // ── parsing ────────────────────────────────────────────────────────────────

  // One recovery phrase per line. Same tolerance as the EVM box: only words count ("7." / symbols are ignored).
  function _lineWords(line) { return String(line || '').toLowerCase().match(/[a-z]+/g) || []; }

  // text -> { phrases:[normalized valid, unique], invalid:[1-based line numbers], duplicates:n, empty:bool }
  function parsePhrases(text) {
    var lines = String(text == null ? '' : text).split(/\r?\n/);
    var out = { phrases: [], invalid: [], duplicates: 0, empty: true };
    var seen = Object.create(null);
    lines.forEach(function (line, i) {
      var words = _lineWords(line);
      if (!words.length) return;
      out.empty = false;
      var p = words.join(' ');
      if (!SOL.derive.isValidPhrase(p)) { out.invalid.push(i + 1); return; }
      if (seen[p]) { out.duplicates++; return; }
      seen[p] = 1; out.phrases.push(p);
    });
    return out;
  }

  // text -> { keys:[base58 64-byte secret], addresses:[…], invalid:[line numbers], duplicates:n, empty:bool }
  // One key per line: base58 (64-byte secret or 32-byte seed) or a Solana CLI JSON byte array on one line.
  function parseKeys(text) {
    var lines = String(text == null ? '' : text).split(/\r?\n/);
    var out = { keys: [], addresses: [], invalid: [], duplicates: 0, empty: true };
    var seen = Object.create(null);
    lines.forEach(function (line, i) {
      var s = line.trim();
      if (!s) return;
      out.empty = false;
      var kp = null;
      try { kp = SOL.parseSecret(s); } catch (e) { kp = null; }
      if (!kp) { out.invalid.push(i + 1); return; }
      var addr = kp.publicKey.toBase58();
      if (seen[addr]) { out.duplicates++; return; }
      seen[addr] = 1;
      out.keys.push(SOL.b58.encode(kp.secretKey)); out.addresses.push(addr);
      try { kp.secretKey.fill(0); } catch (e) { /* the parsed keypair is a copy; best effort */ }
    });
    return out;
  }

  function _range(from, count) {
    from = (from == null) ? 0 : from;
    count = (count == null) ? 1 : count;
    if (!Number.isInteger(from) || from < 0 || from > SOL.derive.MAX_INDEX) throw _err('INVALID', 'Invalid start index');
    if (!Number.isInteger(count) || count < 1 || count > MAX_INDEX_SPAN) throw _err('INVALID', 'Wallets per phrase must be 1 to ' + MAX_INDEX_SPAN);
    if (from + count - 1 > SOL.derive.MAX_INDEX) throw _err('INVALID', 'Index range too large');
    return { from: from, count: count };
  }

  // ── derivation ─────────────────────────────────────────────────────────────

  // Addresses only (no secrets leave this function): for the import preview and the EVM/Solana address list.
  function previewPhrase(phrase, from, count, scheme) {
    var r = _range(from, count);
    var kps = SOL.derive.many(phrase, r.from, r.count, scheme);
    return kps.map(function (kp, i) { return { index: r.from + i, address: kp.publicKey.toBase58() }; });
  }

  // wallet specs for SOL.store.addGroup, phrase by phrase, index low to high (the EVM order).
  function _specsForPhrases(phrases, from, count, scheme) {
    var r = _range(from, count);
    var specs = [];
    phrases.forEach(function (phrase) {
      var seed = SOL.derive.seedFromPhrase(phrase);
      for (var i = 0; i < r.count; i++) {
        specs.push({ keypair: SOL.derive.fromSeed(seed, r.from + i, scheme), phrase: phrase, index: r.from + i });
      }
    });
    return specs;
  }

  // ── building a Solana group (no storage yet) ──────────────────────────────

  // spec for SOL.store.addGroup from recovery phrases. opts: { from, count, scheme }
  function buildPhraseGroup(name, phrases, opts) {
    opts = opts || {};
    if (!Array.isArray(phrases) || !phrases.length) throw _err('INVALID', 'No recovery phrase');
    if (phrases.length > MAX_PHRASES) throw _err('INVALID', 'Too many recovery phrases at once');
    var scheme = opts.scheme || 'bip44change';
    return { name: name, source: 'imported', derivation: scheme, wallets: _specsForPhrases(phrases, opts.from, opts.count, scheme) };
  }

  // spec for SOL.store.addGroup from secret keys (strings as parseKeys() returned them)
  function buildKeyGroup(name, keys) {
    if (!Array.isArray(keys) || !keys.length) throw _err('INVALID', 'No secret key');
    if (keys.length > MAX_KEYS) throw _err('INVALID', 'Too many keys at once');
    return { name: name, source: 'imported', derivation: 'import', wallets: keys.map(function (k) { return { secret: k }; }) };
  }

  // Fresh wallets, one new 12-word phrase each (index 0), same as the EVM "Create" flow. Held by the caller (shown
  // for backup) until it calls buildCreatedGroup(); nothing is stored here.
  function generate(count) {
    if (!Number.isInteger(count) || count < 1 || count > 100) throw _err('INVALID', 'Wallet count must be 1 to 100');
    var out = [];
    for (var i = 0; i < count; i++) {
      var bytes = new Uint8Array(16); crypto.getRandomValues(bytes);
      var phrase = ethers.Mnemonic.fromEntropy(bytes).phrase;
      bytes.fill(0);
      out.push({ phrase: phrase, address: SOL.derive.fromPhrase(phrase, 0, 'bip44change').publicKey.toBase58() });
    }
    return out;
  }

  function buildCreatedGroup(name, generated) {
    if (!Array.isArray(generated) || !generated.length) throw _err('INVALID', 'No wallets to save');
    return {
      name: name, source: 'created', derivation: 'bip44change',
      wallets: generated.map(function (g) { return { keypair: SOL.derive.fromPhrase(g.phrase, 0, 'bip44change'), phrase: g.phrase, index: 0 }; })
    };
  }

  // ── saving: Solana + EVM as one action ────────────────────────────────────

  // Waits until the EVM store on disk contains group `id` (saveWalletGroups encrypts and stores asynchronously and
  // reports problems only with a toast, so the stored value is the only proof).
  function waitEvmStored(id, timeoutMs, key) {
    var until = Date.now() + (timeoutMs == null ? 4000 : timeoutMs);
    return new Promise(function (resolve) {
      (function poll() {
        var ok = false;
        try {
          var arr = JSON.parse(localStorage.getItem(key || EVM_KEY) || '[]');
          ok = Array.isArray(arr) && arr.some(function (g) { return g && g.id === id; });
        } catch (e) { ok = false; }
        if (ok) return resolve(true);
        if (Date.now() >= until) return resolve(false);
        setTimeout(poll, 60);
      })();
    });
  }

  // opts: {
  //   solGroup,                 // from buildPhraseGroup / buildCreatedGroup
  //   saveEvm: () => evmGroupId|null   // saves the EVM group (existing code) and returns its id, or null/false on failure
  //   removeEvm?: (id) => void  // undo a saved EVM group that did not reach storage
  //   evmTimeoutMs?: number     // how long to wait for the EVM group to reach storage (default 4000)
  // }
  // Order: Solana first (verified by read-back inside the store), then EVM (verified on disk). If the second write
  // fails the first is rolled back, so the user never ends up with half a wallet group.
  async function saveLinked(opts) {
    opts = opts || {};
    if (!opts.solGroup) throw _err('INVALID', 'Nothing to save');
    var add = await SOL.store.addGroup(Object.assign({}, opts.solGroup, { linkedGroupId: null }));
    if (typeof opts.saveEvm !== 'function') return { solId: add.id, evmId: null, added: add.added };
    var evmId = null;
    try { evmId = opts.saveEvm(); } catch (e) { evmId = null; }
    if (!evmId) {
      try { await SOL.store.removeGroup(add.id); } catch (e) { /* removal failed: surfaced below */ }
      throw _err('EVM_SAVE_FAILED', 'The wallet group could not be saved');
    }
    var stored = await waitEvmStored(evmId, opts.evmTimeoutMs);
    if (!stored) {
      try { if (typeof opts.removeEvm === 'function') opts.removeEvm(evmId); } catch (e) { /* ignore */ }
      try { await SOL.store.removeGroup(add.id); } catch (e) { /* ignore */ }
      throw _err('EVM_SAVE_FAILED', 'The wallet group could not be saved');
    }
    try { await SOL.store.setLinked(add.id, evmId); } catch (e) { /* saved but unlinked: still usable, picker shows it separately */ }
    return { solId: add.id, evmId: evmId, added: add.added };
  }

  // Solana-only group (key import, or a family-only create).
  function saveSolOnly(solGroup) { return SOL.store.addGroup(Object.assign({}, solGroup, { linkedGroupId: null })); }

  // ── existing EVM groups gain Solana (after unlock) ────────────────────────

  var _derivingNow = null;

  // EVM groups created in the app keep one recovery phrase per wallet (ethers.Wallet.createRandom: path index 0).
  // For those, derive the Solana wallet 0 of every phrase and link the new Solana group. Idempotent: a group that
  // already has a linked Solana group is skipped; a group where any wallet lacks its phrase is skipped whole so wallet
  // i stays aligned with EVM wallet i. Returns { added:[groupName], skipped:n }.
  function autoDeriveExisting(evmGroups) {
    if (_derivingNow) return _derivingNow;
    _derivingNow = (async function () {
      var res = { added: [], skipped: 0 };
      if (!SOL.enabled() || !SOL.store.isUnlocked()) return res;
      var groups = evmGroups || (typeof window.loadWalletGroups === 'function' ? window.loadWalletGroups() : []);
      if (!Array.isArray(groups)) return res;
      for (var gi = 0; gi < groups.length; gi++) {
        var g = groups[gi];
        if (!g || typeof g.id !== 'string' || !Array.isArray(g.keys) || !g.keys.length) continue;
        if (SOL.store.findByLinked(g.id)) continue;
        var mns = Array.isArray(g.mnemonics) ? g.mnemonics : [];
        var phrases = [];
        for (var i = 0; i < g.keys.length; i++) {
          var p = (typeof mns[i] === 'string') ? SOL.derive.normalizePhrase(mns[i]) : '';
          if (!p || !SOL.derive.isValidPhrase(p)) { phrases = null; break; }
          phrases.push(p);
        }
        if (!phrases) { res.skipped++; continue; }
        try {
          var spec = {
            name: String(g.name || 'Wallets'), source: g.source === 'created' ? 'created' : 'imported', derivation: 'bip44change',
            linkedGroupId: g.id,
            wallets: phrases.map(function (ph) { return { keypair: SOL.derive.fromPhrase(ph, 0, 'bip44change'), phrase: ph, index: 0 }; })
          };
          try { await SOL.store.addGroup(spec); }
          catch (e) {
            if (e && e.code === 'NAME_TAKEN') { spec.name = spec.name + ' (SOL)'; await SOL.store.addGroup(spec); } else throw e;
          }
          res.added.push(spec.name);
        } catch (e) { res.skipped++; }
      }
      if (res.added.length && SOL.emit) { try { SOL.emit('wallets-changed', { source: 'auto-derive' }); } catch (e) { /* ignore */ } }
      return res;
    })();
    var clear = function () { _derivingNow = null; };
    _derivingNow.then(clear, clear);
    return _derivingNow;
  }

  // Unlock order is not fixed (the EVM groups and the Solana store load in parallel), so wait until both are ready,
  // then derive once. Gives up quietly after ~12 s (no EVM groups, or still locked): nothing to derive.
  var _sched = 0;
  function scheduleAutoDerive() {
    var token = ++_sched, tries = 0;
    (function tick() {
      if (token !== _sched) return;
      var cache = null;
      try { cache = (typeof OneCrypto !== 'undefined' && OneCrypto.getPlaintextCache) ? OneCrypto.getPlaintextCache() : null; } catch (e) { cache = null; }
      if (SOL.store.isUnlocked() && Array.isArray(cache) && cache.length) { autoDeriveExisting(cache).catch(function () {}); return; }
      if (++tries > 40) return;
      setTimeout(tick, 300);
    })();
  }

  // ── group picker: union of both stores ────────────────────────────────────

  // entries: { name, evmId|null, solId|null, evmCount, solCount, label } one per group; a Solana group linked to an
  // existing EVM group is merged into it (shown once). Solana groups whose EVM group is gone are shown as Solana-only.
  function unionGroups(evmGroups) {
    var evm = Array.isArray(evmGroups) ? evmGroups : (typeof window.loadWalletGroups === 'function' ? window.loadWalletGroups() : []);
    var sol = SOL.store.getGroups();
    var byLinked = Object.create(null);
    sol.forEach(function (s) { if (s.linkedGroupId) byLinked[s.linkedGroupId] = s; });
    var used = Object.create(null);
    var out = [];
    (evm || []).forEach(function (g) {
      if (!g || typeof g.id !== 'string') return;
      var s = byLinked[g.id] || null;
      if (s) used[s.id] = 1;
      out.push({ name: g.name, evmId: g.id, solId: s ? s.id : null, evmCount: (g.keys || []).length, solCount: s ? s.count : 0 });
    });
    sol.forEach(function (s) {
      if (used[s.id]) return;
      out.push({ name: s.name, evmId: null, solId: s.id, evmCount: 0, solCount: s.count });
    });
    return out;
  }

  // Removing a group in the picker removes both sides. Safe to call when there is no Solana side.
  async function removeLinked(evmGroupId) {
    var s = SOL.store.findByLinked(evmGroupId);
    if (!s) return false;
    await SOL.store.removeGroup(s.id);
    return true;
  }

  // Selecting a group applies everywhere (rule 4): the Solana side follows the EVM selection.
  function selectForEvmGroup(evmGroupId, walletIdx) {
    var s = SOL.store.findByLinked(evmGroupId);
    if (!s) return false;
    var i = Number.isInteger(walletIdx) && walletIdx >= 0 && walletIdx < s.count ? walletIdx : 0;
    SOL.store.setSelected(s.id, i);
    return true;
  }

  SOL.wallets = {
    MAX_PHRASES: MAX_PHRASES, MAX_KEYS: MAX_KEYS, MAX_INDEX_SPAN: MAX_INDEX_SPAN,
    parsePhrases: parsePhrases, parseKeys: parseKeys, previewPhrase: previewPhrase,
    buildPhraseGroup: buildPhraseGroup, buildKeyGroup: buildKeyGroup, generate: generate, buildCreatedGroup: buildCreatedGroup,
    saveLinked: saveLinked, saveSolOnly: saveSolOnly, waitEvmStored: waitEvmStored,
    autoDeriveExisting: autoDeriveExisting, scheduleAutoDerive: scheduleAutoDerive, unionGroups: unionGroups, removeLinked: removeLinked, selectForEvmGroup: selectForEvmGroup
  };
})();
