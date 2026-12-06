// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: KEY DERIVATION (WALLET LOGIC — review carefully)
// BIP-39 phrase -> seed -> SLIP-0010 ed25519 (hardened-only) -> Keypair.
//   scheme 'bip44change' (default, Phantom / Solflare): m/44'/501'/<i>'/0'
//   scheme 'bip44' (legacy / Sollet):                    m/44'/501'/<i>'
// Wallet index i lines up with the EVM wallet i of the same phrase (m/44'/60'/0'/0/i), see
// docs/adding-a-chain.md rule 2. Reuses ethers for BIP-39 and HMAC-SHA512; no extra library.
// Intermediate key material is zero-filled after use. Nothing here logs or stores a phrase or key.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || SOL.derive) return;

  var HARDENED = 0x80000000;
  var MAX_INDEX = 0x7fffffff;
  var MAX_MANY = 2000;
  var WORD_COUNTS = { 12: 1, 15: 1, 18: 1, 21: 1, 24: 1 };

  var SCHEMES = {
    bip44change: function (i) { return [44, 501, i, 0]; },
    bip44:       function (i) { return [44, 501, i]; }
  };

  function _need() {
    if (typeof ethers === 'undefined' || !ethers.Mnemonic) throw new Error('ethers not loaded');
    if (typeof solanaWeb3 === 'undefined' || !solanaWeb3.Keypair) throw new Error('Solana library not loaded');
  }

  // Lower-case, single-spaced. (BIP-39 English words are ASCII, so no NFKD step is needed.)
  function normalizePhrase(p) {
    return String(p == null ? '' : p).trim().toLowerCase().split(/\s+/).join(' ');
  }

  // 12/15/18/21/24 English words with a valid BIP-39 checksum.
  function isValidPhrase(p) {
    try {
      _need();
      var n = normalizePhrase(p);
      if (!n || !WORD_COUNTS[n.split(' ').length]) return false;
      return ethers.Mnemonic.isValidMnemonic(n);
    } catch (e) { return false; }
  }

  function _scheme(scheme) {
    var s = scheme || 'bip44change';
    if (!SCHEMES[s]) throw new Error('Unknown Solana derivation scheme');
    return s;
  }

  function _index(i) {
    if (!Number.isInteger(i) || i < 0 || i > MAX_INDEX) throw new Error('Invalid wallet index');
    return i;
  }

  function path(index, scheme) {
    var segs = SCHEMES[_scheme(scheme)](_index(index));
    return 'm/' + segs.map(function (n) { return n + "'"; }).join('/');
  }

  // 64-byte BIP-39 seed as 0x-hex (the heavy PBKDF2 step: compute it once per phrase).
  function seedFromPhrase(phrase) {
    _need();
    var n = normalizePhrase(phrase);
    if (!isValidPhrase(n)) throw new Error('Invalid recovery phrase');
    return ethers.Mnemonic.fromPhrase(n).computeSeed();
  }

  function _hmac(key, data) { return ethers.getBytes(ethers.computeHmac('sha512', key, data)); }

  // SLIP-0010 ed25519: every path level must be hardened. Returns the 32-byte ed25519 seed.
  function _slip10(seedHex, segs) {
    var I = _hmac(ethers.toUtf8Bytes('ed25519 seed'), seedHex);
    var k = I.slice(0, 32), c = I.slice(32);
    I.fill(0);
    for (var s = 0; s < segs.length; s++) {
      var idx = (segs[s] | HARDENED) >>> 0;
      var d = new Uint8Array(37);
      d[0] = 0; d.set(k, 1);
      d[33] = (idx >>> 24) & 255; d[34] = (idx >>> 16) & 255; d[35] = (idx >>> 8) & 255; d[36] = idx & 255;
      var J = _hmac(c, d);
      k.fill(0); c.fill(0); d.fill(0);
      k = J.slice(0, 32); c = J.slice(32);
      J.fill(0);
    }
    c.fill(0);
    return k;
  }

  // Keypair for wallet `index` from an already computed seed (see seedFromPhrase).
  function fromSeed(seedHex, index, scheme) {
    _need();
    var segs = SCHEMES[_scheme(scheme)](_index(index));
    var k = _slip10(seedHex, segs);
    try { return solanaWeb3.Keypair.fromSeed(k); } finally { k.fill(0); }
  }

  function fromPhrase(phrase, index, scheme) {
    return fromSeed(seedFromPhrase(phrase), index, scheme);
  }

  // `count` consecutive wallets starting at `start`, deriving the BIP-39 seed only once.
  function many(phrase, start, count, scheme) {
    start = start == null ? 0 : start;
    if (!Number.isInteger(count) || count < 1 || count > MAX_MANY) throw new Error('Invalid wallet count');
    _index(start); _index(start + count - 1);
    var seed = seedFromPhrase(phrase);
    var out = [];
    for (var i = 0; i < count; i++) out.push(fromSeed(seed, start + i, scheme));
    return out;
  }

  SOL.derive = {
    SCHEMES: Object.keys(SCHEMES),
    MAX_INDEX: MAX_INDEX,
    normalizePhrase: normalizePhrase,
    isValidPhrase: isValidPhrase,
    path: path,
    seedFromPhrase: seedFromPhrase,
    fromSeed: fromSeed,
    fromPhrase: fromPhrase,
    many: many
  };
})();
