// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: BASE58, ADDRESS VALIDATION, SECRET-KEY PARSING
// A tiny in-repo base58 codec (Bitcoin alphabet, leading zero bytes <-> leading '1's), the address
// rule (base58 that decodes to exactly 32 bytes) and the secret-key import formats:
//   * base58 of the 64-byte secret key (Phantom / Solflare export format: seed + public key)
//   * base58 of a 32-byte seed
//   * JSON byte array of 64 numbers (Solana CLI id.json)
// Hex ("0x…" or 64 hex chars) is never accepted: it is an EVM key shape and must not enter the Solana store.
// Parsing returns a Keypair or null. Nothing here logs, stores or echoes a secret.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || SOL.b58) return;

  var ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  var MAP = Object.create(null);
  for (var i = 0; i < ALPHABET.length; i++) MAP[ALPHABET.charAt(i)] = i;

  function encode(u8) {
    if (!(u8 instanceof Uint8Array)) throw new TypeError('base58 encode expects a Uint8Array');
    var zeros = 0;
    while (zeros < u8.length && u8[zeros] === 0) zeros++;
    var size = (((u8.length - zeros) * 138) / 100 + 1) >>> 0; // log(256) / log(58), rounded up
    var b58 = new Uint8Array(size);
    var length = 0;
    for (var p = zeros; p < u8.length; p++) {
      var carry = u8[p], j = 0;
      for (var k = size - 1; (carry !== 0 || j < length) && k >= 0; k--, j++) {
        carry += 256 * b58[k];
        b58[k] = carry % 58;
        carry = (carry / 58) | 0;
      }
      length = j;
    }
    var it = size - length;
    while (it < size && b58[it] === 0) it++;
    var out = '';
    for (var z = 0; z < zeros; z++) out += '1';
    for (; it < size; it++) out += ALPHABET.charAt(b58[it]);
    return out;
  }

  // Throws on a character outside the alphabet; an empty string decodes to an empty array.
  function decode(str) {
    if (typeof str !== 'string') throw new TypeError('base58 decode expects a string');
    if (str.length === 0) return new Uint8Array(0);
    var zeros = 0;
    while (zeros < str.length && str.charAt(zeros) === '1') zeros++;
    var size = (((str.length - zeros) * 733) / 1000 + 1) >>> 0; // log(58) / log(256), rounded up
    var b256 = new Uint8Array(size);
    var length = 0;
    for (var p = zeros; p < str.length; p++) {
      var v = MAP[str.charAt(p)];
      if (v === undefined) throw new Error('Invalid base58 character');
      var carry = v, j = 0;
      for (var k = size - 1; (carry !== 0 || j < length) && k >= 0; k--, j++) {
        carry += 58 * b256[k];
        b256[k] = carry % 256;
        carry = (carry / 256) | 0;
      }
      length = j;
    }
    var it = size - length;
    while (it < size && b256[it] === 0) it++;
    var out = new Uint8Array(zeros + (size - it));
    out.set(b256.subarray(it), zeros);
    return out;
  }

  // A Solana address is base58 that decodes to exactly 32 bytes (and re-encodes to the same text).
  // Program-derived (off-curve) addresses are valid recipients, so no curve check here.
  function isAddress(str) {
    if (typeof str !== 'string' || str.length < 32 || str.length > 44) return false;
    try {
      var b = decode(str);
      return b.length === 32 && encode(b) === str;
    } catch (e) { return false; }
  }

  function _solana() {
    if (typeof solanaWeb3 === 'undefined' || !solanaWeb3.Keypair) throw new Error('Solana library not loaded');
    return solanaWeb3;
  }

  // Returns { keypair, kind } or null. kind: 'base58-64' | 'base58-32' | 'json-64'.
  // A 64-byte secret is only accepted when its embedded public key matches the seed (web3.js validates it).
  // NOTE: a 32-byte base58 string is also the shape of a public ADDRESS, so a pasted address is read as a seed
  // and gives an unrelated wallet. Callers must show the derived address before saving ('base58-32' lets the UI warn).
  function parseSecretEx(input) {
    if (typeof input !== 'string') return null;
    var s = input.trim();
    if (!s || s.length > 2048) return null;
    if (/^0x/i.test(s) || /^[0-9a-f]{64}$/i.test(s)) return null; // EVM hex key shapes are never Solana keys
    var bytes = null, kind = null;
    try {
      if (s.charAt(0) === '[') {
        var arr = JSON.parse(s);
        if (!Array.isArray(arr) || arr.length !== 64) return null;
        bytes = new Uint8Array(64);
        for (var i = 0; i < 64; i++) {
          var n = arr[i];
          if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 255) { bytes.fill(0); return null; }
          bytes[i] = n;
        }
        kind = 'json-64';
      } else {
        bytes = decode(s);
        if (bytes.length === 64) kind = 'base58-64';
        else if (bytes.length === 32) kind = 'base58-32';
        else { bytes.fill(0); return null; }
      }
      var web3 = _solana();
      // fromSecretKey KEEPS the array it is given (fromSeed copies), so hand it its own copy and zero ours:
      // zeroing the original would silently blank the keypair's secret key while the public key still looks right.
      var kp = kind === 'base58-32' ? web3.Keypair.fromSeed(bytes) : web3.Keypair.fromSecretKey(bytes.slice());
      bytes.fill(0);
      return { keypair: kp, kind: kind };
    } catch (e) {
      if (bytes) { try { bytes.fill(0); } catch (_) {} }
      return null;
    }
  }

  function parseSecret(input) {
    var r = parseSecretEx(input);
    return r ? r.keypair : null;
  }

  SOL.b58 = { encode: encode, decode: decode, ALPHABET: ALPHABET };
  SOL.isAddress = isAddress;
  SOL.parseSecretEx = parseSecretEx;
  SOL.parseSecret = parseSecret;
})();
