
        // ── Phrase box parser: only WORDS count ──
        // Each line is one phrase. Numbers ("7."), dots, commas, brackets, dashes and any other symbol are ignored,
        // so a pasted "7. word1 word2 ..." is read exactly like "word1 word2 ...". Words are lower-cased.
        // Returns one entry per line that has at least one word:
        //   { n, line, phrase, words, count, validCount, valid, reason }
        function _ktParsePhrases(text) {
            const out = [];
            const lines = String(text || '').split(/\r?\n/);
            const okCounts = [12, 15, 18, 21, 24];
            let n = 0;
            for (let li = 0; li < lines.length; li++) {
                const words = (lines[li].toLowerCase().match(/\p{L}+/gu) || []);
                if (words.length === 0) continue;
                n++;
                const phrase = words.join(' ');
                const validCount = okCounts.includes(words.length);
                let valid = false, reason = '';
                if (!validCount) {
                    reason = words.length + ' words';
                } else {
                    try {
                        valid = (typeof ethers !== 'undefined') ? ethers.Mnemonic.isValidMnemonic(phrase) : true;
                        if (!valid) reason = 'invalid word or checksum';
                    } catch (e) { valid = false; reason = 'invalid'; }
                }
                out.push({ n: n, line: li + 1, phrase: phrase, words: words, count: words.length, validCount: validCount, valid: valid, reason: reason });
            }
            return out;
        }

        // ── Generate keys: busy state (spinner on the button, no second tap until every wallet is done) ──
        window._ktGenBusy = false;
        const _KT_IDS_LOCKED = ['mnemonicInput', 'derivationPath', 'startIndex', 'numAddresses'];

        function _ktSetGenBusy(busy, label) {
            window._ktGenBusy = busy;
            const btn = document.getElementById('generateKeysBtn');
            if (btn) {
                if (busy) {
                    if (!btn.getAttribute('data-label')) btn.setAttribute('data-label', btn.textContent);
                    btn.disabled = true;
                    btn.style.opacity = '0.85';
                    btn.style.cursor = 'wait';
                    btn.innerHTML = '<span class="kt-spin" aria-hidden="true"></span><span class="kt-spin-t">' + (label || 'Generating…') + '</span>';
                } else {
                    btn.textContent = btn.getAttribute('data-label') || 'Generate keys';
                    btn.removeAttribute('data-label');
                    updatePhraseCount();
                }
            }
            const clr = document.querySelector('#phraseToKeyUI .ap-clear');
            if (clr) { clr.disabled = busy; clr.style.opacity = busy ? '0.45' : ''; }
            _KT_IDS_LOCKED.forEach(id => { const el = document.getElementById(id); if (el) el.disabled = busy; });
        }

        // Let the browser paint the spinner / progress between chunks of work
        function _ktYield() {
            return new Promise(resolve => setTimeout(resolve, 0));
        }

        async function generateKeysFromPhrase() {
            if (window._ktGenBusy) return; // already running: ignore extra taps
            let started = false;
            try {
                const mnemonicInput = document.getElementById('mnemonicInput').value.trim();
                const derivationPath = document.getElementById('derivationPath').value.trim() || "m/44'/60'/0'/0/0";
                const numAddresses = Math.min(1000, Math.max(1, parseInt(document.getElementById('numAddresses').value) || 1));
                const startIndex = Math.max(0, parseInt((document.getElementById('startIndex') || {}).value) || 0);

                if (!mnemonicInput) {
                    logMessagePhraseToKey('error', '❌ Please enter at least one mnemonic phrase');
                    return;
                }

                // Only words count: numbering / symbols in front of or between words are ignored
                const phrases = _ktParsePhrases(mnemonicInput).map(x => x.phrase);

                if (phrases.length === 0) {
                    logMessagePhraseToKey('error', '❌ No valid phrases found');
                    return;
                }

                // A Solana path (m/44'/501'/...) in the existing "Derivation path" box derives Solana wallets instead
                const _ktSolP = (window.ThSol && typeof window.ThSol.phrasePath === 'function') ? window.ThSol.phrasePath(derivationPath) : null;
                if (_ktSolP && _ktSolP.error) {
                    logMessagePhraseToKey('error', '❌ ' + _ktSolP.error);
                    return;
                }
                const _ktSolScheme = _ktSolP ? _ktSolP.scheme : null;

                started = true;
                _ktSetGenBusy(true, 'Generating…');
                await _ktYield(); // paint the spinner before the heavy work starts

                const container = document.getElementById('generatedKeysContainer');
                container.innerHTML = '';

                const generatedKeys = [];
                const generatedAddresses = [];

                let successCount = 0;
                let errorCount = 0;
                const totalPlanned = phrases.length * numAddresses;
                let doneCount = 0;
                let lastYield = Date.now();

                // Process each phrase
                for (let phraseIndex = 0; phraseIndex < phrases.length; phraseIndex++) {
                    const mnemonic = phrases[phraseIndex];

                    // Validate mnemonic word count
                    const words = mnemonic.split(/\s+/);
                    const validWordCounts = [12, 15, 18, 21, 24];

                    if (!validWordCounts.includes(words.length)) {
                        logMessagePhraseToKey('error', `❌ Phrase #${phraseIndex + 1}: Invalid word count (${words.length}). Must be ${validWordCounts.join(', ')} words. Skipping...`);
                        errorCount++;
                        doneCount += numAddresses;
                        continue;
                    }

                    // Validate and create mnemonic
                    let mnemonicObj;
                    try {
                        mnemonicObj = ethers.Mnemonic.fromPhrase(mnemonic);
                    } catch (error) {
                        logMessagePhraseToKey('error', `❌ Phrase #${phraseIndex + 1}: Invalid mnemonic - ${error.message}. Skipping...`);
                        errorCount++;
                        doneCount += numAddresses;
                        continue;
                    }

                    // Seed is computed once per phrase (the slow PBKDF2 step); each wallet is then a cheap child derivation
                    let rootNode = null;
                    let _ktSolSeed = null;
                    if (_ktSolScheme) {
                        try { _ktSolSeed = window.ThSol.seed(mnemonic); } catch (e) {
                            logMessagePhraseToKey('error', `❌ Phrase #${phraseIndex + 1}: ${String(e && e.message || e).replace(/[<>]/g, '')}. Skipping...`);
                            errorCount++;
                            doneCount += numAddresses;
                            continue;
                        }
                    } else {
                    try {
                        rootNode = ethers.HDNodeWallet.fromMnemonic(mnemonicObj, 'm');
                    } catch (e) { rootNode = null; }
                    }

                    // Phrase header (compact caption line)
                    const phraseHeader = document.createElement('div');
                    phraseHeader.className = 'kt-phead';
                    phraseHeader.textContent = `Phrase #${phraseIndex + 1} · ${words.length} words · wallets #${startIndex} to #${startIndex + numAddresses - 1}`;
                    container.appendChild(phraseHeader);

                    let frag = document.createDocumentFragment();

                    // Generate keys for this phrase
                    for (let i = 0; i < numAddresses; i++) {
                        try {
                            // Modify path for multiple addresses
                            const walletIndex = startIndex + i;
                            let modifiedPath = derivationPath.replace(/\/\d+('?)$/, `/${walletIndex}$1`);
                            let privateKey, address;
                            if (_ktSolScheme) {
                                // Solana: base58 address and 64-byte base58 secret key (the format Phantom / Solflare import)
                                const _sd = window.ThSol.derive(_ktSolSeed, walletIndex, _ktSolScheme);
                                modifiedPath = _sd.path; privateKey = _sd.secret; address = _sd.address;
                            } else {
                            const hdNode = (rootNode && /^m\//.test(modifiedPath))
                                ? rootNode.derivePath(modifiedPath.slice(2))
                                : ethers.HDNodeWallet.fromMnemonic(mnemonicObj, modifiedPath);
                            privateKey = hdNode.privateKey;
                            address = hdNode.address;
                            }

                            generatedKeys.push(privateKey);
                            generatedAddresses.push(address);
                            successCount++;

                            // Compact row for each wallet: short address, masked key, reveal + copy icons
                            const _short = address.slice(0, 8) + '...' + address.slice(-6);
                            const _mask = privateKey.slice(0, 4) + '••••••••' + privateKey.slice(-4);
                            const keyCard = document.createElement('div');
                            keyCard.className = 'kt-rrow';
                            keyCard.setAttribute('data-scope', 'p2k');
                            keyCard.setAttribute('data-addr', address);
                            keyCard.setAttribute('data-key', privateKey);
                            keyCard.setAttribute('data-key-mask', _mask);
                            keyCard.innerHTML = `
                                <span class="kt-idx" title="${modifiedPath}">#${walletIndex}</span>
                                <div class="kt-main">
                                    <div class="kt-addr" title="Tap to copy address" onclick="ktCopyText(this,'addr')">${_short}</div>
                                    <div class="kt-key" title="Tap to copy private key" onclick="ktCopyText(this,'key')">${_mask}</div>
                                </div>
                                <button type="button" class="kt-ib" onclick="ktToggleKey(this)" title="Show / hide private key" aria-label="Show or hide private key"><span class="material-icons-round">visibility_off</span></button>
                                <button type="button" class="kt-ib" onclick="ktCopy(this,'addr')" title="Copy address" aria-label="Copy address"><span class="material-icons-round">place</span></button>
                                <button type="button" class="kt-ib" onclick="ktCopy(this,'key')" title="Copy private key" aria-label="Copy private key"><span class="material-icons-round">vpn_key</span></button>
                            `;
                            frag.appendChild(keyCard);

                        } catch (error) {
                            logMessagePhraseToKey('error', `   ❌ Failed to generate wallet #${startIndex + i}: ${error.message}`);
                            errorCount++;
                        }

                        doneCount++;
                        // Every ~40 ms: flush rows, update the counter on the button and let the UI repaint
                        if (Date.now() - lastYield > 40) {
                            container.appendChild(frag);
                            frag = document.createDocumentFragment();
                            const lbl = document.querySelector('#generateKeysBtn .kt-spin-t');
                            if (lbl) lbl.textContent = `Generating… ${doneCount}/${totalPlanned}`;
                            safeShowElement('outputSection');
                            await _ktYield();
                            lastYield = Date.now();
                        }
                    }
                    container.appendChild(frag);
                }

                // Store for copy all functionality
                window.generatedPrivateKeys = generatedKeys;
                window.generatedAddresses = generatedAddresses;

                // Show output section
                safeShowElement('outputSection');

                if (errorCount > 0) {
                    logMessagePhraseToKey('error', `   ❌ Errors: ${errorCount}`);
                }

            } catch (error) {
                logMessagePhraseToKey('error', '❌ Error: ' + error.message);
            } finally {
                if (started) _ktSetGenBusy(false);
            }
        }

        function copyToClipboardLog(text, label) {
            // Android WebView: use native bridge
            if (window.isOneAndroid && window.OneAndroid && window.OneAndroid.copyToClipboard) {
                window.OneAndroid.copyToClipboard(text);
                logMessagePhraseToKey('success', `✅ ${label} copied to clipboard!`);
                return;
            }
            const _ok = () => logMessagePhraseToKey('success', `✅ ${label} copied to clipboard!`);
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text).then(_ok).catch(() => fallbackCopyToClipboard(text, _ok));
            } else {
                fallbackCopyToClipboard(text, _ok);
            }
        }

        function copyAllKeys() {
            if (!window.generatedPrivateKeys || window.generatedPrivateKeys.length === 0) {
                logMessagePhraseToKey('error', '❌ No keys to copy');
                return;
            }
            
            const allKeys = window.generatedPrivateKeys.join('\n');
            
            // Try modern clipboard API first
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(allKeys).then(() => {
                    logMessagePhraseToKey('success', `✅ All ${window.generatedPrivateKeys.length} private keys copied!`);
                }).catch(err => {
                    // Fallback for mobile browsers
                    fallbackCopyToClipboard(allKeys, () => {
                        logMessagePhraseToKey('success', `✅ All ${window.generatedPrivateKeys.length} private keys copied!`);
                    });
                });
            } else {
                // Use fallback for older browsers
                fallbackCopyToClipboard(allKeys, () => {
                    logMessagePhraseToKey('success', `✅ All ${window.generatedPrivateKeys.length} private keys copied!`);
                });
            }
        }

        function _thCopyAllPhraseAddresses() {
            if (!window.generatedAddresses || window.generatedAddresses.length === 0) {
                logMessagePhraseToKey('error', '❌ No addresses to copy');
                return;
            }
            
            const allAddresses = window.generatedAddresses.join('\n');
            
            // Try modern clipboard API first
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(allAddresses).then(() => {
                    logMessagePhraseToKey('success', `✅ All ${window.generatedAddresses.length} addresses copied!`);
                }).catch(err => {
                    // Fallback for mobile browsers
                    fallbackCopyToClipboard(allAddresses, () => {
                        logMessagePhraseToKey('success', `✅ All ${window.generatedAddresses.length} addresses copied!`);
                    });
                });
            } else {
                // Use fallback for older browsers
                fallbackCopyToClipboard(allAddresses, () => {
                    logMessagePhraseToKey('success', `✅ All ${window.generatedAddresses.length} addresses copied!`);
                });
            }
        }
        
        // Fallback copy method for mobile browsers
        function fallbackCopyToClipboard(text, callback) {
            const textArea = document.createElement('textarea');
            textArea.value = text;
            textArea.style.position = 'fixed';
            textArea.style.top = '0';
            textArea.style.left = '0';
            textArea.style.width = '2em';
            textArea.style.height = '2em';
            textArea.style.padding = '0';
            textArea.style.border = 'none';
            textArea.style.outline = 'none';
            textArea.style.boxShadow = 'none';
            textArea.style.background = 'transparent';
            document.body.appendChild(textArea);
            textArea.focus();
            textArea.select();
            
            try {
                document.execCommand('copy');
                if (callback) callback();
            } catch (err) {
                logMessagePhraseToKey('error', '❌ Failed to copy');
            }
            
            document.body.removeChild(textArea);
        }

        function clearPhraseToKey() {
            if (window._ktGenBusy) return;
            document.getElementById('mnemonicInput').value = '';
            document.getElementById('derivationPath').value = "m/44'/60'/0'/0/0";
            document.getElementById('numAddresses').value = '1';
            if (document.getElementById('startIndex')) document.getElementById('startIndex').value = '0';
            if (typeof ktUpdateRangeHint === 'function') ktUpdateRangeHint();
            document.getElementById('generatedKeysContainer').innerHTML = '';
            safeHideElement('outputSection');
            document.getElementById('phraseCountBadge').textContent = '0 phrases';
            updatePhraseCount();
            
            window.generatedPrivateKeys = [];
            window.generatedAddresses = [];
            
            clearLogPhraseToKey();
        }
        
        // Update phrase count badge: how many lines are valid phrases (12/15/18/21/24 words, valid checksum)
        function updatePhraseCount() {
            const parsed = _ktParsePhrases(document.getElementById('mnemonicInput').value);
            const validN = parsed.filter(x => x.valid).length;
            const badN = parsed.length - validN;

            const badge = document.getElementById('phraseCountBadge');
            if (badge) {
                let txt = `${validN} valid`;
                if (badN > 0) txt += ` · ${badN} invalid`;
                if (parsed.length === 0) txt = '0 phrases';
                badge.textContent = txt;
                badge.style.color = parsed.length === 0 ? '' : (badN > 0 ? '#f59e0b' : '#10b981');
            }

            // Hint under the box: say which lines are not valid and why
            const hint = document.getElementById('phraseHint');
            if (hint) {
                if (!hint.getAttribute('data-default')) hint.setAttribute('data-default', hint.textContent);
                const bad = parsed.filter(x => !x.valid);
                if (bad.length === 0) {
                    hint.textContent = hint.getAttribute('data-default');
                    hint.style.color = '';
                } else {
                    const shown = bad.slice(0, 4).map(x => `#${x.n} (${x.reason})`).join(' · ');
                    hint.textContent = `Not valid: ${shown}${bad.length > 4 ? ` · +${bad.length - 4} more` : ''}`;
                    hint.style.color = '#f59e0b';
                }
            }

            // Enable / disable Generate Keys button (needs at least one valid phrase)
            const genBtn = document.getElementById('generateKeysBtn');
            if (genBtn) {
                const hasPhrase = validN >= 1 && !window._ktGenBusy;
                genBtn.disabled = !hasPhrase;
                genBtn.style.opacity = hasPhrase ? '1' : '0.45';
                genBtn.style.cursor  = hasPhrase ? 'pointer' : 'not-allowed';
            }
        }
        
        // Initialize phrase count update on input
        document.addEventListener('DOMContentLoaded', () => {
            const mnemonicInput = document.getElementById('mnemonicInput');
            if (mnemonicInput) {
                mnemonicInput.addEventListener('input', updatePhraseCount);
            }
            // Gate: Check Balances button enabled only when inputBalanceCheck has ≥1 entry
            const balanceInput = document.getElementById('inputBalanceCheck');
            const checkBtn = document.getElementById('checkBalancesBtn');
            if (balanceInput && checkBtn) {
                balanceInput.addEventListener('input', function() {
                    const hasEntry = balanceInput.value.trim().length > 0;
                    checkBtn.disabled = !hasEntry;
                    checkBtn.style.opacity = hasEntry ? '1' : '0.45';
                    checkBtn.style.cursor  = hasEntry ? 'pointer' : 'not-allowed';
                });
            }
        });

