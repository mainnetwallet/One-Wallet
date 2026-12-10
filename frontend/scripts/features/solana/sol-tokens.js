// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: TOKENS
// SPL token balances for the Home list. Reads both token programs (Token and Token-2022) with
// getTokenAccountsByOwner (jsonParsed), sums accounts per mint with exact BigInt arithmetic, and
// merges them with the default list and the mints the user added. Public data only (no secrets).
// Decimals always come from chain (the parsed token account / the mint account), never from the
// default list. Names / symbols of unknown mints are untrusted text: callers must use textContent.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || SOL.tokens) return;

  var USER_KEY = 'one_sol_tokens_v1';   // [{ mint, program, decimals }]
  var MAX_USER = 100;

  // Metadata for the default list (display only; decimals are read from chain).
  var DEFAULTS = Object.freeze([
    Object.freeze({ mint: SOL.MINTS.usdc, symbol: 'USDC', name: 'USD Coin', color: '#2775ca' }),
    Object.freeze({ mint: SOL.MINTS.usdt, symbol: 'USDT', name: 'Tether USD', color: '#26a17b' }),
    Object.freeze({ mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', symbol: 'JUP', name: 'Jupiter', color: '#c7f284' }),
    Object.freeze({ mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', symbol: 'BONK', name: 'Bonk', color: '#f59e0b' })
  ]);
  var KNOWN = Object.create(null);
  DEFAULTS.forEach(function (d) { KNOWN[d.mint] = d; });
  KNOWN[SOL.MINTS.wsol] = { mint: SOL.MINTS.wsol, symbol: 'wSOL', name: 'Wrapped SOL', color: '#9945ff' };

  function _isProgram(p) { return p === SOL.PROGRAMS.token || p === SOL.PROGRAMS.token2022; }

  // ── user-added mints ──
  function userMints() {
    var arr = [];
    try { arr = JSON.parse(localStorage.getItem(USER_KEY)) || []; } catch (e) { arr = []; }
    if (!Array.isArray(arr)) return [];
    var seen = Object.create(null), out = [];
    arr.forEach(function (m) {
      if (!m || typeof m.mint !== 'string' || !SOL.isAddress(m.mint) || seen[m.mint] || !_isProgram(m.program)) return;
      var d = Number(m.decimals);
      if (!Number.isInteger(d) || d < 0 || d > 18) return;
      seen[m.mint] = 1;
      out.push({ mint: m.mint, program: m.program, decimals: d });
    });
    return out.slice(0, MAX_USER);
  }
  function _saveUser(list) {
    try { localStorage.setItem(USER_KEY, JSON.stringify(list)); return true; } catch (e) { return false; }
  }

  // Verifies on chain that `mint` is really a mint account of a token program. Saves nothing.
  // Returns { mint, program, decimals }. Throws Error with .code: INVALID | NOT_A_MINT | LIMIT.
  async function checkMint(mint) {
    var m = String(mint == null ? '' : mint).trim();
    function bad(code, msg) { var e = new Error(msg); e.code = code; return e; }
    if (!SOL.isAddress(m)) throw bad('INVALID', 'Not a valid Solana address');
    if (m === SOL.MINTS.wsol) throw bad('INVALID', 'SOL is already in the list');
    var cur = userMints();
    for (var i = 0; i < cur.length; i++) if (cur[i].mint === m) return cur[i];
    for (var k = 0; k < DEFAULTS.length; k++) if (DEFAULTS[k].mint === m) throw bad('INVALID', 'This token is already in the list');
    if (cur.length >= MAX_USER) throw bad('LIMIT', 'Too many added tokens');
    var info = await SOL.rpc.getAccountInfo(m, { encoding: 'jsonParsed' });
    var parsed = info && info.data && info.data.parsed;
    if (!info || !_isProgram(info.owner) || !parsed || parsed.type !== 'mint' || !parsed.info) throw bad('NOT_A_MINT', 'This address is not a token mint');
    var d = Number(parsed.info.decimals);
    if (!Number.isInteger(d) || d < 0 || d > 18) throw bad('NOT_A_MINT', 'This address is not a token mint');
    return { mint: m, program: info.owner, decimals: d };
  }
  // checkMint() + remember it. Also throws STORAGE.
  async function addMint(mint) {
    var rec = await checkMint(mint);
    var cur = userMints();
    if (cur.some(function (x) { return x.mint === rec.mint; })) return rec;
    cur.push(rec);
    if (!_saveUser(cur)) { var e = new Error('Storage full'); e.code = 'STORAGE'; throw e; }
    SOL.emit('tokens:change', { mint: rec.mint });
    return rec;
  }
  function removeMint(mint) {
    var cur = userMints(), next = cur.filter(function (x) { return x.mint !== mint; });
    if (next.length === cur.length) return false;
    var ok = _saveUser(next);
    if (ok) SOL.emit('tokens:change', { mint: mint });
    return ok;
  }
  function isUserMint(mint) { return userMints().some(function (x) { return x.mint === mint; }); }

  // ── normalise raw jsonParsed token accounts ──
  // Returns { [mint]: { mint, program, decimals, amountRaw (BigInt), accounts, frozen } }. Malformed entries are skipped.
  function normalizeAccounts(rawAccounts, program, into) {
    var out = into || Object.create(null);
    (rawAccounts || []).forEach(function (a) {
      var info = a && a.account && a.account.data && a.account.data.parsed && a.account.data.parsed.info;
      if (!info || typeof info.mint !== 'string' || !SOL.isAddress(info.mint)) return;
      var ta = info.tokenAmount;
      if (!ta || typeof ta.amount !== 'string' || !/^\d+$/.test(ta.amount)) return;
      var dec = Number(ta.decimals);
      if (!Number.isInteger(dec) || dec < 0 || dec > 18) return;
      var cur = out[info.mint];
      if (!cur) cur = out[info.mint] = { mint: info.mint, program: program, decimals: dec, amountRaw: BigInt(0), accounts: 0, frozen: false };
      cur.amountRaw += BigInt(ta.amount);
      cur.accounts += 1;
      if (info.state === 'frozen') cur.frozen = true;
    });
    return out;
  }

  // Fetches both programs. If one program call fails the other result is still returned with `partial: true`;
  // if both fail the error is thrown (the caller keeps showing cached data).
  async function fetchAccounts(address) {
    var by = Object.create(null), failed = 0, lastErr = null;
    var progs = [SOL.PROGRAMS.token, SOL.PROGRAMS.token2022];
    var results = await Promise.all(progs.map(function (p) {
      return SOL.rpc.getTokenAccountsByOwner(address, p).then(function (v) { return { p: p, v: v }; }, function (e) { failed++; lastErr = e; return null; });
    }));
    results.forEach(function (r) { if (r) normalizeAccounts(r.v, r.p, by); });
    if (failed === progs.length) throw lastErr || new Error('Token accounts unavailable');
    return { byMint: by, partial: failed > 0 };
  }

  function shortMint(m) { m = String(m || ''); return m.length > 10 ? m.slice(0, 4) + '…' + m.slice(-4) : m; }

  // Rows for the Home list: default list + user-added (always present, zero balance if none) + every other mint the
  // wallet holds (`unknown: true`, the Home list hides those without a known price). Decimals from chain when known.
  function buildRows(byMint, decimalsHint) {
    var rows = [], used = Object.create(null);
    function push(base, meta, extra) {
      var held = byMint[base.mint];
      var dec = held ? held.decimals : (base.decimals != null ? base.decimals : (decimalsHint && decimalsHint[base.mint]));
      var raw = held ? held.amountRaw : BigInt(0);
      used[base.mint] = 1;
      rows.push({
        mint: base.mint,
        symbol: meta.symbol, name: meta.name, color: meta.color || '#6b7280',
        decimals: (dec == null ? null : dec),
        amountRaw: raw,
        ui: dec == null ? '0' : SOL.formatUnits(raw, dec),
        program: held ? held.program : (base.program || SOL.PROGRAMS.token),
        frozen: !!(held && held.frozen),
        isDefault: !!extra.isDefault, isUser: !!extra.isUser, unknown: !!extra.unknown
      });
    }
    DEFAULTS.forEach(function (d) { push(d, d, { isDefault: true }); });
    userMints().forEach(function (u) {
      var k = KNOWN[u.mint];
      push(u, k || { symbol: shortMint(u.mint), name: 'Token ' + shortMint(u.mint) }, { isUser: true });
    });
    Object.keys(byMint).forEach(function (mint) {
      if (used[mint]) return;
      var k = KNOWN[mint];
      if (byMint[mint].amountRaw === BigInt(0)) return; // empty account of an unknown token: nothing to show
      push({ mint: mint }, k || { symbol: shortMint(mint), name: 'Token ' + shortMint(mint) }, { unknown: !k });
    });
    return rows;
  }

  // Brief contract: SOL.tokens.list(addr) -> rows
  async function list(address) {
    var r = await fetchAccounts(address);
    return buildRows(r.byMint);
  }

  // Display text from untrusted metadata (price APIs): printable, no angle brackets, short. Use with textContent only.
  function cleanText(s, max) {
    var t = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff<>]/g, '').replace(/\s+/g, ' ').trim();
    return t.slice(0, max || 24);
  }

  SOL.tokens = {
    DEFAULTS: DEFAULTS, USER_KEY: USER_KEY, MAX_USER: MAX_USER,
    known: function (mint) { return KNOWN[mint] || null; },
    userMints: userMints, checkMint: checkMint, addMint: addMint, removeMint: removeMint, isUserMint: isUserMint,
    normalizeAccounts: normalizeAccounts, fetchAccounts: fetchAccounts, buildRows: buildRows, list: list,
    shortMint: shortMint, cleanText: cleanText
  };
})();
