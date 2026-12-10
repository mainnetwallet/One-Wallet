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
  'scripts/shared/chain-families.js', 'scripts/shared/chain-pickers.js',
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
  const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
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
  // ══ P1 picker list: getPickerChains() / getChainInfo() / isFamilyChain() / familyOf() ══
  { const evmList = [
      { id: 'all', chainId: null, name: 'All Networks', builtIn: true, rpcs: [] },
      { id: 'base', chainId: 8453, name: 'Base', nativeSym: 'ETH', builtIn: true, rpcs: ['https://mainnet.base.org'] },
      { id: 'eth', chainId: 1, name: 'Ethereum', nativeSym: 'ETH', builtIn: true, rpcs: [] },
      { id: 'custom-1', chainId: 31337, name: 'My Chain', nativeSym: 'ETH', rpcs: ['http://x'] }];
    const snapshot = JSON.stringify(evmList);
    global.getAllChains = () => evmList.slice();
    const picker = getPickerChains();
    // Solana is listed once, after the built-in EVM chains and before custom chains, in the shape pickers already read
    eq(picker.map(c => c.chainId), [null, 8453, 1, SOL.CHAIN_ID, 31337]);
    const solRow = picker.find(c => c.chainId === SOL.CHAIN_ID);
    for (const k of ['id', 'chainId', 'name', 'nativeSym', 'emoji', 'color', 'logoURI', 'rpcs', 'builtIn', 'explorerTx', 'explorerAddr']) assert.ok(k in solRow, 'picker row has ' + k);
    eq([solRow.name, solRow.nativeSym, solRow.family, solRow.builtIn, solRow.rpcs], ['Solana', 'SOL', 'svm', true, []]);
    assert.ok(/^https:\/\/solscan\.io\//.test(solRow.explorerTx) && /^https:\/\/solscan\.io\//.test(solRow.explorerAddr));
    // getAllChains() stays EVM-only and is never mutated
    assert.strictEqual(JSON.stringify(evmList), snapshot); assert.ok(!getAllChains().some(c => c.chainId === SOL.CHAIN_ID));
    picker.length = 0; assert.strictEqual(evmList.length, 4, 'the picker list is a new array, not the EVM list itself');
    // lookups
    eq(getChainInfo(8453).name, 'Base'); eq(getChainInfo(31337).name, 'My Chain'); eq(getChainInfo(null).name, 'All Networks');
    eq(getChainInfo(SOL.CHAIN_ID).name, 'Solana'); eq(getChainInfo('1151111081099710').nativeSym, 'SOL');
    assert.strictEqual(getChainInfo(999999), null); assert.strictEqual(getChainInfo(undefined), null);
    assert.strictEqual(getChainInfo('8453'), null, 'EVM lookup stays strict (same as the old getAllChains().find)');
    // branch helpers: true for Solana only, never for EVM ids / null / junk
    assert.ok(isFamilyChain(SOL.CHAIN_ID) && isFamilyChain('1151111081099710') && CF.isFamilyChain(SOL.CHAIN_ID));
    for (const id of [1, 8453, 137, 42161, 31337, null, undefined, '', 0, NaN, 'abc']) assert.ok(!isFamilyChain(id) && !CF.isFamilyChain(id), 'not a family chain: ' + id);
    eq(familyOf(SOL.CHAIN_ID), 'svm'); eq(familyOf(8453), 'evm'); eq(CF.familyOf(1), 'evm');
    for (const id of [null, undefined, '', 0, NaN, 'abc']) assert.strictEqual(familyOf(id), null, 'familyOf ' + id);
    // flag off: nothing registered, so the picker list is exactly the EVM list and no helper claims a Solana id
    { const savedCF = window.ChainFamilies; const savedFam = SOL.family;
      delete window.ChainFamilies; backing.one_solana_enabled = '0'; load('scripts/shared/chain-families.js'); load('scripts/features/solana/sol-family.js');
      eq(window.ChainFamilies.list().length, 0, 'flag off registers nothing');
      eq(getPickerChains().map(c => c.chainId), [null, 8453, 1, 31337]); assert.strictEqual(getChainInfo(SOL.CHAIN_ID), null);
      assert.ok(!isFamilyChain(SOL.CHAIN_ID)); eq(familyOf(SOL.CHAIN_ID), 'evm', 'unregistered id is just an unknown numeric id');
      delete backing.one_solana_enabled; window.ChainFamilies = savedCF; SOL.family = savedFam; }
    // no getAllChains at all (early boot): still safe
    delete global.getAllChains; eq(getPickerChains().map(c => c.chainId), [SOL.CHAIN_ID]); assert.strictEqual(getChainInfo(1), null);
  }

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
    const mk = id => (store[id] = store[id] || { id, value: '', textContent: '', _html: '', get innerHTML() { return this._html; }, set innerHTML(v) { this._html = String(v); this.children.length = 0; if (/select/.test(this.id)) this.value = ''; }, style: {}, dataset: {}, children: [], placeholder: '', maxLength: 0, className: '', classList: cl(),
      appendChild(c) { this.children.push(c); if (/select/.test(this.id) && this.value === '' && c.value) this.value = c.value; /* like a <select>: the first option is selected */ }, addEventListener(ev, fn) { this._h = fn; }, focus() {}, select() {}, setAttribute(k, v) { (this._attrs = this._attrs || {})[k] = v; }, getAttribute(k) { return (this._attrs || {})[k] || null; },
      querySelector(sel) { this._q = this._q || {}; return this._q[sel] = this._q[sel] || mk(this.id + '|' + sel); } });
    global.document = { getElementById: mk, readyState: 'complete', addEventListener() {}, createElement: () => mk('el' + Math.random()), querySelector: () => null };
    global.showToast = (m) => { toasts.push(String(m)); }; global.haptic = () => {};
    global.loadWalletGroups = () => JSON.parse(backing.one_wallet_groups || '[]'); // the EVM store the lists read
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

    // lists: chip on linked EVM groups; Solana-only groups join the EXISTING "Your groups" list and Manage modal (names escaped)
    assert.ok(/\+ SOL/.test(U.groupBadge('wg-ui-1'))); eq(U.groupBadge('wg-none'), ''); backing.one_solana_enabled = '0'; eq(U.groupBadge('wg-ui-1'), ''); delete backing.one_solana_enabled;
    els['wg-key-textarea'].value = SOL.b58.encode(solanaWeb3.Keypair.generate().secretKey); await U.saveKeys('<img src=x onerror=alert(1)>');
    { const sols = W.unionGroups().filter(u => !u.evmId && u.solId);
      eq(U.extraCounts(), { groups: sols.length, wallets: sols.reduce((n, u) => n + u.solCount, 0) });
      const list = mk('t-wg-list'); list.children.length = 0; U.appendGroupCards(list, 3); eq(list.children.length, sols.length);
      const html = list.children.map(c => c._html).join(''); assert.ok(!html.includes('<img') && html.includes('&lt;img'), 'group name escaped'); assert.ok(html.includes('sol-chip') && html.includes('wg-gname'));
      assert.ok(list.children.every(c => !c.dataset.gid), 'no data-gid: the EVM drag-reorder ignores these cards'); eq(list.children[0].className, 'wg-card');
      const ml = mk('t-mgr'); ml.children.length = 0; U.appendManagerItems(ml); eq(ml.children.length, sols.length);
      assert.ok(ml.children.map(c => c._html).join('').indexOf('<img') < 0, 'manager item: name goes through textContent');
      backing.one_solana_enabled = '0'; eq(U.extraCounts(), { groups: 0, wallets: 0 }); const l2 = mk('t-wg-list2'); l2.children.length = 0; U.appendGroupCards(l2); eq(l2.children.length, 0); assert.ok(!U.isSolOnlyGroup(sols[0].solId)); delete backing.one_solana_enabled; }

    // detail: the existing #wgd-overlay shows Solana wallets as more rows; a Solana-only group opens in the same overlay; secrets never on screen
    { const sg = S.getGroups().find(x => x.name === 'UI Keys'), lg = S.findByLinked('wg-ui-1');
      assert.ok(U.isSolOnlyGroup(sg.id) && !U.isSolOnlyGroup(lg.id) && !U.isSolOnlyGroup('nope') && !U.isSolOnlyGroup(''), 'linked groups are not Solana-only');
      await S.setLabel(sg.id, 0, '<script>x</script>'); await new Promise(r => setTimeout(r, 10));
      const ov = els['wgd-overlay']; U.openSolOnlyDetail(sg.id);
      eq(els['wgd-title'].textContent, 'UI Keys'); eq(els['wgd-subtitle'].textContent, 'SOLANA WALLET GROUP'); eq(els['wgd-count-pill'].textContent, '2 WALLETS');
      eq(els['wgd-wallet-list'].children.length, 2); assert.ok(ov.classList.contains('open')); eq(ov.style.display, 'flex'); eq(ov.dataset.solGroupId, sg.id); eq(ov.dataset.groupId, ''); eq(els['wgd-copy-phrase-btn'].style.display, 'none', 'key imports have no phrase');
      const r0 = els['wgd-wallet-list'].children[0];
      eq(r0.querySelector('.wgd-name').textContent, '<script>x</script>', 'label via textContent'); assert.ok(!r0._html.includes('<script>'));
      assert.ok(r0.querySelector('.wgd-addr').textContent.startsWith(kpA.publicKey.toBase58().slice(0, 5)));
      const all = els['wgd-wallet-list'].children.map(r => r._html + r.querySelector('.wgd-addr').textContent).join('');
      assert.ok(!all.includes(secA) && !all.includes(secB) && /hidden/.test(all), 'the secret key is never shown, not even a prefix');
      // linked group: rows appended below the EVM rows, numbering continues
      const lst = mk('t-lk'); lst.children.length = 0; U.onEvmDetailOpened('wg-ui-1'); eq(ov.dataset.solGroupId, lg.id);
      U.appendLinkedRows(lst, 'wg-ui-1', ov, 2); eq(lst.children.length, lg.count); assert.ok(/>3</.test(lst.children[0]._html), 'numbering continues after the EVM wallets'); eq(ov.dataset.solGroupId, lg.id);
      const l3 = mk('t-lk3'); l3.children.length = 0; U.appendLinkedRows(l3, 'wg-none', ov, 0); eq(l3.children.length, 0, 'no Solana side: nothing added');
      backing.one_solana_enabled = '0'; U.appendLinkedRows(l3, 'wg-ui-1', ov, 0); eq(l3.children.length, 0, 'flag off: nothing added'); U.onEvmDetailOpened('wg-ui-1'); eq(ov.dataset.solGroupId, '', 'flag off: no Solana group id'); delete backing.one_solana_enabled;
      // copy-all helpers
      eq(U.addressList(sg.id), sg.wallets.map(w => w.address)); eq(U.secretsText(sg.id), secA + '\n' + secB); eq(U.phrasesText(sg.id), ''); eq(U.phrasesText(lg.id), PHRASE + '\n' + P2, 'unique phrases of a linked group');
      S.clearCache(); eq(U.secretsText(sg.id), null, 'locked: nothing'); eq(U.phrasesText(lg.id), null); await S.loadAsync(); }

    // the existing copy-all buttons (wg-detail-ui.js) take the Solana side along; Solana-only phrase button; locked = refused
    { load('scripts/features/wallet/app-main/wg-detail-ui.js');
      const lg = S.findByLinked('wg-ui-1'), sg = S.getGroups().find(x => x.name === 'UI Keys'), ov = els['wgd-overlay'];
      ov._wallets = [{ addr: '0xAAA', pk: '0xPK1' }]; ov._mnemonics = [PHRASE]; ov.dataset.groupId = 'wg-ui-1'; ov.dataset.solGroupId = lg.id; copied.length = 0;
      wgdCopyAllAddresses(); eq(copied[0], ['0xAAA'].concat(lg.wallets.map(w => w.address)).join('\n'));
      wgdCopyAllKeys(); eq(copied[1], ['0xPK1'].concat(lg.wallets.map(w => S.revealSecret(w.address))).join('\n'));
      wgdCopyAllPhrases(); eq(copied[2], PHRASE, 'a linked group keeps copying its EVM phrases only (same phrases)');
      ov.dataset.solGroupId = ''; wgdCopyAllKeys(); eq(copied[3], '0xPK1', 'EVM-only group: unchanged');
      ov._wallets = []; ov._mnemonics = []; ov.dataset.groupId = ''; ov.dataset.solGroupId = sg.id;
      wgdCopyAllKeys(); eq(copied[4], secA + '\n' + secB); wgdCopyAllAddresses(); eq(copied[5], sg.wallets.map(w => w.address).join('\n'));
      ov.dataset.solGroupId = lg.id; wgdCopyAllPhrases(); eq(copied[6], PHRASE + '\n' + P2);
      S.clearCache(); wgdCopyAllKeys(); eq(copied.length, 7, 'locked: no key copied'); assert.ok(/Unlock the app/.test(last())); wgdCopyAllPhrases(); eq(copied.length, 7); await S.loadAsync();
      await new Promise(r => setTimeout(r, 5)); }

    // rename / delete of a Solana-only group go through the in-page sheet (called from the existing Manage modal); linked groups refuse
    { const sg = S.getGroups().find(x => x.name === 'UI Keys'), lg = S.findByLinked('wg-ui-1'), ov = els['wgd-overlay'];
      let p = U.renameGroup(sg.id); els['sol-sheet-input'].value = 'Renamed Keys'; U.sheetOk(); await p; eq(S.getGroup(sg.id).name, 'Renamed Keys');
      p = U.renameGroup(sg.id); els['sol-sheet-input'].value = 'UI Phrase'; U.sheetOk(); await p; eq(S.getGroup(sg.id).name, 'Renamed Keys', 'name already used by a linked Solana group: refused'); assert.ok(/already exists/.test(last()));
      p = U.renameGroup(sg.id); els['sol-sheet-input'].value = 'ui legacy'; U.sheetOk(); await p; eq(S.getGroup(sg.id).name, 'Renamed Keys', 'clash is case-insensitive'); assert.ok(/already exists/.test(last()));
      p = U.renameGroup(sg.id); U.sheetCancel(); await p;
      await U.renameGroup(lg.id); await U.deleteGroup(lg.id); assert.ok(S.getGroup(lg.id), 'linked group: renamed / deleted with its EVM group, not here');
      let q = U.deleteGroup(sg.id); assert.ok(els['sol-sheet-overlay'].classList.contains('open')); U.sheetCancel(); await q; assert.ok(S.getGroup(sg.id), 'cancel keeps the group');
      U.openSolOnlyDetail(sg.id); assert.ok(ov.classList.contains('open'));
      q = U.deleteGroup(sg.id); U.sheetOk(); await q; eq(S.getGroup(sg.id), null); assert.ok(!ov.classList.contains('open'), 'the detail overlay closes with its group'); }

    // per-wallet actions on a row: rename, copy address, Solscan, secret key (confirm first, clipboard only, nothing while locked)
    { const lg = S.findByLinked('wg-ui-1'), lst = mk('t-rows'); lst.children.length = 0; U.appendLinkedRows(lst, 'wg-ui-1', els['wgd-overlay'], 0);
      const row = lst.children[0], addr = lg.wallets[0].address, q = sel => row.querySelector(sel), fire = sel => q(sel)._h({ stopPropagation() {} }), opened = [];
      global.open = u => opened.push(u); copied.length = 0;
      fire('.wgd-scan'); eq(opened, [SOL.CHAIN.explorerAddr + addr]);
      fire('.wgd-copy-addr'); await new Promise(r => setTimeout(r, 10)); eq(copied, [addr]); assert.ok(/Address copied/.test(last()));
      let p = (fire('.wgd-rename'), null); assert.ok(els['sol-sheet-overlay'].classList.contains('open')); els['sol-sheet-input'].value = 'Trading'; U.sheetOk(); await new Promise(r => setTimeout(r, 10));
      eq(S.getGroup(lg.id).wallets[0].label, 'Trading'); eq(q('.wgd-name').textContent, 'Trading', 'the row shows the new name'); assert.ok(/Wallet renamed/.test(last()));
      fire('.wgd-rename'); els['sol-sheet-input'].value = ''; U.sheetOk(); await new Promise(r => setTimeout(r, 10)); eq(q('.wgd-name').textContent, 'WALLET #1', 'empty = default name');
      copied.length = 0;
      fire('.wgd-copy-pk'); assert.ok(els['sol-sheet-overlay'].classList.contains('open')); assert.ok(!els['sol-sheet-text'].textContent.includes(S.revealSecret(addr))); U.sheetCancel(); await new Promise(r => setTimeout(r, 10)); eq(copied.length, 0, 'cancel copies nothing');
      fire('.wgd-copy-pk'); U.sheetOk(); await new Promise(r => setTimeout(r, 10)); eq(copied, [S.revealSecret(addr)]); assert.ok(/Secret key copied/.test(last()));
      S.clearCache(); fire('.wgd-copy-pk'); U.sheetOk(); await new Promise(r => setTimeout(r, 10)); eq(copied.length, 1, 'locked: nothing copied'); assert.ok(/Unlock/.test(last()));
      await S.loadAsync();

      // existing Receive modal (receive-modal.js): a Network selector (EVM networks | Solana), QR of the bare address
      load('scripts/features/wallet/app-main/receive-modal.js');
      const evmKey = '0x' + '11'.repeat(32), evmAddr = new ethers.Wallet(evmKey).address;
      backing.one_wallet_groups = JSON.stringify([{ id: 'wg-ui-1', name: 'UI Phrase', keys: [evmKey] }]);
      const net = els['receive-net-select'], opts = () => net.children.map(o => o.textContent);
      openReceiveModal();
      eq(els['receive-net-wrap'].style.display, '', 'EVM + Solana wallets: the selector shows'); eq(opts(), ['EVM networks', 'Solana']); eq(net.value, 'evm');
      eq(els['receive-addr-text'].textContent, evmAddr); eq(qrOpts.text, evmAddr); eq(els['receive-addr-label'].textContent, 'EVM ADDRESS'); assert.ok(/Base, Ethereum/.test(els['receive-note'].textContent));
      assert.ok(els['receive-overlay'].classList.contains('open')); eq(els['receive-no-wallet'].style.display, 'none');
      net.value = 'sol'; receiveOnNetworkChange();
      { const cur = S.getSelected(), gs = S.getGroups().filter(g => g.count > 0);
        eq(els['receive-group-select'].children.length, gs.length); eq(els['receive-group-select'].value, cur.groupId, 'opens on the selected Solana wallet'); eq(els['receive-wallet-select'].value, cur.address);
        eq(els['receive-addr-text'].textContent, cur.address); eq(qrOpts.text, cur.address, 'QR holds the bare address'); eq(els['receive-addr-label'].textContent, 'SOLANA ADDRESS'); assert.ok(/SPL/.test(els['receive-note'].textContent));
        const g2 = gs.find(g => g.id !== cur.groupId); els['receive-group-select'].value = g2.id; receiveOnGroupChange(); eq(els['receive-wallet-select'].value, S.getGroup(g2.id).wallets[0].address); eq(els['receive-addr-text'].textContent, S.getGroup(g2.id).wallets[0].address);
        const w2 = S.getGroup(lg.id).wallets[1].address; els['receive-group-select'].value = lg.id; receiveOnGroupChange(); els['receive-wallet-select'].value = w2; receiveOnWalletChange(); eq(qrOpts.text, w2);
        copied.length = 0; receiveCopyAddress(); await new Promise(r => setTimeout(r, 10)); eq(copied, [w2], 'Copy takes the shown Solana address'); }
      net.value = 'evm'; receiveOnNetworkChange(); eq(els['receive-addr-text'].textContent, evmAddr); eq(els['receive-addr-label'].textContent, 'EVM ADDRESS');
      SOL.home = { isActive: () => true }; openReceiveModal(); eq(net.value, 'sol', 'Home pill on Solana: the Receive modal opens on Solana'); eq(els['receive-addr-text'].textContent, S.getSelected().address); delete SOL.home;
      openReceiveForGroup('wg-ui-1'); eq(net.value, 'evm'); eq(els['receive-addr-text'].textContent, evmAddr); await new Promise(r => setTimeout(r, 260)); // its delayed open runs while the DOM mock still exists
      backing.one_wallet_groups = '[]'; openReceiveModal(); eq(els['receive-net-wrap'].style.display, 'none', 'Solana wallets only: no selector'); eq(net.value, 'sol'); eq(els['receive-no-wallet'].style.display, 'none'); eq(els['receive-addr-text'].textContent, S.getSelected().address);
      backing.one_wallet_groups = JSON.stringify([{ id: 'wg-ui-1', name: 'UI Phrase', keys: [evmKey] }]); backing.one_solana_enabled = '0';
      openReceiveModal(); eq(els['receive-net-wrap'].style.display, 'none', 'flag off: EVM only, as before'); eq(els['receive-addr-text'].textContent, evmAddr); eq(els['receive-addr-label'].textContent, 'EVM ADDRESS');
      backing.one_wallet_groups = '[]'; openReceiveModal(); eq(els['receive-no-wallet'].style.display, 'block'); eq(els['receive-wallet-section'].style.display, 'none'); delete backing.one_solana_enabled;
      backing.one_wallet_groups = JSON.stringify([{ id: 'wg-ui-1', name: 'UI Phrase', keys: [evmKey] }]);

      // existing address lists: Copy all (Settings + Connected wallets) and the Wallet Addresses modal take linked Solana wallets along
      { load('scripts/features/wallet/app-main/copy-all-addresses.js');
        global._cwExpandedGroupId = null; global.selectedGroupIds = ['wg-ui-1']; global._cwGetSelectedKeys = () => new Set(); global.settingsKeys = [evmKey];
        const solAddrs = lg.wallets.map(w => w.address); copied.length = 0;
        eq(U.addressesForGroups(['wg-ui-1']).map(x => x.address), solAddrs); eq(U.addressesForGroups(['wg-none']), []); eq(U.addressesForGroups(['wg-ui-1', 'wg-ui-1']).length, solAddrs.length, 'no duplicates');
        cwCopyAll(); eq(copied[0], [evmAddr].concat(solAddrs).join('\n'), 'Connected wallets: Copy all = EVM + Solana of the selected group');
        global._cwGetSelectedKeys = () => new Set([0]); cwCopyAll(); eq(copied[1], evmAddr, 'a per-key (EVM) selection keeps EVM only');
        copyAllAddresses(); eq(copied[2], [evmAddr].concat(solAddrs).join('\n'), 'Settings: Copy all addresses');
        backing.one_solana_enabled = '0'; cwCopyAll(); eq(copied[3], evmAddr, 'flag off: EVM only'); copyAllAddresses(); eq(copied[4], evmAddr); delete backing.one_solana_enabled;
        const box = mk('t-addr-box'); box.children.length = 0; U.appendAddrItems(box, U.addressesForGroups(['wg-ui-1']), 1); eq(box.children.length, solAddrs.length);
        eq(box.children[0].getAttribute('data-copy-addr'), solAddrs[0]); assert.ok(!box.children[0]._html.includes(solAddrs[0]), 'address goes through textContent'); assert.ok(/>2</.test(box.children[0]._html), 'numbering continues after the EVM rows');
        copied.length = 0; box.children[0]._h(); await new Promise(r => setTimeout(r, 10)); eq(copied, [solAddrs[0]]);
        for (const k of ['_cwExpandedGroupId', 'selectedGroupIds', '_cwGetSelectedKeys', 'settingsKeys']) delete global[k];
        const rd = f => fs.readFileSync(path.join(root, f), 'utf8'), A = 'scripts/features/wallet/app-main/';
        assert.ok(rd(A + 'addr-list-modal-and-cw-key-selection.js').includes('SOL.ui.addressesForGroups') && rd(A + 'addr-list-modal-and-cw-key-selection.js').includes('SOL.ui.appendAddrItems'), 'address list modal hooks');
        const rm = rd(A + 'receive-modal.js'); assert.ok(rm.includes('SOL.ui.rcvGroups') && !/SOL\.home\.openReceive/.test(rm), 'receive modal: Solana through the selector, no separate Solana Receive'); }
      // no toast, DOM text or markup ever carried a secret or a phrase
      const all = toasts.join('\n') + Object.values(els).map(e => e.textContent + e._html + e.value + e.placeholder).join('\n');
      assert.ok(!all.includes(secA) && !all.includes(secB) && !all.includes(PHRASE) && !all.includes(P2), 'no secret reached the DOM or a toast');
      await S.loadAsync(); }

    // wiring: hooks in the EVM files, one reference each in the index, the partial and the style
    { const rd = f => fs.readFileSync(path.join(root, f), 'utf8'), A = 'scripts/features/wallet/app-main/', idx = fs.readFileSync(path.join(root, '..', 'html-src/index.src.html'), 'utf8');
      const ed = rd(A + 'wallet-group-mnemonics-and-key-editing-part1.js');
      for (const s of ['SOL.ui.onImportOpen', 'SOL.ui.renderKeyPreview', 'SOL.ui.keyCount', 'SOL.ui.saveKeys', 'SOL.ui.phraseLinkedSave', 'SOL.ui.createdLinkedSave']) assert.ok(ed.includes(s), 'hook ' + s);
      assert.ok(/return newGroup\.id;/.test(ed), '_doSaveWalletGroup returns the group id');
      const lst = rd(A + 'wg-drag-reorder-and-list.js');
      for (const x of ['SOL.ui.groupBadge', 'SOL.ui.extraCounts', 'SOL.ui.appendGroupCards']) assert.ok(lst.includes(x), 'list hook ' + x);
      const det = rd(A + 'wg-detail-ui.js');
      for (const x of ['SOL.ui.onEvmDetailOpened', 'SOL.ui.isSolOnlyGroup', 'SOL.ui.openSolOnlyDetail', 'SOL.ui.appendLinkedRows', 'SOL.ui.addressList', 'SOL.ui.secretsText', 'SOL.ui.phrasesText']) assert.ok(det.includes(x), 'detail hook ' + x);
      assert.ok(rd(A + 'wg-manager-modal.js').includes('SOL.ui.appendManagerItems') && rd(A + 'wg-manager-modal.js').includes('SOL.ui.extraCounts'), 'manager hooks');
      const gen = rd('index.html'); // P3: no Solana-only list / detail screens any more
      for (const gone of ['sol-wgd-overlay', 'sol-wg-section', 'sol-wg-stats', 'wgd-sol-btn', 'sol-stat-groups', 'sol-receive-overlay', 'sol-rcv-qr']) assert.ok(!gen.includes(gone), 'removed: ' + gone);
      for (const re of [/sol-wallets-ui\.js/g, /styles\/features\/solana\/sol-wallets\.css/g, /partials\/solana\/sol-wallet-overlays\.html/g]) eq((idx.match(re) || []).length, 1, String(re));
      const uiSrc = rd('scripts/features/solana/sol-wallets-ui.js'); eq((uiSrc.match(/reveal(Secret|Phrase)\(/g) || []).length, 4, 'secrets leave the store only in the export helpers (copy one key, copy all keys, copy all phrases)'); }
    await S.wipe(); OneCrypto.setSecret('one:master:test-A'); delete global.document; delete global.loadWalletGroups; delete global.open; }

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
    const list = mkStatic('token-list'), hwEmpty = mkStatic('hw-empty'), hwBox = mkStatic('hw-list'), hwGroup = mkStatic('hw-group-label'), hwAddr = mkStatic('hw-wallet-addr-label'), hwDrawer = mkStatic('hw-group-list');
    const byId = (n, id) => { if (n.id === id) return n; for (const c of n.children) { const r = byId(c, id); if (r) return r; } return null; };
    global.document = { getElementById: id => byId(body, id), createElement: t => new N(t), addEventListener() {}, readyState: 'complete' };
    vm.runInThisContext('var activeHomeChainId = ' + SOL.CHAIN_ID + '; var _portfolioTotalUsd = 0; var _portfolioLastDisplayed = "x"; var _loadTokensSession = 5; var _totals = []; function updatePortfolioTotal() { _totals.push(_portfolioTotalUsd); }');
    const toasts2 = []; global.showToast = m => { toasts2.push(String(m)); }; global.haptic = () => {};
    const copied2 = []; Object.defineProperty(global, 'navigator', { value: { clipboard: { writeText: t => { copied2.push(t); return Promise.resolve(); } } }, configurable: true, writable: true });
    let recv = 0; SOL.ui = SOL.ui || {}; global.openReceiveModal = () => { recv++; }; let sheetAnswer = { ok: true }; SOL.ui.sheet = async () => sheetAnswer;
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
      assert.ok(!list.querySelector('.sol-home-head') && list.firstChild.className === 'token-card', 'the list starts with a token card: no Solana header strip');
      eq([hwGroup.textContent, hwAddr.textContent, hwEmpty.style.display, hwBox.style.display], ['SolHome', 'first · …' + addrs[0].slice(-4), 'none', 'flex'], 'the existing Home wallet pill shows the Solana wallet');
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
    delete global.openReceiveModal;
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
      assert.ok(hwAddr.textContent.endsWith('…' + addrs[1].slice(-4))); eq(list.querySelector('#token-card-sol-native').querySelector('.token-amount').textContent, '1', 'stale load did not repaint'); }
    // a stale EVM session id aborts the paint: the saved balance stays, the freshly fetched one is dropped
    { vm.runInThisContext('_loadTokensSession = 99'); S2.setSelected(g.id, 1); rpc.getBalance = async () => 9000000000n; await H.load(5);
      eq(list.querySelector('#token-card-sol-native').querySelector('.token-amount').textContent, '1', 'cache paints, fetched data of a stale session is dropped'); vm.runInThisContext('_loadTokensSession = 5');
      await H.load(5); eq(list.querySelector('#token-card-sol-native').querySelector('.token-amount').textContent, '9', 'current session paints the fetched balance'); rpc.getBalance = async a => lam[a]; }
    // inactive chain: refresh does nothing
    { vm.runInThisContext('activeHomeChainId = 1'); const n = rpcCalls; await H.refresh(true); eq(rpcCalls, n); eq(H.isActive(), false); vm.runInThisContext('activeHomeChainId = ' + SOL.CHAIN_ID); }

    // the existing Home wallet drawer lists the Solana wallets while the chain pill is on Solana
    { let drawn = null, closed = 0, painted = 0; const keepRd = SOL.ui.renderDrawer; SOL.ui.renderDrawer = (l, o) => { drawn = { l, o }; };
      global.hwCloseGroupPicker = () => { closed++; }; global.hwUpdateGroupLabel = () => { painted++; };
      S2.setSelected(g.id, 0); eq(H.renderDrawer(hwDrawer), true); assert.ok(drawn.l === hwDrawer); eq(drawn.o.selected, addrs[0]);
      drawn.o.onPick(addrs[2]); eq(S2.getSelected().address, addrs[2]); eq(closed, 1); assert.ok(hwAddr.textContent.endsWith('…' + addrs[2].slice(-4)));
      vm.runInThisContext('activeHomeChainId = 8453'); drawn = null; eq(H.renderDrawer(hwDrawer), false); eq(H.paintPill(), false); eq(drawn, null, 'EVM chain: the EVM drawer and pill code run');
      await H.afterLoad(); await H.afterLoad(); eq(painted, 1, 'the pill is handed back to the EVM selection once');
      vm.runInThisContext('activeHomeChainId = ' + SOL.CHAIN_ID); SOL.ui.renderDrawer = keepRd; delete global.hwCloseGroupPicker; delete global.hwUpdateGroupLabel; }
    eq(H.tokenCount(), 5);

    { const orig2 = rpc.getAccountInfo, NEW = randAddr(); rpc.getAccountInfo = async a => a === NEW ? { owner: SOL.PROGRAMS.token, data: { parsed: { type: 'mint', info: { decimals: 6 } } } } : null;
      // checkMint verifies on chain and saves nothing; addMint saves
      eq((await T.checkMint(NEW)).decimals, 6); eq(T.userMints(), []); await rejects(T.checkMint(randAddr()), 'NOT_A_MINT'); await rejects(T.checkMint('garbage'), 'INVALID');
      // a user-added token can be removed from the list with a confirm; defaults cannot
      await T.addMint(NEW); await H.load(5); const cardEl = list.querySelector('#token-card-sol-' + NEW); assert.ok(cardEl, 'added token listed'); cardEl._on.contextmenu[0]({ preventDefault() {} }); await settle2(); eq(T.userMints(), [], 'confirmed removal');
      list.querySelector('#token-card-sol-' + USDC)._on.contextmenu[0]({ preventDefault() {} }); await settle2(); assert.ok(/can.t be removed/.test(toasts2[toasts2.length - 1])); rpc.getAccountInfo = orig2; }

    // ── P2 All Networks: Solana cards sit below the EVM cards in the SAME list and feed the SAME portfolio total ──
    { const mkEvm = (id, usd) => { const c = new N('div'); c.className = 'token-card'; c.id = id; c.dataset.usdValue = usd; return c; };
      vm.runInThisContext('var _homeTokenSearchQuery = ""; function _recalcPortfolioTotal() { var t = 0; document.getElementById("token-list").querySelectorAll(".token-card").forEach(function (c) { t += parseFloat(c.dataset.usdValue || "0") || 0; }); _portfolioTotalUsd = t; _totals.push(t); return t; }');
      assert.ok(SOL.family.home && SOL.family.home.tokenCount() === H.tokenCount(), 'the family adapter exposes the token count to the Home chain list');
      S2.setSelected(g.id, 0); P._reset(); list.innerHTML = ''; delete list.dataset.solFamily; const evm1 = mkEvm('token-card-eth-1', '10.000000'), evm2 = mkEvm('token-card-eth-2', '0.500000');
      list.appendChild(evm1); list.appendChild(evm2);
      vm.runInThisContext('activeHomeChainId = null;');
      eq([H.isActive(), H.isAll()], [false, true]);
      await H.afterLoad();
      { const cards = list.querySelectorAll('.token-card'), sol = cards.filter(c => c.dataset.sol === '1'), evm = cards.filter(c => !c.dataset.sol);
        assert.ok(cards[0] === evm1 && cards[1] === evm2, 'EVM cards keep their place');
        assert.ok(sol.length >= 5 && cards.slice(2).every(c => c.dataset.sol === '1'), 'Solana cards come after every EVM card');
        eq(sol[0].id, 'token-card-sol-native'); assert.ok(!list.querySelector('.sol-home-head'), 'no Solana header on All Networks');
        assert.ok(sol.every(c => c.querySelector('.sol-chain-badge') && c.querySelector('.sol-chain-badge').textContent === 'Solana'), 'same chain badge the EVM cards show on All Networks');
        const want = evm.reduce((a, c) => a + parseFloat(c.dataset.usdValue), 0) + sol.reduce((a, c) => a + parseFloat(c.dataset.usdValue), 0);
        assert.ok(Math.abs(_totals[_totals.length - 1] - want) < 1e-6 && want > 10.5, 'one total: EVM + Solana ' + JSON.stringify({ last: _totals.slice(-3), want, usd: sol.map(c => c.dataset.usdValue) }));
        assert.ok(sol[0].dataset.search.includes('solana') && sol[0].dataset.search.includes('sol'), 'native card is searchable');
        const usdcCard = sol.find(c => c.id === 'token-card-sol-' + USDC); assert.ok(usdcCard.dataset.search.includes('usdc') && usdcCard.dataset.search.includes(USDC.toLowerCase()), 'SPL card is searchable by symbol and mint');
        // a second pass reuses nodes (no flicker) and keeps the order
        const ids = cards.map(c => c.id); await H.afterLoad(); const again = list.querySelectorAll('.token-card'); eq(again.map(c => c.id), ids); assert.ok(again.every((c, i) => c === cards[i])); }
      // EVM cards that arrive later (appended by the EVM renderer) do not break the order once afterLoad runs again
      const evm3 = mkEvm('token-card-eth-3', '1.000000'); list.appendChild(evm3); await H.afterLoad();
      { const cards = list.querySelectorAll('.token-card'); eq(cards.slice(0, 3).map(c => c.id), ['token-card-eth-1', 'token-card-eth-2', 'token-card-eth-3']); assert.ok(cards.slice(3).every(c => c.dataset.sol === '1')); }
      // refresh() works on All Networks too
      await H.refresh(false); assert.ok(list.querySelectorAll('.token-card').filter(c => c.dataset.sol).length >= 5);
      // Solana pill: afterLoad leaves the list to load() and paints nothing itself
      vm.runInThisContext('activeHomeChainId = ' + SOL.CHAIN_ID + ';'); { const n = list.querySelectorAll('.token-card').length; await H.afterLoad(); eq(list.querySelectorAll('.token-card').length, n); }
      // back on an EVM chain: every Solana card is gone, the EVM cards and the total stay
      vm.runInThisContext('activeHomeChainId = 8453;'); await H.afterLoad();
      { const cards = list.querySelectorAll('.token-card'); eq(cards.map(c => c.id), ['token-card-eth-1', 'token-card-eth-2', 'token-card-eth-3']); assert.ok(Math.abs(_totals[_totals.length - 1] - 11.5) < 1e-9, 'total is the EVM total again'); }
      // All Networks follows the Home group: a linked Solana group is selected for it (the Solana pill keeps its own pick)
      { const g2 = await S2.addGroup(Object.assign(spec('Linked'), { linkedGroupId: 'evm-group-7' })); S2.getGroup(g2.id).wallets.forEach(w => { lam[w.address] = 1000000000n; });
        vm.runInThisContext('var _resolveActiveGroupId = function () { return "evm-group-7"; }; activeHomeChainId = null;'); eq(S2.getSelected().groupId, g.id);
        await H.afterLoad(); eq(S2.getSelected().groupId, g2.id, 'the linked Solana group follows the Home group'); eq(S2.getSelected().address, S2.getGroup(g2.id).wallets[0].address);
        vm.runInThisContext('_resolveActiveGroupId = function () { return "evm-group-none"; };'); S2.setSelected(g.id, 0); await H.afterLoad(); eq(S2.getSelected().groupId, g.id, 'no linked group: the Solana selection is left alone');
        vm.runInThisContext('_resolveActiveGroupId = function () { return "evm-group-7"; }; activeHomeChainId = ' + SOL.CHAIN_ID + ';'); await H.load(5); eq(S2.getSelected().groupId, g.id, 'Solana pill: no follow');
        vm.runInThisContext('_resolveActiveGroupId = function () { return null; }; activeHomeChainId = null;'); await S2.removeGroup(g2.id); }
      // All Networks with no Solana wallet selected: nothing is added
      { const savedSel = S2.getSelected(); S2.clearSelected && S2.clearSelected(); vm.runInThisContext('activeHomeChainId = null;'); const before = list.querySelectorAll('.token-card').length; await H.afterLoad();
        const g0 = S2.getGroups(); if (S2.getSelected() === null && !g0.length) eq(list.querySelectorAll('.token-card').filter(c => c.dataset.sol).length, 0); if (savedSel) S2.setSelected(savedSel.groupId, savedSel.idx); }
      // flag off: no family registered, nothing is painted on All Networks and stray Solana cards are cleaned up
      { const saved = SOL.family; vm.runInThisContext('activeHomeChainId = null;'); delete SOL.family; const stray = new N('div'); stray.className = 'token-card'; stray.id = 'token-card-sol-x'; stray.dataset.sol = '1'; list.appendChild(stray);
        eq(H.isAll(), false); await H.afterLoad(); assert.ok(!list.querySelectorAll('.token-card').some(c => c.dataset.sol), 'flag off: no Solana card'); SOL.family = saved; }
      list.innerHTML = ''; vm.runInThisContext('activeHomeChainId = ' + SOL.CHAIN_ID + ';');
      eq(htmlSets.filter(h => /sol-/.test(h)), [], 'All Networks cards are built with DOM calls, never innerHTML'); }

    // wallets removed: back to the empty state
    await S2.wipe(); await H.load(5); assert.ok(list.querySelector('.sol-home-empty')); eq(list.querySelectorAll('.token-card').length, 0);
    rpc.getBalance = orig.b; rpc.getTokenAccountsByOwner = orig.t; P.configure({ fetchJson: null, now: null });

    // wiring: hooks in the EVM files, one reference each in the index, markup-free rendering
    { const rd = f => fs.readFileSync(path.join(root, f), 'utf8'), A = 'scripts/features/wallet/app-main/', idx = fs.readFileSync(path.join(root, '..', 'html-src/index.src.html'), 'utf8');
      const part3 = rd(A + 'price-cache-rpc-fallback-and-token-loading-part3.js'); assert.ok(part3.indexOf('SOL.home.load(_mySession)') > 0 && part3.indexOf('SOL.home.load(_mySession)') < part3.indexOf('NO WALLET GUARD'), 'Solana branch runs before the EVM wallet guard');
      assert.ok(/dataset\.solFamily === '1'/.test(part3), 'leaving Solana wipes its cards');
      const bar = rd(A + 'home-chain-bar-and-boot.js'); assert.ok(bar.includes('SOL.CHAIN_ID && !SOL.family') && bar.includes('getChainInfo(chainId) || BUILTIN_CHAINS[0]') && !bar.includes('? SOL.CHAIN'), 'setActiveChain reads the family-aware lookup');
      const pick = rd(A + 'home-chain-picker-and-custom-chain.js'); assert.ok(pick.includes('getPickerChains()') && pick.includes('_fam.home.tokenCount()') && pick.includes('chain.sub ? chain.sub') && !/SOL\.CHAIN|SOL\.home|'svm'/.test(pick.slice(pick.indexOf('function renderHcpList'), pick.indexOf('function renderHcpList') + 6000)), 'Home chain picker has no Solana special row');
      const ptot = rd(A + 'portfolio-total-and-token-refresh-part1.js'); assert.ok(ptot.includes('SOL.home.refresh(false)') && ptot.includes('SOL.home.afterLoad') && ptot.includes('SOL.home.isAll()') && ptot.includes('.token-card[data-sol]'), 'loadTokens / silent refresh / card order know the All Networks Solana cards');
      assert.ok(part3.includes("card.dataset.sol && activeHomeChainId === null"), 'EVM cleanup keeps Solana cards only on All Networks'); assert.ok(rd(A + 'token-manager.js').includes('card.dataset.sol') && rd(A + 'token-manager.js').includes('card.dataset.search'), 'Home search filters Solana cards'); assert.ok(!rd(A + 'receive-modal.js').includes('SOL.home.openReceive()'), 'P4: the Receive modal handles Solana itself');
      assert.ok(rd(A + 'token-chain-picker-and-send-selected-box-part2.js').includes('SendSol.takesOver'), 'Send opens on Solana through the existing screen');
      const guard = rd('scripts/features/wallet/home-wallet-guard.js'); assert.ok(guard.includes('SOL.store.hasWallets()') && !guard.includes('SOL.home.openManage'), 'MANAGE opens the existing token manager on every chain');
      assert.ok(rd('scripts/features/wallet/tokens/token-cache-storage.js').includes('!c.dataset.sol'), 'Solana cards are never snapshotted as EVM cards');
      assert.ok(rd('scripts/features/wallet/tokens/token-list-restore.js').includes('SOL.CHAIN_ID') && rd('scripts/features/wallet/tokens/early-token-render.js').includes('1151111081099710'), 'EVM cache never paints over the Solana list');
      for (const re of [/sol-tokens\.js/g, /sol-prices\.js/g, /sol-home\.js/g, /styles\/features\/solana\/sol-home\.css/g, /token-manager-solana\.js/g]) eq((idx.match(re) || []).length, 1, String(re));
      assert.ok(!/sol-home-overlays|sol-tm-overlay|sol-wpick/.test(idx), 'the Solana picker and token manager overlays are gone');
      for (const f of ['sol-home.js', 'sol-tokens.js', 'sol-prices.js']) for (const m of rd('scripts/features/solana/' + f).matchAll(/innerHTML\s*=\s*([^;]+);/g)) eq(m[1].trim(), "''", f + ' only clears with innerHTML');
      assert.ok(!/keypairFor|revealSecret|revealPhrase|secretKey|parseSecret|derive\.|\.secret\b/.test(rd('scripts/features/solana/sol-home.js')), 'Home never calls a secret-reading API'); }
    delete global.document; delete global.Image; OneCrypto.setSecret('one:master:test-A'); }

  // ══ P3 Send: transaction planning, building, signing, confirming (sol-tx.js, mocked RPC, real store + real signatures) ══
  { const S3 = SOL.store, rpc = SOL.rpc, W3 = solanaWeb3;
    OneCrypto.setSecret('one:master:test-T'); await S3.wipe(); eq(await S3.loadAsync(), true);
    load('scripts/features/solana/sol-tx.js'); const X = SOL.tx; assert.ok(X && X.prepare && X.send);
    const g3 = await S3.addGroup(spec('TxGroup')); const FROM = A0, kpF = SOL.derive.fromPhrase(PHRASE, 0);
    const randAddr = () => new W3.Keypair().publicKey.toBase58(), MINT = randAddr(), TOK = SOL.PROGRAMS.token, T22 = SOL.PROGRAMS.token2022;
    const pk = a => new W3.PublicKey(a);
    const saved = {}; for (const k of ['getBalance', 'getAccountInfo', 'call', 'getMinimumBalanceForRentExemption', 'simulate', 'getRecentPrioritizationFees', 'getLatestBlockhash', 'sendRaw', 'getStatuses', 'getBlockHeight']) saved[k] = rpc[k];
    X.configure({ sleep: async () => {}, pollMs: 0, timeoutMs: 60000, rebroadcastEvery: 3 });

    // ── addresses and instruction layouts ──
    { const ata = X.ataAddress(FROM, MINT, TOK), ata22 = X.ataAddress(FROM, MINT, T22);
      assert.ok(SOL.isAddress(ata) && ata !== ata22 && !W3.PublicKey.isOnCurve(pk(ata).toBytes()), 'ATA is an off-curve PDA, per token program');
      eq(X.ataAddress(FROM, MINT, TOK), ata, 'deterministic'); eq(X.ataAddress(FROM, MINT), ata, 'Token program is the default');
      // independent check against the ATA program's seed rule
      eq(W3.PublicKey.findProgramAddressSync([pk(FROM).toBytes(), pk(TOK).toBytes(), pk(MINT).toBytes()], pk(SOL.PROGRAMS.ata))[0].toBase58(), ata);
      const tc = X.ixTransferChecked(randAddr(), MINT, randAddr(), FROM, 1234567890123n, 6, TOK);
      eq(Array.from(tc.data), [12, ...new Array(8).fill(0).map((_, i) => Number((1234567890123n >> BigInt(8 * i)) & 255n)), 6]); eq(tc.keys.map(k => [k.isSigner, k.isWritable]), [[false, true], [false, false], [false, true], [true, false]]);
      eq(tc.programId.toBase58(), TOK); eq(X.ixTransferChecked(randAddr(), MINT, randAddr(), FROM, 1n, 0, T22).programId.toBase58(), T22);
      const ca = X.ixCreateAtaIdempotent(FROM, ata, randAddr(), MINT, TOK); eq(Array.from(ca.data), [1]); eq(ca.keys.length, 6); eq([ca.keys[0].isSigner, ca.keys[0].isWritable, ca.keys[1].isWritable], [true, true, true]);
      eq([ca.keys[4].pubkey.toBase58(), ca.keys[5].pubkey.toBase58()], [SOL.PROGRAMS.system, TOK]); eq(ca.programId.toBase58(), SOL.PROGRAMS.ata); }

    // ── fee tiers ──
    { const fees = Array.from({ length: 100 }, (_, i) => ({ slot: i, prioritizationFee: i * 1000 })), t = X.feeTiers(1500, fees);
      eq(t.map(x => x.id), ['slow', 'standard', 'fast', 'turbo']); eq(t[0].microLamports, 0); eq(t[0].totalLamports, 5000n);
      for (let i = 1; i < 4; i++) assert.ok(t[i].microLamports > t[i - 1].microLamports && t[i].totalLamports > t[i - 1].totalLamports, 'tiers rise');
      eq(t[1].microLamports, 49000); eq(t[1].priorityLamports, X.priorityLamports(1500, 49000)); eq(X.priorityLamports(1500, 49000), 74n, 'ceil(1500*49000/1e6)');
      const huge = X.feeTiers(200000, [{ prioritizationFee: 9e9 }]); for (const x of huge) assert.ok(x.priorityLamports <= X.MAX_PRIORITY_LAMPORTS, 'priority capped at 0.002 SOL');
      eq(X.feeTiers(1500, null).map(x => x.microLamports), [0, 5000, 50000, 500000], 'fixed ladder when the RPC gave nothing');
      eq(X.feeTiers(1500, [{ prioritizationFee: 'x' }, null, { prioritizationFee: -5 }]).map(x => x.microLamports), [0, 5000, 50000, 500000]);
      eq(X.feeTiers(1500, [{ prioritizationFee: 0 }])[1].microLamports, 1000, 'standard never below 1000 micro-lamports'); }

    // ── mocked chain ──
    let chain; const resetChain = () => { chain = { lamports: { [FROM]: 5000000000n }, accounts: {}, mints: {}, tokenAccounts: [], sims: [], sent: [], statuses: [], height: 100, bh: { blockhash: new W3.Keypair().publicKey.toBase58(), lastValidBlockHeight: 150 }, simOk: { err: null, unitsConsumed: 450 }, fees: [{ prioritizationFee: 2000 }], rentCalls: [], sendErr: null }; };
    resetChain();
    rpc.getBalance = async a => (chain.lamports[a] !== undefined ? chain.lamports[a] : 0n);
    rpc.getAccountInfo = async (a, o) => { if (chain.mints[a]) return chain.mints[a]; return chain.accounts[a] || null; };
    rpc.getMinimumBalanceForRentExemption = async n => { chain.rentCalls.push(n); return n === 165 ? 2039280 : 2074080 + (n - 170) * 6960; };
    rpc.getRecentPrioritizationFees = async () => chain.fees;
    rpc.simulate = async b64 => { chain.sims.push(b64); if (chain.simThrow) throw new Error('offline'); return chain.simOk; };
    rpc.getLatestBlockhash = async () => chain.bh;
    rpc.getBlockHeight = async () => chain.height++;
    rpc.sendRaw = async (b64, o) => { chain.sent.push({ b64, o }); if (chain.sendErr) throw chain.sendErr; return 'sig'; };
    rpc.getStatuses = async sigs => sigs.map(() => (chain.statuses.length ? chain.statuses.shift() : null));
    const mintAcct = (program, decimals, exts) => ({ owner: program, data: { parsed: { type: 'mint', info: { decimals, extensions: (exts || []).map(e => ({ extension: e })) } } } });
    const tokAcct = (pubkey, program, amount, state) => ({ pubkey, account: { owner: program, data: { parsed: { info: { state: state || 'initialized', tokenAmount: { amount: String(amount) } } } } } });
    rpc.call = async (m, p) => { if (m === 'getTokenAccountsByOwner') return { value: chain.tokenAccounts }; throw new Error('unexpected rpc ' + m); };

    // ── SOL: prepare ──
    const TO = randAddr();
    { const e1 = await rejects(X.prepare({ from: FROM, to: TO, amountRaw: 1000n }), 'below-rent'); assert.ok(/at least 0\.00089088 SOL/.test(e1.userMessage), 'new account needs the rent-exempt minimum');
      chain.accounts[TO] = { lamports: 5, owner: SOL.PROGRAMS.system }; chain.lamports[TO] = 5n;
      const p1 = await X.prepare({ from: FROM, to: TO, amountRaw: 1000n }); eq([p1.kind, p1.createAta, p1.decimals], ['sol', false, 9]); eq(p1.cuLimit, Math.ceil(450 * 1.2) + 150 > 600 ? Math.ceil(450 * 1.2) + 150 : 600, 'compute limit from the simulation');
      eq(p1.tiers[0].totalLamports, 5000n); assert.ok(p1.tiers[1].microLamports >= 2000);
      await rejects(X.prepare({ from: FROM, to: 'nope', amountRaw: 1n }), 'bad-to'); await rejects(X.prepare({ from: FROM, to: TO, amountRaw: 0n }), 'bad-amount'); await rejects(X.prepare({ from: FROM, to: TO, amountRaw: '5' }), 'bad-amount', 'strings are not amounts');
      await rejects(X.prepare({ from: 'x', to: TO, amountRaw: 1n }), 'bad-from');
      const sp = chain.sims.length; chain.simOk = { err: 'AccountNotFound' }; const p2 = await X.prepare({ from: FROM, to: TO, amountRaw: 1000n }); eq(p2.simErr, 'AccountNotFound', 'simulation error is surfaced'); eq(p2.cuLimit, 1500, 'default limit when the simulation fails');
      chain.simOk = { err: null, unitsConsumed: 450 }; chain.simThrow = true; const p3 = await X.prepare({ from: FROM, to: TO, amountRaw: 1000n }); eq(p3.cuLimit, 1500, 'default limit when offline'); delete chain.simThrow;
      chain.lamports[FROM] = 1000n; const e2 = await rejects(X.prepare({ from: FROM, to: TO, amountRaw: 1000n }), 'insufficient-sol'); assert.ok(/network fee/.test(e2.userMessage));
      chain.lamports[FROM] = 1000000000n; const p4 = await X.prepare({ from: FROM, to: TO, amountRaw: 999900000n }); assert.ok(p4.warnings.some(w => /less than 0\.00089088 SOL/.test(w)), 'dust-left warning');
      const fee = p4.tiers[1].totalLamports, mx = X.maxSol(1000000000n, fee); eq(mx, 1000000000n - fee - 890880n); eq(X.maxSol(5000n, 5000n), 0n); eq(X.maxSol(900000n, 5000n), 4120n); eq(X.maxSol(800000n, 5000n), 0n, 'never negative');
      chain.accounts[TO] = { lamports: 5, owner: randAddr() }; assert.ok((await X.prepare({ from: FROM, to: TO, amountRaw: 1000n })).warnings.some(w => /program-owned/.test(w)));
      chain.accounts[TO] = { lamports: 5, owner: SOL.PROGRAMS.system }; chain.lamports[FROM] = 5000000000n; }

    // ── SOL: build, inspect, sign (real signature verification) ──
    { const plan = await X.prepare({ from: FROM, to: TO, amountRaw: 123456789n }), tier = plan.tiers[2];
      const tx = X.buildTransfer(plan, tier.microLamports, plan.cuLimit, chain.bh.blockhash); eq(tx.instructions.length, 3, 'limit + price + transfer');
      eq(X.buildTransfer(plan, 0, plan.cuLimit, chain.bh.blockhash).instructions.length, 2, 'no price instruction at 0');
      eq(W3.ComputeBudgetInstruction.decodeSetComputeUnitLimit(tx.instructions[0]).units, plan.cuLimit); eq(Number(W3.ComputeBudgetInstruction.decodeSetComputeUnitPrice(tx.instructions[1]).microLamports), tier.microLamports);
      const dt = W3.SystemInstruction.decodeTransfer(tx.instructions[2]); eq([dt.fromPubkey.toBase58(), dt.toPubkey.toBase58(), dt.lamports], [FROM, TO, 123456789n]);
      eq(X.inspect(tx, plan), { ok: true });
      tx.sign(kpF); const round = W3.Transaction.from(tx.serialize()); assert.ok(round.verifySignatures(), 'signature verifies'); eq(round.feePayer.toBase58(), FROM);
      // tampering: a second transfer, a foreign program, a wrong fee payer, a different amount, a foreign signer
      const evil = () => X.buildTransfer(plan, 0, plan.cuLimit, chain.bh.blockhash);
      { const t = evil(); t.add(X.ixTransferSol(FROM, randAddr(), 1n)); assert.ok(!X.inspect(t, plan).ok, 'extra transfer'); }
      { const t = evil(); t.add(new W3.TransactionInstruction({ programId: pk(randAddr()), keys: [], data: Uint8Array.of(1) })); assert.ok(/unexpected program/.test(X.inspect(t, plan).reason), 'foreign program'); }
      { const t = evil(); t.feePayer = pk(TO); assert.ok(/fee payer/.test(X.inspect(t, plan).reason)); }
      { const t = X.buildTransfer(Object.assign({}, plan, { amountRaw: 5n }), 0, plan.cuLimit, chain.bh.blockhash); assert.ok(/amount mismatch/.test(X.inspect(t, plan).reason)); }
      { const t = evil(); t.add(X.ixTransferChecked(randAddr(), MINT, randAddr(), FROM, 1n, 6, TOK)); assert.ok(!X.inspect(t, plan).ok, 'token transfer inside a SOL send'); }
      { const t = evil(); t.instructions[1].keys.push({ pubkey: pk(randAddr()), isSigner: true, isWritable: false }); assert.ok(/unexpected signer/.test(X.inspect(t, plan).reason)); } }

    // ── SOL: send (real keypair from the encrypted store), confirmation, failure, expiry, locked ──
    { const plan = await X.prepare({ from: FROM, to: TO, amountRaw: 777n }); const stages = [];
      chain.statuses = [null, { confirmationStatus: 'confirmed', slot: 4242, err: null }];
      const r = await X.send(plan, 'standard', s => stages.push(s)); eq(r.status, 'confirmed'); eq(r.slot, 4242); eq(stages, ['signing', 'sending', 'confirming']);
      const sent = W3.Transaction.from(Buffer.from(chain.sent[0].b64, 'base64')); assert.ok(sent.verifySignatures()); eq(SOL.b58.encode(sent.signature), r.signature, 'returned signature = the real signature'); eq(sent.recentBlockhash, chain.bh.blockhash);
      eq(chain.sent[0].o.skipPreflight, false, 'first broadcast runs preflight');
      eq(W3.SystemInstruction.decodeTransfer(sent.instructions[sent.instructions.length - 1]).lamports, 777n);
      eq(X.tierById(plan, 'nonsense').id, 'standard', 'unknown tier falls back to standard');
      // failed on chain
      chain.statuses = [{ confirmationStatus: 'confirmed', slot: 9, err: { InstructionError: [2, { Custom: 1 }] } }]; const f = await X.send(plan, 'slow'); eq(f.status, 'failed'); assert.ok(/Not enough SOL/.test(X.friendlyError({ data: { err: f.err } }, plan)));
      // rebroadcast while waiting, then confirmed
      chain.sent = []; chain.statuses = [null, null, null, null, { confirmationStatus: 'finalized', slot: 5, err: null }]; const rb = await X.send(plan, 'fast'); eq(rb.status, 'confirmed'); assert.ok(chain.sent.length >= 2 && chain.sent.slice(1).every(s => s.o.skipPreflight === true), 'rebroadcast without preflight');
      // blockhash expires: never landed
      chain.height = 100; chain.bh = { blockhash: chain.bh.blockhash, lastValidBlockHeight: 103 }; chain.statuses = []; const ex = await X.send(plan, 'standard'); eq(ex.status, 'expired');
      // rejected by the node, but a status exists (the node accepted it before the error): treated as sent
      chain.bh.lastValidBlockHeight = 10000; chain.sendErr = new Error('timeout'); chain.statuses = [{ confirmationStatus: 'confirmed', slot: 1, err: null }, { confirmationStatus: 'confirmed', slot: 1, err: null }]; eq((await X.send(plan, 'standard')).status, 'confirmed');
      // hard rejection with no status: error carries the signature and a friendly text
      chain.statuses = []; chain.sendErr = Object.assign(new Error('Transaction simulation failed'), { data: { err: 'InsufficientFundsForFee' } }); const he = await rejects(X.send(plan, 'standard'), undefined); eq(typeof he.signature, 'string'); assert.ok(/network fee/.test(X.friendlyError(he, plan))); chain.sendErr = null;
      // unknown outcome after the timeout
      X.configure({ timeoutMs: 0 }); chain.statuses = []; eq((await X.send(plan, 'standard')).status, 'unknown'); X.configure({ timeoutMs: 60000 });
      // locked: no key, no signing, no plaintext fallback
      OneCrypto.setSecret('one:master:other'); S3.clearCache(); const le = await rejects(X.send(plan, 'standard'), 'locked'); assert.ok(/locked/i.test(le.userMessage));
      OneCrypto.setSecret('one:master:test-T'); await S3.loadAsync(); eq(S3.keypairFor(FROM).publicKey.toBase58(), FROM, 'unlocks again'); }

    // ── SPL ──
    { const DEST_ATA = X.ataAddress(TO, MINT, TOK), SRC_ATA = X.ataAddress(FROM, MINT, TOK), OTHER = randAddr();
      chain.lamports[FROM] = 5000000000n; chain.mints[MINT] = mintAcct(TOK, 6); chain.tokenAccounts = [tokAcct(SRC_ATA, TOK, 5000000)]; chain.accounts[TO] = { lamports: 1, owner: SOL.PROGRAMS.system };
      const base = { from: FROM, to: TO, mint: MINT, amountRaw: 1500000n, decimals: 6, program: TOK };
      // recipient has no token account: ATA is created, rent shown
      const p = await X.prepare(base); eq([p.kind, p.createAta, p.destAta, p.sourceAccount, p.rentLamports], ['spl', true, DEST_ATA, SRC_ATA, 2039280n]); eq(chain.rentCalls.pop(), 165);
      assert.ok(p.cuLimit > 0); const tx = X.buildTransfer(p, p.tiers[1].microLamports, p.cuLimit, chain.bh.blockhash); eq(tx.instructions.length, 4, 'limit + price + create ATA + transfer'); eq(X.inspect(tx, p), { ok: true });
      eq(tx.instructions[2].programId.toBase58(), SOL.PROGRAMS.ata); const tcI = tx.instructions[3]; eq([tcI.keys[0].pubkey.toBase58(), tcI.keys[1].pubkey.toBase58(), tcI.keys[2].pubkey.toBase58()], [SRC_ATA, MINT, DEST_ATA]);
      // recipient already has the token account: no ATA instruction, no rent
      chain.accounts[DEST_ATA] = { lamports: 2039280, owner: TOK }; const p2 = await X.prepare(base); eq([p2.createAta, p2.rentLamports], [false, 0n]); eq(X.buildTransfer(p2, 0, p2.cuLimit, chain.bh.blockhash).instructions.length, 2);
      chain.accounts[DEST_ATA] = { lamports: 1, owner: OTHER }; await rejects(X.prepare(base), 'dest-owner'); delete chain.accounts[DEST_ATA];
      // sign + send an SPL transfer with ATA creation; verify the real signed bytes
      chain.statuses = [{ confirmationStatus: 'confirmed', slot: 77, err: null }]; chain.sent = []; const rs = await X.send(p, 'standard'); eq(rs.status, 'confirmed');
      const st = W3.Transaction.from(Buffer.from(chain.sent[0].b64, 'base64')); assert.ok(st.verifySignatures()); const last = st.instructions[st.instructions.length - 1]; eq(Array.from(last.data.slice(1, 9)), [0x60, 0xE3, 0x16, 0, 0, 0, 0, 0], '1_500_000 little endian'); eq(last.data[9], 6);
      // balances and sources
      await rejects(X.prepare(Object.assign({}, base, { amountRaw: 9000000n })), 'insufficient-token');
      chain.tokenAccounts = [tokAcct(SRC_ATA, TOK, 1000000), tokAcct(OTHER, TOK, 1000000)]; await rejects(X.prepare(base), 'split-accounts');
      chain.tokenAccounts = [tokAcct(OTHER, TOK, 9000000), tokAcct(SRC_ATA, TOK, 2000000)]; eq((await X.prepare(base)).sourceAccount, SRC_ATA, 'the ATA is preferred when it can cover the amount');
      chain.tokenAccounts = [tokAcct(OTHER, TOK, 9000000), tokAcct(SRC_ATA, TOK, 100)]; eq((await X.prepare(base)).sourceAccount, OTHER, 'otherwise the account that can');
      chain.tokenAccounts = [tokAcct(SRC_ATA, TOK, 9000000, 'frozen')]; await rejects(X.prepare(base), 'insufficient-token', 'frozen accounts are skipped');
      chain.tokenAccounts = [tokAcct(SRC_ATA, T22, 9000000)]; await rejects(X.prepare(base), 'insufficient-token', 'accounts of another program are skipped');
      chain.tokenAccounts = [tokAcct(SRC_ATA, TOK, 5000000)];
      // SOL for fee + rent
      chain.lamports[FROM] = 2039280n + 4000n; const e = await rejects(X.prepare(base), 'insufficient-sol'); assert.ok(/new token account/.test(e.userMessage)); chain.lamports[FROM] = 5000000000n;
      // mint checks
      chain.mints[MINT] = mintAcct(T22, 6); await rejects(X.prepare(base), 'mint-program'); chain.mints[MINT] = mintAcct(TOK, 9); await rejects(X.prepare(base), 'decimals'); chain.mints[MINT] = { owner: TOK, data: { parsed: { type: 'account', info: {} } } }; await rejects(X.prepare(base), 'mint-bad'); delete chain.mints[MINT]; await rejects(X.prepare(base), 'mint-missing');
      // Token-2022
      const A22 = X.ataAddress(TO, MINT, T22), S22 = X.ataAddress(FROM, MINT, T22), b22 = Object.assign({}, base, { program: T22 });
      chain.tokenAccounts = [tokAcct(S22, T22, 5000000)];
      chain.mints[MINT] = mintAcct(T22, 6, ['metadataPointer']); const q = await X.prepare(b22); eq([q.destAta, q.createAta, q.rentLamports], [A22, true, 2074080n]); eq(chain.rentCalls.pop(), 170); eq(X.buildTransfer(q, 0, q.cuLimit, chain.bh.blockhash).instructions[1].keys[5].pubkey.toBase58(), T22); eq(X.inspect(X.buildTransfer(q, 0, q.cuLimit, chain.bh.blockhash), q), { ok: true });
      chain.mints[MINT] = mintAcct(T22, 6, ['transferFeeConfig']); const q2 = await X.prepare(b22); assert.ok(q2.warnings.some(w => /transfer fee/.test(w))); eq(chain.rentCalls.pop(), 182);
      chain.mints[MINT] = mintAcct(T22, 6, ['transferHook']); await rejects(X.prepare(b22), 'blocked-ext'); chain.mints[MINT] = mintAcct(T22, 6, ['nonTransferable']); await rejects(X.prepare(b22), 'blocked-ext');
      chain.mints[MINT] = mintAcct(T22, 6, ['defaultAccountState']); assert.ok((await X.prepare(b22)).warnings.some(w => /frozen/.test(w))); }

    // ── friendly errors ──
    { const fe = X.friendlyError, sol = { kind: 'sol' };
      assert.ok(/rent/.test(fe({ data: { err: 'InsufficientFundsForRent' } }))); assert.ok(/network fee/.test(fe({ data: { err: 'InsufficientFundsForFee' } }))); assert.ok(/no SOL yet/.test(fe({ data: { err: 'AccountNotFound' } })));
      assert.ok(/try again/i.test(fe({ message: 'Blockhash not found' }))); assert.ok(/Not enough SOL/.test(fe({ data: { err: { InstructionError: [0, { Custom: 1 }] } } }, sol))); assert.ok(/Not enough tokens/.test(fe({ data: { err: { InstructionError: [3, { Custom: 1 }] } } }, { kind: 'spl' })));
      assert.ok(/frozen/.test(fe({ data: { err: { InstructionError: [3, { Custom: 17 }] } } }))); assert.ok(/Couldn.t reach/.test(fe(new Error('Failed to fetch')))); assert.ok(/busy/.test(fe(new Error('HTTP 429'))));
      eq(fe(new Error('weird internal text with 0xdeadbeef')), 'The transaction could not be completed.', 'unknown errors never echo raw node text'); }

    // ══ QR classifier ══
    { load('scripts/features/scan/qr-classify.js'); const qc = global.qrClassify, SP = SOL.prices;
      const A = randAddr(), M = randAddr();
      eq(qc(A), { type: 'address', family: 'svm', address: A }); eq(qc('  ' + A + '\n'), { type: 'address', family: 'svm', address: A });
      eq(qc('solana:' + A), { type: 'address', family: 'svm', address: A });
      eq(qc('solana:' + A + '?amount=1.5&spl-token=' + M + '&label=Caf%C3%A9%20%3Cb%3E+Bar&message=hi&memo=x'), { type: 'address', family: 'svm', address: A, amount: '1.5', token: M, label: 'Café b Bar' });
      eq(qc('SOLANA:' + A + '?amount=2').amount, '2');
      for (const bad of ['solana:' + A + '?amount=-1', 'solana:' + A + '?amount=1e9', 'solana:' + A + '?amount=1.5.5', 'solana:' + A + '?spl-token=nope']) eq(qc(bad).type, 'unknown', bad);
      eq(qc('solana:' + A.slice(0, 20)).type, 'unknown'); eq(qc('solana:https://example.com/pay').type, 'unknown', 'transaction-request links are not handled');
      eq(qc('1'.repeat(31)).type, 'unknown', '31 bytes is not an address'); eq(qc('1'.repeat(33)).type, 'unknown'); eq(qc('1'.repeat(32)).family, 'svm', 'all-zero 32 bytes is an address');
      eq(qc('0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe'), { type: 'address', address: '0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe' }, 'EVM results unchanged');
      eq(qc('https://example.com/' + A).type, 'url'); eq(qc('wc:' + 'a'.repeat(64) + '@2?relay-protocol=irn&symKey=' + 'b'.repeat(64)).type, 'walletconnect');
      for (const m of ['0OIl'.repeat(10), 'x'.repeat(40)]) assert.notStrictEqual(qc(m).family, 'svm', 'not base58');
    }
    // ══ P5/P6 Send: the existing Send screen with a Solana branch (send-flow-solana.js, mini DOM, mocked chain) ══
    { const rpcS = SOL.rpc, SP = SOL.prices, orig = { gta: rpcS.getTokenAccountsByOwner, refresh: SOL.home.refresh }; SOL.home.refresh = () => {};
      const htmlSets3 = [], reg = {};
      class N3 { constructor(tag) { this.tag = tag; this.className = ''; this.children = []; this.parentNode = null; this.dataset = {}; this.style = { cssText: '' }; this._text = ''; this.id = ''; this.value = ''; this.disabled = false; this.attrs = {}; }
        get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
        set textContent(v) { this._text = String(v); this.children.forEach(c => { c.parentNode = null; }); this.children = []; }
        get innerHTML() { return this._html || ''; } set innerHTML(v) { this._html = String(v); if (String(v) !== '') htmlSets3.push(String(v)); this.children = []; this._text = ''; }
        appendChild(c) { if (c.parentNode) c.remove(); c.parentNode = this; this.children.push(c); return c; }
        remove() { if (this.parentNode) { const a = this.parentNode.children; a.splice(a.indexOf(this), 1); this.parentNode = null; } }
        setAttribute(k, v) { this.attrs[k] = v; } removeAttribute(k) { delete this.attrs[k]; delete this[k]; } addEventListener() {} querySelector() { return null; } querySelectorAll() { return []; }
        get classList() { const s = this; const set = () => new Set(s.className.split(/\s+/).filter(Boolean)); const put = x => { s.className = [...x].join(' '); }; return { add(...c) { const x = set(); c.forEach(v => x.add(v)); put(x); }, remove(...c) { const x = set(); c.forEach(v => x.delete(v)); put(x); }, toggle(c, f) { const x = set(); if (f === undefined ? !x.has(c) : f) x.add(c); else x.delete(c); put(x); }, contains(c) { return set().has(c); } }; }
        all(cls) { const out = []; const w = n => n.children.forEach(c => { if (c.className.split(/\s+/).includes(cls)) out.push(c); w(c); }); w(this); return out; } }
      global.Image = class extends N3 { constructor() { super('img'); } };
      global.document = { getElementById: id => reg[id] || (reg[id] = Object.assign(new N3('div'), { id })), createElement: t => new N3(t), createTextNode: t => Object.assign(new N3('#text'), { _text: String(t) }), querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, readyState: 'complete' };
      const $$ = id => document.getElementById(id), txt = id => $$(id).textContent, wait = ms => new Promise(r => setTimeout(r, ms));
      const toastsS = []; global.showToast = m => { toastsS.push(String(m)); }; global.haptic = () => {};
      const hist = [], sso = []; global.saveTxToHistory = e => { hist.push(e); }; global._sndSsoOpen = o => { sso.push(o); };
      // EVM helpers the Send files read
      global.getAllChains = () => [{ chainId: 8453, name: 'Base', nativeSym: 'ETH' }];
      global.loadSavedTokens = () => []; global.loadWalletGroups = () => []; global.validatedKeys = []; global.getTokenLogoEl = () => new N3('img');
      global._formatCurrencyDisplay = v => '$' + Number(v).toFixed(2); global.attachSheetSwipeClose = () => {}; global.attachBackdropSwipeClose = () => {};
      const drawers = []; global.WDU = { renderList: (c, o) => { drawers.push(o); c._o = o; }, addressOf: () => '', defaultNumber: (g, i) => i + 1 };
      const A9 = 'scripts/features/wallet/app-main/';
      for (const f of ['send-state-and-chain-config.js', 'send-selected-box-and-key-list.js', 'send-input-handlers.js', 'send-from-wallet-picker.js', 'send-to-address-picker.js',
        'token-chain-picker-and-send-selected-box-part2.js', 'send-flow-pickers-and-confirm-part2.js', 'send-flow-pickers-and-confirm-part3.js', 'send-token-sheet.js', 'send-flow-solana.js']) load(A9 + f);
      const SD = global.SendSol, ev = s => vm.runInThisContext(s); assert.ok(SD && SD.on);
      const acct3 = (mint, amount, decimals) => ({ account: { owner: TOK, data: { parsed: { info: { mint, state: 'initialized', tokenAmount: { amount, decimals } } } } } });
      const USDC = SOL.MINTS.usdc; let held = [];
      rpcS.getTokenAccountsByOwner = async (o, p) => (p === TOK ? held : []);
      SP.configure({ now: null, fetchJson: async url => (url.startsWith('https://lite-api.jup.ag/') ? { [SOL.MINTS.wsol]: { usdPrice: 150, priceChange24h: 1 }, [USDC]: { usdPrice: 1, priceChange24h: 0 } } : []) }); SP._reset(); delete backing.one_sol_prices_v1; delete backing.one_sol_recent_v1; delete backing.one_sol_fee_tier_v1;
      resetChain(); chain.lamports[FROM] = 5000000000n; chain.accounts[TO] = { lamports: 5, owner: SOL.PROGRAMS.system }; chain.lamports[TO] = 5n;
      const PLAN_WAIT = 700, type = v => { $$('send-amount').value = v; $$('send-amount').dataset.userTyped = '1'; ev('onSendAmountInput()'); }, typeTo = v => { $$('send-to').value = v; ev('onSendToInput()'); };
      const label = () => txt('send-btn-label'), open = () => ev('openSendModal(null, ' + SOL.CHAIN_ID + ')');
      S3.setSelected(g3.id, 0);

      // EVM ids and the flag-off case never take the branch
      ev('activeHomeChainId = 8453;');
      assert.ok(!SD.isSol(8453) && !SD.isSol(null) && SD.isSol(SOL.CHAIN_ID) && !SD.on() && !SD.takesOver(8453) && !SD.takesOver(undefined));
      typeTo('0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe'); eq($$('send-to').className, 'send-input valid', 'EVM recipient check unchanged'); typeTo(TO); eq($$('send-to').className, 'send-input invalid'); $$('send-to').value = '';
      // the same Send screen opens on Solana
      open(); assert.ok(SD.on() && $$('send-overlay').classList.contains('open')); await wait(80);
      eq(txt('send-network-name'), 'Solana'); eq(txt('send-pill-sym'), 'SOL'); eq(txt('send-bal-display'), 'Balance 5 SOL'); assert.ok(/TxGroup/.test(txt('send-sel-wallet-label'))); eq(txt('send-sel-wallet-addr'), FROM.slice(0, 6) + '…' + FROM.slice(-4));
      eq(label(), 'Enter an amount'); eq($$('send-btn').disabled, true); eq(txt('send-gas-mode'), 'Standard'); assert.ok(!('one_send_chain_id' in backing), 'the saved Send chain stays an EVM id');
      type('0,5'); eq(label(), 'Enter recipient address');
      typeTo('0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe'); eq(label(), 'Invalid address'); eq($$('send-to').className, 'send-input invalid'); assert.ok(/Ethereum-style/.test(txt('send-status')));
      typeTo('1'.repeat(40)); assert.ok(/Not a valid Solana address/.test(txt('send-status')));
      typeTo(TO); eq($$('send-to').className, 'send-input valid'); eq(txt('send-status'), ''); eq(label(), 'Checking…'); eq($$('send-btn').disabled, true);
      await wait(PLAN_WAIT); eq(label(), 'Review'); eq($$('send-btn').disabled, false); eq(txt('send-amount-usd'), '≈ $75.00'); eq(txt('send-fee-note').endsWith(' SOL'), true);
      // fee pill cycles Slow / Standard / Fast / Turbo and is remembered
      ev('sendCycleGasMode()'); eq(txt('send-gas-mode'), 'Fast'); ev('sendCycleGasMode()'); ev('sendCycleGasMode()'); eq(txt('send-gas-mode'), 'Slow'); eq(backing.one_sol_fee_tier_v1, 'slow'); eq(txt('send-fee-note'), '0.000005 SOL'); ev('sendCycleGasMode()');
      type('999'); eq(label(), 'Not enough SOL'); type('0.0000000001'); eq(label(), 'Too many decimals'); assert.ok(/up to 9 decimals/.test(txt('send-status')));
      type('a1b.2.3'); eq($$('send-amount').value, '1.23', 'letters and extra dots are stripped');
      // Max and percent keep the rent-exempt minimum
      ev('setSendMax()'); await wait(PLAN_WAIT); { const fee = X.tierById(await X.prepare({ from: FROM, to: TO, amountRaw: 1000n }), 'standard').totalLamports; const amt = SOL.parseUnits($$('send-amount').value, 9); eq(5000000000n - amt - fee >= 890880n, true); eq(label(), 'Review'); }
      ev('onSendPctSlider(50)'); await wait(PLAN_WAIT); { const v = SOL.parseUnits($$('send-amount').value, 9); assert.ok(v < 2500000000n && v > 2400000000n); }
      type('0.5'); await wait(PLAN_WAIT);

      // existing confirm sheet, existing success overlay, history, recents
      ev('openSendConfirmSheet()'); eq(txt('csheet-amount'), '0.5'); eq(txt('csheet-token-sym'), 'SOL'); eq(txt('csheet-to'), TO); eq(txt('csheet-from'), FROM); eq(txt('csheet-network'), 'Solana'); assert.ok(/SOL · Standard$/.test(txt('csheet-gas')));
      assert.ok(/haven.t sent to this address before/.test(txt('csheet-sol-notes')));
      chain.statuses = [{ confirmationStatus: 'confirmed', slot: 31337, err: null }]; chain.sent = [];
      await $$('confirm-send-btn').onclick(); await wait(500); eq(chain.sent.length >= 1, true);
      eq(sso.length, 1); eq([sso[0].failed, sso[0].sym, sso[0].amt, sso[0].chainName, sso[0].explorerBase, sso[0].toAddr, sso[0].block], [false, 'SOL', '0.5', 'Solana', 'https://solscan.io/tx/', TO, 31337]); assert.ok(/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(sso[0].hash));
      eq([hist[0].type, hist[0].chainId, hist[0].hash, hist[0].wallet, hist[0].fromToken, hist[0].failed], ['send', SOL.CHAIN_ID, sso[0].hash, FROM, 'SOL', false]); assert.ok(/^0\.5 SOL → /.test(hist[0].pair));
      eq(JSON.parse(backing.one_sol_recent_v1), [TO], 'recipient remembered (public address only)'); eq($$('send-amount').value, ''); eq(global.sendRunning, false);
      // on-chain failure
      const review = async v => { type(v); await wait(PLAN_WAIT); ev('openSendConfirmSheet()'); };
      await review('0.1'); chain.statuses = [{ confirmationStatus: 'confirmed', slot: 5, err: { InstructionError: [2, { Custom: 1 }] } }]; await SD.confirm();
      eq(sso.length, 2); eq(sso[1].failed, true); assert.ok(/Not enough SOL/.test(sso[1].failMsg)); eq(hist[1].failed, true);
      // expired blockhash: nothing sent, the amount stays for a retry
      await review('0.1'); chain.height = 100; chain.bh = { blockhash: chain.bh.blockhash, lastValidBlockHeight: 102 }; chain.statuses = [];
      await SD.confirm(); assert.ok(/nothing was sent/.test(txt('send-status'))); eq($$('send-amount').value, '0.1'); eq(sso.length, 2);
      // unknown outcome: explorer link, amount cleared so one tap cannot send twice
      await wait(PLAN_WAIT); ev('openSendConfirmSheet()'); X.configure({ timeoutMs: 0 }); chain.bh.lastValidBlockHeight = 10000; chain.sent = []; await SD.confirm(); X.configure({ timeoutMs: 60000 });
      assert.ok(/Check Solscan/.test(txt('send-status'))); assert.ok($$('send-status').all('sol-cf-link')[0].href.startsWith('https://solscan.io/tx/')); eq($$('send-amount').value, ''); const sentN = chain.sent.length; await SD.confirm(); eq(chain.sent.length, sentN, 'no second broadcast');
      // locked wallet while sending
      await review('0.1'); { const kf = S3.keypairFor; S3.keypairFor = () => null; await SD.confirm(); S3.keypairFor = kf; } assert.ok(/locked/i.test(txt('send-status'))); eq($$('send-btn').disabled, false);
      // going back to an EVM chain leaves the branch and clears the Solana form
      ev('selectSendChain(8453)'); assert.ok(!SD.on()); eq([$$('send-to').value, $$('send-amount').value, txt('send-fee-note')], ['', '', '']); eq(backing.one_send_chain_id, '8453'); delete backing.one_send_chain_id;
      // flag off: Solana is neither listed nor taken
      backing.one_solana_enabled = '0'; assert.ok(!SD.isSol(SOL.CHAIN_ID) && !SD.takesOver(SOL.CHAIN_ID)); eq(SD.sheetRows(''), []); delete backing.one_solana_enabled;

      assert.ok(!htmlSets3.some(h => /sol|TxGroup/i.test(h)), 'no chain or wallet text goes through innerHTML');

      // ══ P6: SPL tokens in the same token sheet, rent notice, drawers, recents, QR / Solana Pay ══
      held = [acct3(USDC, '2500000', 6)]; chain.mints[USDC] = mintAcct(TOK, 6); chain.tokenAccounts = [tokAcct(X.ataAddress(FROM, USDC, TOK), TOK, 2500000)]; chain.bh.lastValidBlockHeight = 10000;
      open(); await wait(80);
      { const rows = SD.sheetRows(''); eq(rows.map(r => [r.t.id, r.cid, r.bal]), [['sol-native', SOL.CHAIN_ID, 5], ['sol:' + USDC, SOL.CHAIN_ID, 2.5]]); eq(SD.sheetRows('usdc').length, 1); eq(SD.sheetRows('zzz'), []); eq(SD.sheetRows(USDC.toLowerCase()).length, 1, 'search by mint');
        ev('closeSendTokenSheet()'); ev('_sendPickToken')(rows[1].t, rows[1].cid); assert.ok(SD.isPicked(rows[1].t) && !SD.isPicked(rows[0].t)); }
      eq(txt('send-pill-sym'), 'USDC'); eq(txt('send-bal-display'), 'Balance 2.5 USDC'); typeTo(TO); type('1'); await wait(PLAN_WAIT); eq(label(), 'Review');
      assert.ok(/\+0\.002039 SOL rent for the recipient.s token account/.test(txt('send-sol-notes')), txt('send-sol-notes')); eq($$('send-sol-notes').style.display, 'flex'); eq(txt('send-amount-usd'), '≈ $1.00');
      ev('setSendMax()'); eq($$('send-amount').value, '2.5'); await wait(PLAN_WAIT); type('3'); eq(label(), 'Not enough USDC');
      type('1'); await wait(PLAN_WAIT); ev('openSendConfirmSheet()'); eq(txt('csheet-amount'), '1'); eq(txt('csheet-token-sym'), 'USDC'); assert.ok(/rent/.test(txt('csheet-sol-notes')));
      chain.statuses = [{ confirmationStatus: 'confirmed', slot: 9, err: null }]; chain.sent = []; await SD.confirm(); { const t2 = solanaWeb3.Transaction.from(Buffer.from(chain.sent[0].b64, 'base64')); assert.ok(t2.verifySignatures()); eq(t2.instructions[t2.instructions.length - 1].data[9], 6); }
      eq([sso[sso.length - 1].sym, sso[sso.length - 1].amt], ['USDC', '1']);
      // a plan the chain rejects keeps the button disabled with the reason
      chain.simOk = { err: 'AccountNotFound' }; type('0.1'); await wait(PLAN_WAIT); eq(label(), 'Can’t send'); eq($$('send-btn').disabled, true); assert.ok(/no SOL yet/.test(txt('send-status'))); chain.simOk = { err: null, unitsConsumed: 450 };
      // the existing From / To drawers list Solana wallets; recents are a group of the To drawer
      load('scripts/features/solana/sol-wallets.js');
      if (!SOL.ui || !SOL.ui.renderDrawer) load('scripts/features/solana/sol-wallets-ui.js');
      ev('openSendFromWgPicker()'); { const o = drawers[drawers.length - 1]; eq(o.mode, 'single'); eq(o.groups[0].name, 'TxGroup'); assert.ok(o.isKeySel(0, 0)); eq(o.values, false); assert.ok(o.groups[0].keys.every(k => SOL.isAddress(k)), 'addresses only, never keys'); o.onKey(0, 1); await wait(80); eq(txt('send-sel-wallet-addr').slice(0, 6), o.groups[0].keys[1].slice(0, 6)); ev('openSendFromWgPicker()'); drawers[drawers.length - 1].onKey(0, 0); await wait(80); }
      ev('openSendToWgPicker()'); { const o = drawers[drawers.length - 1]; assert.ok(!o.groups[0].keys.includes(FROM), 'the sender is not offered'); const rec = o.groups[o.groups.length - 1]; eq([rec.name, rec.keys], ['Recent', [TO]]); o.onKey(0, 0); eq($$('send-to').value, o.groups[0].keys[0]); eq($$('send-to').className, 'send-input valid'); }
      // QR / Solana Pay fills recipient, token and amount on the same screen
      ev('closeSendModal()'); SD.applyScan({ type: 'address', family: 'svm', address: TO, token: USDC, amount: '0.25' }); await wait(PLAN_WAIT); eq([txt('send-pill-sym'), $$('send-amount').value, $$('send-to').value], ['USDC', '0.25', TO]); eq(label(), 'Review');
      SD.applyScan({ type: 'address', family: 'svm', address: TO, token: randAddr() }); assert.ok(/don.t hold the token/.test(txt('send-status')));
      SD.applyScan({ address: 'bad' }); assert.ok(/not a valid Solana address/.test(toastsS.pop()));
      // ══ P7 Swap, part 1: Solana in the existing Swap page (swap-flow-solana.js: picker, wallet, tokens, balances) ══
      { const EVMW = { connected: true, address: '0xAbC0000000000000000000000000000000000001', pk: '0x' + '11'.repeat(32) };
        global.SW = { network: { id: 'base', name: 'Base', chainId: 8453 }, walletConnected: EVMW.connected, walletAddress: EVMW.address, walletPK: EVMW.pk, fromToken: null, toToken: null };
        global.swUpdateButton = () => {}; global._swUpdateConnectBtn = () => {}; global.swUpdateUI = () => {}; global._swFmtBal = (v, d) => String(parseFloat(Number(v).toFixed(Math.min(d, 8))));
        let swOnAmt = 0; global.swOnAmountChange = () => { swOnAmt++; };
        assert.ok(typeof global.getPickerChains === 'function', 'getPickerChains is loaded');
        if (!SOL.swap) load('scripts/features/solana/sol-swap.js'); // (the engine is loaded before the Swap branch in the app)
        load('scripts/features/swap/swap-flow-solana.js'); const SS = global.SwapSol; assert.ok(SS && SS.active && SS.onChainSet);
        // follow-up: two Solana tokens with the same symbol but another mint are different tokens; EVM pairs keep the symbol comparison
        { const A = { sym: 'USDC', sol: { mint: USDC_MINT, native: false } }, B = { sym: 'USDC', sol: { mint: 'So11111111111111111111111111111111111111112', native: false } }, N = { sym: 'SOL', sol: { native: true, mint: null } };
          assert.ok(!SS.same(A, B), 'same symbol, other mint = other token'); assert.ok(SS.same(A, Object.assign({}, A)) && !SS.same(A, N) && !SS.same(N, null));
          assert.ok(SS.same({ sym: 'ETH' }, { sym: 'ETH' }) && !SS.same({ sym: 'ETH' }, { sym: 'USDC' }), 'EVM pairs: symbol comparison unchanged');
          const sw = f => fs.readFileSync(path.join(root, 'scripts/features/swap/swap-wallet-drawer', f), 'utf8');
          for (const f of ['swap-update-button.js', 'swap-amount-fetch-and-rpc-fallback.js', 'swap-confirm-and-execute.js', 'swap-key-input-init-and-token-box.js']) assert.ok(/SwapSol \? SwapSol\.same\(/.test(sw(f)) && /\.sym === /.test(sw(f)), 'follow-up: ' + f + ' uses same() with the EVM comparison as fallback'); }

        // EVM ids and the flag-off case never take the branch
        assert.ok(!SS.isSol(8453) && !SS.isSol(null) && !SS.isSol(undefined) && SS.isSol(SOL.CHAIN_ID) && !SS.active());
        backing.one_solana_enabled = '0'; global.SW.network = { chainId: SOL.CHAIN_ID }; assert.ok(!SS.active() && !SS.isSol(SOL.CHAIN_ID), 'flag off: no Solana branch'); delete backing.one_solana_enabled; global.SW.network = { id: 'base', name: 'Base', chainId: 8453 };

        // the existing network picker lists Solana (not when the flag is off); the EVM row keeps its exact text
        load('scripts/features/swap/swap-wallet-drawer/swap-chain-picker.js');
        const rowsHtml = () => { ev('renderSwapChainList()'); return $$('sw-chain-list').children.map(c => c._html || ''); };
        { const rows = rowsHtml(), base = rows.filter(r => r.includes('>Base<')), solr = rows.filter(r => r.includes('>Solana<')); // (the selftest registry may hold other stub families too)
          eq([base.length, solr.length], [1, 1]); assert.ok(base[0].includes('Chain ID: 8453 · ETH'), 'EVM row unchanged');
          assert.ok(solr[0].includes(SOL.CHAIN.sub) && !solr[0].includes('Chain ID:'), 'Solana row comes from the family descriptor');
          // flag off at load: no family is registered, so getPickerChains() === getAllChains() and the list has no Solana row (covered by the P1 flag-off test above)
          const keep = ChainFamilies.list; ChainFamilies.list = () => []; assert.ok(!rowsHtml().some(r => r.includes('>Solana<')) && rowsHtml().some(r => r.includes('>Base<')), 'no registered family: EVM rows only'); ChainFamilies.list = keep; }

        // picking Solana parks the EVM wallet and uses a Solana wallet (an address, never a key); leaving restores the EVM wallet exactly
        held = []; chain.lamports[FROM] = 5000000000n; S3.setSelected(g3.id, 0);
        global.SW.network = { id: 'solana', name: 'Solana', chainId: SOL.CHAIN_ID }; SS.onChainSet(); assert.ok(SS.active());
        eq([global.SW.walletConnected, global.SW.walletAddress, global.SW.walletPK], [true, FROM, null]); await wait(120);
        { const t = SS.tokens(); eq(t.map(x => x.sym), ['SOL', 'USDC', 'USDT', 'JUP', 'BONK']); eq(t.slice(0, 2).map(x => [x.isNative, x.decimals]), [[true, 9], [false, 6]]); eq(t[0].balance, 5); eq(t[2].decimals, null, 'decimals stay unknown until the chain says'); eq(t[0].color, '#9945ff,#9945ff');
          global.SW.fromToken = t[0]; global.SW.toToken = t[1]; SS.updateBalances(); eq(txt('sw-from-bal'), '5 SOL'); eq(txt('sw-to-bal'), '0 USDC'); }

        // held SPL tokens show up with their balance, by mint
        held = [acct3(USDC, '2500000', 6)]; chain.mints[USDC] = mintAcct(TOK, 6); await SS.loadBalances(true); await wait(40);
        eq([global.SW.toToken.sym, global.SW.toToken.balance, txt('sw-to-bal')], ['USDC', 2.5, '2.5 USDC']); eq(global.SW.fromToken.balance, 5);

        // a pasted base58 mint is checked on chain; 0x text just filters; rows are picked by mint
        { const M2 = randAddr(); chain.mints[M2] = mintAcct(TOK, 9); let pending = null; const shown = [];
          const ctx = { all: () => SS.tokens(), render: l => shown.push(l.map(x => x.sym)), setPending: t => { pending = t; } };
          SS.filter('0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe', ctx); eq(shown[shown.length - 1], [], '0x text finds nothing on Solana');
          SS.filter('usd', ctx); eq(shown[shown.length - 1], ['USDC', 'USDT']);
          SS.filter(M2, ctx); await wait(80);
          assert.ok(pending && pending.sol.mint === M2 && pending.decimals === 9 && pending.sol.unknown, 'an unknown mint is read from the chain and marked unverified'); assert.ok(/Not on the verified list/.test(txt('sw-contract-name')));
          assert.ok(SS.usePasted(pending, 'to')); eq([global.SW.toToken.sol.mint, SS.tokens().some(x => x.sol.mint === M2)], [M2, true]);
          SS.filter(randAddr(), ctx); await wait(80); eq(pending, null); assert.ok(/not a token on Solana/.test(txt('sw-contract-status')), 'an address that is not a mint is refused');
          // picking the token that is already in the other box swaps the two boxes
          assert.ok(await SS.pick('native', 'to')); eq([global.SW.fromToken.sol.mint, global.SW.toToken.sym], [M2, 'SOL']);
          assert.ok(await SS.pick(USDC, 'from')); eq([global.SW.fromToken.sym, global.SW.fromToken.decimals], ['USDC', 6]); assert.ok(!(await SS.pick('nope', 'from')));
          // Max: SOL keeps the rent minimum and a fee reserve, an SPL token can go to the last unit
          const amt = $$('sw-from-amount'); amt.blur = () => {};
          global.SW.fromToken = SS.tokens()[0]; global.SW.toToken = SS.tokens()[1]; SS.setMax(); eq(amt.value, SOL.formatUnits(5000000000n - BigInt(SOL.RENT_EXEMPT_SYSTEM) - BigInt(3000000), 9)); eq(swOnAmt, 1);
          global.SW.fromToken = SS.tokens()[1]; global.SW.toToken = SS.tokens()[0]; SS.setMax(); eq(amt.value, '2.5'); eq(SS.spendableNum(), 2.5); }

        // a lock disconnects the Solana wallet, an unlock picks it up again; an EVM chain brings the EVM wallet back untouched
        SOL.emit('store:locked'); eq([global.SW.walletConnected, global.SW.walletAddress, global.SW.walletPK], [false, '', null]);
        SOL.emit('store:loaded', { unlocked: true }); eq([global.SW.walletConnected, global.SW.walletAddress], [true, FROM]);
        global.SW.network = { id: 'base', name: 'Base', chainId: 8453 }; SS.onChainSet(); assert.ok(!SS.active());
        eq([global.SW.walletConnected, global.SW.walletAddress, global.SW.walletPK], [EVMW.connected, EVMW.address, EVMW.pk], 'the EVM swap wallet is restored exactly');
        for (const k of ['SW', 'swUpdateButton', '_swUpdateConnectBtn', 'swUpdateUI', '_swFmtBal', 'swOnAmountChange', 'renderSwapChainList', 'openSwapChainPicker', 'closeSwapChainPicker']) delete global[k]; }
      // a lock closes an idle Solana Send
      $$('send-overlay').classList.add('open'); SOL.emit('store:locked'); assert.ok(!$$('send-overlay').classList.contains('open'));
      rpcS.getTokenAccountsByOwner = orig.gta; /* SOL.home.refresh stays stubbed: a delayed refresh outlives this block */ SP.configure({ fetchJson: null, now: null });
      delete global.document; delete global.Image; delete global.saveTxToHistory; delete global._sndSsoOpen; delete global.WDU; delete global.getAllChains; }

    // wiring
    { const rd = f => fs.readFileSync(path.join(root, f), 'utf8'), idx = fs.readFileSync(path.join(root, '..', 'html-src/index.src.html'), 'utf8'), A9 = 'scripts/features/wallet/app-main/';
      eq((idx.match(/send-flow-solana\.js/g) || []).length, 1); assert.ok(idx.indexOf('send-token-sheet.js') < idx.indexOf('send-flow-solana.js'));
      assert.ok(!idx.includes('sol-send.js') && !idx.includes('sol-send-overlays'), 'the separate Solana Send page is gone');
      assert.ok(rd(A9 + 'token-chain-picker-and-send-selected-box-part2.js').includes('SendSol.openModal'), 'Send opens the existing screen');
      const qs = rd('scripts/features/scan/qr-scanner.js'); assert.ok(qs.includes('SendSol.applyScan(res)') && qs.includes("res.family === 'svm'") && !qs.includes('_qrSolSend'));
      assert.ok(rd(A9 + 'tx-history-render.js').includes('1151111081099710') && rd(A9 + 'tx-history-store-and-status.js').includes('solscan.io'), 'history knows the Solana explorer');
      const ss = rd(A9 + 'send-flow-solana.js'); assert.ok(!/keypairFor|revealSecret|revealPhrase|secretKey|parseSecret|derive\.|\.secret\b/.test(ss), 'the Send branch never reads a secret');
      for (const f of ['scripts/features/solana/sol-tx.js', A9 + 'send-flow-solana.js']) assert.ok(!/\b\d+n\b/.test(rd(f)), f + ' uses BigInt(...) not literals (older WebViews)'); }


    // wiring (P7): Solana is one more row of the existing Swap page; every touched swap function takes one early branch
    { const rd = f => fs.readFileSync(path.join(root, f), 'utf8'), idx = fs.readFileSync(path.join(root, '..', 'html-src/index.src.html'), 'utf8'), W = 'scripts/features/swap/swap-wallet-drawer/';
      eq((idx.match(/swap-flow-solana\.js/g) || []).length, 1); assert.ok(idx.indexOf('swap-update-button.js') < idx.indexOf('swap-flow-solana.js') && idx.indexOf('chain-pickers.js') < idx.indexOf('swap-flow-solana.js'));
      assert.ok(rd(W + 'swap-chain-picker.js').includes('getPickerChains()') && rd(W + 'swap-key-input-init-and-token-box.js').includes('getPickerChains()') && rd(W + 'swap-window-exports-and-init.js').includes('getPickerChains()'), 'picker, init and restore read the picker list');
      const branch = { 'swap-get-tokens-and-set-chain.js': ['SwapSol.tokens()', 'SwapSol.onChainSet()'], 'swap-balances.js': ['SwapSol.updateBalances()', 'SwapSol.loadBalances(true)'], 'swap-amount-fetch-and-rpc-fallback.js': ['SwapSol.fetchQuote()', 'SwapSol.setMax()', 'SwapSol.loadBalances(true)'],
        'swap-update-button.js': ['SwapSol.button('], 'swap-state-networks-and-chain-picker-part2.js': ['SwapSol.renderPanel(body)'], 'swap-token-select-and-settings.js': ['SwapSol.filter(', 'SwapSol.usePasted(', 'SwapSol.pick(key'],
        'swap-window-exports-and-init.js': ['SwapSol.spendableNum()', 'SwapSol.onChainSet()'], 'swap-wallet-select-and-connect-button.js': ['SwapSol.active()'], 'swap-state-and-early-restore.js': ['SwapSol.active()'] };
      for (const f of Object.keys(branch)) for (const needle of branch[f]) assert.ok(rd(W + f).includes(needle), f + ' has the Solana branch ' + needle);
      assert.ok(rd(W + 'swap-flip-and-token-picker.js').includes("onclick=\"swSelectToken(\\'' + (t.sol ? '' : t.sym) + '\\''"), 'the EVM row keeps its click handler text');
      const sf = rd('scripts/features/swap/swap-flow-solana.js'); assert.ok(!/keypairFor|revealSecret|revealPhrase|secretKey|parseSecret|derive\.|\.secret\b|innerHTML/.test(sf), 'the Swap branch never reads a secret and writes no HTML'); assert.ok(!/\b\d+n\b/.test(sf), 'BigInt(...) not literals (older WebViews)'); }


    // ══ P4 Swap: Jupiter engine (sol-swap.js, mocked Jupiter + chain, real transactions + real signatures) ══
    { load('scripts/features/solana/sol-swap.js'); const E = SOL.swap; assert.ok(E && E.prepare && E.execute && !E.open);
      const nodeCrypto = require('crypto');
      const edOk = (msg, sig, pub) => nodeCrypto.verify(null, Buffer.from(msg), nodeCrypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(pk(pub).toBytes())]), format: 'der', type: 'spki' }), Buffer.from(sig));
      const JUP = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', V2 = 'https://api.jup.ag/swap/v2', V1 = 'https://lite-api.jup.ag/swap/v1';
      const USDC = SOL.MINTS.usdc, WSOL = SOL.MINTS.wsol, BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
      const OUT_ATA = X.ataAddress(FROM, USDC, TOK), BONK_ATA = X.ataAddress(FROM, BONK, TOK), POOL = randAddr(), MM = randAddr();
      const savedP4 = { gma: rpc.getMultipleAccounts, sim: rpc.simulate, gai: rpc.getAccountInfo, gta: rpc.getTokenAccountsByOwner };
      resetChain(); chain.lamports[FROM] = 5000000000n; chain.mints[USDC] = mintAcct(TOK, 6);
      // a swap transaction shaped like Jupiter's: compute budget, create the output ATA, one router call
      const ixRouter = (keys) => new W3.TransactionInstruction({ programId: pk(JUP), keys, data: Uint8Array.of(229, 23, 203, 151, 122, 227, 173, 42, 1, 2, 3) });
      const swapTx = (o) => { o = o || {};
        const ixs = [W3.ComputeBudgetProgram.setComputeUnitLimit({ units: o.cu || 300000 }), W3.ComputeBudgetProgram.setComputeUnitPrice({ microLamports: o.price != null ? o.price : 10000 }), X.ixCreateAtaIdempotent(FROM, OUT_ATA, FROM, USDC, TOK),
          ixRouter([{ pubkey: pk(FROM), isSigner: true, isWritable: true }, { pubkey: pk(OUT_ATA), isSigner: false, isWritable: true }, { pubkey: pk(POOL), isSigner: false, isWritable: true }].concat(o.keys || []))].concat(o.extra || []);
        const msg = new W3.TransactionMessage({ payerKey: pk(o.payer || FROM), recentBlockhash: chain.bh.blockhash, instructions: ixs }).compileToV0Message();
        return Buffer.from(new W3.VersionedTransaction(msg).serialize()).toString('base64'); };
      // mocked Jupiter
      let J, reqN = 0; const httpLog = [];
      const order = (q, over) => Object.assign({ inputMint: q.get('inputMint'), outputMint: q.get('outputMint'), inAmount: q.get('amount'), outAmount: '150000000', otherAmountThreshold: '149250000', slippageBps: 50, priceImpactPct: '0.0012',
        routePlan: [{ swapInfo: { label: 'Raydium CLMM' } }, { swapInfo: { label: 'Raydium CLMM' } }, { swapInfo: { label: 'Orca' } }, { swapInfo: { label: 'Meteora <b>' } }], router: 'iris', requestId: 'req-' + (++reqN), signatureFeeLamports: 5000, prioritizationFeeLamports: 3000, rentFeeLamports: 2039280, gasless: false }, over || {});
      const resetJ = () => { J = { order: null, tx: () => swapTx(), exec: () => ({ status: 200, json: { status: 'Success', signature: null, totalInputAmount: '1000000000', totalOutputAmount: '150100000' } }), v1q: null, v1s: null }; httpLog.length = 0; };
      resetJ();
      const route = (method, url, body) => {
        if (url.startsWith(V2 + '/order?')) { const q = new URL(url).searchParams; if (J.order) return J.order(q); const o = order(q); if (q.get('taker')) o.transaction = J.tx(q); return { status: 200, json: o }; }
        if (url === V2 + '/execute') return J.exec(body);
        if (url.startsWith(V1 + '/quote?')) { const q = new URL(url).searchParams; if (J.v1q) return J.v1q(q); const o = order(q); delete o.requestId; delete o.router; delete o.priceImpactPct; o.priceImpactPct = '0.002'; return { status: 200, json: o }; }
        if (url === V1 + '/swap') { if (J.v1s) return J.v1s(body); return { status: 200, json: { swapTransaction: J.tx(), lastValidBlockHeight: 10000, prioritizationFeeLamports: 3000 } }; }
        return { status: 404, json: null };
      };
      let sleeps = [];
      E.configure({ http: async (m, u, b) => { httpLog.push({ m, u, b }); return route(m, u, b); }, sleep: async ms => { sleeps.push(ms); }, minGapMs: 0, execPollMs: 0, execAttempts: 3, provider: 'auto', now: null }); E._reset();
      // mocked chain state for the simulation (pre = getMultipleAccounts, post = simulateTransaction accounts)
      let ST, simCalls = [];
      const resetST = () => { ST = { pre: { lam: 5000000000n, tok: {} }, post: { lam: 5000000000n - 1000000000n - 5000n - 3000n - 2039280n, tok: { [OUT_ATA]: { mint: USDC, amount: 150100000n } } }, err: null, units: 120000 }; simCalls = []; };
      const acctAt = (a, ph) => { const s = ST[ph]; if (a === FROM) return { owner: SOL.PROGRAMS.system, lamports: Number(s.lam), data: ['', 'base64'] }; const t = s.tok[a]; if (!t) return null;
        return { owner: TOK, lamports: 2039280, data: { parsed: { type: 'account', info: Object.assign({ owner: t.owner || FROM, mint: t.mint, tokenAmount: { amount: String(t.amount) } }, t.delegate ? { delegate: t.delegate } : {}) } } }; };
      rpc.getMultipleAccounts = async addrs => addrs.map(a => acctAt(a, 'pre'));
      rpc.simulate = async (b64, o) => { simCalls.push({ b64, o }); if (ST.err) return { err: ST.err, accounts: null }; return { err: null, unitsConsumed: ST.units, accounts: o.accounts.map(a => acctAt(a, 'post')) }; };
      resetST();
      const REQ = { inputMint: WSOL, outputMint: USDC, amountRaw: 1000000000n, slippageBps: null };
      const TREQ = Object.assign({}, REQ, { taker: FROM });

      // ── quote: normalised, validated, never trusted ──
      { const q = await E.quote(REQ); eq([q.provider, q.inRaw, q.outRaw, q.minOutRaw, q.slippageBps, q.router], ['v2', 1000000000n, 150000000n, 149250000n, 50, 'iris']); eq(q.impactPct, 0.12, 'priceImpactPct is a ratio -> percent');
        eq(q.routeLabels, ['Raydium CLMM', 'Orca', 'Meteora b'], 'unique, at most 3, cleaned'); eq(q.tx64, null, 'a preview has no transaction');
        const u = new URL(httpLog[0].u); eq([u.searchParams.get('amount'), u.searchParams.get('taker'), u.searchParams.get('slippageBps')], ['1000000000', null, null], 'no taker and Auto slippage in a preview');
        await E.quote(Object.assign({}, REQ, { slippageBps: 100 })); eq(new URL(httpLog[1].u).searchParams.get('slippageBps'), '100');
        await rejects(E.quote(Object.assign({}, REQ, { outputMint: WSOL })), 'pair'); await rejects(E.quote(Object.assign({}, REQ, { amountRaw: 0n })), 'amount'); await rejects(E.quote(Object.assign({}, REQ, { amountRaw: 5 })), 'amount', 'numbers are not amounts');
        await rejects(E.quote(Object.assign({}, REQ, { slippageBps: 10001 })), 'slippage'); await rejects(E.quote(Object.assign({}, REQ, { slippageBps: 1.5 })), 'slippage'); await rejects(E.getOrder(Object.assign({}, REQ, { taker: '0xabc' }), true), 'taker');
        J.order = q2 => ({ status: 200, json: order(q2, { inAmount: '999' }) }); await rejects(E.quote(REQ), 'mismatch', 'a different amount is refused');
        J.order = q2 => ({ status: 200, json: order(q2, { outputMint: BONK }) }); await rejects(E.quote(REQ), 'mismatch', 'a different token is refused');
        J.order = q2 => ({ status: 200, json: order(q2, { otherAmountThreshold: '150000001' }) }); await rejects(E.quote(REQ), 'mismatch', 'minimum above the quote');
        J.order = q2 => ({ status: 200, json: order(q2, { outAmount: '0' }) }); await rejects(E.quote(REQ), 'noroute');
        J.order = q2 => ({ status: 200, json: order(q2, { otherAmountThreshold: undefined, slippageBps: 100 }) }); eq((await E.quote(REQ)).minOutRaw, 148500000n, 'minimum derived from the slippage');
        J.order = q2 => ({ status: 200, json: order(q2, { priceImpactPct: undefined, priceImpact: -2.5 }) }); eq((await E.quote(REQ)).impactPct, 2.5, 'priceImpact is already a percent');
        J.order = () => ({ status: 400, json: { error: 'No routes found' } }); await rejects(E.quote(REQ), 'noroute', 'a 400 is an answer, not a reason to fall back');
        J.order = () => ({ status: 400, json: { error: 'Amount too small' } }); await rejects(E.quote(REQ), 'amount');
        // v2 busy / gone / unreadable -> v1 fallback
        for (const st of [429, 503, 401, 404]) { httpLog.length = 0; J.order = () => ({ status: st, json: null }); const f = await E.quote(REQ); eq(f.provider, 'v1', 'fallback on ' + st); eq(f.router, 'metis'); eq(f.impactPct, 0.2); assert.ok(httpLog[1].u.startsWith(V1 + '/quote?') && /restrictIntermediateTokens=true/.test(httpLog[1].u)); }
        J.order = () => ({ status: 200, json: 'nope' }); eq((await E.quote(REQ)).provider, 'v1', 'unreadable v2 answer falls back');
        J.order = () => { throw new Error('offline'); }; eq((await E.quote(REQ)).provider, 'v1');
        E.configure({ provider: 'v2' }); J.order = () => ({ status: 503, json: null }); const be = await rejects(E.quote(REQ), 'http503'); assert.ok(/busy/.test(E.friendlyError(be)));
        E.configure({ provider: 'v1' }); J.order = () => { throw new Error('v2 must not be called'); }; eq((await E.quote(REQ)).provider, 'v1'); E.configure({ provider: 'auto' });
        J.v1q = () => ({ status: 500, json: null }); J.order = () => ({ status: 503, json: null }); const v1e = await rejects(E.quote(REQ), 'busy'); assert.ok(/busy/.test(v1e.userMessage)); resetJ(); }

      // ── keyless rate limit: calls are spaced; an API key goes to v2 only ──
      { let t = 1000000; E.configure({ now: () => t, minGapMs: 1100 }); E._reset(); sleeps = [];
        await E.quote(REQ); await E.quote(REQ); eq(sleeps, [1100], 'second keyless call waits ~1.1 s');
        backing.one_sol_jup_key = 'abc12345-key'; sleeps = []; await E.quote(REQ); eq(sleeps, [], 'no spacing with a key'); E.configure({ now: null, minGapMs: 0 });
        const seen = []; E.configure({ http: null }); global.fetch = async (url, o) => { seen.push({ url, h: o.headers }); const r = route(o.method, url, o.body ? JSON.parse(o.body) : undefined); return { status: r.status, text: async () => JSON.stringify(r.json) }; };
        await E.quote(REQ); eq(seen[0].h['x-api-key'], 'abc12345-key', 'key sent to v2'); J.order = () => ({ status: 429, json: null }); seen.length = 0; await E.quote(REQ); eq(seen.map(s => !!s.h['x-api-key']), [true, false], 'never to v1');
        backing.one_sol_jup_key = 'bad key!'; seen.length = 0; resetJ(); await E.quote(REQ); eq(seen[0].h['x-api-key'], undefined, 'a malformed key is not sent');
        delete backing.one_sol_jup_key; delete global.fetch; E.configure({ http: async (m, u, b) => { httpLog.push({ m, u, b }); return route(m, u, b); } }); resetJ(); }

      // ── static inspection of the third-party transaction ──
      { const ord = { gasless: false, signatureFeePayer: null }, ins = (b64, o, r) => E.inspect(E.decode(b64), o || ord, r || TREQ);
        const ok = ins(swapTx()); eq([ok.ok, ok.nReq, ok.feePayerIsTaker, ok.prioLamports], [true, 1, true, 3000n]); eq(ok.writable.slice().sort(), [OUT_ATA, POOL].sort(), 'only non-program, non-signer writable accounts are listed');
        eq(ins(swapTx({ cu: 1000000, price: 90000000 })).reason, 'priority fee too high', '0.09 SOL of priority fee'); eq(ins(swapTx({ cu: 1000000, price: 10000000 })).ok, true, '0.01 SOL is the cap');
        eq(ins(swapTx({ extra: [new W3.TransactionInstruction({ programId: pk(randAddr()), keys: [], data: Uint8Array.of(1) })] })).ok, false, 'foreign program');
        assert.ok(/fee payer/.test(ins(swapTx({ payer: MM })).reason), 'someone else pays without gasless');
        { const g = ins(swapTx({ payer: MM }), { gasless: true, signatureFeePayer: MM }); eq([g.ok, g.feePayerIsTaker, g.nReq], [true, false, 2], 'gasless: the named payer may pay'); }
        assert.ok(/not a signer/.test(ins(swapTx(), ord, Object.assign({}, TREQ, { taker: randAddr() })).reason));
        eq(ins(swapTx({ extra: [W3.SystemProgram.transfer({ fromPubkey: pk(FROM), toPubkey: pk(randAddr()), lamports: 1000000000 + 5000001 })] })).reason, 'moves more SOL than the swap amount');
        eq(ins(swapTx({ extra: [W3.SystemProgram.transfer({ fromPubkey: pk(FROM), toPubkey: pk(randAddr()), lamports: 1 })] }), ord, Object.assign({}, TREQ, { inputMint: USDC, outputMint: WSOL })).ok, true, 'a little SOL (wrap rent) is allowed');
        eq(ins(swapTx({ extra: [W3.SystemProgram.createAccount({ fromPubkey: pk(FROM), newAccountPubkey: pk(randAddr()), lamports: 2000000000, space: 165, programId: pk(TOK) })] })).reason, 'moves more SOL than the swap amount', 'CreateAccount lamports count');
        { const base = new W3.Keypair().publicKey; eq(ins(swapTx({ extra: [W3.SystemProgram.createAccountWithSeed({ fromPubkey: pk(FROM), basePubkey: pk(FROM), seed: 'abc', newAccountPubkey: base, lamports: 3000000000, space: 165, programId: pk(TOK) })] })).reason, 'moves more SOL than the swap amount', 'CreateAccountWithSeed lamports count');
          eq(ins(swapTx({ extra: [W3.SystemProgram.createAccountWithSeed({ fromPubkey: pk(FROM), basePubkey: pk(FROM), seed: 'abc', newAccountPubkey: base, lamports: 1002039280, space: 165, programId: pk(TOK) })] })).ok, true, 'wSOL temp account funded with the amount + rent'); }
        eq(ins(swapTx({ extra: [W3.SystemProgram.assign({ accountPubkey: pk(FROM), programId: pk(randAddr()) })] })).reason, 'unexpected system instruction', 'Assign is refused');
        const tokIx = (data, keys) => new W3.TransactionInstruction({ programId: pk(TOK), keys: keys.map(k => ({ pubkey: pk(k), isSigner: k === FROM, isWritable: true })), data: Uint8Array.from(data) });
        eq(ins(swapTx({ extra: [tokIx([9], [OUT_ATA, randAddr(), FROM])] })).reason, 'a token account would be closed to another address');
        eq(ins(swapTx({ extra: [tokIx([9], [OUT_ATA, FROM, FROM])] })).ok, true, 'close back to the wallet');
        eq(ins(swapTx({ extra: [tokIx([18].concat(Array.from(pk(randAddr()).toBytes())), [randAddr(), USDC])] })).reason, 'a token account would be created for another owner', 'InitializeAccount3 owner is checked');
        eq(ins(swapTx({ extra: [tokIx([18].concat(Array.from(pk(FROM).toBytes())), [randAddr(), USDC])] })).ok, true);
        eq(ins(swapTx({ extra: [tokIx([1], [randAddr(), USDC, randAddr(), 'SysvarRent111111111111111111111111111111111'])] })).reason, 'a token account would be created for another owner');
        eq(ins(swapTx({ extra: [tokIx([3, 1, 0, 0, 0, 0, 0, 0, 0], [OUT_ATA, randAddr(), FROM])] })).reason, 'unexpected token instruction', 'a plain token transfer out is refused');
        eq(ins(swapTx({ extra: [tokIx([4, 1, 0, 0, 0, 0, 0, 0, 0], [OUT_ATA, randAddr(), FROM])] })).reason, 'unexpected token instruction', 'Approve is refused');
        eq(ins(swapTx({ extra: [new W3.TransactionInstruction({ programId: pk(SOL.PROGRAMS.ata), keys: [], data: Uint8Array.of(2) })] })).reason, 'unexpected account creation', 'RecoverNested is refused');
        await rejects(Promise.resolve().then(() => E.decode('')), 'badtx'); await rejects(Promise.resolve().then(() => E.decode(Buffer.alloc(1300).toString('base64'))), 'badtx'); await rejects(Promise.resolve().then(() => E.decode('AAAA')), 'badtx'); }

      // ── prepare: order with taker -> decode -> inspect -> simulate + balance diff ──
      { const r = await E.prepare(TREQ); eq([r.order.provider, r.chk.ok, r.sim.newAccounts, r.sim.simOut], ['v2', true, 1, 150100000n]); eq(r.sim.floorRaw, 145500000n, 'floor = quote minus max(slippage, 3%)');
        eq(new URL(httpLog[httpLog.length - 1].u).searchParams.get('taker'), FROM); eq(simCalls[0].o.accounts.slice(0, 2), [FROM, OUT_ATA]); assert.ok(simCalls[0].o.accounts.includes(POOL), 'writable accounts are simulated too');
        eq(simCalls[0].b64, Buffer.from(r.vtx.serialize()).toString('base64'), 'the exact bytes are simulated');
        // the simulation decides
        ST.post.tok[OUT_ATA].amount = 145000000n; await rejects(E.prepare(TREQ), 'lowout', 'less than the floor arrives'); resetST();
        ST.post.lam -= 100000000n; const u1 = await rejects(E.prepare(TREQ), 'unsafe'); assert.ok(/more SOL than the amount/.test(u1.userMessage)); resetST();
        J.tx = () => swapTx({ keys: [{ pubkey: pk(BONK_ATA), isSigner: false, isWritable: true }] }); ST.pre.tok[BONK_ATA] = { mint: BONK, amount: 100n }; ST.post.tok[BONK_ATA] = { mint: BONK, amount: 50n };
        const u2 = await rejects(E.prepare(TREQ), 'unsafe'); assert.ok(/another token/.test(u2.userMessage)); resetST(); resetJ();
        ST.pre.tok[OUT_ATA] = { mint: USDC, amount: 5n }; ST.post.tok[OUT_ATA] = { mint: USDC, amount: 150100005n, delegate: randAddr() }; const u3 = await rejects(E.prepare(TREQ), 'unsafe'); assert.ok(/authority/.test(u3.userMessage)); resetST();
        ST.pre.tok[OUT_ATA] = { mint: USDC, amount: 5n }; ST.post.tok[OUT_ATA] = { mint: USDC, amount: 150100005n }; ST.post.lam += 2039280n; eq((await E.prepare(TREQ)).sim.newAccounts, 0, 'existing ATA: nothing created'); resetST();
        ST.err = { InstructionError: [3, { Custom: 6001 }] }; const se = await rejects(E.prepare(TREQ), 'simerr'); assert.ok(/slippage/.test(se.userMessage)); resetST();
        rpc.simulate = async () => null; await rejects(E.prepare(TREQ), 'simfail'); rpc.simulate = async (b64, o) => { simCalls.push({ b64, o }); return { err: null, accounts: [] }; }; await rejects(E.prepare(TREQ), 'simfail', 'missing account states');
        rpc.simulate = async (b64, o) => { simCalls.push({ b64, o }); if (ST.err) return { err: ST.err, accounts: null }; return { err: null, unitsConsumed: ST.units, accounts: o.accounts.map(a => acctAt(a, 'post')) }; };
        J.tx = () => swapTx({ extra: [new W3.TransactionInstruction({ programId: pk(randAddr()), keys: [], data: Uint8Array.of(1) })] }); const us = await rejects(E.prepare(TREQ), 'unsafe'); assert.ok(/safety check/.test(us.userMessage)); assert.ok(/unexpected program/.test(us.reason)); resetJ();
        J.order = q => ({ status: 200, json: order(q, { transaction: '', errorCode: 2 }) }); const nb = await rejects(E.prepare(TREQ), 'nobuild'); assert.ok(/network fee/.test(nb.userMessage)); resetJ();
        J.order = q => ({ status: 200, json: order(q, { transaction: swapTx(), requestId: undefined }) }); eq((await E.prepare(TREQ)).order.provider, 'v1', 'a v2 build without requestId falls back'); resetJ();
        // USDC -> SOL: SOL (lamports + wSOL) must arrive
        const R2 = { inputMint: USDC, outputMint: WSOL, amountRaw: 150000000n, slippageBps: 50, taker: FROM };
        ST.pre.tok[OUT_ATA] = { mint: USDC, amount: 150000000n }; ST.post = { lam: 5000000000n + 990000000n, tok: { [OUT_ATA]: { mint: USDC, amount: 0n } } }; J.order = q => { const o = order(q, { outAmount: '1000000000', otherAmountThreshold: '995000000' }); o.transaction = swapTx(); return { status: 200, json: o }; };
        eq((await E.prepare(R2)).sim.simOut, 990000000n, 'SOL out = lamports + wSOL delta (above the 0.97 SOL floor)');
        ST.post.lam = 5000000000n + 900000000n; await rejects(E.prepare(R2), 'lowout', 'below the 3% floor');
        ST.post.lam = 5000000000n + 990000000n; ST.post.tok[OUT_ATA] = { mint: USDC, amount: 0n }; ST.pre.tok[OUT_ATA] = { mint: USDC, amount: 150000001n };
        await rejects(E.prepare(R2), 'unsafe', 'more of the input token than the amount'); resetST(); resetJ(); }

      // ── execute: v2 (/execute), signing with the real key from the encrypted store ──
      { let r = await E.prepare(TREQ); const stages = []; let execBody = null; J.exec = b => { execBody = b; return { status: 200, json: { status: 'Success', signature: 'x', totalInputAmount: '1000000000', totalOutputAmount: '150100000' } }; };
        const res = await E.execute(r, s => stages.push(s)); eq([res.status, res.inRaw, res.outRaw], ['confirmed', 1000000000n, 150100000n]); eq(stages, ['signing', 'sending']); eq(execBody.requestId, r.order.requestId);
        const signed = W3.VersionedTransaction.deserialize(Buffer.from(execBody.signedTransaction, 'base64')); assert.ok(edOk(signed.message.serialize(), signed.signatures[0], FROM), 'real ed25519 signature by the wallet');
        eq(res.signature, SOL.b58.encode(signed.signatures[0]), 'a bad signature in the reply is ignored');
        eq(Buffer.from(signed.message.serialize()).equals(Buffer.from(r.vtx.message.serialize())), true, 'the signed message is the inspected one');
        // gasless (someone else pays): only the wallet's own signature slot is filled, no own fee signature
        J.tx = () => swapTx({ payer: MM }); J.order = q => { const o = order(q, { gasless: true, signatureFeePayer: MM }); if (q.get('taker')) o.transaction = J.tx(); return { status: 200, json: o }; }; ST.post.lam = ST.pre.lam - 1000000000n - 2039280n;
        r = await E.prepare(TREQ); J.exec = b => { execBody = b; return { status: 200, json: { status: 'Success', signature: 'x' } }; }; const g = await E.execute(r); eq([g.status, g.signature], ['confirmed', null]);
        { const s2 = W3.VersionedTransaction.deserialize(Buffer.from(execBody.signedTransaction, 'base64')); eq(s2.signatures[0].every(b => b === 0), true, 'payer slot untouched'); assert.ok(edOk(s2.message.serialize(), s2.signatures[1], FROM)); }
        resetJ(); resetST();
        // refused before landing / failed on chain / unknown
        r = await E.prepare(TREQ); J.exec = () => ({ status: 400, json: { status: 'Failed', code: -2004, error: 'raw <b>text</b>' } }); const ns = await E.execute(r); eq([ns.status, ns.signature], ['notsent', null]); assert.ok(/price moved/.test(ns.message));
        r = await E.prepare(TREQ); J.exec = () => ({ status: 422, json: { code: -1 } }); eq((await E.execute(r)).message, 'The quote expired before it was sent.');
        r = await E.prepare(TREQ); J.exec = () => ({ status: 200, json: { status: 'Failed', code: -1005 } }); chain.statuses = [{ confirmationStatus: 'confirmed', slot: 8, err: { InstructionError: [3, { Custom: 6001 }] } }]; const fl = await E.execute(r); eq(fl.status, 'failed', 'it landed with an error'); assert.ok(/slippage/.test(E.simError(fl.err)));
        r = await E.prepare(TREQ); chain.statuses = [{ confirmationStatus: 'finalized', slot: 9, err: null }]; eq((await E.execute(r)).status, 'confirmed', '"Failed" reply but the chain says it landed');
        r = await E.prepare(TREQ); chain.statuses = []; eq((await E.execute(r)).status, 'notsent');
        r = await E.prepare(TREQ); let n5 = 0; J.exec = () => { n5++; return { status: 503, json: null }; }; const un = await E.execute(r); eq([un.status, n5, un.network], ['unknown', 3, true]); assert.ok(/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(un.signature), 'unknown keeps the own signature for Solscan');
        // stale, locked, tampered after review
        let t = 0; E.configure({ now: () => t }); r = await E.prepare(TREQ); t = 20001; await rejects(E.execute(r), 'stale'); eq(E.age(r), 20001); eq(E.MAX_AGE_MS(), 20000); E.configure({ now: null });
        r = await E.prepare(TREQ); { const kf = S3.keypairFor; S3.keypairFor = () => null; const le = await rejects(E.execute(r), 'locked'); S3.keypairFor = kf; assert.ok(/locked/.test(E.friendlyError(le))); }
        r = await E.prepare(TREQ); r.vtx = E.decode(swapTx({ extra: [W3.SystemProgram.transfer({ fromPubkey: pk(FROM), toPubkey: pk(randAddr()), lamports: 5000000000 })] })); let ex = 0; J.exec = () => { ex++; return { status: 200, json: { status: 'Success' } }; };
        await rejects(E.execute(r), 'unsafe'); eq(ex, 0, 'a swapped-out transaction is re-inspected and never sent'); resetJ(); }

      // ── execute: v1 (our own broadcast + confirm loop) ──
      { const r = await (async () => { J.order = () => ({ status: 503, json: null }); return E.prepare(TREQ); })(); eq(r.order.provider, 'v1'); eq(r.order.sigFeeLamports, 5000n);
        const swapBody = httpLog.filter(h => h.u === V1 + '/swap').pop().b; eq([swapBody.userPublicKey, swapBody.wrapAndUnwrapSol, swapBody.quoteResponse.inAmount], [FROM, true, '1000000000']);
        chain.sent = []; chain.statuses = [null, { confirmationStatus: 'confirmed', slot: 77, err: null }]; const res = await E.execute(r); eq([res.status, res.slot], ['confirmed', 77]);
        const sent = W3.VersionedTransaction.deserialize(Buffer.from(chain.sent[0].b64, 'base64')); assert.ok(edOk(sent.message.serialize(), sent.signatures[0], FROM)); eq(res.signature, SOL.b58.encode(sent.signatures[0])); eq(chain.sent[0].o.skipPreflight, false);
        resetJ(); }

      // ── mint info for tokens the wallet does not hold ──
      { const M = randAddr(); chain.mints[M] = mintAcct(T22, 5, ['permanentDelegate', 'transferFeeConfig']); const mi = await E.mintInfo(M); eq([mi.decimals, mi.program, mi.warnings.length], [5, T22, 2]);
        chain.mints[M] = mintAcct(TOK, 9); eq((await E.mintInfo(M)).decimals, 5, 'cached per session'); E._reset(); eq((await E.mintInfo(M)).decimals, 9);
        const M2 = randAddr(); chain.mints[M2] = mintAcct(T22, 6, ['transferHook']); await rejects(E.mintInfo(M2), 'mint'); chain.mints[M2] = mintAcct(T22, 6, ['nonTransferable']); await rejects(E.mintInfo(M2), 'mint');
        await rejects(E.mintInfo(randAddr()), 'mint', 'not an account'); await rejects(E.mintInfo('0xabc'), 'mint'); chain.mints[M2] = mintAcct(randAddr(), 6); await rejects(E.mintInfo(M2), 'mint', 'not a token program'); }

      // ══ P8 Swap, part 2: quote, review and execute on the EXISTING Swap page (swap-flow-solana-trade.js; mini DOM, mocked Jupiter + chain) ══
      { const htmlSets4 = [], reg = {}, SP = SOL.prices;
        class N4 { constructor(tag) { this.tag = tag; this.className = ''; this.children = []; this.parentNode = null; this.dataset = {}; this.style = {}; this._text = ''; this.id = ''; this.value = ''; this.disabled = false; this.attrs = {}; }
          get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
          set textContent(v) { this._text = String(v); this.children.forEach(c => { c.parentNode = null; }); this.children = []; }
          get innerHTML() { return ''; } set innerHTML(v) { if (String(v) !== '') htmlSets4.push(String(v)); this.children = []; this._text = ''; }
          get firstChild() { return this.children[0] || null; }
          appendChild(c) { if (c.parentNode) c.remove(); c.parentNode = this; this.children.push(c); return c; }
          remove() { if (this.parentNode) { const a = this.parentNode.children; a.splice(a.indexOf(this), 1); this.parentNode = null; } }
          removeChild(c) { c.remove(); return c; } blur() {}
          setAttribute(k, v) { this.attrs[k] = v; } removeAttribute(k) { delete this.attrs[k]; delete this[k]; }
          get href() { return this.attrs.href; } set href(v) { this.attrs.href = v; }
          get classList() { const s = this; const set = () => new Set(s.className.split(/\s+/).filter(Boolean)); return { add(c) { const x = set(); x.add(c); s.className = [...x].join(' '); }, remove(c) { const x = set(); x.delete(c); s.className = [...x].join(' '); }, contains(c) { return set().has(c); } }; } }
        global.Image = class extends N4 { constructor() { super('img'); } };
        global.document = { getElementById: id => reg[id] || (reg[id] = Object.assign(new N4('div'), { id })), createElement: t => new N4(t), createTextNode: t => Object.assign(new N4('#text'), { _text: String(t) }), addEventListener() {}, readyState: 'complete' };
        const $$ = id => document.getElementById(id), txt = id => $$(id).textContent, wait = ms => new Promise(r => setTimeout(r, ms)), modal = () => $$('sw-confirm-modal'), isOpen = () => modal().classList.contains('open');
        const toasts4 = []; global.showToast = m => { toasts4.push(String(m)); }; global.haptic = () => {};
        const hist = [], sso = []; global.saveTxToHistory = e => { hist.push(e); }; global._ssoOpen = o => { sso.push(o); };

        // the page functions this branch talks to (stand-ins that behave like the real ones for what is tested)
        const EVM_NET = { id: 'base', name: 'Base', chainId: 8453 }, SOL_NET = { id: 'solana', name: 'Solana', chainId: SOL.CHAIN_ID };
        const EVMA = '0xAbC0000000000000000000000000000000000001';
        global.SW = { network: EVM_NET, walletConnected: true, walletAddress: EVMA, walletPK: '0x' + '11'.repeat(32), slippage: 0.5, fromToken: null, toToken: null, quotes: [], fromAmount: '' };
        let btn = null, dbt = null; const pages = [], saves = [], rendered = [];
        load('scripts/features/swap/swap-flow-solana-trade.js'); const SS = global.SwapSol; assert.ok(SS.review && SS.confirm && SS.fetchQuote && SS.button && SS.openToken && SS.fromHome && SS.onSlippage && SS.closeBlocked && SS.onSheetClosed);
        SS.ui.refreshMs = 600000; // the 15 s price refresh never fires inside this test
        global.swUpdateButton = () => { btn = null; SS.button({ dim: label => { btn = { label, active: false }; }, active: (label, icon, fn) => { btn = { label, active: true, fn }; } }); };
        global.swHandleAction = () => SS.review();
        global.swOnAmountChange = () => { SW.fromAmount = $$('sw-from-amount').value; global.swUpdateButton(); clearTimeout(dbt); dbt = setTimeout(() => { if (SS.active()) SS.fetchQuote(); }, 5); };
        global._swSetToAmount = (v, u) => { $$('sw-to-amount').textContent = v; if (u !== undefined) $$('sw-to-usd').textContent = u; };
        global.swFormatAmount = v => String(v); global.swRenderDexComparison = () => { rendered.push(SW.quotes.map(q => [q.dex, q.output, q.impact])); };
        global._swResetAmount = () => { $$('sw-from-amount').value = ''; SW.fromAmount = ''; };
        global.swUpdateUI = () => {}; global._swUpdateConnectBtn = () => {}; global._swFmtBal = (v, d) => String(parseFloat(Number(v).toFixed(Math.min(d, 8))));
        global.switchPage = p => { pages.push(p); };
        global.setSwapChain = (ch, save) => { SW.network = { id: ch.id || String(ch.chainId), name: ch.name, chainId: ch.chainId }; saves.push(save); SS.onChainSet(); };
        global.swOpenConfirm = () => { modal().classList.add('open'); };
        global.swCloseConfirm = () => { if (SS.active() && SS.closeBlocked()) return; modal().classList.remove('open'); if (SS.active()) SS.onSheetClosed(); }; // (what swap-confirm-and-execute.js does)

        let held = []; rpc.getTokenAccountsByOwner = async (o, p) => (p === TOK ? held : []);
        const acct4 = (mint, amount, decimals) => ({ account: { owner: TOK, data: { parsed: { info: { mint, state: 'initialized', tokenAmount: { amount, decimals } } } } } });
        SP.configure({ now: null, fetchJson: async url => (url.startsWith('https://lite-api.jup.ag/') ? { [WSOL]: { usdPrice: 150, priceChange24h: 1 }, [USDC]: { usdPrice: 1, priceChange24h: 0 } } : []) }); SP._reset(); delete backing.one_sol_prices_v1;
        resetJ(); resetST(); chain.lamports[FROM] = 5000000000n; S3.setSelected(g3.id, 0);
        const QW = 60, orders = () => httpLog.filter(h => h.u.startsWith(V2 + '/order')), lastParams = () => new URL(orders()[orders().length - 1].u).searchParams, T = SS.trade();
        const amt = $$('sw-from-amount'); const quoteIt = async () => { amt.value = '1'; swOnAmountChange(); await wait(QW); };

        // EVM ids and the flag-off case never take a Solana branch; nothing is fetched for an EVM chain
        eq(SS.active(), false); T.sending = true; eq(SS.closeBlocked(), false, 'EVM: the Confirm sheet is never held back'); T.sending = false;
        httpLog.length = 0; await SS.fetchQuote(); eq(httpLog.length, 0, 'no quote request on an EVM chain');
        backing.one_solana_enabled = '0'; SW.network = SOL_NET; T.sending = true; eq(SS.closeBlocked(), false, 'flag off: no Solana branch'); T.sending = false; eq(SS.fromHome(), false); eq(await SS.openToken('native'), false); SW.network = EVM_NET; delete backing.one_solana_enabled;

        // Home Swap button: only on the Solana pill, and the Swap chain is switched for this visit only (not saved)
        { const ia = SOL.home.isActive; SOL.home.isActive = () => false; eq(SS.fromHome(), false); eq(pages.length, 0, 'EVM Home: the normal Swap page opens');
          SOL.home.isActive = () => true; eq(SS.fromHome(), true); eq(pages, ['swap']); assert.ok(SS.active()); eq(saves[saves.length - 1], false, 'runtime only: the saved Swap network stays'); SOL.home.isActive = ia; }
        await wait(120); { const tk = SS.tokens(); SW.fromToken = tk[0]; SW.toToken = tk[1]; } swUpdateButton(); eq([btn.label, btn.active], ['Enter Amount', false]);

        // amount -> quote becomes one row of the Live Router list and fills the receive box
        httpLog.length = 0; amt.value = '1'; swOnAmountChange(); eq(btn.label, 'Finding route…'); await wait(QW);
        eq([btn.label, btn.active], ['SWAP NOW', true]); eq(txt('sw-to-amount'), '150'); assert.ok(/≈ \$150\.00/.test(txt('sw-to-usd')));
        eq(SW.quotes.length, 1); eq([SW.quotes[0].dex, SW.quotes[0].apiSource, SW.quotes[0].output, SW.quotes[0].impact], ['Jupiter', 'jupiter', 150, -0.12]); assert.ok(/^≈ 0\.0000\d+ SOL$/.test(SW.quotes[0].gasFee), SW.quotes[0].gasFee);
        eq([$$('sw-dex-compare').style.display, txt('sw-badge-text'), $$('sw-quote-loading').style.display], ['block', 'LIVE · Jupiter', 'none']); assert.ok(rendered.length >= 1);
        eq(orders().length, 1, 'one preview request'); eq(new URL(orders()[0].u).searchParams.get('taker'), null, 'a preview has no taker');
        // slippage from the existing settings sheet replaces Auto and re-quotes
        SW.slippage = 1; SS.onSlippage(); await wait(QW); eq(lastParams().get('slippageBps'), '100'); SW.slippage = 3; SS.onSlippage(); await wait(QW); eq(lastParams().get('slippageBps'), '300'); SW.slippage = 0.5; SS.onSlippage(); await wait(QW); eq(lastParams().get('slippageBps'), '50');
        T.slipUser = false; // (a fresh page is on Auto again)
        // validation, Max, price impact, quote errors
        amt.value = '0.0000000001'; swOnAmountChange(); eq(btn.label, 'Too many decimals');
        SS.setMax(); eq(SOL.parseUnits(amt.value, 9), 5000000000n - 890880n - 3000000n, 'Max keeps rent + 0.003 SOL'); await wait(QW); eq(btn.active, true);
        J.order = q => ({ status: 200, json: order(q, { priceImpactPct: '0.3' }) }); await quoteIt(); eq([btn.label, btn.active], ['Price impact too high', false]); eq(SW.quotes[0].impact, -30);
        J.order = q => ({ status: 200, json: order(q, { priceImpactPct: '0.06' }) }); await quoteIt(); eq([btn.label, btn.active], ['SWAP NOW', true]); assert.ok(/price impact is high/.test(txt('sw-sol-notes'))); eq($$('sw-sol-notes').style.display, 'flex');
        J.order = () => ({ status: 400, json: { error: 'no route' } }); await quoteIt(); eq(btn.label, 'Can’t swap'); assert.ok(/No route/.test(txt('sw-error-box'))); eq([$$('sw-error-box').style.display, $$('sw-dex-compare').style.display], ['block', 'none']); resetJ();
        J.order = () => ({ status: 503, json: null }); await quoteIt(); assert.ok(/backup swap service/.test(txt('sw-sol-notes'))); resetJ();

        // review -> the existing Confirm swap sheet, built from the checked and simulated transaction
        await quoteIt(); eq(btn.active, true); await SS.review(); assert.ok(isOpen(), 'the existing Confirm swap sheet opens');
        eq([txt('sw-conf-from-amt'), txt('sw-conf-from-sym'), txt('sw-conf-to-amt'), txt('sw-conf-to-sym')], ['1', 'SOL', '150', 'USDC']); assert.ok(/≈ \$150\.00/.test(txt('sw-conf-from-usd')));
        eq([txt('sw-conf-rate'), txt('sw-conf-slip'), txt('sw-conf-min'), txt('sw-conf-gas'), txt('sw-conf-impact')], ['1 SOL = 150 USDC', 'auto 0.5%', '149.25 USDC', '≈ 0.000008 SOL', '-0.120%']);
        { const d = txt('sw-conf-dex-label'); assert.ok(/Best price · Jupiter · Raydium CLMM, Orca, Meteora b/.test(d), d); }
        assert.ok(/opens 1 token account/.test(txt('sw-conf-sol-notes')) && /Checked before signing/.test(txt('sw-conf-sol-notes'))); eq([$$('sw-conf-sol-status').style.display, txt('sw-conf-execute-btn')], ['none', 'Confirm swap']);
        // confirmed: the existing success overlay with Solscan, a History entry, the page is emptied
        const execBefore = httpLog.filter(h => h.u === V2 + '/execute').length; await SS.confirm();
        eq(sso.length, 1); eq([sso[0].failed, sso[0].fromSym, sso[0].toSym, sso[0].fromAmt, sso[0].toAmt, sso[0].explorerBase, sso[0].chainName, sso[0].dex], [false, 'SOL', 'USDC', '1', '150.1', 'https://solscan.io/tx/', 'Solana', 'Jupiter'], 'actual amounts from /execute');
        assert.ok(/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(sso[0].hash)); eq([hist[0].type, hist[0].chainId, hist[0].wallet, hist[0].fromToken, hist[0].toToken, hist[0].failed, hist[0].hash], ['swap', SOL.CHAIN_ID, FROM, 'SOL', 'USDC', false, sso[0].hash]);
        eq(httpLog.filter(h => h.u === V2 + '/execute').length, execBefore + 1); assert.ok(!isOpen()); eq([amt.value, txt('sw-to-amount'), $$('sw-dex-compare').style.display], ['', '—', 'none']);
        // refused before landing: nothing swapped, the sheet says so, Close returns to the page
        await quoteIt(); await SS.review(); J.exec = () => ({ status: 400, json: { status: 'Failed', code: -2003 } });
        await SS.confirm(); assert.ok(/quote expired/.test(txt('sw-conf-sol-status')) && /Nothing was swapped/.test(txt('sw-conf-sol-status'))); eq(txt('sw-conf-execute-btn'), 'Close'); assert.ok(isOpen()); await SS.confirm(); assert.ok(!isOpen()); resetJ();
        // on-chain failure
        await wait(QW); await SS.review(); J.exec = () => ({ status: 200, json: { status: 'Failed', code: -1005 } }); chain.statuses = [{ confirmationStatus: 'confirmed', slot: 3, err: { InstructionError: [3, { Custom: 6001 }] } }];
        await SS.confirm(); eq(sso[1].failed, true); assert.ok(/slippage/.test(sso[1].failMsg)); eq(hist[1].failed, true); assert.ok(!isOpen()); resetJ();
        // unknown: Solscan link in the sheet; closing never sends a second swap
        await quoteIt(); await SS.review(); let ex = 0; J.exec = () => { ex++; return { status: 503, json: null }; };
        await SS.confirm(); assert.ok(/Check Solscan/.test(txt('sw-conf-sol-status'))); assert.ok($$('sw-conf-sol-link').href.startsWith('https://solscan.io/tx/')); eq([$$('sw-conf-sol-link').style.display, txt('sw-conf-execute-btn')], ['block', 'Close']); const ex1 = ex;
        swCloseConfirm(); assert.ok(!isOpen()); eq([ex, amt.value, T.unknown], [ex1, '', false]); resetJ();
        // the sheet cannot be closed while the swap is being sent
        await quoteIt(); await SS.review(); T.sending = true; swCloseConfirm(); assert.ok(isOpen(), 'held open while sending'); T.sending = false; swCloseConfirm(); assert.ok(!isOpen());
        // a stale review is re-priced and shown again before anything is signed
        { let t = 0; E.configure({ now: () => t }); await quoteIt(); await SS.review(); t = 25000; let ex2 = 0; J.exec = () => { ex2++; return { status: 200, json: { status: 'Success' } }; };
          await SS.confirm(); eq(ex2, 0); assert.ok(/price was updated/.test(txt('sw-conf-sol-status'))); eq(txt('sw-conf-execute-btn'), 'Confirm swap'); await SS.confirm(); eq(ex2, 1); E.configure({ now: null }); resetJ(); }
        // a transaction that fails the check never reaches the sheet
        await quoteIt(); J.tx = () => swapTx({ extra: [W3.SystemProgram.transfer({ fromPubkey: pk(FROM), toPubkey: pk(randAddr()), lamports: 4000000000 })] });
        await SS.review(); assert.ok(!isOpen()); assert.ok(/safety check/.test(txt('sw-error-box'))); resetJ(); await wait(QW);
        // locked wallet at confirm: error, sheet stays; a changed wallet is refused
        await SS.review(); { const kf = S3.keypairFor; S3.keypairFor = () => null; await SS.confirm(); S3.keypairFor = kf; } assert.ok(/locked/i.test(txt('sw-conf-sol-status'))); assert.ok(isOpen()); eq(txt('sw-conf-execute-btn'), 'Close'); swCloseConfirm(); await wait(QW);
        await SS.review(); { const st = SS.state(), f0 = st.from; st.from = randAddr(); await SS.confirm(); st.from = f0; } assert.ok(/wallet changed/.test(txt('sw-conf-sol-status'))); swCloseConfirm(); await wait(QW);
        // a lock empties the sheet and the review
        await SS.review(); assert.ok(isOpen()); SOL.emit('store:locked'); assert.ok(!isOpen()); eq(T.ready, null); SOL.emit('store:loaded', { unlocked: true }); await wait(QW);

        // other pairs: pay USDC / receive SOL (SOL is quoted as wSOL); receive tokens known by mint only (decimals from the chain, unverified warning)
        held = [acct4(USDC, '2500000', 6)]; await SS.loadBalances(true); await wait(QW);
        assert.ok(await SS.pick(USDC, 'from')); assert.ok(await SS.pick('native', 'to')); amt.value = '2.5'; httpLog.length = 0; swOnAmountChange(); await wait(QW);
        { const u = lastParams(); eq([u.get('inputMint'), u.get('outputMint'), u.get('amount')], [USDC, WSOL, '2500000']); }
        { const M = randAddr(), JM = SOL.tokens.DEFAULTS.filter(d => d.symbol === 'JUP')[0].mint; chain.mints[M] = mintAcct(TOK, 4); chain.mints[JM] = mintAcct(TOK, 6); let pending = null;
          SS.filter(M, { all: () => SS.tokens(), render() {}, setPending: t => { pending = t; } }); await wait(80); assert.ok(pending && pending.sol.unknown); assert.ok(SS.usePasted(pending, 'to')); eq(SW.toToken.decimals, 4);
          swOnAmountChange(); await wait(QW); assert.ok(/verified list/.test(txt('sw-sol-notes')), 'unverified token warning on the page');
          SW.toToken = SS.tokens().filter(x => x.sol.mint === JM)[0]; eq(SW.toToken.decimals, null); swOnAmountChange(); await wait(QW); eq([SW.toToken.decimals, lastParams().get('outputMint'), btn.active], [6, JM, true]); }

        // leaving Solana clears the Solana side of the page; the Home token card opens the same page with the token in the Pay box
        SW.network = EVM_NET; SS.onChainSet(); assert.ok(!SS.active()); eq([T.quote, T.ready, $$('sw-sol-notes').style.display], [null, null, 'none']);
        { const ia = SOL.home.isActive; SOL.home.isActive = () => true; pages.length = 0; eq(await SS.openToken(USDC), true); eq(pages, ['swap']); assert.ok(SS.active()); eq([SW.fromToken.sym, SW.fromToken.balance], ['USDC', 2.5]); SOL.home.isActive = ia; }

        assert.deepStrictEqual(htmlSets4, [], 'the Swap branch never sets innerHTML');
        SS.reset(); clearTimeout(dbt); SW.network = EVM_NET; SS.onChainSet();
        SP.configure({ fetchJson: null, now: null });
        for (const k of ['SW', 'swUpdateButton', 'swHandleAction', 'swOnAmountChange', '_swSetToAmount', 'swFormatAmount', 'swRenderDexComparison', '_swResetAmount', 'swUpdateUI', '_swUpdateConnectBtn', '_swFmtBal', 'switchPage', 'setSwapChain', 'swOpenConfirm', 'swCloseConfirm', 'showToast', 'haptic', 'document', 'Image', 'saveTxToHistory', '_ssoOpen']) delete global[k]; }

      // wiring + source rules (P8: Swap runs on the existing page; the separate Solana Swap screens are gone)
      { const rd = f => fs.readFileSync(path.join(root, f), 'utf8'), H = f => fs.readFileSync(path.join(root, '..', 'html-src', f), 'utf8'), idx = H('index.src.html'), home = H('partials/page-home.html'), W = 'scripts/features/swap/swap-wallet-drawer/';
        for (const re of [/sol-swap\.js/g, /swap-flow-solana-trade\.js/g, /styles\/features\/swap\/swap-solana\.css/g]) eq((idx.match(re) || []).length, 1, String(re));
        assert.ok(!idx.includes('sol-swap-ui') && !idx.includes('sol-swap-overlays'), 'the separate Solana Swap page is gone');
        assert.ok(!fs.existsSync(path.join(root, 'scripts/features/solana/sol-swap-ui.js')) && !fs.existsSync(path.join(root, '..', 'html-src/partials/solana/sol-swap-overlays.html')));
        assert.ok(idx.indexOf('sol-tx.js') < idx.indexOf('sol-swap.js') && idx.indexOf('sol-swap.js') < idx.indexOf('sol-family.js'));
        assert.ok(idx.indexOf('swap-flow-solana.js') < idx.indexOf('swap-flow-solana-trade.js'), 'the trading half extends SwapSol');
        eq((home.match(/SwapSol\.fromHome\(\)\)\)switchPage\('swap'\)/g) || []).length, 2, 'Home Swap (click + touch) asks the Solana branch first'); assert.ok(!home.includes('SOL.swap.fromHome'));
        eq((home.match(/BridgeSol\.fromHome\(\)\)\)switchPage\('bridge'\)/g) || []).length, 2, 'Home Bridge (click + touch) asks the Bridge branch first (P10)');
        assert.ok(SOL.family, 'family registered'); assert.ok(!('notYet' in SOL.home), 'P15: the PR #12 "not available for Solana yet" guard is gone');
        assert.ok(/opts\.explorerBase/.test(rd('scripts/features/swap/swap-success-overlay.js')), 'the success overlay honours explorerBase');
        // every existing swap function takes one early branch; Expert mode never skips the sheet on Solana; a held-open sheet while sending
        const ce = rd(W + 'swap-confirm-and-execute.js');
        for (const n of ['SwapSol.review()', 'SwapSol.confirm()', 'SwapSol.closeBlocked()', 'SwapSol.onSheetClosed()']) assert.ok(ce.includes(n), 'swap-confirm-and-execute.js has ' + n);
        assert.ok(ce.indexOf('SwapSol.review()') < ce.indexOf('if (SW.expertMode)'), 'Solana goes through the sheet before Expert mode can skip it');
        assert.ok(rd('scripts/features/swap/swap-confirm-sheet.js').includes('SwapSol.closeBlocked()'), 'the sheet animation wrapper honours the held-open rule');
        eq((rd(W + 'swap-token-select-and-settings.js').match(/SwapSol\.onSlippage\(\)/g) || []).length, 2, 'both slippage inputs tell the Solana branch');
        assert.ok(rd('scripts/features/solana/sol-home.js').includes('SwapSol.openToken'), 'a Solana Home card opens the Swap page');
        { const h = rd('scripts/features/solana/sol-home.js'); assert.ok(/card\._lpAt && Date\.now\(\) - card\._lpAt < 900/.test(h) && !/card\._lp\b/.test(h), 'a long press blocks only the click that follows it, never a later tap'); }
        // the router row: on Solana a tap on the single Jupiter row never runs the EVM route picker
        { const src = rd('scripts/features/swap/swap-wallet-drawer/swap-dex-comparison-and-info.js'), a = src.indexOf('function swSelectDex(idx)'), fn = src.slice(a, src.indexOf('\n}', a) + 2);
          const run = active => { const sw = { quotes: [{ dex: 'Jupiter', output: 1, txData: null }], _manualDexName: 'untouched' }; let threw = false;
            try { new Function('SW', 'window', 'SwapSol', fn + '\nswSelectDex(0);')(sw, { SwapSol: { active: () => active } }, { active: () => active }); } catch (e) { threw = true; }
            return [sw._manualDexName, threw]; };
          eq(run(true), ['untouched', false], 'Solana: nothing happens'); eq(run(false)[0], null, 'EVM: the row is picked as before'); }
        // markup: every id the trade file writes to exists in the page or the sheet partial
        const tr = rd('scripts/features/swap/swap-flow-solana-trade.js'), parts = H('partials/page-swap.html') + H('partials/sw-confirm-modal.html');
        for (const m of tr.matchAll(/\$\('([a-z0-9-]+)'\)/g)) assert.ok(parts.includes('id="' + m[1] + '"'), 'markup has #' + m[1]);
        assert.ok(!/keypairFor|revealSecret|revealPhrase|secretKey|parseSecret|derive\.|\.secret\b|innerHTML/.test(tr), 'the swap branch never reads a secret or writes HTML'); assert.ok(!/\b\d+n\b/.test(tr), 'BigInt(...) not literals (older WebViews)');
        const eng = rd('scripts/features/solana/sol-swap.js'); eq((eng.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n').match(/keypairFor\(/g) || []).length, 1, 'one key access, inside execute()'); assert.ok(/var kp = SOL\.store\.keypairFor\(req\.taker\)/.test(eng)); assert.ok(!/innerHTML|document\.|revealSecret|revealPhrase/.test(eng));
        assert.ok(!/\b\d+n\b/.test(eng), 'sol-swap.js uses BigInt(...) not literals (older WebViews)'); }

      rpc.getMultipleAccounts = savedP4.gma; rpc.simulate = savedP4.sim; rpc.getAccountInfo = savedP4.gai; rpc.getTokenAccountsByOwner = savedP4.gta; E.configure({ http: null, sleep: null, now: null, minGapMs: 1100, execPollMs: 2500, execAttempts: 8 }); E._reset(); }


    // ══ P5 Bridge: LI.FI engine (sol-bridge.js, mocked LI.FI + chain, real transactions + real signatures) ══
    { load('scripts/features/solana/sol-bridge.js'); const B = SOL.bridge; assert.ok(B && B.prepare && B.execute && B.status && !B.open);
      const nodeCrypto = require('crypto');
      const edOk = (msg, sig, pub) => nodeCrypto.verify(null, Buffer.from(msg), nodeCrypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(pk(pub).toBytes())]), format: 'der', type: 'spki' }), Buffer.from(sig));
      const USDC = SOL.MINTS.usdc, WSOL = SOL.MINTS.wsol, MAYAN_P = B.MAYAN_PROGRAMS[0], MAYAN_SWIFT = 'BLZRi6frs4X4DNLw56V4EXai1b6QVESN1BhHBTYM9VcY';
      const LF = 'https://li.quest/v1', SYS = '11111111111111111111111111111111', SOLID = 1151111081099710;
      const DEST = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', EVM_USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
      const WSOL_ATA = X.ataAddress(FROM, WSOL, TOK), USDC_ATA = X.ataAddress(FROM, USDC, TOK), ESCROW = randAddr(), STATE = randAddr(), VAULT = randAddr();
      const saved5 = { gma: rpc.getMultipleAccounts, sim: rpc.simulate, gta: rpc.getTokenAccountsByOwner };
      resetChain(); chain.lamports[FROM] = 5000000000n;
      const EPH = new W3.Keypair();

      // static data: every shipped address is a valid checksum / public key
      for (const c of B.CHAINS) for (const t of c.tokens) if (!t.native) eq(ethers.getAddress(t.address), t.address, c.name + ' ' + t.symbol + ' checksum');
      for (const a of B.MAYAN_PROGRAMS) eq(new W3.PublicKey(a).toBase58(), a); eq(B.ALLOWED_PROGRAMS.includes(MAYAN_P) && B.ALLOWED_PROGRAMS.includes(SOL.PROGRAMS.system), true);
      eq(B.chainById(8453).name, 'Base'); eq(B.chainById(999), null);
      // receiving address: checksum rules
      eq(B.evmAddress(DEST), DEST); eq(B.evmAddress(DEST.toLowerCase()), DEST, 'lowercase is accepted and checksummed'); eq(B.evmAddress('  ' + DEST + ' '), DEST);
      eq(B.evmAddress(DEST.replace('Ae', 'aE')), null, 'a wrong mixed-case checksum is refused'); eq(B.evmAddress('0x' + '0'.repeat(40)), null, 'zero address'); eq(B.evmAddress(DEST.slice(0, 40)), null); eq(B.evmAddress(FROM), null, 'a Solana address'); eq(B.evmAddress(5), null);

      // a bridge transaction shaped like Mayan via LI.FI: compute budget, wrap SOL into the wallet's own wSOL account, one Mayan call
      const ixMayan = (keys, pid) => new W3.TransactionInstruction({ programId: pk(pid || MAYAN_SWIFT), keys, data: Uint8Array.of(9, 8, 7, 6, 5, 4, 3, 2, 1) });
      const syncNative = a => new W3.TransactionInstruction({ programId: pk(TOK), keys: [{ pubkey: pk(a), isSigner: false, isWritable: true }], data: Uint8Array.of(17) });
      const bTx = (o) => { o = o || {};
        const mk = [{ pubkey: pk(FROM), isSigner: true, isWritable: true }, { pubkey: pk(ESCROW), isSigner: false, isWritable: true }, { pubkey: pk(WSOL_ATA), isSigner: false, isWritable: true }];
        if (o.eph) mk.push({ pubkey: EPH.publicKey, isSigner: true, isWritable: true });
        const ixs = [W3.ComputeBudgetProgram.setComputeUnitLimit({ units: o.cu || 300000 }), W3.ComputeBudgetProgram.setComputeUnitPrice({ microLamports: o.price != null ? o.price : 10000 }), X.ixCreateAtaIdempotent(FROM, WSOL_ATA, FROM, WSOL, TOK),
          W3.SystemProgram.transfer({ fromPubkey: pk(FROM), toPubkey: pk(o.to || WSOL_ATA), lamports: o.lam != null ? o.lam : 1000000000 }), syncNative(WSOL_ATA), ixMayan(mk, o.pid)].concat(o.extra || []);
        const msg = new W3.TransactionMessage({ payerKey: pk(o.payer || FROM), recentBlockhash: chain.bh.blockhash, instructions: ixs }).compileToV0Message();
        const v = new W3.VersionedTransaction(msg); if (o.eph && o.presign !== false) v.sign([EPH]);
        return Buffer.from(v.serialize()).toString('base64'); };
      // mocked LI.FI
      let L, n5 = 0; const log5 = [];
      const lifi = (q, over) => { const nat = q.get('fromToken') === SYS; return Object.assign({ id: 'route-' + (++n5), type: 'lifi', tool: 'mayanSwift', toolDetails: { key: 'mayanSwift', name: 'Mayan <b>Swift' },
        action: { fromChainId: SOLID, toChainId: Number(q.get('toChain')), fromToken: { address: q.get('fromToken'), symbol: nat ? 'SOL' : 'USDC', decimals: nat ? 9 : 6, chainId: SOLID }, toToken: { address: q.get('toToken'), symbol: 'USDC', name: 'USD <i>Coin', decimals: 6, chainId: Number(q.get('toChain')) }, fromAmount: q.get('fromAmount'), slippage: 0.005, fromAddress: q.get('fromAddress'), toAddress: q.get('toAddress') },
        estimate: { fromAmount: q.get('fromAmount'), toAmount: '149000000', toAmountMin: '148000000', executionDuration: 90, feeCosts: [{ amountUSD: '0.50' }, { amountUSD: '0.25' }], gasCosts: [{ amountUSD: '0.01' }], fromAmountUSD: '150.00', toAmountUSD: '149.00' },
        includedSteps: [{ toolDetails: { name: 'Mayan Swift' } }, { toolDetails: { name: 'Jupiter' } }, { toolDetails: { name: 'Mayan Swift' } }], transactionRequest: { data: L.tx(q) } }, over); };
      const resetL = () => { L = { quote: null, tx: () => bTx(), status: null, token: null }; log5.length = 0; };
      resetL();
      const route5 = (m, u) => { log5.push(u);
        if (u.startsWith(LF + '/quote?')) { const q = new URL(u).searchParams; if (L.quote) return L.quote(q); return { status: 200, json: lifi(q) }; }
        if (u.startsWith(LF + '/status?')) { if (L.status) return L.status(new URL(u).searchParams); return { status: 200, json: { status: 'PENDING' } }; }
        if (u.startsWith(LF + '/token?')) { if (L.token) return L.token(new URL(u).searchParams); const q = new URL(u).searchParams; return { status: 200, json: { address: q.get('token'), chainId: Number(q.get('chain')), symbol: 'WEIRD<b>', name: 'Weird', decimals: 8 } }; }
        return { status: 404, json: null }; };
      B.configure({ http: async (m, u) => route5(m, u), sleep: async () => {}, minGapMs: 0, now: null }); B._reset();
      // mocked chain for the simulation
      let ST, simCalls = [];
      const resetST = () => { ST = { pre: { lam: 5000000000n, tok: {} }, post: { lam: 5000000000n - 1000000000n - 5000n - 3000n - 2039280n - 200000n, tok: { [WSOL_ATA]: { mint: WSOL, amount: 0n } } }, err: null }; ST.pre.tok[WSOL_ATA] = { mint: WSOL, amount: 0n }; simCalls = []; };
      const acctAt = (a, ph) => { const s = ST[ph]; if (a === FROM) return { owner: SOL.PROGRAMS.system, lamports: Number(s.lam), data: ['', 'base64'] }; const t = s.tok[a]; if (!t) return null;
        return { owner: TOK, lamports: 2039280, data: { parsed: { type: 'account', info: Object.assign({ owner: t.owner || FROM, mint: t.mint, tokenAmount: { amount: String(t.amount) } }, t.delegate ? { delegate: t.delegate } : {}) } } }; };
      rpc.getMultipleAccounts = async addrs => addrs.map(a => acctAt(a, 'pre'));
      rpc.simulate = async (b64, o) => { simCalls.push({ b64, o }); if (ST.err) return { err: ST.err, accounts: null }; return { err: null, unitsConsumed: 200000, accounts: o.accounts.map(a => acctAt(a, 'post')) }; };
      resetST();
      const REQ = { fromToken: 'native', amountRaw: 1000000000n, toChainId: 8453, toToken: EVM_USDC, toAddress: DEST, taker: FROM, slippageBps: null, toDecimalsHint: 6 };
      const NEED = (o) => Object.assign({}, REQ, o);

      // ── quote ──
      { const q = await B.quote(REQ); eq([q.provider, q.tool, q.inRaw, q.outRaw, q.minOutRaw, q.toDecimals, q.toSymbol, q.executionSec, q.toChainId], ['lifi', 'mayanSwift', 1000000000n, 149000000n, 148000000n, 6, 'USDC', 90, 8453]);
        eq([q.feeUsd, q.gasUsd, q.inUsd, q.outUsd, q.slippage], [0.75, 0.01, 150, 149, 0.005]); eq(q.toolName, 'Mayan bSwift', 'markup characters from the network are stripped'); eq(q.steps, ['Mayan Swift', 'Jupiter'], 'unique, at most 3'); eq(q.toName, 'USD iCoin'); eq(q.tx64, null, 'a preview does not carry the transaction');
        const u = new URL(log5[0]); eq([u.searchParams.get('fromChain'), u.searchParams.get('toChain'), u.searchParams.get('fromToken'), u.searchParams.get('toToken'), u.searchParams.get('fromAmount'), u.searchParams.get('fromAddress'), u.searchParams.get('toAddress'), u.searchParams.get('slippage'), u.searchParams.get('denyBridges')],
          [String(SOLID), '8453', SYS, EVM_USDC, '1000000000', FROM, DEST, null, null]); eq(u.searchParams.get('integrator'), 'OneWallet');
      }
      { resetL(); L.quote = q => ({ status: 200, json: lifi(q, { action: { fromChainId: SOLID, toChainId: 1, fromToken: { address: SYS, decimals: 9 }, toToken: { address: '0x0000000000000000000000000000000000000000', symbol: 'ETH', decimals: 18 }, fromAmount: q.get('fromAmount'), fromAddress: q.get('fromAddress'), toAddress: q.get('toAddress') } }) });
        const q = await B.quote(NEED({ slippageBps: 100, toToken: 'native', toChainId: 1, toDecimalsHint: 18 })); eq([q.toSymbol, q.toDecimals], ['ETH', 18]); const u = new URL(log5[0]); eq([u.searchParams.get('slippage'), u.searchParams.get('toToken')], ['0.01', '0x0000000000000000000000000000000000000000']); resetL(); }
      { const bad = async (over, code, msg) => { resetL(); L.quote = q => ({ status: 200, json: lifi(q, over(q)) }); return rejects(B.quote(REQ), code, msg); };
        await bad(q => ({ action: Object.assign(lifi(q).action, { toAddress: '0x' + 'ab'.repeat(20) }) }), 'mismatch', 'the money must go to the confirmed address');
        await bad(q => ({ action: Object.assign(lifi(q).action, { toAddress: undefined }) }), 'mismatch', 'a missing destination is refused');
        await bad(q => ({ action: Object.assign(lifi(q).action, { fromAmount: '999' }) }), 'mismatch'); await bad(q => ({ action: Object.assign(lifi(q).action, { toChainId: 1 }) }), 'mismatch');
        await bad(q => ({ action: Object.assign(lifi(q).action, { fromAddress: randAddr() }) }), 'mismatch'); await bad(q => ({ action: Object.assign(lifi(q).action, { toToken: { address: '0x' + '11'.repeat(20), decimals: 6, symbol: 'X' } }) }), 'mismatch');
        await bad(q => ({ action: Object.assign(lifi(q).action, { fromToken: { address: USDC, decimals: 6 } }) }), 'mismatch');
        await bad(q => ({ estimate: Object.assign(lifi(q).estimate, { toAmountMin: '149000001' }) }), 'mismatch'); await bad(q => ({ estimate: Object.assign(lifi(q).estimate, { toAmount: '0' }) }), 'noroute');
        await bad(q => ({ action: Object.assign(lifi(q).action, { toToken: Object.assign({}, lifi(q).action.toToken, { decimals: 18 }) }) }), 'mismatch', 'decimals differ from the expected token');
        await bad(q => ({ transactionRequest: { data: 'not base64 !!' } }), 'badreply'); await bad(q => ({ transactionRequest: null }), 'badreply'); await bad(q => ({ transactionRequest: { data: 'A'.repeat(2000) } }), 'badreply');
        resetL(); L.quote = () => ({ status: 200, json: 'nope' }); await rejects(B.quote(REQ), 'badreply'); resetL(); }
      { const errs = [[404, { message: 'No available quotes for the requested transfer' }, 'noroute'], [429, null, 'busy'], [500, null, 'busy'], [400, { message: 'Amount is too low' }, 'amount'], [400, { message: 'weird' }, 'rejected']];
        for (const [st, j, code] of errs) { resetL(); L.quote = () => ({ status: st, json: j }); await rejects(B.quote(REQ), code, st + ' ' + code); }
        resetL(); L.quote = () => { throw new Error('offline'); }; await rejects(B.quote(REQ), 'network'); resetL();
        for (const [o, code] of [[{ fromToken: '0xabc' }, 'pair'], [{ amountRaw: 0n }, 'amount'], [{ amountRaw: 5 }, 'amount'], [{ toAddress: FROM }, 'dest'], [{ toAddress: '' }, 'dest'], [{ toToken: 'USDC' }, 'pair'], [{ slippageBps: 9999 }, 'slippage'], [{ taker: '0xabc' }, 'taker'], [{ toChainId: SOLID }, 'pair']]) await rejects(B.quote(NEED(o)), code, JSON.stringify(Object.keys(o))); }

      // ── static inspection of the third-party transaction ──
      { const ins = (b64, r) => B.inspect(B.decode(b64), r || REQ), ok = ins(bTx());
        eq([ok.ok, ok.nReq, ok.prioLamports, ok.usesLookupTables], [true, 1, 3000n, false]); assert.ok(ok.writable.includes(ESCROW) && !ok.writable.includes(MAYAN_SWIFT), 'only non-program, non-signer writable accounts are listed');
        eq(ins(bTx({ cu: 1000000, price: 90000000 })).reason, 'priority fee too high');
        assert.ok(/unexpected program/.test(ins(bTx({ pid: randAddr() })).reason), 'a program that is not on the list');
        assert.ok(/fee payer/.test(ins(bTx({ payer: ESCROW })).reason) || /not a signer/.test(ins(bTx({ payer: ESCROW })).reason), 'someone else pays');
        assert.ok(/signature is missing/.test(ins(bTx({ eph: true, presign: false })).reason), 'an extra signer that did not sign');
        { const e = ins(bTx({ eph: true })); eq([e.ok, e.nReq], [true, 2], 'an extra signer that already signed is fine'); }
        assert.ok(/not yours/.test(ins(bTx({ to: VAULT })).reason), 'SOL into an account that is not the wallet\'s'); eq(ins(bTx({ to: VAULT, lam: 1000000 })).ok, true, 'a tip of 0.001 SOL is allowed'); eq(ins(bTx({ to: VAULT, lam: 1000001 })).ok, false);
        eq(ins(bTx({ lam: 1000000000 }), NEED({ amountRaw: 100000000n })).ok, false, 'the transfer is larger than the amount + 0.015 SOL');
        eq(ins(bTx({ lam: 1000000000 }), NEED({ fromToken: USDC, amountRaw: 1000000n })).ok, false, 'an SPL bridge may not move SOL besides fees and deposits');
        const tokIx = d => new W3.TransactionInstruction({ programId: pk(TOK), keys: [{ pubkey: pk(USDC_ATA), isSigner: false, isWritable: true }, { pubkey: pk(VAULT), isSigner: false, isWritable: true }, { pubkey: pk(FROM), isSigner: true, isWritable: false }], data: d });
        assert.ok(/unexpected token instruction/.test(ins(bTx({ extra: [tokIx(Uint8Array.of(3, 1, 0, 0, 0, 0, 0, 0, 0))] })).reason), 'a top-level token transfer'); eq(ins(bTx({ extra: [tokIx(Uint8Array.of(4, 1, 0, 0, 0, 0, 0, 0, 0))] })).ok, false, 'approve');
        assert.ok(/another address/.test(ins(bTx({ extra: [new W3.TransactionInstruction({ programId: pk(TOK), keys: [{ pubkey: pk(WSOL_ATA), isSigner: false, isWritable: true }, { pubkey: pk(VAULT), isSigner: false, isWritable: true }, { pubkey: pk(FROM), isSigner: true, isWritable: false }], data: Uint8Array.of(9) })] })).reason), 'closing a token account to someone else');
        { const initTo = (owner) => new W3.TransactionInstruction({ programId: pk(TOK), keys: [{ pubkey: pk(WSOL_ATA), isSigner: false, isWritable: true }, { pubkey: pk(WSOL), isSigner: false, isWritable: false }], data: Buffer.concat([Buffer.from([18]), Buffer.from(pk(owner).toBytes())]) });
          eq(ins(bTx({ extra: [initTo(FROM)] })).ok, true, 'a token account for the wallet itself'); assert.ok(/another owner/.test(ins(bTx({ extra: [initTo(ESCROW)] })).reason)); }
        // creating accounts: a token account may hold amount + rent, anything else at most 0.01 SOL
        { const cre = (lam, owner) => W3.SystemProgram.createAccount({ fromPubkey: pk(FROM), newAccountPubkey: new W3.Keypair().publicKey, lamports: lam, space: 165, programId: pk(owner) });
          const build = (lam, owner) => { const ix = cre(lam, owner), kp = new W3.Keypair(); ix.keys[1].pubkey = kp.publicKey; const msg = new W3.TransactionMessage({ payerKey: pk(FROM), recentBlockhash: chain.bh.blockhash, instructions: [ix, ixMayan([{ pubkey: pk(FROM), isSigner: true, isWritable: true }])] }).compileToV0Message(); const v = new W3.VersionedTransaction(msg); v.sign([kp]); return Buffer.from(v.serialize()).toString('base64'); };
          eq(ins(build(9000000, MAYAN_P), REQ).ok, true, 'a 0.009 SOL state account'); assert.ok(/too much SOL/.test(ins(build(10000001, MAYAN_P), REQ).reason)); eq(ins(build(1002000000, TOK), REQ).ok, true, 'wrapped SOL account: amount + rent');
          assert.ok(/too much SOL/.test(ins(build(1003000000, TOK), REQ).reason)); }
      }

      // ── prepare: fresh transaction, checked and simulated ──
      { resetST(); const r = await B.prepare(REQ); eq([r.quote.tool, r.sim.newAccounts, r.sim.solDelta === ST.post.lam - ST.pre.lam], ['mayanSwift', 0, true]); eq(r.sim.extraLamports, 1000000000n + 5000n + 3000n + 2039280n + 200000n - 1000000000n, 'what the bridge costs besides the amount'); eq(simCalls[0].o.accounts[0], FROM);
        eq(r.quote.denied, []); assert.ok(r.quote.tx64 && r.vtx && r.chk.ok && r.createdAt);
        // unsafe outcomes
        const unsafe = async (mut, re) => { resetST(); mut(); const e = await rejects(B.prepare(REQ), 'unsafe'); assert.ok(re.test(e.userMessage), e.userMessage); resetST(); };
        await unsafe(() => { ST.post.lam -= 20000000n; }, /more SOL than the amount and fees/);
        L.tx = () => bTx({ extra: [ixMayan([{ pubkey: pk(USDC_ATA), isSigner: false, isWritable: true }])] }); await unsafe(() => { ST.post.tok[USDC_ATA] = { mint: USDC, amount: 0n }; ST.pre.tok[USDC_ATA] = { mint: USDC, amount: 5000000n }; }, /another token/); resetL();
        ST.err = { InstructionError: [4, { Custom: 1 }] }; await rejects(B.prepare(REQ), 'simerr'); resetST();
        const savedSim = rpc.simulate; rpc.simulate = async () => null; await rejects(B.prepare(REQ), 'simfail'); rpc.simulate = savedSim; }
      { // SPL input: the token may drop by the amount, not more; SOL only pays fees
        const SREQ = NEED({ fromToken: USDC, amountRaw: 5000000n }); const spl = { pre: { lam: 5000000000n, tok: { [USDC_ATA]: { mint: USDC, amount: 9000000n }, [WSOL_ATA]: { mint: WSOL, amount: 0n } } } };
        const setSpl = (dTok, dLam) => { ST = { pre: spl.pre, post: { lam: spl.pre.lam - dLam, tok: { [USDC_ATA]: { mint: USDC, amount: 9000000n - dTok }, [WSOL_ATA]: { mint: WSOL, amount: 0n } } }, err: null }; };
        L.tx = () => bTx({ lam: 1000 }); setSpl(5000000n, 12000n); const r = await B.prepare(SREQ); eq(r.sim.spentRaw, 5000000n); eq(r.sim.extraLamports, 12000n);
        setSpl(5000001n, 12000n); await rejects(B.prepare(SREQ), 'unsafe'); setSpl(5000000n, 40000000n); await rejects(B.prepare(SREQ), 'unsafe', 'too much SOL for fees');
        ST = { pre: spl.pre, post: { lam: spl.pre.lam - 12000n, tok: { [USDC_ATA]: { mint: USDC, amount: 4000000n, delegate: randAddr() }, [WSOL_ATA]: { mint: WSOL, amount: 0n } } }, err: null }; await rejects(B.prepare(SREQ), 'unsafe', 'a delegate appeared'); resetL(); resetST(); }

      // ── a route that cannot be checked is skipped (denyBridges) ──
      { resetL(); resetST(); L.quote = q => { const deny = (q.get('denyBridges') || '').split(','); if (!deny.includes('shadyBridge')) return { status: 200, json: lifi(q, { tool: 'shadyBridge', transactionRequest: { data: bTx({ pid: randAddr() }) } }) }; return { status: 200, json: lifi(q) }; };
        const r = await B.prepare(REQ); eq([r.quote.tool, r.quote.denied], ['mayanSwift', ['shadyBridge']]); eq(new URL(log5[log5.length - 1]).searchParams.get('denyBridges'), 'shadyBridge');
        resetL(); L.quote = q => ({ status: 200, json: lifi(q, { tool: 'tool' + log5.length, transactionRequest: { data: bTx({ pid: randAddr() }) } }) }); const e = await rejects(B.prepare(REQ), 'unsafe'); assert.ok(/No route passed/.test(e.userMessage) && /unexpected program/.test(e.reason)); eq(log5.length, 4, 'one try + 3 skips, then it stops');
        resetL(); L.quote = q => ({ status: 200, json: lifi(q, { tool: 'bad1', transactionRequest: { data: bTx({ pid: randAddr() }) } }) }); await rejects(B.quote(REQ), 'unsafe', 'a preview is checked too'); resetL(); resetST(); }

      // ── execute: real signature, extra signer preserved, nothing sent when stale / locked / tampered ──
      { resetL(); resetST(); L.tx = () => bTx({ eph: true }); let r = await B.prepare(REQ); chain.sent = []; chain.statuses = [{ confirmationStatus: 'confirmed', slot: 55, err: null }]; const stages = [];
        const res = await B.execute(r, s => stages.push(s)); eq([res.status, res.slot], ['confirmed', 55]); eq(stages.slice(0, 2), ['signing', 'sending']);
        const sent = W3.VersionedTransaction.deserialize(Buffer.from(chain.sent[0].b64, 'base64')); assert.ok(edOk(sent.message.serialize(), sent.signatures[0], FROM), 'real ed25519 signature by the wallet'); assert.ok(edOk(sent.message.serialize(), sent.signatures[1], EPH.publicKey.toBase58()), 'the extra signer’s signature is kept');
        eq(res.signature, SOL.b58.encode(sent.signatures[0])); eq(chain.sent[0].o.skipPreflight, false); eq(Buffer.from(sent.message.serialize()).equals(Buffer.from(r.vtx.message.serialize())), true, 'the signed message is the inspected one');
        resetL(); resetST(); r = await B.prepare(REQ); chain.sent = []; chain.statuses = [{ confirmationStatus: 'confirmed', slot: 9, err: { InstructionError: [5, { Custom: 6001 }] } }]; eq((await B.execute(r)).status, 'failed', 'landed with an error');
                let t = 0; B.configure({ now: () => t }); r = await B.prepare(REQ); t = 20001; chain.sent = []; await rejects(B.execute(r), 'stale'); eq([chain.sent.length, B.age(r), B.MAX_AGE_MS()], [0, 20001, 20000]); B.configure({ now: null });
        r = await B.prepare(REQ); { const kf = S3.keypairFor; S3.keypairFor = () => null; const le = await rejects(B.execute(r), 'locked'); S3.keypairFor = kf; assert.ok(/locked/.test(B.friendlyError(le))); }
        r = await B.prepare(REQ); r.vtx = B.decode(bTx({ to: VAULT, lam: 4000000000 })); chain.sent = []; await rejects(B.execute(r), 'unsafe'); eq(chain.sent.length, 0, 'a swapped-out transaction is re-inspected and never sent'); resetL(); resetST(); }

      // ── progress ──
      { const SIG = SOL.b58.encode(new Uint8Array(64).fill(7)), HASH = '0x' + 'ab'.repeat(32); resetL();
        const stat = j => { L.status = () => ({ status: 200, json: j }); return B.status(SIG, { tool: 'mayanSwift', toChainId: 8453 }); };
        eq((await stat({ status: 'PENDING' })).state, 'pending'); eq(new URL(log5[log5.length - 1]).searchParams.get('bridge'), 'mayanSwift');
        { const d = await stat({ status: 'DONE', substatus: 'COMPLETED', receiving: { txHash: HASH, amount: '148500000' }, lifiExplorerLink: 'https://scan.li.fi/tx/' + SIG }); eq([d.state, d.recvHash, d.recvRaw, d.scanUrl], ['done', HASH, 148500000n, 'https://scan.li.fi/tx/' + SIG]); }
        eq((await stat({ status: 'DONE', substatus: 'PARTIAL' })).state, 'partial'); eq((await stat({ status: 'DONE', substatus: 'REFUNDED' })).state, 'refunded'); eq((await stat({ status: 'FAILED' })).state, 'failed'); eq((await stat({ status: 'NOT_FOUND' })).state, 'notfound'); eq((await stat({ status: 'INVALID' })).state, 'notfound');
        { const d = await stat({ status: 'DONE', substatus: 'COMPLETED', receiving: { txHash: 'javascript:alert(1)' }, lifiExplorerLink: 'https://evil.example/x' }); eq([d.recvHash, d.scanUrl], [null, null], 'links and hashes from the network are validated'); }
        L.status = () => ({ status: 404, json: null }); eq((await B.status(SIG, {})).state, 'notfound'); L.status = () => ({ status: 429, json: null }); await rejects(B.status(SIG, {}), 'busy'); await rejects(B.status('abc', {}), 'badsig'); resetL(); }
      // pasted destination token: facts come from LI.FI
      { const A2 = '0x' + '12'.repeat(20); const ti = await B.tokenInfo(137, A2); eq([ti.symbol, ti.decimals, ti.chainId, ti.address], ['WEIRDb', 8, 137, ethers.getAddress(A2)]);
        L.token = q => ({ status: 200, json: { address: '0x' + '34'.repeat(20), chainId: Number(q.get('chain')), decimals: 6, symbol: 'X' } }); await rejects(B.tokenInfo(137, A2), 'mint', 'a different token comes back'); L.token = () => ({ status: 404, json: null }); await rejects(B.tokenInfo(137, A2), 'mint');
        await rejects(B.tokenInfo(137, 'nope'), 'mint'); await rejects(B.tokenInfo(5, A2), 'pair'); resetL(); }
      // optional API key
      { backing.one_sol_lifi_key = 'abc12345-key'; const seen = []; B.configure({ http: null }); global.fetch = async (url, o) => { seen.push(o.headers); const r = route5(o.method, url); return { status: r.status, text: async () => JSON.stringify(r.json) }; };
        await B.quote(REQ); eq(seen[0]['x-lifi-api-key'], 'abc12345-key'); backing.one_sol_lifi_key = 'bad key!'; await B.quote(REQ); eq(seen[1]['x-lifi-api-key'], undefined, 'a malformed key is not sent');
        delete backing.one_sol_lifi_key; delete global.fetch; B.configure({ http: async (m, u) => route5(m, u) }); resetL(); }
      // the engine keeps to its rules
      { const src = fs.readFileSync(path.join(root, 'scripts/features/solana/sol-bridge.js'), 'utf8'), code = src.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
        eq((code.match(/keypairFor\(/g) || []).length, 1, 'one place reads a secret'); assert.ok(!/innerHTML|document\.|revealSecret|revealPhrase|secretKey|parseSecret/.test(code)); assert.ok(!/\b\d+n\b/.test(src), 'BigInt(...) only, no n literals');
        assert.ok(!/[Aa]pi[_-]?[Kk]ey\s*[:=]\s*['"][A-Za-z0-9-]{16,}/.test(src), 'no key in the source'); }

      // (the old Solana-only Bridge screens are gone: the existing Bridge page is tested in the P9 / P10 blocks below)

      rpc.getMultipleAccounts = saved5.gma; rpc.simulate = saved5.sim; rpc.getTokenAccountsByOwner = saved5.gta; B.configure({ http: null, sleep: null, now: null, minGapMs: 700 }); B._reset(); }

    for (const k of Object.keys(saved)) rpc[k] = saved[k]; X.configure({ sleep: null, pollMs: 1500, timeoutMs: 90000 });
    { const txSrc = fs.readFileSync(path.join(root, 'scripts/features/solana/sol-tx.js'), 'utf8');
      assert.ok(/keypairFor\(plan\.from\)/.test(txSrc) && !/revealSecret|revealPhrase|\.secret\b|secretKey|parseSecret/.test(txSrc), 'sol-tx reads a key only through keypairFor, inside send()');
      assert.ok(!/innerHTML|document\./.test(txSrc), 'sol-tx never touches the DOM'); }
    OneCrypto.setSecret('one:master:test-A'); }

  // ══ P9 Bridge, part 1: Solana as the SOURCE chain on the existing Bridge page (bridge-flow-solana.js; stubs for the page) ══
  {
    const mk = () => { const o = { style: {}, children: [], className: '', value: '', _text: '', dataset: {}, disabled: false,
      get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }, set textContent(v) { this._text = String(v); this.children = []; },
      appendChild(c) { this.children.push(c); return c; }, addEventListener() {}, remove() {}, dispatchEvent() {} }; return o; };
    const reg = {}; global.document = { getElementById: id => reg[id] || (reg[id] = mk()), createElement: () => mk(), addEventListener() {}, readyState: 'complete' };
    const EVMA = '0xAbC0000000000000000000000000000000000001', EVMK = '0x' + '11'.repeat(32), toasts = []; let calls = [];
    global.showToast = m => { toasts.push(String(m)); }; global.haptic = () => {};
    global.br = { fromChain: { id: 8453, name: 'Base', emoji: '🔵' }, toChain: { id: 1, name: 'Ethereum' }, pickerTarget: 'from', senderAddr: EVMA, senderKey: EVMK, recipientAddr: '', allTokens: { from: [], to: [] }, routes: [], slippageAuto: true, slippage: 0.5 };
    for (const n of ['brUpdateSenderRow', 'brUpdateTokenBtn', 'brSetChainBtnIcon', 'brResetRoutes', 'brUpdateExecBtn', 'brCloseChainPicker', 'brUpdateRecipientDisplay', 'brUpdateSliderUI', 'brFetchRoutes', 'brOnAmountChange', 'brCloseTokenPicker'])
      global[n] = (...a) => { calls.push(n); };
    global._formatCurrencyDisplay = v => '$' + Number(v).toFixed(2); global.loadWalletGroups = () => [];
    if (!SOL.bridge) load('scripts/features/solana/sol-bridge.js');
    delete global.BridgeSol; load('scripts/features/bridge/bridge-flow-solana.js'); load('scripts/features/bridge/bridge-flow-solana-dest.js'); const BS = global.BridgeSol; assert.ok(BS && BS.active && BS.onPick && BS.list && BS.execute && BS.review);

    // EVM ids and the flag-off case never take a Solana branch
    assert.ok(!BS.isSol(8453) && !BS.isSol(null) && !BS.isSol(undefined) && BS.isSol(SOL.CHAIN_ID) && !BS.active(), 'EVM From chain: no Solana branch');
    backing.one_solana_enabled = '0'; global.br.fromChain = { id: SOL.CHAIN_ID, name: 'Solana' }; assert.ok(!BS.active() && !BS.isSol(SOL.CHAIN_ID), 'flag off: no Solana branch');
    eq(BS.list('from', [{ id: 1 }]), [{ id: 1 }], 'flag off: the From list is the EVM list'); delete backing.one_solana_enabled; global.br.fromChain = { id: 8453, name: 'Base', emoji: '🔵' };

    // the From picker lists Solana once (after the popular chains); the To picker and the EVM rows are unchanged
    { const base = [{ id: 8453, name: 'Base' }, { id: 1, name: 'Ethereum' }, { id: 324, name: 'zkSync' }, { id: 100, name: 'Gnosis' }];
      const from = BS.list('from', base), to = BS.list('to', base);
      eq(from.filter(c => c.id === SOL.CHAIN_ID).length, 1); eq(from.map(c => c.id), [8453, 1, 324, SOL.CHAIN_ID, 100]); eq(to.map(c => c.id), [8453, 1, 324, SOL.CHAIN_ID, 100], 'P10: the To picker lists Solana too'); eq(base.length, 4, 'the live list is not mutated');
      const row = from[3]; eq([row.name, row.nativeSym, row.family], ['Solana', 'SOL', 'svm']); }

    // picking an EVM chain in From while on EVM falls through (false) and touches nothing; Solana in To is refused for now
    global.br.pickerTarget = 'from'; calls = []; eq(BS.onPick({ id: 137, name: 'Polygon' }), false); eq([global.br.senderAddr, global.br.senderKey], [EVMA, EVMK]); eq(calls, []);
    global.br.pickerTarget = 'to'; eq(BS.onPick({ id: 10 }), false, 'an EVM pick in To falls through'); eq(BS.flipBlocked.length, 0);
    global.br.pickerTarget = 'from';

    // picking Solana parks the EVM sender; leaving restores it exactly; a Solana sender never carries a key
    const isLoaded0 = SOL.store.isLoaded; SOL.store.isLoaded = () => false;
    { calls = []; reg['br-from-amount'] = Object.assign(mk(), { value: '' });
      eq(BS.onPick(BS.chainRow()), true); assert.ok(BS.active(), 'From is Solana now'); eq([global.br.fromChain.id, global.br.fromChain.nativeSym, global.br.fromToken.symbol, global.br.fromToken.decimals], [SOL.CHAIN_ID, 'SOL', 'SOL', 9]);
      eq([global.br.senderKey, global.br.senderAddr], ['', ''], 'no wallet while the store is locked, and never a key'); assert.ok(calls.includes('brResetRoutes') && calls.includes('brCloseChainPicker'));
      eq(BS.keyOf(global.br.fromToken), 'native'); eq(global.br.fromToken.address, '11111111111111111111111111111111', 'LI.FI native SOL address');
      // flip is held back on Solana, not on EVM
      eq(BS.flipBlocked(), false, 'flip is handled by BridgeSol.flip (P10)');
      // an EVM pick in From puts the EVM sender back exactly, then lets the EVM code run
      eq(BS.onPick({ id: 8453, name: 'Base' }), false); eq([global.br.senderAddr, global.br.senderKey], [EVMA, EVMK], 'the EVM sender is restored exactly'); global.br.fromChain = { id: 8453, name: 'Base' }; assert.ok(!BS.active()); }
    SOL.store.isLoaded = isLoaded0;

    // network text is cleaned before it reaches an existing (innerHTML) renderer
    eq(BS.safe('<img src=x onerror="a">Ev\'il&Tok', 24).includes('<'), false); assert.ok(!/["'`&<>\\]/.test(BS.safe('a"b\'c`d&e<f>g\\h', 24)));

    // wiring: every touched bridge function takes one early branch, the EVM code below it is untouched
    { const rd = f => fs.readFileSync(path.join(root, f), 'utf8'), idx = fs.readFileSync(path.join(root, '..', 'html-src/index.src.html'), 'utf8'), BR = 'scripts/features/bridge/';
      eq((idx.match(/bridge-flow-solana\.js/g) || []).length, 1); assert.ok(idx.indexOf('bridge-chain-token-pickers-and-history-part3.js') < idx.indexOf('bridge-flow-solana.js') && idx.indexOf('sol-bridge.js') < idx.indexOf('bridge-flow-solana.js'), 'engine and bridge page load first');
      eq(fs.readFileSync(path.join(root, '..', 'html-src/partials/swap-bridge-modals.html'), 'utf8').includes('styles/features/bridge/bridge-solana.css'), true); assert.ok(fs.existsSync(path.join(root, 'styles/features/bridge/bridge-solana.css')));
      assert.ok(fs.readFileSync(path.join(root, '..', 'html-src/partials/swap-bridge-modals/br-confirm-modal.html'), 'utf8').includes('id="brc-sol-notes"'));
      const branch = { 'pickers/bridge-chain-picker.js': ['BridgeSol.list(br.pickerTarget', 'BridgeSol.onPick(chain)'], 'execute/bridge-wallet-panel-and-execute-part2.js': ['_brPickList()', 'BridgeSol.renderPanel(body)'],
        'pickers/bridge-token-picker.js': ['BridgeSol.tokenList()', 'BridgeSol.renderTokens(tokens)', 'BridgeSol.filter(raw)'], 'providers/bridge-quote-fetch-and-token-button-part2.js': ['BridgeSol.refreshBalance()', 'BridgeSol.setPct(100)', 'BridgeSol.setPct(pct)'],
        'routes/bridge-balance-routes-and-explorers-part1.js': ['BridgeSol.paintBalance()', 'BridgeSol.onAmount()', 'BridgeSol.hint()'], 'routes/bridge-flip-and-fetch-routes.js': ['BridgeSol.flip()', 'BridgeSol.fetchRoutes()'],
        'execute/bridge-confirm-modal.js': ['BridgeSol.review()', 'BridgeSol.decorateConfirm()'], 'execute/bridge-wallet-panel-and-execute-part1.js': ['BridgeSol.execute()'],
        'history/bridge-history-clear-and-pending-status.js': ['BridgeSol.checkHistory(tx)', 'BridgeSol.isSol(tx.fromChainId)'], 'history/bridge-pending-badge-check.js': ['BridgeSol.checkHistory(tx)'] };
      for (const f of Object.keys(branch)) for (const needle of branch[f]) assert.ok(rd(BR + f).includes(needle), f + ' has the Solana branch ' + needle);
      // the Confirm modal opens only for a transaction that was built, checked and simulated for exactly the current inputs
      assert.ok(/confirmReady\(\)\) \{ window\.BridgeSol\.review\(\); return; \}/.test(rd(BR + 'execute/bridge-confirm-modal.js')));
      const src = rd(BR + 'bridge-flow-solana.js'), code = src.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
      assert.ok(!/keypairFor|revealSecret|revealPhrase|secretKey|parseSecret|derive\.|\.secret\b|innerHTML|outerHTML|insertAdjacentHTML/.test(code), 'the Bridge branch never reads a secret and writes no HTML');
      assert.ok(!/\b\d+n\b/.test(src), 'BigInt(...) not literals (older WebViews)'); assert.ok(/sameInputs\(rd\)/.test(code) && /ENG\.age\(rd\) > ENG\.MAX_AGE_MS\(\)/.test(code), 'execute re-checks age and inputs before signing');
      assert.ok(/solscan\.io\/tx\//.test(src) && /ENG\.status\(sig/.test(src), 'Solscan link + engine status polling');
      const hist = rd(BR + 'history/bridge-history-clear-and-pending-status.js'); assert.ok(hist.indexOf('BridgeSol.isSol(tx.fromChainId)') < hist.indexOf("prov === 'rubic'"), 'a Solana signature is checked by the engine before any EVM provider'); }
    // ══ P10 Bridge, part 2: Solana as the DESTINATION on the same page (bridge-flow-solana-dest.js) ══
    {
      const A58 = n => SOL.b58.encode(new Uint8Array(32).fill(n)), W0 = A58(7), W1 = A58(8), OTHER = A58(9), SYS = '11111111111111111111111111111111', KEY2 = '0x' + '22'.repeat(32);
      const errs = [], rendered = []; let picks = [], pages = [];
      global._nxdm_brShowError = m => { errs.push(String(m)); };
      global.brRenderTokenList = (t, side) => { rendered.push({ t, side }); };
      global.brLoadTokens = (side, id) => { calls.push('brLoadTokens:' + side + ':' + id); };
      global.brCloseWalletPanel = () => { calls.push('brCloseWalletPanel'); };
      global.PRESET_CHAINS = [{ id: 8453, name: 'Base', emoji: '🔵', nativeSym: 'ETH', color: '#0052ff' }, { id: 1, name: 'Ethereum', emoji: '🔷', nativeSym: 'ETH' }];
      global.switchPage = p => { pages.push(p); };
      global.brSelectChain = chain => { picks.push(global.br.pickerTarget + ':' + chain.id); if (!BS.onPick(chain)) { if (global.br.pickerTarget === 'from') global.br.fromChain = chain; else global.br.toChain = chain; } };
      const st0 = { il: SOL.store.isLoaded, sel: SOL.store.getSelected, fl: SOL.store.findByLinked, lw: global.loadWalletGroups };
      SOL.store.isLoaded = () => true; SOL.store.getSelected = () => ({ address: OTHER }); SOL.store.findByLinked = id => (id === 'evm-g' ? { wallets: [{ address: W0 }, { address: W1 }] } : null);
      global.loadWalletGroups = () => [{ id: 'evm-g', keys: [EVMK, KEY2] }];
      const EVM_BASE = { id: 8453, name: 'Base', emoji: '🔵', nativeSym: 'ETH', color: '#0052ff' };
      const reset = (over) => { Object.assign(global.br, { fromChain: Object.assign({}, EVM_BASE), toChain: { id: 1, name: 'Ethereum', emoji: '🔷', nativeSym: 'ETH' }, pickerTarget: 'to', senderAddr: EVMA, senderKey: EVMK, recipientAddr: '', routes: [], selectedRoute: null,
        allTokens: { from: [], to: [] }, fromToken: { symbol: 'ETH', address: '0x' + '0'.repeat(40), decimals: 18 }, toToken: { symbol: 'ETH', address: '0x' + '0'.repeat(40), decimals: 18 } }, over || {}); reg['br-recipient'] = Object.assign(mk(), { value: '' }); reg['br-from-amount'] = Object.assign(mk(), { value: '' });
        calls = []; errs.length = 0; toasts.length = 0; picks = []; pages = []; rendered.length = 0; };
      const solTo = () => ({ id: SOL.CHAIN_ID, name: 'Solana', emoji: '◎', nativeSym: 'SOL', family: 'svm' });
      reset();

      // the To picker lists Solana (once) while From is EVM; Solana never sits on both sides; the flag removes it everywhere
      { const base = [{ id: 8453, name: 'Base' }, { id: 1, name: 'Ethereum' }, { id: 100, name: 'Gnosis' }];
        eq(BS.list('to', base).filter(c => c.id === SOL.CHAIN_ID).length, 1); eq(BS.list('to', base).map(c => c.id), [8453, 1, SOL.CHAIN_ID, 100]);
        global.br.toChain = solTo(); eq(BS.list('from', base), base, 'To is Solana: no Solana row in From'); global.br.toChain = { id: 1, name: 'Ethereum' };
        global.br.fromChain = solTo(); eq(BS.list('to', base), base, 'From is Solana: no Solana row in To'); reset();
        backing.one_solana_enabled = '0'; eq(BS.list('to', base), base, 'flag off: the To list is the EVM list'); global.br.toChain = solTo(); assert.ok(!BS.destActive(), 'flag off: no destination branch'); delete backing.one_solana_enabled; reset(); }

      // picking Solana in To: the same page keeps its EVM sender, the receive token becomes SOL, the lists follow
      assert.ok(!BS.destActive() && !BS.active(), 'EVM -> EVM: neither Solana branch');
      global.br.pickerTarget = 'to'; eq(BS.onPick(solTo()), true); assert.ok(BS.destActive() && !BS.active(), 'To is Solana, From stays EVM');
      eq([global.br.toChain.id, global.br.toChain.nativeSym, global.br.toToken.symbol, global.br.toToken.decimals, global.br.toToken.address], [SOL.CHAIN_ID, 'SOL', 'SOL', 9, SYS]);
      eq(global.br.allTokens.to.map(t => t.symbol), ['SOL', 'USDC']); eq(global.br.allTokens.to[1].address, SOL.tokens.DEFAULTS[0].mint); assert.ok(calls.includes('brLoadTokens:to:' + SOL.CHAIN_ID) && calls.includes('brResetRoutes') && calls.includes('brCloseChainPicker'));
      eq([global.br.senderAddr, global.br.senderKey], [EVMA, EVMK], 'the EVM sender is untouched');
      // Solana can't be picked on the other side now
      global.br.pickerTarget = 'from'; toasts.length = 0; eq(BS.onPick(BS.chainRow()), true); assert.ok(/both sides/.test(toasts[0]) && !BS.active(), 'From stays EVM');
      // an EVM pick in To leaves the Solana state: the Solana address is dropped, the Solana token list too
      global.br.pickerTarget = 'to'; reg['br-recipient'].value = W0; global.br.recipientAddr = W0; eq(BS.onPick({ id: 10, name: 'Optimism' }), false); eq([global.br.recipientAddr, reg['br-recipient'].value, global.br.allTokens.to], ['', '', []], 'a Solana address never stays as an EVM recipient');
      // ...and a 0x address typed before Solana was picked is dropped on entering Solana
      reset(); reg['br-recipient'].value = EVMA; global.br.recipientAddr = EVMA; BS.onPick(solTo()); eq([global.br.recipientAddr, reg['br-recipient'].value], ['', ''], 'an Ethereum-style address never stays as a Solana recipient');

      // the receiving address: default = the linked Solana wallet (same position), typed one is validated, never the EVM sender
      reset(); global.br.toChain = solTo();
      eq(BS.destRecipient(), { ok: true, addr: W0 }, 'default: the Solana wallet linked to the sender'); global.br.senderKey = KEY2; eq(BS.destRecipient().addr, W1, 'same position as the sender key'); global.br.senderKey = EVMK;
      global.br.recipientAddr = OTHER; eq(BS.destRecipient(), { ok: true, addr: OTHER }, 'a typed Solana address is used');
      reg['br-recipient'].value = A58(11); eq(BS.destRecipient().addr, A58(11), 'the box wins over the saved value'); reg['br-recipient'].value = ''; global.br.recipientAddr = '';
      for (const bad of [EVMA, EVMA.toLowerCase(), '0x' + '1'.repeat(40), 'hello', 'O0Il', SYS, W0.slice(1), W0 + 'x', ' ']) { global.br.recipientAddr = bad; const r = BS.destRecipient(); if (bad.trim()) assert.ok(!r.ok && r.msg, 'refused: ' + bad); }
      global.br.recipientAddr = EVMA; assert.ok(/Ethereum-style/.test(BS.destRecipient().msg)); global.br.recipientAddr = 'hello'; assert.ok(/Solana address/.test(BS.destRecipient().msg));
      global.br.recipientAddr = ''; SOL.store.isLoaded = () => false; { const r = BS.destRecipient(); assert.ok(!r.ok && /Enter the Solana address/.test(r.msg), 'locked store, nothing typed: no address, and never the EVM sender'); eq(BS.destRecipient().addr, undefined); } SOL.store.isLoaded = () => true;
      // hint text
      assert.ok(/^Default: your linked Solana wallet /.test(BS.hint()) && BS.hint().includes(W0.slice(0, 4)) && !BS.hint().includes(W0)); SOL.store.isLoaded = () => false; eq(BS.hint(), 'Enter the Solana address that receives'); SOL.store.isLoaded = () => true;
      global.br.toChain = { id: 1, name: 'Ethereum' }; eq(BS.hint(), null, 'EVM -> EVM: the normal hint');

      // a route must echo exactly the chosen address / network / token / sender, else it is dropped
      { global.br.toChain = solTo(); global.br.toToken = { symbol: 'SOL', address: SYS, decimals: 9 };
        const good = () => ({ fromChainId: 8453, toChainId: SOL.CHAIN_ID, fromAddress: EVMA, toAddress: W0, toToken: { address: SYS }, steps: [{ action: { toAddress: W0, toChainId: SOL.CHAIN_ID, toToken: { address: SYS } } }] });
        eq(BS.destCheckRoute(good()), { ok: true, addr: W0 });
        const m = f => { const r = good(); f(r); return BS.destCheckRoute(r); };
        assert.ok(!m(r => { r.toAddress = EVMA; }).ok, 'the sender address as receiver'); assert.ok(!m(r => { r.toAddress = OTHER; }).ok); assert.ok(!m(r => { r.steps[0].action.toAddress = OTHER; }).ok, 'last step echo');
        assert.ok(!m(r => { delete r.toAddress; r.steps = [{ action: {} }]; }).ok, 'no echo at all'); assert.ok(m(r => { delete r.toAddress; }).ok, 'the last step alone may echo it');
        assert.ok(!m(r => { r.toChainId = 1; }).ok && !m(r => { r.steps[0].action.toChainId = 1; }).ok, 'wrong network'); assert.ok(!m(r => { r.toToken.address = A58(3); }).ok && !m(r => { r.steps[0].action.toToken.address = A58(3); }).ok, 'wrong token');
        assert.ok(!m(r => { r.fromChainId = 1; }).ok && !m(r => { r.fromAddress = '0x' + '9'.repeat(40); }).ok, 'wrong source'); assert.ok(!BS.destCheckRoute(null).ok && !BS.destCheckRoute('x').ok);
        global.br.recipientAddr = OTHER; assert.ok(!BS.destCheckRoute(good()).ok, 'the chosen address changed after the quote'); global.br.recipientAddr = '';
        // the step LI.FI builds for the transaction
        assert.ok(BS.destStepOk({ action: { toAddress: W0, toChainId: SOL.CHAIN_ID } }) && BS.destStepOk({ action: {} })); assert.ok(!BS.destStepOk({ action: { toAddress: OTHER } }) && !BS.destStepOk({ action: { toAddress: EVMA } }) && !BS.destStepOk({ action: { toChainId: 1 } }) && !BS.destStepOk(null));
        // execute gate: sets the receiver the existing code reads, refuses a route that does not match, never signs without it
        global.br.routes = [good()]; global.br.selectedRoute = 0; errs.length = 0; eq(BS.destPrepareExec(), true); eq(global.br.recipientAddr, W0, 'the existing step request reads a Solana address, never the sender');
        global.br.recipientAddr = ''; global.br.routes[0].toAddress = EVMA; eq(BS.destPrepareExec(), false); assert.ok(/Nothing was sent/.test(errs.pop())); global.br.routes = [good()]; global.br.toToken = { symbol: 'X', address: SYS, decimals: null }; eq(BS.destPrepareExec(), false); assert.ok(/receive/.test(errs.pop())); global.br.toToken = { symbol: 'SOL', address: SYS, decimals: 9 };
        global.br.recipientAddr = 'nonsense'; eq(BS.destPrepareExec(), false); assert.ok(/Solana address/.test(errs.pop())); global.br.recipientAddr = '';
        // confirm gate + full address on the Confirm modal
        eq(BS.destGate(), true); global.br.routes[0].toAddress = OTHER; eq(BS.destGate(), false); assert.ok(/different receiving address/.test(errs.pop())); global.br.routes[0].toAddress = W0;
        reg['brc-sol-notes'] = mk(); reg['brc-recipient'] = mk(); BS.decorateDestConfirm(); eq(reg['brc-recipient'].textContent, W0, 'the full receiving address'); { const t = reg['brc-sol-notes'].textContent; assert.ok(/You receive on Solana/.test(t) && !/not your linked/.test(t) && !/Anyone can create a token/.test(t), t); }
        global.br.recipientAddr = OTHER; global.br.toToken = { symbol: 'WIF', address: A58(5), decimals: 6 }; BS.decorateDestConfirm(); { const t = reg['brc-sol-notes'].textContent; assert.ok(/not your linked Solana wallet/.test(t) && /Anyone can create a token/.test(t), t); eq(reg['brc-recipient'].textContent, OTHER); }
        global.br.recipientAddr = ''; global.br.routes = []; global.br.selectedRoute = null; }

      // LI.FI's Solana token list is reduced to usable tokens with clean text
      { const USDC = SOL.tokens.DEFAULTS[0].mint, long = 'x'.repeat(100);
        const out = BS.cleanDest([{ address: SYS, symbol: 'SOL', name: 'Solana', decimals: 9, priceUSD: '150.5', logoURI: 'https://logos.example/sol.png' }, { address: USDC, symbol: 'USDC', decimals: 6, priceUSD: '1', logoURI: 'https://logos.example/usdc.png' },
          { address: A58(21), symbol: '<img src=x onerror=a>EV"IL', name: "n'a<m>e" + long, decimals: 6, priceUSD: 'abc', logoURI: 'javascript:alert(1)' }, { address: A58(22), symbol: 'ZERO', decimals: 0 }, { address: '0x' + '1'.repeat(40), symbol: 'EVM', decimals: 18 },
          { address: 'notbase58!!', symbol: 'BAD', decimals: 6 }, { address: A58(23), symbol: '', decimals: 6 }, { address: A58(24), symbol: 'BIG', decimals: 40 }, { address: A58(21), symbol: 'DUP', decimals: 6 }, null, 5, { symbol: 'NOADDR', decimals: 6 }, { address: A58(25), symbol: 'FRAC', decimals: 6.5 }]);
        eq(out.map(t => t.symbol).slice(0, 2), ['SOL', 'USDC']); eq(out.length, 3, 'only the usable tokens stay'); eq(out[0].priceUSD, 150.5, 'the default entries take the LI.FI price'); eq(out[0].logoURI, SOL.CHAIN.logoURI, 'our own SOL logo is kept'); eq(out[1].logoURI, 'https://logos.example/usdc.png'); assert.ok(BS.cleanDest([{ address: USDC, symbol: 'USDC', decimals: 6, logoURI: 'http://insecure/x.png' }])[1].logoURI === '', 'a non-https logo is dropped');
        assert.ok(!/["'`&<>\\]/.test(out[2].symbol + out[2].name) && out[2].name.length <= 32 && out[2].priceUSD === 0 && out[2].logoURI === '', JSON.stringify(out[2]));
        eq(BS.cleanDest(null).map(t => t.symbol), ['SOL', 'USDC'], 'no list: the defaults'); eq(BS.destDefaults().map(t => [t.symbol, t.decimals]), [['SOL', 9], ['USDC', 6]]); }

      // token search while To = Solana: filter, exact mint, a pasted mint is checked on chain
      { const l = reg['br-token-list'] = mk(); global.br.toChain = solTo(); global.br.allTokens.to = BS.destDefaults(); const USDC = SOL.tokens.DEFAULTS[0].mint;
        BS.destFilter(''); eq([rendered[0].side, rendered[0].t.length], ['to', 2]); BS.destFilter('usd'); eq(rendered[1].t.map(t => t.symbol), ['USDC']); BS.destFilter('nothing-here'); eq(rendered[2].t, []); BS.destFilter(USDC); eq(rendered[3].t[0].address, USDC);
        const mi0 = SOL.swap.mintInfo; const M = A58(31); SOL.swap.mintInfo = async q => { assert.ok(q === M); return { decimals: 6, program: 'tok', warnings: [] }; };
        BS.destFilter(M); assert.ok(/Checking the token/.test(l.textContent)); await new Promise(r => setTimeout(r, 20)); eq(rendered.length, 5); eq([rendered[4].t[0].address, rendered[4].t[0].decimals, rendered[4].t[0].priceUSD, rendered[4].t[0].name], [M, 6, 0, 'Unverified token']);
        SOL.swap.mintInfo = async () => ({ decimals: 0, program: 'tok', warnings: [] }); BS.destFilter(A58(32)); await new Promise(r => setTimeout(r, 20)); eq(rendered.length, 5, 'a token with no decimals is refused'); assert.ok(/not a usable token/.test(l.textContent));
        SOL.swap.mintInfo = async () => { throw new Error('no'); }; BS.destFilter(A58(33)); await new Promise(r => setTimeout(r, 20)); assert.ok(/not a usable token/.test(l.textContent)); SOL.swap.mintInfo = mi0; }

      // recipient wallet drawer: the Solana wallets; picking one fills the existing recipient row
      { reset(); global.br.toChain = solTo(); let opts = null; const rd0 = SOL.ui.renderDrawer; SOL.ui.renderDrawer = (body, o) => { opts = o; };
        eq(BS.renderRecipientPanel(mk()), true); eq(opts.selected, W0); opts.onPick(W1); eq([global.br.recipientAddr, reg['br-recipient'].value, reg['br-recipient-clear'].style.display], [W1, W1, 'flex']); assert.ok(calls.includes('brCloseWalletPanel') && calls.includes('brResetRoutes'));
        global.br.toChain = { id: 1, name: 'Ethereum' }; eq(BS.renderRecipientPanel(mk()), false, 'EVM -> EVM: the EVM drawer'); SOL.ui.renderDrawer = rd0; }

      // Flip: both networks are picked again, in the right order; amount and recipient are cleared
      { SOL.store.isLoaded = () => false;       // (no live balance request from the sandbox)
        reset(); global.br.toChain = solTo(); reg['br-from-amount'].value = '5'; reg['br-recipient'].value = W1; global.br.recipientAddr = W1;
        eq(BS.flip(), true); eq(picks, ['to:8453', 'from:' + SOL.CHAIN_ID], 'EVM -> Solana becomes Solana -> EVM, leaving Solana on the To side first'); assert.ok(BS.active() && !BS.destActive()); eq(global.br.toChain.id, 8453); eq([reg['br-from-amount'].value, global.br.recipientAddr, reg['br-recipient'].value], ['', '', '']);
        picks = []; eq(BS.flip(), true); eq(picks, ['from:8453', 'to:' + SOL.CHAIN_ID], 'Solana -> EVM becomes EVM -> Solana'); assert.ok(!BS.active() && BS.destActive()); eq(global.br.fromChain.id, 8453); eq([global.br.senderAddr, global.br.senderKey], [EVMA, EVMK], 'the EVM sender is back');
        reset(); picks = []; eq(BS.flip(), false); eq(picks, [], 'EVM <-> EVM: the normal flip runs'); SOL.store.isLoaded = () => true; }

      // Home Bridge button on the Solana pill: same page, Solana in From (runtime only); never on the EVM pill
      { SOL.store.isLoaded = () => false; const ia = SOL.home.isActive; reset(); SOL.home.isActive = () => false; eq(BS.fromHome(), false); eq(pages, []);
        SOL.home.isActive = () => true; eq(BS.fromHome(), true); eq(pages, ['bridge']); assert.ok(BS.active() && global.br.toChain.id !== SOL.CHAIN_ID);
        reset(); global.br.toChain = solTo(); picks = []; eq(BS.fromHome(), true); eq(picks, ['to:8453', 'from:' + SOL.CHAIN_ID], 'Solana was the To network: it moves back to an EVM network first');
        backing.one_solana_enabled = '0'; reset(); eq(BS.fromHome(), false, 'flag off'); delete backing.one_solana_enabled; SOL.home.isActive = ia; SOL.store.isLoaded = () => true; }

      // wiring in the real files: one early branch each, the EVM code below it unchanged
      { const rd = f => fs.readFileSync(path.join(root, f), 'utf8'), idx = fs.readFileSync(path.join(root, '..', 'html-src/index.src.html'), 'utf8'), BR = 'scripts/features/bridge/', home = fs.readFileSync(path.join(root, '..', 'html-src/partials/page-home.html'), 'utf8');
        eq((idx.match(/bridge-flow-solana-dest\.js/g) || []).length, 1); assert.ok(idx.indexOf('bridge-flow-solana.js') < idx.indexOf('bridge-flow-solana-dest.js'), 'dest extends the P9 object');
        for (const gone of ['scripts/features/solana/sol-bridge-ui.js', 'styles/features/solana/sol-bridge.css', 'styles/features/solana/sol-swap.css']) assert.ok(!fs.existsSync(path.join(root, gone)), gone + ' is deleted');
        assert.ok(!fs.existsSync(path.join(root, '..', 'html-src/partials/solana/sol-bridge-overlays.html')) && !/sol-bridge-ui|sol-bridge-overlays|sol-bridge\.css|sol-swap\.css/.test(idx), 'no reference to the deleted Solana Bridge screens');
        eq((home.match(/BridgeSol\.fromHome\(\)\)\)switchPage\('bridge'\)/g) || []).length, 2, 'Home Bridge (click + touch) asks the Bridge branch first'); assert.ok(!/SOL\.bridge\.fromHome/.test(home));
        const flip = rd(BR + 'routes/bridge-flip-and-fetch-routes.js'), fr = flip.slice(flip.indexOf('window.brFetchRoutes')), ex = rd(BR + 'execute/bridge-wallet-panel-and-execute-part1.js'), cm = rd(BR + 'execute/bridge-confirm-modal.js'), tp = rd(BR + 'pickers/bridge-token-picker.js');
        assert.ok(flip.indexOf('BridgeSol.flip()') > 0 && flip.indexOf('BridgeSol.flip()') < flip.indexOf('[br.fromChain, br.toChain] = [br.toChain, br.fromChain]'), 'the Solana flip runs before the EVM swap of the two sides');
        assert.ok(fr.indexOf('window.BridgeSol.active()') < fr.indexOf('destActive'), 'source branch first'); assert.ok(/destRecipient\(\)/.test(fr) && /_brProvRoutes\[k\] = \[\]/.test(fr), 'receiver checked, stale provider answers dropped');
        assert.ok(fr.indexOf('body.toAddress   = br.recipientAddr || br.senderAddr;') < fr.indexOf('if (_solDest) body.toAddress = _solDestAddr;'), 'the Solana address overrides the EVM default');
        assert.ok(/\.\.\.\(_solDest \? \[\] : \[\s*_makeApiFetch\(_brFetchRubic[\s\S]{0,200}_brFetchRango[\s\S]{0,200}_brFetchSocket/.test(fr), 'Rubic / Rango / Socket are not asked for a Solana destination');
        assert.ok(/_solDest\) return rts\.filter\(rt => window\.BridgeSol\.destCheckRoute\(rt\)\.ok\)/.test(fr), 'routes that do not echo the chosen receiver are dropped');
        assert.ok(ex.indexOf("br.recipientAddr = _execRecipVal") < ex.indexOf('BridgeSol.destPrepareExec()') && ex.indexOf('BridgeSol.destPrepareExec()') < ex.indexOf("Invalid recipient address. Please enter a valid 0x address."), 'the Solana check replaces the 0x check, after the box is read');
        assert.ok(ex.indexOf('BridgeSol.destStepOk(r2json)') > ex.indexOf('const r2json = await r2.json();') && ex.indexOf('BridgeSol.destStepOk(r2json)') < ex.indexOf('_txReq = r2json.transactionRequest;'), 'the built step is checked before its transaction is used');
        assert.ok(cm.indexOf('BridgeSol.destGate()') > 0 && cm.indexOf('BridgeSol.destGate()') < cm.indexOf("const route    = br.routes[br.selectedRoute];") && /decorateDestConfirm\(\)/.test(cm), 'Confirm modal: gate first, full address at the end');
        assert.ok(/BridgeSol\.cleanDest\(toks\)/.test(tp) && /BridgeSol\.destFilter\(raw\)/.test(tp) && /BridgeSol\.isSol\(_chainIdP\)/.test(tp), 'token picker: cleaned list, Solana search, no EVM price borrowed by symbol');
        assert.ok(/BridgeSol\.renderRecipientPanel\(body\)/.test(rd(BR + 'execute/bridge-wallet-panel-and-execute-part2.js')) && /BridgeSol\.hint\(\)/.test(rd(BR + 'routes/bridge-balance-routes-and-explorers-part1.js')));
        const src = rd(BR + 'bridge-flow-solana-dest.js'), code = src.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
        assert.ok(!/keypairFor|revealSecret|revealPhrase|secretKey|parseSecret|derive\.|\.secret\b|innerHTML|outerHTML|insertAdjacentHTML/.test(code), 'the destination branch never reads a secret and writes no HTML'); assert.ok(!/\b\d+n\b/.test(src)); }
      Object.assign(SOL.store, { isLoaded: st0.il, getSelected: st0.sel, findByLinked: st0.fl }); global.loadWalletGroups = st0.lw;
      for (const k of ['_nxdm_brShowError', 'brRenderTokenList', 'brLoadTokens', 'brCloseWalletPanel', 'PRESET_CHAINS', 'switchPage', 'brSelectChain']) delete global[k];
    }
    for (const k of ['br', 'brUpdateSenderRow', 'brUpdateTokenBtn', 'brSetChainBtnIcon', 'brResetRoutes', 'brUpdateExecBtn', 'brCloseChainPicker', 'brUpdateRecipientDisplay', 'brUpdateSliderUI', 'brFetchRoutes', 'brOnAmountChange', 'brCloseTokenPicker', 'BridgeSol', 'showToast', 'haptic', '_formatCurrencyDisplay', 'loadWalletGroups', 'document']) delete global[k];
  }

  // ══ P8 polish: History family chip, light mode, accessibility ══
  {
    const SOLID = 1151111081099710;
    const runHistory = (txs, setup) => {
      const els = {}; const el = id => els[id] || (els[id] = { innerHTML: '', textContent: '', style: {} });
      const ctx = { console, Date, Math, String, Number, Set, Map, parseFloat, isFinite, window: {}, document: { getElementById: el }, loadTxHistory: () => txs, updateTxMenuBadge: () => {},
        isFamilyChain: id => Number(id) === SOLID, getChainInfo: id => (Number(id) === SOLID ? { name: 'Solana', explorerTx: 'https://solscan.io/tx/' } : null) };
      ctx.window = ctx; vm.createContext(ctx);
      vm.runInContext(fs.readFileSync(path.join(root, 'scripts/features/wallet/app-main/tx-history-render.js'), 'utf8'), ctx);
      if (setup) setup(ctx); ctx.renderTxHistory(); return { ctx, chips: el('txh-chips').innerHTML, body: el('txh-body').innerHTML };
    };
    const now = Date.now(), EVMH = '0x' + 'ab'.repeat(32), SIG = '5' + 'x'.repeat(86) + '1', SIG2 = '3' + 'y'.repeat(86) + '2';
    const evm = [{ id: 'a', type: 'send', wallet: '0x1', hash: EVMH, chainId: 8453, fromChainId: 8453, timestamp: now }];
    const sol = { id: 'b', type: 'send', wallet: 'W', hash: SIG, chainId: SOLID, fromChainId: SOLID, timestamp: now };
    const br = { id: 'c', type: 'bridge', hash: SIG2, fromChainId: SOLID, toChainId: 1, fromChain: 'Solana', toChain: 'Ethereum', timestamp: now };
    let r = runHistory(evm); assert.ok(!/Solana/.test(r.chips), 'no Solana chip for an EVM-only History'); assert.ok(/All <b>1<\/b>/.test(r.chips));
    r = runHistory(evm.concat([sol, br])); assert.ok(/Solana <b>2<\/b>/.test(r.chips), 'the Solana chip counts sends and bridges from Solana');
    r = runHistory(evm.concat([sol, br]), c => { c.window._txhFilter = 'chain:' + SOLID; }); assert.ok(r.body.includes('https://solscan.io/tx/' + SIG) && !r.body.includes(EVMH), 'the Solana filter keeps only Solana entries and links Solscan');
    r = runHistory(evm.concat([sol]), c => { c.window._txhQuery = 'solana'; }); assert.ok(r.body.includes(SIG) && !r.body.includes(EVMH), 'searching "solana" finds Solana entries');
    r = runHistory(evm, c => { c.window._txhFilter = 'chain:' + SOLID; }); assert.ok(r.body.includes(EVMH) && r.ctx.window._txhFilter === 'all', 'a stuck Solana filter falls back to All when no Solana entry is left');
    r = runHistory(evm.concat([sol]), c => { c.isFamilyChain = () => false; c.getChainInfo = () => null; }); assert.ok(!/chain:/.test(r.chips), 'flag off: no network chip');

    { const ex = fs.readFileSync(path.join(root, 'scripts/features/bridge/routes/bridge-balance-routes-and-explorers-part3.js'), 'utf8'); assert.ok(/1151111081099710:\s*'https:\/\/solscan\.io\/tx\/'/.test(ex), 'BR_EXPLORERS links Solana signatures to Solscan, not the Etherscan fallback'); }

    // every colour a Solana stylesheet hard-codes for text on dark cards has a light-mode rule
    const light = fs.readFileSync(path.join(root, 'styles/base/light-mode-theme-overrides.css'), 'utf8');
    for (const f of fs.readdirSync(path.join(root, 'styles/features/solana')).filter(n => n.endsWith('.css'))) {
      for (const m of fs.readFileSync(path.join(root, 'styles/features/solana', f), 'utf8').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!/(^|[;\s])color:\s*#(c4a1ff|fb7185)/i.test(m[2])) continue;
        for (const sel of m[1].split(',').map(x => x.trim()).filter(Boolean)) assert.ok(light.includes('body.light-mode ' + sel) || /\.primary\b/.test(sel) /* filled button: a later rule sets white text */, f + ': ' + sel + ' has no light-mode rule');
      }
    }

    // overlays are labelled dialogs; every button has a name; icon glyph text is hidden from screen readers
    const parts = path.join(root, '..', 'html-src/partials/solana');
    for (const f of fs.readdirSync(parts)) {
      const h = fs.readFileSync(path.join(parts, f), 'utf8');
      for (const m of h.matchAll(/<div class="send-overlay sol-ov[^"]*"[^>]*>/g)) assert.ok(/role="dialog"/.test(m[0]) && /aria-modal="true"/.test(m[0]) && /aria-label="[^"]+"/.test(m[0]), f + ': overlay is not a labelled dialog: ' + m[0].slice(0, 90));
      for (const m of h.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) assert.ok(/aria-label="[^"]+"/.test(m[1]) || m[2].replace(/<span[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/span>/g, '').replace(/<[^>]+>/g, '').trim().length > 0, f + ': unnamed button ' + m[0].slice(0, 90));
      assert.ok(!/<span class="material-icons-round">/.test(h), f + ': icon glyph text is not aria-hidden');
    }
    assert.ok(!/<span class=\\?"material-icons-round\\?">/.test(fs.readFileSync(path.join(root, 'scripts/features/solana/sol-wallets-ui.js'), 'utf8')), 'sol-wallets-ui icons are aria-hidden');
  }

  // ══ P11: History, Custom RPC, explorers, token manager ══
  {
    const SOLID = SOL.CHAIN_ID, A = 'scripts/features/wallet/app-main/';
    const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
    const fam = global.ChainFamilies.byChainId(SOLID);
    eq(fam.rpc.defaults(), SOL.rpc.DEFAULT_ENDPOINTS); assert.ok(fam.rpc.valid('https://my.rpc.example/x'));
    for (const bad of ['http://my.rpc.example', 'https://user:pw@h.example', 'ftp://x', 'nope', '']) assert.ok(!fam.rpc.valid(bad), 'RPC url refused: ' + bad);

    // the existing Custom RPC drawer's lookup: Solana has built-in endpoints; EVM rows are the very same objects
    { const evmRow = { chainId: 8453, name: 'Base', rpcs: ['https://base.example'] };
      const ctx = { window: null, getAllChains: () => [evmRow], getChainInfo: id => (id === SOLID ? { chainId: SOLID, name: 'Solana', rpcs: [] } : null), localStorage: global.localStorage, document: { readyState: 'complete', addEventListener() {} }, setTimeout: () => 0, ChainFamilies: global.ChainFamilies, JSON, Object };
      ctx.window = ctx; vm.createContext(ctx); vm.runInContext(rd('scripts/shared/custom-rpc/custom-rpc-store.js'), ctx);
      assert.ok(ctx._rpcChain(8453) === evmRow); eq(ctx._rpcFamily(8453), null);
      eq(ctx._rpcChain(SOLID).rpcs, SOL.rpc.DEFAULT_ENDPOINTS); eq(ctx.getDefaultRpcForChain(SOLID), SOL.rpc.DEFAULT_ENDPOINTS[0]);
      // what the drawer saves is what the Solana client uses first
      const keep = backing.one_custom_rpcs_v1; backing.one_custom_rpcs_v1 = JSON.stringify({ [SOLID]: { rpcs: ['https://mine.example'], defaultRpc: 'https://mine.example' } });
      eq(SOL.rpc.endpoints()[0], 'https://mine.example'); if (keep === undefined) delete backing.one_custom_rpcs_v1; else backing.one_custom_rpcs_v1 = keep; }
    { const dr = rd('scripts/shared/custom-rpc/custom-rpc-drawer.js'); assert.ok(dr.includes('getPickerChains()') && dr.includes('fam.rpc.valid(url)') && dr.indexOf('fam.rpc.changed(); return;') < dr.indexOf('_globalProviderCache'), 'Solana skips the EVM cache clearing'); }
    assert.ok(/isFamilyChain\(chainId\)\) \{\s*return getChainInfo\(chainId\)\.explorerTx/.test(rd('scripts/shared/rpc-manager/rpc-manager.js')), 'getTHExplorer never sends Solana to Etherscan');

    // ── the existing token manager with Solana picked ──
    { const mk = () => { const n = { children: [], style: {}, className: '', value: '', _text: '', classList: { add(c) { n.className += ' ' + c; }, contains: c => n.className.split(' ').includes(c), remove() {} },
          appendChild(c) { n.children.push(c); return c; },
          get textContent() { return n._text + n.children.map(c => c.textContent).join(' '); }, set textContent(v) { n._text = String(v); n.children = []; } }; return n; };
      const els = {}; const $ = id => els[id] || (els[id] = mk());
      const toasts = [], cleared = [], rendered = []; let groups = [], searches = 0;
      const NEW = new solanaWeb3.PublicKey(rnd(32)).toBase58();
      const realDoc = global.document, orig = { info: SOL.rpc.getAccountInfo, price: SOL.prices.get };
      global.document = { getElementById: $, createElement: mk };
      SOL.rpc.getAccountInfo = async a => a === NEW ? { owner: SOL.PROGRAMS.token, data: { parsed: { type: 'mint', info: { decimals: 5 } } } } : null;
      SOL.prices.get = async () => ({ map: {} });
      const wasHome = SOL.home; SOL.home = { isActive: () => false };
      const hadWallets = SOL.store.hasWallets; SOL.store.hasWallets = () => true;
      vm.runInThisContext('var _tmSelectedChainId = null; var tmSearchTimer = null;');
      Object.assign(global, { loadWalletGroups: () => groups, showToast: m => toasts.push(m), haptic: () => {}, clearTmSearch: () => { cleared.push(1); $('tm-search').value = ''; },
        _tmUpdateChainSelector: () => {}, renderTmActiveList: () => { rendered.push(1); }, onTmSearch: () => { searches++; } });
      load('scripts/shared/chain-pickers.js'); load('scripts/features/solana/sol-tokens.js'); load('scripts/features/solana/sol-prices.js');
      load(A + 'token-manager-solana.js'); const Tm = global.TmSol; assert.ok(Tm);
      SOL.prices.get = async () => ({ map: {} });
      // All Networks / an EVM chain: the EVM code handles the text
      eq(Tm.onSearch('usdc'), false); eq(Tm.active(), false); { const l = mk(); eq(Tm.renderActive(l, mk()), false); eq(l.children, []); }
      global._tmSelectedChainId = 8453; vm.runInThisContext('_tmSelectedChainId = 8453'); eq(Tm.onSearch(NEW), false, 'EVM chain picked'); eq(Tm.picked(1), false);
      // All Networks + a mint address: ask for the network, like a 0x address does
      vm.runInThisContext('_tmSelectedChainId = null'); eq(Tm.onSearch(NEW), true); assert.ok(/select a blockchain chain/.test($('tm-contract-status').textContent));
      // All Networks lists the Solana tokens after the EVM rows
      { const l = mk(), badge = mk(); Tm.appendAll(l, badge, 3); eq(l.children.length, 5); eq(badge.textContent, '8 TOKENS'); assert.ok(l.textContent.includes('SOL · Solana') && l.textContent.includes('USDC · Solana')); }
      // MANAGE: only from the Solana Home pill or with Solana wallets only
      groups = [{ id: 'g' }]; eq(Tm.openFromHome(), false, 'EVM Home keeps the normal manager');
      SOL.home.isActive = () => true; eq(Tm.openFromHome(), true); eq(vm.runInThisContext('_tmSelectedChainId'), SOLID); assert.ok($('tm-overlay').className.includes('open'));
      SOL.home.isActive = () => false; groups = []; vm.runInThisContext('_tmSelectedChainId = null'); eq(Tm.openFromHome(), true, 'Solana-only user'); eq(vm.runInThisContext('_tmSelectedChainId'), SOLID);
      eq(Tm.picked(null), true); eq(searches, 1);
      // Solana picked: list, search box messages, add by mint
      { const l = mk(), badge = mk(); eq(Tm.renderActive(l, badge), true); eq(badge.textContent, '5 TOKENS'); eq(l.children.length, 5); assert.ok(l.children.every(c => c.children.length === 2), 'SOL and defaults have no delete button'); }
      const say = q => { $('tm-search').value = q; eq(Tm.onSearch(q), true); return $('tm-contract-status').textContent; };
      assert.ok(/EVM address/.test(say('0x' + 'a'.repeat(40)))); assert.ok(/Paste the token mint/.test(say('bonk'))); assert.ok(/Already in your list/.test(say(USDC_MINT))); eq(say(''), '');
      const wait = () => new Promise(r => setTimeout(r, 480));
      say(new solanaWeb3.PublicKey(rnd(32)).toBase58()); await wait(); assert.ok(/not a token mint/.test($('tm-contract-status').textContent)); eq($('tm-contract-preview').style.display, 'none');
      say(NEW); await wait(); eq($('tm-contract-preview').style.display, 'block'); eq(SOL.tokens.userMints(), [], 'a preview saves nothing');
      { const card = $('tm-contract-preview-card'); assert.ok(card.textContent.includes('Unverified token') && card.textContent.includes('5 decimals'));
        const add = card.children[card.children.length - 1]; add.onclick(); await new Promise(r => setTimeout(r, 30)); eq(SOL.tokens.userMints().map(m => m.mint), [NEW]); assert.ok(/added/.test(toasts[toasts.length - 1])); }
      { const l = mk(); Tm.renderActive(l, mk()); eq(l.children.length, 6); const last = l.children[5]; eq(last.children.length, 3, 'a user token can be removed'); last.children[2].onclick(); eq(SOL.tokens.userMints(), []); }
      // a late answer for an old input is dropped
      $('tm-contract-preview').style.display = 'none'; say(NEW); $('tm-search').value = 'x'; await wait(); eq($('tm-contract-preview').style.display, 'none');
      Object.assign(SOL.rpc, { getAccountInfo: orig.info }); SOL.prices.get = orig.price; SOL.home = wasHome; SOL.store.hasWallets = hadWallets; global.document = realDoc;
      for (const k of ['TmSol', 'loadWalletGroups', 'showToast', 'haptic', 'clearTmSearch', '_tmUpdateChainSelector', 'renderTmActiveList', 'onTmSearch']) delete global[k];
    }
    // wiring: one early branch each in the EVM files
    { const tm = rd(A + 'token-manager.js'), list = rd(A + 'token-removal-and-manager-list.js'), srch = rd(A + 'add-token-by-contract-and-platform-lookup-part1.js');
      assert.ok(tm.includes('TmSol.openFromHome()') && tm.includes('getPickerChains()') && tm.includes('TmSol.picked(_prevChainId)') && !tm.includes('getAllChains()'));
      assert.ok(list.includes('TmSol.renderActive(list, badge)') && list.includes('TmSol.appendAll(list, badge, allTokens.length)'));
      assert.ok(srch.indexOf('TmSol.onSearch(q)') > 0 && srch.indexOf('TmSol.onSearch(q)') < srch.indexOf('Contract address mode'));
      assert.ok(rd(A + 'rpc-alchemy-integrators-and-chain-picker-part3.js').includes('SOL.home.renderDrawer(list)') && rd(A + 'rpc-alchemy-integrators-and-chain-picker-part2.js').split('SOL.home.paintPill()').length === 3);
      assert.ok(!/innerHTML/.test(rd(A + 'token-manager-solana.js')), 'token names are written with textContent only'); }
  }

  // ══ P12: in-app browser chain list ══
  {
    const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
    const evmList = [
      { id: 'all', chainId: null, name: 'All Networks', builtIn: true, rpcs: [] },
      { id: 'base', chainId: 8453, name: 'Base', nativeSym: 'ETH', emoji: '🔵', color: '#0052ff', logoURI: 'https://example.invalid/base.png', builtIn: true, rpcs: [] },
      { id: 'eth', chainId: 1, name: 'Ethereum', nativeSym: 'ETH', builtIn: true, rpcs: [] },
      { id: 'custom-1', chainId: 31337, name: 'My Chain', nativeSym: 'ETH', rpcs: ['http://x'] }];
    global.getAllChains = () => evmList.slice();
    load('scripts/features/wallet/app-main/browser-wallet-drawer.js');
    const list = JSON.parse(getBrowserChainListJson());
    const row = id => list.find(c => c.chainId === id);
    // EVM rows keep their exact shape (hex id, no family key); "All Networks" has no id and is not offered
    eq([row(8453).hex, row(8453).name, row(8453).logoURI, 'family' in row(8453)], ['0x2105', 'Base', 'https://example.invalid/base.png', false]);
    eq([row(1).hex, row(31337).hex, 'family' in row(31337)], ['0x1', '0x7a69', false]); assert.ok(!list.some(c => c.chainId === null));
    // Solana is one more row: it carries the family and NO hex id, so the browser can never mistake it for an EVM chain id
    { const sol = row(SOL.CHAIN_ID); eq([sol.family, sol.hex, sol.name], ['svm', '', 'Solana']); assert.ok(typeof sol.emoji === 'string' && typeof sol.color === 'string');
      eq(list.filter(c => c.chainId === SOL.CHAIN_ID).length, 1, 'listed once');
      assert.ok(list.findIndex(c => c.chainId === SOL.CHAIN_ID) > list.findIndex(c => c.chainId === 1) && list.findIndex(c => c.chainId === SOL.CHAIN_ID) < list.findIndex(c => c.chainId === 31337), 'same place as in the other pickers'); }
    for (const c of list) if (!c.family) assert.ok(/^0x[0-9a-f]+$/.test(c.hex), 'every EVM row has a hex id: ' + c.name);
    // flag off: no family is registered, so the list is the EVM list and has no family row
    { const savedCF = window.ChainFamilies, savedFam = SOL.family;
      delete window.ChainFamilies; backing.one_solana_enabled = '0'; load('scripts/shared/chain-families.js'); load('scripts/features/solana/sol-family.js');
      const off = JSON.parse(getBrowserChainListJson()); eq(off.map(c => c.chainId), [8453, 1, 31337], 'flag off: EVM rows only'); assert.ok(off.every(c => !('family' in c)));
      delete backing.one_solana_enabled; window.ChainFamilies = savedCF; SOL.family = savedFam; }
    // no picker helper loaded (early boot): falls back to the EVM list
    { const gp = global.getPickerChains; delete global.getPickerChains; delete window.getPickerChains; eq(JSON.parse(getBrowserChainListJson()).map(c => c.chainId), [8453, 1, 31337]); global.getPickerChains = gp; window.getPickerChains = gp; }
    delete global.getAllChains;
    const bw = rd('scripts/features/wallet/app-main/browser-wallet-drawer.js');
    assert.ok(bw.includes('getPickerChains()') && !/function getBrowserChainListJson[\s\S]{0,300}getAllChains\(\)\s*:\s*\[\]\)\s*\n\s*\.filter/.test(bw), 'the browser chain list reads the picker list');
  }

  // ══ P14: Transfer Hub (Balance Check, Phrase to Key, Key to Address; every other tool stays EVM-only) ══
  {
    const T = 'scripts/features/transfer/transfer-hub/';
    const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
    const SOLID = SOL.CHAIN_ID;
    if (!SOL.tokens) load('scripts/features/solana/sol-tokens.js');
    const mk = () => { const a = {}; const n = { value: '', placeholder: '', textContent: '', innerHTML: '', style: {}, className: '', children: [], attrs: a,
      setAttribute(k, v) { a[k] = String(v); }, getAttribute(k) { return k in a ? a[k] : null; }, hasAttribute(k) { return k in a; }, removeAttribute(k) { delete a[k]; },
      appendChild(c) { n.children.push(c); return c; }, classList: { add() {}, remove() {}, contains: () => false } }; return n; };
    const els = {}; const $e = id => els[id] || (els[id] = mk());
    const realDoc = global.document; global.document = { getElementById: $e, createElement: mk, createDocumentFragment: mk, querySelector: () => null };
    load(T + 'transfer-hub-solana.js'); const Th = global.ThSol; assert.ok(Th);
    const kpA = solanaWeb3.Keypair.generate(), kpB = solanaWeb3.Keypair.generate();
    const b58Key = SOL.b58.encode(kpA.secretKey), jsonKey = JSON.stringify(Array.from(kpB.secretKey));
    const addrA = kpA.publicKey.toBase58(), addrB = kpB.publicKey.toBase58();
    const ADDR = 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk';

    // ── the network row, only for the tool that can use it ──
    { const r = Th.rows(); eq(r.length, 1); eq([r[0].chainId, r[0].name, r[0].symbol, r[0].isFamily, r[0].family], [SOLID, 'Solana', 'SOL', true, 'svm']);
      eq(r[0].rpcs, SOL.rpc.endpoints()); eq(r[0].explorer.includes('solscan'), true); assert.ok(!/\/tx\/?$/.test(r[0].explorer)); }
    { const rm = rd('scripts/shared/rpc-manager/rpc-manager.js');
      eq(rm.split('ThSol.rows()').length, 2, 'exactly one picker lists the Solana row');
      assert.ok(/_thCPSection === 'balanceCheck' && window\.ThSol\) all = all\.concat\(window\.ThSol\.rows\(\)\)/.test(rm));
      assert.ok(!/ThSol/.test(rm.slice(rm.indexOf('window.getAllTHChains = function'), rm.indexOf('window.getTHExplorer = '))), 'getAllTHChains() (every other tool) never lists Solana'); }
    // flag off: no row, no Solana branch
    { const savedCF = window.ChainFamilies, savedFam = SOL.family;
      delete window.ChainFamilies; backing.one_solana_enabled = '0'; load('scripts/shared/chain-families.js'); load('scripts/features/solana/sol-family.js');
      eq(Th.rows(), []); $e('rpcUrlBalanceCheck').attrs['data-chainid'] = String(SOLID); eq(Th.isBalanceCheck(), false, 'flag off: the EVM path runs');
      delete backing.one_solana_enabled; window.ChainFamilies = savedCF; SOL.family = savedFam; }
    // which network is picked: the id the picker writes into the hidden RPC input
    { const el = $e('rpcUrlBalanceCheck'); el.attrs['data-chainid'] = String(SOLID); eq(Th.isBalanceCheck(), true);
      for (const id of ['8453', '1', '', 'abc']) { el.attrs['data-chainid'] = id; eq(Th.isBalanceCheck(), false, 'EVM id ' + id + ' keeps the EVM path'); }
      delete el.attrs['data-chainid']; eq(Th.isBalanceCheck(), false); }

    // ── input parsing ──
    { const p = Th.parse('first ' + ADDR + ', ' + addrA + '\n' + b58Key + ' label ' + jsonKey + ' ' + ADDR + ' 0x' + 'a'.repeat(40) + ' 0x' + 'b'.repeat(64) + ' junk');
      eq(p.items.map(x => x.address), [ADDR, addrA, addrB], 'order kept, duplicates dropped, labels and 0x text ignored'); eq([p.addrs, p.keys], [2, 1], 'addresses / keys counted (a key whose address was already listed is a duplicate)');
      eq(Th.found(addrA + ' ' + b58Key), { n: 1, keys: 0, addrs: 1 }); eq(Th.found(b58Key + ' ' + jsonKey), { n: 2, keys: 2, addrs: 0 });
      eq(Th.found(addrA + ' ' + ADDR), { n: 2, keys: 0, addrs: 2 }); eq(Th.found(''), { n: 0, keys: 0, addrs: 0 });
      // a 32-byte base58 text is an ADDRESS (never read as a seed); only 64-byte secrets are keys
      eq(Th.parse(SOL.b58.encode(kpA.secretKey.slice(0, 32))).items.length, 1); eq(Th.parse(SOL.b58.encode(kpA.secretKey.slice(0, 32))).keys, 0);
      eq(Th.keyAddresses(addrA + ' ' + b58Key + ' ' + jsonKey + ' ' + ADDR), [{ address: addrA }, { address: addrB }], 'Key -> Address: keys only');
      // a secret key is not kept anywhere
      const big = Array.from({ length: 5 }, () => addrA).join(' '); eq(Th.parse(big).items.length, 1);
      const many = Array.from({ length: Th.MAX_INPUTS + 50 }, () => new solanaWeb3.PublicKey(rnd(32)).toBase58()).join('\n'); eq(Th.parse(many).items.length, Th.MAX_INPUTS, 'input cap'); }

    // ── Balance Check run (mocked RPC) ──
    { const MINT = new solanaWeb3.PublicKey(rnd(32)).toBase58(), orig = { gb: SOL.rpc.getBalance, ai: SOL.rpc.getAccountInfo, fa: SOL.tokens.fetchAccounts };
      const logs = [], out = { list: null, shown: 0 }; let stop = false;
      const ctx = { log: (t, m) => logs.push(t + ': ' + m), stopped: () => stop, fmt: x => String(x), setResults: l => { out.list = l; }, show: () => { out.shown++; } };
      $e('inputBalanceCheck').value = ADDR + '\n' + addrA + ' ' + b58Key + ' ' + addrB; $e('tokenAddressBalanceCheck').value = '';
      $e('totalBalanceSum'); $e('totalAddressesBalance');
      // native: SOL, one failing address is reported and does not stop the run
      SOL.rpc.getBalance = async a => { if (a === addrB) throw new Error('boom <img src=x onerror=alert(1)>'); return a === ADDR ? 2500000000n : 1n; };
      await Th.bcRun(ctx);
      eq(out.list.map(r => [r.address, r.balance, r.symbol, r.raw]), [[ADDR, '2.5', 'SOL', 2500000000n], [addrA, '0.000000001', 'SOL', 1n]]); eq(out.shown, 1);
      eq($e('totalBalanceSum').textContent, '2.500000001'); eq($e('totalAddressesBalance').textContent, '3');
      assert.ok(logs.some(l => /^error: .*Failed - boom/.test(l)) && !logs.some(l => /[<>]/.test(l)), 'network text is cleaned before the innerHTML log');
      // token: the mint is verified on chain first; a wrong address stops the run before any wallet is asked
      out.list = null; $e('tokenAddressBalanceCheck').value = 'not-a-mint'; logs.length = 0; await Th.bcRun(ctx); eq(out.list, null); assert.ok(logs.some(l => /needs a Solana token mint/.test(l)));
      $e('tokenAddressBalanceCheck').value = '0x' + 'a'.repeat(40); logs.length = 0; await Th.bcRun(ctx); eq(out.list, null, 'an EVM token address is refused, not silently treated as native');
      let asked = 0; SOL.rpc.getBalance = async () => { asked++; return 0n; };
      $e('tokenAddressBalanceCheck').value = MINT; SOL.rpc.getAccountInfo = async () => ({ owner: SOL.PROGRAMS.system, data: { parsed: { type: 'mint', info: { decimals: 6 } } } });
      logs.length = 0; await Th.bcRun(ctx); eq(out.list, null); assert.ok(logs.some(l => /not a token mint/.test(l))); eq(asked, 0);
      SOL.rpc.getAccountInfo = async () => ({ owner: SOL.PROGRAMS.token, data: { parsed: { type: 'mint', info: { decimals: 6 } } } });
      SOL.tokens.fetchAccounts = async a => (a === ADDR ? { byMint: { [MINT]: { mint: MINT, decimals: 6, amountRaw: 1234567n } }, partial: false }
        : a === addrA ? { byMint: {}, partial: false } : { byMint: {}, partial: true });
      logs.length = 0; await Th.bcRun(ctx);
      eq(out.list.map(r => [r.address, r.balance, r.raw]), [[ADDR, '1.234567', 1234567n], [addrA, '0', 0n]], 'held / not held; "partly unavailable" is a failure, never a made-up 0');
      assert.ok(logs.some(l => /Failed - token accounts partly unavailable/.test(l)));
      eq($e('totalBalanceSum').textContent, '1.234567 ' + SOL.tokens.shortMint(MINT)); eq(asked, 0, 'token mode never asks the SOL balance');
      // Stop
      stop = true; out.list = null; logs.length = 0; await Th.bcRun(ctx); assert.ok(logs.some(l => /Stopped/.test(l))); eq(out.list.length, 0);
      stop = false; $e('inputBalanceCheck').value = 'nothing useful here'; logs.length = 0; out.list = null; await Th.bcRun(ctx); eq(out.list, null); assert.ok(logs.some(l => /No valid Solana/.test(l)));
      Object.assign(SOL.rpc, { getBalance: orig.gb, getAccountInfo: orig.ai }); SOL.tokens.fetchAccounts = orig.fa; }

    // ── Phrase to Key: the existing "Derivation path" box ──
    { eq(Th.phrasePath("m/44'/60'/0'/0/0"), null); eq(Th.phrasePath(''), null); eq(Th.phrasePath("m/44'/0'/0'/0/0"), null); eq(Th.phrasePath(undefined), null);
      eq(Th.phrasePath("m/44'/501'/0'/0'"), { scheme: 'bip44change' }); eq(Th.phrasePath("m/44'/501'/7'/0'"), { scheme: 'bip44change' }); eq(Th.phrasePath(" m/44'/501'/0' "), { scheme: 'bip44' });
      for (const bad of ["m/44'/501'", "m/44'/501'/0'/1'", "m/44'/501'/0/0", "m/44'/501'/0'/0'/0'", "m/44'/501'/x'"]) assert.ok(Th.phrasePath(bad).error, 'refused: ' + bad);
      const sd = Th.seed(PHRASE); const d0 = Th.derive(sd, 0, 'bip44change');
      eq([d0.address, d0.path], [ADDR, "m/44'/501'/0'/0'"], 'the well-known Phantom address of the public test phrase'); eq(SOL.b58.decode(d0.secret).length, 64);
      eq(SOL.parseSecret(d0.secret).publicKey.toBase58(), ADDR, 'the shown key imports back to the same address');
      eq(Th.derive(sd, 3, 'bip44').path, "m/44'/501'/3'"); eq(Th.derive(sd, 3, 'bip44').address, SOL.derive.fromPhrase(PHRASE, 3, 'bip44').publicKey.toBase58());
      assert.throws(() => Th.seed('abandon abandon'), /Invalid recovery phrase/); }
    // the real generateKeysFromPhrase on a mini DOM: an EVM path is unchanged, a Solana path shows Solana wallets
    { const ctx = { window: null, document: { getElementById: $e, createElement: mk, createDocumentFragment: mk, querySelector: () => null, addEventListener() {} }, ethers: global.ethers, ThSol: Th, setTimeout, Date, console, Math, parseInt, Number, String, Array,
        logMessagePhraseToKey: (t, m) => ctx._logs.push(t + ': ' + m), safeShowElement: () => {}, updatePhraseCount: () => {}, _logs: [] };
      ctx.window = ctx; vm.createContext(ctx); vm.runInContext(rd(T + 'phrase-to-keys-and-copy-helpers.js'), ctx);
      const run = async (pathText, n) => { $e('mnemonicInput').value = PHRASE; $e('derivationPath').value = pathText; $e('numAddresses').value = String(n); $e('startIndex').value = '0';
        ctx._logs.length = 0; const c = $e('generatedKeysContainer'); c.children = []; await vm.runInContext('generateKeysFromPhrase()', ctx);
        return { rows: c.children.flatMap(x => (x.attrs && x.attrs['data-addr'] ? [x] : x.children)).filter(x => x.attrs && x.attrs['data-addr']), logs: ctx._logs.slice(), all: Array.from(ctx.generatedAddresses || []) }; };
      const evm = await run("m/44'/60'/0'/0/0", 2);
      eq(evm.rows.length, 2); eq(evm.rows.map(r => r.attrs['data-addr']), [0, 1].map(i => ethers.HDNodeWallet.fromPhrase(PHRASE, undefined, "m/44'/60'/0'/0/" + i).address), 'EVM: same addresses as before');
      eq(evm.rows[0].attrs['data-key'], ethers.HDNodeWallet.fromPhrase(PHRASE, undefined, "m/44'/60'/0'/0/0").privateKey); assert.ok(/^0x[0-9a-f]{64}$/.test(evm.rows[1].attrs['data-key']));
      const sol = await run("m/44'/501'/0'/0'", 3);
      eq(sol.rows.length, 3); eq(sol.rows[0].attrs['data-addr'], ADDR); eq(sol.all, [0, 1, 2].map(i => SOL.derive.fromPhrase(PHRASE, i, 'bip44change').publicKey.toBase58()));
      for (const r of sol.rows) { assert.ok(SOL.isAddress(r.attrs['data-addr'])); eq(SOL.parseSecret(r.attrs['data-key']).publicKey.toBase58(), r.attrs['data-addr']); assert.ok(!/0x/.test(r.attrs['data-key'])); }
      assert.ok(sol.rows[0].innerHTML.includes("m/44'/501'/0'/0'") && sol.rows[2].innerHTML.includes("m/44'/501'/2'/0'"), 'row titles show the Solana path per wallet');
      const legacy = await run("m/44'/501'/0'", 1); eq(legacy.rows[0].attrs['data-addr'], SOL.derive.fromPhrase(PHRASE, 0, 'bip44').publicKey.toBase58());
      const bad = await run("m/44'/501'/0'/1'", 1); eq(bad.rows.length, 0); assert.ok(bad.logs.some(l => /Solana path must be/.test(l)), 'a half-right Solana path is refused, not derived as EVM');
      const back = await run("m/44'/60'/0'/0/0", 1); eq(back.rows[0].attrs['data-addr'], evm.rows[0].attrs['data-addr'], 'EVM again after Solana'); }

    // ── wiring: one early branch each, the EVM text below it stays ──
    { const bc = rd(T + 'multikey-balance-check.js'), p2k = rd(T + 'phrase-to-keys-and-copy-helpers.js'), k2a = rd(T + 'key-to-address-conversion.js'), A = 'scripts/features/transfer/';
      assert.ok(bc.indexOf('window.ThSol.isBalanceCheck()') > 0 && bc.indexOf('window.ThSol.isBalanceCheck()') < bc.indexOf("const rpcUrl = document.getElementById('rpcUrlBalanceCheck')"), 'Solana branch comes before the EVM RPC checks');
      assert.ok(bc.includes('const wallet = new ethers.Wallet(item);') && bc.includes('ethers.formatEther(totalBalance)') && bc.includes('ethers.isAddress(tokenAddress)'), 'EVM Balance Check text is intact');
      assert.ok(p2k.includes('window.ThSol.phrasePath(derivationPath)') && p2k.includes("ethers.HDNodeWallet.fromMnemonic(mnemonicObj, modifiedPath)") && p2k.includes('rootNode.derivePath(modifiedPath.slice(2))'));
      assert.ok(k2a.includes('window.ThSol.keyAddresses(input)') && k2a.includes('new ethers.Wallet(key)'));
      assert.ok(rd(A + 'balance-check-ui-sync.js').includes('window.ThSol.isBalanceCheck()') && rd(A + 'key-address-tools-ui-sync.js').includes("id === 'derivationPath'"));
      const idx = fs.readFileSync(path.join(root, '..', 'html-src', 'index.src.html'), 'utf8'); assert.ok(idx.indexOf('transfer-hub/key-to-address-conversion.js') < idx.indexOf('transfer-hub/transfer-hub-solana.js') && idx.indexOf('sol-tokens.js') < idx.indexOf('transfer-hub-solana.js'));
      // every other Transfer Hub tool is EVM-only: none of their files may mention the Solana adapter or the picker list
      const allowed = new Set(['transfer-hub-solana.js', 'multikey-balance-check.js', 'phrase-to-keys-and-copy-helpers.js', 'key-to-address-conversion.js']);
      for (const f of fs.readdirSync(path.join(root, 'scripts/features/transfer/transfer-hub')).filter(n => n.endsWith('.js') && !allowed.has(n))) {
        const t = rd(T + f); assert.ok(!/ThSol|getPickerChains\(|isFamilyChain\(/.test(t), 'EVM-only tool file mentions Solana: ' + f); }
      for (const f of fs.readdirSync(path.join(root, 'scripts/features/transfer')).filter(n => n.endsWith('.js') && !['balance-check-ui-sync.js', 'key-address-tools-ui-sync.js'].includes(n))) assert.ok(!/ThSol/.test(rd(A + f)), f);
      // the adapter itself: read-only, no signing, no secret in storage / logs, textContent only for network text
      const th = rd(T + 'transfer-hub-solana.js').replace(/\/\/.*$/gm, '');
      assert.ok(!/sendRaw|signTransaction|keypairFor|localStorage|sessionStorage|console\.|innerHTML/.test(th), 'ThSol never signs, stores or logs');
    }
    global.document = realDoc; delete global.ThSol;
  }

  // ══ no Solana script may log secret material ══
  for (const f of fs.readdirSync(path.join(root, 'scripts/features/solana')).filter(n => n.endsWith('.js'))) {
    const text = fs.readFileSync(path.join(root, 'scripts/features/solana', f), 'utf8');
    for (const line of text.split('\n').filter(l => /console\.(log|info|debug|warn|error)/.test(l))) assert.ok(!/secret|phrase|mnemonic|keypair|seed|private/i.test(line), f + ' logs sensitive data: ' + line.trim());
  }

  // ══ P15: no separate Solana screens left, no dead Solana CSS, light mode + labels for the few added elements ══
  {
    const H = f => fs.readFileSync(path.join(root, '..', 'html-src', f), 'utf8'), rd = f => fs.readFileSync(path.join(root, f), 'utf8');
    const idx = H('index.src.html');
    for (const gone of ['sol-send.js', 'sol-swap-ui.js', 'sol-bridge-ui.js', 'sol-send-overlays', 'sol-swap-overlays', 'sol-bridge-overlays', 'sol-home-overlays', 'sol-swap.css', 'sol-bridge.css']) assert.ok(!idx.includes(gone), 'P15: ' + gone + ' is gone');
    eq(fs.readdirSync(path.join(root, '..', 'html-src/partials/solana')).join(','), 'sol-wallet-overlays.html', 'P15: only the shared confirm sheet partial is left');
    const pw = H('partials/solana/sol-wallet-overlays.html');
    eq((pw.match(/ id="/g) || []).length, 5, 'P15: the partial is the confirm sheet only'); assert.ok(/role="dialog"[^>]*aria-modal="true"[^>]*aria-label=/.test(pw));
    // every sol-* class in the Solana CSS is used by a script or partial (no dead rules)
    const srcs = [];
    const walk = (d, re) => { for (const n of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, n.name); if (n.isDirectory()) walk(p, re); else if (re.test(n.name)) srcs.push(fs.readFileSync(p, 'utf8')); } };
    walk(path.join(root, 'scripts'), /\.js$/); walk(path.join(root, '..', 'html-src'), /\.html$/);
    const all = srcs.join('\n');
    for (const f of fs.readdirSync(path.join(root, 'styles/features/solana'))) {
      for (const c of new Set((rd('styles/features/solana/' + f).match(/\.sol-[a-zA-Z0-9_-]+/g) || []).map(x => x.slice(1)))) assert.ok(new RegExp('(^|[^a-zA-Z0-9_-])' + c + '($|[^a-zA-Z0-9_-])').test(all), 'P15: unused CSS class ' + c + ' in ' + f);
    }
    // no "not available for Solana yet" text or guard anywhere
    assert.ok(!/available for Solana yet|SOL\.home\.notYet/.test(all), 'P15: no "not available for Solana yet" left');
    // light mode: the purple tint has a light-mode rule; the Solana rows use the class, not an inline colour
    const lm = rd('styles/base/light-mode-theme-overrides.css');
    for (const c of ['sol-tint', 'sol-chip', 'sol-cf-link', 'sol-send-note .material-icons-round', 'sol-sheet-ov']) assert.ok(lm.includes('body.light-mode .' + c), 'P15: light mode rule for ' + c);
    assert.ok(!/color:#c4a1ff/.test(rd('scripts/features/solana/sol-wallets-ui.js')), 'P15: no inline purple text colour (light mode cannot override it)');
    // accessibility of the few added elements
    assert.ok(/id="receive-net-select"[^>]*aria-label="Network"/.test(H('partials/receive-and-address-list.html')), 'P15: Receive network select has a label');
    for (const [f, id] of [['partials/page-swap.html', 'sw-sol-notes'], ['partials/sw-confirm-modal.html', 'sw-conf-sol-notes'], ['partials/send-flow/send-confirm.html', 'csheet-sol-notes'], ['partials/send-flow/send-overlay.html', 'send-sol-notes'], ['partials/swap-bridge-modals/br-confirm-modal.html', 'brc-sol-notes']]) {
      assert.ok(new RegExp('id="' + id + '"[^>]*aria-live="polite"').test(H(f)), 'P15: ' + id + ' is announced');
    }
    assert.ok(/id="sw-conf-sol-status"[^>]*role="status"/.test(H('partials/sw-confirm-modal.html')));
    // EVM screens keep the pre-PR-12 text: the Create note markup is the old one, the Solana wording is set only with the family on
    const OLD = 'Each wallet gets its own recovery phrase. Keys stay on this device.';
    assert.ok(H('partials/wallet-group-import-create/wg-create-overlay.html').includes('<div>' + OLD + '</div>'), 'P15: Create note markup unchanged from 0327107');
    { const node = { textContent: OLD }, realDoc = global.document, fam = SOL.family;
      global.document = Object.assign({}, realDoc, { querySelector: sel => sel === '#wg-create-overlay .wgc-note > div' ? node : null });
      SOL.family = null; SOL.ui.createNote(); eq(node.textContent, OLD, 'P15: flag off -> old Create note');
      SOL.family = fam; SOL.ui.createNote(); assert.ok(/EVM \+ Solana address/.test(node.textContent), 'P15: family on -> Create note mentions Solana');
      SOL.ui.createNote(); assert.ok(/EVM \+ Solana address/.test(node.textContent)); global.document = realDoc; }
  }

  // ══ follow-up: unknown Solana outcome is written to History as Pending and resolved from the chain; bridge icon tile ══
  {
    const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
    const SIG = '5'.repeat(88), SIG2 = '4'.repeat(88);
    let store = [], rpcAnswer = null, rendered = 0, timers = [];
    const win = { SOL: { rpc: { call: async (m, a) => { if (rpcAnswer instanceof Error) throw rpcAnswer; return rpcAnswer(m, a); } } },
      loadTxHistory: () => JSON.parse(JSON.stringify(store)), saveTxHistory: t => { store = JSON.parse(JSON.stringify(t)); }, renderTxHistory: () => { rendered++; }, updateTxMenuBadge: () => {} };
    vm.runInNewContext(rd('scripts/features/solana/sol-history.js'), { window: win, setTimeout: (f, ms) => { timers.push(ms); }, Date, Number, String, Array, Object, RegExp, Promise }, { filename: 'sol-history.js' });
    const H = win.SOL.history; assert.ok(H && H.check && H.checkSoon);
    const old = Date.now() - 11 * 60 * 1000;
    store = [
      { id: 'a', type: 'send', hash: SIG, solPending: true, timestamp: Date.now() },
      { id: 'b', type: 'swap', hash: SIG2, solPending: true, timestamp: old },
      { id: 'c', type: 'bridge', hash: SIG, pendingRecv: true, timestamp: old },        // a bridge entry is never touched here
      { id: 'd', type: 'send', hash: '0x' + 'a'.repeat(64), solPending: true, timestamp: old }, // not a Solana signature: ignored
    ];
    rpcAnswer = async (m, a) => { eq(m, 'getSignatureStatuses'); eq(JSON.stringify(a[1]), JSON.stringify({ searchTransactionHistory: true })); eq(JSON.stringify(a[0]), JSON.stringify([SIG, SIG2])); return { value: [{ confirmationStatus: 'finalized', err: null, slot: 77 }, null] }; };
    eq(await H.check(), 2, 'both pending entries resolved');
    eq(store[0].solPending, false); eq(store[0].failed, false); eq(store[0].block, 77);
    eq(store[1].solPending, false); eq(store[1].failed, true); assert.ok(store[1].solNotLanded, 'never landed after 10 minutes = failed');
    eq(store[2].pendingRecv, true, 'bridge entry untouched'); eq(store[3].solPending, true, 'non-Solana hash ignored'); assert.ok(rendered >= 1);
    // an on-chain error marks it failed; "not found yet" within 10 minutes stays pending; an RPC error changes nothing
    store = [{ id: 'e', type: 'send', hash: SIG, solPending: true, timestamp: Date.now() }, { id: 'f', type: 'swap', hash: SIG2, solPending: true, timestamp: Date.now() }];
    rpcAnswer = async () => ({ value: [{ confirmationStatus: 'confirmed', err: { InstructionError: [0, 'x'] } }, null] });
    eq(await H.check(), 1); eq(store[0].failed, true); eq(store[0].solPending, false); eq(store[1].solPending, true, 'still pending while it may land');
    rpcAnswer = new Error('rpc down'); eq(await H.check(), 0); eq(store[1].solPending, true);
    rpcAnswer = async () => ({ value: [{ confirmationStatus: 'processed', err: null }] }); eq(await H.check(), 0, 'processed only: keep waiting'); eq(store[1].solPending, true);
    H.checkSoon(5000); eq(timers, [5000]);
    // wiring: the unknown outcome of Send and Swap is recorded as pending (only with a real signature), History shows it as Pending and checks on open
    const sd = rd('scripts/features/wallet/app-main/send-flow-solana.js'), st = rd('scripts/features/swap/swap-flow-solana-trade.js');
    assert.ok(/recordHistory\(snap, res, false, true\)/.test(sd) && /solPending: !!pending/.test(sd), 'send: unknown -> pending entry');
    assert.ok(/record\(snap, res, false, true\)/.test(st) && /solPending: !!pending/.test(st), 'swap: unknown -> pending entry');
    assert.ok(/tx\.solPending === true\) \? 'pending'/.test(rd('scripts/features/wallet/app-main/tx-history-render.js')), 'History renders solPending as Pending');
    assert.ok(/SOL\.history\.check\(\)/.test(rd('scripts/features/wallet/app-main/tx-history-store-and-status.js')), 'History open resolves pending Solana entries');
    const idx = fs.readFileSync(path.join(root, '..', 'html-src', 'index.src.html'), 'utf8');
    assert.ok(idx.indexOf('sol-rpc.js') < idx.indexOf('sol-history.js') && idx.indexOf('tx-history-store-and-status.js') !== -1, 'sol-history.js is loaded after the RPC engine');
    // bridge success card: Solana token without a logo gets a tinted letter tile; EVM tokens and logo tokens get ''
    delete global.BridgeSol; global.br = { toChain: { family: 'svm' } }; global.window = global.window || global;
    load('scripts/features/bridge/bridge-flow-solana.js'); const BSi = global.BridgeSol; assert.ok(BSi && BSi.iconHtml);
    const solTok = { symbol: 'BONK', address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', logoURI: '', sol: { native: false } };
    const tile = BSi.iconHtml(solTok, 36); assert.ok(/^<div style="width:36px;height:36px/.test(tile) && />B<\/div>$/.test(tile), 'letter tile');
    eq(BSi.iconHtml({ symbol: 'ETH', address: '0x0000000000000000000000000000000000000000', logoURI: '' }, 36), '', 'EVM token: not handled here');
    eq(BSi.iconHtml(Object.assign({}, solTok, { logoURI: 'https://x/y.png' }), 36), '', 'token with a logo: existing helper');
    const evilTok = { symbol: '<img src=x onerror=alert(1)>', address: 'x', sol: {} }; assert.ok(!/<img|onerror/.test(BSi.iconHtml(evilTok, 36)), 'markup in a symbol never reaches the tile');
    assert.ok(/_bsoSol && _bsoSol\(br\.fromToken, 36\)\) \|\| _tiHtml\(br\.fromToken, 36\)/.test(rd('scripts/features/bridge/execute/bridge-success-overlay.js')), 'success card tries the Solana tile first, EVM helper after');
    delete global.br;
  }

  console.log('sol-selftest: all checks passed');
  process.exit(0);   // timers the Send / Home code armed during the tests (delayed refreshes) must not run after the mini DOM is gone
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
