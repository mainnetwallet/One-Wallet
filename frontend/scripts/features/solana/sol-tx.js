// ══════════════════════════════════════════════════════════════════════════════
// ONE WALLET — SOLANA FAMILY: TRANSACTIONS (P3 send)
// SOL.tx plans, builds, signs, sends and confirms SOL and SPL (Token + Token-2022) transfers.
//  * prepare()  reads the chain (recipient / mint / token accounts / rent), simulates once to size the compute
//               budget and returns a plan with fee tiers. Nothing here touches a secret.
//  * send()     is the only place a secret is used: SOL.store.keypairFor(from) (null while locked -> error).
//  * SPL / ATA instructions are hand-built (fixed layouts), no @solana/spl-token.
// Amounts are BigInt end to end. All text from the network is only ever returned as data, never HTML.
// ══════════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var SOL = window.SOL;
  if (!SOL || SOL.tx) return;

  var BASE_FEE_PER_SIG = BigInt(5000);          // lamports per signature (one signer here)
  var MAX_PRIORITY_LAMPORTS = BigInt(2000000);  // hard cap on the priority part of any tier (0.002 SOL)
  var DUMMY_BLOCKHASH = '11111111111111111111111111111111'; // only used for simulation (replaceRecentBlockhash)
  var MIN_MICRO_STANDARD = 1000;                // micro-lamports per compute unit
  var DEFAULT_CU = { sol: 1500, spl: 30000, splAta: 80000 };
  var cfg = { sleep: null, now: null, pollMs: 1500, timeoutMs: 90000, rebroadcastEvery: 3 };

  function _err(code, message, extra) { var e = new Error(message); e.code = code; if (extra) e.data = extra; return e; }
  function W() { return window.solanaWeb3; }
  function _sleep(ms) { return cfg.sleep ? cfg.sleep(ms) : new Promise(function (r) { setTimeout(r, ms); }); }
  function _pk(s) { return new (W().PublicKey)(s); }
  function _big(n) { return typeof n === 'bigint' ? n : BigInt(n); }

  // ── tiny encoders (Uint8Array only; no dependency on a global Buffer) ──
  function _u64le(v) {
    var out = new Uint8Array(8), dv = new DataView(out.buffer);
    dv.setBigUint64(0, _big(v), true);
    return out;
  }
  function _b64(u8) {
    var s = '', CH = 0x8000;
    for (var i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
    return btoa(s);
  }

  // ── addresses ──
  function ataAddress(owner, mint, program) {
    var seeds = [_pk(owner).toBytes(), _pk(program || SOL.PROGRAMS.token).toBytes(), _pk(mint).toBytes()];
    return W().PublicKey.findProgramAddressSync(seeds, _pk(SOL.PROGRAMS.ata))[0].toBase58();
  }

  // ── instructions ──
  function ixTransferSol(from, to, lamports) {
    return W().SystemProgram.transfer({ fromPubkey: _pk(from), toPubkey: _pk(to), lamports: _big(lamports) });
  }
  // Associated Token Account program, CreateIdempotent (instruction 1): never fails if the account already exists.
  function ixCreateAtaIdempotent(payer, ata, owner, mint, program) {
    var k = function (a, s, w) { return { pubkey: _pk(a), isSigner: !!s, isWritable: !!w }; };
    return new (W().TransactionInstruction)({
      programId: _pk(SOL.PROGRAMS.ata),
      keys: [k(payer, true, true), k(ata, false, true), k(owner), k(mint), k(SOL.PROGRAMS.system), k(program)],
      data: Uint8Array.of(1)
    });
  }
  // Token / Token-2022 TransferChecked (instruction 12): u64 amount, u8 decimals; the mint is verified on chain.
  function ixTransferChecked(source, mint, dest, owner, amountRaw, decimals, program) {
    var data = new Uint8Array(10);
    data[0] = 12; data.set(_u64le(amountRaw), 1); data[9] = decimals;
    var k = function (a, s, w) { return { pubkey: _pk(a), isSigner: !!s, isWritable: !!w }; };
    return new (W().TransactionInstruction)({
      programId: _pk(program),
      keys: [k(source, false, true), k(mint), k(dest, false, true), k(owner, true, false)],
      data: data
    });
  }

  // ── fee maths ──
  function priorityLamports(cuLimit, micro) {
    var v = (BigInt(cuLimit) * BigInt(micro) + BigInt(999999)) / BigInt(1000000);
    return v;
  }
  function _capMicro(cuLimit, micro) {
    var maxMicro = (MAX_PRIORITY_LAMPORTS * BigInt(1000000)) / BigInt(cuLimit);
    return BigInt(micro) > maxMicro ? Number(maxMicro) : micro;
  }
  function _pct(sorted, p) {
    if (!sorted.length) return 0;
    var i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
    return sorted[i];
  }
  var TIER_DEFS = [
    { id: 'slow', label: 'Slow', hint: 'Base fee only. May take longer when the network is busy.' },
    { id: 'standard', label: 'Standard', hint: 'Usually lands within a few seconds.' },
    { id: 'fast', label: 'Fast', hint: 'Higher priority for busy times.' },
    { id: 'turbo', label: 'Turbo', hint: 'Highest priority. Costs the most.' }
  ];
  // recentFees: raw array from getRecentPrioritizationFees ([{slot, prioritizationFee}]) or null (RPC failed -> fixed ladder).
  function feeTiers(cuLimit, recentFees) {
    var vals = [];
    (Array.isArray(recentFees) ? recentFees : []).forEach(function (f) {
      var n = f && Number(f.prioritizationFee);
      if (Number.isFinite(n) && n >= 0) vals.push(Math.floor(n));
    });
    vals.sort(function (a, b) { return a - b; });
    var std, fast, turbo;
    if (vals.length) {
      std = Math.max(_pct(vals, 0.5), MIN_MICRO_STANDARD);
      fast = Math.max(_pct(vals, 0.75), std * 2);
      turbo = Math.max(_pct(vals, 0.95), fast * 2);
    } else { std = 5000; fast = 50000; turbo = 500000; }
    var micros = { slow: 0, standard: std, fast: fast, turbo: turbo };
    return TIER_DEFS.map(function (d) {
      var micro = _capMicro(cuLimit, micros[d.id]);
      var prio = priorityLamports(cuLimit, micro);
      return { id: d.id, label: d.label, hint: d.hint, microLamports: micro, priorityLamports: prio, totalLamports: BASE_FEE_PER_SIG + prio };
    });
  }
  function tierById(plan, id) {
    var t = null;
    plan.tiers.forEach(function (x) { if (x.id === id) t = x; });
    return t || plan.tiers[1] || plan.tiers[0];
  }

  // ── transaction build ──
  // plan fields used: kind, from, to, mint, amountRaw, decimals, program, sourceAccount, destAta, createAta.
  function buildTransfer(plan, microLamports, cuLimit, blockhash) {
    var ixs = [];
    ixs.push(W().ComputeBudgetProgram.setComputeUnitLimit({ units: cuLimit }));
    if (microLamports > 0) ixs.push(W().ComputeBudgetProgram.setComputeUnitPrice({ microLamports: microLamports }));
    if (plan.kind === 'sol') {
      ixs.push(ixTransferSol(plan.from, plan.to, plan.amountRaw));
    } else {
      if (plan.createAta) ixs.push(ixCreateAtaIdempotent(plan.from, plan.destAta, plan.to, plan.mint, plan.program));
      ixs.push(ixTransferChecked(plan.sourceAccount, plan.mint, plan.destAta, plan.from, plan.amountRaw, plan.decimals, plan.program));
    }
    var tx = new (W().Transaction)();
    tx.feePayer = _pk(plan.from);
    tx.recentBlockhash = blockhash || DUMMY_BLOCKHASH;
    ixs.forEach(function (ix) { tx.add(ix); });
    return tx;
  }

  // Own-transaction self check (the same inspector will guard API-supplied transactions in later phases):
  // fee payer = sender, only the sender signs, programs inside the allow-list, and nothing moves more than the plan.
  function inspect(tx, plan) {
    var allowed = {};
    [SOL.PROGRAMS.system, SOL.PROGRAMS.token, SOL.PROGRAMS.token2022, SOL.PROGRAMS.ata, SOL.PROGRAMS.computeBudget]
      .forEach(function (p) { allowed[p] = 1; });
    if (!tx.feePayer || tx.feePayer.toBase58() !== plan.from) return { ok: false, reason: 'fee payer is not the sender' };
    var sysOut = BigInt(0), tokOut = BigInt(0), transfers = 0;
    for (var i = 0; i < tx.instructions.length; i++) {
      var ix = tx.instructions[i], pid = ix.programId.toBase58();
      if (!allowed[pid]) return { ok: false, reason: 'unexpected program ' + SOL.short(pid) };
      for (var j = 0; j < ix.keys.length; j++) {
        if (ix.keys[j].isSigner && ix.keys[j].pubkey.toBase58() !== plan.from) return { ok: false, reason: 'unexpected signer' };
      }
      var d = ix.data;
      if (pid === SOL.PROGRAMS.system) {
        var dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
        if (d.length !== 12 || dv.getUint32(0, true) !== 2) return { ok: false, reason: 'unexpected system instruction' };
        if (ix.keys[0].pubkey.toBase58() !== plan.from) return { ok: false, reason: 'transfer source is not the sender' };
        if (plan.kind !== 'sol' || ix.keys[1].pubkey.toBase58() !== plan.to) return { ok: false, reason: 'unexpected transfer target' };
        sysOut += dv.getBigUint64(4, true); transfers++;
      } else if (pid === SOL.PROGRAMS.token || pid === SOL.PROGRAMS.token2022) {
        if (plan.kind !== 'spl' || pid !== plan.program || d.length !== 10 || d[0] !== 12) return { ok: false, reason: 'unexpected token instruction' };
        var dv2 = new DataView(d.buffer, d.byteOffset, d.byteLength);
        if (ix.keys[0].pubkey.toBase58() !== plan.sourceAccount || ix.keys[1].pubkey.toBase58() !== plan.mint ||
            ix.keys[2].pubkey.toBase58() !== plan.destAta || ix.keys[3].pubkey.toBase58() !== plan.from) return { ok: false, reason: 'token accounts do not match the plan' };
        tokOut += dv2.getBigUint64(1, true); transfers++;
      } else if (pid === SOL.PROGRAMS.ata) {
        if (!plan.createAta || d.length !== 1 || d[0] !== 1 || ix.keys[1].pubkey.toBase58() !== plan.destAta || ix.keys[2].pubkey.toBase58() !== plan.to) return { ok: false, reason: 'unexpected account creation' };
      }
    }
    if (transfers !== 1) return { ok: false, reason: 'expected exactly one transfer' };
    if (plan.kind === 'sol' && sysOut !== plan.amountRaw) return { ok: false, reason: 'amount mismatch' };
    if (plan.kind === 'spl' && tokOut !== plan.amountRaw) return { ok: false, reason: 'amount mismatch' };
    return { ok: true };
  }

  // ── friendly errors ──
  function _instrCode(err) {
    if (err && typeof err === 'object' && err.InstructionError && Array.isArray(err.InstructionError)) {
      var c = err.InstructionError[1];
      if (c && typeof c === 'object' && c.Custom != null) return { idx: err.InstructionError[0], custom: Number(c.Custom) };
      return { idx: err.InstructionError[0], name: typeof c === 'string' ? c : null };
    }
    return null;
  }
  function friendlyError(e, plan) {
    var raw = e && e.data && e.data.err != null ? e.data.err : (e && e.err != null ? e.err : null);
    var msg = String((e && e.message) || e || '');
    var ic = _instrCode(raw);
    if (e && e.code && e.userMessage) return e.userMessage;
    if (/InsufficientFundsForRent|insufficient funds for rent/i.test(msg + JSON.stringify(raw || ''))) return 'This would leave an account below the minimum balance Solana requires (rent). Send a little less or keep a bit more SOL.';
    if (raw === 'InsufficientFundsForFee' || /InsufficientFundsForFee/.test(msg)) return 'Not enough SOL to pay the network fee.';
    if (raw === 'AccountNotFound' || /AccountNotFound/.test(msg)) return 'This wallet has no SOL yet, so it can\u2019t pay the network fee.';
    if (raw === 'BlockhashNotFound' || /Blockhash not found/i.test(msg)) return 'The network didn\u2019t accept the transaction in time. Try again.';
    if (ic && ic.custom === 1 && plan && plan.kind === 'sol') return 'Not enough SOL for this amount plus the network fee.';
    if (ic && ic.custom === 1) return 'Not enough tokens (or SOL for fees and rent) to complete this transfer.';
    if (ic && ic.custom === 17) return 'The token account is frozen, so it can\u2019t send or receive.';
    if (ic && ic.name === 'InsufficientFunds') return 'Not enough SOL for this amount plus the network fee.';
    if (/429|rate/i.test(msg)) return 'The network is busy. Try again in a moment.';
    if (e && e.code === 'locked') return 'The wallet is locked. Unlock the app and try again.';
    if (/Failed to fetch|NetworkError|timeout|timed out/i.test(msg)) return 'Couldn\u2019t reach the Solana network. Check your connection and try again.';
    return 'The transaction could not be completed.' + (raw ? '' : '');
  }

  // ── recipient / mint / source checks ──
  function _validAddr(a) { return typeof a === 'string' && SOL.isAddress(a); }

  async function _recipientInfo(addr) {
    var info = null;
    try { info = await SOL.rpc.getAccountInfo(addr, { encoding: 'base64' }); } catch (e) { info = undefined; }
    if (info === undefined) return { known: false };
    if (!info) return { known: true, exists: false, lamports: BigInt(0), owner: SOL.PROGRAMS.system };
    return { known: true, exists: true, lamports: BigInt(info.lamports || 0), owner: info.owner, executable: !!info.executable };
  }

  function _tokenAccountSize(program, extNames) {
    if (program !== SOL.PROGRAMS.token2022) return 165;
    var size = 170; // 165 + account type + ImmutableOwner (ATAs of Token-2022 are always immutable)
    if (extNames.indexOf('transferFeeConfig') >= 0) size += 12;
    if (extNames.indexOf('pausableConfig') >= 0) size += 4;
    return size;
  }

  async function _mintInfo(mint, program) {
    var info = await SOL.rpc.getAccountInfo(mint, { encoding: 'jsonParsed' });
    if (!info) throw _err('mint-missing', 'Token not found', { userMessage: null });
    if (info.owner !== program) { var e = _err('mint-program', 'Token program mismatch'); e.userMessage = 'This token\u2019s program doesn\u2019t match what the list says. Refresh and try again.'; throw e; }
    var p = info.data && info.data.parsed;
    if (!p || p.type !== 'mint' || !p.info) { var e2 = _err('mint-bad', 'Not a token mint'); e2.userMessage = 'This address is not a token.'; throw e2; }
    var exts = [];
    (p.info.extensions || []).forEach(function (x) { if (x && typeof x.extension === 'string') exts.push(x.extension); });
    return { decimals: Number(p.info.decimals), extensions: exts };
  }

  async function _sourceAccount(from, mint, program, amountRaw, preferred) {
    var r = await SOL.rpc.call('getTokenAccountsByOwner', [from, { mint: mint }, { commitment: 'confirmed', encoding: 'jsonParsed' }]);
    var list = (r && r.value) || [], total = BigInt(0), best = null;
    list.forEach(function (a) {
      if (!a || a.account.owner !== program) return;
      var info = a.account.data && a.account.data.parsed && a.account.data.parsed.info;
      if (!info || !info.tokenAmount || !/^\d+$/.test(info.tokenAmount.amount || '')) return;
      if (info.state === 'frozen') return;
      var bal = BigInt(info.tokenAmount.amount);
      total += bal;
      var cand = { pubkey: a.pubkey, balance: bal, isAta: a.pubkey === preferred };
      if (bal >= amountRaw && (!best || (cand.isAta && !best.isAta) || (cand.isAta === best.isAta && bal > best.balance))) best = cand;
    });
    return { best: best, total: total, count: list.length };
  }

  async function _simulate(plan, microLamports, cuLimit) {
    var tx = buildTransfer(plan, microLamports, cuLimit, DUMMY_BLOCKHASH);
    var bytes = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
    return SOL.rpc.simulate(_b64(bytes), { commitment: 'confirmed' });
  }

  // prepare({ from, to, mint?, amountRaw, decimals?, program? }) -> plan. Throws Error with .code and .userMessage for
  // problems the user can fix (bad address, below rent, not enough tokens / SOL, blocked token extension ...).
  async function prepare(p) {
    p = p || {};
    function bad(code, msg) { var e = _err(code, msg); e.userMessage = msg; return e; }
    var from = p.from, to = p.to, isSol = !p.mint;
    if (!_validAddr(from)) throw bad('bad-from', 'The sending wallet is not a valid Solana address.');
    if (!_validAddr(to)) throw bad('bad-to', 'Enter a valid Solana address.');
    var amountRaw = typeof p.amountRaw === 'bigint' ? p.amountRaw : null;
    if (amountRaw === null || amountRaw <= BigInt(0)) throw bad('bad-amount', 'Enter an amount.');
    if (!isSol && !_validAddr(p.mint)) throw bad('bad-mint', 'Invalid token.');
    var program = isSol ? null : (p.program || SOL.PROGRAMS.token);
    if (!isSol && program !== SOL.PROGRAMS.token && program !== SOL.PROGRAMS.token2022) throw bad('bad-program', 'Unsupported token program.');

    var plan = {
      kind: isSol ? 'sol' : 'spl', from: from, to: to, mint: isSol ? null : p.mint, amountRaw: amountRaw,
      decimals: isSol ? 9 : p.decimals, program: program, sourceAccount: null, destAta: null, createAta: false,
      rentLamports: BigInt(0), warnings: [], extensions: [], recipient: null, senderLamports: null, cuLimit: 0, tiers: []
    };

    var balP = SOL.rpc.getBalance(from);
    var recP = _recipientInfo(to);
    var senderLamports = await balP;
    plan.senderLamports = senderLamports;
    var rec = await recP;
    plan.recipient = rec;

    if (isSol) {
      if (rec.known && !rec.exists && amountRaw < BigInt(SOL.RENT_EXEMPT_SYSTEM)) {
        throw bad('below-rent', 'The recipient is a new account. Send at least ' + SOL.lamportsToSol(SOL.RENT_EXEMPT_SYSTEM) + ' SOL so it can be created.');
      }
      if (rec.known && rec.exists && rec.owner !== SOL.PROGRAMS.system) plan.warnings.push('The recipient is a program-owned account, not a regular wallet.');
    } else {
      var mi = await _mintInfo(plan.mint, program);
      if (p.decimals != null && Number(p.decimals) !== mi.decimals) throw bad('decimals', 'Token decimals changed. Refresh and try again.');
      plan.decimals = mi.decimals; plan.extensions = mi.extensions;
      if (mi.extensions.indexOf('transferHook') >= 0) throw bad('blocked-ext', 'This token runs custom code on every transfer (transfer hook). It can\u2019t be sent from here yet.');
      if (mi.extensions.indexOf('nonTransferable') >= 0) throw bad('blocked-ext', 'This token can\u2019t be transferred.');
      if (mi.extensions.indexOf('transferFeeConfig') >= 0) plan.warnings.push('This token charges a transfer fee: the recipient will receive less than you send.');
      if (mi.extensions.indexOf('defaultAccountState') >= 0) plan.warnings.push('New accounts for this token may start frozen.');
      plan.destAta = ataAddress(to, plan.mint, program);
      var preferred = ataAddress(from, plan.mint, program);
      var src = await _sourceAccount(from, plan.mint, program, amountRaw, preferred);
      if (!src.best) {
        if (src.total >= amountRaw) throw bad('split-accounts', 'This balance is spread over several token accounts. Send a smaller amount.');
        throw bad('insufficient-token', 'Not enough tokens.');
      }
      plan.sourceAccount = src.best.pubkey;
      if (plan.destAta === plan.sourceAccount) throw bad('same-account', 'Sender and recipient token account are the same.');
      var dest = null, destKnown = true;
      try { dest = await SOL.rpc.getAccountInfo(plan.destAta, { encoding: 'base64' }); } catch (e) { destKnown = false; }
      if (!destKnown) throw bad('rpc', 'Couldn\u2019t check the recipient\u2019s token account. Try again.');
      if (dest && dest.owner !== program) throw bad('dest-owner', 'The recipient\u2019s token account belongs to a different program.');
      plan.createAta = !dest;
      if (plan.createAta) {
        var size = _tokenAccountSize(program, mi.extensions);
        var rent = null;
        try { rent = BigInt(await SOL.rpc.getMinimumBalanceForRentExemption(size)); } catch (e) { rent = null; }
        if (rent === null || rent <= BigInt(0)) rent = BigInt(size === 165 ? SOL.RENT_EXEMPT_TOKEN_ACCOUNT : 2074080);
        plan.rentLamports = rent;
      }
    }

    // size the compute budget by simulating once at price 0 (also surfaces on-chain errors before the user confirms)
    var defaultCu = isSol ? DEFAULT_CU.sol : (plan.createAta ? DEFAULT_CU.splAta : DEFAULT_CU.spl);
    if (program === SOL.PROGRAMS.token2022) defaultCu = Math.round(defaultCu * 1.5);
    var cu = defaultCu, simErr = null;
    try {
      var sim = await _simulate(plan, 0, 200000);
      if (sim && sim.err) simErr = sim.err;
      else if (sim && Number(sim.unitsConsumed) > 0) cu = Math.min(1400000, Math.max(Math.ceil(Number(sim.unitsConsumed) * 1.2) + 150, 600));
    } catch (e) { /* offline simulation: keep the default limit; the real send still runs preflight */ }
    plan.simErr = simErr;
    plan.cuLimit = cu;

    var recent = null;
    try { recent = await SOL.rpc.getRecentPrioritizationFees([from, isSol ? to : plan.destAta]); } catch (e) { recent = null; }
    plan.tiers = feeTiers(cu, recent);

    // balance checks that the simulation cannot always explain (rent for the recipient's new token account)
    var cheapest = plan.tiers[0].totalLamports;
    var need = cheapest + plan.rentLamports + (isSol ? amountRaw : BigInt(0));
    if (senderLamports < need) {
      var e3 = bad('insufficient-sol', isSol
        ? 'Not enough SOL for this amount plus the network fee.'
        : 'Not enough SOL for the network fee' + (plan.createAta ? ' and the recipient\u2019s new token account' : '') + '.');
      e3.data = { needLamports: need, haveLamports: senderLamports };
      throw e3;
    }
    if (isSol) {
      var left = senderLamports - amountRaw - cheapest;
      if (left > BigInt(0) && left < BigInt(SOL.RENT_EXEMPT_SYSTEM)) {
        plan.warnings.push('This leaves less than ' + SOL.lamportsToSol(SOL.RENT_EXEMPT_SYSTEM) + ' SOL in your wallet, which Solana may refuse. Use Max to keep the minimum.');
      }
    }
    return plan;
  }

  // Largest SOL amount that keeps the account open: balance - fee - rent-exempt minimum (never negative).
  function maxSol(senderLamports, feeLamports) {
    var v = _big(senderLamports) - _big(feeLamports) - BigInt(SOL.RENT_EXEMPT_SYSTEM);
    return v > BigInt(0) ? v : BigInt(0);
  }

  // ── send + confirm ──
  async function _confirm(sig, lastValid, raw64, onStatus) {
    var n = 0, now = function () { return cfg.now ? cfg.now() : Date.now(); };
    var started = now();
    while (now() - started < cfg.timeoutMs) {
      await _sleep(cfg.pollMs);
      n++;
      var st = null;
      try { st = (await SOL.rpc.getStatuses([sig]))[0]; } catch (e) { st = null; }
      if (st) {
        if (st.err) return { status: 'failed', err: st.err, slot: st.slot };
        if (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized') return { status: 'confirmed', slot: st.slot, finalized: st.confirmationStatus === 'finalized' };
      }
      if (n % cfg.rebroadcastEvery === 0) { try { await SOL.rpc.sendRaw(raw64, { skipPreflight: true }); } catch (e) { /* keep polling */ } }
      if (n % 2 === 0) {
        var h = null;
        try { h = await SOL.rpc.getBlockHeight('confirmed'); } catch (e) { h = null; }
        if (h != null && h > lastValid) {
          // the blockhash is dead: one last look, then it can never land
          try { var last = (await SOL.rpc.getStatuses([sig]))[0]; if (last && !last.err && last.confirmationStatus) return { status: 'confirmed', slot: last.slot }; if (last && last.err) return { status: 'failed', err: last.err, slot: last.slot }; } catch (e) { /* ignore */ }
          return { status: 'expired' };
        }
      }
    }
    return { status: 'unknown' };
  }

  // send(plan, tierId, onStatus) -> { signature, status: 'confirmed'|'failed'|'expired'|'unknown', slot?, err? }
  async function send(plan, tierId, onStatus) {
    var say = function (s) { try { if (typeof onStatus === 'function') onStatus(s); } catch (e) { /* ignore */ } };
    var tier = tierById(plan, tierId);
    say('signing');
    var kp = SOL.store.keypairFor(plan.from);
    if (!kp) { var l = _err('locked', 'locked'); l.userMessage = 'The wallet is locked. Unlock the app and try again.'; throw l; }
    var bh = await SOL.rpc.getLatestBlockhash('confirmed');
    var tx = buildTransfer(plan, tier.microLamports, plan.cuLimit, bh.blockhash);
    var chk = inspect(tx, plan);
    if (!chk.ok) { var s = _err('unsafe', 'Transaction self-check failed: ' + chk.reason); s.userMessage = 'The transaction did not pass the safety check, so it was not signed.'; throw s; }
    tx.sign(kp);
    var sig = SOL.b58.encode(tx.signature);
    var raw64 = _b64(tx.serialize());
    say('sending');
    try {
      await SOL.rpc.sendRaw(raw64, { skipPreflight: false });
    } catch (e) {
      // a node may have accepted it before the error came back: check before reporting a failure
      var maybe = null;
      try { maybe = (await SOL.rpc.getStatuses([sig]))[0]; } catch (e2) { maybe = null; }
      if (!maybe) { e.signature = sig; throw e; }
    }
    say('confirming');
    var r = await _confirm(sig, bh.lastValidBlockHeight, raw64, say);
    r.signature = sig;
    return r;
  }

  function configure(o) { Object.assign(cfg, o || {}); }

  SOL.tx = {
    BASE_FEE_PER_SIG: BASE_FEE_PER_SIG, MAX_PRIORITY_LAMPORTS: MAX_PRIORITY_LAMPORTS, TIER_DEFS: TIER_DEFS,
    ataAddress: ataAddress,
    ixTransferSol: ixTransferSol, ixCreateAtaIdempotent: ixCreateAtaIdempotent, ixTransferChecked: ixTransferChecked,
    priorityLamports: priorityLamports, feeTiers: feeTiers, tierById: tierById,
    buildTransfer: buildTransfer, inspect: inspect, prepare: prepare, maxSol: maxSol,
    friendlyError: friendlyError, send: send, configure: configure,
    confirm: _confirm   // (sig, lastValidBlockHeight, raw64, onStatus) -> { status: confirmed|failed|expired|unknown }
  };
})();
