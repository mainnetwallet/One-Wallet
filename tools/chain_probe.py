#!/usr/bin/env python3
"""Report which per-chain tables contain a given EVM chainId.

Usage:  python3 tools/chain_probe.py <chainId> [--sweep]

  <chainId>   decimal chain id, e.g. 534352 (Scroll)
  --sweep     also list every other file in frontend/, html-src/ and app/ that mentions the id
              (finds hooks that docs/adding-a-chain.md does not know about)

Run it on a chain that is already supported (e.g. 534352) to see the expected picture, then on the chain
you are adding. Every REQUIRED line must be OK; FEATURE lines only matter when the chain supports that feature.
Exit code is 1 when a REQUIRED file is missing the id. Not part of CI (it is a helper for adding chains).
"""
import os
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
S = 'frontend/scripts/'
W = S + 'features/wallet/app-main/'

REQUIRED = [
    (W + 'chain-config-and-rpc-fallback.js', 'BUILTIN_CHAINS entry'),
    ('html-src/partials/page-home.html', 'inline home pill CHAINS'),
    (W + 'send-state-and-chain-config.js', 'SEND_CHAIN_RPC / SEND_CHAIN_EXPLORER'),
    (W + 'add-token-by-contract-and-platform-lookup-part1.js', 'add-token RPC map'),
    (W + 'add-token-by-contract-and-platform-lookup-part2.js', 'add-token platform -> chainId maps'),
    (W + 'token-manager-defaults.js', 'default tokens'),
    (W + 'price-cache-rpc-fallback-and-token-loading-part2.js', 'TW_CHAIN_SLUG (logos)'),
    (S + 'core/sanitize-and-fetch.js', 'ONE_DS_CHAIN (DexScreener slug)'),
    (W + 'tx-history-store-and-status.js', 'history explorer map'),
    (W + 'tx-history-render.js', 'history explorer map + names'),
    (S + 'features/bridge/routes/bridge-balance-routes-and-explorers-part3.js', 'explorer map'),
    (S + 'shared/rpc-manager/rpc-manager.js', 'RPC manager explorer map'),
    (S + 'features/web3/web3-bridge/web3-wallet-and-chain-lookup.js', 'dApp native symbol / logo / emoji'),
    (S + 'features/web3/web3-bridge/web3-handle-request.js', 'dApp explorer map'),
    ('app/src/main/java/com/one/wallet/browser/InAppBrowserActivity.java', 'chainLogoFromId (hex id)'),
]

FEATURE = [
    ('swap', S + 'features/swap/swap-wallet-drawer/swap-networks-tokens-and-dex-routers.js'),
    ('swap', S + 'features/swap/swap-wallet-drawer/swap-live-prices-and-quote-generation.js'),
    ('swap', S + 'features/swap/base-swap-bot/bsb-fetch-swap-quotes.js'),
    ('bridge', S + 'features/bridge/bridge-shared-helpers-and-chain-rpc.js'),
    ('bridge', S + 'features/bridge/providers/bridge-provider-config.js'),
    ('bridge', S + 'features/bridge/providers/bridge-quote-fetch-and-token-button-part1.js'),
    ('bridge', S + 'features/bridge/execute/bridge-wallet-panel-and-execute-part1.js'),
    ('bridge', S + 'features/bridge/execute/bridge-exec-button.js'),
    ('bridge', S + 'features/bridge/execute/bridge-success-overlay.js'),
    ('bridge', S + 'features/bridge/pickers/bridge-chain-token-pickers-and-history-part3.js'),
    ('bridge', S + 'features/bridge/history/bridge-history-dropdown.js'),
    ('delegation (EIP-7702)', S + 'features/wallet/delegation-modal/delegation-step-bar-and-eip7702-part2.js'),
    ('transfer hub', S + 'features/transfer/transfer-hub/contract-verify-and-transfer-setup-part1.js'),
    ('popular chains', W + 'chainlist-rpc-import.js'),
]


def read(rel):
    try:
        with open(os.path.join(ROOT, rel), encoding='utf-8') as f:
            return f.read()
    except OSError:
        return None


def has(text, needles):
    return text is not None and any(n in text for n in needles)


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if len(args) != 1 or not args[0].isdigit():
        print(__doc__)
        return 2
    cid = int(args[0])
    needles_dec = [str(cid)]
    needles_hex = ['0x%x' % cid, '"0x%x"' % cid]
    print('chainId %d (hex 0x%x)\n' % (cid, cid))

    missing = 0
    print('REQUIRED')
    for rel, what in REQUIRED:
        text = read(rel)
        needles = needles_hex if rel.endswith('.java') else needles_dec
        ok = has(text, needles)
        if not ok:
            missing += 1
        state = 'OK     ' if ok else ('MISSING' if text is not None else 'NO FILE')
        print('  %s %s  (%s)' % (state, rel, what))

    print('\nFEATURE (only if the chain supports it)')
    for feat, rel in FEATURE:
        text = read(rel)
        state = 'ok     ' if has(text, needles_dec) else 'absent '
        print('  %s [%s] %s' % (state, feat, rel))

    if '--sweep' in sys.argv:
        known = {r for r, _ in REQUIRED} | {r for _, r in FEATURE}
        print('\nOTHER FILES that mention the id (check each; add it if the file is a per-chain table)')
        r = subprocess.run(
            ['grep', '-rlI', '--exclude-dir=.git', '--exclude-dir=vendor', '--exclude=eruda.js',
             '--exclude=CHANGELOG.md', '-e', needles_dec[0], '-e', needles_hex[0],
             'frontend', 'html-src', 'app'],
            cwd=ROOT, capture_output=True)
        for line in sorted(r.stdout.decode('utf-8', 'replace').splitlines()):
            if line not in known:
                print('  ' + line)

    print('\n%d REQUIRED file(s) missing the id' % missing)
    return 1 if missing else 0


if __name__ == '__main__':
    sys.exit(main())
