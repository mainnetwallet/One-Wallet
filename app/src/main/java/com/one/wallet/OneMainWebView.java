package com.one.wallet;

import android.content.Context;
import android.util.AttributeSet;
import android.view.View;
import android.webkit.WebView;

/**
 * The wallet page's WebView.
 *
 * <p>Every dApp / WalletConnect request is signed and sent by JavaScript in this page, also while the in-app browser (a
 * separate, opaque activity) covers it. Android then reports the window as not visible, the page counts as hidden and
 * Chromium may slow down or hold back its timers. A send depends on them (ethers dispatches every RPC request from a
 * timer, and all network time limits are timers), so a confirmed transaction could stay on "Preparing transaction…".
 *
 * <p>While {@link #setKeepAwake keep-awake} is on, the page is told its window is still visible. It is only on while
 * the in-app browser is on screen; with the whole app in the background the real visibility applies again.
 */
public class OneMainWebView extends WebView {
    private boolean keepAwake;

    public OneMainWebView(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    /** UI thread only. */
    public void setKeepAwake(boolean on) {
        if (keepAwake == on) return;
        keepAwake = on;
        super.onWindowVisibilityChanged(on ? View.VISIBLE : getWindowVisibility());
    }

    @Override
    protected void onWindowVisibilityChanged(int visibility) {
        super.onWindowVisibilityChanged(keepAwake ? View.VISIBLE : visibility);
    }
}
