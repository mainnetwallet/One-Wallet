// Offline self-test for WalletConnect on Solana (P7): node tools/sol-wc-selftest.js
// Real vendored ethers + solana web3 + WalletKit bundle (buildApprovedNamespaces), the real OneCrypto + encrypted store, and the real
// shipped wc-engine.js, wc-ui.js, sol-dapp.js, sol-dapp-ui.js and sol-walletconnect.js, wired the way index.html wires them. Only the network
// (RPC, relay) and the page (DOM, native sheet) are mocks: the sheet's Approve / Reject are called by the test. Signatures are verified with
// node's own crypto. Never put real keys in here: the "abandon … about" phrase is public.
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert'), nc = require('crypto');
const root = path.join(__dirname, '..', 'frontend');
global.window = global; global.self = global;
if (!global.crypto || !global.crypto.subtle) global.crypto = nc.webcrypto;
const backing = {};
global.localStorage = { getItem: k => (k in backing ? backing[k] : null), setItem: (k, v) => { backing[k] = String(v); }, removeItem: k => { delete backing[k]; } };
global.addEventListener = () => {};
// a tiny DOM: only what wc-ui.js reads while it draws the connect sheet
const els = {};
const el = id => els[id] || (els[id] = { id, innerHTML: '', classList: { s: new Set(), add(c) { this.s.add(c); }, remove(c) { this.s.delete(c); } }, appendChild() {}, parentNode: null, style: {} });
global.document = { getElementById: id => (id === 'wc-overlay' || id === 'wc-sheet') ? el(id) : null, createElement: () => ({ style: {} }) };
const load = f => vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
for (const f of ['vendor/ethers.umd.min.js', 'vendor/solana-web3.iife.min.js', 'vendor/walletconnect.min.js', 'scripts/features/wallet/app-main/one-crypto.js', 'scripts/shared/chain-families.js',
  'scripts/features/solana/sol-core.js', 'scripts/features/solana/sol-base58.js', 'scripts/features/solana/sol-derive.js', 'scripts/features/solana/sol-rpc.js',
  'scripts/features/solana/sol-store.js', 'scripts/features/solana/sol-tx.js', 'scripts/features/solana/sol-ed25519.js', 'scripts/features/solana/sol-dapp.js',
  'scripts/features/walletconnect/wc-engine.js', 'scripts/features/walletconnect/wc-ui.js']) load(f);

const SOL = global.SOL, W = global.solanaWeb3, S = SOL.store, D = SOL.dapp, P = SOL.PROGRAMS, ctx = global;
const eq = (a, b, m) => assert.deepStrictEqual(a, b, m);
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
const transfer = (from, to, lamports) => W.SystemProgram.transfer({ fromPubkey: new W.PublicKey(from), toPubkey: new W.PublicKey(to), lamports });
const tick = () => new Promise(r => setTimeout(r, 15));
const CAIP = SOL.CHAIN.caip2, MAIN = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';

(async () => {
  // ══ store: two Solana wallets, one EVM wallet ══
  OneCrypto.setSecret('one:master:test-P7');
  assert.strictEqual(await S.loadAsync(), true);
  const kp0 = SOL.derive.fromPhrase(PHRASE, 0), kp1 = SOL.derive.fromPhrase(PHRASE, 1);
  const A0 = kp0.publicKey.toBase58(), A1 = kp1.publicKey.toBase58();
  const grp = await S.addGroup({ name: 'WcG', source: 'created', derivation: 'bip44change', wallets: [{ keypair: kp0, phrase: PHRASE, index: 0, label: 'Main' }, { keypair: kp1, phrase: PHRASE, index: 1, label: '' }] });
  S.setSelected(grp.id, 1);
  const EVM_PK = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
  const EVM = new ethers.Wallet(EVM_PK).address;
  ctx.loadWalletGroups = () => [{ id: 'g1', name: 'Bots', keys: [EVM_PK] }];
  ctx.getAllChains = () => [{ chainId: 1 }, { chainId: 137 }];

  // ══ proposal analysis ══
  const solNs = { chains: [CAIP], methods: ['solana_signTransaction', 'solana_signMessage'], events: [] };
  let info = ctx.wcAnalyzeProposal({ requiredNamespaces: { solana: solNs }, optionalNamespaces: {} }, [1], [CAIP]);
  eq([info.solRequiredChains, info.solApprovedChains, info.solMissingRequired, info.solUnsupported, info.unsupportedNamespaces, info.missingRequired], [[CAIP], [CAIP], [], [], [], []]);
  info = ctx.wcAnalyzeProposal({ requiredNamespaces: {}, optionalNamespaces: { solana: { chains: [CAIP, 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1'], methods: ['solana_signIn'], events: ['x'] }, eip155: { chains: ['eip155:1'], methods: [], events: [] } } }, [1], [CAIP]);
  eq([info.solOptionalChains.length, info.solApprovedChains, info.solMissingRequired, info.solUnsupported, info.approvedChains], [2, [CAIP], [], [], ['eip155:1']], 'optional: only the network we have is approved; unsupported optional methods are not a problem');
  info = ctx.wcAnalyzeProposal({ requiredNamespaces: { ['solana:' + MAIN]: { methods: ['solana_signMessage'], events: [] } }, optionalNamespaces: {} }, [], [CAIP]);
  eq([info.solRequiredChains, info.solApprovedChains], [[CAIP], [CAIP]], 'per-chain key form');
  info = ctx.wcAnalyzeProposal({ requiredNamespaces: { solana: { chains: ['solana:4sGjMW1sUnHzSxGspuhpqLDx6wiyjNtZ'], methods: [], events: [] } }, optionalNamespaces: {} }, [], [CAIP]);
  eq([info.solMissingRequired, info.solApprovedChains], [['solana:4sGjMW1sUnHzSxGspuhpqLDx6wiyjNtZ'], []], 'a required Solana network we do not offer is missing');
  info = ctx.wcAnalyzeProposal({ requiredNamespaces: { solana: { chains: [CAIP], methods: ['solana_signIn', 'solana_signMessage'], events: ['chainChanged'] } }, optionalNamespaces: {} }, [], [CAIP]);
  eq(info.solUnsupported, ['solana_signIn', 'chainChanged'], 'required Solana methods / events we lack are listed');
  info = ctx.wcAnalyzeProposal({ requiredNamespaces: { solana: { chains: [CAIP], methods: ['solana_signMessage'], events: ['accountsChanged'] } }, optionalNamespaces: {} }, [], [CAIP]);
  eq(info.solUnsupported, [], 'accountsChanged is an event One Wallet can send (P13)');
  info = ctx.wcAnalyzeProposal({ requiredNamespaces: { solana: solNs, cosmos: { chains: ['cosmos:x'], methods: [], events: [] } }, optionalNamespaces: {} }, [], [CAIP]);
  eq(info.unsupportedNamespaces, ['cosmos'], 'another blockchain stays unsupported');
  info = ctx.wcAnalyzeProposal({ requiredNamespaces: { solana: solNs }, optionalNamespaces: {} }, [1]);
  eq(info.unsupportedNamespaces, ['solana'], 'no Solana networks offered (switched off / not loaded): solana stays unsupported, like before P7');
  assert.ok(ctx.wcIsUnsupported(info) && !ctx.wcIsUnsupported(ctx.wcAnalyzeProposal({ requiredNamespaces: {}, optionalNamespaces: { solana: solNs } }, [1], [CAIP])));
  eq(ctx._wcSolChains(), [CAIP], 'Solana is offered while enabled');
  const realEnabled = SOL.enabled;
  SOL.enabled = () => false; eq(ctx._wcSolChains(), [], 'and not when switched off'); eq(ctx._wcSolWallets(), []); SOL.enabled = realEnabled;

  // ══ plan: what a connect approves ══
  const an = (req, opt) => ctx.wcAnalyzeProposal({ requiredNamespaces: req, optionalNamespaces: opt }, [1, 137], [CAIP]);
  const evmNs = { chains: ['eip155:1'], methods: ['personal_sign'], events: [] };
  eq(ctx.wcPlanApproval(an({ solana: solNs }, {}), EVM, A0, 1), { evmChains: [], solChains: [CAIP], blocked: '' }, 'Solana-only app');
  eq(ctx.wcPlanApproval(an({ solana: solNs }, {}), EVM, null, 1).blocked, 'solwallet', 'required Solana, no Solana wallet');
  eq(ctx.wcPlanApproval(an({ eip155: evmNs }, {}), null, A0, 1).blocked, 'evmwallet', 'required EVM, no EVM wallet');
  eq(ctx.wcPlanApproval(an({}, { solana: solNs, eip155: evmNs }), EVM, A0, 1), { evmChains: ['eip155:1'], solChains: [CAIP], blocked: '' }, 'both optional, both wallets');
  eq(ctx.wcPlanApproval(an({}, { solana: solNs, eip155: evmNs }), null, A0, 1), { evmChains: [], solChains: [CAIP], blocked: '' }, 'optional EVM is just left out without an EVM wallet');
  eq(ctx.wcPlanApproval(an({}, { solana: solNs }), EVM, null, 1).blocked, 'nowallet', 'an app that only wants Solana, and no Solana wallet: not the first EVM network');
  eq(ctx.wcPlanApproval(an({}, {}), EVM, A0, 137), { evmChains: ['eip155:137'], solChains: [], blocked: '' }, 'an app that names no network gets the first EVM network (as before)');
  eq(ctx.wcPlanApproval(an({}, {}), null, null, 1).blocked, 'nowallet');
  eq(ctx.wcPlanApproval(an({ eip155: { chains: ['eip155:10'], methods: [], events: [] } }, {}), EVM, A0, 1).blocked, 'network');
  eq(ctx.wcPlanApproval(an({ solana: { chains: [CAIP], methods: ['solana_signIn'], events: [] } }, {}), EVM, A0, 1).blocked, 'unsupported');

  // ══ approve: the namespaces WalletKit gets ══
  const approved = [], sent = [];
  const sess = { topic: 't1', peer: { metadata: { name: 'Jupiter', url: 'https://jup.ag' } },
    namespaces: { solana: { chains: [CAIP], accounts: [CAIP + ':' + A0], methods: ctx.WC_SOL_METHODS, events: [] } } };
  let sessions = { t1: sess };
  ctx._wcKit = { getActiveSessions: () => sessions, approveSession: async a => { approved.push(a); return { topic: 'tNew' }; },
    respondSessionRequest: async r => { sent.push(r.response); }, emitSessionEvent: async () => {} };
  const prop = (req, opt) => ({ id: 7, params: { id: 7, requiredNamespaces: req, optionalNamespaces: opt, proposer: { metadata: { name: 'Jupiter', url: 'https://jup.ag', icons: [] } } } });
  { const p = prop({}, { solana: solNs, eip155: evmNs });
    await ctx.wcApproveProposal(p, ctx.wcAnalyzeProposal(p.params, [1, 137], [CAIP]), EVM, A1);
    const ns = approved[0].namespaces; eq(Object.keys(ns).sort(), ['eip155', 'solana']);
    eq(ns.solana.accounts, [CAIP + ':' + A1]); eq(ns.solana.chains, [CAIP]); eq(ns.solana.events, []); eq(ns.solana.methods.slice().sort(), ['solana_signMessage', 'solana_signTransaction'], 'WalletKit approves the methods the app asked for (a subset of what we handle)');
    eq(ns.eip155.accounts, ['eip155:1:' + EVM], 'EVM approval is the one it always was');
    const p2 = prop({ solana: solNs }, {}); await ctx.wcApproveProposal(p2, ctx.wcAnalyzeProposal(p2.params, [1], [CAIP]), null, A0);
    eq(Object.keys(approved[1].namespaces), ['solana'], 'Solana-only: no eip155 namespace'); eq(approved[1].namespaces.solana.accounts, [CAIP + ':' + A0]);
    { const pe = prop({ solana: { chains: [CAIP], methods: ['solana_signMessage'], events: ['accountsChanged'] } }, {}); await ctx.wcApproveProposal(pe, ctx.wcAnalyzeProposal(pe.params, [1], [CAIP]), null, A0);
      eq(approved[approved.length - 1].namespaces.solana.events, ['accountsChanged'], 'an app that asked for accountsChanged gets it'); approved.pop(); }
    const p3 = prop({ eip155: evmNs }, {}); await ctx.wcApproveProposal(p3, ctx.wcAnalyzeProposal(p3.params, [1], [CAIP]), EVM, A0);
    eq(Object.keys(approved[2].namespaces), ['eip155'], 'an EVM-only app never gets a Solana address');
    await assert.rejects(ctx.wcApproveProposal(p2, ctx.wcAnalyzeProposal(p2.params, [1], [CAIP]), EVM, null), /cannot be connected/, 'no Solana wallet: nothing is approved');
    assert.strictEqual(approved.length, 3); }
  eq(ctx.wcSessionSolAddress(sess), A0); eq(ctx.wcSessionAddress(sess), null); eq(ctx.wcSessionSolAddress({ namespaces: { eip155: { accounts: ['eip155:1:' + EVM] } } }), null);
  eq(ctx.wcSessionChains(sess, [1]), [], 'a Solana-only session has no EVM networks');

  // ══ connect sheet (real wc-ui.js, fake DOM) ══
  const sheet = () => el('wc-sheet').innerHTML;
  ctx.showToast = () => {};
  const open = (p) => { ctx.WCUI.screen = null; ctx.WCUI.queue = []; ctx.WCUI.busy = false; ctx.wcShowConnectSheet(p, ctx.wcAnalyzeProposal(p.params, ctx._wcSupportedChainIds(), ctx._wcSolChains())); return sheet(); };
  { let h = open(prop({}, { solana: solNs }));
    assert.ok(/Solana/.test(h) && /Main|Wallet 2|WcG/.test(h) && !/disabled/.test(h) && /class="wc-btn primary"/.test(h), 'Solana-only app: Solana wallet row, chip, Connect enabled');
    assert.ok(h.includes(ctx._wcShort(A1)), 'the wallet selected on Home is the default'); assert.ok(!/EVM wallet/.test(h));
    assert.strictEqual(ctx.WCUI.state.solAddress, A1);
    h = open(prop({}, { solana: solNs, eip155: evmNs })); assert.ok(/EVM wallet/.test(h) && /Solana wallet/.test(h), 'both families: two wallet rows');
    ctx.WCUI.pick(0, 'sol'); eq(ctx.WCUI.state.solAddress, A0, 'picking a Solana wallet'); eq(ctx.WCUI.state.address, EVM);
    ctx.WCUI.togglePicker('sol'); assert.ok(/wc-picker/.test(sheet())); ctx.WCUI.togglePicker('sol'); assert.ok(!/wc-picker/.test(sheet()));
    // approve with the picked wallets
    approved.length = 0; await ctx.WCUI.approve(); eq(approved[0].namespaces.solana.accounts, [CAIP + ':' + A0]); eq(approved[0].namespaces.eip155.accounts, ['eip155:1:' + EVM]);
    // required Solana network that we lack -> blocked, with the reason
    h = open(prop({ solana: { chains: ['solana:4sGjMW1sUnHzSxGspuhpqLDx6wiyjNtZ'], methods: [], events: [] } }, {})); assert.ok(/disabled/.test(h) && /Solana network/.test(h));
    h = open(prop({ solana: { chains: [CAIP], methods: ['solana_signIn'], events: [] } }, {})); assert.ok(/disabled/.test(h) && /solana_signIn/.test(h));
    // no Solana wallet at all
    const realW = ctx._wcSolWallets, realH = ctx._wcSolHomeAddress; ctx._wcSolWallets = () => []; ctx._wcSolHomeAddress = () => null;
    h = open(prop({}, { solana: solNs })); assert.ok(/disabled/.test(h) && /Add a Solana wallet/.test(h) && /No Solana wallet available/.test(h), 'no Solana wallet: blocked with a clear text');
    ctx._wcSolWallets = realW; ctx._wcSolHomeAddress = realH; }
  eq(ctx._wcSolHomeAddress(), A1);
  // a rejected unsupported proposal answers "unsupported"
  { const rej = []; ctx._wcKit.rejectSession = async r => rej.push(r.reason.code);
    const p = prop({ solana: { chains: ['solana:zzz'], methods: [], events: [] } }, {}); open(p); await ctx.WCUI.reject(); await tick(); eq(rej, [5100], 'answered \"unsupported chains\", not \"user rejected\"'); }
  ctx.wcCloseSheet();

  // ══ pure request helpers ══
  const sheets = []; global._w3sBody = spec => spec; global._openModal = o => sheets.push(o); global._w3mIsBusy = () => false; global._w3mQueuePush = (id, rej, fn) => fn();
  load('scripts/features/solana/sol-dapp-ui.js'); load('scripts/features/solana/sol-walletconnect.js');
  assert.ok(SOL.wc && SOL.dappUi && typeof SOL.wc.onRequest === 'function');
  const R = SOL.wc;
  eq(R.METHODS.slice().sort(), ctx.WC_SOL_METHODS.slice().sort(), 'the methods offered at connect are the methods handled');
  { const msg = new TextEncoder().encode('hello');
    eq(Array.from(R.parseRequest('solana_signMessage', { message: SOL.b58.encode(msg), pubkey: A0 }, A0).bytes), Array.from(msg));
    eq(Array.from(R.parseRequest('solana_signMessage', [{ message: SOL.b58.encode(msg) }], A0).bytes), Array.from(msg), 'array-wrapped params');
    for (const [m, p] of [['solana_signMessage', { message: SOL.b58.encode(msg), pubkey: A1 }], ['solana_signMessage', { message: '0OIl' }], ['solana_signMessage', {}], ['solana_signMessage', null],
      ['solana_signMessage', { message: 'x'.repeat(9000) }], ['solana_signTransaction', {}], ['solana_signTransaction', { transaction: 5 }], ['solana_signAllTransactions', { transactions: [] }],
      ['solana_signAllTransactions', { transactions: Array(11).fill('AA==') }], ['solana_signAllTransactions', { transactions: ['AA==', 7] }], ['solana_signIn', {}], ['solana_getAccounts', {}]])
      assert.strictEqual(R.parseRequest(m, p, A0).ok, false, m + ' ' + JSON.stringify(p).slice(0, 40));
    eq(R.parseRequest('solana_signMessage', { message: SOL.b58.encode(msg), pubkey: A1 }, A0).code, 4100, 'a request for another public key is unauthorized');
    eq(R.parseRequest('solana_signTransaction', { feePayer: A0, instructions: [], recentBlockhash: BH }, A0).code, -32602); assert.ok(/older Solana request format/.test(R.parseRequest('solana_signTransaction', { feePayer: A0, instructions: [] }, A0).message));
    eq(R.parseRequest('solana_signIn', {}, A0).code, 4200); assert.ok(/Sign-in with Solana/.test(R.parseRequest('solana_signIn', {}, A0).message) && /sign message/.test(R.parseRequest('solana_signIn', {}, A0).message), 'solana_signIn gets a clear refusal (P13)');
    assert.ok(/solana_getAccounts/.test(R.parseRequest('solana_getAccounts', {}, A0).message)); eq(R.unsupportedMessage('x'.repeat(99)), 'Method not supported: ' + 'x'.repeat(40));
    const t = R.parseRequest('solana_signAndSendTransaction', [{ transaction: 'AA==', sendOptions: { skipPreflight: true } }], A0); eq([t.ok, t.send, t.batch, t.raws], [true, true, false, ['AA==']]); }
  eq(R.sessionAccount(sess), { chain: CAIP, address: A0 }); eq(R.sessionAccount({ namespaces: {} }), null); eq(R.sessionAccount({ namespaces: { solana: { accounts: ['solana:x:notanaddress'] } } }), null);

  // ══ requests (real _wcOnRequest -> SOL.wc.onRequest -> _wcOpenConfirm -> _openModal mock) ══
  let n = 100;
  const ev = (method, p, extra) => ({ topic: 't1', id: n++, params: { chainId: (extra && extra.chain) || CAIP, request: { method, params: p } }, verifyContext: { verified: Object.assign({ validation: 'VALID', isScam: false }, extra && extra.verified) } });
  const last = () => sent[sent.length - 1];
  const rowOf = (sh, label) => (sh.bodyHtml.rows.find(r => r[0] === label) || [])[1];
  const reset = () => { sheets.length = 0; sent.length = 0; };
  const mkSim = r => { SOL.rpc.simulate = async () => r; };
  const fire = async (m, p, extra) => { ctx._wcOnRequest(ev(m, p, extra)); await tick(); };
  const OTHER = gen().toBase58(), MINT = gen().toBase58(), SRC = gen().toBase58(), DST = gen().toBase58(), DEL = gen().toBase58(), UNK = gen().toBase58();
  mkSim({ err: null, unitsConsumed: 1 });

  { reset(); // sign message
    const msg = new TextEncoder().encode('Sign in to Jupiter\nNonce: 7');
    await fire('solana_signMessage', { message: SOL.b58.encode(msg), pubkey: A0 }); eq(sheets.length, 1); const sh = sheets[0];
    eq([sh.actionLabel, sh.approveLabel, sh.tone, sh.siteHost, sh.inPage, sh.isWc, sh.keepOpenOnError], ['Sign message', 'Sign', 'info', 'jup.ag', true, true, true]);
    eq([rowOf(sh, 'App'), rowOf(sh, 'Domain check'), rowOf(sh, 'Message')], ['Jupiter (app-reported)', 'Verified', 'Sign in to Jupiter\nNonce: 7']);
    assert.ok(/Main/.test(rowOf(sh, 'Signing as')), 'the sheet names the session wallet (not the one selected on Home)'); eq(sent.length, 0, 'nothing is answered before the user decides');
    await sh.onApprove(); eq(Object.keys(last()), ['id', 'jsonrpc', 'result']); const sig = SOL.b58.decode(last().result.signature); eq(sig.length, 64); assert.ok(verify(A0, msg, sig), 'base58 detached signature verifies');
    reset(); await fire('solana_signMessage', { message: SOL.b58.encode(new Uint8Array([0xff, 0xfe, 1])) }); eq([sheets[0].tone, sheets[0].approveLabel, rowOf(sheets[0], 'Message (hex)')], ['warn', 'Sign anyway', 'fffe01']);
    reset(); sheets.length = 0; sent.length = 0; await fire('solana_signMessage', { message: SOL.b58.encode(new Uint8Array(legacy(A0, [transfer(A0, OTHER, 1)]).serializeMessage())) });
    eq([sheets.length, last().error.code], [0, -32602]); assert.ok(/actually a transaction/.test(last().error.message), 'a transaction disguised as a message gets no sheet');
    reset(); await fire('solana_signMessage', { message: SOL.b58.encode(msg), pubkey: A1 }); eq([sheets.length, last().error.code], [0, 4100]);
    reset(); await fire('solana_signMessage', { message: SOL.b58.encode(msg) }); sheets[0].onReject(); await tick(); eq(last().error, { code: 4001, message: 'User rejected' }); }

  { reset(); // sign transaction: object params, array-wrapped params
    await fire('solana_signTransaction', { transaction: b64(ser(legacy(A0, [transfer(A0, OTHER, 1500000000)]))) }); const sh = sheets[0];
    eq([sh.tone, sh.approveLabel, sh.actionLabel, rowOf(sh, 'Sends').split('\n')[0], rowOf(sh, 'Domain check')], ['info', 'Sign', 'Sign transaction', '1.5 SOL', 'Verified']);
    await sh.onApprove(); const r = last().result; const back = W.VersionedTransaction.deserialize(fromB64(r.transaction));
    assert.ok(verify(A0, back.message.serialize(), back.signatures[0]), 'signed bytes verify'); eq(r.signature, SOL.b58.encode(back.signatures[0]), 'signature is the wallet\'s own slot, base58'); eq(Object.keys(r).sort(), ['signature', 'transaction']);
    reset(); await fire('solana_signTransaction', [{ transaction: b64(ser(legacy(A0, [transfer(A0, OTHER, 2)]))) }]); eq(sheets.length, 1, 'array-wrapped params work'); await sheets[0].onApprove(); assert.ok(last().result.transaction);
    // another fee payer: only our slot is filled, and the sheet warns
    reset(); await fire('solana_signTransaction', { transaction: b64(ser(legacy(OTHER, [ix(UNK, [[A0, 1], [OTHER, 1, 1]], [0])]))) }); eq(sheets[0].tone, 'warn'); await sheets[0].onApprove();
    { const back2 = W.VersionedTransaction.deserialize(fromB64(last().result.transaction)); assert.ok(back2.signatures[0].every(x => x === 0), 'the fee payer slot stays empty'); assert.ok(verify(A0, back2.message.serialize(), back2.signatures[1])); eq(last().result.signature, SOL.b58.encode(back2.signatures[1])); }
    // danger: approval + failing simulation
    reset(); mkSim({ err: 'InsufficientFundsForFee' });
    await fire('solana_signTransaction', { transaction: b64(ser(legacy(A0, [ix(P.token, [[SRC, 0, 1], [DEL], [A0, 1]], Buffer.concat([Buffer.from([4]), u64(5)])), ix(UNK, [[A0, 1]], [1])]))) });
    eq([sheets[0].tone, sheets[0].approveLabel], ['danger', 'Sign anyway']); assert.ok(/spend/i.test(rowOf(sheets[0], 'Token access')) && sheets[0].bodyHtml.checks.every(c => !c[0])); mkSim({ err: null, unitsConsumed: 1 });
    // refusals: not our transaction, garbage, legacy form
    for (const p of [{ transaction: b64(ser(legacy(OTHER, [transfer(OTHER, A0, 1)]))) }, { transaction: b64(new Uint8Array(2000)) }, { transaction: '!!!' }, { feePayer: A0, instructions: [], recentBlockhash: BH }, {}]) {
      reset(); await fire('solana_signTransaction', p); eq([sheets.length, last().error.code], [0, -32602], JSON.stringify(p).slice(0, 40)); } }

  { reset(); // sign all / sign and send / history
    const txs = [1, 2, 3].map(i => b64(ser(legacy(A0, [transfer(A0, OTHER, i)]))));
    await fire('solana_signAllTransactions', { transactions: txs }); eq([sheets[0].actionLabel, rowOf(sheets[0], 'Transactions'), rowOf(sheets[0], 'Sends').split('\n')[0]], ['Sign 3 transactions', '3', '0.000000006 SOL']);
    await sheets[0].onApprove(); eq(Object.keys(last().result), ['transactions']); eq(last().result.transactions.length, 3);
    last().result.transactions.forEach(t => { const b = W.VersionedTransaction.deserialize(fromB64(t)); assert.ok(verify(A0, b.message.serialize(), b.signatures[0])); });
    reset(); await fire('solana_signAllTransactions', { transactions: [txs[0], b64(ser(legacy(OTHER, [transfer(OTHER, A0, 1)])))] }); eq([sheets.length, last().error.code], [0, -32602], 'one bad transaction refuses the whole batch');
    // send
    reset(); const hist = []; ctx.saveTxToHistory = e => { hist.push(e); }; const so = SOL.rpc.sendRaw; const opts = []; SOL.rpc.sendRaw = async (b, o) => { opts.push(o); return 'SENTSIG'; };
    await fire('solana_signAndSendTransaction', { transaction: txs[0], sendOptions: { skipPreflight: true } }); eq([sheets[0].actionLabel, sheets[0].approveLabel], ['Send transaction', 'Send']);
    await sheets[0].onApprove(); eq(last().result, { signature: 'SENTSIG' }); eq(opts[0], { skipPreflight: false }, 'preflight stays on whatever the app asked');
    eq(hist.length, 1); eq([hist[0].type, hist[0].hash, hist[0].chainId, hist[0].wallet, hist[0].walletIndex, hist[0].pair, hist[0].dapp, hist[0].source, hist[0].fromAmt, hist[0].fromToken],
      ['send', 'SENTSIG', SOL.CHAIN_ID, A0, 1, '0.000000001 SOL → ' + SOL.short(OTHER, 4), 'Jupiter', 'walletconnect', '0.000000001', 'SOL']);
    ctx.saveTxToHistory = () => { throw new Error('storage full'); }; reset(); await fire('solana_signAndSendTransaction', { transaction: txs[1] }); await sheets[0].onApprove(); eq(last().result, { signature: 'SENTSIG' }, 'a History failure never stops the answer'); delete ctx.saveTxToHistory;
    reset(); await fire('solana_signAndSendTransaction', { transaction: b64(ser(legacy(OTHER, [ix(UNK, [[A0, 1], [OTHER, 1, 1]], [0])]))) }); eq([sheets.length, last().error.code], [0, -32602], 'cannot send a transaction that still lacks a signature');
    SOL.rpc.sendRaw = async () => { throw new Error('timeout'); }; SOL.rpc.getStatuses = async () => [null]; reset();
    await fire('solana_signAndSendTransaction', { transaction: txs[2] }); await assert.rejects(sheets[0].onApprove(), /reach the network|try again|failed/i, 'a failed send shows why and keeps the sheet open'); eq(sent.length, 0, 'no answer yet: the user can retry or reject');
    SOL.rpc.sendRaw = so; }

  { reset(); // domain check
    const msg = SOL.b58.encode(new TextEncoder().encode('hi'));
    await fire('solana_signMessage', { message: msg }, { verified: { validation: 'INVALID' } }); let sh = sheets[0];
    eq([sh.tone, sh.approveLabel, rowOf(sh, 'Domain check'), sh.bodyHtml.nt], ['danger', 'Sign anyway', 'Domain does not match', 'danger']); assert.ok(/phishing/.test(sh.bodyHtml.note));
    reset(); await fire('solana_signTransaction', { transaction: b64(ser(legacy(A0, [transfer(A0, OTHER, 1)]))) }, { verified: { isScam: true } }); sh = sheets[0];
    eq([sh.tone, sh.approveLabel, rowOf(sh, 'Domain check')], ['danger', 'Sign anyway', 'Flagged as malicious']);
    reset(); await fire('solana_signMessage', { message: msg }, { verified: { validation: 'UNKNOWN' } }); eq([sheets[0].tone, rowOf(sheets[0], 'Domain check')], ['info', 'Unverified']); }

  { reset(); // guards: wrong chain / method / account / lock / switched off / session gone
    const msg = SOL.b58.encode(new TextEncoder().encode('x'));
    await fire('solana_signMessage', { message: msg }, { chain: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1' }); eq([sheets.length, last().error.code], [0, 5100]);
    const toasts = []; ctx.showToast = (m) => toasts.push(m);
    await fire('solana_signIn', {}); eq([sheets.length, last().error.code], [0, 4200]); assert.ok(/Sign-in with Solana/.test(last().error.message), 'the app is told why'); assert.ok(toasts.some(t => /sign in with Solana/.test(t)), 'the person sees a short note too');
    await fire('solana_getAccounts', {}); eq(last().error.code, 4200); ctx.showToast = () => {};
    const keep = sess.namespaces.solana.accounts[0]; sess.namespaces.solana.accounts[0] = CAIP + ':' + gen().toBase58();
    await fire('solana_signMessage', { message: msg }); eq([sheets.length, last().error.code], [0, 4100], 'an account that is no longer a wallet of this app'); sess.namespaces.solana.accounts[0] = keep;
    OneCrypto.setSecret('one:master:other'); S.clearCache(); await fire('solana_signMessage', { message: msg }); eq([sheets.length, last().error.code], [0, 4100], 'locked wallet: nothing is shown'); OneCrypto.setSecret('one:master:test-P7'); await S.loadAsync();
    SOL.enabled = () => false; await fire('solana_signMessage', { message: msg }); eq(last().error.code, 4200); SOL.enabled = realEnabled;
    // the app disconnects while the sheet is open
    reset(); await fire('solana_signMessage', { message: msg }); const sh = sheets[0]; sessions = {}; await assert.rejects(sh.onApprove(), /no longer connected/); sessions = { t1: sess }; eq(sent.length, 0);
    // ... or while the transaction is being simulated
    reset(); let release; SOL.rpc.simulate = () => new Promise(r => { release = r; }); ctx._wcOnRequest(ev('solana_signTransaction', { transaction: b64(ser(legacy(A0, [transfer(A0, OTHER, 1)]))) }));
    await new Promise(r => setTimeout(r, 5)); sessions = {}; release({ err: null }); await tick(); eq(sheets.length, 0, 'no sheet for an app that is gone'); sessions = { t1: sess }; mkSim({ err: null, unitsConsumed: 1 });
    // a session that is unknown is answered 4100 by the engine
    reset(); ctx._wcOnRequest({ topic: 'nope', id: 999, params: { chainId: CAIP, request: { method: 'solana_signMessage', params: {} } } }); await tick(); eq(last().error.code, 4100); }

  { reset(); // the EVM path is untouched
    ctx._wcOnRequest({ topic: 't1', id: 5, params: { chainId: 'eip155:1', request: { method: 'eth_sign', params: [] } } }); await tick(); eq(last().error.code, 4200); assert.ok(/eth_sign/.test(last().error.message));
    sessions = { t1: { topic: 't1', peer: sess.peer, namespaces: { eip155: { chains: ['eip155:1'], accounts: ['eip155:1:' + EVM] } } } };
    ctx._wcOnRequest({ topic: 't1', id: 6, params: { chainId: 'eip155:1', request: { method: 'eth_sign', params: [] } } }); await tick(); eq(last().error.code, 4200); sessions = { t1: sess };
    delete SOL.wc; ctx._wcOnRequest({ topic: 't1', id: 7, params: { chainId: CAIP, request: { method: 'solana_signMessage', params: {} } } }); await tick(); eq(last().error.code, 4200, 'without the Solana glue a Solana request is refused, not ignored'); load('scripts/features/solana/sol-walletconnect.js'); }

  // ══ per-session Solana account (P13): Connected apps, one list with both families ══
  { const upd = [], emitted = [];
    const evmNsS = { chains: ['eip155:1'], accounts: ['eip155:1:' + EVM], methods: ['personal_sign'], events: ['chainChanged'] };
    const both = { topic: 'tB', peer: { metadata: { name: 'Combo', url: 'https://combo.app' } }, expiry: 9,
      namespaces: { eip155: evmNsS, solana: { chains: [CAIP], accounts: [CAIP + ':' + A0], methods: ctx.WC_SOL_METHODS, events: ['accountsChanged'] } } };
    const noEvt = { topic: 'tN', peer: { metadata: { name: 'Plain', url: 'https://plain.app' } }, expiry: 8,
      namespaces: { solana: { chains: [CAIP], accounts: [CAIP + ':' + A0], methods: ctx.WC_SOL_METHODS, events: [] } } };
    const evmOnly = { topic: 'tE', peer: { metadata: { name: 'Evm', url: 'https://evm.app' } }, expiry: 7, namespaces: { eip155: evmNsS } };
    sessions = { tB: both, tN: noEvt, tE: evmOnly };
    ctx._wcKit = { getActiveSessions: () => sessions, respondSessionRequest: async r => { sent.push(r.response); }, emitSessionEvent: async e => { emitted.push(e); },
      updateSession: async u => { upd.push(u); sessions[u.topic] = Object.assign({}, sessions[u.topic], { namespaces: u.namespaces }); } };
    // the connected-apps sheet: both families in one list, Solana wallet row with a picker (two Solana wallets exist)
    ctx.WCUI.screen = null; ctx.WCUI.queue = []; ctx.WCUI.busy = false; ctx.WCUI.state = null; ctx.wcOpenSessions();
    let h = sheet(); assert.ok(/Combo/.test(h) && /Plain/.test(h) && /Evm/.test(h), 'one list, every app'); assert.ok(/Solana wallet/.test(h) && /WcG · Main/.test(h), 'the Solana wallet of an app is named');
    assert.ok((h.match(/WCUI\.toggleSol/g) || []).length === 2, 'tappable for the two apps that have a Solana account (and only those)');
    ctx.WCUI.toggleSol('tB'); h = sheet(); assert.ok(/wc-picker/.test(h) && h.includes('WCUI.chooseSol(\'tB\',1)'), 'the picker lists the Solana wallets'); ctx.WCUI.toggleSol('tB'); assert.ok(!/WCUI\.chooseSol/.test(sheet()));
    // switching: namespaces keep the EVM part, Solana accounts change, accountsChanged goes to the app that asked for it
    ctx.WCUI.toggleSol('tB'); await ctx.WCUI.chooseSol('tB', 1);
    eq(upd.length, 1); eq(Object.keys(upd[0].namespaces).sort(), ['eip155', 'solana'], 'updateSession keeps every namespace');
    eq(upd[0].namespaces.eip155, evmNsS, 'EVM namespace untouched'); eq(upd[0].namespaces.solana.accounts, [CAIP + ':' + A1]); eq(upd[0].namespaces.solana.chains, [CAIP]); eq(upd[0].namespaces.solana.events, ['accountsChanged']);
    eq(emitted.length, 1); eq([emitted[0].topic, emitted[0].event, emitted[0].chainId], ['tB', { name: 'accountsChanged', data: [A1] }, CAIP]);
    eq(ctx.wcSessionSolAddress(sessions.tB), A1); eq(ctx.wcSessionAddress(sessions.tB), EVM, 'EVM account unchanged'); assert.ok(/Solana wallet/.test(sheet()) && !/wc-picker/.test(sheet()), 'sheet redraws, picker closed');
    // requests now use the new account, the old one is refused
    reset(); sess.namespaces = sessions.tB.namespaces; sess.topic = 'tB'; sessions.t1 = sess;
    const m2 = SOL.b58.encode(new TextEncoder().encode('hi'));
    ctx._wcOnRequest({ topic: 'tB', id: 900, params: { chainId: CAIP, request: { method: 'solana_signMessage', params: { message: m2, pubkey: A0 } } }, verifyContext: { verified: { validation: 'VALID' } } }); await tick();
    eq([sheets.length, last().error.code], [0, 4100], 'the app still naming the old public key is refused');
    ctx._wcOnRequest({ topic: 'tB', id: 901, params: { chainId: CAIP, request: { method: 'solana_signMessage', params: { message: m2, pubkey: A1 } } }, verifyContext: { verified: { validation: 'VALID' } } }); await tick();
    eq(sheets.length, 1, 'the new account can sign'); { const who = rowOf(sheets[0], 'Signing as'); assert.ok(who.includes(A1.slice(0, 5)) && !who.includes(A0.slice(0, 5)), 'the sheet names the NEW account'); }
    delete sessions.t1; sess.namespaces = { solana: { chains: [CAIP], accounts: [CAIP + ':' + A0], methods: ctx.WC_SOL_METHODS, events: [] } }; sess.topic = 't1'; reset();
    // an app that did not ask for accountsChanged only gets session_update, no event
    await ctx.wcSwitchSolAccount('tN', A1); eq(upd.length, 2); eq(upd[1].namespaces.solana.accounts, [CAIP + ':' + A1]); eq(emitted.length, 1, 'no event for an app that never asked'); eq(Object.keys(upd[1].namespaces), ['solana']);
    // same account: nothing sent; guards
    await ctx.wcSwitchSolAccount('tN', A1); eq(upd.length, 2, 'same wallet: no update');
    await assert.rejects(ctx.wcSwitchSolAccount('tN', gen().toBase58()), /not available/, 'only wallets of this app');
    await assert.rejects(ctx.wcSwitchSolAccount('tE', A0), /no Solana account/, 'an EVM-only app has none');
    await assert.rejects(ctx.wcSwitchSolAccount('gone', A0), /no longer connected/);
    SOL.enabled = () => false; await assert.rejects(ctx.wcSwitchSolAccount('tN', A0), /not available/, 'switched off: no Solana wallet can be given'); SOL.enabled = realEnabled;
    eq(upd.length, 2);
    // a failing event never breaks the switch
    ctx._wcKit.emitSessionEvent = async () => { throw new Error('relay down'); }; await ctx.wcSwitchSolAccount('tB', A0); eq(ctx.wcSessionSolAddress(sessions.tB), A0);
    ctx._wcKit.emitSessionEvent = () => { throw new Error('sync boom'); }; await ctx.wcSwitchSolAccount('tB', A1); eq(ctx.wcSessionSolAddress(sessions.tB), A1);
    // the EVM add-network path no longer drops the Solana namespace of a combined session
    upd.length = 0; sessions.tB.namespaces.eip155 = Object.assign({}, evmNsS); ctx._wcSupportedChainIds = () => [1, 137, 10];
    assert.strictEqual(await ctx.wcExtendSession('tB', 10), true); eq(Object.keys(upd[0].namespaces).sort(), ['eip155', 'solana'], 'wcExtendSession keeps the Solana namespace');
    eq(upd[0].namespaces.eip155.chains, ['eip155:1', 'eip155:10']); eq(upd[0].namespaces.solana.accounts, [CAIP + ':' + A1]);
    assert.strictEqual(await ctx.wcExtendSession('tN', 10), false, 'a Solana-only session cannot be given an EVM network this way');
    // a session whose Solana wallet was removed from One Wallet shows that, and cannot be picked
    sessions = { tG: { topic: 'tG', peer: { metadata: { name: 'Gone', url: 'https://gone.app' } }, expiry: 1, namespaces: { solana: { chains: [CAIP], accounts: [CAIP + ':' + gen().toBase58()], methods: [], events: [] } } } };
    ctx.WCUI.screen = null; ctx.WCUI.queue = []; ctx.WCUI.state = null; ctx.wcOpenSessions(); h = sheet(); assert.ok(/Not in One Wallet/.test(h) && !/WCUI\.toggleSol/.test(h));
    ctx.wcCloseSheet(); sessions = { t1: sess }; delete ctx._wcSupportedChainIds; load('scripts/features/walletconnect/wc-engine.js'); ctx._wcKit = ctx._wcKit; }

  // ══ history shape ══
  { const e = SOL.wc.historyEntry({ signature: 'S', account: A0, an: { solOut: BigInt(0), sol: [] }, peer: { url: 'https://www.raydium.io/swap' }, walletIdx: 1 });
    eq([e.pair, e.dapp, e.walletIndex, 'fromAmt' in e], ['Solana transaction', 'raydium.io', 2, false]); eq(SOL.wc.historyEntry({ signature: 'S', account: A0, an: null, peer: null }).dapp, 'WalletConnect'); }

  // ══ wiring in the real files ══
  {
    const idx = rd('index.html'), code = f => rd(f).split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
    eq((idx.match(/sol-walletconnect\.js/g) || []).length, 1, 'referenced once');
    for (const [a, b] of [['wc-engine.js', 'sol-walletconnect.js'], ['wc-ui.js', 'sol-walletconnect.js'], ['sol-dapp-ui.js', 'sol-walletconnect.js'], ['sol-dapp.js', 'sol-dapp-ui.js']]) assert.ok(idx.indexOf(a) > 0 && idx.indexOf(a) < idx.indexOf(b), a + ' before ' + b);
    const wc = code('scripts/features/solana/sol-walletconnect.js');
    assert.ok(!/keypairFor|revealSecret|revealPhrase|parseSecret|secretKey|\.secret\b|innerHTML|document\.|localStorage|eval\(|new Function/.test(wc), 'the WalletConnect handler never touches a key, the DOM or storage');
    assert.ok(!/console\.(log|warn|error|info|debug)/.test(wc), 'no logging');
    assert.ok(/SOL\.dapp\b/.test(wc) && /D\.signMessage/.test(wc) && /D\.signTransaction/.test(wc) && /D\.signAndSend/.test(wc), 'signing goes through the P6 engine');
    const eng = code('scripts/features/walletconnect/wc-engine.js');
    assert.ok(/chainRef\.split\(':'\)\[0\] === 'solana'[\s\S]{0,700}SOL\.wc\.onRequest/.test(eng), 'engine routes solana: requests to SOL.wc');
    assert.ok(!/keypairFor|revealSecret/.test(eng + code('scripts/features/walletconnect/wc-ui.js')), 'engine and UI hold no Solana key access');
    assert.ok(/async function wcSwitchSolAccount/.test(eng) && /all\.solana = /.test(eng) && /Object\.assign\(\{\}, s\.namespaces\)/.test(eng), 'account switch keeps the other namespaces');
    assert.ok(/WCUI\.chooseSol/.test(code('scripts/features/walletconnect/wc-ui.js')) && /wcSwitchSolAccount/.test(code('scripts/features/walletconnect/wc-ui.js')), 'the sessions sheet drives the switch');
  }

  console.log('sol-wc-selftest: all checks passed');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
