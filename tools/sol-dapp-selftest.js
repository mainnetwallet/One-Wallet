// Offline self-test for the Solana dApp browser (P6): node tools/sol-dapp-selftest.js
// Real vendored ethers + solana web3, the real OneCrypto + encrypted store, the real sol-ed25519 / sol-dapp /
// sol-dapp-ui scripts and the real injected provider (frontend/dapp/sol-provider.js), wired together the way
// InAppBrowserActivity wires them (token check, request ids, resolve / reject callbacks). Only the network (RPC) and the
// native confirm sheet are mocks: the sheet's Approve / Reject are called by the test. Signatures are verified with node's
// own crypto. Never put real keys in here: the "abandon … about" phrase is public.
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert'), nc = require('crypto');
const root = path.join(__dirname, '..', 'frontend');
global.window = global; global.self = global;
if (!global.crypto || !global.crypto.subtle) global.crypto = nc.webcrypto;
const backing = {};
global.localStorage = { getItem: k => (k in backing ? backing[k] : null), setItem: (k, v) => { backing[k] = String(v); }, removeItem: k => { delete backing[k]; } };
const load = f => vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
for (const f of ['vendor/ethers.umd.min.js', 'vendor/solana-web3.iife.min.js', 'scripts/features/wallet/app-main/one-crypto.js', 'scripts/shared/chain-families.js',
  'scripts/features/solana/sol-core.js', 'scripts/features/solana/sol-base58.js', 'scripts/features/solana/sol-derive.js', 'scripts/features/solana/sol-rpc.js',
  'scripts/features/solana/sol-store.js', 'scripts/features/solana/sol-tx.js', 'scripts/features/solana/sol-ed25519.js', 'scripts/features/solana/sol-dapp.js']) load(f);

const SOL = global.SOL, W = global.solanaWeb3, S = SOL.store, D = SOL.dapp, P = SOL.PROGRAMS;
const eq = (a, b, m) => assert.deepStrictEqual(a, b, m);
const rejects = async (p, code, msg) => {
  try { await p; } catch (e) { if (code) assert.strictEqual(e.code, code, (msg || '') + ' (got ' + e.code + ': ' + e.message + ')'); return e; }
  assert.fail((msg || 'expected rejection') + ' — resolved instead');
};
const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const verify = (addr, msg, sig) => nc.verify(null, Buffer.from(msg), nc.createPublicKey({ key: Buffer.concat([SPKI, Buffer.from(SOL.b58.decode(addr))]), format: 'der', type: 'spki' }), Buffer.from(sig));
const b64 = u => Buffer.from(u).toString('base64');
const fromB64 = s => new Uint8Array(Buffer.from(s, 'base64'));
const gen = () => W.Keypair.generate().publicKey;
const BH = gen().toBase58();
const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const ix = (program, keys, data) => new W.TransactionInstruction({ programId: new W.PublicKey(program), keys: keys.map(([k, s, w]) => ({ pubkey: new W.PublicKey(k), isSigner: !!s, isWritable: !!w })), data: Buffer.from(data) });
const legacy = (payer, ixs) => { const t = new W.Transaction({ feePayer: new W.PublicKey(payer), recentBlockhash: BH }); ixs.forEach(i => t.add(i)); return t; };
const ser = t => new Uint8Array(t.serialize({ requireAllSignatures: false, verifySignatures: false }));
const v0 = (payer, ixs) => new W.VersionedTransaction(new W.TransactionMessage({ payerKey: new W.PublicKey(payer), recentBlockhash: BH, instructions: ixs }).compileToV0Message());
const transfer = (from, to, lamports) => W.SystemProgram.transfer({ fromPubkey: new W.PublicKey(from), toPubkey: new W.PublicKey(to), lamports });

(async () => {
  // ══ ed25519: RFC 8032 vector + node crypto, both code paths ══
  {
    const seed = Buffer.from('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60', 'hex');
    const pub = Buffer.from('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a', 'hex');
    const sk = new Uint8Array(Buffer.concat([seed, pub]));
    const exp = 'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b';
    eq(Buffer.from(await SOL.ed25519.sign(sk, new Uint8Array(0), { soft: true })).toString('hex'), exp, 'RFC 8032 test 1 (software path)');
    eq(Buffer.from(await SOL.ed25519.sign(sk, new Uint8Array(0))).toString('hex'), exp, 'RFC 8032 test 1 (native path when present)');
    for (let i = 0; i < 12; i++) {
      const { privateKey, publicKey } = nc.generateKeyPairSync('ed25519');
      const s = privateKey.export({ format: 'der', type: 'pkcs8' }).slice(-32), p = publicKey.export({ format: 'der', type: 'spki' }).slice(-32);
      const m = nc.randomBytes(i * 17), key = new Uint8Array(Buffer.concat([s, p])), ref = nc.sign(null, m, privateKey).toString('hex');
      eq(Buffer.from(await SOL.ed25519.sign(key, new Uint8Array(m), { soft: true })).toString('hex'), ref, 'soft == node #' + i);
      eq(Buffer.from(await SOL.ed25519.sign(key, new Uint8Array(m))).toString('hex'), ref, 'auto == node #' + i);
    }
    await rejects(SOL.ed25519.sign(new Uint8Array(Buffer.concat([seed, Buffer.alloc(32, 1)])), new Uint8Array(1), { soft: true }).catch(e => { e.code = 'x'; throw e; }), 'x', 'mismatched key halves refused');
    await rejects(SOL.ed25519.sign(new Uint8Array(10), new Uint8Array(1)).catch(e => { e.code = 'x'; throw e; }), 'x', 'short key refused');
  }

  // ══ store with two wallets ══
  OneCrypto.setSecret('one:master:test-D');
  assert.strictEqual(await S.loadAsync(), true);
  const kp0 = SOL.derive.fromPhrase(PHRASE, 0), kp1 = SOL.derive.fromPhrase(PHRASE, 1);
  const A0 = kp0.publicKey.toBase58(), A1 = kp1.publicKey.toBase58();
  const grp = await S.addGroup({ name: 'DappG', source: 'created', derivation: 'bip44change', wallets: [{ keypair: kp0, phrase: PHRASE, index: 0, label: 'Main' }, { keypair: kp1, phrase: PHRASE, index: 1, label: '' }] });
  S.setSelected(grp.id, 0);
  const HOST = 'dapp.example';

  // ══ engine: connections ══
  eq(D.connectionFor(HOST), null);
  eq(D.connect(HOST, A0), true); eq(D.connectionFor(HOST).address, A0);
  assert.ok(!/[0-9a-f]{64}/i.test(backing[D.CONN_KEY]) && JSON.parse(backing[D.CONN_KEY])[HOST].a === A0, 'only the address is stored');
  assert.throws(() => D.connect(HOST, gen().toBase58()), /Cannot connect/, 'an address that is not a wallet here is refused');
  assert.throws(() => D.connect('bad host', A0), /Cannot connect/); assert.throws(() => D.connect(HOST, '0x1234'), /Cannot connect/);
  D.disconnect(HOST); eq(D.connectionFor(HOST), null);
  for (let i = 0; i < 105; i++) D.connect('site' + i + '.example', A0);
  eq(Object.keys(JSON.parse(backing[D.CONN_KEY])).length, 100, 'at most 100 sites; oldest dropped');
  assert.ok(D.connectionFor('site104.example') && !D.connectionFor('site0.example'));
  D.clearConnections(); eq(D.connections(), []);
  backing[D.CONN_KEY] = '[1,2]'; eq(D.connectionFor(HOST), null, 'a corrupt store reads as empty'); backing[D.CONN_KEY] = '{not json'; eq(D.connections(), []); delete backing[D.CONN_KEY];

  // ══ engine: messages ══
  { const t = D.describeMessage(new TextEncoder().encode('Sign in to Foo\nNonce: 42')); eq([t.kind, t.text], ['text', 'Sign in to Foo\nNonce: 42']);
    const bin = D.describeMessage(new Uint8Array([0xff, 0xfe, 0x00, 0x01])); eq([bin.kind, bin.text, bin.hex], ['binary', null, 'fffe0001']);
    eq(D.describeMessage(new TextEncoder().encode('a\u0000b')).kind, 'binary', 'control characters are never shown as text');
    eq(D.describeMessage(new TextEncoder().encode('x\u202ey')).text, 'xy', 'bidi override characters are stripped from shown text');
    assert.throws(() => D.describeMessage(new Uint8Array(0)), /empty/); assert.throws(() => D.describeMessage(new Uint8Array(4097)), /too large/);
    const txBytes = legacy(A0, [transfer(A0, A1, 1)]).serializeMessage();
    eq((() => { try { D.describeMessage(new Uint8Array(txBytes)); } catch (e) { return e.code; } })(), 'txmessage', 'legacy transaction message bytes are refused');
    const v0bytes = v0(A0, [transfer(A0, A1, 1)]).message.serialize();
    eq((() => { try { D.describeMessage(v0bytes); } catch (e) { return e.code; } })(), 'txmessage', 'v0 transaction message bytes are refused');
    for (const text of ['Hello', 'Sign in', '{"a":1}', 'x'.repeat(300)]) eq(D.describeMessage(new TextEncoder().encode(text)).kind, 'text', 'ordinary text is not mistaken for a transaction: ' + text.slice(0, 8)); }

  // ══ engine: transaction analysis ══
  const OTHER = gen().toBase58(), MINT = gen().toBase58(), SRC = gen().toBase58(), DST = gen().toBase58(), DEL = gen().toBase58(), UNK = gen().toBase58();
  const an = (t, acct) => D.analyze(D.decode(t instanceof Uint8Array ? t : ser(t)), acct || A0);
  { const a = an(legacy(A0, [transfer(A0, OTHER, 1500000)]));
    assert.ok(a.ok && a.feePayerIsMine && a.version === 'legacy'); eq([a.solOut, a.sol[0].to, a.flags, a.missing, a.unknown], [BigInt(1500000), OTHER, [], [], []]); eq(a.feeLamports, BigInt(5000)); eq(a.programs, ['System']);
    const b = an(v0(A0, [transfer(A0, OTHER, 7)]).serialize()); assert.ok(b.ok && b.version === 0); eq(b.solOut, BigInt(7)); }
  { const tc = an(legacy(A0, [ix(P.token, [[SRC, 0, 1], [MINT], [DST, 0, 1], [A0, 1]], Buffer.concat([Buffer.from([12]), u64(2500000), Buffer.from([6])]))]));
    eq([tc.tokens.length, tc.tokens[0].amount, tc.tokens[0].mint, tc.tokens[0].decimals, tc.tokens[0].to, tc.flags], [1, BigInt(2500000), MINT, 6, DST, []]);
    const plain = an(legacy(A0, [ix(P.token, [[SRC, 0, 1], [DST, 0, 1], [A0, 1]], Buffer.concat([Buffer.from([3]), u64(9)]))])); eq([plain.tokens[0].amount, plain.tokens[0].mint], [BigInt(9), null]);
    const notMine = an(legacy(A0, [transfer(A0, OTHER, 1), ix(P.token, [[SRC, 0, 1], [MINT], [DST, 0, 1], [OTHER, 1]], Buffer.concat([Buffer.from([12]), u64(5), Buffer.from([6])]))]));
    eq(notMine.tokens, [], 'a token transfer signed by someone else is not "yours"'); }
  { const ap = an(legacy(A0, [ix(P.token, [[SRC, 0, 1], [DEL], [A0, 1]], Buffer.concat([Buffer.from([4]), u64(1000)]))]));
    eq([ap.approvals[0].delegate, ap.approvals[0].amount, ap.flags.map(f => f.level)], [DEL, BigInt(1000), ['danger']]);
    const sa = an(legacy(A0, [ix(P.token, [[SRC, 0, 1], [A0, 1]], Buffer.concat([Buffer.from([6, 2, 1]), Buffer.from(SOL.b58.decode(OTHER))]))]));
    eq(sa.flags.map(f => f.level), ['danger']); eq(sa.authority.length, 1);
    const cl = an(legacy(A0, [ix(P.token, [[SRC, 0, 1], [A0, 0, 1], [A0, 1]], [9])])); eq([cl.closes.length, cl.flags.map(f => f.level)], [1, ['warn']]);
    const as = an(legacy(A0, [ix(P.system, [[A0, 1, 1]], Buffer.concat([Buffer.from([1, 0, 0, 0]), Buffer.from(SOL.b58.decode(UNK))]))])); eq(as.flags.map(f => f.level), ['danger'], 'Assign of the wallet account'); }
  { const u = an(legacy(A0, [ix(UNK, [[A0, 1, 1]], [1, 2, 3])])); eq([u.unknown, u.programs.length, u.flags.map(f => f.level)], [[UNK], 1, ['warn']]);
    eq(an(legacy(A0, [ix(P.memo, [[A0, 1]], Buffer.from('hello <b>memo</b>'))])).memo, 'hello <b>memo</b>', 'memo is data, kept as text (escaped later by the sheet builder)'); }
  { const cb = an(legacy(A0, [ix(P.computeBudget, [], Buffer.concat([Buffer.from([2]), Buffer.from([0x40, 0x0d, 0x03, 0x00])])), ix(P.computeBudget, [], Buffer.concat([Buffer.from([3]), u64(1000000)])), transfer(A0, OTHER, 1)]));
    eq(cb.feeLamports, BigInt(5000 + 200000), 'priority fee = ceil(limit x price / 1e6) + base'); }
  { const fp = an(legacy(OTHER, [transfer(OTHER, A0, 1), ix(UNK, [[A0, 1]], [0])])); assert.ok(fp.ok && !fp.feePayerIsMine);
    assert.ok(fp.flags.some(f => /fee is paid by another/i.test(f.text)));
    const sigNeeded = legacy(OTHER, [ix(UNK, [[A0, 1], [OTHER, 1, 1]], [0])]); eq(an(sigNeeded).missing, [OTHER], 'the fee payer has not signed yet');
    const notSigner = an(legacy(OTHER, [transfer(OTHER, A0, 1)])); eq([notSigner.ok, typeof notSigner.reason], [false, 'string'], 'a transaction that does not need us is refused'); }
  for (const bad of [new Uint8Array([1, 2, 3]), new Uint8Array(1233), '', '!!!notbase64', 12]) assert.throws(() => D.decode(bad), e => e.code === 'badtx', 'decode refuses ' + String(bad).slice(0, 12));
  eq(D.analyze({}, A0).ok, false);

  // ══ engine: simulate ══
  { const o = SOL.rpc.simulate; const t = D.decode(ser(legacy(A0, [transfer(A0, OTHER, 1)])));
    SOL.rpc.simulate = async () => ({ err: null, unitsConsumed: 300 }); eq(await D.simulate(t), { ok: true, error: null, units: 300 });
    SOL.rpc.simulate = async () => ({ err: { InstructionError: [0, { Custom: 1 }] } }); { const r = await D.simulate(t); eq(r.ok, false); assert.ok(typeof r.error === 'string' && !/Custom/.test(r.error), 'raw node text is not echoed'); }
    SOL.rpc.simulate = async () => ({ err: 'BlockhashNotFound' }); assert.ok(/too old/.test((await D.simulate(t)).error));
    SOL.rpc.simulate = async () => { throw new Error('offline'); }; eq((await D.simulate(t)).ok, null);
    SOL.rpc.simulate = o; }

  // ══ engine: signing ══
  { const sig = await D.signMessage(A0, new TextEncoder().encode('hello')); eq(sig.length, 64); assert.ok(verify(A0, Buffer.from('hello'), sig), 'detached signature verifies');
    await rejects(D.signMessage(A0, new Uint8Array(txBytesFor())), 'txmessage', 'signMessage refuses transaction bytes even if the sheet was skipped'); }
  function txBytesFor() { return legacy(A0, [transfer(A0, A1, 1)]).serializeMessage(); }
  { const t = D.decode(ser(legacy(A0, [transfer(A0, OTHER, 5)]))); const raw = D.signTransaction(A0, t); const back = W.VersionedTransaction.deserialize(raw);
    assert.ok(verify(A0, back.message.serialize(), back.signatures[0]), 'transaction signature verifies'); }
  { const t = D.decode(ser(legacy(OTHER, [ix(UNK, [[A0, 1], [OTHER, 1, 1]], [0])]))); const raw = D.signTransaction(A0, t); const back = W.VersionedTransaction.deserialize(raw);
    assert.ok(back.signatures[0].every(x => x === 0), 'the other signer slot (fee payer) is left empty'); assert.ok(verify(A0, back.message.serialize(), back.signatures[1]));
    await rejects(D.signAndSend(A0, D.decode(ser(legacy(OTHER, [ix(UNK, [[A0, 1], [OTHER, 1, 1]], [0])])))), 'partial', 'a transaction that still lacks a signature is never broadcast'); }
  await rejects((async () => D.signTransaction(A0, D.decode(ser(legacy(OTHER, [transfer(OTHER, A0, 1)])))))(), 'unsafe', 'not our transaction');
  { const sent = []; const o = { s: SOL.rpc.sendRaw, g: SOL.rpc.getStatuses };
    SOL.rpc.sendRaw = async (b, opts) => { sent.push([b, opts]); return 'SIGNATURE1'; };
    eq(await D.signAndSend(A0, D.decode(ser(legacy(A0, [transfer(A0, OTHER, 5)])))), 'SIGNATURE1'); eq(sent[0][1], { skipPreflight: false }, 'preflight is always on');
    SOL.rpc.sendRaw = async () => { throw new Error('timeout'); }; SOL.rpc.getStatuses = async () => [{ confirmationStatus: 'processed' }];
    assert.ok(/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(await D.signAndSend(A0, D.decode(ser(legacy(A0, [transfer(A0, OTHER, 6)]))))), 'a network error after the node saw it still returns the signature');
    SOL.rpc.getStatuses = async () => [null]; await rejects(D.signAndSend(A0, D.decode(ser(legacy(A0, [transfer(A0, OTHER, 7)])))).catch(e => { e.code = 'x'; throw e; }), 'x');
    SOL.rpc.sendRaw = o.s; SOL.rpc.getStatuses = o.g; }
  { OneCrypto.setSecret('one:master:other'); S.clearCache(); await rejects(D.signMessage(A0, new TextEncoder().encode('x')), 'locked', 'locked wallet cannot sign');
    await rejects((async () => D.signTransaction(A0, D.decode(ser(legacy(A0, [transfer(A0, OTHER, 1)])))))(), 'locked');
    OneCrypto.setSecret('one:master:test-D'); assert.strictEqual(await S.loadAsync(), true); }

  // ══ request handler (sol-dapp-ui.js) with the real shipped provider on the page side ══
  const sheets = [], answers = [];
  global.OneAndroid = { web3Resolve: (id, json) => answers.push({ id, ok: true, v: JSON.parse(json) }), web3Reject: (id, msg) => answers.push({ id, ok: false, v: msg }), isBrowserOpen: () => true };
  global._w3sBody = spec => spec; global._openModal = o => sheets.push(o); global._w3mIsBusy = () => false; global._w3mQueuePush = (id, rej, fn) => fn();
  load('scripts/features/solana/sol-dapp-ui.js');
  assert.strictEqual(typeof window.oneHandleSolanaRequest, 'function');
  const call = (m, p, host) => window.oneHandleSolanaRequest(1000 + answers.length + sheets.length, m, JSON.stringify([p]), host === undefined ? HOST : host);
  const last = () => answers[answers.length - 1];
  const reset = () => { sheets.length = 0; answers.length = 0; };
  const rowOf = (sheet, label) => (sheet.bodyHtml.rows.find(r => r[0] === label) || [])[1];
  const mkSim = r => { SOL.rpc.simulate = async () => r; };

  { reset(); // not connected / locked / unsupported / switched off
    await call('sol_signMessage', { message: b64(Buffer.from('x')) }); eq([last().ok, JSON.parse(last().v).code], [false, 4100]); eq(sheets.length, 0, 'no sheet for a site that is not connected');
    await call('sol_connect', { onlyIfTrusted: true }); eq(JSON.parse(last().v).code, 4100, 'silent connect for an unknown site is refused');
    await call('sol_nope', {}); eq(JSON.parse(last().v).code, 4100, 'unsupported methods need a connection first');
    await call('sol_disconnect', {}); eq(last().ok, true);
    OneCrypto.setSecret('one:master:other'); S.clearCache(); await call('sol_connect', {}); eq(JSON.parse(last().v).code, 4100); eq(sheets.length, 0, 'locked wallet: nothing is shown');
    OneCrypto.setSecret('one:master:test-D'); await S.loadAsync();
    await call('sol_connect', {}, ''); eq(last().ok, false, 'a request without a site is refused');
    S.clearSelected(); await call('sol_connect', {}); assert.ok(/no Solana wallet/i.test(last().v)); S.setSelected(grp.id, 0);
    SOL.enabled = () => false; await call('sol_connect', {}); eq(JSON.parse(last().v).code, 4200); delete SOL.enabled; reset(); }

  { reset(); // connect: reject, then approve
    await call('sol_connect', {}); eq(sheets.length, 1); eq(sheets[0].actionLabel, 'Connect wallet'); eq(rowOf(sheets[0], 'Address'), A0); assert.ok(/Main/.test(rowOf(sheets[0], 'Wallet')));
    sheets[0].onReject(); eq(last().v, 'User rejected the request'); eq(D.connectionFor(HOST), null, 'rejected: not connected');
    await call('sol_connect', {}); await sheets[1].onApprove(); eq(last().v, { publicKey: A0 }); eq(D.connectionFor(HOST).address, A0);
    const n = answers.length; await call('sol_connect', {}); eq(answers.length, n + 1); eq(sheets.length, 2, 'already connected: answered at once, no sheet');
    await call('sol_connect', { onlyIfTrusted: true }); eq(last().v, { publicKey: A0 });
    S.setSelected(grp.id, 1); await call('sol_connect', {}); eq(last().v, { publicKey: A0 }, 'switching the selected wallet does not silently change a connected site'); S.setSelected(grp.id, 0); }

  { reset(); // sign message
    await call('sol_signMessage', { message: b64(Buffer.from('Sign in to Foo')) }); eq(sheets.length, 1); const sh = sheets[0];
    eq([sh.approveLabel, sh.tone, rowOf(sh, 'Message')], ['Sign', 'info', 'Sign in to Foo']); eq(sh.siteHost, HOST);
    await sh.onApprove(); const r = last().v; eq(r.publicKey, A0); assert.ok(verify(A0, Buffer.from('Sign in to Foo'), fromB64(r.signature)));
    await call('sol_signMessage', { message: b64(Buffer.from([0xff, 0xfe, 0x01])) }); eq([sheets[1].tone, sheets[1].approveLabel, rowOf(sheets[1], 'Message (hex)')], ['warn', 'Sign anyway', 'fffe01']);
    const n = sheets.length; await call('sol_signMessage', { message: b64(legacy(A0, [transfer(A0, OTHER, 1)]).serializeMessage()) }); eq(sheets.length, n, 'a transaction disguised as a message gets no sheet'); eq(last().ok, false); assert.ok(/actually a transaction/.test(last().v));
    await call('sol_signMessage', { message: '***' }); eq(last().ok, false); await call('sol_signMessage', {}); eq(last().ok, false); }

  { reset(); // sign transaction
    mkSim({ err: null, unitsConsumed: 1 });
    await call('sol_signTransaction', { transaction: b64(ser(legacy(A0, [transfer(A0, OTHER, 1500000000)]))) }); const sh = sheets[0];
    eq([sh.tone, sh.approveLabel, sh.actionLabel, rowOf(sh, 'Sends').split('\n')[0]], ['info', 'Sign', 'Sign transaction', '1.5 SOL']); eq(sh.bodyHtml.fee, 'Network fee ≈ 0.000005 SOL'); assert.ok(sh.bodyHtml.checks[0][0] && sh.bodyHtml.checks[1][0]);
    await sh.onApprove(); { const back = W.VersionedTransaction.deserialize(fromB64(last().v.signedTransaction)); assert.ok(verify(A0, back.message.serialize(), back.signatures[0])); }
    // danger: approval + failing simulation + unknown program
    mkSim({ err: 'InsufficientFundsForFee' });
    await call('sol_signTransaction', { transaction: b64(ser(legacy(A0, [ix(P.token, [[SRC, 0, 1], [DEL], [A0, 1]], Buffer.concat([Buffer.from([4]), u64(5)])), ix(UNK, [[A0, 1]], [1])]))) });
    { const d = sheets[1]; eq([d.tone, d.approveLabel], ['danger', 'Sign anyway']); assert.ok(/spend your tokens|spend/i.test(rowOf(d, 'Token access')) && d.bodyHtml.checks.every(c => !c[0]) && /Not enough SOL/.test(d.bodyHtml.note)); }
    mkSim(null); await call('sol_signTransaction', { transaction: b64(ser(legacy(A0, [transfer(A0, OTHER, 1)]))) }); eq(sheets[2].tone, 'warn', 'could not be simulated -> warn, not danger');
    // refusals
    const n = sheets.length;
    await call('sol_signTransaction', { transaction: b64(ser(legacy(OTHER, [transfer(OTHER, A0, 1)]))) }); eq([last().ok, sheets.length], [false, n]); assert.ok(/does not need your signature/.test(last().v));
    await call('sol_signTransaction', { transaction: b64(new Uint8Array(2000)) }); eq(last().ok, false); await call('sol_signTransaction', { transaction: 5 }); eq(last().ok, false); await call('sol_signTransaction', {}); eq(last().ok, false);
    // approve after the site was disconnected in the meantime
    mkSim({ err: null }); await call('sol_signTransaction', { transaction: b64(ser(legacy(A0, [transfer(A0, OTHER, 2)]))) }); const late = sheets[sheets.length - 1];
    D.disconnect(HOST); await assert.rejects(late.onApprove(), /no longer connected/); D.connect(HOST, A0); }

  { reset(); mkSim({ err: null }); // sign all / sign and send
    const txs = [1, 2, 3].map(i => b64(ser(legacy(A0, [transfer(A0, OTHER, i)]))));
    await call('sol_signAllTransactions', { transactions: txs }); eq([sheets[0].actionLabel, rowOf(sheets[0], 'Transactions'), rowOf(sheets[0], 'Sends').split('\n')[0]], ['Sign 3 transactions', '3', '0.000000006 SOL']);
    await sheets[0].onApprove(); eq(last().v.signedTransactions.length, 3);
    const n = sheets.length; await call('sol_signAllTransactions', { transactions: Array(11).fill(txs[0]) }); eq([last().ok, sheets.length], [false, n]); await call('sol_signAllTransactions', { transactions: [] }); eq(last().ok, false);
    await call('sol_signAllTransactions', { transactions: [txs[0], b64(ser(legacy(OTHER, [transfer(OTHER, A0, 1)])))] }); eq([last().ok, sheets.length], [false, n], 'one bad transaction in a batch refuses the whole batch');
    const o = SOL.rpc.sendRaw; SOL.rpc.sendRaw = async () => 'SENTSIG';
    await call('sol_signAndSendTransaction', { transaction: txs[0], options: { skipPreflight: true } }); eq([sheets[sheets.length - 1].actionLabel, sheets[sheets.length - 1].approveLabel], ['Send transaction', 'Send']);
    await sheets[sheets.length - 1].onApprove(); eq(last().v, { signature: 'SENTSIG' });
    const m = sheets.length; await call('sol_signAndSendTransaction', { transaction: b64(ser(legacy(OTHER, [ix(UNK, [[A0, 1], [OTHER, 1, 1]], [0])]))) }); eq([last().ok, sheets.length], [false, m], 'cannot send a transaction that is still missing a signature'); SOL.rpc.sendRaw = o; }

  { reset(); D.disconnect(HOST); await call('sol_signMessage', { message: b64(Buffer.from('x')) }); eq(JSON.parse(last().v).code, 4100); }

  // ══ the shipped provider, driven through a bridge that behaves like InAppBrowserActivity ══
  {
    const providerSrc = rd('dapp/sol-provider.js'); new vm.Script(providerSrc);   // parses
    const ORIGIN = 'https://' + HOST, TOKEN = nc.randomBytes(16).toString('hex');
    const inject = (origin, token) => vm.runInThisContext(providerSrc.split('__ONE_BRIDGE_TOKEN__').join(token).split('__ONE_ORIGIN__').join(JSON.stringify(origin)));   // Java's String.replace replaces every occurrence
    const evs = {}; global.location = { origin: ORIGIN };
    global.addEventListener = (n, f) => { (evs[n] = evs[n] || []).push(f); }; global.dispatchEvent = e => { (evs[e.type] || []).slice().forEach(f => f(e)); return true; };
    const wallets = []; const api = { register: w => { wallets.push(w); return () => {}; } };
    global.addEventListener('wallet-standard:register-wallet', e => e.detail(api));   // a dApp that was listening already
    // bridge: token check + id table like dispatchWeb3Request, answers back into the page
    const pending = new Map(); let nextReq = 5000, dropped = 0; const handled = [];
    global.OneWeb3Bridge = { handleRequest: (token, pageId, method, paramsJson) => {
      if (token !== TOKEN) { dropped++; return; }
      const reqId = nextReq++; pending.set(reqId, pageId); handled.push(method);
      window.oneHandleSolanaRequest(reqId, method, paramsJson, HOST);
    } };
    global.OneAndroid.web3Resolve = (id, json) => { const pg = pending.get(id); pending.delete(id); global._oneW3Resolve(pg, json); };
    global.OneAndroid.web3Reject = (id, msg) => { const pg = pending.get(id); pending.delete(id); global._oneW3Reject(pg, msg); };
    const approve = async () => { const sh = sheets.pop(); assert.ok(sh, 'a sheet is waiting'); await sh.onApprove(); };
    const waitSheet = async () => { for (let i = 0; i < 200 && !sheets.length; i++) await new Promise(r => setTimeout(r, 5)); assert.ok(sheets.length, 'a sheet appeared'); };
    reset(); mkSim({ err: null }); D.clearConnections();

    // wrong origin: nothing installed
    inject('https://evil.example', TOKEN); assert.ok(!window.solana && !window._oneSolInjected && wallets.length === 0, 'a document of another origin gets no provider');
    inject(ORIGIN, TOKEN);
    assert.ok(window.solana && window.solana.isOneWallet === true && window.solana.isPhantom === false); assert.ok(window.phantom && window.phantom.solana === window.solana);
    eq(wallets.length, 1, 'registered with the Wallet Standard'); const w = wallets[0];
    eq([w.name, w.chains, w.accounts.length], ['One Wallet', ['solana:mainnet'], 0]); eq(Object.keys(w.features).sort(), ['solana:signAndSendTransaction', 'solana:signMessage', 'solana:signTransaction', 'standard:connect', 'standard:disconnect', 'standard:events']);
    inject(ORIGIN, TOKEN); eq(wallets.length, 1, 'a second injection does nothing');
    { const late = []; global.dispatchEvent(Object.assign(new Event('wallet-standard:app-ready'), { detail: { register: x => { late.push(x); } } })); eq(late.length, 1, 'a dApp that starts later gets the wallet via app-ready'); }
    assert.ok(/^data:image\/svg\+xml;base64,/.test(w.icon));

    // not connected yet
    await assert.rejects(window.solana.signMessage(new Uint8Array([1])), e => e.code === 4100);
    // Wallet Standard connect: rejected, then approved
    const changes = []; const off = w.features['standard:events'].on('change', e => changes.push(e.accounts.map(a => a.address)));
    { const p = w.features['standard:connect'].connect(); await waitSheet(); sheets.pop().onReject(); await assert.rejects(p, e => e.code === 4001 && /rejected/i.test(e.message)); }
    { const p = w.features['standard:connect'].connect(); await waitSheet(); await approve(); const r = await p; eq(r.accounts.map(a => a.address), [A0]); eq(Array.from(r.accounts[0].publicKey), Array.from(SOL.b58.decode(A0)));
      eq(r.accounts[0].chains, ['solana:mainnet']); assert.ok(r.accounts[0].features.includes('solana:signMessage')); eq(changes, [[A0]]); eq(window.solana.publicKey.toBase58(), A0); assert.ok(window.solana.isConnected);
      assert.ok(window.solana.publicKey.equals(A0) && window.solana.publicKey.toString() === A0 && window.solana.publicKey.toBytes().length === 32); }
    // Wallet Standard signMessage / signTransaction (bytes in, bytes out)
    { const acct = w.accounts[0], msg = new TextEncoder().encode('ws message');
      const p = w.features['solana:signMessage'].signMessage({ account: acct, message: msg }); await waitSheet(); await approve(); const [o] = await p;
      assert.ok(verify(A0, msg, o.signature) && eq(Array.from(o.signedMessage), Array.from(msg)) === undefined, 'signMessage output');
      const txb = ser(legacy(A0, [transfer(A0, OTHER, 11)])); const p2 = w.features['solana:signTransaction'].signTransaction({ account: acct, transaction: txb }); await waitSheet(); await approve(); const [t] = await p2;
      { const back = W.VersionedTransaction.deserialize(t.signedTransaction); assert.ok(verify(A0, back.message.serialize(), back.signatures[0])); }
      const p3 = w.features['solana:signTransaction'].signTransaction({ account: acct, transaction: txb }, { account: acct, transaction: ser(legacy(A0, [transfer(A0, OTHER, 12)])) }); await waitSheet(); eq(sheets[0].actionLabel, 'Sign 2 transactions'); await approve(); eq((await p3).length, 2);
      const so = SOL.rpc.sendRaw; SOL.rpc.sendRaw = async () => SOL.b58.encode(new Uint8Array(64).fill(7));
      const p4 = w.features['solana:signAndSendTransaction'].signAndSendTransaction({ account: acct, transaction: txb }); await waitSheet(); await approve(); const [s] = await p4; eq(Array.from(s.signature), Array.from(new Uint8Array(64).fill(7)), 'signature returned as bytes'); SOL.rpc.sendRaw = so;
      await assert.rejects(w.features['solana:signMessage'].signMessage({ account: { address: A1 }, message: msg }), e => e.code === 4100, 'an account the site was not given'); }
    // window.solana (Phantom-style), including real web3.js Transaction objects from the page
    { const ev = []; window.solana.on('accountChanged', () => ev.push('chg')); window.solana.on('disconnect', () => ev.push('dis'));
      const msg = new TextEncoder().encode('legacy api'); const p = window.solana.signMessage(msg); await waitSheet(); await approve(); const r = await p; assert.ok(verify(A0, msg, r.signature) && r.publicKey.toBase58() === A0);
      const tx = legacy(A0, [transfer(A0, OTHER, 21)]); const p2 = window.solana.signTransaction(tx); await waitSheet(); await approve(); const signed = await p2;
      assert.ok(signed instanceof W.Transaction && signed.signatures[0].signature && verify(A0, signed.serializeMessage(), signed.signatures[0].signature), 'a legacy Transaction comes back as a Transaction, signed');
      const vt = v0(A0, [transfer(A0, OTHER, 22)]); const p3 = window.solana.signTransaction(vt); await waitSheet(); await approve(); const vs = await p3;
      assert.ok(vs instanceof W.VersionedTransaction && verify(A0, vs.message.serialize(), vs.signatures[0]), 'a VersionedTransaction comes back as one');
      const p4 = window.solana.signAllTransactions([legacy(A0, [transfer(A0, OTHER, 1)]), v0(A0, [transfer(A0, OTHER, 2)])]); await waitSheet(); await approve(); const all = await p4; assert.ok(all[0] instanceof W.Transaction && all[1] instanceof W.VersionedTransaction);
      const so = SOL.rpc.sendRaw; SOL.rpc.sendRaw = async () => 'LEGACYSIG'; const p5 = window.solana.signAndSendTransaction(legacy(A0, [transfer(A0, OTHER, 3)])); await waitSheet(); await approve(); eq((await p5).signature, 'LEGACYSIG'); SOL.rpc.sendRaw = so;
      await assert.rejects(window.solana.signMessage('not bytes'), TypeError); await assert.rejects(window.solana.signTransaction({}), TypeError);
      // a rejected request rejects with 4001
      const p6 = window.solana.signMessage(msg); await waitSheet(); sheets.pop().onReject(); await assert.rejects(p6, e => e.code === 4001);
      // reconnect is silent for a connected site
      const before = sheets.length; const rc = await window.solana.connect({ onlyIfTrusted: true }); eq([rc.publicKey.toBase58(), sheets.length], [A0, before]);
      // disconnect
      await window.solana.disconnect(); assert.ok(!window.solana.isConnected && window.solana.publicKey === null && w.accounts.length === 0); eq(ev, ['dis']); eq(D.connectionFor(HOST), null);
      eq(changes[changes.length - 1], [], 'Wallet Standard listeners hear about it'); off();
      await assert.rejects(window.solana.signMessage(msg), e => e.code === 4100); }
    // an iframe / stale page is simply not answered (token mismatch is dropped by the bridge)
    { const before = handled.length; global.OneWeb3Bridge.handleRequest('0'.repeat(32), 1, 'sol_connect', '[{}]'); eq([dropped, handled.length], [1, before]); }
    // page ids are shared with the EVM provider's counter
    { const c = window._oneW3ReqCounter; window.solana.connect({ onlyIfTrusted: true }).catch(() => {}); assert.ok(window._oneW3ReqCounter === c + 1, 'one id space for both providers'); await new Promise(r => setTimeout(r, 20)); }

    // P12: the app tells pages about a wallet change / a lock through _oneUpdate; a page that is not connected never learns an address
    { await window.solana.disconnect().catch(() => {}); eq(window.solana.isConnected, false);
      window.solana._oneUpdate(A1); assert.ok(!window.solana.isConnected && window.solana.publicKey === null && w.accounts.length === 0, 'an unconnected page ignores an address');
      const p = window.solana.connect(); await waitSheet(); await approve(); await p; eq(window.solana.publicKey.toBase58(), A0);
      const ev = []; window.solana.on('accountChanged', () => ev.push('chg')); window.solana.on('disconnect', () => ev.push('dis'));
      window.solana._oneUpdate(A1); eq([window.solana.publicKey.toBase58(), w.accounts[0].address, ev], [A1, A1, ['chg']], 'a connected page follows the new wallet');
      window.solana._oneUpdate('not an address'); window.solana._oneUpdate(12); eq(window.solana.publicKey.toBase58(), A1, 'junk is ignored');
      window.solana._oneUpdate(null); assert.ok(!window.solana.isConnected && w.accounts.length === 0); eq(ev, ['chg', 'dis'], 'null = disconnected (the app was locked)');
      window.solana._oneUpdate(A0); assert.ok(!window.solana.isConnected, 'after a lock the page stays disconnected until it asks again');
      D.clearConnections(); }
    for (const k of ['solana', 'phantom', 'location', 'OneWeb3Bridge', '_oneSolInjected', 'addEventListener', 'dispatchEvent']) delete global[k];
  }

  // ══ P12: in-app browser glue (sol-browser.js): the browser's own wallet choice, the parked connect, lock ══
  {
    Object.assign(global.OneAndroid, { web3Resolve: (id, json) => answers.push({ id, ok: true, v: JSON.parse(json) }), web3Reject: (id, msg) => answers.push({ id, ok: false, v: msg }) });   // the bridge of the provider block is gone
    reset(); D.clearConnections(); S.setSelected(grp.id, 0);
    const opened = [], pushed = []; let persisted = '';
    Object.assign(global.OneAndroid, { web3OpenSolWalletDrawer: () => opened.push(1), web3UpdateSolAccount: a => pushed.push(a), getPersistedBrowserSolWallet: () => persisted });
    delete window._oneBrowserSolAddress;
    const prevDrop = []; window._oneDropBrowserRequests = ids => prevDrop.push(ids);   // what the wallet page defines before this file loads
    load('scripts/features/solana/sol-browser.js');
    const B = SOL.browser; assert.ok(B && typeof window.getBrowserSolWalletDataJson === 'function');
    const waitFor = async f => { for (let i = 0; i < 200 && !f(); i++) await new Promise(r => setTimeout(r, 5)); assert.ok(f(), 'condition reached'); };
    const connectReq = id => window.oneHandleSolanaRequest(id, 'sol_connect', '[{}]', HOST);

    // the drawer list: same shape as the EVM one, addresses and labels only
    { const raw = window.getBrowserSolWalletDataJson(), g = JSON.parse(raw);
      eq(g.length, 1); eq([g[0].name, g[0].wallets.map(x => x.address), g[0].wallets.map(x => x.label)], ['DappG', [A0, A1], ['Main', 'Wallet 2']]);
      eq(Object.keys(g[0].wallets[0]).sort(), ['address', 'label']); assert.ok(!/abandon|secret|phrase|mnemonic/i.test(raw), 'no secret material in the list');
      SOL.enabled = () => false; eq(window.getBrowserSolWalletDataJson(), '[]', 'flag off: nothing to list'); delete SOL.enabled; }

    // no choice and two wallets: the drawer opens first, no sheet, no answer yet
    eq([B.selected(), B.walletForConnect(), B.hasWallets()], [null, null, true]);
    await connectReq(7001); eq([opened.length, sheets.length, answers.length], [1, 0, 0], 'asked in the drawer, nothing else happened');
    // a tap on a row: the parked connect continues and still shows its own Connect sheet for THAT wallet
    eq(B.pick(A1), true); await waitFor(() => sheets.length === 1);
    eq([sheets[0].actionLabel, rowOf(sheets[0], 'Address'), B.selected(), window._oneBrowserSolAddress], ['Connect wallet', A1, A1, A1]);
    await sheets[0].onApprove(); eq([last().id, last().v, D.connectionFor(HOST).address], [7001, { publicKey: A1 }, A1]);
    // a wallet the store does not know is refused and changes nothing
    eq([B.pick(gen().toBase58()), B.pick('0x1234'), B.pick(null), B.selected()], [false, false, false, A1]);
    // the choice is browser-wide: it is used for the next site without asking, and every connected site follows a new choice
    reset(); D.connect('other.example', A1);
    await window.oneHandleSolanaRequest(7002, 'sol_connect', '[{}]', 'third.example'); eq([opened.length, sheets.length], [1, 1], 'a chosen wallet needs no drawer'); eq(rowOf(sheets[0], 'Address'), A1);
    sheets.length = 0; answers.length = 0;
    eq(B.pick(A0), true); eq([D.connectionFor(HOST).address, D.connectionFor('other.example').address], [A0, A0], 'connected sites follow the new wallet');
    // the saved choice (kept by the app) is restored when the page lost it, and ignored when it is not a wallet any more
    delete window._oneBrowserSolAddress; persisted = A1; eq(B.selected(), A1); delete window._oneBrowserSolAddress; persisted = gen().toBase58(); eq(B.selected(), null); persisted = '';
    // clear: no choice, no connected site
    eq(B.clear(), true); eq([B.selected(), D.connections()], [null, []]);

    // closing the drawer without a choice rejects the parked connect (once); a newer connect supersedes an older one
    reset(); delete window._oneBrowserSolAddress; opened.length = 0;
    await connectReq(7003); eq(opened.length, 1); eq(B.drawerClosed(), true); eq([last().id, last().ok, last().v], [7003, false, 'User rejected the request']); eq(B.drawerClosed(), false, 'nothing left to reject');
    await connectReq(7004); await connectReq(7005); eq(answers.filter(a => a.id === 7004).map(a => a.v), ['Superseded by new request']); eq(B.drawerClosed(), true); eq(last().id, 7005);
    // a tab that went away takes its parked connect with it; the wallet page's own handler still runs
    await connectReq(7006); window._oneDropBrowserRequests([7006, 9]); eq(prevDrop, [[7006, 9]]); const n = answers.length; eq(B.drawerClosed(), false); eq(answers.length, n, 'dropped: never answered');
    // a drawer that cannot open answers at once instead of leaving the site waiting
    { const o = global.OneAndroid.web3OpenSolWalletDrawer; delete global.OneAndroid.web3OpenSolWalletDrawer; await connectReq(7007); eq([last().id, last().ok], [7007, false]); assert.ok(/wallet list/.test(last().v)); global.OneAndroid.web3OpenSolWalletDrawer = o; }
    // exactly one wallet: nothing to choose, no drawer
    { const oa = S.addresses; S.addresses = () => [oa()[0]]; reset(); opened.length = 0; eq([B.walletForConnect(), B.selected()], [A0, null]); await connectReq(7008); eq([opened.length, sheets.length, rowOf(sheets[0], 'Address')], [0, 1, A0]); S.addresses = oa; }
    // no wallet at all: said clearly, no drawer
    { const oa = S.addresses; S.addresses = () => []; reset(); opened.length = 0; await connectReq(7009); eq([opened.length, last().ok], [0, false]); assert.ok(/no Solana wallet/i.test(last().v)); S.addresses = oa; }
    // locking the app tells every page at once
    pushed.length = 0; SOL.emit('store:locked', {}); eq(pushed, [''], 'every page hears "disconnected" when the app locks');
    reset(); D.clearConnections(); delete window._oneBrowserSolAddress;
  }

  // ══ wiring in the real files ══
  {
    const java = fs.readFileSync(path.join(__dirname, '..', 'app/src/main/java/com/one/wallet/browser/InAppBrowserActivity.java'), 'utf8');
    const idx = rd('index.html');
    assert.ok(/SOL_PROVIDER_ASSET\s*=\s*"dapp\/sol-provider\.js"/.test(java), 'Java reads the provider asset');
    assert.ok(/loadSolProviderSource\(\)[\s\S]{0,400}replace\("__ONE_BRIDGE_TOKEN__", bridgeToken\(pageOrigin\)\)[\s\S]{0,120}replace\("__ONE_ORIGIN__", jsStr\(pageOrigin\)\)/.test(java), 'provider is injected with the page token and origin');
    assert.ok(java.indexOf('WEB3_PROVIDER_JS\n') > 0 && java.indexOf('view.evaluateJavascript(WEB3_PROVIDER_JS') < java.indexOf('loadSolProviderSource();'), 'EVM provider is still injected first');
    assert.ok(/method\.startsWith\("sol_"\)[\s\S]{0,600}oneHandleSolanaRequest/.test(java) && /oneHandleWeb3Request\(" \+ args/.test(java), 'sol_ requests go to the Solana handler, the rest to the EVM one');
    assert.ok(/"sol_connect"\.equals\(method\)/.test(java), 'a connect request is not cut by the watchdog');
    assert.ok(!/m\.put\("0x171",\s*"solana"\)/.test(java), '0x171 (PulseChain) is no longer labelled Solana');
    assert.ok(!/\[third_party|eth_requestAccounts\W+sol_/.test(java));
    for (const [a, b] of [['sol-bridge.js', 'sol-ed25519.js'], ['sol-ed25519.js', 'sol-dapp.js'], ['sol-dapp.js', 'sol-family.js'], ['web3-handle-request.js', 'sol-dapp-ui.js']]) assert.ok(idx.indexOf(a) > 0 && idx.indexOf(a) < idx.indexOf(b), a + ' before ' + b);
    eq((idx.match(/sol-dapp-ui\.js/g) || []).length, 1);
    const code = f => rd(f).split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
    const eng = code('scripts/features/solana/sol-dapp.js'), ui = code('scripts/features/solana/sol-dapp-ui.js'), prov = code('dapp/sol-provider.js'), ed = code('scripts/features/solana/sol-ed25519.js');
    assert.ok(/SOL\.store\.keypairFor\(account\)/.test(eng) && !/revealSecret|revealPhrase|parseSecret|\.secret\b|innerHTML|document\./.test(eng), 'engine: one key exit, no DOM');
    assert.ok(!/keypairFor|revealSecret|revealPhrase|parseSecret|secretKey|\.secret\b|innerHTML|document\./.test(ui), 'handler never touches a key or writes HTML');
    assert.ok(!/keypair|secret|seed|mnemonic|phrase|private/i.test(prov.replace(/\/\/.*$/gm, '')), 'the injected provider has nothing to do with keys');
    assert.ok(!/console\.(log|warn|error|info|debug)/.test(eng + ui + ed), 'engine, handler and signer do not log');
    assert.ok(/localStorage\.(getItem|setItem)\(CONN_KEY/.test(eng) && !/localStorage/.test(ui));
    // P12: in-app browser wiring (Java + bridge + wallet page); the EVM click path of the chain picker is untouched
    const bridge = fs.readFileSync(path.join(__dirname, '..', 'app/src/main/java/com/one/wallet/bridge/OneAndroidBridge.java'), 'utf8');
    const br = code('scripts/features/solana/sol-browser.js');
    for (const m of ['web3OpenSolWalletDrawer', 'web3UpdateSolAccount', 'getPersistedBrowserSolWallet']) assert.ok(new RegExp('@JavascriptInterface\\s+public \\w+ ' + m + '\\(').test(bridge), 'bridge method ' + m);
    assert.ok(/browser\.openSolWalletDrawerInBrowser\(\)/.test(bridge) && /InAppBrowserActivity\.updateSolAccountState\(address\)/.test(bridge) && /browser\.getPersistedSolWalletAddress\(\)/.test(bridge));
    assert.ok(/SOL_ADDRESS_RE\s*=\s*\n?\s*java\.util\.regex\.Pattern\.compile\("\^\[1-9A-HJ-NP-Za-km-z\]\{32,44\}\$"\)/.test(java), 'Solana addresses are validated before they are put into page JS');
    { const pick = java.slice(java.indexOf('if (!fam.isEmpty()) { if ("svm".equals(fam)) setSolFamily(true, name, logo); return; }'));
      assert.ok(pick.length < java.length, 'a family row switches the family and returns');
      assert.ok(pick.indexOf('if (solFamily) setSolFamily(false, null, null);') > 0 && pick.indexOf('if (solFamily) setSolFamily(false, null, null);') < pick.indexOf('saveSelectedChain(h, n, l);'), 'an EVM pick leaves the family first, then runs the old code'); }
    { const f = java.slice(java.indexOf('private void setSolFamily('), java.indexOf('public String getPersistedSolWalletAddress()'));
      assert.ok(f.length > 50 && !/saveSelectedChain|KEY_SELECTED_CHAIN_ID|selectedChainId\s*=|selectedChainName\s*=|selectedChainLogoURI\s*=/.test(f), 'switching the family never writes the EVM chain'); }
    assert.ok(/public void openWalletDrawerInBrowser\(\) \{ openWalletDrawer\(solFamily\); \}/.test(java) && /public void openSolWalletDrawerInBrowser\(\) \{ openWalletDrawer\(true\); \}/.test(java) && /getBrowserSolWalletDataJson/.test(java));
    assert.ok(/if \(walletDrawerSvm\) \{ onSolWalletRowTap\(addr, currentlySelected\); return; \}[\s\S]{0,40}if \(currentlySelected\) \{\s*\n\s*performWalletDeselect\(\);/.test(java), 'the Solana row tap returns before the EVM select / deselect code');
    assert.ok(/if \(!walletDrawerSvm\) startNativeValuePolling\(\)/.test(java), 'the EVM balance poll is not started for Solana rows');
    { const u = java.slice(java.indexOf('public static void updateSolAccountState('), java.indexOf('private void hideNativeWalletDrawer()'));
      assert.ok(/isValidSolAddress\(address\)\) arg = jsStr\(address\)/.test(u) && /window\.solana\._oneUpdate\(" \+ arg/.test(u) && !/ethereum/.test(u), 'only a validated address (or null) reaches the pages, and only the Solana provider is touched'); }
    assert.ok(/res -> \{ if \("true"\.equals\(res\)\) updateSolAccountState\(addr\); \}/.test(java), 'pages hear about a new wallet only when the wallet page accepted it');
    assert.ok(/SOL\.browser\.drawerClosed\(\)/.test(java) && /SOL\.browser\.pick\(/.test(java) && /SOL\.browser\.clear\(\)/.test(java));
    assert.ok(idx.indexOf('sol-dapp-ui.js') > 0 && idx.indexOf('sol-dapp-ui.js') < idx.indexOf('sol-browser.js') && (idx.match(/sol-browser\.js/g) || []).length === 1, 'sol-browser.js loads after the handler it extends');
    assert.ok(!/keypairFor|revealSecret|revealPhrase|parseSecret|secretKey|\.secret\b|innerHTML|document\.|localStorage|console\./.test(br), 'the browser glue handles addresses only');
    assert.ok(/SOL\.browser\.walletForConnect\(\)/.test(ui) && /SOL\.browser\.ask\(reqId, paramsJson, host\)/.test(ui) && /else sel = SOL\.store\.getSelected\(\)/.test(ui), 'sol_connect asks the browser first, the old path stays when the glue is absent');
  }

  console.log('sol-dapp-selftest: all checks passed');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
