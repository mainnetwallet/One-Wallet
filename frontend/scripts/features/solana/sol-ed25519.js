// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: ED25519 DETACHED SIGNATURES (P6)
// SOL.ed25519.sign(secretKey64, message) -> Promise<Uint8Array(64)>
// @solana/web3.js only signs whole transactions; a dApp's signMessage needs a detached signature over arbitrary bytes.
//  * First choice: WebCrypto Ed25519 (constant-time native code) when this WebView has it.
//  * Fallback: RFC 8032 in BigInt (not constant-time; acceptable here because the signature never leaves the device
//    until the user confirmed it and nobody can time it). SHA-512 comes from the vendored ethers.
//  * Both paths are checked against node's crypto and the RFC 8032 vectors in tools/sol-selftest.js.
//  * The key must be a 64-byte secret key (seed || public key). A key whose halves do not match is refused.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || SOL.ed25519) return;

  var ZERO = BigInt(0), ONE = BigInt(1), TWO = BigInt(2);
  var P = (ONE << BigInt(255)) - BigInt(19);
  var L = (ONE << BigInt(252)) + BigInt('27742317777372353535851937790883648493');
  function mod(a, m) { var r = a % m; return r >= ZERO ? r : r + m; }
  function pow(b, e, m) {
    var r = ONE; b = mod(b, m);
    while (e > ZERO) { if (e & ONE) r = (r * b) % m; b = (b * b) % m; e >>= ONE; }
    return r;
  }
  function inv(a) { return pow(a, P - TWO, P); }
  var D = mod(BigInt(-121665) * inv(BigInt(121666)), P);
  var SQRT_M1 = pow(TWO, (P - ONE) / BigInt(4), P);

  function add(p, q) {
    var A = mod((p[1] - p[0]) * (q[1] - q[0]), P), B = mod((p[1] + p[0]) * (q[1] + q[0]), P);
    var C = mod(TWO * p[3] * q[3] * D, P), Dd = mod(TWO * p[2] * q[2], P);
    var E = B - A, F = Dd - C, G = Dd + C, H = B + A;
    return [mod(E * F, P), mod(G * H, P), mod(F * G, P), mod(E * H, P)];
  }
  function mul(s, pt) {
    var q = [ZERO, ONE, ONE, ZERO];
    while (s > ZERO) { if (s & ONE) q = add(q, pt); pt = add(pt, pt); s >>= ONE; }
    return q;
  }
  function recoverX(y, sign) {
    var x2 = mod((y * y - ONE) * inv(D * y * y + ONE), P);
    var x = pow(x2, (P + BigInt(3)) / BigInt(8), P);
    if (mod(x * x - x2, P) !== ZERO) x = mod(x * SQRT_M1, P);
    if (mod(x * x - x2, P) !== ZERO) throw new Error('bad point');
    if ((x & ONE) !== BigInt(sign)) x = P - x;
    return x;
  }
  var GY = mod(BigInt(4) * inv(BigInt(5)), P);
  var GX = recoverX(GY, 0);
  var G = [GX, GY, ONE, mod(GX * GY, P)];

  function fromLE(u8) { var n = ZERO; for (var i = u8.length - 1; i >= 0; i--) n = (n << BigInt(8)) | BigInt(u8[i]); return n; }
  function toLE(n, len) { var o = new Uint8Array(len); for (var i = 0; i < len; i++) { o[i] = Number(n & BigInt(255)); n >>= BigInt(8); } return o; }
  function compress(pt) {
    var zi = inv(pt[2]), x = mod(pt[0] * zi, P), y = mod(pt[1] * zi, P);
    return toLE(y | ((x & ONE) << BigInt(255)), 32);
  }
  function sha512(u8) { return ethers.getBytes(ethers.sha512(u8)); }
  function concat(parts) {
    var n = 0, i; for (i = 0; i < parts.length; i++) n += parts[i].length;
    var o = new Uint8Array(n), off = 0;
    for (i = 0; i < parts.length; i++) { o.set(parts[i], off); off += parts[i].length; }
    return o;
  }
  function _eq(a, b) { if (a.length !== b.length) return false; var d = 0; for (var i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; }

  // RFC 8032 section 5.1.6
  function signSoft(secretKey, msg) {
    var seed = secretKey.slice(0, 32), pub = secretKey.slice(32, 64);
    var h = sha512(seed);
    var a = fromLE(h.slice(0, 32));
    a &= (ONE << BigInt(254)) - BigInt(8);
    a |= (ONE << BigInt(254));
    var A = compress(mul(a, G));
    if (!_eq(A, pub)) throw new Error('secret key halves do not match');
    var r = mod(fromLE(sha512(concat([h.slice(32), msg]))), L);
    var R = compress(mul(r, G));
    var k = mod(fromLE(sha512(concat([R, A, msg]))), L);
    var s = mod(r + k * a, L);
    return concat([R, toLE(s, 32)]);
  }

  var PKCS8_PREFIX = new Uint8Array([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20]);
  var _subtleOk = null; // null = not tried, false = not usable here
  async function signSubtle(secretKey, msg) {
    var subtle = window.crypto && window.crypto.subtle;
    if (!subtle || _subtleOk === false) return null;
    try {
      var key = await subtle.importKey('pkcs8', concat([PKCS8_PREFIX, secretKey.slice(0, 32)]), { name: 'Ed25519' }, false, ['sign']);
      var sig = new Uint8Array(await subtle.sign({ name: 'Ed25519' }, key, msg));
      _subtleOk = true;
      return sig.length === 64 ? sig : null;
    } catch (e) { _subtleOk = false; return null; }
  }

  async function sign(secretKey, message, opts) {
    if (!(secretKey instanceof Uint8Array) || secretKey.length !== 64) throw new Error('bad secret key');
    if (!(message instanceof Uint8Array)) throw new Error('bad message');
    var sig = (opts && opts.soft) ? null : await signSubtle(secretKey, message);
    // The native path takes only the seed. The key is a web3.js Keypair's, which web3.js already checked (seed matches public half).
    if (sig) return sig;
    return signSoft(secretKey, message);
  }

  SOL.ed25519 = { sign: sign, _signSoft: signSoft, _resetSubtle: function () { _subtleOk = null; } };
})();
