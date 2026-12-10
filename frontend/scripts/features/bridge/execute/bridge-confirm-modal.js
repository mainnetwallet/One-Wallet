
    /* ── Bridge Confirm Modal ── */
    window.brOpenConfirm = function() {
      // Solana source: the transaction is built, checked and simulated first (BridgeSol.review), which calls this again
      if (window.BridgeSol && window.BridgeSol.active() && !window.BridgeSol.confirmReady()) { window.BridgeSol.review(); return; }
      // Validation — same as brExecute guards
      if (!br || br.selectedRoute === null || !br.routes[br.selectedRoute]) {
        if (typeof brShowError === 'function') brShowError('Please select a route');
        return;
      }
      if (!br.senderKey && !(window.BridgeSol && window.BridgeSol.active())) {
        if (typeof brShowError === 'function') brShowError('Select a wallet (no private key)');
        return;
      }

      // Solana destination: the receiving address and the route's echo of it are checked before the modal opens
      if (window.BridgeSol && window.BridgeSol.destActive && window.BridgeSol.destActive() && !window.BridgeSol.destGate()) return;

      const route    = br.routes[br.selectedRoute];
      const isSame   = br.fromChain && br.toChain && br.fromChain.id === br.toChain.id;
      const est      = route.estimate || {};

      // ── Title ──
      var titleEl  = document.getElementById('brc-title');
      var execLbl  = document.getElementById('brc-execute-label');
      if (titleEl)  titleEl.textContent  = isSame ? 'Confirm swap' : 'Confirm bridge';
      if (execLbl)  execLbl.textContent  = isSame ? 'Confirm swap' : 'Confirm bridge';

      // ── Token amounts ──
      var fromSym = (br.fromToken && (br.fromToken.symbol || br.fromToken.sym)) || '?';
      var toSym   = (br.toToken   && (br.toToken.symbol   || br.toToken.sym))   || '?';
      var fromAmtStr = (document.getElementById('br-from-amount') ? document.getElementById('br-from-amount').value.trim() : '') || '0';
      var fromAmt = parseFloat(fromAmtStr) || 0;

      var toDecim = br.toToken ? (br.toToken.decimals || 18) : 18;
      var toAmt   = est.toAmount
        ? parseFloat(ethers.formatUnits(est.toAmount.toString(), toDecim))
        : 0;

      var _setEl = function(id, val) { var e = document.getElementById(id); if (e) e.textContent = val; };
      _setEl('brc-from-sym', fromSym);
      _setEl('brc-to-sym',   toSym);
      _setEl('brc-from-amt', fromAmt.toFixed(6));
      _setEl('brc-to-amt',   toAmt > 0 ? toAmt.toFixed(6) : '—');

      // USD values: reuse what the bridge page already shows
      var _copyUsd = function(dstId, srcId) {
        var src = document.getElementById(srcId);
        var t = src ? (src.textContent || '').trim() : '';
        _setEl(dstId, /\d/.test(t) ? t : '');
      };
      _copyUsd('brc-from-usd', 'br-from-usd');
      _copyUsd('brc-to-usd',   'br-to-usd');

      // rate
      var rateStr = (fromAmt > 0 && toAmt > 0)
        ? '1 ' + fromSym + ' = ' + (toAmt / fromAmt).toFixed(4) + ' ' + toSym
        : '—';
      _setEl('brc-rate', rateStr);

      // min received (use slippage from estimate or 0.5%)
      var slip = parseFloat(est.slippage || 0.5);
      var minRec = toAmt > 0 ? (toAmt * (1 - slip / 100)).toFixed(6) + ' ' + toSym : '—';
      _setEl('brc-min', minRec);

      // estimated time
      var timeRow = document.getElementById('brc-time-row');
      var estTime = est.executionDuration || route.executionDuration || null;
      if (estTime && !isSame) {
        var mins = Math.ceil(estTime / 60);
        _setEl('brc-time', '~' + mins + ' min');
        if (timeRow) timeRow.style.display = '';
      } else {
        if (timeRow) timeRow.style.display = isSame ? 'none' : '';
        _setEl('brc-time', isSame ? '' : '—');
      }

      // gas
      var gasStr = '—';
      if (route._gasFeeUsd) {
        gasStr = '~$' + parseFloat(route._gasFeeUsd).toFixed(4);
      } else if (route._feeUsd) {
        gasStr = '~$' + parseFloat(route._feeUsd).toFixed(4);
      } else if (est.gasCosts && est.gasCosts[0]) {
        var gc = est.gasCosts[0];
        gasStr = gc.amountUSD ? '~$' + parseFloat(gc.amountUSD).toFixed(4) : '—';
      }
      _setEl('brc-gas', gasStr);

      // bridge / platform fee — same fields and display rule as the route card (bridge-render-routes.js)
      var _protoFee =
        route._lifiProtocolFeeUsd  != null ? route._lifiProtocolFeeUsd  :
        route._protocolFeeUsd      != null ? route._protocolFeeUsd      :
        route._rangoProtocolFeeUsd != null ? route._rangoProtocolFeeUsd :
        route._socketBridgeFeeUsd  != null ? route._socketBridgeFeeUsd  :
        null;
      _setEl('brc-fee-label', isSame ? 'Platform fee' : 'Bridge fee');
      _setEl('brc-fee', _protoFee != null
        ? (_protoFee <= 0.01 ? 'FREE' : '$' + parseFloat(_protoFee).toFixed(3))
        : '\u2014');

      // provider
      var providerMap = { lifi: 'LiFi', rubic: 'Rubic', socket: 'Socket', rango: 'Rango', okx: 'OKX', kyber: 'KyberSwap' };
      var prov = route._provider || 'lifi';
      _setEl('brc-provider', providerMap[prov] || prov.toUpperCase());

      // recipient (same rule as brExecute: the box value, else the saved recipient, else the sender)
      var _recInp  = document.getElementById('br-recipient');
      var _recAddr = ((_recInp && _recInp.value) || '').trim() || br.recipientAddr || '';
      var _toSelf  = !_recAddr || (br.senderAddr && _recAddr.toLowerCase() === String(br.senderAddr).toLowerCase());
      var _recShow = _recAddr || br.senderAddr || '';
      _setEl('brc-recipient', _recShow
        ? _recShow.slice(0, 6) + '\u2026' + _recShow.slice(-4) + (_toSelf ? ' (you)' : '')
        : '\u2014');

      // ── Chain names (shown next to You pay / You receive, only cross-chain) ──
      var sheetEl = document.getElementById('br-confirm-sheet');
      if (sheetEl) sheetEl.classList.toggle('brc-same-chain', !!isSame);
      if (!isSame && br.fromChain && br.toChain) {
        _setEl('brc-from-chain-name', br.fromChain.name || ('Chain ' + br.fromChain.id));
        _setEl('brc-to-chain-name',   br.toChain.name   || ('Chain ' + br.toChain.id));
        var _setChainIcon = function(elId, chain) {
          var el = document.getElementById(elId);
          if (!el) return;
          var logo = chain.logoURI || chain.logo || null;
          if (logo) {
            el.innerHTML = '<img src="' + logo + '" style="width:16px;height:16px;border-radius:50%;object-fit:cover;display:block;" onerror="this.style.display=\'none\'">';
          } else {
            el.innerHTML = '<span>' + (chain.name || '?').slice(0,2).toUpperCase() + '</span>';
          }
        };
        _setChainIcon('brc-from-chain-icon', br.fromChain);
        _setChainIcon('brc-to-chain-icon',   br.toChain);
      }

      // ── Token icons ──
      var _setTokenIcon = function(elId, token, sym) {
        var el = document.getElementById(elId);
        if (!el || !token) return;
        var logo = token.logoURI || (typeof TOKEN_LOGOS !== 'undefined' && TOKEN_LOGOS[sym]) || null;
        var col  = (token.color || '#6366f1,#8b5cf6').split(',');
        var fb   = token.icon || sym.slice(0,2).toUpperCase();
        el.innerHTML = '';
        if (logo) {
          el.style.background = 'transparent';
          var img = document.createElement('img');
          img.src = logo;
          img.style.cssText = 'width:40px;height:40px;border-radius:50%;object-fit:cover;display:block;';
          img.onerror = function() {
            el.style.background = 'linear-gradient(135deg,' + col[0] + ',' + (col[1]||col[0]) + ')';
            el.innerHTML = '<span style="font-size:15px;font-weight:500;color:#fff;">' + fb + '</span>';
          };
          el.appendChild(img);
        } else {
          el.style.background = 'linear-gradient(135deg,' + col[0] + ',' + (col[1]||col[0]) + ')';
          el.innerHTML = '<span style="font-size:15px;font-weight:500;color:#fff;">' + fb + '</span>';
        }
      };
      _setTokenIcon('brc-from-icon', br.fromToken, fromSym);
      _setTokenIcon('brc-to-icon',   br.toToken,   toSym);

      // ── Reset execute button ──
      var execBtn = document.getElementById('brc-execute-btn');
      if (execBtn) {
        execBtn.disabled = false;
        execBtn.style.opacity = '1';
        execBtn.innerHTML = '<span id="brc-execute-label">' + (isSame ? 'Confirm swap' : 'Confirm bridge') + '</span>';
        execBtn.onclick = function() {
          this.disabled = true;
          this.style.opacity = '0.7';
          this.innerHTML = '<span class="material-icons-round" style="font-size:15px;animation:swSpin 0.8s linear infinite;">sync</span> Confirming\u2026';
          brCloseConfirm();
          brExecute();
        };
      }

      // Solana source: exact amounts, full receiving address and the checks that were made (bridge-flow-solana.js)
      var _solNotes = document.getElementById('brc-sol-notes');
      if (_solNotes) _solNotes.textContent = '';
      if (window.BridgeSol && window.BridgeSol.active()) window.BridgeSol.decorateConfirm();
      else if (window.BridgeSol && window.BridgeSol.destActive && window.BridgeSol.destActive()) window.BridgeSol.decorateDestConfirm();

      // ── Show modal ──
      var modal = document.getElementById('br-confirm-modal');
      if (!modal) { brExecute(); return; }
      modal.style.display = 'flex';
      modal.style.alignItems = 'flex-end';
      requestAnimationFrame(function(){
        requestAnimationFrame(function(){
          modal.classList.add('brc-visible');
        });
      });
      if (typeof haptic === 'function') haptic();
    };

    window.brCloseConfirm = function() {
      var modal = document.getElementById('br-confirm-modal');
      if (!modal) return;
      modal.classList.remove('brc-visible');
      setTimeout(function(){ modal.style.display = 'none'; }, 380);
    };

    // Swipe down to dismiss: shared gesture, see scripts/shared/ui/swipe-close-registry.js
    