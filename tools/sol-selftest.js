// Offline self-test for the Solana family: node tools/sol-selftest.js
// Loads vendor/ethers + vendor/solana-web3 + the real OneCrypto + the scripts in features/solana/ in a stubbed
// context (no network, no DOM) and checks: base58, address / secret-key parsing, derivation test vectors, unit
// helpers, the family registry, the JSON-RPC client (mocked transport), the encrypted store (real AES-GCM), the
// storage guard and the EVM provider guards. Never put real keys in here: the "abandon … about" phrase is public.
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..', 'frontend');
// run in THIS realm (not a vm context): Uint8Array / instanceof checks fail across realms
global.window = global; global.self = global;
if (!global.crypto || !global.crypto.subtle) global.crypto = require('crypto').webcrypto;
const backing = {};
global.localStorage = {
  getItem: k => (k in backing ? backing[k] : null),
  setItem: (k, v) => { backing[k] = String(v); },
  removeItem: k => { delete backing[k]; },
};
const load = f => vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
for (const f of [
  'vendor/ethers.umd.min.js', 'vendor/solana-web3.iife.min.js', 'scripts/features/wallet/app-main/one-crypto.js',
  'scripts/shared/chain-families.js',
  'scripts/features/solana/sol-core.js', 'scripts/features/solana/sol-base58.js', 'scripts/features/solana/sol-derive.js',
  'scripts/features/solana/sol-rpc.js', 'scripts/features/solana/sol-store.js', 'scripts/features/solana/sol-wallets.js', 'scripts/features/solana/sol-family.js',
]) load(f);

const SOL = global.SOL;
const eq = (a, b, msg) => assert.deepStrictEqual(a, b, msg);
const rejects = async (p, code, msg) => {
  try { await p; } catch (e) { if (code) assert.strictEqual(e.code, code, (msg || '') + ' (got ' + e.code + ': ' + e.message + ')'); return e; }
  assert.fail((msg || 'expected rejection') + ' — resolved instead');
};
const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const rnd = n => { const a = new Uint8Array(n); crypto.getRandomValues(a); return a; };

(async () => {
  // ══ constants, feature flag, units ══
  assert.strictEqual(SOL.CHAIN_ID, 1151111081099710);
  assert.ok(Number.isSafeInteger(SOL.CHAIN_ID));
  assert.strictEqual(SOL.CHAIN.family, 'svm');
  assert.strictEqual(SOL.CAIP2, 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
  assert.ok(SOL.isSolChainId('1151111081099710') && !SOL.isSolChainId(1));
  assert.ok(SOL.enabled());
  for (const v of ['0', 'false', 'off']) { backing.one_solana_enabled = v; assert.ok(!SOL.enabled(), 'flag ' + v); }
  delete backing.one_solana_enabled; assert.ok(SOL.enabled());
  for (const a of Object.values(SOL.PROGRAMS).concat(Object.values(SOL.MINTS))) {
    assert.ok(SOL.isAddress(a), 'not an address: ' + a);
    assert.strictEqual(new solanaWeb3.PublicKey(a).toBase58(), a);
  }

  eq(SOL.parseUnits('1.5', 9), 1500000000n); eq(SOL.parseUnits('0.000000001', 9), 1n);
  eq(SOL.parseUnits('.5', 9), 500000000n); eq(SOL.parseUnits('5.', 9), 5000000000n); eq(SOL.parseUnits(' 2 ', 0), 2n);
  for (const bad of ['', '.', '1e9', '-1', '+1', '0.0000000001', '1,5', 'abc', '1 2', null, undefined, 5]) assert.strictEqual(SOL.parseUnits(bad, 9), null, 'parseUnits ' + bad);
  assert.strictEqual(SOL.parseUnits('2.0', 0), null);
  eq(SOL.formatUnits(1500000000n, 9), '1.5'); eq(SOL.formatUnits(1n, 9), '0.000000001'); eq(SOL.formatUnits(0n, 9), '0');
  eq(SOL.formatUnits(1000000000, 9), '1'); eq(SOL.formatUnits('123456789012345678901234567890', 6), '123456789012345678901234.56789');
  eq(SOL.formatUnits(7n, 0), '7');
  for (const bad of [-1n, 1.5, 'x', '-1', null, NaN]) assert.strictEqual(SOL.formatUnits(bad, 9), null, 'formatUnits ' + bad);
  eq(SOL.lamportsToSol(2039280n), '0.00203928'); eq(SOL.solToLamports('0.000890880'), 890880n);
  eq(SOL.short('HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk'), 'HAgk…Kpqk');

  // ══ base58 ══
  eq(SOL.b58.encode(new Uint8Array(32)), '1'.repeat(32));
  eq(Array.from(SOL.b58.decode('1'.repeat(32))), new Array(32).fill(0));
  eq(SOL.b58.encode(Buffer.from('Hello World!')), '2NEpo7TZRRrLZSi2U');
  eq(Buffer.from(SOL.b58.decode('2NEpo7TZRRrLZSi2U')).toString(), 'Hello World!');
  eq(SOL.b58.encode(new Uint8Array(0)), ''); eq(SOL.b58.decode('').length, 0);
  eq(SOL.b58.encode(Uint8Array.from([0, 0, 1])), '112');
  // independent oracle: web3.js PublicKey base58, with and without leading zero bytes
  for (let i = 0; i < 300; i++) {
    const b = rnd(32); b.fill(0, 0, i % 6);
    const s = new solanaWeb3.PublicKey(b).toBase58();
    eq(SOL.b58.encode(b), s); eq(Array.from(SOL.b58.decode(s)), Array.from(b));
  }
  for (let n = 0; n <= 80; n++) { const b = rnd(n); eq(Array.from(SOL.b58.decode(SOL.b58.encode(b))), Array.from(b), 'round trip ' + n); }
  for (const bad of ['0', 'O', 'I', 'l', 'ab cd', 'abc\n', 'é']) assert.throws(() => SOL.b58.decode(bad), /Invalid base58/, 'decode ' + JSON.stringify(bad));
  assert.throws(() => SOL.b58.encode([1, 2]), TypeError);

  // ── address validation ──
  const A0 = 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk';
  for (const ok of [A0, SOL.PROGRAMS.system, SOL.MINTS.usdc, new solanaWeb3.PublicKey(rnd(32)).toBase58()]) assert.ok(SOL.isAddress(ok), ok);
  for (const bad of [SOL.b58.encode(rnd(31)), SOL.b58.encode(rnd(33)), '0x52908400098527886E0F7030069857D2E4169EE7', '', ' ' + A0, A0 + ' ', A0 + '\n',
    A0 + 'A', 'O' + A0.slice(1), null, undefined, 42, {}, 'x'.repeat(100)]) assert.ok(!SOL.isAddress(bad), 'should reject ' + bad);

  // ══ derivation: published test vectors for the public "abandon … about" phrase ══
  const V = {
    0: 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk',
    1: 'Hh8QwFUA6MtVu1qAoq12ucvFHNwCcVTV7hpWjeY1Hztb',
    2: '7WktogJEd2wQ9eH2oWusmcoFTgeYi6rS632UviTBJ2jm',
  };
  for (const i of [0, 1, 2]) eq(SOL.derive.fromPhrase(PHRASE, i).publicKey.toBase58(), V[i], 'bip44change index ' + i);
  eq(SOL.derive.fromPhrase(PHRASE, 0, 'bip44').publicKey.toBase58(), 'GjJyeC1r2RgkuoCWMyPYkCWSGSGLcz266EaAkLA27AhL', 'legacy path');
  eq(SOL.derive.path(0), "m/44'/501'/0'/0'"); eq(SOL.derive.path(7, 'bip44'), "m/44'/501'/7'");
  const kp0 = SOL.derive.fromPhrase(PHRASE, 0);
  const SECRET0 = '27npWoNE4HfmLeQo1TyWcW7NEA28qnsnDK7kcttDQEWrCWnro83HMJ97rMmpvYYZRwDAvG4KRuB7hTBacvwD7bgi';
  eq(SOL.b58.encode(kp0.secretKey), SECRET0);
  // normalisation and many()
  eq(SOL.derive.fromPhrase('  ABANDON ' + PHRASE.split(' ').slice(1).join('\n  ') + ' ', 1).publicKey.toBase58(), V[1]);
  eq(SOL.derive.many(PHRASE, 0, 3).map(k => k.publicKey.toBase58()), [V[0], V[1], V[2]]);
  eq(SOL.derive.many(PHRASE, 5, 2).map(k => k.publicKey.toBase58()), [5, 6].map(i => SOL.derive.fromPhrase(PHRASE, i).publicKey.toBase58()));
  assert.ok(SOL.derive.isValidPhrase(PHRASE) && SOL.derive.isValidPhrase('abandon '.repeat(23) + 'art'));
  for (const bad of ['', 'abandon '.repeat(12).trim(), PHRASE + ' abandon', 'zzzz '.repeat(12).trim(), null]) assert.ok(!SOL.derive.isValidPhrase(bad), 'phrase ' + bad);
  assert.notStrictEqual(SOL.derive.fromPhrase('abandon '.repeat(23) + 'art', 0).publicKey.toBase58(), V[0]);
  assert.throws(() => SOL.derive.fromPhrase('abandon abandon', 0), /Invalid recovery phrase/);
  for (const bad of [-1, 1.5, 2 ** 31, '1', NaN]) assert.throws(() => SOL.derive.fromPhrase(PHRASE, bad), /Invalid wallet index/, 'index ' + bad);
  assert.throws(() => SOL.derive.fromPhrase(PHRASE, 0, 'nope'), /Unknown Solana derivation scheme/);
  for (const bad of [0, -1, 2001, 1.5]) assert.throws(() => SOL.derive.many(PHRASE, 0, bad), /Invalid wallet count/);

  // regression vectors: associated token account of the USDC mint, and a signed legacy transfer
  const ata = solanaWeb3.PublicKey.findProgramAddressSync(
    [kp0.publicKey.toBuffer(), new solanaWeb3.PublicKey(SOL.PROGRAMS.token).toBuffer(), new solanaWeb3.PublicKey(SOL.MINTS.usdc).toBuffer()],
    new solanaWeb3.PublicKey(SOL.PROGRAMS.ata))[0];
  eq(ata.toBase58(), '5N3f1tj9v1vc5TUZ8S7mCAnVmjVKrfnzXWhxLaxyZAgt');
  const tx = new solanaWeb3.Transaction({ feePayer: kp0.publicKey, recentBlockhash: SOL.b58.encode(new Uint8Array(32).fill(7)) })
    .add(solanaWeb3.SystemProgram.transfer({ fromPubkey: kp0.publicKey, toPubkey: SOL.derive.fromPhrase(PHRASE, 1).publicKey, lamports: 1000 }));
  tx.sign(kp0);
  assert.ok(tx.verifySignatures()); eq(tx.serialize().length, 215);

  // ══ secret-key parsing ══
  const addrOf = kp => kp.publicKey.toBase58();
  eq(addrOf(SOL.parseSecret(SECRET0)), V[0]);
  // regression: the parsed keypair must keep a usable secret key (fromSecretKey keeps the array it is given)
  for (const input of [SECRET0, JSON.stringify(Array.from(kp0.secretKey)), SOL.b58.encode(kp0.secretKey.slice(0, 32))]) {
    const k = SOL.parseSecret(input); eq(Array.from(k.secretKey), Array.from(kp0.secretKey), 'secret key intact after parsing');
    const m = new solanaWeb3.Transaction({ feePayer: k.publicKey, recentBlockhash: SOL.b58.encode(new Uint8Array(32).fill(2)) }).add(solanaWeb3.SystemProgram.transfer({ fromPubkey: k.publicKey, toPubkey: k.publicKey, lamports: 1 }));
    m.sign(k); assert.ok(m.verifySignatures(), 'parsed key must produce valid signatures');
  }
  eq(SOL.parseSecretEx(SECRET0).kind, 'base58-64');
  const arr = JSON.stringify(Array.from(kp0.secretKey));
  eq(addrOf(SOL.parseSecret(arr)), V[0]); eq(SOL.parseSecretEx(arr).kind, 'json-64');
  eq(addrOf(SOL.parseSecret('  [ ' + Array.from(kp0.secretKey).join(' ,\n ') + ' ]\n')), V[0]);
  const seed32 = kp0.secretKey.slice(0, 32);
  const viaSeed = SOL.parseSecretEx(SOL.b58.encode(seed32));
  eq(viaSeed.kind, 'base58-32'); eq(addrOf(viaSeed.keypair), V[0]);
  eq(addrOf(SOL.parseSecret(' ' + SECRET0 + '\n')), V[0]);
  const tampered = kp0.secretKey.slice(); tampered[63] ^= 1;                       // embedded public key no longer matches the seed
  const hex64 = Buffer.from(kp0.secretKey.slice(0, 32)).toString('hex');
  const badArr = n => JSON.stringify(Array.from(kp0.secretKey).map((v, i) => (i === 3 ? n : v)));
  for (const bad of [SOL.b58.encode(tampered), JSON.stringify(Array.from(tampered)), SOL.b58.encode(rnd(63)), SOL.b58.encode(rnd(65)),
    JSON.stringify(Array.from(kp0.secretKey).slice(0, 63)), badArr(256), badArr(-1), badArr(1.5), badArr('"7"'), '[]', '{"a":1}', '[1,2,',
    hex64, '0x' + hex64, '', '   ', 'hello world', null, undefined, 42, 'A'.repeat(5000)]) {
    assert.strictEqual(SOL.parseSecret(bad), null, 'must reject ' + String(bad).slice(0, 30));
  }

  // ══ family registry ══
  const CF = window.ChainFamilies;
  assert.strictEqual(CF.get('svm'), SOL.family); eq(CF.list().map(f => f.id), ['svm']);
  assert.strictEqual(CF.byChainId(SOL.CHAIN_ID), SOL.family); assert.ok(CF.isFamilyChainId('1151111081099710') && !CF.isFamilyChainId(1));
  eq(CF.classifyAddress(A0), 'svm'); eq(CF.classifyAddress('0x52908400098527886E0F7030069857D2E4169EE7'), 'evm');
  eq(CF.classifyAddress('nope'), null); eq(CF.classifyAddress(null), null);
  const fake = (over) => Object.assign({ id: 'x', chain: { chainId: 4242424242 }, isAddress: () => false, deriveFromPhrase() {}, parseSecret() {}, store: {} }, over);
  assert.throws(() => CF.register(null), /adapter required/);
  for (const k of ['id', 'chain', 'isAddress', 'deriveFromPhrase', 'parseSecret', 'store']) assert.throws(() => CF.register(fake({ [k]: undefined })), /missing/, 'missing ' + k);
  assert.throws(() => CF.register(fake({ id: 'svm' })), /already registered/);
  assert.throws(() => CF.register(fake({ chain: { chainId: SOL.CHAIN_ID } })), /already used/);
  for (const bad of [0, -5, 1.5, 2 ** 60, '7']) assert.throws(() => CF.register(fake({ chain: { chainId: bad } })), /safe integer/);
  global.getAllChains = () => [{ chainId: 1 }, { chainId: 12345 }, { chainId: null }];
  assert.throws(() => CF.register(fake({ chain: { chainId: 12345 } })), /collides with an EVM chain/);
  delete global.getAllChains;
  eq(CF.list().length, 1, 'failed registrations leave no trace');
  // flag off: sol-family registers nothing
  { const saved = window.ChainFamilies; let called = 0;
    window.ChainFamilies = { register: () => { called++; } }; delete SOL.family; backing.one_solana_enabled = '0';
    load('scripts/features/solana/sol-family.js');
    assert.strictEqual(called, 0, 'flag off must not register'); assert.strictEqual(SOL.family, undefined);
    delete backing.one_solana_enabled; window.ChainFamilies = saved; SOL.family = CF.get('svm'); }
  CF.register(fake({ id: 'test', isAddress: s => s === 'zzz' }));
  eq(CF.list().map(f => f.id), ['svm', 'test']); eq(CF.classifyAddress('zzz'), 'test'); assert.ok(CF.isFamilyChainId(4242424242));

  // ══ JSON-RPC client (mocked transport) ══
  const calls = [];
  let handler = () => ({ status: 200, text: JSON.stringify({ jsonrpc: '2.0', id: 1, result: 'ok' }) });
  const clock = { t: 1000000 };
  SOL.rpc.configure({ transport: async (url, body) => { calls.push({ url, body: JSON.parse(body) }); return handler(url, calls.length); },
    sleep: async ms => { clock.t += ms; }, now: () => clock.t, minIntervalMs: 0, backoffMs: 0, badMs: 600000 });
  const [E1, E2, E3] = SOL.rpc.DEFAULT_ENDPOINTS;
  const reset = () => { calls.length = 0; SOL.rpc._reset(); };
  const ok = r => ({ status: 200, text: JSON.stringify({ jsonrpc: '2.0', id: 1, result: r }) });
  const rpcErr = (code, message) => ({ status: 200, text: JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code, message } }) });

  eq(SOL.rpc.endpoints(), [E1, E2, E3]);
  backing.one_custom_rpcs_v1 = JSON.stringify({ [SOL.CHAIN_ID]: { defaultRpc: 'https://my.rpc/', rpcs: ['https://a.example/x', 'http://insecure.example', 'https://u:p@evil.example', 'not a url', 'https://my.rpc', E2 + '/'] }, 1: { rpcs: ['https://evm.example'] } });
  eq(SOL.rpc.endpoints(), ['https://my.rpc', 'https://a.example/x', E2, E1, E3]);
  backing.one_custom_rpcs_v1 = '{broken'; eq(SOL.rpc.endpoints(), [E1, E2, E3]); delete backing.one_custom_rpcs_v1;

  reset();
  eq(await SOL.rpc.call('getHealth', []), 'ok');
  eq(calls[0].body.jsonrpc, '2.0'); eq(calls[0].body.method, 'getHealth'); eq(calls[0].body.params, []); eq(calls[0].url, E1);

  // 429 on the first endpoint -> second answers; the health index then starts at the second one
  reset(); handler = (url) => (url === E1 ? { status: 429, text: 'slow down' } : ok('two'));
  eq(await SOL.rpc.call('m', []), 'two'); eq(calls.map(c => c.url), [E1, E2]);
  calls.length = 0; eq(await SOL.rpc.call('m', []), 'two'); eq(calls.map(c => c.url), [E2], 'health index remembered');
  // every kind of transient failure rotates
  for (const [name, bad] of [['network', () => { throw new Error('ECONNRESET'); }], ['500', () => ({ status: 500, text: '' })], ['bad json', () => ({ status: 200, text: '<html>' })],
    ['no result', () => ({ status: 200, text: '{"jsonrpc":"2.0","id":1}' })], ['node unhealthy', () => rpcErr(-32005, 'Node is unhealthy')], ['408', () => ({ status: 408, text: '' })]]) {
    reset(); handler = (url) => (url === E1 ? bad() : ok(name));
    eq(await SOL.rpc.call('m', []), name, 'rotate on ' + name);
  }
  // deterministic RPC errors are NOT retried elsewhere
  reset(); handler = () => rpcErr(-32602, 'Invalid params');
  { const e = await rejects(SOL.rpc.call('m', []), -32602, 'deterministic error'); eq(e.name, 'SolRpcError'); eq(calls.length, 1); }
  reset(); handler = () => rpcErr(-32002, 'Transaction simulation failed');
  await rejects(SOL.rpc.call('simulateTransaction', []), -32002); eq(calls.length, 1);
  // 403 cools an endpoint down: it is skipped until badMs has passed, then used again
  reset(); handler = (url) => (url === E1 ? { status: 403, text: 'forbidden' } : ok('v'));
  eq(await SOL.rpc.call('m', []), 'v'); eq(calls.map(c => c.url), [E1, E2]);
  calls.length = 0; handler = (url) => (url === E1 ? ok('back') : { status: 500, text: '' });
  await rejects(SOL.rpc.call('m', [])); assert.ok(!calls.some(c => c.url === E1), 'cooling endpoint is skipped');
  clock.t += 600001; calls.length = 0;
  eq(await SOL.rpc.call('m', []), 'back'); assert.ok(calls.some(c => c.url === E1), 'endpoint used again after the cool-down');
  // all endpoints failing -> one clear error after the attempt limit
  reset(); handler = () => ({ status: 503, text: '' });
  { const e = await rejects(SOL.rpc.call('m', [])); eq(e.name, 'SolRpcUnavailable'); eq(calls.length, 6); assert.ok(/503/.test(e.message)); }
  // throttle: two calls on one endpoint are >= minIntervalMs apart (fake clock advanced by sleep)
  reset(); handler = () => ok(1); SOL.rpc.configure({ minIntervalMs: 250 });
  { const t0 = clock.t; await SOL.rpc.call('m', []); await SOL.rpc.call('m', []); await SOL.rpc.call('m', []);
    assert.ok(clock.t - t0 >= 500, 'throttled by ' + (clock.t - t0) + ' ms'); }
  SOL.rpc.configure({ minIntervalMs: 0 });

  // convenience wrappers: parameter shapes and result types
  reset(); handler = () => ok({ context: { slot: 9 }, value: 123456789 });
  eq(await SOL.rpc.getBalance(A0), 123456789n); eq(calls[0].body.params, [A0, { commitment: 'confirmed' }]);
  reset(); handler = () => ok({ context: { slot: 9 }, value: { blockhash: 'BH', lastValidBlockHeight: 77 } });
  eq(await SOL.rpc.getLatestBlockhash(), { blockhash: 'BH', lastValidBlockHeight: 77, slot: 9 });
  reset(); handler = () => ok({ value: [{ pubkey: 'p' }] });
  eq(await SOL.rpc.getTokenAccountsByOwner(A0, SOL.PROGRAMS.token), [{ pubkey: 'p' }]);
  eq(calls[0].body.params, [A0, { programId: SOL.PROGRAMS.token }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
  reset(); handler = (u, n) => ok({ value: new Array(100).fill(null) });
  eq((await SOL.rpc.getMultipleAccounts(new Array(250).fill(A0))).length, 300); eq(calls.map(c => c.body.params[0].length), [100, 100, 50]);
  reset(); handler = () => ok('SIG');
  eq(await SOL.rpc.sendRaw('AAAA'), 'SIG'); eq(calls[0].body.params, ['AAAA', { encoding: 'base64', skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 0 }]);
  reset(); handler = () => ok({ value: [{ confirmationStatus: 'finalized' }] });
  eq(await SOL.rpc.getStatuses(['s']), [{ confirmationStatus: 'finalized' }]); eq(calls[0].body.params, [['s'], { searchTransactionHistory: false }]);
  reset(); handler = () => ok({ value: { err: null, logs: [] } });
  eq(await SOL.rpc.simulate('AAAA'), { err: null, logs: [] });
  eq(calls[0].body.params, ['AAAA', { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' }]);
  SOL.rpc.configure({ transport: null }); reset();

  // ══ encrypted store (real OneCrypto, real AES-GCM) ══
  const S = SOL.store, KEY = S.KEY;
  const events = []; ['store:loaded', 'store:change', 'store:selected', 'store:locked'].forEach(n => SOL.on(n, d => events.push(n)));
  OneCrypto.clearSecret();
  eq(await S.loadAsync(), false, 'no secret -> not unlocked'); assert.ok(S.isLoaded() && !S.isUnlocked());
  await rejects(S.addGroup({ name: 'X', wallets: [{ keypair: kp0 }] }), 'LOCKED', 'locked add');
  eq(backing[KEY], undefined, 'nothing written while locked');
  OneCrypto.setSecret('one:master:test-A');
  eq(await S.loadAsync(), true); assert.ok(S.isUnlocked()); eq(S.getGroups(), []); eq(S.counts(), { groups: 0, wallets: 0 });

  const kps = SOL.derive.many(PHRASE, 0, 3);
  const spec = (name, extra) => Object.assign({ name, source: 'created', derivation: 'bip44change', wallets: kps.map((k, i) => ({ keypair: k, phrase: PHRASE, index: i, label: i === 0 ? 'first' : '' })) }, extra || {});
  const r1 = await S.addGroup(spec('Main', { linkedGroupId: 'wg-123' }));
  eq([r1.added, r1.skipped], [3, 0]); assert.ok(/^sg-\d+$/.test(r1.id));
  // storage holds ciphertext only
  { const raw = backing[KEY], st = JSON.parse(raw);
    eq(st.length, 1); eq(st[0].addrs, [V[0], V[1], V[2]]); eq(st[0].idx, [0, 1, 2]); eq(st[0].labels, ['first', '', '']); eq(st[0].linkedGroupId, 'wg-123');
    assert.ok(st[0].keys.every(k => k.startsWith('ncx4:')) && st[0].mnemonics.every(m => m.startsWith('ncx4:')));
    assert.ok(!raw.includes('abandon') && !raw.includes(SECRET0) && !raw.includes(Buffer.from(kp0.secretKey).toString('hex')), 'plaintext leaked into storage'); }
  // the public view has no secrets, and signing works
  { const pub = JSON.stringify(S.getGroups()); assert.ok(!pub.includes('abandon') && !pub.includes(SECRET0) && !/ncx4/.test(pub)); }
  eq(S.getGroup(r1.id).wallets.map(w => [w.address, w.label, w.index, w.hasPhrase, w.unlocked]), [[V[0], 'first', 0, true, true], [V[1], '', 1, true, true], [V[2], '', 2, true, true]]);
  eq(S.findByLinked('wg-123').id, r1.id); eq(S.findByLinked('nope'), null); eq(S.findAddress(V[2]), { groupId: r1.id, walletIdx: 2 }); eq(S.findAddress('x'), null);
  eq(S.addresses().length, 3); assert.ok(S.hasWallets());
  { const kp = S.keypairFor(V[1]); assert.ok(kp); eq(addrOf(kp), V[1]);
    const t = new solanaWeb3.Transaction({ feePayer: kp.publicKey, recentBlockhash: SOL.b58.encode(new Uint8Array(32).fill(1)) }).add(solanaWeb3.SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: kp0.publicKey, lamports: 1 }));
    t.sign(kp); assert.ok(t.verifySignatures()); }
  eq(S.keypairFor('11111111111111111111111111111111'), null); eq(S.revealSecret(V[0]), SECRET0); eq(S.revealPhrase(V[0]), PHRASE);
  // validation: failed adds change nothing
  { const before = backing[KEY];
    await rejects(S.addGroup(spec('main')), 'NAME_TAKEN', 'case-insensitive name'); await rejects(S.addGroup(spec('   ')), 'INVALID'); await rejects(S.addGroup(spec('x'.repeat(61))), 'INVALID');
    await rejects(S.addGroup({ name: 'Bad', wallets: [{ secret: 'garbage' }] }), 'INVALID'); await rejects(S.addGroup({ name: 'Empty', wallets: [] }), 'INVALID');
    await rejects(S.addGroup({ name: 'Ph', wallets: [{ keypair: kp0, phrase: 'not a phrase' }] }), 'INVALID');
    await rejects(S.addGroup({ name: 'Ix', wallets: [{ keypair: kp0, index: -3 }] }), 'INVALID');
    eq(backing[KEY], before, 'storage untouched by rejected changes'); }
  // import by key: duplicates inside a group are skipped, derivation falls back to 'import'
  const r2 = await S.addGroup({ name: 'Keys', wallets: [{ secret: SECRET0 }, { secret: arr }, { keypair: SOL.derive.fromPhrase(PHRASE, 4) }] });
  eq([r2.added, r2.skipped], [2, 1]); eq(S.getGroup(r2.id).derivation, 'import'); eq(S.getGroup(r2.id).source, 'imported'); eq(S.getGroup(r2.id).wallets[0].hasPhrase, false);
  eq((await S.addWallets(r2.id, [{ keypair: SOL.derive.fromPhrase(PHRASE, 4) }, { keypair: SOL.derive.fromPhrase(PHRASE, 9) }])), { added: 1, skipped: 1 });
  await rejects(S.addWallets('nope', []), 'NOT_FOUND');
  // rename / label / link / selection
  eq(await S.renameGroup(r2.id, 'Keys 2'), true); await rejects(S.renameGroup(r2.id, 'main'), 'NAME_TAKEN'); await rejects(S.renameGroup('nope', 'Z'), 'NOT_FOUND');
  eq(await S.setLabel(r1.id, 2, '  third  '), true); eq(S.getGroup(r1.id).wallets[2].label, 'third'); await rejects(S.setLabel(r1.id, 9, 'x'), 'NOT_FOUND');
  eq(await S.setLinked(r2.id, 'wg-9'), true); eq(S.getGroup(r2.id).linkedGroupId, 'wg-9'); eq(await S.setLinked(r2.id, null), true); eq(S.getGroup(r2.id).linkedGroupId, null);
  eq(S.getSelected(), null); assert.ok(S.setSelected(r1.id, 1)); eq(S.getSelected(), { groupId: r1.id, idx: 1, address: V[1] });
  assert.ok(!S.setSelected(r1.id, 7) && !S.setSelected('nope', 0) && !S.setSelected(r1.id, -1)); eq(S.getSelected().idx, 1);
  backing[S.SEL_KEY] = JSON.stringify({ g: r1.id, i: 99 }); eq(S.getSelected().idx, 0, 'out-of-range index falls back to 0'); backing[S.SEL_KEY] = '{bad'; eq(S.getSelected(), null);
  S.setSelected(r1.id, 1);

  // lock: secrets leave memory, addresses stay, nothing can sign or be changed, storage is untouched
  { const before = backing[KEY]; S.clearCache();
    assert.ok(!S.isUnlocked()); eq(S.keypairFor(V[0]), null); eq(S.revealSecret(V[0]), null); eq(S.revealPhrase(V[0]), null);
    eq(S.getGroup(r1.id).wallets.map(w => w.unlocked), [false, false, false]); eq(S.getGroup(r1.id).wallets[0].address, V[0]);
    await rejects(S.renameGroup(r1.id, 'Main 2'), 'LOCKED', 'rename while locked'); eq(backing[KEY], before); }
  eq(await S.loadAsync(), true); eq(addrOf(S.keypairFor(V[0])), V[0]); assert.ok(S.isUnlocked());
  // a load requested BEFORE a re-lock must not resurrect secrets
  { const p = S.loadAsync(); S.clearCache(); await p; eq(S.keypairFor(V[0]), null, 'load requested before clearCache'); assert.ok(!S.isUnlocked()); }
  await S.loadAsync();

  // wrong secret: nothing decrypts, ciphertext is preserved byte for byte, changes are refused
  { const before = backing[KEY]; OneCrypto.setSecret('one:master:WRONG');
    eq(await S.loadAsync(), false); eq(S.keypairFor(V[0]), null); eq(S.getGroups().length, 2); eq(S.getGroup(r1.id).wallets[0].address, V[0]);
    const e = await rejects(S.renameGroup(r1.id, 'Main 3'), 'LOCKED', 'rename with wrong secret'); assert.ok(/decrypted|Unlock/.test(e.message));
    await rejects(S.addGroup(spec('Another')), 'LOCKED'); await S.reencryptAsync().then(r => eq(r, false)); eq(backing[KEY], before, 'ciphertext preserved');
    OneCrypto.setSecret('one:master:test-A'); eq(await S.loadAsync(), true); eq(addrOf(S.keypairFor(V[2])), V[2]); }

  // re-encrypt after the master secret changed
  { const before = backing[KEY]; OneCrypto.setSecret('one:master:test-B');
    eq(await S.reencryptAsync(), true); assert.notStrictEqual(backing[KEY], before); S.clearCache();
    eq(await S.loadAsync(), true, 'readable under the new secret'); eq(addrOf(S.keypairFor(V[1])), V[1]); eq(S.revealPhrase(V[1]), PHRASE);
    OneCrypto.setSecret('one:master:test-A'); eq(await S.loadAsync(), false, 'no longer readable under the old secret');
    OneCrypto.setSecret('one:master:test-B'); eq(await S.loadAsync(), true); }

  // unknown / hand-edited entries are preserved verbatim; one that looks like plaintext key material blocks every write
  { const st = JSON.parse(backing[KEY]), groupsOnly = JSON.stringify(st), weird = { foo: 1 };
    backing[KEY] = JSON.stringify(st.concat([weird, 'str'])); await S.loadAsync();
    eq(S.getGroups().length, 2); await S.renameGroup(r1.id, 'Main'); const out = JSON.parse(backing[KEY]); eq(out.slice(-2), [weird, 'str'], 'opaque entries kept'); eq(out.length, 4);
    const evil = JSON.stringify(st.concat([{ id: 'sg-x', name: 'x', keys: ['plain-looking'], addrs: ['nope'] }])); backing[KEY] = evil; await S.loadAsync();
    await rejects(S.renameGroup(r1.id, 'Main'), 'PLAINTEXT'); eq(backing[KEY], evil, 'nothing written');
    backing[KEY] = groupsOnly; await S.loadAsync(); eq(S.getGroups().length, 2); }
  // the store never claims success when storage refuses the write (e.g. the global guard blocks it) or is full
  { const before = backing[KEY], count = S.counts(), orig = localStorage.setItem;
    localStorage.setItem = () => {}; await rejects(S.addGroup(spec('Ghost')), 'STORAGE'); eq(S.counts(), count);
    localStorage.setItem = () => { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; }; await rejects(S.addGroup(spec('Ghost')), 'STORAGE_FULL'); eq(S.counts(), count);
    localStorage.setItem = orig; eq(backing[KEY], before); }
  // concurrent changes are serialised and all land
  { const names = ['c1', 'c2', 'c3', 'c4', 'c5'];
    const res = await Promise.all(names.map((n, i) => S.addGroup({ name: n, wallets: [{ keypair: SOL.derive.fromPhrase(PHRASE, 20 + i) }] })));
    eq(new Set(res.map(r => r.id)).size, 5, 'unique ids'); const st = JSON.parse(backing[KEY]); assert.ok(names.every(n => st.some(g => g.name === n))); eq(S.getGroups().length, st.length); }
  // removing a group clears a selection that pointed at it
  { S.setSelected(r1.id, 0); await S.removeGroup(r2.id); assert.ok(!S.getGroup(r2.id)); eq(S.getSelected().groupId, r1.id);
    await S.removeGroup(r1.id); eq(S.getSelected(), null); eq(backing[S.SEL_KEY], undefined); await rejects(S.removeGroup(r1.id), 'NOT_FOUND'); }
  // removal is the one change allowed on an undecryptable store
  { const rr = await S.addGroup(spec('Temp')); OneCrypto.setSecret('one:master:WRONG2'); await S.loadAsync(); await rejects(S.renameGroup(rr.id, 'T2'), 'LOCKED');
    eq(await S.removeGroup(rr.id), true); OneCrypto.setSecret('one:master:test-B'); await S.loadAsync(); }
  // unreadable storage: kept for recovery, never overwritten, wipe resets it
  { backing[KEY] = '{not json'; eq(await S.loadAsync(), false); eq(backing['one_sol_groups_v1_corrupt'], '{not json'); eq(S.getGroups(), []);
    await rejects(S.addGroup(spec('Z')), 'STORE_CORRUPT'); eq(backing[KEY], '{not json'); eq(await S.wipe(), true); eq(backing[KEY], undefined); eq(backing['one_sol_groups_v1_corrupt'], undefined);
    const rz = await S.addGroup(spec('After wipe')); eq(rz.added, 3); await S.wipe(); eq(S.getGroups(), []); assert.ok(!S.hasWallets()); }
  for (const n of ['store:loaded', 'store:change', 'store:selected', 'store:locked']) assert.ok(events.includes(n), 'event ' + n);

  // ══ storage guard (the real script, run against a stub Storage) ══
  { const data = {}; class Storage {} Storage.prototype.setItem = function (k, v) { data[k] = String(v); }; Storage.prototype.getItem = function (k) { return k in data ? data[k] : null; };
    global.Storage = Storage; global.document = { addEventListener() {}, body: {} }; global.MutationObserver = class { observe() {} };
    load('scripts/features/wallet/key-privacy/fresh-key-helpers-and-storage-guard.js');
    const ls = new Storage(), warn = console.warn; console.warn = () => {};
    const put = (k, v) => { delete data[k]; ls.setItem(k, v); return k in data; };
    assert.ok(!put('foo', SECRET0), 'base58 secret key blocked'); assert.ok(!put('foo', arr), 'id.json byte array blocked');
    assert.ok(!put('foo', Buffer.from(kp0.secretKey.slice(0, 32)).toString('hex')) && !put('foo', '0x' + 'a'.repeat(64)), 'hex keys still blocked');
    assert.ok(!put('foo', PHRASE), 'phrase still blocked'); assert.ok(put('foo', A0), 'an address is fine'); assert.ok(put('theme', 'dark'));
    assert.ok(put('one_other', SECRET0), 'other one_ keys keep their old behaviour');
    const enc = 'ncx4:AAAA.BBBB';
    assert.ok(put('one_sol_groups_v1', '[]')); assert.ok(put('one_sol_groups_v1', JSON.stringify([{ keys: [enc], mnemonics: ['', enc] }])));
    assert.ok(!put('one_sol_groups_v1', JSON.stringify([{ keys: [SECRET0], mnemonics: [''] }])), 'plaintext secret blocked');
    assert.ok(!put('one_sol_groups_v1', JSON.stringify([{ keys: [enc], mnemonics: [PHRASE] }])), 'plaintext phrase blocked');
    assert.ok(!put('one_sol_groups_v1', JSON.stringify([{ keys: [enc, 'x'], mnemonics: [] }]))); assert.ok(!put('one_sol_groups_v1', '{oops')); assert.ok(!put('one_sol_groups_v1', '{"keys":[]}'));
    console.warn = warn;
    const src = fs.readFileSync(path.join(root, 'scripts/features/wallet/key-privacy/fresh-key-helpers-and-storage-guard.js'), 'utf8');
    eq((src.match(/\{86,90\}/g) || []).length, 2, 'setItem guard and cleanup routine both know the Solana key shape'); }

  // ══ EVM provider guards (functions extracted from the real file) ══
  { const src = fs.readFileSync(path.join(root, 'scripts/features/wallet/app-main/price-cache-rpc-fallback-and-token-loading-part1.js'), 'utf8');
    const grab = h => { const i = src.indexOf(h); assert.ok(i >= 0, h); let d = 0; for (let k = src.indexOf('{', i); k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}' && --d === 0) return src.slice(i, k + 1); } };
    const code = ['function _makeProvider(', 'async function _withRpcFallback(', 'async function _getProviderWithFallback('].map(grab).join('\n');
    const fns = new Function('ethers', '_getRpcListForChain', '_rpcIsAuthError', '_providerCache', '_withRpcHealthIdx', '_rpcBadUntil', code + '\nreturn { _makeProvider, _withRpcFallback, _getProviderWithFallback };')(
      { JsonRpcProvider: class { constructor(rpc, id) { this.rpc = rpc; this.id = id; } getBlockNumber() { return Promise.resolve(1); } } },
      () => ['https://a.example'], () => false, {}, {}, {});
    assert.strictEqual(fns._makeProvider('https://a.example', 1).id, 1, 'EVM unchanged');
    assert.strictEqual(fns._makeProvider('https://a.example').id, undefined, 'no chain id unchanged');
    assert.throws(() => fns._makeProvider('https://a.example', SOL.CHAIN_ID), /Not an EVM chain/);
    assert.throws(() => fns._makeProvider('https://a.example', String(SOL.CHAIN_ID)), /Not an EVM chain/);
    assert.throws(() => fns._makeProvider('https://a.example', 4242424242), /Not an EVM chain/, 'any registered family is guarded');
    eq(await fns._withRpcFallback(1, async p => p.id + 6), 7); eq((await fns._getProviderWithFallback(1)).id, 1);
    await rejects(fns._withRpcFallback(SOL.CHAIN_ID, async () => 1), null, '_withRpcFallback'); await rejects(fns._getProviderWithFallback(SOL.CHAIN_ID), null, '_getProviderWithFallback');
    const e = await rejects(fns._withRpcFallback(SOL.CHAIN_ID, async () => 1)); assert.ok(/Not an EVM chain/.test(e.message)); }


  // ══ wallet management logic (SOL.wallets): parsing, linked save + rollback, auto-derive, picker union ══
  { const W = SOL.wallets, S = SOL.store;
    OneCrypto.setSecret('one:master:test-W'); await S.wipe(); eq(await S.loadAsync(), true);
    const A0 = 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk';
    const P2 = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
    const kpA = solanaWeb3.Keypair.generate(), kpB = solanaWeb3.Keypair.generate();
    const secA = SOL.b58.encode(kpA.secretKey);

    // phrase parsing: numbering / symbols ignored, invalid + duplicate lines counted, nothing stored
    { const r = W.parsePhrases('1. ' + PHRASE + '\n\n  ' + PHRASE.toUpperCase() + '  \nnot a real phrase at all really nope no way\n2) ' + P2);
      eq(r.phrases, [PHRASE, P2]); eq(r.invalid, [4]); eq(r.duplicates, 1); assert.ok(!r.empty);
      assert.ok(W.parsePhrases('  \n\n').empty); eq(W.parsePhrases('').phrases, []); }
    // key parsing: base58 secret, 32-byte seed, JSON byte array; bad / duplicate lines
    { const r = W.parseKeys(secA + '\n' + JSON.stringify(Array.from(kpB.secretKey)) + '\n' + SOL.b58.encode(kpA.secretKey.slice(0, 32)) + '\nnot-a-key\n' + secA);
      eq(r.addresses, [kpA.publicKey.toBase58(), kpB.publicKey.toBase58()]); eq(r.invalid, [4]); eq(r.duplicates, 2); eq(r.keys[0], secA);
      eq(W.parseKeys('0x' + '11'.repeat(32)).invalid, [1], 'an EVM key never parses as Solana'); }

    // preview shows addresses only; vector: first address of the test phrase
    eq(W.previewPhrase(PHRASE, 0, 2).map(x => x.index), [0, 1]); eq(W.previewPhrase(PHRASE, 0, 1)[0].address, A0);
    assert.ok(!JSON.stringify(W.previewPhrase(PHRASE, 0, 1)).includes(PHRASE));
    for (const [f, c] of [[-1, 1], [0, 0], [0, W.MAX_INDEX_SPAN + 1], [1.5, 1], [SOL.derive.MAX_INDEX, 2]]) assert.throws(() => W.previewPhrase(PHRASE, f, c), e => e.code === 'INVALID', 'range ' + f + ',' + c);

    // building: order is phrase by phrase, index low to high (the EVM order)
    { const g = W.buildPhraseGroup('Main', [PHRASE, P2], { from: 0, count: 2 });
      eq(g.wallets.map(w => [w.phrase === PHRASE ? 0 : 1, w.index]), [[0, 0], [0, 1], [1, 0], [1, 1]]); eq(g.derivation, 'bip44change'); eq(g.wallets[0].keypair.publicKey.toBase58(), A0);
      eq(W.buildPhraseGroup('L', [PHRASE], { count: 1, scheme: 'bip44' }).derivation, 'bip44');
      assert.throws(() => W.buildPhraseGroup('x', []), e => e.code === 'INVALID'); assert.throws(() => W.buildKeyGroup('x', []), e => e.code === 'INVALID'); }

    // saveLinked: Solana first, then EVM (verified on disk); linked afterwards
    const evmPut = (id, name) => { const arr = JSON.parse(backing.one_wallet_groups || '[]'); arr.push({ id, name, keys: ['ncx4:x'] }); backing.one_wallet_groups = JSON.stringify(arr); };
    { const r = await W.saveLinked({ solGroup: W.buildPhraseGroup('Linked', [PHRASE], { count: 2 }), saveEvm: () => { evmPut('wg-1', 'Linked'); return 'wg-1'; } });
      eq(r.evmId, 'wg-1'); eq(r.added, 2); eq(S.findByLinked('wg-1').id, r.solId); eq(S.getGroup(r.solId).wallets[0].address, A0);
      eq(S.counts().groups, 1); }
    // EVM save reports failure -> nothing is left in the Solana store
    { const before = backing.one_sol_groups_v1;
      const e = await rejects(W.saveLinked({ solGroup: W.buildPhraseGroup('Rolled back', [P2], { count: 1 }), saveEvm: () => null }), 'EVM_SAVE_FAILED');
      eq(backing.one_sol_groups_v1, before, 'rolled back: stored value identical'); eq(S.getGroups().length, 1); assert.ok(!/ncx4|secret/i.test(e.message)); }
    // EVM save claims success but never reaches storage -> removeEvm called, Solana rolled back
    { let removed = null;
      await rejects(W.saveLinked({ solGroup: W.buildPhraseGroup('Ghost', [P2], { count: 1 }), saveEvm: () => 'wg-ghost', removeEvm: id => { removed = id; }, evmTimeoutMs: 150 }), 'EVM_SAVE_FAILED');
      eq(removed, 'wg-ghost'); eq(S.getGroups().length, 1); }
    // name clash on the Solana side: refused before EVM is touched
    { let called = false;
      await rejects(W.saveLinked({ solGroup: W.buildPhraseGroup('linked', [P2], { count: 1 }), saveEvm: () => { called = true; return 'wg-x'; } }), 'NAME_TAKEN');
      assert.ok(!called, 'EVM save not attempted'); }

    // key import is Solana-only, ciphertext at rest
    { const r = await W.saveSolOnly(W.buildKeyGroup('Keys', W.parseKeys(secA + '\n' + SOL.b58.encode(kpB.secretKey)).keys));
      eq(r.added, 2); eq(S.getGroup(r.id).linkedGroupId, null); eq(S.getGroup(r.id).derivation, 'import');
      assert.ok(!backing.one_sol_groups_v1.includes(secA), 'secret key not stored in plaintext'); assert.ok(!backing.one_sol_groups_v1.includes(PHRASE), 'phrase not stored in plaintext'); }

    // created wallets: fresh valid phrases, index 0, source 'created'
    { const gen = W.generate(3); eq(gen.length, 3); eq(new Set(gen.map(g => g.phrase)).size, 3); eq(new Set(gen.map(g => g.address)).size, 3);
      gen.forEach(g => { assert.ok(SOL.derive.isValidPhrase(g.phrase)); eq(g.phrase.split(' ').length, 12); eq(g.address, SOL.derive.fromPhrase(g.phrase, 0).publicKey.toBase58()); });
      const r = await W.saveSolOnly(W.buildCreatedGroup('Fresh', gen)); eq(S.getGroup(r.id).source, 'created'); eq(S.getGroup(r.id).wallets.map(w => w.address), gen.map(g => g.address));
      eq(S.revealPhrase(gen[1].address), gen[1].phrase);
      assert.throws(() => W.generate(0), e => e.code === 'INVALID'); assert.throws(() => W.generate(101), e => e.code === 'INVALID'); }

    // auto-derive for existing EVM groups: only groups whose every wallet kept its phrase; idempotent; links by id
    { const evm = [
        { id: 'wg-c1', name: 'Created A', source: 'created', keys: ['k1', 'k2'], mnemonics: [PHRASE, P2] },
        { id: 'wg-i1', name: 'Imported by phrase', source: 'imported', keys: ['k3'], mnemonics: [] },
        { id: 'wg-m1', name: 'Mixed', source: 'created', keys: ['k4', 'k5'], mnemonics: [PHRASE, ''] },
        { id: 'wg-c2', name: 'Fresh', source: 'created', keys: ['k6'], mnemonics: [P2] },   // name taken in the Solana store
        { id: 'wg-1', name: 'Linked', keys: ['k7'], mnemonics: [PHRASE] },                // already linked above
      ];
      const r = await W.autoDeriveExisting(evm);
      eq(r.added, ['Created A', 'Fresh (SOL)']); eq(r.skipped, 2);
      const g = S.findByLinked('wg-c1'); eq(g.count, 2); eq(g.wallets[0].address, A0); eq(g.wallets[1].address, SOL.derive.fromPhrase(P2, 0).publicKey.toBase58());
      assert.ok(!S.findByLinked('wg-i1') && !S.findByLinked('wg-m1'));
      eq((await W.autoDeriveExisting(evm)).added, [], 'second run adds nothing'); eq(S.getGroups().length, 5);
      S.clearCache(); eq((await W.autoDeriveExisting(evm)).added, [], 'locked: does nothing'); eq(await S.loadAsync(), true); }

    // picker union: linked groups once, EVM-only and Solana-only kept
    { const evm = [{ id: 'wg-c1', name: 'Created A', keys: ['k1', 'k2'] }, { id: 'wg-i1', name: 'Imported by phrase', keys: ['k3'] }];
      const u = W.unionGroups(evm); const byName = Object.fromEntries(u.map(x => [x.name, x]));
      eq(byName['Created A'].evmCount, 2); eq(byName['Created A'].solCount, 2); assert.ok(byName['Created A'].solId && byName['Created A'].evmId);
      eq(byName['Imported by phrase'].solId, null); eq(byName['Keys'].evmId, null); eq(byName['Keys'].solCount, 2);
      eq(u.filter(x => x.name === 'Created A').length, 1, 'linked entry appears once'); eq(u.length, 2 + S.getGroups().length - 1); }

    // selecting + deleting a group applies to the Solana side too
    { assert.ok(W.selectForEvmGroup('wg-c1', 1)); eq(S.getSelected().idx, 1); assert.ok(!W.selectForEvmGroup('wg-none')); assert.ok(W.selectForEvmGroup('wg-c1', 99)); eq(S.getSelected().idx, 0, 'out-of-range index falls back to 0');
      const n = S.getGroups().length; assert.ok(await W.removeLinked('wg-c1')); eq(S.getGroups().length, n - 1); assert.ok(!(await W.removeLinked('wg-c1')), 'no Solana side left'); }

    // wiring: delete hook + unlock hooks exist in the EVM files, and the new script is referenced once
    { const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
      assert.ok(/SOL\.wallets\.removeLinked\(id\)/.test(rd('scripts/features/wallet/app-main/wallet-group-mnemonics-and-key-editing-part1.js')), 'removeWalletGroup hook');
      assert.ok(/scheduleAutoDerive/.test(rd('scripts/features/wallet/lock-security.js')) && /scheduleAutoDerive/.test(rd('scripts/features/wallet/app-main/app-open-and-chart-price-fetchers-part1.js')), 'unlock hooks');
      eq((fs.readFileSync(path.join(root, '..', 'html-src/index.src.html'), 'utf8').match(/sol-wallets\.js/g) || []).length, 1); }
    await S.wipe(); OneCrypto.setSecret('one:master:test-A'); }

  // ══ wallet screens (sol-wallets-ui.js, fake DOM): key family, linked saves, lists, detail, export, receive ══
  { const W = SOL.wallets, S = SOL.store;
    OneCrypto.setSecret('one:master:test-U'); await S.wipe(); eq(await S.loadAsync(), true); delete backing.one_wallet_groups;
    const P2 = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
    const A0 = 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk';
    const store = {}, toasts = [], copied = []; let qrOpts = null;
    const els = new Proxy(store, { get: (t, k) => t[k] || mk(k) });
    const cl = () => ({ _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle(c, f) { (f === undefined ? !this._s.has(c) : f) ? this._s.add(c) : this._s.delete(c); }, contains(c) { return this._s.has(c); } });
    const mk = id => (store[id] = store[id] || { id, value: '', textContent: '', _html: '', get innerHTML() { return this._html; }, set innerHTML(v) { this._html = String(v); this.children.length = 0; }, style: {}, dataset: {}, children: [], placeholder: '', maxLength: 0, className: '', classList: cl(),
      appendChild(c) { this.children.push(c); }, addEventListener(ev, fn) { this._h = fn; }, focus() {}, select() {}, setAttribute() {}, getAttribute() { return null; } });
    global.document = { getElementById: mk, readyState: 'complete', addEventListener() {}, createElement: () => mk('el' + Math.random()) };
    global.showToast = (m) => { toasts.push(String(m)); }; global.haptic = () => {};
    Object.defineProperty(global, 'navigator', { value: { clipboard: { writeText: t => { copied.push(t); return Promise.resolve(); } } }, configurable: true, writable: true });
    global.QRCode = function (el, o) { qrOpts = o; }; global.QRCode.CorrectLevel = { M: 1 };
    load('scripts/features/solana/sol-wallets-ui.js');
    const U = SOL.ui; assert.ok(U && U.wallets);
    const last = () => toasts[toasts.length - 1] || '';
    const settle = async () => { await new Promise(r => setTimeout(r, 450)); };
    const evmPut = (id, name) => { const arr = JSON.parse(backing.one_wallet_groups || '[]'); arr.push({ id, name, keys: ['ncx4:x'] }); backing.one_wallet_groups = JSON.stringify(arr); return id; };
    const kpA = solanaWeb3.Keypair.generate(), kpB = solanaWeb3.Keypair.generate();
    const secA = SOL.b58.encode(kpA.secretKey), secB = SOL.b58.encode(kpB.secretKey);

    // family selector: shown only when enabled; key family never leaks into the phrase tab; flag off = EVM behaviour
    U.onImportOpen(); eq(els['sol-fam'].style.display, 'flex'); eq(els['sol-phrase-box'].style.display, 'flex'); assert.ok(!U.keyFamilyIsSol());
    U.setKeyFamily('sol', true); assert.ok(U.keyFamilyIsSol()); assert.ok(els['wg-fam-sol'].classList.contains('active') && !els['wg-fam-evm'].classList.contains('active'));
    assert.ok(/base58/i.test(els['wg-key-textarea'].placeholder));
    backing.one_solana_enabled = '0'; assert.ok(!U.keyFamilyIsSol(), 'flag off -> EVM'); U.onImportOpen(); eq(els['sol-fam'].style.display, 'none'); delete backing.one_solana_enabled;
    U.onImportOpen(); eq(U.keyFamilyIsSol(), false, 'opening the screen resets to EVM');

    // key tab on Solana: live count + preview (addresses only, never the key)
    U.setKeyFamily('sol', true);
    els['wg-key-textarea'].value = secA + '\n' + JSON.stringify(Array.from(kpB.secretKey)) + '\nnot-a-key\n' + secA + '\n0x' + '11'.repeat(32);
    eq(U.keyCount(), 2); U.renderKeyPreview();
    assert.ok(/2 valid/.test(els['wg-key-summary'].innerHTML) && /2 invalid/.test(els['wg-key-summary'].innerHTML) && /1 duplicate/.test(els['wg-key-summary'].innerHTML));
    assert.ok(els['wg-key-preview'].innerHTML.includes(kpA.publicKey.toBase58().slice(0, 5)) && !els['wg-key-preview'].innerHTML.includes(secA) && !els['wg-key-summary'].innerHTML.includes(secA));

    // saveKeys: Solana only, ciphertext at rest, box cleared, selected, no secret in toasts
    els['wg-key-textarea'].value = secA + '\n' + secB; els['wg-name-input'].value = 'UI Keys';
    await U.saveKeys('UI Keys');
    { const g = S.getGroups().find(x => x.name === 'UI Keys'); assert.ok(g); eq(g.count, 2); eq(g.linkedGroupId, null); eq(els['wg-key-textarea'].value, ''); eq(els['wg-name-input'].value, '');
      eq(S.getSelected().groupId, g.id); assert.ok(/saved \(2 Solana wallets\)/.test(last())); assert.ok(!backing.one_sol_groups_v1.includes(secA)); }
    els['wg-key-textarea'].value = 'garbage'; await U.saveKeys('Nope'); assert.ok(/No valid Solana keys/.test(last())); eq(S.getGroups().length, 1);
    els['wg-key-textarea'].value = secA; await U.saveKeys('ui keys'); assert.ok(/already exists/.test(last()), 'name clash message');
    els['wg-key-textarea'].value = ''; await U.saveKeys('Empty'); assert.ok(/at least one/.test(last()));

    // phrase import is linked: EVM group + Solana group, same order, selected, rollback on EVM failure
    global._wgParsePhrases = () => [{ phrase: PHRASE, valid: true }, { phrase: PHRASE, valid: true }, { phrase: 'bad', valid: false }, { phrase: P2, valid: true }];
    els['wg-mn-from'].value = '0'; els['wg-mn-to'].value = '1';
    assert.strictEqual(U.phraseLinkedSave('UI Phrase', () => evmPut('wg-ui-1', 'UI Phrase')), true); await settle();
    { const g = S.findByLinked('wg-ui-1'); assert.ok(g, 'linked'); eq(g.name, 'UI Phrase'); eq(g.count, 4, '2 unique phrases x indexes 0..1'); eq(g.wallets[0].address, A0); eq(g.wallets[2].address, SOL.derive.fromPhrase(P2, 0).publicKey.toBase58());
      eq(S.getSelected().groupId, g.id); assert.ok(/EVM \+ Solana \(4 wallets\)/.test(last())); assert.ok(!backing.one_sol_groups_v1.includes(PHRASE)); }
    els['wg-mn-to'].value = '0'; els['sol-deriv-scheme'].value = 'bip44';
    assert.strictEqual(U.phraseLinkedSave('UI Legacy', () => evmPut('wg-ui-2', 'UI Legacy')), true); await settle();
    eq(S.findByLinked('wg-ui-2').derivation, 'bip44'); eq(S.findByLinked('wg-ui-2').wallets[0].address, SOL.derive.fromPhrase(PHRASE, 0, 'bip44').publicKey.toBase58());
    { const n = S.getGroups().length;
      assert.strictEqual(U.phraseLinkedSave('UI Fail', () => null), true); await settle();
      eq(S.getGroups().length, n, 'EVM failed -> Solana rolled back'); assert.ok(/could not be saved/.test(last())); }
    els['wg-mn-from'].value = '0'; els['wg-mn-to'].value = '250';
    assert.strictEqual(U.phraseLinkedSave('UI Big', () => 'x'), false); assert.ok(/EVM only/.test(last()), 'too many wallets for Solana -> EVM only, with a notice');
    els['wg-mn-to'].value = '0'; global._wgParsePhrases = () => [];
    assert.strictEqual(U.phraseLinkedSave('UI None', () => 'x'), false);
    global._wgParsePhrases = () => [{ phrase: PHRASE, valid: true }];
    S.clearCache(); assert.strictEqual(U.phraseLinkedSave('UI Locked', () => 'x'), false); assert.ok(/unlock/i.test(last())); await S.loadAsync();
    backing.one_solana_enabled = '0'; assert.strictEqual(U.phraseLinkedSave('UI Off', () => 'x'), false); delete backing.one_solana_enabled;

    // Create: each wallet keeps its phrase; all-or-nothing; the EVM screen's clean-up runs only after both saved
    { let done = 0;
      assert.strictEqual(U.createdLinkedSave('UI Created', [PHRASE, P2], () => evmPut('wg-ui-3', 'UI Created'), () => { done++; }), true); await settle();
      const g = S.findByLinked('wg-ui-3'); assert.ok(g); eq(g.source, 'created'); eq(g.wallets.map(w => w.index), [0, 0]); eq(g.wallets[1].address, SOL.derive.fromPhrase(P2, 0).publicKey.toBase58()); eq(done, 1);
      eq(S.revealPhrase(g.wallets[1].address), P2);
      const n = S.getGroups().length;
      assert.strictEqual(U.createdLinkedSave('UI Created 2', [PHRASE], () => null, () => { done++; }), true); await settle();
      eq(S.getGroups().length, n); eq(done, 1, 'no clean-up after a failed save'); assert.ok(/could not be saved/.test(last()));
      assert.strictEqual(U.createdLinkedSave('UI Created 3', [PHRASE, 'not a phrase'], () => 'x', () => {}), false); assert.ok(/skipped/i.test(last()));
      eq(S.getGroups().length, n); }

    // lists: chip on linked EVM groups, stats, Solana-only section (names escaped)
    assert.ok(/\+ SOL/.test(U.groupBadge('wg-ui-1'))); eq(U.groupBadge('wg-none'), ''); backing.one_solana_enabled = '0'; eq(U.groupBadge('wg-ui-1'), ''); delete backing.one_solana_enabled;
    els['wg-key-textarea'].value = SOL.b58.encode(solanaWeb3.Keypair.generate().secretKey); await U.saveKeys('<img src=x onerror=alert(1)>');
    U.refresh();
    { const c = S.counts(); eq(els['sol-stat-groups'].textContent, String(c.groups)); eq(els['sol-stat-wallets'].textContent, String(c.wallets)); eq(els['sol-wg-stats'].style.display, 'grid');
      const only = els['sol-wg-list'].children; eq(only.length, W.unionGroups().filter(u => !u.evmId).length); eq(els['sol-wg-section'].style.display, 'flex');
      const html = only.map(r => r.innerHTML).join(''); assert.ok(!html.includes('<img'), 'group name escaped'); assert.ok(html.includes('&lt;img')); }

    // detail screen: addresses shown, never secrets; labels escaped; linked groups cannot be renamed / deleted here
    { const sg = S.getGroups().find(x => x.name === 'UI Keys'); U.openDetail(sg.id);
      eq(els['sol-wgd-title'].textContent, 'UI Keys'); eq(els['sol-wgd-list'].children.length, 2); assert.ok(els['sol-wgd-overlay'].classList.contains('open'));
      await S.setLabel(sg.id, 0, '<script>x</script>'); await new Promise(r => setTimeout(r, 10));
      const html = els['sol-wgd-list'].children.map(r => r.innerHTML).join('');
      assert.ok(html.includes(kpA.publicKey.toBase58()) && !html.includes(secA) && !html.includes(secB) && !html.includes('<script>') && html.includes('&lt;script&gt;'));
      assert.ok(!/Recovery phrase/.test(html), 'key-imported wallets have no phrase button'); eq(els['sol-wgd-rename'].style.display, 'flex');
      U.openDetail(S.findByLinked('wg-ui-1').id); eq(els['sol-wgd-rename'].style.display, 'none'); eq(els['sol-wgd-delete'].style.display, 'none'); eq(els['sol-wgd-note'].style.display, 'block');
      assert.ok(els['sol-wgd-list'].children.map(r => r.innerHTML).join('').includes('Recovery phrase'));
      const n = S.getGroups().length; await U.deleteGroup(); eq(S.getGroups().length, n, 'linked group: delete refused here'); }

    // rename / delete of a Solana-only group go through the in-page sheet
    { const sg = S.getGroups().find(x => x.name === 'UI Keys'); U.openDetail(sg.id);
      let p = U.renameGroup(); els['sol-sheet-input'].value = 'Renamed Keys'; U.sheetOk(); await p; eq(S.getGroup(sg.id).name, 'Renamed Keys'); eq(els['sol-wgd-title'].textContent, 'Renamed Keys');
      p = U.renameGroup(); els['sol-sheet-input'].value = 'UI Phrase'; U.sheetOk(); await p; eq(S.getGroup(sg.id).name, 'Renamed Keys', 'name already used by a linked Solana group: refused'); assert.ok(/already exists/.test(last()));
      p = U.renameGroup(); els['sol-sheet-input'].value = 'ui legacy'; U.sheetOk(); await p; eq(S.getGroup(sg.id).name, 'Renamed Keys', 'clash is case-insensitive'); assert.ok(/already exists/.test(last()));
      p = U.renameGroup(); U.sheetCancel(); await p;
      let q = U.deleteGroup(); assert.ok(els['sol-sheet-overlay'].classList.contains('open')); U.sheetCancel(); await q; assert.ok(S.getGroup(sg.id), 'cancel keeps the group');
      q = U.deleteGroup(); U.sheetOk(); await q; eq(S.getGroup(sg.id), null); assert.ok(!els['sol-wgd-overlay'].classList.contains('open')); }

    // export: confirm first, clipboard only, never on screen, nothing while locked
    { const lg = S.findByLinked('wg-ui-1'); U.openDetail(lg.id);
      const row = els['sol-wgd-list'].children[0], addr = lg.wallets[0].address, click = a => row._h({ target: { closest: () => ({ getAttribute: () => a }) }, stopPropagation() {} });
      copied.length = 0;
      click('key'); assert.ok(els['sol-sheet-overlay'].classList.contains('open')); assert.ok(!els['sol-sheet-text'].textContent.includes(S.revealSecret(addr))); U.sheetCancel(); await new Promise(r => setTimeout(r, 10)); eq(copied.length, 0, 'cancel copies nothing');
      click('key'); U.sheetOk(); await new Promise(r => setTimeout(r, 10)); eq(copied, [S.revealSecret(addr)]); assert.ok(/Secret key copied/.test(last()));
      click('phrase'); U.sheetOk(); await new Promise(r => setTimeout(r, 10)); eq(copied[1], PHRASE); assert.ok(/Recovery phrase copied/.test(last()));
      click('copy'); await new Promise(r => setTimeout(r, 10)); eq(copied[2], addr);
      click('qr'); eq(qrOpts.text, addr, 'QR holds the bare address'); eq(els['sol-rcv-addr'].textContent, addr); assert.ok(els['sol-receive-overlay'].classList.contains('open'));
      U.copyReceive(); await new Promise(r => setTimeout(r, 10)); eq(copied[3], addr); U.closeReceive(); assert.ok(!els['sol-receive-overlay'].classList.contains('open'));
      S.clearCache(); click('key'); U.sheetOk(); await new Promise(r => setTimeout(r, 10)); eq(copied.length, 4, 'locked: nothing copied'); assert.ok(/Unlock/.test(last()));
      // no toast, DOM text or markup ever carried a secret or a phrase
      const all = toasts.join('\n') + Object.values(els).map(e => e.textContent + e.innerHTML + e.value + e.placeholder).join('\n');
      assert.ok(!all.includes(secA) && !all.includes(secB) && !all.includes(PHRASE) && !all.includes(P2), 'no secret reached the DOM or a toast');
      await S.loadAsync(); }

    // wiring: hooks in the EVM files, one reference each in the index, the partial and the style
    { const rd = f => fs.readFileSync(path.join(root, f), 'utf8'), A = 'scripts/features/wallet/app-main/', idx = fs.readFileSync(path.join(root, '..', 'html-src/index.src.html'), 'utf8');
      const ed = rd(A + 'wallet-group-mnemonics-and-key-editing-part1.js');
      for (const s of ['SOL.ui.onImportOpen', 'SOL.ui.renderKeyPreview', 'SOL.ui.keyCount', 'SOL.ui.saveKeys', 'SOL.ui.phraseLinkedSave', 'SOL.ui.createdLinkedSave']) assert.ok(ed.includes(s), 'hook ' + s);
      assert.ok(/return newGroup\.id;/.test(ed), '_doSaveWalletGroup returns the group id');
      assert.ok(rd(A + 'wg-drag-reorder-and-list.js').includes('SOL.ui.groupBadge') && rd(A + 'wg-drag-reorder-and-list.js').includes('SOL.ui.refresh'));
      assert.ok(rd(A + 'wg-detail-ui.js').includes('SOL.ui.onEvmDetailOpened'));
      for (const re of [/sol-wallets-ui\.js/g, /styles\/features\/solana\/sol-wallets\.css/g, /partials\/solana\/sol-wallet-overlays\.html/g]) eq((idx.match(re) || []).length, 1, String(re));
      const uiSrc = rd('scripts/features/solana/sol-wallets-ui.js'); eq((uiSrc.match(/reveal(Secret|Phrase)\(/g) || []).length, 2, 'secrets leave the store in exactly one place (export)'); }
    await S.wipe(); OneCrypto.setSecret('one:master:test-A'); delete global.document; }

  // ══ P2 Home: tokens, prices, Home list (sol-tokens.js / sol-prices.js / sol-home.js, mini DOM, mocked RPC + prices) ══
  { const S2 = SOL.store;
    OneCrypto.setSecret('one:master:test-H'); await S2.wipe(); eq(await S2.loadAsync(), true);
    for (const f of ['sol-tokens.js', 'sol-prices.js']) load('scripts/features/solana/' + f);
    const T = SOL.tokens, P = SOL.prices, tokens = (...a) => a;
    const randAddr = () => new solanaWeb3.Keypair().publicKey.toBase58();
    const acct = (mint, amount, decimals, state) => ({ account: { data: { parsed: { info: { mint, state: state || 'initialized', tokenAmount: { amount, decimals, uiAmountString: '' } } } } } });

    // ── tokens: normalise, sum per mint, skip malformed, rows ──
    const USDC = SOL.MINTS.usdc, UNK = randAddr(), BAD = 'not-an-address';
    { const by = T.normalizeAccounts([acct(USDC, '1500000', 6), acct(USDC, '500000', 6), acct(UNK, '7', 0, 'frozen'), acct(BAD, '1', 0), acct(USDC, '12x', 6), acct(USDC, '1', 99), null, {}], SOL.PROGRAMS.token);
      eq(Object.keys(by).sort(), [USDC, UNK].sort()); eq(by[USDC].amountRaw, 2000000n); eq(by[USDC].accounts, 2); eq(by[UNK].frozen, true);
      const t22 = T.normalizeAccounts([acct(UNK, '3', 0)], SOL.PROGRAMS.token2022, by); eq(t22[UNK].amountRaw, 10n); eq(t22[UNK].accounts, 2);
      const rows = T.buildRows(by); const rUsdc = rows.find(r => r.mint === USDC), rUnk = rows.find(r => r.mint === UNK);
      eq([rUsdc.ui, rUsdc.decimals, rUsdc.symbol, rUsdc.isDefault], ['2', 6, 'USDC', true]); eq([rUnk.unknown, rUnk.ui], [true, '10']);
      for (const d of T.DEFAULTS) assert.ok(rows.some(r => r.mint === d.mint), 'default token always listed: ' + d.symbol);
      eq(rows.find(r => r.symbol === 'JUP').amountRaw, 0n);
      assert.ok(!T.buildRows(T.normalizeAccounts([acct(randAddr(), '0', 6)], SOL.PROGRAMS.token)).some(r => r.unknown), 'empty account of an unknown token is not listed'); }
    eq(T.cleanText('<img src=x onerror=1>Ev\u202Eil\u200b\n  name', 20), 'img src=x onerror=1E'); assert.ok(!/[<>]/.test(T.cleanText('<b>x</b>')));

    // ── tokens: fetchAccounts partial / failure ──
    { const rpc = SOL.rpc, orig = rpc.getTokenAccountsByOwner;
      rpc.getTokenAccountsByOwner = async (o, p) => { if (p === SOL.PROGRAMS.token2022) throw new Error('boom'); return [acct(USDC, '5', 6)]; };
      const r = await T.fetchAccounts(A0); eq(r.partial, true); eq(r.byMint[USDC].amountRaw, 5n);
      rpc.getTokenAccountsByOwner = async () => { throw new Error('down'); }; await rejects(T.fetchAccounts(A0), undefined, 'both programs failing rejects');
      rpc.getTokenAccountsByOwner = orig; }

    // ── tokens: add / remove by mint (account checked on chain) ──
    { const rpc = SOL.rpc, orig = rpc.getAccountInfo, M1 = randAddr(), M2 = randAddr();
      let seen = null;
      rpc.getAccountInfo = async (a, o) => { seen = [a, o]; if (a === M1) return { owner: SOL.PROGRAMS.token2022, data: { parsed: { type: 'mint', info: { decimals: 9 } } } }; if (a === M2) return { owner: SOL.PROGRAMS.system, data: { parsed: { type: 'mint', info: { decimals: 9 } } } }; return null; };
      await rejects(T.addMint('nope'), 'INVALID'); await rejects(T.addMint(SOL.MINTS.wsol), 'INVALID'); await rejects(T.addMint(USDC), 'INVALID', 'default token'); await rejects(T.addMint(M2), 'NOT_A_MINT'); await rejects(T.addMint(randAddr()), 'NOT_A_MINT', 'unknown account');
      eq(await T.addMint(' ' + M1 + ' '), { mint: M1, program: SOL.PROGRAMS.token2022, decimals: 9 }); eq(seen[1], { encoding: 'jsonParsed' });
      eq(T.userMints().length, 1); assert.ok(T.isUserMint(M1)); eq((await T.addMint(M1)).mint, M1); eq(T.userMints().length, 1, 'adding twice keeps one');
      const row = T.buildRows(Object.create(null)).find(r => r.mint === M1); eq([row.isUser, row.decimals, row.ui], [true, 9, '0']);
      backing[T.USER_KEY] = JSON.stringify([{ mint: M1, program: SOL.PROGRAMS.token2022, decimals: 9 }, { mint: 'x', program: SOL.PROGRAMS.token, decimals: 1 }, { mint: M2, program: 'evil', decimals: 1 }, { mint: randAddr(), program: SOL.PROGRAMS.token, decimals: 99 }]);
      eq(T.userMints().length, 1, 'corrupt entries dropped'); eq(T.removeMint(M1), true); eq(T.removeMint(M1), false); eq(T.userMints(), []);
      rpc.getAccountInfo = orig; }

    // ── prices: parsers, sources, validation, stale snapshot ──
    { const W = SOL.MINTS.wsol, Q = randAddr();
      eq(JSON.parse(JSON.stringify(P.parseJupiter({ [W]: { usdPrice: 150.5, priceChange24h: 2 }, [USDC]: { usdPrice: 'x' }, [Q]: { usdPrice: -1 } }, [W, USDC, Q]))), { [W]: { usd: 150.5, change24h: 2, src: 'jupiter' } });
      for (const bad of [0, -3, NaN, Infinity, 1e12, null, '0']) eq(Object.keys(P.parseJupiter({ [W]: { usdPrice: bad } }, [W])), [], 'price ' + bad + ' rejected');
      const dex = P.parseDex([{ baseToken: { address: Q, name: 'Small', symbol: 'S' }, priceUsd: '1', priceChange: { h24: 1 }, liquidity: { usd: 10 } }, { baseToken: { address: Q, name: 'Big <b>', symbol: 'BIG' }, priceUsd: '2', priceChange: { h24: -4 }, liquidity: { usd: 9000 } },
        { baseToken: { address: randAddr() }, priceUsd: '5' }, { baseToken: { address: W, name: 'quote only?' }, quoteToken: { address: Q }, priceUsd: '0' }], [Q, W]);
      eq([dex[Q].usd, dex[Q].change24h, dex[Q].symbol, dex[Q].name], [2, -4, 'BIG', 'Big b']); eq(Object.keys(dex), [Q], 'unrequested mint / zero price ignored');
      eq(P.parseGecko({ solana: { usd: 140, usd_24h_change: 1.5 } }), { usd: 140, change24h: 1.5, src: 'coingecko' }); eq(P.parseGecko({}), null);
      let clock = 1000000; const urls = [];
      P.configure({ now: () => clock, fetchJson: async url => { urls.push(url);
        if (url.startsWith(P.cfg || 'https://lite-api.jup.ag/')) return { [W]: { usdPrice: 150, priceChange24h: 2.5 }, [USDC]: { usdPrice: 1.0001, priceChange24h: -0.01 } };
        if (url.startsWith('https://api.dexscreener.com/')) return [{ baseToken: { address: Q, name: 'Quux', symbol: 'QX' }, priceUsd: '0.25', priceChange: { h24: 0 }, liquidity: { usd: 500 } }];
        throw new Error('unexpected ' + url); } });
      P._reset(); const r1 = await P.get([USDC, Q]); eq([r1.map[W].usd, r1.map[USDC].usd, r1.map[Q].usd, r1.map[Q].symbol, r1.stale], [150, 1.0001, 0.25, 'QX', false]);
      const n1 = urls.length; await P.get([USDC, Q]); eq(urls.length, n1, 'fresh cache: no network'); assert.ok(JSON.parse(backing.one_sol_prices_v1).p[W].usd === 150, 'snapshot saved');
      clock += P.TTL_MS + 1;
      P.configure({ fetchJson: async () => { throw new Error('offline'); } });
      const r2 = await P.get([USDC, Q]); eq([r2.stale, r2.failed, r2.map[W].usd], [true, true, 150], 'all sources down: old snapshot, flagged stale, nothing invented');
      P._reset(); const c = P.cached(); eq([c.stale, c.map[W].usd], [true, 150], 'cached() reads the snapshot after a restart');
      const geckoOnly = []; P.configure({ fetchJson: async url => { geckoOnly.push(url); if (url.includes('coingecko')) return { solana: { usd: 133, usd_24h_change: -1 } }; throw new Error('x'); } });
      P._reset(); delete backing.one_sol_prices_v1; const r3 = await P.get([]); eq([r3.map[W].usd, r3.map[W].src], [133, 'coingecko']);
      P.configure({ fetchJson: async () => { throw new Error('offline'); } }); P._reset(); delete backing.one_sol_prices_v1; const r4 = await P.get([USDC]); eq([Object.keys(r4.map).length, r4.failed], [0, true], 'nothing known, nothing shown'); }

    // ── Home: mini DOM ──
    const htmlSets = [], bodyTexts = [];
    class N { constructor(tag) { this.tag = tag; this.className = ''; this.children = []; this.parentNode = null; this.dataset = {}; this.style = {}; this._text = ''; this.id = ''; this._on = {}; this.title = ''; this.value = ''; }
      get firstChild() { return this.children[0] || null; }
      get previousSibling() { if (!this.parentNode) return null; const a = this.parentNode.children, i = a.indexOf(this); return i > 0 ? a[i - 1] : null; }
      get nextSibling() { if (!this.parentNode) return null; const a = this.parentNode.children, i = a.indexOf(this); return a[i + 1] || null; }
      get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
      set textContent(v) { this._text = String(v); this.children.forEach(c => { c.parentNode = null; }); this.children = []; }
      get innerHTML() { return ''; }
      set innerHTML(v) { if (String(v) !== '') htmlSets.push(String(v)); this.children.forEach(c => { c.parentNode = null; }); this.children = []; this._text = ''; }
      appendChild(c) { if (c.parentNode) c.remove(); c.parentNode = this; this.children.push(c); return c; }
      insertBefore(c, ref) { if (c.parentNode) c.remove(); c.parentNode = this; const i = ref ? this.children.indexOf(ref) : -1; if (i < 0) this.children.push(c); else this.children.splice(i, 0, c); return c; }
      remove() { if (this.parentNode) { const a = this.parentNode.children; a.splice(a.indexOf(this), 1); this.parentNode = null; } }
      get classList() { const s = this; const set = () => new Set(s.className.split(/\s+/).filter(Boolean)); return { add(c) { const x = set(); x.add(c); s.className = [...x].join(' '); }, remove(c) { const x = set(); x.delete(c); s.className = [...x].join(' '); }, contains(c) { return set().has(c); } }; }
      setAttribute() {} addEventListener(ev, fn) { (this._on[ev] = this._on[ev] || []).push(fn); }
      _is(sel) { return sel[0] === '.' ? this.className.split(/\s+/).includes(sel.slice(1)) : sel[0] === '#' ? this.id === sel.slice(1) : false; }
      querySelectorAll(sel) { const out = []; const walk = n => n.children.forEach(c => { if (c._is(sel)) out.push(c); walk(c); }); walk(this); return out; }
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; } }
    global.Image = class extends N { constructor() { super('img'); } };
    const body = new N('body'), mkStatic = id => { const n = new N('div'); n.id = id; body.appendChild(n); return n; };
    const list = mkStatic('token-list'), ovPick = mkStatic('sol-wpick-overlay'), pickList = mkStatic('sol-wpick-list'), pickFilter = mkStatic('sol-wpick-filter'), ovTm = mkStatic('sol-tm-overlay'), tmInput = mkStatic('sol-tm-input'), tmMsg = mkStatic('sol-tm-msg'), tmList = mkStatic('sol-tm-list');
    const byId = (n, id) => { if (n.id === id) return n; for (const c of n.children) { const r = byId(c, id); if (r) return r; } return null; };
    global.document = { getElementById: id => byId(body, id), createElement: t => new N(t), addEventListener() {}, readyState: 'complete' };
    vm.runInThisContext('var activeHomeChainId = ' + SOL.CHAIN_ID + '; var _portfolioTotalUsd = 0; var _portfolioLastDisplayed = "x"; var _loadTokensSession = 5; var _totals = []; function updatePortfolioTotal() { _totals.push(_portfolioTotalUsd); }');
    const toasts2 = []; global.showToast = m => { toasts2.push(String(m)); }; global.haptic = () => {};
    const copied2 = []; Object.defineProperty(global, 'navigator', { value: { clipboard: { writeText: t => { copied2.push(t); return Promise.resolve(); } } }, configurable: true, writable: true });
    let recv = null; SOL.ui = SOL.ui || {}; SOL.ui.openReceive = (a, n) => { recv = [a, n]; }; let sheetAnswer = { ok: true }; SOL.ui.sheet = async () => sheetAnswer;
    load('scripts/features/solana/sol-home.js'); const H = SOL.home; assert.ok(H && H.load);
    const settle2 = () => new Promise(r => setTimeout(r, 30));

    // no wallet yet: empty state, total 0, nothing else painted
    eq(H.isActive(), true); await H.load(5); assert.ok(list.querySelector('.sol-home-empty')); assert.ok(/No Solana wallet yet/.test(list.textContent)); eq(_totals[_totals.length - 1], 0); eq(list.querySelectorAll('.token-card').length, 0);

    const g = await S2.addGroup(spec('SolHome')); const addrs = S2.getGroup(g.id).wallets.map(w => w.address);
    const rpc = SOL.rpc, orig = { b: rpc.getBalance, t: rpc.getTokenAccountsByOwner }; let rpcCalls = 0;
    const SCAM = randAddr();
    const lam = { [addrs[0]]: 2500000000n, [addrs[1]]: 1000000000n, [addrs[2]]: 0n };
    rpc.getBalance = async a => { rpcCalls++; await new Promise(r => setTimeout(r, a === addrs[0] ? 40 : 1)); return lam[a]; };
    rpc.getTokenAccountsByOwner = async (a, p) => { rpcCalls++; if (p !== SOL.PROGRAMS.token) return []; return a === addrs[0] ? [acct(USDC, '1500000', 6), acct(USDC, '500000', 6), acct(SCAM, '100', 0)] : []; };
    let dexAnswer = [];
    P.configure({ now: null, fetchJson: async url => url.startsWith('https://lite-api.jup.ag/') ? { [SOL.MINTS.wsol]: { usdPrice: 150, priceChange24h: 2.5 }, [USDC]: { usdPrice: 1.0001, priceChange24h: -0.01 } } : dexAnswer }); P._reset(); delete backing.one_sol_prices_v1;

    // first paint: selection defaults to the first wallet, SOL + USDC with USD values, spam hidden, total set
    await H.load(5);
    { const sel = S2.getSelected(); eq(sel.address, addrs[0]);
      const head = list.firstChild; assert.ok(head.className.includes('sol-home-head')); eq(head.querySelector('.sol-hh-name').textContent, 'SolHome · first'); eq(head.querySelector('.sol-hh-addr').textContent, addrs[0].slice(0, 5) + '…' + addrs[0].slice(-5));
      const cards = list.querySelectorAll('.token-card'); eq(cards[0].id, 'token-card-sol-native'); eq(cards[1].id, 'token-card-sol-' + USDC);
      eq(cards.map(c => c.id).sort(), ['native', USDC, ...T.DEFAULTS.filter(d => d.mint !== USDC).map(d => d.mint)].map(k => 'token-card-sol-' + k).sort(), 'SOL + defaults, no spam');
      eq([cards[0].querySelector('.token-amount').textContent, cards[0].querySelector('.token-usd').textContent, cards[0].querySelector('.tlp-price').textContent, cards[0].querySelector('.tlp-change').textContent], ['2.5', '$375.00', '$150.00', '+2.50%']);
      eq([cards[1].querySelector('.token-amount').textContent, cards[1].querySelector('.token-usd').textContent], ['2', '$2.00']);
      eq(cards[2].querySelector('.token-amount').textContent, '0'); eq(cards[2].querySelector('.token-usd').textContent, '');
      assert.ok(cards.every(c => c.dataset.sol === '1' && /^\d/.test(c.dataset.usdValue)));
      eq(Math.round(_totals[_totals.length - 1] * 10000) / 10000, 377.0002); eq(list.dataset.solFamily, '1'); eq(list.dataset.nxWallet, 'sol:' + addrs[0].slice(-8));
      assert.ok(/1 unrecognised token hidden/.test(list.querySelector('.sol-home-note').textContent)); eq(list.lastChild_ || list.children[list.children.length - 1], list.querySelector('.sol-home-note'), 'note stays last'); }
    // same data again: nodes are reused, not rebuilt
    { const before = list.querySelectorAll('.token-card'); await H.load(5); const after = list.querySelectorAll('.token-card'); assert.ok(before.every((c, i) => after[i] === c), 'cards updated in place'); }
    // an unknown token with a known price is shown; its name is untrusted text and carries no markup
    dexAnswer = [{ baseToken: { address: SCAM, name: '<img src=x onerror=alert(1)>Evil', symbol: '<b>X</b>' }, priceUsd: '0.5', priceChange: { h24: 0 }, liquidity: { usd: 1000 } }]; P._reset();
    await H.load(5);
    { const c = list.querySelector('#token-card-sol-' + SCAM); assert.ok(c, 'priced unknown token shown'); eq(c.querySelector('.token-usd').textContent, '$50.00'); assert.ok(!/[<>]/.test(list.textContent), 'no markup characters in any text'); assert.ok(!list.querySelector('.sol-home-note')); }
    eq(htmlSets, [], 'no card / note / row was ever written with innerHTML');
    dexAnswer = []; P._reset();
    // tapping the icon copies the mint (native: the wallet address)
    { list.querySelector('#token-card-sol-' + USDC).querySelector('.token-icon').onclick({ stopPropagation() {} }); list.querySelector('#token-card-sol-native').querySelector('.token-icon').onclick({ stopPropagation() {} }); await settle2(); eq(copied2, [USDC, addrs[0]]); assert.ok(/Token address copied/.test(toasts2[toasts2.length - 2])); }
    // head: copy + receive buttons
    { const head = list.firstChild; head.children[2].onclick({ stopPropagation() {} }); await settle2(); eq(copied2[2], addrs[0]); head.children[3].onclick({ stopPropagation() {} }); eq(recv, [addrs[0], 'SolHome · first']); }
    // RPC down: saved balances stay, with a retry note; nothing is blanked
    { rpc.getBalance = async () => { throw new Error('down'); }; rpc.getTokenAccountsByOwner = async () => { throw new Error('down'); };
      await H.load(5); eq(list.querySelector('#token-card-sol-native').querySelector('.token-amount').textContent, '2.5'); assert.ok(/saved balances/.test(list.querySelector('.sol-home-note').textContent)); }
    // one token program failing: balances kept, "some tokens may be missing", cache not overwritten by the partial list
    { rpc.getBalance = async () => 3000000000n; rpc.getTokenAccountsByOwner = async (a, p) => { if (p === SOL.PROGRAMS.token2022) throw new Error('x'); return [acct(USDC, '1000000', 6)]; };
      const cacheBefore = backing.one_sol_home_cache_v1; await H.load(5); assert.ok(/may be missing/.test(list.querySelector('.sol-home-note').textContent)); eq(list.querySelector('#token-card-sol-native').querySelector('.token-amount').textContent, '3'); eq(backing.one_sol_home_cache_v1, cacheBefore, 'partial result not cached'); }
    // fresh wallet with no cache and RPC down: error note, not an invented balance
    { await S2.setSelected(g.id, 2); localStorage.removeItem('one_sol_home_cache_v1'); rpc.getBalance = async () => { throw new Error('down'); }; rpc.getTokenAccountsByOwner = async () => { throw new Error('down'); };
      await H.load(5); assert.ok(/Couldn.t load Solana balances/.test(list.querySelector('.sol-home-note').textContent)); eq(list.querySelector('#token-card-sol-native').querySelector('.token-amount').textContent, '—'); }
    // restore real mocks; two overlapping loads for two wallets: the newer one wins
    rpc.getBalance = async a => { await new Promise(r => setTimeout(r, a === addrs[0] ? 60 : 1)); return lam[a]; }; rpc.getTokenAccountsByOwner = async () => [];
    { S2.setSelected(g.id, 0); const slow = H.load(5); await new Promise(r => setTimeout(r, 5)); S2.setSelected(g.id, 1); const fast = H.load(5); await Promise.all([slow, fast]);
      eq(list.firstChild.querySelector('.sol-hh-addr').textContent, addrs[1].slice(0, 5) + '…' + addrs[1].slice(-5)); eq(list.querySelector('#token-card-sol-native').querySelector('.token-amount').textContent, '1', 'stale load did not repaint'); }
    // a stale EVM session id aborts the paint: the saved balance stays, the freshly fetched one is dropped
    { vm.runInThisContext('_loadTokensSession = 99'); S2.setSelected(g.id, 1); rpc.getBalance = async () => 9000000000n; await H.load(5);
      eq(list.querySelector('#token-card-sol-native').querySelector('.token-amount').textContent, '1', 'cache paints, fetched data of a stale session is dropped'); vm.runInThisContext('_loadTokensSession = 5');
      await H.load(5); eq(list.querySelector('#token-card-sol-native').querySelector('.token-amount').textContent, '9', 'current session paints the fetched balance'); rpc.getBalance = async a => lam[a]; }
    // inactive chain: refresh does nothing
    { vm.runInThisContext('activeHomeChainId = 1'); const n = rpcCalls; await H.refresh(true); eq(rpcCalls, n); eq(H.isActive(), false); vm.runInThisContext('activeHomeChainId = ' + SOL.CHAIN_ID); }

    // wallet picker
    { H.openPicker(); assert.ok(ovPick.classList.contains('open')); eq(pickList.children.length, 4, 'group title + 3 wallets'); assert.ok(pickList.children[0].textContent.includes('SolHome'));
      eq(pickList.querySelectorAll('.sol-wp-row').filter(r => r.className.includes(' on')).length, 1);
      H.setPickFilter(addrs[2].slice(0, 8)); eq(pickList.querySelectorAll('.sol-wp-row').length, 1); H.setPickFilter('zzzzzz'); assert.ok(/No wallet matches/.test(pickList.textContent)); H.setPickFilter('');
      pickList.querySelectorAll('.sol-wp-row')[2].onclick(); eq(S2.getSelected().address, addrs[2]); assert.ok(!ovPick.classList.contains('open')); H.closePicker(); }

    // token manager: add by mint (checked on chain), error messages, remove, count
    { const orig2 = rpc.getAccountInfo, NEW = randAddr(); rpc.getAccountInfo = async a => a === NEW ? { owner: SOL.PROGRAMS.token, data: { parsed: { type: 'mint', info: { decimals: 6 } } } } : null;
      H.openManage(); assert.ok(ovTm.classList.contains('open')); assert.ok(/No added tokens/.test(tmList.textContent)); eq(H.tokenCount(), 5);
      tmInput.value = ''; await H.addFromInput(); eq(tmMsg.textContent, 'Paste a token mint address');
      tmInput.value = 'garbage'; await H.addFromInput(); eq(tmMsg.textContent, 'Not a valid Solana address'); eq(tmMsg.style.color, 'var(--accent-red)');
      tmInput.value = randAddr(); await H.addFromInput(); eq(tmMsg.textContent, 'This address is not a token mint');
      tmInput.value = NEW; await H.addFromInput(); eq(tmMsg.textContent, 'Token added'); eq(tmInput.value, ''); eq(tmList.querySelectorAll('.sol-wp-row').length, 1); eq(H.tokenCount(), 6);
      tmList.querySelectorAll('.sol-wp-row')[0].children[1].onclick(); eq(T.userMints(), []); assert.ok(/No added tokens/.test(tmList.textContent)); H.closeManage(); assert.ok(!ovTm.classList.contains('open'));
      // a user-added token can be removed from the list with a confirm; defaults cannot
      await T.addMint(NEW); await H.load(5); const cardEl = list.querySelector('#token-card-sol-' + NEW); assert.ok(cardEl, 'added token listed'); cardEl._on.contextmenu[0]({ preventDefault() {} }); await settle2(); eq(T.userMints(), [], 'confirmed removal');
      list.querySelector('#token-card-sol-' + USDC)._on.contextmenu[0]({ preventDefault() {} }); await settle2(); assert.ok(/can.t be removed/.test(toasts2[toasts2.length - 1])); rpc.getAccountInfo = orig2; }

    // wallets removed: back to the empty state
    await S2.wipe(); await H.load(5); assert.ok(list.querySelector('.sol-home-empty')); eq(list.querySelectorAll('.token-card').length, 0);
    rpc.getBalance = orig.b; rpc.getTokenAccountsByOwner = orig.t; P.configure({ fetchJson: null, now: null });

    // wiring: hooks in the EVM files, one reference each in the index, markup-free rendering
    { const rd = f => fs.readFileSync(path.join(root, f), 'utf8'), A = 'scripts/features/wallet/app-main/', idx = fs.readFileSync(path.join(root, '..', 'html-src/index.src.html'), 'utf8');
      const part3 = rd(A + 'price-cache-rpc-fallback-and-token-loading-part3.js'); assert.ok(part3.indexOf('SOL.home.load(_mySession)') > 0 && part3.indexOf('SOL.home.load(_mySession)') < part3.indexOf('NO WALLET GUARD'), 'Solana branch runs before the EVM wallet guard');
      assert.ok(/dataset\.solFamily === '1'/.test(part3), 'leaving Solana wipes its cards');
      const bar = rd(A + 'home-chain-bar-and-boot.js'); assert.ok(bar.includes('SOL.CHAIN_ID && !SOL.family') && bar.includes('? SOL.CHAIN'), 'setActiveChain knows Solana');
      const pick = rd(A + 'home-chain-picker-and-custom-chain.js'); assert.ok(pick.includes('SOL.CHAIN') && pick.includes('SOL.home.tokenCount()') && pick.includes("chain.family === 'svm'"));
      assert.ok(rd(A + 'portfolio-total-and-token-refresh-part1.js').includes('SOL.home.refresh(false)')); assert.ok(rd(A + 'receive-modal.js').includes('SOL.home.openReceive()'));
      assert.ok(rd(A + 'token-chain-picker-and-send-selected-box-part2.js').includes('SOL.home.isActive()'), 'Send is guarded until P3');
      const guard = rd('scripts/features/wallet/home-wallet-guard.js'); assert.ok(guard.includes('SOL.store.hasWallets()') && guard.includes('SOL.home.openManage()'));
      assert.ok(rd('scripts/features/wallet/tokens/token-cache-storage.js').includes('!c.dataset.sol'), 'Solana cards are never snapshotted as EVM cards');
      assert.ok(rd('scripts/features/wallet/tokens/token-list-restore.js').includes('SOL.CHAIN_ID') && rd('scripts/features/wallet/tokens/early-token-render.js').includes('1151111081099710'), 'EVM cache never paints over the Solana list');
      for (const re of [/sol-tokens\.js/g, /sol-prices\.js/g, /sol-home\.js/g, /styles\/features\/solana\/sol-home\.css/g, /partials\/solana\/sol-home-overlays\.html/g]) eq((idx.match(re) || []).length, 1, String(re));
      for (const f of ['sol-home.js', 'sol-tokens.js', 'sol-prices.js']) for (const m of rd('scripts/features/solana/' + f).matchAll(/innerHTML\s*=\s*([^;]+);/g)) eq(m[1].trim(), "''", f + ' only clears with innerHTML');
      assert.ok(!/keypairFor|revealSecret|revealPhrase|secretKey|parseSecret|derive\.|\.secret\b/.test(rd('scripts/features/solana/sol-home.js')), 'Home never calls a secret-reading API'); }
    delete global.document; delete global.Image; OneCrypto.setSecret('one:master:test-A'); }

  // ══ no Solana script may log secret material ══
  for (const f of fs.readdirSync(path.join(root, 'scripts/features/solana')).filter(n => n.endsWith('.js'))) {
    const text = fs.readFileSync(path.join(root, 'scripts/features/solana', f), 'utf8');
    for (const line of text.split('\n').filter(l => /console\.(log|info|debug|warn|error)/.test(l))) assert.ok(!/secret|phrase|mnemonic|keypair|seed|private/i.test(line), f + ' logs sensitive data: ' + line.trim());
  }

  console.log('sol-selftest: all checks passed');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
