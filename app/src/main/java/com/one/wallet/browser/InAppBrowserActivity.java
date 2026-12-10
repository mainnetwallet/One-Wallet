package com.one.wallet.browser;

import com.one.wallet.MainActivity;
import com.one.wallet.R;

import android.annotation.SuppressLint;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.PopupMenu;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;
import androidx.recyclerview.widget.GridLayoutManager;
import androidx.recyclerview.widget.ItemTouchHelper;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

public class InAppBrowserActivity extends AppCompatActivity {

    public static final String EXTRA_URL         = "extra_url";
    public static final String EXTRA_TITLE       = "extra_title";
    public static final String EXTRA_OPEN_SEARCH = "extra_open_search";
    /** Set by the Home "Browser" button: continue on the last tab; with no saved tab, start a new tab with the search box open. */
    public static final String EXTRA_RESUME      = "extra_resume";
    public static final String EXTRA_SHOW_TABS   = "extra_show_tabs";
    public static final int    RESULT_OPEN_WALLET_DRAWER = 9001;

    private static final String PREFS_NAME   = "one_browser_prefs";
    private static final String HISTORY_KEY  = "browser_history";
    private static final int    HISTORY_MAX  = 30;
    private static final String TABS_KEY     = "browser_tabs";
    private static final String ACTIVE_TAB_KEY = "browser_active_tab";
    private static final String PINNED_TABS_KEY = "browser_tabs_pinned";
    private static final String TAB_LIST_MODE_KEY = "browser_tab_list_mode";
    /** A new tab with no link opens this page instead of staying black. */
    private static final String DEFAULT_NEW_TAB_URL = "https://www.google.com";
    private static final int FILTER_ALL = 0, FILTER_CONNECTED = 1, FILTER_PINNED = 2;

    // ── Tab model ────────────────────────────────────────────────
    private static class Tab {
        WebView  webView;
        String   url   = "";
        String   title = "New Tab";
        boolean  loading = false;
        Bitmap   favicon = null;
        boolean  desktopMode = false;
        boolean  loaded = false; // false = restored but not yet loaded (lazy)
        Tab      opener = null;  // tab this one was opened from (e.g. "View on explorer"); Back returns to it
        Bitmap   thumb = null;   // in-memory page preview for the tab switcher (never written to disk)
        boolean  pinned = false; // pinned tabs sort first and survive "Close all"
        boolean  connected = false; // dApp on this tab has a connected wallet (informational dot only)
        boolean  devTools = false;  // Eruda DevTools (console / elements / network ...) shown on this tab; re-injected on every page load
    }

    /** What is needed to bring back a tab that was just closed from the switcher. */
    private static class ClosedTab {
        final String url, title; final boolean pinned; final int index;
        ClosedTab(String url, String title, boolean pinned, int index) {
            this.url = url; this.title = title; this.pinned = pinned; this.index = index;
        }
    }

    private final List<Tab> tabs    = new ArrayList<>();
    private int             activeTab = 0;

    // ── UI refs ──────────────────────────────────────────────────
    private FrameLayout  webViewContainer;
    private ProgressBar  progressBar;
    private TextView     tvUrl;
    private ImageButton  btnBack, btnForward, btnClose, btnNewTab, btnWallet, btnMenu, btnCloseToProfile;
    private ImageView    ivLock;
    private TextView     tvTabCount;
    private View         btnTabSwitcher;

    // Tab switcher panel
    private View         tabSwitcherOverlay;
    private RecyclerView rvTabs;
    private TabAdapter   tabAdapter;
    private TextView     tvSwitcherCount, tvTabsEmpty, chipTabsAll, chipTabsConnected, chipTabsPinned;
    private EditText     etTabSearch;
    private View         tabUndoBar;
    private ImageButton  btnToggleTabLayout;
    private int          tabFilter = FILTER_ALL;
    private String       tabQuery = "";
    private boolean      tabListMode = false;
    /** While true, switchToTab does not load a tab that has not been opened yet (tab switcher launch). */
    private boolean      suppressLazyLoad = false;
    private ClosedTab    lastClosedTab = null;
    private final android.os.Handler uiHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable hideUndoRunnable = this::hideUndoBar;

    // 3-dot menu sheet + find in page
    private View         browserMenuOverlay, browserMenuSheet, findBar;
    private ImageView    ivMenuFavicon, ivMenuLock;
    private TextView     tvMenuTitle, tvMenuHost, tvMenuConnected, tvMenuWalletTitle, tvMenuWalletSub, tvFindCount;
    private androidx.appcompat.widget.SwitchCompat switchDesktopSite, switchDevTools;
    private EditText     etFind;

    // History panel
    private TextView     tvHistoryCount, tvHistoryEmpty;
    private EditText     etHistorySearch;
    private String       historyQuery = "";

    private boolean      pendingShowTabs = false;

    // History overlay
    private View         historyOverlay;
    private RecyclerView rvHistory;
    private HistoryAdapter historyAdapter;

    // Search overlay
    private LinearLayout searchOverlay;
    private EditText     etSearch;
    private TextView     btnSearchGo;
    private TextView     btnSearchPaste;
    private ImageButton  btnSearchCancel;
    private View         searchDismissArea;

    private final AtomicInteger web3ReqId = new AtomicInteger(1);

    // ── Persistent wallet selection across page navigations & app restarts ──
    private static final String KEY_SELECTED_WALLET = "selected_wallet_address";
    private volatile String selectedWalletAddress = null;

    // ── Chain selector ──────────────────────────────────────────
    private static final String KEY_SELECTED_CHAIN_ID   = "selected_chain_id";
    private static final String KEY_SELECTED_CHAIN_NAME = "selected_chain_name";
    private volatile String selectedChainId      = "0x1";
    private volatile String selectedChainName    = "ETH";
    private String selectedChainLogoURI = null;
    // ── Solana family (P12): a family switch of the browser that never touches selectedChainId / selectedChainName ──
    private static final String KEY_SOL_FAMILY          = "selected_family_svm";
    private static final String KEY_SELECTED_SOL_WALLET = "selected_sol_wallet";
    private volatile boolean solFamily = false;           // chain button shows Solana, the wallet drawer lists Solana wallets
    private volatile String  selectedSolAddress = null;   // wallet chosen for Solana sites (browser-wide, like the EVM one)
    private boolean walletDrawerSvm = false;              // what the open wallet drawer lists (set when it opens)
    private String  solChainName = "Solana";
    private String  solChainLogoURI = null;
    private android.widget.LinearLayout btnChainSelector;
    private android.widget.ImageView ivChainLogo;

    // ── Native chain picker (desktop-mode safe) ──────────────────
    private View         nativeChainPickerOverlay;
    private View         nativeChainPickerSheet;
    private RecyclerView rvNativeChains;
    private EditText     etNativeChainSearch;
    private NativeChainAdapter nativeChainAdapter;
    private java.util.List<java.util.Map<String,String>> allChainsList = new java.util.ArrayList<>();

    // ── Native wallet drawer (desktop-mode safe) ─────────────────
    private View         nativeWalletDrawerOverlay;
    private android.view.View nativeWalletDrawer;
    private RecyclerView rvNativeWalletGroups;
    private TextView     tvNativeWalletActive;
    private TextView     tvNativeWalletGroupCount;
    private NativeWalletGroupAdapter nativeWalletGroupAdapter;
    private org.json.JSONArray nativeWalletGroupsData = new org.json.JSONArray();
    // USD value cells of the native drawer (group card + wallet row), kept up to date from the wallet page (WUV)
    private final java.util.Map<String, TextView> nativeValueViews = new java.util.HashMap<>();
    private final java.util.Map<String, String[]> nativeValueCache = new java.util.HashMap<>();  // key -> { text, cls }
    private final android.os.Handler nativeValueHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private Runnable nativeValuePoll = null;
    private int      nativeValueIdle = 0;
    private long     nativeValuePollUntil = 0L;

    // ── Strict validation + JS-literal helpers for page-controlled bridge input ──
    // Strings that originate in a dApp page must never be spliced into JS that runs in the
    // key-holding main WebView without (a) validation at the bridge entry and (b) JSON quoting.
    private static final java.util.regex.Pattern ADDRESS_RE =
        java.util.regex.Pattern.compile("^0x[0-9a-fA-F]{40}$");
    private static final java.util.regex.Pattern CHAIN_ID_RE =
        java.util.regex.Pattern.compile("^0x[0-9a-fA-F]{1,16}$");
    private static final java.util.regex.Pattern METHOD_RE =
        java.util.regex.Pattern.compile("^[A-Za-z0-9_.:-]{1,64}$");

    public static boolean isValidAddress(String s) { return s != null && ADDRESS_RE.matcher(s).matches(); }
    public static boolean isValidChainId(String s) { return s != null && CHAIN_ID_RE.matcher(s).matches(); }
    // Solana addresses are base58 public keys (32 bytes -> 32 to 44 characters); case matters.
    private static final java.util.regex.Pattern SOL_ADDRESS_RE =
        java.util.regex.Pattern.compile("^[1-9A-HJ-NP-Za-km-z]{32,44}$");
    public static boolean isValidSolAddress(String s) { return s != null && SOL_ADDRESS_RE.matcher(s).matches(); }
    /** True only for absolute http(s) URLs; page JS must not open other schemes (file:, intent:, javascript:). */
    private static final java.util.Set<String> EXTERNAL_SCHEMES =
        new java.util.HashSet<>(java.util.Arrays.asList("mailto", "tel", "sms", "smsto"));

    /** Schemes a dApp page may hand to the system after a user tap. */
    static boolean isAllowedExternalScheme(Uri u) {
        String sch = u != null ? u.getScheme() : null;
        return sch != null && EXTERNAL_SCHEMES.contains(sch.toLowerCase(java.util.Locale.ROOT));
    }

    static boolean isHttpUrl(String url) {
        if (url == null) return false;
        String u = url.trim().toLowerCase(java.util.Locale.ROOT);
        return u.startsWith("https://") || u.startsWith("http://");
    }
    public static boolean isValidMethod(String s)  { return s != null && METHOD_RE.matcher(s).matches(); }

    // ── Web3 request identity ───────────────────────────────────────────────────────────────
    // addJavascriptInterface exposes OneWeb3Bridge to every frame of a page, including
    // third-party iframes, and the bridge cannot tell which frame called it. Each call therefore
    // has to carry a token that only the provider injected into the top frame knows. The token is
    // bound to the top document's origin, so one site's token is useless while a tab shows another.
    private static final byte[] BRIDGE_SECRET = new byte[32];
    static { new java.security.SecureRandom().nextBytes(BRIDGE_SECRET); }

    /** Same string as JavaScript's location.origin for an http(s) URL, else null. */
    static String originOf(String url) {
        if (!isHttpUrl(url)) return null;
        Uri u = Uri.parse(url.trim());
        String authority = u.getEncodedAuthority();
        if (u.getScheme() == null || authority == null) return null;
        authority = authority.substring(authority.lastIndexOf('@') + 1)
            .toLowerCase(java.util.Locale.ROOT);
        String scheme = u.getScheme().toLowerCase(java.util.Locale.ROOT);
        String defaultPort = "https".equals(scheme) ? ":443" : ":80";
        if (authority.endsWith(defaultPort)) {
            authority = authority.substring(0, authority.length() - defaultPort.length());
        }
        return authority.isEmpty() ? null : scheme + "://" + authority;
    }

    /** What the confirmation sheet shows: the host for https, the full origin for plain http. */
    static String displayHost(String origin) {
        return origin.startsWith("https://") ? origin.substring("https://".length()) : origin;
    }

    static String bridgeToken(String origin) {
        try {
            javax.crypto.Mac mac = javax.crypto.Mac.getInstance("HmacSHA256");
            mac.init(new javax.crypto.spec.SecretKeySpec(BRIDGE_SECRET, "HmacSHA256"));
            StringBuilder hex = new StringBuilder();
            for (byte b : mac.doFinal(origin.getBytes(java.nio.charset.StandardCharsets.UTF_8))) {
                hex.append(String.format(java.util.Locale.ROOT, "%02x", b & 0xff));
            }
            return hex.toString();
        } catch (java.security.GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    /** True when {@code token} belongs to the document {@code wv} is showing. UI thread only. */
    private static boolean isTokenFor(WebView wv, String token) {
        String origin = originOf(wv.getUrl());
        if (origin == null || token == null) return false;
        return java.security.MessageDigest.isEqual(
            bridgeToken(origin).getBytes(java.nio.charset.StandardCharsets.UTF_8),
            token.getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }

    /** Returns {@code s} as a complete, double-quoted JavaScript string literal (quotes included). */
    public static String jsStr(String s) {
        String q = JSONObject.quote(s == null ? "" : s);
        return q.replace(String.valueOf((char) 0x2028), "\\u2028")
                .replace(String.valueOf((char) 0x2029), "\\u2029");
    }

    public void saveSelectedChain(String id, String name, String logoURI) {
        selectedChainId      = id;
        selectedChainName    = name;
        selectedChainLogoURI = (logoURI != null && !logoURI.isEmpty()) ? logoURI : chainLogoFromId(id);
        getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit()
            .putString(KEY_SELECTED_CHAIN_ID,   id   != null ? id   : "0x1")
            .putString(KEY_SELECTED_CHAIN_NAME, name != null ? name : "ETH")
            .putString("selected_chain_logo",   selectedChainLogoURI != null ? selectedChainLogoURI : "")
            .apply();
    }

    private void loadSelectedChain() {
        android.content.SharedPreferences p = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        selectedChainId      = p.getString(KEY_SELECTED_CHAIN_ID,   "0x1");
        selectedChainName    = p.getString(KEY_SELECTED_CHAIN_NAME, "ETH");
        selectedChainLogoURI = p.getString("selected_chain_logo",   null);
        if (selectedChainLogoURI != null && selectedChainLogoURI.isEmpty())
            selectedChainLogoURI = null;
        // If no saved logo, derive from chainId using TrustWallet assets
        if (selectedChainLogoURI == null)
            selectedChainLogoURI = chainLogoFromId(selectedChainId);
        // Solana family + the wallet chosen for Solana sites (a saved value is used only when it is a well-formed address)
        solFamily       = p.getBoolean(KEY_SOL_FAMILY, false);
        solChainName    = p.getString("sol_chain_name", "Solana");
        solChainLogoURI = p.getString("sol_chain_logo", null);
        if (solChainLogoURI != null && solChainLogoURI.isEmpty()) solChainLogoURI = null;
        String savedSol = p.getString(KEY_SELECTED_SOL_WALLET, "");
        selectedSolAddress = isValidSolAddress(savedSol) ? savedSol : null;
    }

    /** Switches the browser between EVM and Solana. The EVM chain (selectedChainId / name / logo) is never touched. */
    private void setSolFamily(boolean on, String name, String logo) {
        solFamily = on;
        android.content.SharedPreferences.Editor ed = getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit();
        ed.putBoolean(KEY_SOL_FAMILY, on);
        if (on) {
            solChainName    = (name != null && !name.isEmpty()) ? name : "Solana";
            solChainLogoURI = (logo != null && !logo.isEmpty()) ? logo : null;
            ed.putString("sol_chain_name", solChainName).putString("sol_chain_logo", solChainLogoURI != null ? solChainLogoURI : "");
            updateChainButton();
        }
        ed.apply();
    }

    /** The wallet chosen for Solana sites, from memory or the saved value (called by OneAndroidBridge). */
    public String getPersistedSolWalletAddress() {
        String addr = selectedSolAddress;
        if (addr == null || addr.isEmpty()) {
            addr = getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getString(KEY_SELECTED_SOL_WALLET, "");
        }
        return isValidSolAddress(addr) ? addr : "";
    }

    public static String chainLogoFromId(String hexId) {
        if (hexId == null) return "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/info/logo.png";
        java.util.Map<String, String> m = new java.util.HashMap<>();
        m.put("0x1",     "ethereum");
        m.put("0x38",    "smartchain");
        m.put("0x89",    "polygon");
        m.put("0xa4b1",  "arbitrum");
        m.put("0xa",     "optimism");
        m.put("0x2105",  "base");
        m.put("0xa86a",  "avalanchec");
        m.put("0xfa",    "fantom");
        m.put("0xa4ec",  "celo");
        m.put("0x64",    "xdai");
        m.put("0xe708",  "linea");
        m.put("0x82750", "scroll");
        String slug = m.get(hexId.toLowerCase());
        if (slug == null) return null;
        return "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/" + slug + "/info/logo.png";
    }

    public void updateChainButton() {
        if (ivChainLogo == null) return;
        final String shownLogo = solFamily ? solChainLogoURI : selectedChainLogoURI;
        if (shownLogo != null && !shownLogo.isEmpty()) {
            final String uri = shownLogo;
            new Thread(() -> {
                try {
                    java.net.URL url = new java.net.URL(uri);
                    java.net.HttpURLConnection conn = (java.net.HttpURLConnection) url.openConnection();
                    conn.setConnectTimeout(4000);
                    conn.setReadTimeout(4000);
                    conn.connect();
                    android.graphics.Bitmap bmp = null;
                    try {
                        bmp = android.graphics.BitmapFactory.decodeStream(conn.getInputStream());
                    } finally {
                        conn.disconnect();
                    }
                    if (bmp != null) {
                        int size = Math.min(bmp.getWidth(), bmp.getHeight());
                        android.graphics.Bitmap output = android.graphics.Bitmap.createBitmap(size, size, android.graphics.Bitmap.Config.ARGB_8888);
                        android.graphics.Canvas canvas = new android.graphics.Canvas(output);
                        android.graphics.Paint paint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
                        canvas.drawCircle(size / 2f, size / 2f, size / 2f, paint);
                        paint.setXfermode(new android.graphics.PorterDuffXfermode(android.graphics.PorterDuff.Mode.SRC_IN));
                        canvas.drawBitmap(bmp, 0, 0, paint);
                        final android.graphics.Bitmap finalBmp = output;
                        runOnUiThread(() -> {
                            ivChainLogo.setImageBitmap(finalBmp);
                            ivChainLogo.setVisibility(android.view.View.VISIBLE);
                        });
                    }
                } catch (Exception ignored) {}
            }).start();
        }
    }

    /**
     * Shows a beautiful bottom-sheet chain picker modal injected into the active dApp WebView.
     * Fetches chain list from main wallet JS (getBrowserChainListJson) and renders using
     * the same hcp-chain-item style as index.html — no AlertDialog.
     */
    private void showChainPicker() {
        WebView mv = MainActivity.getMainWebView();
        if (mv == null) { Toast.makeText(this, "Wallet not ready", Toast.LENGTH_SHORT).show(); return; }
        final String currentChainId = selectedChainId != null ? selectedChainId : "0x1";
        mv.post(() -> mv.evaluateJavascript(
            "(function(){ try { return getBrowserChainListJson(); } catch(e){ return '[]'; } })()",
            result -> {
                String json = result;
                if (json != null && json.startsWith("\"") && json.endsWith("\""))
                    json = json.substring(1, json.length()-1).replace("\\\"","\"").replace("\\\\","\\");
                if (json == null || json.equals("null") || json.isEmpty()) json = "[]";
                final String chainsJson = json;
                runOnUiThread(() -> showNativeChainPicker(chainsJson, currentChainId));
            }));
    }

    /** Safely parse hex chainId string (e.g. "0x82750") to long — avoids int overflow for large IDs */
    private static long parseHexChainId(String hex) {
        if (hex == null || hex.isEmpty()) return 1L;
        try {
            String clean = hex.startsWith("0x") || hex.startsWith("0X")
                ? hex.substring(2) : hex;
            if (clean.isEmpty()) return 1L;
            return Long.parseLong(clean, 16);
        } catch (NumberFormatException e) { return 1L; }
    }

    private void showNativeChainPicker(String chainsJson, String currentChainId) {
        // Set sheet height to ~72% of screen
        int screenH = getResources().getDisplayMetrics().heightPixels;
        android.view.ViewGroup.LayoutParams lp = nativeChainPickerSheet.getLayoutParams();
        lp.height = (int)(screenH * 0.72f);
        nativeChainPickerSheet.setLayoutParams(lp);
        allChainsList.clear();
        boolean hasSvm = false;
        try {
            org.json.JSONArray arr = new org.json.JSONArray(chainsJson);
            for (int i = 0; i < arr.length(); i++) {
                org.json.JSONObject c = arr.getJSONObject(i);
                java.util.Map<String,String> m = new java.util.HashMap<>();
                String hex = c.optString("hex","");
                String fam = c.optString("family","");
                if (hex.isEmpty() && fam.isEmpty()) hex = "0x" + Integer.toHexString(c.optInt("chainId",1));
                if ("svm".equals(fam)) hasSvm = true;
                m.put("hex", hex);
                m.put("family", fam);
                m.put("name", c.optString("name", hex));
                m.put("emoji", c.optString("emoji","🔗"));
                m.put("color", c.optString("color","#6366f1"));
                m.put("logoURI", c.optString("logoURI",""));
                m.put("chainId", String.valueOf(c.optLong("chainId", parseHexChainId(hex))));
                m.put("selected", fam.isEmpty() ? (!solFamily && hex.equalsIgnoreCase(currentChainId) ? "1" : "0") : (solFamily ? "1" : "0"));
                allChainsList.add(m);
            }
        } catch (Exception ignored) {}
        // Solana was switched off (or is not offered): the browser falls back to its EVM chain, which was never touched
        if (solFamily && !hasSvm && !allChainsList.isEmpty()) {
            setSolFamily(false, null, null);
            updateChainButton();
            for (java.util.Map<String,String> m2 : allChainsList)
                if ((m2.get("family") == null || m2.get("family").isEmpty()) && m2.get("hex") != null && m2.get("hex").equalsIgnoreCase(currentChainId)) m2.put("selected", "1");
        }
        etNativeChainSearch.setText("");
        nativeChainAdapter.setData(new java.util.ArrayList<>(allChainsList));
        nativeChainPickerOverlay.setVisibility(View.VISIBLE);
        // Animate sheet up
        int sheetH = nativeChainPickerSheet.getHeight() > 0
            ? nativeChainPickerSheet.getHeight()
            : (int)(getResources().getDisplayMetrics().heightPixels * 0.72f);
        nativeChainPickerSheet.setTranslationY(sheetH);
        nativeChainPickerSheet.animate().translationY(0).setDuration(300)
            .setInterpolator(new android.view.animation.DecelerateInterpolator(2f)).start();
    }

    private void hideNativeChainPicker() {
        int sheetH2 = nativeChainPickerSheet.getHeight() > 0
            ? nativeChainPickerSheet.getHeight()
            : (int)(getResources().getDisplayMetrics().heightPixels * 0.72f);
        nativeChainPickerSheet.animate().translationY(sheetH2)
            .setDuration(250).setInterpolator(new android.view.animation.AccelerateInterpolator())
            .withEndAction(() -> nativeChainPickerOverlay.setVisibility(View.GONE)).start();
        etNativeChainSearch.setText("");
        hideKeyboard();
    }

    private void filterNativeChains(String query) {
        if (query.isEmpty()) { nativeChainAdapter.setData(new java.util.ArrayList<>(allChainsList)); return; }
        java.util.List<java.util.Map<String,String>> filtered = new java.util.ArrayList<>();
        for (java.util.Map<String,String> m : allChainsList) {
            String name = (m.get("name") != null ? m.get("name") : "").toLowerCase();
            String cid  = (m.get("chainId") != null ? m.get("chainId") : "");
            if (name.contains(query) || cid.contains(query)) filtered.add(m);
        }
        nativeChainAdapter.setData(filtered);
    }

    private void saveSelectedWallet(String address) {
        selectedWalletAddress = address;
        getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .edit().putString(KEY_SELECTED_WALLET, address != null ? address : "").apply();
    }

    private void loadSelectedWallet() {
        String saved = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .getString(KEY_SELECTED_WALLET, "");
        selectedWalletAddress = (saved != null && !saved.isEmpty()) ? saved : null;
    }

    // ══════════════════════════════════════════════════════════════
    // Web3 JS provider string (identical to original)
    // ══════════════════════════════════════════════════════════════
    // ── FIX: separate full-inject vs re-announce-only strings ───
    // FULL inject: used only in onPageFinished (once per page load)
    private static final String WEB3_PROVIDER_JS =
        "(function() {\n" +
        "  // Install only in the document this token was made for (it may have navigated meanwhile)\n" +
        "  if (String(window.location.origin) !== __ONE_ORIGIN__) return;\n" +
        "  var _bridgeToken = '__ONE_BRIDGE_TOKEN__';\n" +
        "  // Guard: if already injected this page, skip full re-init to preserve listeners\n" +
        "  if (window._oneWeb3Injected) {\n" +
        "    // Re-announce to catch any dApp that fires eip6963:requestProvider late\n" +
        "    if (window.ethereum && window.ethereum._oneAnnounce) window.ethereum._oneAnnounce();\n" +
        "    return;\n" +
        "  }\n" +
        "  window._oneWeb3Injected = true;\n" +
        "  window._oneW3Pending = window._oneW3Pending || {};\n" +
        "  window._oneAccountsIntercepted = false;\n" +
        "  window._oneW3Resolve = function(reqId, resultJson) {\n" +
        "    var p = window._oneW3Pending[reqId];\n" +
        "    if (!p) return;\n" +
        "    delete window._oneW3Pending[reqId];\n" +
        "    try { p.resolve(JSON.parse(resultJson)); } catch(e) { p.resolve(resultJson); }\n" +
        "  };\n" +
        "  window._oneW3Reject = function(reqId, msg) {\n" +
        "    var p = window._oneW3Pending[reqId];\n" +
        "    if (!p) return;\n" +
        "    delete window._oneW3Pending[reqId];\n" +
        "    var m = msg, code;\n" +
        "    if (typeof m === 'string' && m.charAt(0) === '{') { try { var o = JSON.parse(m); if (o && typeof o === 'object') { if (typeof o.code === 'number') code = o.code; if (o.message) m = String(o.message); } } catch(e) {} }\n" +
        "    if (code === undefined && (!m || /^user rejected/i.test(m))) code = 4001;\n" +
        "    var err = new Error(m || 'User rejected'); if (code !== undefined) err.code = code;\n" +
        "    p.reject(err);\n" +
        "  };\n" +
        "  // Clipboard: the WebView refuses navigator.clipboard.readText(). Route it to the app, which only answers\n" +
        "  // right after the user tapped, for the visible tab's https top page (see dispatchClipboardRead).\n" +
        "  var _clipPending = {}, _clipId = 0;\n" +
        "  window._oneClipDone = function(id, text) {\n" +
        "    var p = _clipPending[id]; if (!p) return;\n" +
        "    delete _clipPending[id]; p.resolve(String(text == null ? '' : text));\n" +
        "  };\n" +
        "  window._oneClipFail = function(id) {\n" +
        "    var p = _clipPending[id]; if (!p) return;\n" +
        "    delete _clipPending[id];\n" +
        "    var e; try { e = new DOMException('Read permission denied.', 'NotAllowedError'); } catch (x) { e = new Error('Read permission denied.'); e.name = 'NotAllowedError'; }\n" +
        "    p.reject(e);\n" +
        "  };\n" +
        "  function _oneReadClip() {\n" +
        "    return new Promise(function(resolve, reject) {\n" +
        "      var id = ++_clipId;\n" +
        "      _clipPending[id] = {resolve: resolve, reject: reject};\n" +
        "      try { window.OneWeb3Bridge.readClipboard(_bridgeToken, id); }\n" +
        "      catch (x) { delete _clipPending[id]; reject(new Error('Clipboard not available')); }\n" +
        "    });\n" +
        "  }\n" +
        "  try {\n" +
        "    if (navigator.clipboard) {\n" +
        "      Object.defineProperty(navigator.clipboard, 'readText', {value: _oneReadClip, configurable: true, writable: true});\n" +
        "      if (typeof ClipboardItem === 'function') {\n" +
        "        Object.defineProperty(navigator.clipboard, 'read', {value: function() {\n" +
        "          return _oneReadClip().then(function(t) { return [new ClipboardItem({'text/plain': new Blob([t], {type: 'text/plain'})})]; });\n" +
        "        }, configurable: true, writable: true});\n" +
        "      }\n" +
        "    }\n" +
        "  } catch (x) {}\n" +
        "  var _listeners = {};\n" +
        "  function _emit(event, data) {\n" +
        "    var cbs = _listeners[event] || [];\n" +
        "    cbs.forEach(function(cb){ try{ cb(data); }catch(e){} });\n" +
        "  }\n" +
        "  var _accounts = [];\n" +
        "  var _chainId = '__ONE_CHAIN_ID__';\n" +
        "  var _connected = false;\n" +
        "  function _request(method, params) {\n" +
        "    return new Promise(function(resolve, reject) {\n" +
        "      var id = (window._oneW3ReqCounter = (window._oneW3ReqCounter||0)+1);\n" +
        "      window._oneW3Pending[id] = {resolve: resolve, reject: reject, method: method};\n" +
        "      try {\n" +
        "        window.OneWeb3Bridge.handleRequest(_bridgeToken, id, method, JSON.stringify(params || []));\n" +
        "      } catch(e) {\n" +
        "        delete window._oneW3Pending[id];\n" +
        "        reject(new Error('OneWeb3Bridge not available'));\n" +
        "      }\n" +
        "    });\n" +
        "  }\n" +
        "  var provider = {\n" +
        "    isMetaMask: true, isOneWallet: true, _isConnected: false,\n" +
        "    _accounts: _accounts,\n" +
        "    get selectedAddress() { return _accounts.length > 0 ? _accounts[0] : null; },\n" +
        "    get chainId() { return _chainId; },\n" +
        "    get networkVersion() { return parseInt(_chainId, 16).toString(); },\n" +
        "    request: function(args) {\n" +
        "      var method = args.method; var params = args.params || [];\n" +
        "      if (method === 'eth_accounts') return Promise.resolve(_accounts.slice());\n" +
        "      if (method === 'eth_chainId') return Promise.resolve(_chainId);\n" +
        "      if (method === 'net_version') return Promise.resolve(parseInt(_chainId, 16).toString());\n" +
        "      if (method === 'eth_requestAccounts') {\n" +
        "        if (_connected && _accounts.length > 0) return Promise.resolve(_accounts.slice());\n" +
        "        return _request(method, params);\n" +
        "      }\n" +
        "      return _request(method, params);\n" +
        "    },\n" +
        "    send: function(m, p) {\n" +
        "      if (typeof m === 'string') return provider.request({method:m,params:p||[]});\n" +
        "      var pl=m, cb=p;\n" +
        "      provider.request({method:pl.method,params:pl.params||[]})\n" +
        "        .then(function(r){cb(null,{id:pl.id,jsonrpc:'2.0',result:r});})\n" +
        "        .catch(function(e){cb(e,null);});\n" +
        "    },\n" +
        "    sendAsync: function(pl, cb) {\n" +
        "      provider.request({method:pl.method,params:pl.params||[]})\n" +
        "        .then(function(r){cb(null,{id:pl.id,jsonrpc:'2.0',result:r});})\n" +
        "        .catch(function(e){cb(e,null);});\n" +
        "    },\n" +
        "    on: function(e,cb){ if(!_listeners[e])_listeners[e]=[]; _listeners[e].push(cb); return provider; },\n" +
        "    removeListener: function(e,cb){ if(_listeners[e]) _listeners[e]=_listeners[e].filter(function(c){return c!==cb;}); return provider; },\n" +
        "    off: function(e,cb){ return provider.removeListener(e,cb); },\n" +
        "    isConnected: function(){ return _connected; },\n" +
        "    enable: function(){ return provider.request({method:'eth_requestAccounts'}); },\n" +
        "    _updateState: function(accounts, chainId) {\n" +
        "      // Accept an array (or a JSON array string). Anything else is ignored: it must never clear the accounts.\n" +
        "      if (accounts == null) accounts = [];\n" +
        "      if (typeof accounts === 'string') { try { accounts = JSON.parse(accounts); } catch(e) { return; } }\n" +
        "      if (!Array.isArray(accounts)) return;\n" +
        "      var prevA=_accounts.slice(), prevC=_chainId;\n" +
        "      _accounts.length=0; (accounts||[]).forEach(function(a){_accounts.push(a);}); provider._accounts=_accounts;\n" +
        "      _chainId = chainId||'0x1'; _connected = _accounts.length>0; provider._isConnected=_connected;\n" +
        "      if(window.web3&&window.web3.eth) window.web3.eth.accounts=_accounts;\n" +
        "      if(prevC!==_chainId) _emit('chainChanged',_chainId);\n" +
        "      if(JSON.stringify(prevA)!==JSON.stringify(_accounts)) _emit('accountsChanged',_accounts);\n" +
        "      if(_connected && prevA.length===0) _emit('connect',{chainId:_chainId});\n" +
        "    }\n" +
        "  };\n" +
        "  window.ethereum = provider;\n" +
        "  function _announce() {\n" +
        "    try {\n" +
        "      window.dispatchEvent(new CustomEvent('eip6963:announceProvider',{\n" +
        "        detail: Object.freeze({info: Object.freeze({uuid:'one-wallet-android',name:'One Wallet',rdns:'com.one.wallet',icon:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAYAAADDPmHLAAAeD0lEQVR42u2df5RlVXXnv/uce9/v6q7upmm66XYAsflh24K6RAe0m5DEpJHgBKsVCSsgC8YkomOSWZPxD4vKmpWVjI7iyswkgwZlJKJdMpERjBFMg4qjIysBB1CBBprwq3/Q1VX1ft57zt7zx7n3vvtevequH++9qq5+b63qfvXue/fdOp+z99m/zr6ERT5EhG65BXpsjEz82udvlqyYcDvIXsQsbxHIOSyyhYA1AskD0AAg8TnS54v+bTkmre+T1AvSfj2pJ+3nl9Q/sx+beQ3pL2m5Bul07fG5pPOxtu9oO6dVUNMMHAbhWQL9M0g/rE31J//lzo0H43ON7hDvlgdhiUgWy48WgZ72jEDtHicLADff/FT2bGy5VJjexyI7IXK27+U1ALAwmI37EZ4FeoeBnzFgrUdFFgK/eY5FwW/7/nb4nSZ46/tlxjgABCIFIg2lNEAK1oZgNgcA/UMh+UZWh/d9+vb10wAwMiJ6fBwMLHwiLGgC7BkRHYO/9WPTG8hmPwyx13lebqtSQGgsAtOAiGUQCQlIIAQQDSR/puS3jYEIBOIGTESglM6Q5xUAAGFY/ReGfIlrwV/99/ENrzYnguPR0wkgEBqPpH70msOr1q1Z9XER+Wg2kzk1CA2CsM4EsAAKRCotqh0H/iSDP7vkp3+X5LpS3ytw4wqtMtr3igjC8kER+tyB+pOfHx//17VoEnCHU3dnAoyOihobIwaAW/+gcpUm/88zvn92LWjA2tBAHHSZaSQM4C8Cfvs1CIsIYLX2vYw/hEZYeZzFfOKvvnLKAwKhW0ZBMaeuTYBY5Y9ec3jVutWlW30/e72xFoGpGWfQtar2AfwewJ9hV4iIwPpewRMAzOF/PlR/4JPj47vtfJYEmoPke2NjZD794de25fLFu7KZ7LZyvWIhQiBS7UbaAH7v4aefc2RV53JrVSOY2ssyfc1tf3vGK3OdBDQX+J+5aeKybKY4rpW/phaUDRF5nSz0Afz+wpe0VyMSZrLDvjXVZ+uN8pW373nd4zt27PUeeuhSs6AJEMP/7E2Tl2cyhbsFkg1MwxIpnZglA/hLDL/dZWbjeyWP2Rw2wfSuL+x53U+PNwnoWGv+pz8y8Ss5r/j3LJwxNmQipQbwlyf8+A0Mtp4uaBE+Yrhy2Re/uvnRYy0HqpO1v3uc7Od+b+q8nC7eLSIZa0MmogH8ZQ5fABCUNrZqidRarfLf/t0PvHLG+DjZ0VFRx50AIkIA8F9/X0qK/Lu19oZDG1iQUoM1f/nDb76XdGgrVunsxozW9/zO77xSjOM4x5wA47uhxsaI61z+b/ls7rxaUDGDNf9Egx//pnTQmDKZzOrtWSNfHBsj3rnjQT2rDRCv+5/9/cqVBb/wzWqjakAysPZPQPjp7xEgzGXW+PXG4Ztu/9rpX2i3ByhWDbeMgtYfQiGU6hOe9reEpiEDP//Ehh8HjJTyWUA1CoLtXxw/7fnRVLRQAcD4Hqf6A658opArvC4wDTuAvxLgAwCR5QCeLpQM8V8CJE8+2dT8anR0VO3eDf7MTXIKkfpELagLAD2AvxLgx78oHQRHbSY7fPl1uw/uGh8nOzIiOtIAtyiAhHTlxkIuv8ZaYwex/ZUDPy3ILFZYmT8bGRF9/rjzGgkQ+vzNT2dMuPHnvpc7IwzrMsjqrTz4ACDE1s8O63rj6PvvvGvT3Tt2iKcAEms27chni2cO4K9k+E7eBVaUkj8CgJ07wSo6+n5yZUU8gL9S4QNC0KEpi/Jz7/zdD7381rExYvX5myXLIpeGxpK0h4YH8FcSfPc/hD2/BOvJhwBABfXJ7YrorMA2MCjjWsnwJX6ujK1BQLtuukl8RaTf4fsFJWA7gL/i4QNEytgaoNTWSvDKBQqEtw7U/kkCH/HrYr1MQQl4hyfAOSwMkmiFGMBfsfAlbQuQQBRd5AHYzGyiVCEN4K9w+EICgRCJgSg61yPCGnbLPw3gt8KneCsLtV2DAGCAT0D40d9CLAYgbPJEkBNYADSAH79KgCIgDIAgkCQ4IhINoACeD2SyTmkyz645lhv8yBAkBkMgqzwMNmq2fAMpwBigURds2KRx9rk+Npyu4fkOtCLgtcMWz/zCYP++EEJALk+wZi7Vu9H8IoEILRH89GvkeQP4zW9QGqiUBauGFX772iIuuiSLXKFz4bQI8MRjAe75egXPPhWiWCJYnl3yiRgEwLKGZQ1FDKUsSAArqs/wk6AQvAF8ASn32tSk4I0X+PjQjSWsP81VT3Gn3XYEKAVsuyCDc8738T9vm8bD/1hHcYjA3Po9BAGIUa0XAQClwjQyXoB6kEW5OgRSFvlcFcyq7/CFAA8d4Z08u3SVdupeAFx5dQG7riqACGDrIKuOtbRIJoefIdzw0VUwIfCTH9ZRKBGEI/gkYCbUgwIuPPcRvOste7FlwwvI+g1UG3k8/8qZePCnl+GJZ7chl631HT4IoL/4t9NyMsIncpI/PSXYeLrG1TeWcM42P3kPzXHbbPz+Rl3wp//hCA4fYnieO8AgWFa49vLb8e63f9e90fiOBAngB4DVuPfB38aeBz6ArF+HpIzxXsFPH1MnI3ylBMwO/jt2ZPHv/9Mwztnmg23K9ZvjgwgQdobglbuLCBoSuY6MepDFtbu+hHdf/C2EtRLCWhHG+DDWgzE+wuoQTJDDe9/zVfybS+9GpV6EUtxzyY9/TybAybTmay2o1QSkgWt/r4Trbx5K1m6lsaCH0u473vL2LDaerhGGFrWggDe/4Z/x7ov+AeHUWihloRQ7zRP9KOXSL6a8Gr+18+9w1uZ9qAW5yEvondpH6rg6WeBTNHBTk4Izzvbxx2PDuOSynDPa5Nhr/VyXAj9DOPtcH0HAABTedeFDOF6/BmcnaOhsDZe8+YcIQx8zegd1G37qc97JAF9pIGgwjAHe8748rry6CO1Fhp5Gdx7Rd61br2CsxvBQGZs3vABYH8fr5UQkgNU4Y9Nz8L0AItRb+Kp5Pu9kgF+eZqxbr7D7hhK2vzXjjnMX4aeXAwJECL4XIOMH6LAba+YEgACikMvUoZUFR5/pGXy48wnSbuAKg68UYBmYnmRc+I4MPnBDCcNrlVvrlYv49eIhABQE9UYO1XoBa4d5Dp8hCDHK1RJC4yObrYNBvYOv3LiJQqQBVhh8rYFaTaA9YOT6Ii57bz7x21WPwKcvhJRFtV7CvhfPxuYtT4ODPPQxmnUIE0gb/GL/OQith5wSQKjn8BFN1hUDH3CAp6YYG7do/LtPrcZl781DpDuG3hxMADe4QvC8EHsfuQzcyEEp11GnczBJwfMDVCbX4fuPvgvZbB0W/YHvtNUKgU8KsBaoVBg73pPDH/3papzxBm9Bvv3iHgQWQi5TwzMvno3x+6+GV5iGUgzLGswKLArMCtZqeH4IlWngjvuuw4GJDfAzIQTUF/jNJeAEh6+US+IMrSZc85EhvO3ibFPla/T54fbkWlEo5Cq49wdXIDQervq1ryNfnATYiyKBDCiLqaOn4Cv3/QG+/9glKBQqLjHUJ/iIjcATFT4pZ83HSZwP3ljE+tM0mJ3E93y9P848ECbksjV8++HL8djTb8Y7tz+M12/eh1y2hkq1hF++sBU/+tnFOHh0PQqFCrjP8MW5gScm/CSJI8BvXV3Ab16Vd0kcXmLwiQ6Ir51QKpRxcOJU7Ln/g9DKQGuL0HqwViObq6O4BJIvUfNej8gZSCcUfAWUp1zBxtU3FrE1SuL02tCbszHY9ndaVvC9EL7XAITAcHECKMCC+gefmvBJuc949SqgPfdD1PpHzN4Ne2nhV6YFb7skiw/cUESxRN2N6HXZI2ha+wRANxs8UlQR1KMIXwtw5+9FW4HdsdAKAivw6lVx59BuEng+QXkuohVPCJZlJPnTgp2/kcPuG4pLaOjNfRL0Op/fLvnJqKmUQBNgRRAaBz2wAiuuqNWLJiLEAsYCjQYnBpT2KdIOBFJJPeTMP2gG4N7Ar1UFbzjfx8iHixBGUpnTFWDdXEJSwpOMTVR0z+gi/JR0gwBS0ecAWAGMEYQMBFZgmMGxxknen3YDKY5Ju4s2BghNXCjpKme0RjIh4j9ypq3QG1cvrry94oORsSdOS3ULfrdiBRyNnTFIvBER91zIaVqKoy/zgC+UGtv4WhVSwAUmFIQWCFkQWgHHE05FNQq6ORnj7/XSUtsChlISz4CxgjAJusQTgpL/SUfVrtHklG5G+AgI6oItZ3p4/bl+V4292GswxpV0XXRJzlX0LPCR8QlrT9HYsEG7cVFOGoNAUKkyyhVGELowdQwPHeC37+qluKY/+ozhWMIdbCNOrac1QqIV4gnW4bu8TvA7restE0IAEwJhECfbBUoJlHb2g1Zwz1X6cwJaaGKHgDAUbHm9Tly9xUprWuUfeMXif9w6hXqdcfHO3MK0fnQ9w2sUTt/soVAkWNsc9HyRsHqtgjGMI0cZr71mYdlphJZNG5FqTkupZYFhcdCj5/EaLpAWlZ6eJELSol3QVg2U1AMsyNVDegkQWOu0hDSaOW5SsXYQaA0oFdkS1DqhKLo/CmazLSI1umq1mmlhLULqiYAfPVTH1+8o4/Ahi20X+F1ZTpIlQFJGXyQo2iNs2KAxtFrhpZcNag03NjFQywJrkAC3LLDi1Hkixe1rPnV29Tprk9ayMK9rfn4Uvk4bJ86w5GYfW3JrEUUaglRceSsgRc2JQc11Oc5dg9ygLlrlRy5jrSr42pfLeOiBGvIFoFB0uYSuZAOiv6u9Gik2zoIQ8Dxg0yYP+/YHmJhkiHKw43U7bSQmwNtBtnkW6SDPXOALYea+gIW6eh3XfLfleIaRJAYQIy1qP9YYboJQ4omQcuslC/DqSyYZ4IVIZlwgsu+pEHf89TT2P2dcHEEEYdg9I9BaZ4xZC7BI9OPAxs8lcr03bNCYqjAaobOrkltrtUFM1m+0+fm0cPjJvoCewD+Gwee0hbQ0q4+NTZbYHpAWt4ot8NhPA0xPMUpDKtEQ81H5APCtb1Twd1+rgBkorXJubj6vsHYdsGHj4gMKQSAolxlCBMvSYnilCzJjT8bPEDZv9rBvf5ham6UVVKT2WyJ8XYCPZlFo/+CnDb5O99WLmlnN2Jnr+cDhA4zv3VsD0dzVdQz/wCsWf/bJCdz5hTLyBYVTT9NYs1Zh3SkaQ6sUtEddWWLSgZ7EMFOtBlp6QhgLDA0prFqlYLgJqx/whSSlAfoMv5O13+KSth2zDBRKhG/eVcX2t2Vw1lYf1jiV3kkTxOCVAh5/NMD4V8ooTwu2vzUTeQCRKhYgjIw24W4YAGjex7HFh2+Fn1bpQsDwsMaRadtX+M2y8GUOP3EHtfN9P/2po3j652GSv4gDLcxNiEo51/G+/1XF175UhlLOPzdG3I9tJsGIFnUL1RlB4PQGjGPCjww8FiBfILcDGf2Dn3gBnVy85QQ/pmOtMwgnXmOM/eEE3nd1Ab/63gKG16oWLRCGgqd/HuLBf6jjX/YbFIquzNoYbnoss2TuupIDSIM+BvzEZRNBJgPkcgrTNXYRTuo9/M77ApYJ/DikyIyorMtZydksYe06hWyO8JMfNvDMUwanb9FYe4qG9tx2r5dfNDj0qgUppLZtd7iGDjmMbiwBiQ0gx4cfW/RKOy0wWYtKy/sA/zhu4BLCj9wpZiCbI5SGgHxBIZcjeBkXYYwHMwwETz0Zgjl051SA5xGyOYqiaMeH3z35x4yw6/HgJ3YAgGJBAUfszJRuj+BjdjdwaeFbA2TzhHUbFIZWEbROJVSiSJug6SVkc62LeBzm7Xg38lkkX7q1BFDrsnVc+NQ0WnORHWBFZuYJuggfswaCloHatxZYvVZhw+k62r4lMGHroCZrePRB7iDA84Hf9Uc6Hn8c+Em2M0okZXOEck2STGevJD/+nFpWkm+B4XUKm/6VBpG4vjvSVvgwS5HFYuB3avnWDTtgLvAlVcmjNFAoUEvNQK/gd3ADl17yCyXCaZs12EoiSHNpurQc4WOO8JMODa5/n7MD2r2EHsBPtocvB1cvXs9P3eQkPx6dEw4+WrNyc4YfZfVYgHy+GQ8A9Rb+7A0i+gg/DuuWVhPyqYzcyQQ/fo0B+D4hm1VJJU8v4XduENHvCF/0e5LrP4Hhpw1AzBM+CGByafJCnsDg1onUA/huCVjKCF/0XHuCXN7VD2CJ4Evq7qjdiwPMHb6kujUViy4T1mv4rdnApYAfhUGVR9CaOl9DXyS/e+pAknTm/OG7FLGgkCNovy1n0AP4kriBSwQ/hqfQ6jf3G750fS1YiOQ7IBauRiCXidxB1QP4SLuBSwwfUaq3PRXbb/jdigSmB3e+8GMhUAooFFQzM9ht+Epm6xPYf/ggwBq3awW0xPC7kROmJvB5w09FEEsFFUm+dB9+SuOqpYQf+//GAvW6qwnkJYCPNKhuBIKQ2oEzD/iJNwAgn3PlajOiid2Ar5qTUy0l/LT0VStyTHusl/CbCZLFLwJxYCuJAcwTfjwBMj4hl1Vus0eP4Kc0wNLATweDqlV29y2jJYDfne0GzZBuPKEWAD/WIJTEA5obP7oGP6Wl1DHvctFr+PGYkSCoC4JAZtT39UXy0XI7lcWvAe11+/OEL9Em0FJBAYqSXT5dg5+Uo4nLBczeB6D38ONvMMa1dktvqOiP2o+O05x6Os7RCFwc/HgZKGQVPK9121g34QtSNsCSwJdmutfZAdznNb/zXvvFuoAtBuF8JT/+XaK8QIZgZ3UHFwg/VW2klhQ+mptNnR0groSL+gd/xu6bLsSAEpgLhB9fp9JAZkZEsAuS3zkbuDTwE2FRQNAQhJEd0E/4oC7XA6jFwW8afALS1GH9X5za75ANXFr48XNj3KZNUm3w+iX5XVkCWm2JhcJPN36INy50G36rBlhi+PHxSrsd0GP46eiddG93yCIl3/1qBWgYSa6t2/CFJC4JW1r4cRVvHA9I7IB+wacuw6eZqeD5wI+bYNaNoGaiu5r1AH5UEiZzyMH3Fn68nSq2A9rjAf2C361JIKns3UIk3yWECBMVC8MyezZwkfCTegBZcvjNgTAWqFejsmjpI/xuJoMWAz+y/uuGcXDaJD0DegG/sxu4VPDj1xmolLlvkp922bq1N7D9e+YDP5b+F44Y1G2s/nsDf2aDiCWEn04P15J4QO/hz2je0M1sIOYOn6PMqK8J+4+EOFQ28LSrE+wV/I4lYUsJP+7a1WgIgoCTrd/9gC+p615cNlBa+/kcC35sAJPbzwgCnj0U4MWJELoP8JsaYDnAT9sBxt3bL5uN6gSpd/Dj41oD0xVGIxBkMwRZoEKYqkYTl5pwZwSbon5IKir8NCw4XLZ4+WiIcsPdebQf8N1dw5YRfDfo7j2VsmB4GB1AdB++QOD5wGuTFvtfCvGGM1wXkfk0o4rf+8KhENojt7s5fYfOqPmVkOvxVw0ElcBiusGYrjOqoQuA9Qt+0iiys7O1NPATuATUKu4WK63p4e7DRyrTZhj4wU9r2HpmZl6FohydYv/BEM+9GiKTcerci4EzUA0FlYbBdINRbjDqxnX3RDQxtHaw+iX5bbuDlwf8xAcmoB7FAzIZap6jR/AltS3rkSfquPjZPM49KwPLruvpcdf9qGP5d/5vxU0GioFblOsxcIaJGmJS1DDTTZDWuEE/4Lf1B1he8JuFokC9JsjlCMbIzHN3EX4cCyFytsAd35zEH9+wFutWa9i4q+gskh/fpu67j1Rw74/LYBJM1xn1UCLgBFJR11RFLdfB1LsI3/Hgd84GLgP46WPlOB4gvYcfD7LvAxPTFrd+5QheOmigI/g2btvKURl71MNYK+DuH0zjP/7NQbxyNMSBowbVwA201gRPS9IzuQm9d7H9uUp+/Dpdf8VBWW7wY+nyPOD1W33nD0tv4Sch3MgjaBhBoaBw+btKeOeb8sjnZuqAp14M8OXvTOJbP55GIa9cVTMwYw9+Lyp5Fiv5SRfy6684KMtN8mNQJgROPVVj0xaNMERLG/SFwpe27h0S9y5Wkgy4iW6yMF1lHDpqsapE2L41hzNP9+F7hEOTFk8838DPnqujXGcMlaJNHOhB9W4P4QsJPGYJiZQv7VV6SwkfAmEniYcOWeRLhOG1CqGJG0gvAH5bHyAH3e3hMyyoNgTlOqNSE1Qabg23IiANTB8W7Ht1GlaaaWPPc7X7q0o9LN3uKXxAINYDYZpIrRUxkgRflxp+y71ggRdeMCDPx+phQmja+u/OEttvKTeLjDClIwm3QK0hqNYtKnVGpR4Db2oE1+re/e5rQiYX7aWONn4y3PtPTPhRyFWo5gH0MpGXTIDlAj8tqQzg+edDnLZJ4ZT1OroJElqihMk5Uz16VZRSNBwDZ5SrTsIbRlwzZ5LELdM6XSWUqlmMz5308u3Rdq0+wReIQGsSyxMegF8opbfFvcmWE3xpi52/+JLFZFmwfoNCsaiSrVPNXTjNNbxWjyS8ZlGpCxqhIJriTsK16zoq8T58tEYGe92ZY8ngUyTmniZw+JIH4h8L6P2J9Cwn+G0DqH1gqsyYqjAKRUJxiJDLq+R+AoERVGqMal3QCDmKtFHSsdtL3Z5lxlLRw25cyww+BCSkNYTkl54R/r6EFRYivZzhx4MWF0hUaozpGgCyiWEWu2CkBNDunnjSFniZcVNFOsngtxjJ6hFV3LTxURF+Sus8RISXLfy2jQ3xjS6V5+68oZJb2rljcc+dlu7bfWq/uuzhK9LcqLAo/X/UbbdRKKD7PJ13t7Vd5vCl7Y+VtmPcXu7dh5brJwx8V/3MyGQg4GeHJ/lxFwpW9NXQlMVFrZc3fMwVyAD+bHceZWRzAqJ/fObjWxtqdFTU39576j8ZW/uxp4sEFjuAv0Lhu2NKOCRW8g0AUA8+GCeE9GcARQIZwF+x8JkpmyOul589kuOHIELqoYfIAKLC4qn3NMKjj3leSUGaWmAAf8VIvqs9zeUJpG7D7m0BHozKHUZGQOPjZCH4JEjTAP5KhC8Cz9e2MnmkofE3gBB2wioAGB8nOzIi+q7vbPp2YCbv9f1hLcy2ozE4gH/iwXfPLYolgtjPla859zD2QIGouYn5/PNdLNCG9DFjqmWlMpAkCz+Af0LDd5a/5vLkfj0lt2JUFEaafSgBAGNjxCMjUOP3b3wuNNU/9LySBmAH8E/oNT+6BmL4GWLIxw59dFsZbwS5vvxt3fHGx8nu2LHXG//uli/UgyN3Zfx1HoPNAP4JCt+1AjdYNexxdfLLR689739jj2jsJpveyjhjb+voKGjfj17Nh55+2NP5NwfhlAUpPYB/gsEXsVQoag7rT3peeNGhkTdWAUgs/TM0QLNoDrjz/o2VOlfeF9rgZe0VNQvbAfwTCT4zMhktHB6lMHj/od3byrgFSMM/5obokRHR4+Nkr/y15y7I+au+B9Da0FYtkdID+MsbPoRZfF+J5ze4Wv7NyevetLdd9R9DAzTtgZER0ffcf+ajJph4j0AO+V5JC7MZwF/eah/ZrBLPb6AyfdXkdW/ai717vU7wjzkB0kbh3Q+c/Yi15UuZ7TN+Zo0nkHAAf5m5ek7tGyoUtRBNcL2ya+L67fdh714Pl15qjrGb/fiPeDnYteO50wqFoTs9r3RZPXiNo6I8NYC/9H6+AEKr12ipV/+f1KeunrjuwieOB/+4GqB1Odijv/3Qma++8e//8tfDYOrPPZVTWhcUICbWAQP4/Q/vCsQgm1NUGtJcK38JBw5dMnHdhU9gj+jjwZ+zBogfoxhVY7hFAJIrf/XFy5TOftbzCttDUwYjNELQIKIB/N5n9QAwPM9DcQjcqD4DG/zJkWvOuztK4igQ8VyYzus2CWMYY4BkZET0PQ9s/t6R+uMXmXDqT0DqgJ9Z4ymdIQZbgVghkQH8rtbwsUCMgBmZnKKhYU8UHeR65VNUDt5y5Jrz7saePRoiNFf489YArXbBHj0+vtsCwBW/sm8D5YY+AuIPa7/4OiGB4RosByIEBgmBQOJ2x1Jv4WNl1O0riIBESAiKFDJZIJuFsIGYxi+Z1B0eKrcf/ND2AwAwm5vXswkQYxgZgRofd188MnKgVK/TLgGPiJJLoPRppDMQWDAMGBYCTg32LPDT1btqGVTvplu8qPQtYXqwXUtFe9Q9DWi3CYYbNQuFZ0TTg8T45qGJp/fi47saCfgRcHuAp08ToDkRduyAdsUl7vEbIy+vV8Z7uyhziTBfKIrOEpL1AilBwTvuIM0bfpclf0YtfXfhd/wuiAWpqihMgOhFUfRLIfwTa/WT19bZn2HX1kYy5Hv3eti50y4UfPz4/42BKGpP27N6AAAAAElFTkSuQmCC'}), provider: provider})\n" +
        "      }));\n" +
        "    } catch(_){}\n" +
        "  }\n" +
        "  provider._oneAnnounce = _announce;\n" +
        "  window.addEventListener('eip6963:requestProvider', _announce);\n" +
        "  if (!window.web3) window.web3={currentProvider:provider,eth:{accounts:_accounts}};\n" +
        "  console.log('[OneWallet] window.ethereum injected (EIP-1193 + EIP-6963)');\n" +
        "  // Announce after a microtask so dApp listeners are attached first\n" +
        "  Promise.resolve().then(_announce);\n" +
        "})();\n";

    // ══════════════════════════════════════════════════════════════
    // onCreate
    // ══════════════════════════════════════════════════════════════
    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_inapp_browser);

        String intentUrl = getIntent().getStringExtra(EXTRA_URL); // may be null on restore

        // Bind views
        webViewContainer  = findViewById(R.id.webViewContainer);
        progressBar       = findViewById(R.id.inAppProgress);
        tvUrl             = findViewById(R.id.inAppUrl);
        btnBack           = findViewById(R.id.btnBack);
        btnForward        = findViewById(R.id.btnForward);
        btnClose          = findViewById(R.id.btnClose);
        btnNewTab         = findViewById(R.id.btnNewTab);
        btnWallet         = findViewById(R.id.btnWallet);
        btnMenu           = findViewById(R.id.btnMenu);
        btnCloseToProfile = findViewById(R.id.btnCloseToProfile);
        ivLock            = findViewById(R.id.ivLock);
        tvTabCount        = findViewById(R.id.tvTabCount);
        btnTabSwitcher    = findViewById(R.id.btnTabSwitcher);
        tabSwitcherOverlay = findViewById(R.id.tabSwitcherOverlay);
        rvTabs            = findViewById(R.id.rvTabs);
        tvSwitcherCount   = findViewById(R.id.tvSwitcherCount);
        tvTabsEmpty       = findViewById(R.id.tvTabsEmpty);
        chipTabsAll       = findViewById(R.id.chipTabsAll);
        chipTabsConnected = findViewById(R.id.chipTabsConnected);
        chipTabsPinned    = findViewById(R.id.chipTabsPinned);
        etTabSearch       = findViewById(R.id.etTabSearch);
        tabUndoBar        = findViewById(R.id.tabUndoBar);
        btnToggleTabLayout = findViewById(R.id.btnToggleTabLayout);
        browserMenuOverlay = findViewById(R.id.browserMenuOverlay);
        browserMenuSheet  = findViewById(R.id.browserMenuSheet);
        ivMenuFavicon     = findViewById(R.id.ivMenuFavicon);
        ivMenuLock        = findViewById(R.id.ivMenuLock);
        tvMenuTitle       = findViewById(R.id.tvMenuTitle);
        tvMenuHost        = findViewById(R.id.tvMenuHost);
        tvMenuConnected   = findViewById(R.id.tvMenuConnected);
        tvMenuWalletTitle = findViewById(R.id.tvMenuWalletTitle);
        tvMenuWalletSub   = findViewById(R.id.tvMenuWalletSub);
        switchDesktopSite = findViewById(R.id.switchDesktopSite);
        switchDevTools    = findViewById(R.id.switchDevTools);
        findBar           = findViewById(R.id.findBar);
        etFind            = findViewById(R.id.etFind);
        tvFindCount       = findViewById(R.id.tvFindCount);
        searchOverlay     = findViewById(R.id.searchOverlay);
        etSearch          = findViewById(R.id.etSearch);
        btnSearchGo       = findViewById(R.id.btnSearchGo);
        btnSearchPaste    = findViewById(R.id.btnSearchPaste);
        btnSearchCancel   = findViewById(R.id.btnSearchCancel);
        searchDismissArea = findViewById(R.id.searchDismissArea);

        // History overlay
        historyOverlay = findViewById(R.id.historyOverlay);
        rvHistory      = findViewById(R.id.rvHistory);
        historyAdapter = new HistoryAdapter();
        rvHistory.setLayoutManager(new LinearLayoutManager(this));
        rvHistory.setAdapter(historyAdapter);
        tvHistoryCount  = findViewById(R.id.tvHistoryCount);
        tvHistoryEmpty  = findViewById(R.id.tvHistoryEmpty);
        etHistorySearch = findViewById(R.id.etHistorySearch);
        etHistorySearch.addTextChangedListener(new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) {}
            @Override public void afterTextChanged(android.text.Editable e) {
                historyQuery = e.toString();
                historyAdapter.refresh();
            }
        });
        etHistorySearch.setOnEditorActionListener((v, actionId, ev) -> {
            InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
            if (imm != null) imm.hideSoftInputFromWindow(etHistorySearch.getWindowToken(), 0);
            etHistorySearch.clearFocus();
            return true;
        });
        ImageButton btnCloseHistory = findViewById(R.id.btnCloseHistory);
        btnChainSelector  = findViewById(R.id.btnChainSelector);
        ivChainLogo       = findViewById(R.id.ivChainLogo);

        // Native chain picker
        nativeChainPickerOverlay = findViewById(R.id.nativeChainPickerOverlay);
        nativeChainPickerSheet   = findViewById(R.id.nativeChainPickerSheet);
        rvNativeChains           = findViewById(R.id.rvNativeChains);
        etNativeChainSearch      = findViewById(R.id.etNativeChainSearch);
        nativeChainAdapter       = new NativeChainAdapter();
        rvNativeChains.setLayoutManager(new LinearLayoutManager(this));
        rvNativeChains.setAdapter(nativeChainAdapter);
        findViewById(R.id.btnNativeChainPickerClose).setOnClickListener(v -> hideNativeChainPicker());
        nativeChainPickerOverlay.setOnClickListener(v -> hideNativeChainPicker());
        nativeChainPickerSheet.setOnClickListener(v -> {}); // consume clicks so overlay dismiss doesn't fire
        // Swipe-down to dismiss chain picker sheet
        nativeChainPickerSheet.setOnTouchListener(new android.view.View.OnTouchListener() {
            private float startY;
            private float startTY;
            @Override
            public boolean onTouch(android.view.View v, android.view.MotionEvent e) {
                switch (e.getActionMasked()) {
                    case android.view.MotionEvent.ACTION_DOWN:
                        startY  = e.getRawY();
                        startTY = nativeChainPickerSheet.getTranslationY();
                        return true;
                    case android.view.MotionEvent.ACTION_MOVE:
                        float dy = e.getRawY() - startY;
                        if (dy > 0) nativeChainPickerSheet.setTranslationY(startTY + dy);
                        return true;
                    case android.view.MotionEvent.ACTION_UP:
                    case android.view.MotionEvent.ACTION_CANCEL:
                        float moved = nativeChainPickerSheet.getTranslationY();
                        float threshold = nativeChainPickerSheet.getHeight() * 0.35f;
                        if (moved > threshold) {
                            hideNativeChainPicker();
                        } else {
                            nativeChainPickerSheet.animate().translationY(0)
                                .setDuration(200)
                                .setInterpolator(new android.view.animation.DecelerateInterpolator()).start();
                        }
                        return true;
                }
                return false;
            }
        });
        etNativeChainSearch.addTextChangedListener(new android.text.TextWatcher() {
            public void beforeTextChanged(CharSequence s, int st, int c, int a) {}
            public void onTextChanged(CharSequence s, int st, int b, int c) {
                filterNativeChains(s.toString().trim().toLowerCase());
            }
            public void afterTextChanged(android.text.Editable s) {}
        });

        // Native wallet drawer
        nativeWalletDrawerOverlay  = findViewById(R.id.nativeWalletDrawerOverlay);
        nativeWalletDrawer         = findViewById(R.id.nativeWalletDrawer);
        rvNativeWalletGroups       = findViewById(R.id.rvNativeWalletGroups);
        tvNativeWalletActive       = findViewById(R.id.tvNativeWalletActive);
        tvNativeWalletGroupCount   = findViewById(R.id.tvNativeWalletGroupCount);
        nativeWalletGroupAdapter   = new NativeWalletGroupAdapter();
        rvNativeWalletGroups.setLayoutManager(new LinearLayoutManager(this));
        rvNativeWalletGroups.setNestedScrollingEnabled(false);
        rvNativeWalletGroups.setAdapter(nativeWalletGroupAdapter);
        findViewById(R.id.btnNativeWalletDrawerClose).setOnClickListener(v -> hideNativeWalletDrawer());
        nativeWalletDrawer.setOnClickListener(v -> {}); // consume
        // Drawer width = Home drawer width: min(300dp, 85% of screen); rounded left corners clip the content
        nativeWalletDrawer.setClipToOutline(true);
        nativeWalletDrawer.post(() -> {
            int drawerW = nativeWalletDrawerWidth();
            android.view.ViewGroup.LayoutParams lp = nativeWalletDrawer.getLayoutParams();
            lp.width = drawerW;
            nativeWalletDrawer.setLayoutParams(lp);
            nativeWalletDrawer.setTranslationX(drawerW);
        });
        // Full-screen swipe-right to dismiss: overlay intercepts touch everywhere
        nativeWalletDrawerOverlay.setOnTouchListener(new android.view.View.OnTouchListener() {
            private float startX;
            private float startTX;
            private boolean dragging = false;
            @Override
            public boolean onTouch(android.view.View v, android.view.MotionEvent e) {
                switch (e.getActionMasked()) {
                    case android.view.MotionEvent.ACTION_DOWN:
                        startX   = e.getRawX();
                        startTX  = nativeWalletDrawer.getTranslationX();
                        dragging = false;
                        // let drawer child views receive this touch too
                        nativeWalletDrawer.dispatchTouchEvent(e);
                        return true;
                    case android.view.MotionEvent.ACTION_MOVE:
                        float dx = e.getRawX() - startX;
                        if (!dragging && dx > 12) dragging = true;  // 12px slop
                        if (dragging) {
                            float newTX = startTX + dx;
                            if (newTX > 0) nativeWalletDrawer.setTranslationX(newTX);
                        } else {
                            nativeWalletDrawer.dispatchTouchEvent(e);
                        }
                        return true;
                    case android.view.MotionEvent.ACTION_UP:
                    case android.view.MotionEvent.ACTION_CANCEL:
                        if (dragging) {
                            float moved = nativeWalletDrawer.getTranslationX();
                            float threshold = nativeWalletDrawer.getWidth() * 0.35f;
                            if (moved > threshold) {
                                hideNativeWalletDrawer();
                            } else {
                                nativeWalletDrawer.animate().translationX(0)
                                    .setDuration(200)
                                    .setInterpolator(new android.view.animation.DecelerateInterpolator()).start();
                            }
                        } else {
                            // Not a drag — forward to child (handles taps inside drawer)
                            // or dismiss if tap was outside drawer (on dim area)
                            int[] loc = new int[2];
                            nativeWalletDrawer.getLocationOnScreen(loc);
                            float tx = e.getRawX();
                            if (tx < loc[0] || tx > loc[0] + nativeWalletDrawer.getWidth()) {
                                hideNativeWalletDrawer();
                            } else {
                                nativeWalletDrawer.dispatchTouchEvent(e);
                            }
                        }
                        return true;
                }
                return false;
            }
        });

        btnCloseHistory.setOnClickListener(v -> hideHistoryPanel());
        TextView btnClearHistory = findViewById(R.id.btnClearHistory);
        btnClearHistory.setOnClickListener(v -> {
            clearHistory();
            historyAdapter.refresh();
            Toast.makeText(this, "History cleared", Toast.LENGTH_SHORT).show();
        });

        // Setup tab RecyclerView
        tabAdapter = new TabAdapter();
        tabListMode = getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getBoolean(TAB_LIST_MODE_KEY, false);
        rvTabs.setLayoutManager(new GridLayoutManager(this, tabListMode ? 1 : 2));
        rvTabs.setAdapter(tabAdapter);
        setupTabSwitcherControls();

        // Tab switcher close btn
        ImageButton btnCloseTabSwitcher = findViewById(R.id.btnCloseTabSwitcher);
        btnCloseTabSwitcher.setOnClickListener(v -> { hideTabSwitcher(); ensureActiveTabLoaded(); });

        View btnAddTabFromSwitcher = findViewById(R.id.btnAddTabFromSwitcher);
        btnAddTabFromSwitcher.setOnClickListener(v -> {
            hideTabSwitcher();
            openNewTab("about:blank");
            openSearchOverlayFresh();
        });

        // Restore saved tabs, or open intentUrl as first tab
        loadSelectedWallet();
        loadSelectedChain();
        updateChainButton();
        btnChainSelector.setOnClickListener(v -> showChainPicker());
        boolean restored = restoreTabs();
        if (!restored) {
            if (intentUrl == null || intentUrl.isEmpty()) { finish(); return; }
            boolean tabsOnlyLaunch = intentUrl.equals("about:blank") && getIntent().getBooleanExtra(EXTRA_SHOW_TABS, false);
            suppressLazyLoad = tabsOnlyLaunch;
            try { openNewTab(intentUrl, null, !tabsOnlyLaunch); } finally { suppressLazyLoad = false; }
        } else if (intentUrl != null && !intentUrl.isEmpty() && !intentUrl.equals("about:blank")) {
            openNewTab(intentUrl);
        }

        // EXTRA_SHOW_TABS: show tab switcher on launch (from profile Tab button)
        boolean showTabs = getIntent().getBooleanExtra(EXTRA_SHOW_TABS, false);
        // EXTRA_OPEN_SEARCH: show search overlay on launch (from in-browser New Tab button)
        boolean openSearch = getIntent().getBooleanExtra(EXTRA_OPEN_SEARCH, false);
        // EXTRA_RESUME (Home "Browser" button): saved tabs come back as they were; only an empty browser gets a new tab + search box
        if (getIntent().getBooleanExtra(EXTRA_RESUME, false)) openSearch = !restored;
        if (showTabs) {
            pendingShowTabs = true; // onWindowFocusChanged will handle it
        } else if (openSearch) {
            webViewContainer.post(this::openSearchOverlayFresh);
        }

        // Toolbar buttons
        btnBack.setOnClickListener(v -> {
            WebView wv = activeWebView();
            if (wv != null && wv.canGoBack()) wv.goBack();
            else closeTabBackToOpener();
        });
        btnForward.setOnClickListener(v -> {
            WebView wv = activeWebView();
            if (wv != null && wv.canGoForward()) wv.goForward();
        });
        btnClose.setOnClickListener(v -> returnToMain()); // X = return to wallet without destroying
        // Close icon left of URL pill — close browser, keep tab state, return to profile
        btnCloseToProfile.setOnClickListener(v -> returnToMain());

        // Tab count badge → open tab switcher
        btnTabSwitcher.setOnClickListener(v -> toggleTabSwitcher());
        btnNewTab.setOnClickListener(v -> {
            openNewTab("about:blank");
            openSearchOverlayFresh();
        });

        btnWallet.setOnClickListener(v -> openWalletDrawerInBrowser());
        btnMenu.setOnClickListener(v -> showBrowserMenuSheet());
        setupBrowserMenuSheet();
        setupFindBar();

        LinearLayout urlPill = findViewById(R.id.urlPill);
        urlPill.setOnClickListener(v -> openSearchOverlay());

        // Search overlay
        btnSearchCancel.setOnClickListener(v -> closeSearchOverlay());
        searchDismissArea.setOnClickListener(v -> closeSearchOverlay());
        btnSearchGo.setOnClickListener(v -> commitSearch());
        btnSearchPaste.setOnClickListener(v -> {
            android.content.ClipboardManager cm =
                (android.content.ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            if (cm != null && cm.hasPrimaryClip() && cm.getPrimaryClip() != null) {
                android.content.ClipData.Item item = cm.getPrimaryClip().getItemAt(0);
                if (item != null) {
                    CharSequence text = item.getText();
                    if (text != null && text.length() > 0) {
                        etSearch.setText(text.toString().trim());
                        etSearch.setSelection(etSearch.getText().length());
                        commitSearch(); // auto-load immediately after paste
                        return;
                    }
                }
            }
            Toast.makeText(this, "Clipboard is empty", Toast.LENGTH_SHORT).show();
        });
        etSearch.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_GO ||
                (event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER
                    && event.getAction() == KeyEvent.ACTION_DOWN)) {
                commitSearch(); return true;
            }
            return false;
        });
    }

    // ══════════════════════════════════════════════════════════════
    // Tab management
    // ══════════════════════════════════════════════════════════════

    /** Public entry point — called from MainActivity when browser is already alive */
    public void openNewTabPublic(String url) {
        openNewTab(url);
    }

    /** Switch to existing tab with matching URL, or open new tab if not found. */
    public void switchToTabByUrlPublic(String url) {
        if (url == null || url.isEmpty()) return;
        String normTarget = normalizeUrl(url);
        for (int i = 0; i < tabs.size(); i++) {
            Tab tab = tabs.get(i);
            String tabUrl = tab.webView != null ? tab.webView.getUrl() : null;
            if (tabUrl == null || tabUrl.isEmpty()) tabUrl = tab.url;
            if (normalizeUrl(tabUrl).equals(normTarget)) {
                switchToTab(i);
                return;
            }
        }
        // Not found — open new tab
        openNewTab(url);
    }

    /** Normalize URL for comparison: lowercase scheme+host, strip trailing slash */
    private String normalizeUrl(String url) {
        if (url == null) return "";
        try {
            android.net.Uri u = android.net.Uri.parse(url);
            String host = u.getHost();
            String path = u.getPath();
            if (host == null) return url.toLowerCase().replaceAll("/+$", "");
            if (path == null || path.equals("/")) path = "";
            String norm = u.getScheme() + "://" + host.toLowerCase() + path.replaceAll("/+$", "");
            return norm;
        } catch (Exception e) { return url.toLowerCase().replaceAll("/+$", ""); }
    }

    private Tab openNewTab(String url) {
        return openNewTab(url, null);
    }

    /**
     * Opens {@code url} in a new tab. With an {@code opener}, pressing Back on the new tab (once it has no page
     * history of its own) closes it and returns to the opener tab instead of leaving the browser.
     */
    @SuppressLint("SetJavaScriptEnabled")
    private Tab openNewTab(String url, Tab opener) {
        return openNewTab(url, opener, true);
    }

    /** {@code loadNow = false} leaves the page unloaded until the tab is actually opened (see switchToTab). */
    @SuppressLint("SetJavaScriptEnabled")
    private Tab openNewTab(String url, Tab opener, boolean loadNow) {
        if (url == null || url.isEmpty() || url.equals("about:blank")) url = DEFAULT_NEW_TAB_URL;
        Tab tab = new Tab();
        tab.opener = opener;
        tab.url = url;
        tab.loaded = loadNow;
        tab.webView = createWebView();
        webViewContainer.addView(tab.webView);
        tabs.add(tab);
        switchToTab(tabs.size() - 1);
        if (loadNow) tab.webView.loadUrl(url);
        updateTabCount();
        saveTabs();
        return tab;
    }

    private void switchToTab(int index) {
        if (index < 0 || index >= tabs.size()) return;
        if (activeTab >= 0 && activeTab < tabs.size() && activeTab != index) {
            closeFindBar(); // matches belong to the tab being left
            captureThumb(tabs.get(activeTab));
        }
        // Hide all
        for (int i = 0; i < tabs.size(); i++) {
            tabs.get(i).webView.setVisibility(View.GONE);
        }
        activeTab = index;
        Tab tab = tabs.get(activeTab);
        tab.webView.setVisibility(View.VISIBLE);
        // Lazy load: if this tab was restored but never loaded, load it now
        if (!suppressLazyLoad && !tab.loaded && tab.url != null && !tab.url.isEmpty() && !tab.url.equals("about:blank")) {
            tab.loaded = true;
            tab.webView.loadUrl(tab.url);
        }
        applyDesktopMode(tab.webView, tab.desktopMode);
        updateToolbarForTab(tab);
        tabAdapter.refresh();
        saveTabs();
    }

    /** Loads the active tab if it was restored but never opened; used when the tab switcher is dismissed. */
    private void ensureActiveTabLoaded() {
        Tab t = activeTabObj();
        if (t == null || t.loaded || t.webView == null) return;
        if (t.url == null || t.url.isEmpty() || t.url.equals("about:blank")) return;
        t.loaded = true;
        t.webView.loadUrl(t.url);
    }

    private void closeTab(int index) {
        if (tabs.size() == 1) { returnToMain(); return; } // last tab → return to wallet without destroying
        Tab tab = tabs.get(index);
        destroyTabView(tab);
        tabs.remove(index);
        // Adjust activeTab index if a tab before or at active was removed
        if (index < activeTab) activeTab--;
        int newActive = Math.min(Math.max(activeTab, 0), tabs.size() - 1);
        activeTab = newActive; // set before switchToTab to avoid stale state
        switchToTab(newActive);
        updateTabCount();
        tabAdapter.refresh();
        saveTabs();
    }

    private WebView activeWebView() {
        if (activeTab < 0 || activeTab >= tabs.size()) return null;
        Tab t = tabs.get(activeTab);
        return t != null ? t.webView : null;
    }

    private Tab activeTabObj() {
        if (activeTab < 0 || activeTab >= tabs.size()) return null;
        return tabs.get(activeTab);
    }

    /** True when the active tab was opened from another tab that is still open. */
    private boolean activeTabHasOpener() {
        Tab t = activeTabObj();
        return t != null && t.opener != null && tabs.contains(t.opener) && t.opener != t;
    }

    /**
     * Back on a tab that was opened from another tab and has no history left: close it and show the tab it came
     * from (the dApp page), rather than leaving the browser. Returns false when there is nothing to go back to.
     */
    private boolean closeTabBackToOpener() {
        if (!activeTabHasOpener()) return false;
        Tab current = activeTabObj();
        int openerIdx = tabs.indexOf(current.opener);
        switchToTab(openerIdx);
        int curIdx = tabs.indexOf(current);
        if (curIdx >= 0) closeTab(curIdx);
        return true;
    }

    private void updateTabCount() {
        int count = tabs.size();
        tvTabCount.setText(count > 9 ? "9+" : String.valueOf(count));
    }

    private void updateToolbarForTab(Tab tab) {
        String display = (tab.url == null || tab.url.isEmpty() || tab.url.equals("about:blank"))
            ? "New Tab" : extractDomain(tab.url);
        tvUrl.setText(display);
        updateLock(tab.url);
        updateNavButtons();
    }

    private void toggleTabSwitcher() {
        if (tabSwitcherOverlay.getVisibility() == View.VISIBLE) {
            hideTabSwitcher();
            ensureActiveTabLoaded();
        } else {
            showTabSwitcher();
        }
    }

    private void showTabSwitcher() {
        captureThumb(activeTabObj());
        refreshConnectedStates();
        tabAdapter.refresh();
        tabSwitcherOverlay.setVisibility(View.VISIBLE);
    }

    private void hideTabSwitcher() {
        tabSwitcherOverlay.setVisibility(View.GONE);
        lastClosedTab = null;
        hideUndoBar();
        if (etTabSearch != null) {
            InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
            if (imm != null) imm.hideSoftInputFromWindow(etTabSearch.getWindowToken(), 0);
            etTabSearch.clearFocus();
            if (etTabSearch.getText().length() > 0) etTabSearch.setText(""); // also resets tabQuery
        }
        if (tabFilter != FILTER_ALL) { tabFilter = FILTER_ALL; applyChipStyles(); tabAdapter.refresh(); }
    }

    // ── Tab switcher: controls, preview capture, undo, pin, close all ──────────
    private void setupTabSwitcherControls() {
        etTabSearch.addTextChangedListener(new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) {}
            @Override public void afterTextChanged(android.text.Editable e) {
                tabQuery = e.toString();
                tabAdapter.refresh();
            }
        });
        etTabSearch.setOnEditorActionListener((v, actionId, ev) -> {
            InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
            if (imm != null) imm.hideSoftInputFromWindow(etTabSearch.getWindowToken(), 0);
            etTabSearch.clearFocus();
            return true;
        });
        chipTabsAll.setOnClickListener(v -> setTabFilter(FILTER_ALL));
        chipTabsConnected.setOnClickListener(v -> setTabFilter(FILTER_CONNECTED));
        chipTabsPinned.setOnClickListener(v -> setTabFilter(FILTER_PINNED));
        applyChipStyles();

        findViewById(R.id.btnCloseAllTabs).setOnClickListener(v -> confirmCloseAllTabs());
        findViewById(R.id.btnUndoCloseTab).setOnClickListener(v -> undoCloseTab());
        btnToggleTabLayout.setOnClickListener(v -> setTabListMode(!tabListMode, true));
        setTabListMode(tabListMode, false);

        // Swipe a card sideways to close it (with Undo).
        new ItemTouchHelper(new ItemTouchHelper.SimpleCallback(0, ItemTouchHelper.LEFT | ItemTouchHelper.RIGHT) {
            @Override public boolean onMove(RecyclerView rv, RecyclerView.ViewHolder vh, RecyclerView.ViewHolder target) { return false; }
            @Override public void onSwiped(RecyclerView.ViewHolder vh, int direction) {
                Tab t = tabAdapter.tabAt(vh.getAdapterPosition());
                if (t != null) closeTabWithUndo(t); else tabAdapter.refresh();
            }
        }).attachToRecyclerView(rvTabs);
    }

    private void setTabFilter(int filter) {
        tabFilter = filter;
        applyChipStyles();
        tabAdapter.refresh();
    }

    private void applyChipStyles() {
        styleChip(chipTabsAll, tabFilter == FILTER_ALL);
        styleChip(chipTabsConnected, tabFilter == FILTER_CONNECTED);
        styleChip(chipTabsPinned, tabFilter == FILTER_PINNED);
    }

    private void styleChip(TextView chip, boolean on) {
        chip.setBackgroundResource(on ? R.drawable.tab_chip_on_bg : R.drawable.tab_chip_off_bg);
        chip.setTextColor(on ? 0xFFFFFFFF : 0xFF9CA3AF);
    }

    private void setTabListMode(boolean list, boolean persist) {
        tabListMode = list;
        RecyclerView.LayoutManager lm = rvTabs.getLayoutManager();
        if (lm instanceof GridLayoutManager) ((GridLayoutManager) lm).setSpanCount(list ? 1 : 2);
        btnToggleTabLayout.setImageResource(list ? R.drawable.ic_tab_grid : R.drawable.ic_tab_list);
        if (persist) {
            getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit().putBoolean(TAB_LIST_MODE_KEY, list).apply();
        }
        tabAdapter.refresh();
    }

    /** Draws a small preview of the visible tab. Kept in memory only; never persisted. */
    private void captureThumb(Tab tab) {
        if (tab == null || tab.webView == null) return;
        String u = tab.url;
        if (u == null || u.isEmpty() || u.equals("about:blank")) return;
        if (!tab.loaded) return; // never opened: nothing to preview
        WebView wv = tab.webView;
        if (wv.getVisibility() != View.VISIBLE) return;
        int w = wv.getWidth(), h = wv.getHeight();
        if (w <= 0 || h <= 0) return;
        try {
            final int targetW = 360;
            float scale = (float) targetW / w;
            int srcH = Math.min(h, Math.round(w * 1.1f));
            Bitmap bmp = Bitmap.createBitmap(targetW, Math.max(1, Math.round(srcH * scale)), Bitmap.Config.RGB_565);
            android.graphics.Canvas c = new android.graphics.Canvas(bmp);
            c.scale(scale, scale);
            wv.draw(c);
            tab.thumb = bmp;
        } catch (Throwable ignored) { /* out of memory or a WebView that cannot draw right now: keep the placeholder */ }
    }

    /**
     * Asks each loaded tab's injected provider whether a wallet is connected. Only a boolean is read and it only
     * drives the status dot on the card; nothing security-relevant depends on it.
     */
    private void refreshConnectedStates() {
        for (final Tab t : new ArrayList<>(tabs)) {
            if (t.webView == null || !t.loaded) continue;
            String u = t.url;
            if (u == null || !(u.startsWith("https://") || u.startsWith("http://"))) { t.connected = false; continue; }
            try {
                t.webView.evaluateJavascript(
                    "(function(){try{return !!(window.ethereum&&window.ethereum.isConnected&&window.ethereum.isConnected());}catch(e){return false;}})()",
                    result -> {
                        boolean c = "true".equals(result);
                        if (c != t.connected) {
                            t.connected = c;
                            if (!isDestroyed()) { tabAdapter.refresh(); bindMenuConnectedChip(); }
                        }
                    });
            } catch (Throwable ignored) {}
        }
    }

    private void destroyTabView(Tab tab) {
        if (tab.webView != null) {
            webViewContainer.removeView(tab.webView);
            tab.webView.stopLoading();
            dropRequestsForTab(tab.webView);
            mPageSeq.remove(tab.webView); // cancel any pending delayed restores for this WebView
            tab.webView.destroy();
            tab.webView = null; // prevent dangling reference
        }
        tab.thumb = null;
    }

    private void closeTabWithUndo(Tab tab) {
        int idx = tabs.indexOf(tab);
        if (idx < 0) { tabAdapter.refresh(); return; }
        if (tabs.size() == 1) { closeTab(idx); tabAdapter.refresh(); return; } // last tab: leaves the browser, as before
        String url = tab.webView != null ? tab.webView.getUrl() : null;
        if (url == null || url.isEmpty()) url = tab.url;
        ClosedTab closed = new ClosedTab(url, tab.title, tab.pinned, idx);
        closeTab(idx);
        if (url != null && !url.isEmpty() && !url.equals("about:blank")) {
            lastClosedTab = closed;
            showUndoBar();
        }
    }

    private void showUndoBar() {
        tabUndoBar.setVisibility(View.VISIBLE);
        uiHandler.removeCallbacks(hideUndoRunnable);
        uiHandler.postDelayed(hideUndoRunnable, 4000);
    }

    private void hideUndoBar() {
        uiHandler.removeCallbacks(hideUndoRunnable);
        if (tabUndoBar != null) tabUndoBar.setVisibility(View.GONE);
    }

    /** Brings back the tab closed last. The page reloads from its URL; its old page state is gone. */
    private void undoCloseTab() {
        ClosedTab c = lastClosedTab;
        lastClosedTab = null;
        hideUndoBar();
        if (c == null) return;
        Tab tab = new Tab();
        tab.url = c.url;
        tab.title = c.title;
        tab.pinned = c.pinned;
        tab.loaded = false; // loads lazily the first time it is opened
        tab.webView = createWebView();
        webViewContainer.addView(tab.webView);
        tab.webView.setVisibility(View.GONE);
        int at = Math.max(0, Math.min(c.index, tabs.size()));
        tabs.add(at, tab);
        if (at <= activeTab) activeTab++;
        updateTabCount();
        saveTabs();
        tabAdapter.refresh();
    }

    private void togglePin(Tab tab) {
        tab.pinned = !tab.pinned;
        saveTabs();
        tabAdapter.refresh();
    }

    private void showTabMenu(View anchor, final Tab tab) {
        PopupMenu pm = new PopupMenu(this, anchor);
        pm.getMenu().add(0, 1, 0, tab.pinned ? "Unpin tab" : "Pin tab");
        pm.getMenu().add(0, 2, 1, "Close tab");
        pm.setOnMenuItemClickListener(item -> {
            if (item.getItemId() == 1) togglePin(tab);
            else if (item.getItemId() == 2) closeTabWithUndo(tab);
            return true;
        });
        pm.show();
    }

    private void confirmCloseAllTabs() {
        int closable = 0, pinned = 0;
        List<String> names = new ArrayList<>();
        for (Tab t : tabs) {
            if (t.pinned) { pinned++; continue; }
            closable++;
            String u = t.webView != null ? t.webView.getUrl() : null;
            if (u == null || u.isEmpty()) u = t.url;
            names.add(extractDomain(u));
        }
        if (closable == 0) {
            Toast.makeText(this, "Only pinned tabs are open", Toast.LENGTH_SHORT).show();
            return;
        }

        View content = LayoutInflater.from(this).inflate(R.layout.dialog_close_tabs, null);
        ((TextView) content.findViewById(R.id.closeDlgTitle))
            .setText(closable == 1 ? "Close 1 tab?" : "Close " + closable + " tabs?");
        ((TextView) content.findViewById(R.id.closeDlgMessage))
            .setText(pinned > 0 ? "Pinned tabs stay open." : "A new tab opens afterwards.");
        StringBuilder list = new StringBuilder();
        for (int i = 0; i < names.size() && i < 2; i++) {
            if (i > 0) list.append(", ");
            list.append(names.get(i));
        }
        if (names.size() > 2) list.append(" and ").append(names.size() - 2).append(" more");
        ((TextView) content.findViewById(R.id.closeDlgTabs)).setText(list.toString());
        ((TextView) content.findViewById(R.id.closeDlgConfirm)).setText(closable == 1 ? "Close tab" : "Close " + closable + " tabs");

        final androidx.appcompat.app.AlertDialog dialog = new androidx.appcompat.app.AlertDialog.Builder(this)
            .setView(content)
            .create();
        content.findViewById(R.id.closeDlgCancel).setOnClickListener(v -> dialog.dismiss());
        content.findViewById(R.id.closeDlgConfirm).setOnClickListener(v -> {
            dialog.dismiss();
            closeAllUnpinnedTabs();
        });
        dialog.show();
        if (dialog.getWindow() != null) {
            float density = getResources().getDisplayMetrics().density;
            int width = Math.min(Math.round(getResources().getDisplayMetrics().widthPixels - 48 * density),
                Math.round(360 * density));
            dialog.getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(android.graphics.Color.TRANSPARENT));
            dialog.getWindow().setLayout(width, ViewGroup.LayoutParams.WRAP_CONTENT);
        }
    }

    private void closeAllUnpinnedTabs() {
        Tab active = activeTabObj();
        List<Tab> keep = new ArrayList<>();
        for (Tab t : new ArrayList<>(tabs)) {
            if (t.pinned) keep.add(t); else destroyTabView(t);
        }
        tabs.clear();
        tabs.addAll(keep);
        lastClosedTab = null;
        hideUndoBar();
        if (tabs.isEmpty()) {
            hideTabSwitcher();
            openNewTab("about:blank");
            openSearchOverlayFresh();
            return;
        }
        int idx = active != null ? tabs.indexOf(active) : -1;
        activeTab = idx >= 0 ? idx : 0;
        switchToTab(activeTab);
        updateTabCount();
        saveTabs();
        tabAdapter.refresh();
    }

    // ══════════════════════════════════════════════════════════════
    // Tab RecyclerView Adapter
    // ══════════════════════════════════════════════════════════════
    private class TabAdapter extends RecyclerView.Adapter<TabAdapter.VH> {

        /** What the grid shows: pinned tabs first, then the rest, filtered by chip and search text. */
        private final List<Tab> shown = new ArrayList<>();

        class VH extends RecyclerView.ViewHolder {
            TextView  tvTitle, tvUrl;
            ImageButton btnClose;
            ImageView favicon, pin, thumb;
            View      dot, itemRoot;
            VH(View v) {
                super(v);
                tvTitle  = v.findViewById(R.id.tabItemTitle);
                tvUrl    = v.findViewById(R.id.tabItemUrl);
                btnClose = v.findViewById(R.id.tabItemClose);
                favicon  = v.findViewById(R.id.tabItemFavicon);
                pin      = v.findViewById(R.id.tabItemPin);
                thumb    = v.findViewById(R.id.tabItemThumb);
                dot      = v.findViewById(R.id.tabItemDot);
                itemRoot = v.findViewById(R.id.tabItemRoot);
            }
        }

        Tab tabAt(int position) {
            return position >= 0 && position < shown.size() ? shown.get(position) : null;
        }

        void refresh() {
            shown.clear();
            String q = tabQuery == null ? "" : tabQuery.trim().toLowerCase(java.util.Locale.ROOT);
            for (int pass = 0; pass < 2; pass++) {
                for (Tab t : tabs) {
                    if ((pass == 0) != t.pinned) continue; // pass 0 = pinned, pass 1 = the rest
                    if (tabFilter == FILTER_CONNECTED && !t.connected) continue;
                    if (tabFilter == FILTER_PINNED && !t.pinned) continue;
                    if (!q.isEmpty()) {
                        String hay = ((t.title == null ? "" : t.title) + " " + (t.url == null ? "" : t.url))
                            .toLowerCase(java.util.Locale.ROOT);
                        if (!hay.contains(q)) continue;
                    }
                    shown.add(t);
                }
            }
            notifyDataSetChanged();
            if (tvSwitcherCount != null) tvSwitcherCount.setText(String.valueOf(tabs.size()));
            if (tvTabsEmpty != null) {
                tvTabsEmpty.setVisibility(shown.isEmpty() ? View.VISIBLE : View.GONE);
                tvTabsEmpty.setText(!q.isEmpty() ? "No tabs match your search."
                    : tabFilter == FILTER_CONNECTED ? "No connected tabs."
                    : "No pinned tabs. Long-press a tab to pin it.");
            }
        }

        @Override
        public VH onCreateViewHolder(ViewGroup parent, int viewType) {
            View v = LayoutInflater.from(parent.getContext())
                .inflate(R.layout.item_tab, parent, false);
            return new VH(v);
        }

        @Override
        public void onBindViewHolder(VH holder, int position) {
            final Tab tab = shown.get(position);
            String domain = extractDomain(tab.url);
            holder.tvTitle.setText(tab.title != null && !tab.title.isEmpty() ? tab.title : "New Tab");
            holder.tvUrl.setText(domain != null && !domain.isEmpty() ? domain : "about:blank");

            boolean isActive = (tabs.indexOf(tab) == activeTab);
            holder.itemRoot.setBackgroundResource(isActive ? R.drawable.tab_card_active_bg : R.drawable.tab_card_bg);
            holder.pin.setVisibility(tab.pinned ? View.VISIBLE : View.GONE);
            holder.dot.setBackgroundResource(tab.connected ? R.drawable.tab_dot_connected : R.drawable.tab_dot_idle);

            if (tab.favicon != null) {
                holder.favicon.setImageTintList(null);
                holder.favicon.setImageBitmap(tab.favicon);
            } else {
                holder.favicon.setImageResource(R.drawable.ic_tab_globe);
                holder.favicon.setImageTintList(android.content.res.ColorStateList.valueOf(0xFF9CA3AF));
            }

            holder.thumb.setVisibility(tabListMode ? View.GONE : View.VISIBLE);
            holder.thumb.setImageBitmap(tab.thumb); // null shows the placeholder background

            holder.itemRoot.setOnClickListener(v -> {
                int idx = tabs.indexOf(tab);
                if (idx >= 0) { switchToTab(idx); hideTabSwitcher(); }
            });
            holder.itemRoot.setOnLongClickListener(v -> { showTabMenu(v, tab); return true; });
            holder.btnClose.setOnClickListener(v -> closeTabWithUndo(tab));
        }

        @Override public int getItemCount() { return shown.size(); }
    }

    // ══════════════════════════════════════════════════════════════
    // History RecyclerView Adapter
    // ══════════════════════════════════════════════════════════════
    private class HistoryAdapter extends RecyclerView.Adapter<RecyclerView.ViewHolder> {

        private static final int TYPE_HEADER = 0, TYPE_ENTRY = 1;

        /** Section titles (String) and history entries (JSONObject), newest first. */
        private final List<Object> rows = new ArrayList<>();

        private long startOfDay(int offsetDays) {
            java.util.Calendar c = java.util.Calendar.getInstance();
            c.set(java.util.Calendar.HOUR_OF_DAY, 0);
            c.set(java.util.Calendar.MINUTE, 0);
            c.set(java.util.Calendar.SECOND, 0);
            c.set(java.util.Calendar.MILLISECOND, 0);
            c.add(java.util.Calendar.DAY_OF_YEAR, offsetDays);
            return c.getTimeInMillis();
        }

        void refresh() {
            rows.clear();
            JSONArray all = getHistory();
            String q = historyQuery == null ? "" : historyQuery.trim().toLowerCase(java.util.Locale.ROOT);
            long todayStart = startOfDay(0), yesterdayStart = startOfDay(-1);
            String lastSection = null;
            for (int i = 0; i < all.length(); i++) {
                JSONObject h = all.optJSONObject(i);
                if (h == null) continue;
                if (!q.isEmpty()) {
                    String hay = (h.optString("title", "") + " " + h.optString("url", "")).toLowerCase(java.util.Locale.ROOT);
                    if (!hay.contains(q)) continue;
                }
                long ts = h.optLong("ts", 0);
                String section = ts >= todayStart ? "Today" : ts >= yesterdayStart ? "Yesterday" : "Earlier";
                if (!section.equals(lastSection)) { rows.add(section); lastSection = section; }
                rows.add(h);
            }
            notifyDataSetChanged();
            if (tvHistoryCount != null) {
                tvHistoryCount.setText(String.valueOf(all.length()));
                tvHistoryCount.setVisibility(all.length() > 0 ? View.VISIBLE : View.GONE);
            }
            if (tvHistoryEmpty != null) {
                tvHistoryEmpty.setVisibility(rows.isEmpty() ? View.VISIBLE : View.GONE);
                tvHistoryEmpty.setText(all.length() == 0 ? "No history yet. Pages you visit show up here."
                    : "No pages match your search.");
            }
        }

        class HeaderVH extends RecyclerView.ViewHolder {
            final TextView label;
            HeaderVH(TextView v) { super(v); label = v; }
        }

        class EntryVH extends RecyclerView.ViewHolder {
            final TextView tvTitle, tvUrl, tvTime;
            final ImageButton btnRemove;
            EntryVH(View v) {
                super(v);
                tvTitle   = v.findViewById(R.id.historyItemTitle);
                tvUrl     = v.findViewById(R.id.historyItemUrl);
                tvTime    = v.findViewById(R.id.historyItemTime);
                btnRemove = v.findViewById(R.id.historyItemRemove);
            }
        }

        @Override public int getItemViewType(int position) {
            return rows.get(position) instanceof String ? TYPE_HEADER : TYPE_ENTRY;
        }

        @Override
        public RecyclerView.ViewHolder onCreateViewHolder(ViewGroup parent, int viewType) {
            LayoutInflater inflater = LayoutInflater.from(parent.getContext());
            if (viewType == TYPE_HEADER) {
                return new HeaderVH((TextView) inflater.inflate(R.layout.item_history_header, parent, false));
            }
            return new EntryVH(inflater.inflate(R.layout.item_history, parent, false));
        }

        @Override
        public void onBindViewHolder(RecyclerView.ViewHolder holder, int position) {
            Object row = rows.get(position);
            if (holder instanceof HeaderVH) {
                ((HeaderVH) holder).label.setText((String) row);
                return;
            }
            EntryVH vh = (EntryVH) holder;
            JSONObject h = (JSONObject) row;
            final String url = h.optString("url", "");
            String title = h.optString("title", "");
            String domain = extractDomain(url);
            vh.tvTitle.setText(title.isEmpty() ? domain : title);
            vh.tvUrl.setText(domain);
            long ts = h.optLong("ts", 0);
            vh.tvTime.setText(ts >= startOfDay(0) ? timeAgo(ts)
                : new java.text.SimpleDateFormat("MMM d", java.util.Locale.getDefault()).format(new java.util.Date(ts)));
            vh.itemView.setOnClickListener(v -> {
                WebView wv = activeWebView();
                Tab cur = activeTabObj();
                if (cur != null) cur.loaded = true;
                if (wv != null && !url.isEmpty()) wv.loadUrl(url);
                hideHistoryPanel();
            });
            vh.btnRemove.setOnClickListener(v -> {
                removeHistoryEntry(url);
                refresh();
            });
        }

        @Override public int getItemCount() { return rows.size(); }
    }

    // ══════════════════════════════════════════════════════════════
    // WebView factory
    // ══════════════════════════════════════════════════════════════
    @SuppressLint("SetJavaScriptEnabled")
    private WebView createWebView() {
        WebView wv = new WebView(this);
        wv.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT));
        wv.setVisibility(View.GONE);

        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportZoom(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setDatabaseEnabled(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        // dApp pages are untrusted web content: they never need to read local files, and a page must not be able
        // to turn a file: URL into a cross-origin read (explicit so it does not depend on platform defaults).
        s.setAllowFileAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setOffscreenPreRaster(true);
        // window.open() / target="_blank" (e.g. a "Post on X" button) open a real new tab: see onCreateWindow below.
        // A page can only do this right after the user touched the screen (see consumeRecentTouch).
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        wv.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        s.setUserAgentString(getMobileUA());
        applyUserAgentMetadata(s, false);
        // Cloudflare / Turnstile "verify you are human" runs in a cross-site iframe and stores its result in cookies.
        // With third-party cookies off (the WebView default) the check never completes and the page re-verifies forever.
        android.webkit.CookieManager cm = android.webkit.CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(wv, true);
        disableRequestedWithHeader(s);

        // ── Disable Android text-selection toolbar (copy/translate/web-search popup on long-press) ──
        wv.setOnTouchListener((v, ev) -> {
            if (ev.getActionMasked() == android.view.MotionEvent.ACTION_UP) lastTouchUpMs = android.os.SystemClock.uptimeMillis();
            return false; // never consume: the page still gets the touch
        });
        wv.setOnLongClickListener(v -> true); // consume long-press so context menu never shows
        wv.setLongClickable(false);
        wv.setHapticFeedbackEnabled(false);

        wv.addJavascriptInterface(new OneWeb3Bridge(wv), "OneWeb3Bridge");
        // NOTE: no page-visible chain/wallet setters. The chain and wallet are changed only by the
        // native pickers (see the chain picker and wallet drawer), never by dApp page JS.

        wv.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                Tab tab = tabForWebView(view);
                if (tab != null) { tab.url = url; tab.loading = true; tab.favicon = null; tab.connected = false; }
                if (view == activeWebView()) {
                    progressBar.setVisibility(View.VISIBLE);
                    tvUrl.setText(extractDomain(url));
                    updateLock(url);
                    updateNavButtons();
                }
                // Re-apply desktop/mobile UA so link clicks don't reset mode
                if (tab != null) applyDesktopMode(view, tab.desktopMode, url);
                // Reset injection flags so onPageFinished does a clean full-inject.
                // Do NOT inject WEB3_PROVIDER_JS here — page JS hasn't loaded yet,
                // so eip6963:announceProvider would fire before dApp listeners attach.
                view.evaluateJavascript("window._oneWeb3Injected = false; window._oneAccountsIntercepted = false;", null);
                // Increment seq so any pending restoreSelectedWalletIntoPage delayed
                // callbacks from the PREVIOUS page load are automatically no-op'd.
                nextPageSeq(view);
                // This tab's document is going away: drop its pending requests (and its open
                // confirmation). Other tabs' requests are left alone.
                dropRequestsForTab(view);
                final String host2 = extractDomain(url);
                // Snapshot seq AFTER nextPageSeq() was already called above for this navigation
                final int host2Seq = mPageSeq.getOrDefault(view, 0);
                if (host2 != null && !host2.isEmpty()) {
                    view.postDelayed(() -> {
                        // Guard: if page has navigated away since this was scheduled, skip
                        if (!isSeqCurrent(view, host2Seq)) return;
                        String safeHost2 = jsStr(host2);
                        WebView mv = MainActivity.getMainWebView();
                        if (mv != null) mv.post(() -> mv.evaluateJavascript(
                            "window._oneActiveBrowserHost = " + safeHost2 + ";", null));
                    }, 500);
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                Tab tab = tabForWebView(view);
                if (tab != null) { tab.url = url; tab.loading = false; }
                if (view == activeWebView()) {
                    progressBar.setVisibility(View.GONE);
                    tvUrl.setText(extractDomain(url));
                    updateLock(url);
                    updateNavButtons();
                }
                android.webkit.CookieManager.getInstance().flush(); // keep cf_clearance etc. so the next load is not re-challenged
                saveTabs(); // persist updated URL
                // Refresh the switcher preview once the page has had a moment to paint
                view.postDelayed(() -> {
                    if (isDestroyed()) return;
                    Tab t = tabForWebView(view);
                    if (t != null && view == activeWebView()) captureThumb(t);
                }, 1200);
                // While Cloudflare's bot check is on screen the page is left untouched (no provider or CSS injection): tampering with the document is one of the things the check looks for. When the
                // check passes Cloudflare loads the real page, onPageFinished runs again and the wallet is injected then.
                // Desktop mode's 1280px viewport is applied on every page, challenge included (only a <meta> tag change),
                // otherwise the verification page shows at phone size (except on phone-identity sites, see below).
                view.evaluateJavascript(CF_CHALLENGE_CHECK_JS, challengeRes -> {
                    if (isDestroyed()) return;
                    final boolean challenge = "true".equals(challengeRes);
                    final boolean phoneIdentity = needsPhoneIdentity(url);
                    // On a phone-identity site the check page itself is left exactly as in Mobile mode.
                    if (tab != null && tab.desktopMode && !(challenge && phoneIdentity)) {
                        injectDesktopViewport(view);
                    }
                    if (challenge) {
                        if (tab != null && tab.desktopMode && !phoneIdentity) onChallengeInDesktopMode(view, url);
                        return;
                    }
                    final String pageOrigin = originOf(view.getUrl());
                    if (pageOrigin != null) {
                        view.evaluateJavascript(WEB3_PROVIDER_JS
                            .replace("__ONE_CHAIN_ID__", selectedChainId != null ? selectedChainId : "0x1")
                            .replace("__ONE_BRIDGE_TOKEN__", bridgeToken(pageOrigin))
                            .replace("__ONE_ORIGIN__", jsStr(pageOrigin)), null);
                        // Solana: Wallet Standard + window.solana, next to window.ethereum (never instead of it)
                        final String solJs = loadSolProviderSource();
                        if (solJs != null) {
                            view.evaluateJavascript(solJs
                                .replace("__ONE_BRIDGE_TOKEN__", bridgeToken(pageOrigin))
                                .replace("__ONE_ORIGIN__", jsStr(pageOrigin)), null);
                        }
                    }
                    // ── Developer tools (Eruda) stay on for this tab across navigations ──
                    if (tab != null && tab.devTools) injectDevTools(view, false);
                    // ── Inject CSS to disable text selection globally (prevents copy/translate toolbar) ──
                    view.evaluateJavascript(
                        "(function(){" +
                        "  var s=document.getElementById('_oneNoSelect');" +
                        "  if(!s){" +
                        "    s=document.createElement('style');" +
                        "    s.id='_oneNoSelect';" +
                        "    s.textContent='*{-webkit-user-select:none!important;user-select:none!important;-webkit-touch-callout:none!important;}';" +
                        "    document.head.appendChild(s);" +
                        "  }" +
                        "})()",
                        null);
                    // ── Re-inject selected wallet immediately after provider inject ──
                    final WebView finalView = view;
                    // Snapshot the current page load sequence. Delayed lambdas check this
                    // before firing so stale callbacks from previous navigations are no-ops.
                    final int pageSeq = mPageSeq.getOrDefault(view, 0);
                    // Restore immediately (provider just injected), then at multiple delays
                    // to catch slow-init dApps (wagmi/web3modal can take 1-3s to init)
                    restoreSelectedWalletIntoPage(finalView);
                    view.postDelayed(() -> { if (isSeqCurrent(finalView, pageSeq)) restoreSelectedWalletIntoPage(finalView); }, 300);
                    view.postDelayed(() -> { if (isSeqCurrent(finalView, pageSeq)) restoreSelectedWalletIntoPage(finalView); }, 800);
                    view.postDelayed(() -> { if (isSeqCurrent(finalView, pageSeq)) restoreSelectedWalletIntoPage(finalView); }, 1800);
                    view.postDelayed(() -> { if (isSeqCurrent(finalView, pageSeq)) restoreSelectedWalletIntoPage(finalView); }, 3500);

                });
                view.evaluateJavascript("document.title", titleResult -> {
                    if (isDestroyed() || isFinishing()) return;
                    String pageTitle = titleResult;
                    if (pageTitle != null) pageTitle = pageTitle.replaceAll("^\"|\"$", "");
                    final String finalTitle = (pageTitle == null || pageTitle.equals("null"))
                        ? extractDomain(url) : pageTitle;
                    if (tab != null) tab.title = finalTitle;
                    runOnUiThread(() -> { if (!isDestroyed()) tabAdapter.refresh(); });
                    saveToHistory(url, finalTitle);
                    WebView mv = MainActivity.getMainWebView();
                    if (mv != null) {
                        // Escape for single-quoted JS string: backslash first, then single-quote
                        String safeUrl2 = url.replace("\\", "\\\\").replace("'", "\\'");
                        mv.post(() -> mv.evaluateJavascript(
                            "(function(){ try { profHistoryAdd('" + safeUrl2 + "'); } catch(e){} })()", null));
                    }
                });
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    // A link the user tapped that leads to a different website (e.g. a "Follow us on x.com"
                    // link) opens in its own tab, like a normal browser; Back returns to the page it came from.
                    if (shouldOpenLinkInNewTab(view, request)) {
                        lastTouchUpMs = 0;
                        openNewTab(url, tabForWebView(view));
                        return true;
                    }
                    return false;
                }
                // WalletConnect pairing link (wc:...): One Wallet handles it itself. Hand it to the wallet
                // page (connect-confirm sheet) and bring it to the front; never to the system / other apps.
                if (MainActivity.isWcUri(url)) {
                    if (!request.isRedirect()) openWalletConnectFromDapp(url);
                    return true;
                }
                // Non-web links: only well-known schemes, only after a real user tap (never from a
                // redirect or script), and only as a plain browsable VIEW intent. Everything else
                // (intent:, file:, content:, javascript:, market:, custom app schemes) is dropped.
                if (request.hasGesture() && !request.isRedirect() && isAllowedExternalScheme(request.getUrl())) {
                    try {
                        Intent i = new Intent(Intent.ACTION_VIEW, request.getUrl());
                        i.addCategory(Intent.CATEGORY_BROWSABLE);
                        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(i);
                    } catch (Exception ignored) {}
                }
                return true;
            }
        });

        wv.setWebChromeClient(new WebChromeClient() {
            // Hide the default grey "play" poster WebView draws before a <video> has a frame
            @Override
            public android.graphics.Bitmap getDefaultVideoPoster() {
                return android.graphics.Bitmap.createBitmap(1, 1, android.graphics.Bitmap.Config.ARGB_8888);
            }

            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (view == activeWebView()) {
                    progressBar.setProgress(newProgress);
                    progressBar.setVisibility(newProgress == 100 ? View.GONE : View.VISIBLE);
                }
            }
            @Override
            public void onReceivedIcon(WebView view, Bitmap icon) {
                Tab tab = tabForWebView(view);
                if (tab != null && icon != null) {
                    tab.favicon = icon;
                    runOnUiThread(() -> { if (!isDestroyed()) tabAdapter.refresh(); });
                }
            }
            @Override
            public void onReceivedTitle(WebView view, String title) {
                Tab tab = tabForWebView(view);
                if (tab != null && title != null && !title.isEmpty()) {
                    tab.title = title;
                    runOnUiThread(() -> { if (!isDestroyed()) tabAdapter.refresh(); });
                }
            }

            // window.open() / target="_blank": open a new tab and hand it to the page as the new window (keeps
            // window.opener, so login popups still work). Refused unless the user just touched the screen.
            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, android.os.Message resultMsg) {
                Tab from = tabForWebView(view);
                if (from == null || view != activeWebView() || resultMsg == null) return false;
                if (!(isUserGesture || consumeRecentTouch())) return false;
                if (!(resultMsg.obj instanceof WebView.WebViewTransport)) return false;
                Tab popup = openPopupTab(from);
                WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                transport.setWebView(popup.webView);
                resultMsg.sendToTarget();
                return true;
            }

            // window.close() from a tab the page opened itself
            @Override
            public void onCloseWindow(WebView window) {
                Tab t = tabForWebView(window);
                if (t == null) return;
                final int idx = tabs.indexOf(t);
                if (idx >= 0) runOnUiThread(() -> { if (!isDestroyed() && idx < tabs.size() && tabs.get(idx) == t) closeTab(idx); });
            }

            // Camera for websites (QR scanners, KYC, video): only the camera, only for https pages, and only after
            // the Android camera permission is granted. The microphone and everything else is refused.
            @Override
            public void onPermissionRequest(final android.webkit.PermissionRequest request) {
                runOnUiThread(() -> {
                    boolean https = request.getOrigin() != null && "https".equalsIgnoreCase(request.getOrigin().getScheme());
                    boolean wantsCamera = false;
                    for (String r : request.getResources()) {
                        if (android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) { wantsCamera = true; break; }
                    }
                    if (!https || !wantsCamera) { request.deny(); return; }
                    if (androidx.core.content.ContextCompat.checkSelfPermission(InAppBrowserActivity.this,
                            android.Manifest.permission.CAMERA) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                        request.grant(new String[]{ android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE });
                        return;
                    }
                    if (pendingCameraRequest != null) pendingCameraRequest.deny();
                    pendingCameraRequest = request;
                    androidx.core.app.ActivityCompat.requestPermissions(InAppBrowserActivity.this,
                        new String[]{ android.Manifest.permission.CAMERA }, CAMERA_PERMISSION_REQUEST_CODE);
                });
            }

            @Override
            public void onPermissionRequestCanceled(android.webkit.PermissionRequest request) {
                if (pendingCameraRequest == request) pendingCameraRequest = null;
            }
        });

        return wv;
    }

    /**
     * WebView adds "X-Requested-With: &lt;this app's package name&gt;" to every request. Bot checks (Cloudflare) read that
     * header as "embedded WebView" and keep re-challenging. An empty origin allow-list makes WebView stop sending it.
     * Called by name so an older androidx.webkit without the API just skips it instead of failing to build.
     */
    private static void disableRequestedWithHeader(WebSettings s) {
        try {
            if (!androidx.webkit.WebViewFeature.isFeatureSupported("REQUESTED_WITH_HEADER_ALLOW_LIST")) return;
            Class.forName("androidx.webkit.WebSettingsCompat")
                .getMethod("setRequestedWithHeaderOriginAllowList", WebSettings.class, java.util.Set.class)
                .invoke(null, s, new java.util.HashSet<String>());
        } catch (Throwable t) {
            android.util.Log.w("OneBrowser", "X-Requested-With header could not be removed: " + t);
        }
    }

    /** True while the page is a Cloudflare "Just a moment..." / "Performing security verification" challenge. */
    private static final String CF_CHALLENGE_CHECK_JS =
        "(function(){try{" +
        "if(window._cf_chl_opt)return true;" +
        "var t=document.title||'';" +
        "if(/^(just a moment|attention required|un instant|einen moment|checking your browser)/i.test(t)&&" +
        "document.querySelector('script[src*=\"/cdn-cgi/challenge-platform/\"],#challenge-form,#cf-challenge-running'))return true;" +
        "return false;}catch(e){return false;}})()";

    // Search pages: a result tap there stays in the same tab (only links on normal websites open a new tab).
    private static final String[] SEARCH_HOSTS = {
        "google", "bing", "duckduckgo", "yahoo", "search.brave", "ecosia", "startpage"
    };

    /**
     * True for a real user tap on a link in the page the user is looking at that goes to a different website
     * (not a redirect, form post, script navigation, or a link on the same site / a search page).
     */
    private boolean shouldOpenLinkInNewTab(WebView view, WebResourceRequest request) {
        try {
            if (view != activeWebView()) return false;
            if (!request.isForMainFrame() || !(request.hasGesture() || peekRecentTouch()) || request.isRedirect()) return false;
            if (!"GET".equalsIgnoreCase(request.getMethod())) return false;
            String from = view.getUrl();
            if (from == null || !(from.startsWith("http://") || from.startsWith("https://"))) return false;
            String fromHost = Uri.parse(from).getHost();
            String toHost = request.getUrl().getHost();
            if (fromHost == null || toHost == null) return false;
            String fromSite = siteOf(fromHost);
            if (fromSite.equals(siteOf(toHost))) return false;
            String lower = fromHost.toLowerCase();
            for (String h : SEARCH_HOSTS) {
                if (lower.equals(h) || lower.startsWith(h + ".") || lower.contains("." + h + ".")
                        || lower.startsWith("www." + h + ".")) return false;
            }
            return true;
        } catch (Exception e) { return false; }
    }

    /** Registrable-domain approximation: "app.uniswap.org" -> "uniswap.org", "a.b.co.uk" -> "b.co.uk". */
    private static String siteOf(String host) {
        String h = host.toLowerCase();
        String[] p = h.split("\\.");
        if (p.length <= 2) return h;
        String last = p[p.length - 1], prev = p[p.length - 2];
        boolean twoPartTld = last.length() == 2 && (prev.equals("co") || prev.equals("com") || prev.equals("org")
                || prev.equals("net") || prev.equals("gov") || prev.equals("ac") || prev.equals("edu"));
        int n = twoPartTld ? 3 : 2;
        StringBuilder sb = new StringBuilder();
        for (int i = p.length - n; i < p.length; i++) { if (sb.length() > 0) sb.append('.'); sb.append(p[i]); }
        return sb.toString();
    }

    private long lastTouchUpMs = 0;

    /** True once per touch: a page opening a window / navigating within ~6 s of a tap is acting on the user's tap. */
    private boolean consumeRecentTouch() {
        if (!peekRecentTouch()) return false;
        lastTouchUpMs = 0;
        return true;
    }
    private long clipReadTouchMs = -1;

    /** True once per tap, within 3 s of it: a page reading the clipboard is acting on the user's tap. */
    private boolean allowClipboardRead() {
        long t = lastTouchUpMs;
        if (t == 0 || t == clipReadTouchMs) return false;
        if (android.os.SystemClock.uptimeMillis() - t > 3000) return false;
        clipReadTouchMs = t;
        return true;
    }
    private boolean peekRecentTouch() {
        return lastTouchUpMs != 0 && android.os.SystemClock.uptimeMillis() - lastTouchUpMs <= 6000;
    }

    /** An empty tab whose WebView is handed to a page that called window.open(); the page loads its own URL. */
    private Tab openPopupTab(Tab opener) {
        Tab tab = new Tab();
        tab.opener = opener;
        tab.url = "about:blank";
        tab.loaded = true; // nothing for switchToTab to lazy-load: the page being opened loads itself
        tab.webView = createWebView();
        webViewContainer.addView(tab.webView);
        tabs.add(tab);
        switchToTab(tabs.size() - 1);
        updateTabCount();
        saveTabs();
        return tab;
    }

    private static final int CAMERA_PERMISSION_REQUEST_CODE = 301;
    private android.webkit.PermissionRequest pendingCameraRequest = null;

    @Override
    public void onRequestPermissionsResult(int requestCode, @androidx.annotation.NonNull String[] permissions,
                                           @androidx.annotation.NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != CAMERA_PERMISSION_REQUEST_CODE) return;
        android.webkit.PermissionRequest req = pendingCameraRequest;
        pendingCameraRequest = null;
        if (req == null) return;
        boolean granted = grantResults.length > 0 && grantResults[0] == android.content.pm.PackageManager.PERMISSION_GRANTED;
        try {
            if (granted) req.grant(new String[]{ android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE });
            else req.deny();
        } catch (Exception ignored) {}
    }

    private Tab tabForWebView(WebView wv) {
        for (Tab t : tabs) if (t.webView == wv) return t;
        return null;
    }

    // ══════════════════════════════════════════════════════════════
    // History helpers (unchanged)
    // ══════════════════════════════════════════════════════════════
    private void saveToHistory(String url, String title) {
        if (url == null || url.isEmpty()) return;
        if (url.startsWith("about:") || url.startsWith("data:")) return;
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            JSONArray arr = new JSONArray(prefs.getString(HISTORY_KEY, "[]"));
            JSONArray filtered = new JSONArray();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                if (!url.equals(o.optString("url"))) filtered.put(o);
            }
            JSONObject entry = new JSONObject();
            entry.put("url", url); entry.put("title", (title != null && !title.isEmpty()) ? title : extractDomain(url));
            entry.put("ts", System.currentTimeMillis());
            JSONArray newArr = new JSONArray();
            newArr.put(entry);
            for (int i = 0; i < filtered.length() && i < HISTORY_MAX - 1; i++) newArr.put(filtered.getJSONObject(i));
            prefs.edit().putString(HISTORY_KEY, newArr.toString()).apply();
        } catch (Exception ignored) {}
    }

    private JSONArray getHistory() {
        try { return new JSONArray(getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getString(HISTORY_KEY, "[]")); }
        catch (Exception e) { return new JSONArray(); }
    }

    private void clearHistory() { getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit().remove(HISTORY_KEY).apply(); }

    private void removeHistoryEntry(String url) {
        if (url == null) return;
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            JSONArray arr = new JSONArray(prefs.getString(HISTORY_KEY, "[]"));
            JSONArray kept = new JSONArray();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                if (!url.equals(o.optString("url"))) kept.put(o);
            }
            prefs.edit().putString(HISTORY_KEY, kept.toString()).apply();
        } catch (Exception ignored) {}
    }

    private String timeAgo(long ts) {
        long diff = (System.currentTimeMillis() - ts) / 1000;
        if (diff < 60) return "just now";
        if (diff < 3600) return (diff / 60) + "m ago";
        if (diff < 86400) return (diff / 3600) + "h ago";
        return (diff / 86400) + "d ago";
    }

    // ══════════════════════════════════════════════════════════════
    // Search overlay
    // ══════════════════════════════════════════════════════════════
    private void openSearchOverlay() {
        WebView wv = activeWebView();
        String current = wv != null ? wv.getUrl() : "";
        etSearch.setText(current != null ? current : "");
        etSearch.selectAll();
        searchOverlay.setVisibility(View.VISIBLE);
        etSearch.requestFocus();
        showKeyboard(etSearch);
    }

    private void openSearchOverlayFresh() {
        etSearch.setText("");
        searchOverlay.setVisibility(View.VISIBLE);
        etSearch.requestFocus();
        showKeyboard(etSearch);
    }

    private void closeSearchOverlay() {
        hideKeyboard(); // dismiss first while window token is still valid
        searchOverlay.setVisibility(View.GONE);
    }

    private void commitSearch() {
        String input = etSearch.getText().toString().trim();
        if (input.isEmpty()) { closeSearchOverlay(); return; }
        closeSearchOverlay();
        WebView wv = activeWebView();
        Tab cur = activeTabObj();
        if (cur != null) cur.loaded = true; // the typed address replaces the saved page
        if (wv != null) wv.loadUrl(resolveInput(input));
    }

    private String resolveInput(String input) {
        if (input.startsWith("http://") || input.startsWith("https://")) return input;
        if (!input.contains(" ") && input.contains(".")) return "https://" + input;
        return "https://www.google.com/search?q=" + Uri.encode(input);
    }

    // ══════════════════════════════════════════════════════════════
    // Popup menu (3-dot)
    // ══════════════════════════════════════════════════════════════
    private void showBrowserMenuSheet() {
        Tab tab = activeTabObj();
        WebView wv = activeWebView();
        String url = wv != null ? wv.getUrl() : null;
        if ((url == null || url.isEmpty()) && tab != null) url = tab.url;
        boolean blank = url == null || url.isEmpty() || url.equals("about:blank");

        tvMenuTitle.setText(tab != null && tab.title != null && !tab.title.isEmpty() ? tab.title : "New Tab");
        tvMenuHost.setText(blank ? "New tab" : extractDomain(url));
        ivMenuLock.setVisibility(!blank && url.startsWith("https://") ? View.VISIBLE : View.GONE);
        if (tab != null && tab.favicon != null) {
            ivMenuFavicon.setImageTintList(null);
            ivMenuFavicon.setImageBitmap(tab.favicon);
        } else {
            ivMenuFavicon.setImageResource(R.drawable.ic_tab_globe);
            ivMenuFavicon.setImageTintList(android.content.res.ColorStateList.valueOf(0xFF9CA3AF));
        }

        if (selectedWalletAddress != null && selectedWalletAddress.length() > 10) {
            String a = selectedWalletAddress;
            tvMenuWalletTitle.setText("Connected wallet");
            tvMenuWalletSub.setText(a.substring(0, 6) + "…" + a.substring(a.length() - 4)
                + " on " + (selectedChainName != null ? selectedChainName : "ETH"));
        } else {
            tvMenuWalletTitle.setText("No wallet selected");
            tvMenuWalletSub.setText("Tap to choose a wallet");
        }

        switchDesktopSite.setChecked(tab != null && tab.desktopMode);
        setDevToolsSwitch(tab != null && tab.devTools);
        float dim = blank ? 0.4f : 1f;
        findViewById(R.id.menuActRefresh).setAlpha(dim);
        findViewById(R.id.menuActCopy).setAlpha(dim);
        findViewById(R.id.menuActShare).setAlpha(dim);
        findViewById(R.id.menuActBrowser).setAlpha(dim);

        bindMenuConnectedChip();
        refreshConnectedStates(); // updates the chip again if the page answers differently

        browserMenuSheet.setTranslationY(getResources().getDisplayMetrics().heightPixels);
        browserMenuOverlay.setVisibility(View.VISIBLE);
        browserMenuSheet.post(() -> {
            browserMenuSheet.setTranslationY(browserMenuSheet.getHeight());
            browserMenuSheet.animate().translationY(0).setDuration(220)
                .setInterpolator(new android.view.animation.DecelerateInterpolator(2f)).start();
        });
    }

    private void bindMenuConnectedChip() {
        if (tvMenuConnected == null) return;
        Tab tab = activeTabObj();
        tvMenuConnected.setVisibility(tab != null && tab.connected ? View.VISIBLE : View.GONE);
    }

    private boolean isBrowserMenuShowing() {
        return browserMenuOverlay != null && browserMenuOverlay.getVisibility() == View.VISIBLE;
    }

    private void hideBrowserMenuSheet() {
        if (!isBrowserMenuShowing()) return;
        browserMenuSheet.animate().cancel();
        browserMenuSheet.animate().translationY(browserMenuSheet.getHeight()).setDuration(180)
            .setInterpolator(new android.view.animation.AccelerateInterpolator())
            .withEndAction(() -> browserMenuOverlay.setVisibility(View.GONE)).start();
    }

    private void setupBrowserMenuSheet() {
        browserMenuOverlay.setOnClickListener(v -> hideBrowserMenuSheet());

        // Drag the handle down to dismiss
        findViewById(R.id.menuHandleArea).setOnTouchListener(new View.OnTouchListener() {
            float downY;
            @Override public boolean onTouch(View v, android.view.MotionEvent e) {
                switch (e.getActionMasked()) {
                    case android.view.MotionEvent.ACTION_DOWN:
                        downY = e.getRawY();
                        browserMenuSheet.animate().cancel();
                        return true;
                    case android.view.MotionEvent.ACTION_MOVE:
                        browserMenuSheet.setTranslationY(Math.max(0f, e.getRawY() - downY));
                        return true;
                    case android.view.MotionEvent.ACTION_UP:
                    case android.view.MotionEvent.ACTION_CANCEL:
                        float limit = 100 * getResources().getDisplayMetrics().density;
                        if (browserMenuSheet.getTranslationY() > limit) hideBrowserMenuSheet();
                        else browserMenuSheet.animate().translationY(0).setDuration(150).start();
                        return true;
                }
                return false;
            }
        });

        findViewById(R.id.menuWalletRow).setOnClickListener(v -> {
            hideBrowserMenuSheet();
            openWalletDrawerInBrowser();
        });
        findViewById(R.id.menuActRefresh).setOnClickListener(v -> {
            WebView wv = activeWebView();
            if (wv != null) wv.reload();
            hideBrowserMenuSheet();
        });
        findViewById(R.id.menuActCopy).setOnClickListener(v -> {
            String url = currentPageUrl();
            if (url != null) {
                android.content.ClipboardManager cm = (android.content.ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                if (cm != null) cm.setPrimaryClip(android.content.ClipData.newPlainText("URL", url));
                Toast.makeText(this, "Link copied", Toast.LENGTH_SHORT).show();
            }
            hideBrowserMenuSheet();
        });
        findViewById(R.id.menuActShare).setOnClickListener(v -> {
            String url = currentPageUrl();
            if (url != null) {
                Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, url);
                try { startActivity(Intent.createChooser(send, "Share link")); } catch (Exception ignored) {}
            }
            hideBrowserMenuSheet();
        });
        findViewById(R.id.menuActBrowser).setOnClickListener(v -> {
            String url = currentPageUrl();
            if (url != null && (url.startsWith("https://") || url.startsWith("http://"))) {
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) {}
            }
            hideBrowserMenuSheet();
        });
        findViewById(R.id.menuRowFind).setOnClickListener(v -> {
            hideBrowserMenuSheet();
            openFindBar();
        });
        findViewById(R.id.menuRowHistory).setOnClickListener(v -> {
            hideBrowserMenuSheet();
            showHistoryPanel();
        });
        findViewById(R.id.menuRowDesktop).setOnClickListener(v -> {
            toggleDesktopMode();
            Tab t = activeTabObj();
            switchDesktopSite.setChecked(t != null && t.desktopMode);
            hideBrowserMenuSheet();
        });
        // Developer tools row: tapping anywhere on the row opens the DevTools UI (turning DevTools on first if needed).
        findViewById(R.id.menuRowDevTools).setOnClickListener(v -> {
            openDevToolsPanel();
            hideBrowserMenuSheet();
        });
        // The switch on that row only turns DevTools on/off (on = keeps running in the background on this tab).
        switchDevTools.setOnCheckedChangeListener((btn, checked) -> {
            if (devToolsSwitchGuard) return;
            setDevToolsEnabled(checked);
            hideBrowserMenuSheet();
        });
    }

    /** URL of the page in the active tab, or null for a blank tab. */
    private String currentPageUrl() {
        WebView wv = activeWebView();
        String url = wv != null ? wv.getUrl() : null;
        if (url == null || url.isEmpty()) { Tab t = activeTabObj(); url = t != null ? t.url : null; }
        return (url == null || url.isEmpty() || url.equals("about:blank")) ? null : url;
    }

    // ── Find in page ─────────────────────────────────────────────
    private void setupFindBar() {
        etFind.addTextChangedListener(new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) {}
            @Override public void afterTextChanged(android.text.Editable e) { runFind(e.toString()); }
        });
        etFind.setOnEditorActionListener((v, actionId, ev) -> {
            WebView wv = activeWebView();
            if (wv != null) wv.findNext(true);
            return true;
        });
        findViewById(R.id.btnFindNext).setOnClickListener(v -> { WebView wv = activeWebView(); if (wv != null) wv.findNext(true); });
        findViewById(R.id.btnFindPrev).setOnClickListener(v -> { WebView wv = activeWebView(); if (wv != null) wv.findNext(false); });
        findViewById(R.id.btnFindClose).setOnClickListener(v -> closeFindBar());
    }

    private void runFind(String query) {
        WebView wv = activeWebView();
        if (wv == null) return;
        if (query == null || query.isEmpty()) {
            wv.clearMatches();
            tvFindCount.setText("");
            return;
        }
        wv.setFindListener((ordinal, count, done) ->
            tvFindCount.setText(count == 0 ? "0/0" : (ordinal + 1) + "/" + count));
        wv.findAllAsync(query);
    }

    private void openFindBar() {
        findBar.setVisibility(View.VISIBLE);
        etFind.setText("");
        tvFindCount.setText("");
        etFind.requestFocus();
        showKeyboard(etFind);
    }

    private void closeFindBar() {
        if (findBar == null || findBar.getVisibility() != View.VISIBLE) return;
        WebView wv = activeWebView();
        if (wv != null) { wv.clearMatches(); wv.setFindListener(null); }
        InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
        if (imm != null) imm.hideSoftInputFromWindow(etFind.getWindowToken(), 0);
        etFind.clearFocus();
        findBar.setVisibility(View.GONE);
    }

    // ══════════════════════════════════════════════════════════════
    // Desktop mode
    // ══════════════════════════════════════════════════════════════
    // Bot checks (Cloudflare) compare the UA with the engine's real behaviour. A hard-coded Chrome/124 and a fake
    // "Windows" platform fail that comparison, so use the installed WebView's real Chrome major version, and for desktop
    // mode the same "X11; Linux x86_64" platform Chrome's own "Request desktop site" sends.
    private String chromeMajor;

    private String chromeMajorVersion() {
        if (chromeMajor == null) {
            String major = "124";
            try {
                java.util.regex.Matcher m = java.util.regex.Pattern.compile("Chrome/(\\d+)")
                    .matcher(WebSettings.getDefaultUserAgent(this));
                if (m.find()) major = m.group(1);
            } catch (Exception ignored) {}
            chromeMajor = major;
        }
        return chromeMajor;
    }

    /** Full Chrome version of the installed WebView (e.g. 131.0.6778.135); falls back to major.0.0.0. */
    private String chromeFullVersion() {
        try {
            android.content.pm.PackageInfo pi = androidx.webkit.WebViewCompat.getCurrentWebViewPackage(this);
            if (pi != null && pi.versionName != null) {
                java.util.regex.Matcher m = java.util.regex.Pattern.compile("^\\d+\\.\\d+\\.\\d+\\.\\d+").matcher(pi.versionName);
                if (m.find()) return m.group();
            }
        } catch (Throwable ignored) {}
        return chromeMajorVersion() + ".0.0.0";
    }

    private static androidx.webkit.UserAgentMetadata.BrandVersion brandVersion(String brand, String major, String full) {
        return new androidx.webkit.UserAgentMetadata.BrandVersion.Builder()
            .setBrand(brand).setMajorVersion(major).setFullVersion(full).build();
    }

    /**
     * Overriding the UA string alone leaves WebView sending client hints (Sec-CH-UA, navigator.userAgentData) that do not
     * match it (missing, or "Android WebView" brand). Cloudflare compares them with the UA and never lets the check pass.
     * This sets hints that describe the same Chrome / platform as the UA string.
     */
    private void applyUserAgentMetadata(WebSettings s, boolean desktop) {
        try {
            if (!androidx.webkit.WebViewFeature.isFeatureSupported(androidx.webkit.WebViewFeature.USER_AGENT_METADATA)) return;
            String major = chromeMajorVersion();
            String full = chromeFullVersion();
            java.util.List<androidx.webkit.UserAgentMetadata.BrandVersion> brands = new java.util.ArrayList<>();
            brands.add(brandVersion("Not_A Brand", "24", "24.0.0.0"));
            brands.add(brandVersion("Chromium", major, full));
            brands.add(brandVersion("Google Chrome", major, full));
            androidx.webkit.UserAgentMetadata.Builder b = new androidx.webkit.UserAgentMetadata.Builder()
                .setBrandVersionList(brands)
                .setFullVersion(full)
                .setMobile(!desktop);
            if (desktop) {
                b.setPlatform("Linux").setPlatformVersion("6.5.0").setArchitecture("x86").setModel("");
            } else {
                String rel = Build.VERSION.RELEASE == null ? "10" : Build.VERSION.RELEASE;
                if (!rel.contains(".")) rel = rel + ".0.0";
                b.setPlatform("Android").setPlatformVersion(rel).setArchitecture("").setModel(Build.MODEL);
            }
            androidx.webkit.WebSettingsCompat.setUserAgentMetadata(s, b.build());
        } catch (Throwable t) {
            android.util.Log.w("OneBrowser", "User-agent client hints could not be set: " + t);
        }
    }

    private String getDesktopUA() {
        return "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/" + chromeMajorVersion() + ".0.0.0 Safari/537.36";
    }

    private String getMobileUA() {
        return "Mozilla/5.0 (Linux; Android " + Build.VERSION.RELEASE +
            "; " + Build.MODEL + ") AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/" + chromeMajorVersion() + ".0.0.0 Mobile Safari/537.36";
    }

    // ══════════════════════════════════════════════════════════════
    // Developer tools (Eruda): console, elements, network, resources, sources, info, snippets
    // ══════════════════════════════════════════════════════════════
    // Injected only into the dApp tabs of this browser, on request of the user (3-dot menu → Developer tools).
    // The wallet's own main WebView is never touched, and remote debugging (chrome://inspect) stays debug-build only.
    //  • Switch  = DevTools on/off for the tab. While on it keeps running in the background (collects console / network)
    //              and is re-injected after every page load. Off = fully removed.
    //  • Row tap = opens the DevTools UI (turns DevTools on first when it is off).
    private static final String DEVTOOLS_ASSET = "devtools/eruda.js";
    private String devToolsSource; // lazily read from assets, then cached (about 500 KB)
    private boolean devToolsSwitchGuard; // true while the switch is changed from code, so its listener ignores it

    private String loadDevToolsSource() {
        if (devToolsSource != null) return devToolsSource;
        try (java.io.InputStream in = getAssets().open(DEVTOOLS_ASSET);
             java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream()) {
            byte[] buf = new byte[32 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            devToolsSource = out.toString("UTF-8");
        } catch (Exception e) {
            devToolsSource = null;
        }
        return devToolsSource;
    }

    // ── Solana provider (P6): a script asset, injected after the EVM provider on every page ──
    private static final String SOL_PROVIDER_ASSET = "dapp/sol-provider.js";
    private String solProviderSource;     // lazily read from assets, then cached
    private boolean solProviderMissing;   // asset unreadable: never retried, the EVM provider is unaffected

    private String loadSolProviderSource() {
        if (solProviderSource != null || solProviderMissing) return solProviderSource;
        try (java.io.InputStream in = getAssets().open(SOL_PROVIDER_ASSET);
             java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream()) {
            byte[] buf = new byte[8 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            solProviderSource = out.toString("UTF-8");
        } catch (Exception e) {
            solProviderSource = null;
            solProviderMissing = true;
        }
        return solProviderSource;
    }

    /** Sets the menu switch from code without triggering its listener. */
    private void setDevToolsSwitch(boolean on) {
        if (switchDevTools == null) return;
        devToolsSwitchGuard = true;
        try { switchDevTools.setChecked(on); } finally { devToolsSwitchGuard = false; }
    }

    /**
     * Eruda init script. Returns "ok", "noeruda" or "err:<message>" so a failure is reported instead of being silent.
     * Eruda keeps its own text selectable: the page-wide "no selection" CSS would otherwise block copying logs and requests.
     * __SHOW__ is replaced by true/false (open the panel right away or leave it closed).
     */
    private static final String DEVTOOLS_INIT_JS =
        "(function(){try{"
        + "if(!window.eruda)return 'noeruda';"
        + "var st=document.getElementById('_oneErudaSel');"
        + "if(!st){st=document.createElement('style');st.id='_oneErudaSel';"
        + "st.textContent='#eruda,#eruda *{-webkit-user-select:text!important;user-select:text!important;-webkit-touch-callout:default!important;}';"
        + "(document.head||document.documentElement).appendChild(st);}"
        + "if(!window.__oneErudaOn){window.eruda.init({tool:['console','elements','network','resources','sources','info','snippets'],defaults:{displaySize:55,transparency:0.95,theme:'Dark'}});window.__oneErudaOn=true;}"
        + "if(__SHOW__)window.eruda.show();"
        + "return 'ok';"
        + "}catch(e){return 'err:'+(e&&e.message);}})();";

    private static final String DEVTOOLS_REMOVE_JS =
        "(function(){try{if(window.eruda){window.eruda.destroy();}window.__oneErudaOn=false;"
        + "var s=document.getElementById('_oneErudaSel');if(s)s.remove();return 'ok';}"
        + "catch(e){return 'err:'+(e&&e.message);}})();";

    private void toast(String msg) {
        android.widget.Toast.makeText(this, msg, android.widget.Toast.LENGTH_SHORT).show();
    }

    /** Loads Eruda into the page if needed, starts it, and optionally opens the panel. */
    private void injectDevTools(WebView view, boolean showPanel) {
        if (view == null) return;
        final String src = loadDevToolsSource();
        if (src == null) {
            toast("Developer tools are not available in this build");
            return;
        }
        final String init = DEVTOOLS_INIT_JS.replace("__SHOW__", showPanel ? "true" : "false");
        // Already loaded in this document (several onPageFinished per page, or toggled twice): only make sure it is initialised.
        view.evaluateJavascript("(function(){return !!window.eruda;})()", has -> {
            if (isDestroyed()) return;
            if (!"true".equals(has)) {
                // evaluateJavascript is not subject to the page's Content-Security-Policy, so no <script src> is needed.
                view.evaluateJavascript(src, null);
            }
            view.evaluateJavascript(init, res -> {
                if (isDestroyed()) return;
                if (!"\"ok\"".equals(res)) {
                    toast("Developer tools failed: " + (res == null ? "no result" : res.replace("\"", "")));
                }
            });
        });
    }

    private void removeDevTools(WebView view) {
        if (view == null) return;
        view.evaluateJavascript(DEVTOOLS_REMOVE_JS, null);
    }

    /** Switch: turn DevTools on (background) or off for the active tab. */
    private void setDevToolsEnabled(boolean on) {
        Tab t = activeTabObj();
        if (t == null || t.webView == null || currentPageUrl() == null) {
            toast("Open a page first");
            setDevToolsSwitch(t != null && t.devTools);
            return;
        }
        t.devTools = on;
        if (on) injectDevTools(t.webView, false); else removeDevTools(t.webView);
        toast(on ? "Developer tools on" : "Developer tools off");
    }

    /** Row tap: show the DevTools UI, turning DevTools on for this tab first when it is off. */
    private void openDevToolsPanel() {
        Tab t = activeTabObj();
        if (t == null || t.webView == null || currentPageUrl() == null) {
            toast("Open a page first");
            return;
        }
        t.devTools = true;
        setDevToolsSwitch(true);
        injectDevTools(t.webView, true);
    }

    private void toggleDesktopMode() {
        Tab tab = activeTabObj();
        WebView wv = activeWebView();
        if (tab == null || wv == null) return;

        boolean nowDesktop = !tab.desktopMode;
        tab.desktopMode = nowDesktop;
        applyDesktopMode(wv, nowDesktop);

        String msg = nowDesktop ? "🖥️ Desktop mode ON" : "📱 Mobile mode ON";
        Toast.makeText(this, msg, Toast.LENGTH_SHORT).show();

        String url = wv.getUrl();
        if (url != null && !url.isEmpty()) wv.reload();
    }

    private void applyDesktopMode(WebView wv, boolean desktop) {
        applyDesktopMode(wv, desktop, wv.getUrl());
    }

    private void applyDesktopMode(WebView wv, boolean desktop, String url) {
        WebSettings s = wv.getSettings();
        s.setSupportZoom(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        // Desktop *identity* (desktop UA + client hints) is skipped for sites whose bot check does not accept it in
        // WebView (see onChallengeInDesktopMode): those get the phone identity, which passes, with the same 1280px layout.
        boolean desktopIdentity = desktop && !needsPhoneIdentity(url);
        applyUserAgentMetadata(s, desktopIdentity);
        if (desktop) {
            s.setUserAgentString(desktopIdentity ? getDesktopUA() : getMobileUA());
            s.setUseWideViewPort(true);
            s.setLoadWithOverviewMode(true);
            if (desktopIdentity) {
                // Calculate scale so 1280px desktop width fits screen — same as Chrome
                int screenPx = getResources().getDisplayMetrics().widthPixels;
                int scalePct = Math.round((screenPx / 1280.0f) * 100f);
                wv.setInitialScale(scalePct);
            } else {
                wv.setInitialScale(0); // the injected 1280px viewport + overview mode fit the page to the screen
            }
        } else {
            s.setUserAgentString(getMobileUA());
            s.setUseWideViewPort(true);
            s.setLoadWithOverviewMode(true);
            wv.setInitialScale(0);
        }
    }

    // ── Sites where Desktop mode keeps the phone identity ─────────────────────
    private static final String CF_PREFS = "one_browser_cf";
    private static final String CF_PHONE_IDENTITY_KEY = "phone_identity_sites";
    private java.util.Set<String> phoneIdentitySites;

    private java.util.Set<String> phoneIdentitySites() {
        if (phoneIdentitySites == null) {
            phoneIdentitySites = new java.util.HashSet<>(getSharedPreferences(CF_PREFS, MODE_PRIVATE)
                .getStringSet(CF_PHONE_IDENTITY_KEY, new java.util.HashSet<String>()));
        }
        return phoneIdentitySites;
    }

    private static String siteOfUrl(String url) {
        try {
            String h = Uri.parse(url).getHost();
            return h == null ? null : siteOf(h);
        } catch (Exception e) { return null; }
    }

    private boolean needsPhoneIdentity(String url) {
        String site = url == null ? null : siteOfUrl(url);
        return site != null && phoneIdentitySites().contains(site);
    }

    /**
     * A Cloudflare check showed up while Desktop mode (desktop identity) is on. WebView does not get through it with the
     * desktop identity (Mobile mode and Chrome do), so the site is switched at once to the phone identity that Mobile mode
     * uses and the page is reloaded. The layout stays the 1280px desktop one. The choice is remembered per site.
     */
    private void onChallengeInDesktopMode(WebView view, String url) {
        final String site = url == null ? null : siteOfUrl(url);
        if (site == null) return;
        switchSiteToPhoneIdentity(view, site);
    }

    private void switchSiteToPhoneIdentity(WebView view, String site) {
        if (!phoneIdentitySites().add(site)) return;
        getSharedPreferences(CF_PREFS, MODE_PRIVATE).edit()
            .putStringSet(CF_PHONE_IDENTITY_KEY, new java.util.HashSet<>(phoneIdentitySites())).apply();
        applyDesktopMode(view, true, view.getUrl());
        Toast.makeText(this, "Verification: using phone identity with desktop layout", Toast.LENGTH_SHORT).show();
        view.reload();
    }

    private void injectDesktopViewport(WebView wv) {
        // Viewport width=1280, user-scalable — Chrome desktop site standard
        wv.evaluateJavascript(
            "(function() {" +
            "  var vp = document.querySelector('meta[name=\"viewport\"]');" +
            "  var c = 'width=1280, user-scalable=yes';" +
            "  if (vp) { vp.setAttribute('content', c); }" +
            "  else { var m = document.createElement('meta'); m.name='viewport'; m.content=c; document.head.appendChild(m); }" +
            "})()", null);
    }

    // ══════════════════════════════════════════════════════════════
    // History panel
    // ══════════════════════════════════════════════════════════════
    private void showHistoryPanel() {
        historyQuery = "";
        if (etHistorySearch.getText().length() > 0) etHistorySearch.setText(""); // also refreshes the list
        historyAdapter.refresh();
        historyOverlay.setVisibility(View.VISIBLE);
    }

    private void hideHistoryPanel() {
        InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
        if (imm != null) imm.hideSoftInputFromWindow(etHistorySearch.getWindowToken(), 0);
        etHistorySearch.clearFocus();
        historyOverlay.setVisibility(View.GONE);
    }

    // ══════════════════════════════════════════════════════════════
    // Web3 Bridge (unchanged logic, targets active tab WebView)
    // ══════════════════════════════════════════════════════════════
    public class OneWeb3Bridge {
        private final WebView owner; // the tab this bridge instance is attached to

        OneWeb3Bridge(WebView owner) { this.owner = owner; }

        @JavascriptInterface
        public void handleRequest(final String token, final int pageReqId, final String method,
                                  final String paramsJson) {
            // WebView state is only readable on the UI thread
            runOnUiThread(() -> dispatchWeb3Request(owner, token, pageReqId, method, paramsJson));
        }

        // NOTE: there is deliberately no modalApprove()/modalReject() here. The confirmation UI is
        // native (see showNativeTxConfirm) so page JS can neither see nor press Approve.

        /** navigator.clipboard.readText() from the page (see WEB3_PROVIDER_JS); answered via _oneClipDone / _oneClipFail. */
        @JavascriptInterface
        public void readClipboard(final String token, final int id) {
            runOnUiThread(() -> dispatchClipboardRead(owner, token, id));
        }

        /**
         * Opens the given URL in a new in-app browser tab.
         * Called from the TX success toast's "View on Explorer →" tap handler.
         */
        @JavascriptInterface
        public void openInAppBrowser(final String token, final String url) {
            if (!isHttpUrl(url)) return;
            runOnUiThread(() -> {
                if (!isDestroyed() && tabForWebView(owner) != null && isTokenFor(owner, token)) {
                    openNewTabPublic(url);
                }
            });
        }
    }

    /**
     * A page asked to read the clipboard. Answered only for the visible tab's https top document and only right
     * after the user tapped the screen (a page can never read the clipboard on its own). UI thread only.
     */
    private void dispatchClipboardRead(WebView wv, String token, int id) {
        if (isDestroyed() || tabForWebView(wv) == null) return;
        if (!isTokenFor(wv, token)) return; // an iframe or a stale document: no answer
        final String origin = originOf(wv.getUrl());
        String text = null; // null = denied
        if (origin != null && origin.startsWith("https://") && wv == activeWebView() && allowClipboardRead()) {
            try {
                android.content.ClipboardManager cm =
                    (android.content.ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                text = "";
                if (cm != null && cm.hasPrimaryClip()) {
                    android.content.ClipData clip = cm.getPrimaryClip();
                    if (clip != null && clip.getItemCount() > 0) {
                        CharSequence cs = clip.getItemAt(0).coerceToText(this);
                        if (cs != null) text = cs.toString();
                    }
                }
            } catch (Exception e) {
                text = null;
            }
        }
        if (text == null) {
            wv.evaluateJavascript("window._oneClipFail&&window._oneClipFail(" + id + ");", null);
        } else {
            if (text.length() > 200000) text = text.substring(0, 200000);
            wv.evaluateJavascript("window._oneClipDone&&window._oneClipDone(" + id + "," + jsStr(text) + ");", null);
        }
    }

    /** Registers a request from a tab's top document and hands it to the wallet. UI thread only. */
    private void dispatchWeb3Request(WebView tabWv, String token, int pageReqId, String method,
                                     String paramsJson) {
        if (isDestroyed() || tabForWebView(tabWv) == null) return;
        if (!isTokenFor(tabWv, token)) {
            // An iframe or a stale document. Nothing is sent back: the id it passed could belong
            // to a real request of the top document.
            android.util.Log.w("OneWeb3", "Dropped a request that is not from the tab's top document");
            return;
        }
        final String origin = originOf(tabWv.getUrl());
        final String host = displayHost(origin);
        // The wallet only ever sees this id. Page ids start at 1 in every tab and are chosen by
        // the page, so they cannot identify a request.
        final int reqId = sNextReqId.getAndIncrement();
        sPending.put(reqId, new Web3Pending(tabWv, pageReqId, origin, host));
        if (!isValidMethod(method)) { rejectFromMain(reqId, "Unsupported method"); return; }
        android.util.Log.d("OneWeb3", "Request #" + reqId + " method=" + method);
        final WebView mv = MainActivity.getMainWebView();
        if (mv == null) { rejectFromMain(reqId, "One Wallet not available"); return; }
        armWeb3Watchdog(reqId, method);
        String escaped = paramsJson == null ? "[]" : paramsJson.replace("\\", "\\\\").replace("`", "\\`").replace("$", "\\$");
        String args = reqId + ", " + jsStr(method) + ", `" + escaped + "`, " + jsStr(host);
        if (method.startsWith("sol_")) {
            // Solana requests have their own handler (sol-dapp-ui.js); the EVM handler never sees them
            mv.post(() -> mv.evaluateJavascript(
                "(function(){\n  try {\n    if (typeof oneHandleSolanaRequest === 'function') {\n" +
                "      oneHandleSolanaRequest(" + args + ");\n" +
                "    } else { try { OneAndroid.web3Reject(" + reqId + ", 'Solana is not available'); } catch(_) {} }\n" +
                "  } catch(e) { console.error('[OneWeb3] dispatch error:', e); }\n})()", null));
            return;
        }
        mv.post(() -> mv.evaluateJavascript(
            "(function(){\n  try {\n    if (typeof oneHandleWeb3Request === 'function') {\n" +
            "      oneHandleWeb3Request(" + args + ");\n" +
            "    } else { window._oneWeb3Fallback && window._oneWeb3Fallback(" + args + "); }\n" +
            "  } catch(e) { console.error('[OneWeb3] dispatch error:', e); }\n})()", null));
    }

    /**
     * Safety net: a request the wallet never answers and never shows a sheet for (a hung RPC call, a wallet page that
     * is not responding, ...) used to leave the dApp on "Preparing transaction" forever. Requests that wait for the
     * user (connect, or anything whose confirmation sheet is showing) are exempt; every other request is rejected
     * with a clear message after 45 s, and the wallet is told to forget it.
     */
    private static final long WEB3_WATCHDOG_MS = 45_000L;

    private void armWeb3Watchdog(final int reqId, final String method) {
        if ("eth_requestAccounts".equals(method) || "eth_accounts".equals(method) || "sol_connect".equals(method)) return; // wait for the user
        txConfirmHandler.postDelayed(() -> {
            Web3Pending p = sPending.get(reqId);
            if (p == null || p.acked) return; // answered already, or the user is looking at the sheet
            if (txConfirmOverlay != null) { armWeb3Watchdog(reqId, method); return; } // queued behind the open sheet
            android.util.Log.w("OneWeb3", "Request #" + reqId + " (" + method + ") got no answer from the wallet");
            rejectFromMain(reqId, "One Wallet did not respond. Please try again.");
            tellWalletToDrop(String.valueOf(reqId));
        }, WEB3_WATCHDOG_MS);
    }

    /** Forgets every pending request of {@code view} and tells the wallet to discard them. */
    private void dropRequestsForTab(WebView view) {
        StringBuilder ids = new StringBuilder();
        java.util.Iterator<java.util.Map.Entry<Integer, Web3Pending>> it = sPending.entrySet().iterator();
        while (it.hasNext()) {
            java.util.Map.Entry<Integer, Web3Pending> e = it.next();
            WebView tabWv = e.getValue().tab.get();
            if (tabWv != null && tabWv != view) continue;
            if (e.getKey() == txConfirmReqId) dismissNativeTxConfirm();
            if (ids.length() > 0) ids.append(',');
            ids.append(e.getKey());
            it.remove();
        }
        if (ids.length() > 0) tellWalletToDrop(ids.toString());
    }

    private static void tellWalletToDrop(String commaSeparatedIds) {
        final WebView mv = MainActivity.getMainWebView();
        if (mv == null) return;
        mv.post(() -> mv.evaluateJavascript(
            "window._oneDropBrowserRequests && window._oneDropBrowserRequests([" + commaSeparatedIds + "]);",
            null));
    }

    // ── Per-WebView page-load sequence counter ──────────────────
    // Incremented on every onPageStarted; delayed restoreSelectedWalletIntoPage
    // callbacks capture the counter at schedule-time and no-op if it has changed,
    // preventing stale restores firing on the wrong page after navigation.
    private final java.util.concurrent.ConcurrentHashMap<WebView, Integer> mPageSeq =
        new java.util.concurrent.ConcurrentHashMap<>();

    private int nextPageSeq(WebView wv) {
        int seq = mPageSeq.getOrDefault(wv, 0) + 1;
        mPageSeq.put(wv, seq);
        return seq;
    }

    private boolean isSeqCurrent(WebView wv, int seq) {
        Integer cur = mPageSeq.get(wv);
        return cur != null && cur == seq;
    }
    private static WeakReference<InAppBrowserActivity> sInstance;

    // ── Pending Web3 requests, keyed by the wallet-side id ──
    private static final class Web3Pending {
        final WeakReference<WebView> tab;
        final int pageReqId;  // the id the page's provider is waiting on
        final String origin;  // top-document origin when the request was made
        final String host;    // what the confirmation sheet shows
        // Set once the wallet has taken the request up (its confirmation sheet is showing). Until then a
        // watchdog answers the page so a request the wallet never handles cannot hang the dApp forever.
        volatile boolean acked = false;

        Web3Pending(WebView tabWv, int pageReqId, String origin, String host) {
            this.tab = new WeakReference<>(tabWv);
            this.pageReqId = pageReqId;
            this.origin = origin;
            this.host = host;
        }

        /** The requesting tab, or null if it is gone or now shows another site. UI thread only. */
        WebView liveTab() {
            WebView wv = tab.get();
            return wv != null && origin.equals(originOf(wv.getUrl())) ? wv : null;
        }
    }

    private static final AtomicInteger sNextReqId = new AtomicInteger(1);
    private static final java.util.concurrent.ConcurrentHashMap<Integer, Web3Pending>
        sPending = new java.util.concurrent.ConcurrentHashMap<>();

    public static void resolveFromMain(final int reqId, final String resultJson) {
        String escaped = resultJson == null ? "null" : resultJson.replace("\\", "\\\\").replace("`", "\\`").replace("$", "\\$");
        deliverToRequester(reqId, "window._oneW3Resolve", "`" + escaped + "`");
    }

    public static void rejectFromMain(final int reqId, final String message) {
        // jsStr() JSON-quotes the message (backslash, quote, newlines, U+2028/9), so any reject text
        // reaches the dApp as a valid JS string and its promise always settles.
        deliverToRequester(reqId, "window._oneW3Reject",
            jsStr(message == null ? "User rejected" : message));
    }

    /** Answers only the tab that asked, and only while it still shows the site that asked. */
    private static void deliverToRequester(final int reqId, final String fn, final String jsArg) {
        InAppBrowserActivity a = sInstance != null ? sInstance.get() : null;
        if (a == null) return;
        a.runOnUiThread(() -> {
            Web3Pending pending = sPending.remove(reqId);
            if (pending == null) return; // answered already, or the tab navigated / closed
            WebView target = pending.liveTab();
            if (target == null) return;
            target.evaluateJavascript(fn + " && " + fn + "(" + pending.pageReqId + ", " + jsArg + ");", null);
        });
    }

    public static void updateAccountState(final String accountsJson, final String chainId) {
        InAppBrowserActivity a = sInstance != null ? sInstance.get() : null;
        if (a == null) return;
        WebView wv = a.activeWebView();
        if (wv == null) return;
        // Rebuilt from validated addresses only, and passed as an ARRAY (a string made _updateState throw
        // after it had already emptied the account list).
        StringBuilder accts = new StringBuilder("[");
        try {
            org.json.JSONArray arr = new org.json.JSONArray(accountsJson == null ? "[]" : accountsJson);
            for (int i = 0; i < arr.length(); i++) {
                String addr = arr.optString(i, "");
                if (!isValidAddress(addr)) continue;
                if (accts.length() > 1) accts.append(',');
                accts.append('"').append(addr).append('"');
            }
        } catch (Exception ignored) { /* malformed -> empty list */ }
        accts.append(']');
        final String safeAccounts = accts.toString();
        String safeChain = jsStr(isValidChainId(chainId) ? chainId : "0x1");
        wv.post(() -> wv.evaluateJavascript(
            "window.ethereum && window.ethereum._updateState(" + safeAccounts + ", " + safeChain + ");", null));
    }

    public static void injectTxModal(final int reqId, final String actionLabel, final String siteHost,
                                     final String bodyHtml, final String approveLabel) {
        injectTxModal(reqId, actionLabel, siteHost, bodyHtml, approveLabel, "info");
    }

    public static void injectTxModal(final int reqId, final String actionLabel, final String siteHost,
                                     final String bodyHtml, final String approveLabel, final String tone) {
        final InAppBrowserActivity a = sInstance != null ? sInstance.get() : null;
        if (a == null) return;
        a.runOnUiThread(() -> {
            // The host shown is the one recorded when the tab made this request. The siteHost the
            // wallet JS passes in is not used. A request whose tab is gone is not shown at all.
            Web3Pending pending = sPending.get(reqId);
            if (pending == null || pending.liveTab() == null) {
                sPending.remove(reqId);
                tellWalletToDrop(String.valueOf(reqId));
                return;
            }
            pending.acked = true;
            try {
                a.showNativeTxConfirm(reqId, actionLabel, pending.host, bodyHtml, approveLabel, tone);
            } catch (Throwable t) {
                // The sheet could not be built: tell the dApp instead of leaving it waiting.
                android.util.Log.e("OneWeb3", "Could not open the confirmation sheet", t);
                a.dismissNativeTxConfirm();
                rejectFromMain(reqId, "Could not open the confirmation sheet");
                tellWalletToDrop(String.valueOf(reqId));
            }
        });
    }

    // ── Native transaction / signature confirmation ──────────────────────────────────────────
    // Rendered natively, NOT inside the dApp page, so page JS can neither see nor press the
    // slide-to-confirm control. The request id that Confirm/Reject act on is the one captured when the
    // sheet was opened, never a value supplied by page JS. The request summary is shown in a
    // JS-disabled WebView whose CSP forbids scripts, frames and navigation; the site name in it is
    // filled in here from the host recorded for the tab, not from anything the page sent.
    private volatile FrameLayout txConfirmOverlay;
    private LinearLayout txConfirmSheet;
    private WebView txConfirmBody;
    private SlideToConfirmView txConfirmSlide;
    private android.widget.Button txConfirmReject;
    private android.widget.Button txConfirmRejectAll;   // shown while other requests wait behind this one
    private int txQueuedFor = -1;                         // request id the waiting count below belongs to
    private int txQueuedN = 0;                            // how many OTHER requests wait behind it
    private TextView txConfirmErr;
    private volatile int txConfirmReqId = -1;
    private volatile boolean txConfirmResult = false; // the sheet is showing "Transaction sent"
    private boolean txConfirmSending = false;          // confirmed: being signed / sent, cannot be rejected any more
    private long txConfirmShownAt = 0L;                // elapsedRealtime when the open sheet appeared
    private static final long TX_OUTSIDE_TAP_GUARD_MS = 600L;
    private final android.os.Handler txConfirmHandler =
        new android.os.Handler(android.os.Looper.getMainLooper());
    private Runnable txConfirmTimeout;

    private int txDp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private android.widget.Button txButton(String label, int fill, int textColor) {
        android.widget.Button btn = new android.widget.Button(this);
        btn.setAllCaps(false);
        btn.setText(label);
        btn.setTextColor(textColor);
        btn.setTextSize(15f);
        btn.setTypeface(android.graphics.Typeface.create("sans-serif-medium", android.graphics.Typeface.NORMAL));
        btn.setStateListAnimator(null);
        btn.setFilterTouchesWhenObscured(true); // ignore taps while another app draws over us
        android.graphics.drawable.GradientDrawable bg = new android.graphics.drawable.GradientDrawable();
        bg.setColor(fill);
        bg.setCornerRadius(txDp(14));
        btn.setBackground(bg);
        return btn;
    }

    /** Loads the sheet content into the script-less body WebView; the site name comes from {@code host}. */
    private void loadTxBody(WebView body, String bodyHtml, String host) {
        String safeHost = android.text.TextUtils.htmlEncode(host == null || host.isEmpty() ? "dApp" : host);
        String inner = (bodyHtml == null ? "" : bodyHtml).replace("<!--ONE_HOST-->", safeHost);
        String html = "<!doctype html><html><head><meta charset=\"utf-8\">"
            + "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src https: data:; "
            + "style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">"
            + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
            + "<style>html,body{margin:0;padding:0;background:transparent;scrollbar-width:none}"
            + "::-webkit-scrollbar{display:none;width:0;height:0}</style>"
            + "</head><body>" + inner + "</body></html>";
        body.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
    }

    /** Sizes the body WebView to its content (up to a cap; longer content scrolls inside it). */
    private void fitTxBody(WebView body) {
        if (body == null || txConfirmBody != body) return;
        final float density = getResources().getDisplayMetrics().density;
        int h = Math.round(body.getContentHeight() * density);
        if (h <= 0) return;
        // Room for the summary = (almost) the whole screen minus the controls under it, so a request that only
        // overflows a little fits without scrolling; a really long one still scrolls inside the body.
        final int screenH = getResources().getDisplayMetrics().heightPixels;
        int fixed = txDp(200);
        if (txConfirmSheet != null && txConfirmSheet.getHeight() > 0 && body.getHeight() > 0) {
            fixed = txConfirmSheet.getHeight() - body.getHeight();
        }
        final int max = Math.max(Math.round(screenH * 0.45f), Math.round(screenH * 0.86f) - fixed - txDp(52));
        h = Math.max(txDp(100), Math.min(max, h));
        ViewGroup.LayoutParams lp = body.getLayoutParams();
        if (lp != null && lp.height != h) {
            lp.height = h;
            body.setLayoutParams(lp);
        }
    }

    private void showNativeTxConfirm(final int reqId, String actionLabel, String siteHost,
                                     String bodyHtml, String approveLabel, String tone) {
        dismissNativeTxConfirm();
        ViewGroup content = findViewById(android.R.id.content);
        // Not a silent return: the caller answers the dApp when the sheet cannot be built
        if (content == null) throw new IllegalStateException("no content view for the confirmation sheet");
        txConfirmReqId = reqId;
        txConfirmResult = false;

        final FrameLayout overlay = new FrameLayout(this);
        overlay.setBackgroundColor(0x80000000);
        overlay.setClickable(true);
        overlay.setFocusable(true);
        overlay.setElevation(txDp(64));
        txConfirmShownAt = android.os.SystemClock.elapsedRealtime();
        overlay.setOnClickListener(v -> {
            // a second quick tap must not reject the next request just as its sheet appears
            if (android.os.SystemClock.elapsedRealtime() - txConfirmShownAt < TX_OUTSIDE_TAP_GUARD_MS) return;
            closeTxConfirmByUser();
        });

        final LinearLayout sheet = new LinearLayout(this);
        sheet.setOrientation(LinearLayout.VERTICAL);
        android.graphics.drawable.GradientDrawable sheetBg = new android.graphics.drawable.GradientDrawable();
        sheetBg.setColor(0xFF0F1115);
        float r = txDp(26);
        sheetBg.setCornerRadii(new float[]{r, r, r, r, 0, 0, 0, 0});
        sheet.setBackground(sheetBg);
        final int padSide = txDp(16), padTop = txDp(8), padBottom = txDp(12);
        sheet.setPadding(padSide, padTop, padSide, padBottom);
        sheet.setClickable(true); // swallow taps so they don't fall through to the dim area
        sheet.setOnApplyWindowInsetsListener((v, insets) -> {
            v.setPadding(padSide, padTop, padSide, padBottom + insets.getSystemWindowInsetBottom());
            return insets;
        });
        overlay.addView(sheet, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
            android.view.Gravity.BOTTOM));

        // grab handle
        View handle = new View(this);
        android.graphics.drawable.GradientDrawable handleBg = new android.graphics.drawable.GradientDrawable();
        handleBg.setColor(0x26FFFFFF);
        handleBg.setCornerRadius(txDp(2));
        handle.setBackground(handleBg);
        LinearLayout.LayoutParams hlp = new LinearLayout.LayoutParams(txDp(40), txDp(4));
        hlp.gravity = android.view.Gravity.CENTER_HORIZONTAL;
        hlp.bottomMargin = txDp(8);
        sheet.addView(handle, hlp);

        // request summary: script-less WebView, never lets the page act on the sheet
        final WebView body = new WebView(this);
        WebSettings bs = body.getSettings();
        bs.setJavaScriptEnabled(false);
        bs.setAllowFileAccess(false);
        bs.setAllowContentAccess(false);
        bs.setDomStorageEnabled(false);
        bs.setSupportMultipleWindows(false);
        bs.setJavaScriptCanOpenWindowsAutomatically(false);
        bs.setTextZoom(100);
        body.setBackgroundColor(0);
        body.setOverScrollMode(View.OVER_SCROLL_NEVER);
        body.setVerticalScrollBarEnabled(false);   // no scroll hint on the right while scrolling
        body.setHorizontalScrollBarEnabled(false);
        body.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest rq) { return true; }
            @Override public void onPageFinished(WebView v, String url) {
                fitTxBody(v);
                // the content height settles a moment after the page finishes
                txConfirmHandler.postDelayed(() -> fitTxBody(v), 80);
                txConfirmHandler.postDelayed(() -> fitTxBody(v), 300);
            }
        });
        txConfirmBody = body;
        loadTxBody(body, bodyHtml, siteHost);
        sheet.addView(body, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, txDp(220)));

        final TextView err = new TextView(this);
        err.setText("Wallet did not respond. Please try again.");
        err.setTextColor(0xFFF87171);
        err.setTextSize(12f);
        err.setGravity(android.view.Gravity.CENTER);
        err.setVisibility(View.GONE);
        LinearLayout.LayoutParams elp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        elp.topMargin = txDp(6);
        sheet.addView(err, elp);

        // slide to confirm ("Slide to approve anyway" for the risky variants)
        final boolean risky = approveLabel != null && approveLabel.toLowerCase(java.util.Locale.ROOT).contains("anyway");
        final String slideLabel = risky ? "Slide to " + approveLabel.toLowerCase(java.util.Locale.ROOT) : "Slide to confirm";
        final SlideToConfirmView slide = new SlideToConfirmView(this, tone, slideLabel);
        LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, txDp(56));
        slp.topMargin = txDp(8);
        sheet.addView(slide, slp);

        final android.widget.Button rej = txButton("Reject", 0xFF1D2027, 0xFFECEEF3);
        LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, txDp(44));
        rlp.topMargin = txDp(6);
        sheet.addView(rej, rlp);

        // "Reject all (N)": hidden until the wallet page reports more requests waiting (setTxQueueCount)
        final android.widget.Button rejAll = txButton("Reject all", 0xFF1D2027, 0xFFF87171);
        LinearLayout.LayoutParams ralp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, txDp(44));
        ralp.topMargin = txDp(6);
        rejAll.setVisibility(View.GONE);
        sheet.addView(rejAll, ralp);

        txConfirmSheet = sheet;
        txConfirmSlide = slide;
        txConfirmReject = rej;
        txConfirmRejectAll = rejAll;
        txConfirmErr = err;

        rej.setOnClickListener(v -> rejectNativeTxConfirm());
        rejAll.setOnClickListener(v -> rejectAllNativeTxConfirm());
        slide.setOnConfirmedListener(() -> {
            WebView mv = MainActivity.getMainWebView();
            if (mv == null) { rejectNativeTxConfirm(); return; }
            txConfirmSending = true;
            rej.setEnabled(false);
            rej.setAlpha(0.4f);
            refreshTxRejectAll();
            // neutral progress line (the wallet page updates it through setTxStatus); the red text is only for failures
            err.setText("Sending… this can take up to a minute");
            err.setTextColor(0xFF9AA3B2);
            err.setVisibility(View.VISIBLE);
            final int id = txConfirmReqId;
            mv.post(() -> mv.evaluateJavascript(
                "(function(){ try { window._oneModalApproveFromBrowser(" + id + "); } catch(e){} })()", null));
            if (txConfirmTimeout != null) txConfirmHandler.removeCallbacks(txConfirmTimeout);
            txConfirmTimeout = () -> {
                // no answer from the wallet: put the control back so the user can slide again
                txConfirmSending = false;
                slide.reset();
                rej.setEnabled(true);
                rej.setAlpha(1f);
                refreshTxRejectAll();
                err.setText("Wallet did not respond. Please try again.");
                err.setTextColor(0xFFF87171);
                err.setVisibility(View.VISIBLE);
            };
            // The wallet page gives every network call a time limit, so a healthy send ends well inside this
            txConfirmHandler.postDelayed(txConfirmTimeout, 180000);
        });

        txConfirmOverlay = overlay;
        content.addView(overlay, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        refreshTxRejectAll();
        sheet.post(() -> {
            if (txConfirmSheet != sheet) return;
            sheet.setTranslationY(sheet.getHeight());
            sheet.animate().translationY(0f).setDuration(280).start();
        });
    }

    /**
     * Turns the open sheet of {@code reqId} into the "Transaction sent" screen (View on explorer / Done).
     * Returns false when that sheet is no longer on screen; the caller then shows its own success message.
     */
    public static boolean showTxResult(final int reqId, final String resultHtml, final String explorerUrl) {
        final InAppBrowserActivity a = sInstance != null ? sInstance.get() : null;
        if (a == null || a.txConfirmOverlay == null || a.txConfirmReqId != reqId) return false;
        a.runOnUiThread(() -> a.showTxResultOnUi(reqId, resultHtml, explorerUrl));
        return true;
    }

    private void showTxResultOnUi(int reqId, String resultHtml, final String explorerUrl) {
        if (txConfirmOverlay == null || txConfirmReqId != reqId || txConfirmSheet == null || txConfirmResult) return;
        if (txConfirmTimeout != null) { txConfirmHandler.removeCallbacks(txConfirmTimeout); txConfirmTimeout = null; }
        txConfirmResult = true;
        txConfirmSending = false;
        final LinearLayout sheet = txConfirmSheet;
        sheet.removeView(txConfirmSlide);
        sheet.removeView(txConfirmReject);
        if (txConfirmRejectAll != null) sheet.removeView(txConfirmRejectAll);
        sheet.removeView(txConfirmErr);
        txConfirmSlide = null;
        txConfirmReject = null;
        txConfirmRejectAll = null;
        txConfirmErr = null;
        loadTxBody(txConfirmBody, resultHtml, "");

        boolean hasLink = isHttpUrl(explorerUrl);
        if (hasLink) {
            android.widget.Button ex = txButton("View on explorer", 0xFF181B21, 0xFF4C8DFF);
            LinearLayout.LayoutParams exlp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, txDp(50));
            exlp.topMargin = txDp(14);
            sheet.addView(ex, exlp);
            ex.setOnClickListener(v -> {
                Tab from = activeTabObj(); // the dApp page that sent the transaction
                dismissNativeTxConfirm();
                openNewTab(explorerUrl, from);
            });
        }
        android.widget.Button done = txButton("Done", 0xFF10B981, 0xFF04261B);
        LinearLayout.LayoutParams dlp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, txDp(50));
        dlp.topMargin = txDp(hasLink ? 8 : 14);
        sheet.addView(done, dlp);
        done.setOnClickListener(v -> dismissNativeTxConfirm());
    }

    private void dismissNativeTxConfirm() {
        if (txConfirmTimeout != null) { txConfirmHandler.removeCallbacks(txConfirmTimeout); txConfirmTimeout = null; }
        if (txConfirmOverlay != null) {
            ViewGroup parent = (ViewGroup) txConfirmOverlay.getParent();
            if (parent != null) parent.removeView(txConfirmOverlay);
            txConfirmOverlay = null;
        }
        if (txConfirmBody != null) { txConfirmBody.destroy(); txConfirmBody = null; }
        txConfirmSheet = null;
        txConfirmSlide = null;
        txConfirmReject = null;
        txConfirmRejectAll = null;
        txConfirmErr = null;
        txConfirmResult = false;
        txConfirmSending = false;
        txConfirmReqId = -1;
    }

    /**
     * Outside tap or Back on the open sheet. Once confirmed, the request is being signed / sent and closing the sheet
     * would not stop it (it only looked rejected, and hid the requests waiting behind it), so the sheet stays.
     */
    private void closeTxConfirmByUser() {
        if (txConfirmSending) {
            android.widget.Toast.makeText(this, "Already confirmed. Please wait…", android.widget.Toast.LENGTH_SHORT).show();
            return;
        }
        rejectNativeTxConfirm();
    }

    private void rejectNativeTxConfirm() {
        final int id = txConfirmReqId;
        final boolean wasResult = txConfirmResult;
        dismissNativeTxConfirm();
        if (id < 0 || wasResult) return; // a finished transaction has nothing left to reject
        WebView mv = MainActivity.getMainWebView();
        if (mv == null) return;
        mv.post(() -> mv.evaluateJavascript(
            "(function(){ try { window._oneModalRejectFromBrowser(" + id + "); } catch(e){} })()", null));
    }

    /**
     * "Reject all": closes the open sheet and tells the wallet page to answer this request AND every request waiting
     * behind it with "User rejected" (the dApp is never left waiting).
     */
    private void rejectAllNativeTxConfirm() {
        final int id = txConfirmReqId;
        final boolean wasResult = txConfirmResult;
        dismissNativeTxConfirm();
        if (id < 0 || wasResult) return;
        WebView mv = MainActivity.getMainWebView();
        if (mv == null) return;
        mv.post(() -> mv.evaluateJavascript(
            "(function(){ try { window._oneRejectAllFromBrowser(" + id + "); } catch(e){} })()", null));
    }

    /** Shows "Reject all (N)" only while this sheet can still be answered and other requests wait behind it. */
    private void refreshTxRejectAll() {
        if (txConfirmRejectAll == null) return;
        boolean show = txConfirmOverlay != null && !txConfirmResult && txConfirmReqId >= 0
            && txQueuedFor == txConfirmReqId && txQueuedN > 0
            && txConfirmReject != null && txConfirmReject.isEnabled();
        txConfirmRejectAll.setVisibility(show ? View.VISIBLE : View.GONE);
        if (show) txConfirmRejectAll.setText("Reject all (" + (txQueuedN + 1) + ")");
    }

    /**
     * The wallet page reports how many OTHER requests wait behind the sheet of {@code reqId}; the count is also kept
     * when the sheet is not built yet. Any thread.
     */
    public static void setTxQueueCount(final int reqId, final int waiting) {
        final InAppBrowserActivity a = sInstance != null ? sInstance.get() : null;
        if (a == null) return;
        a.runOnUiThread(() -> {
            a.txQueuedFor = reqId;
            a.txQueuedN = waiting;
            a.refreshTxRejectAll();
        });
    }

    /**
     * Sets the line under the slide control of the open sheet of {@code reqId}: a progress text ("Sending transaction...")
     * or, with {@code isError}, a red message that also puts the slide control and Reject back so the user can act.
     * Ignored when that sheet is not on screen. Any thread.
     */
    public static void setTxStatus(final int reqId, final String text, final boolean isError) {
        final InAppBrowserActivity a = sInstance != null ? sInstance.get() : null;
        if (a == null) return;
        a.runOnUiThread(() -> {
            if (a.txConfirmOverlay == null || a.txConfirmReqId != reqId || a.txConfirmResult || a.txConfirmErr == null) return;
            a.txConfirmErr.setText(text == null ? "" : text);
            a.txConfirmErr.setTextColor(isError ? 0xFFF87171 : 0xFF9AA3B2);
            a.txConfirmErr.setVisibility(View.VISIBLE);
            if (isError) {
                a.txConfirmSending = false;
                if (a.txConfirmTimeout != null) { a.txConfirmHandler.removeCallbacks(a.txConfirmTimeout); a.txConfirmTimeout = null; }
                if (a.txConfirmSlide != null) a.txConfirmSlide.reset();
                if (a.txConfirmReject != null) { a.txConfirmReject.setEnabled(true); a.txConfirmReject.setAlpha(1f); }
                a.refreshTxRejectAll();
            }
        });
    }

    /**
     * True while the native confirmation sheet for {@code reqId} is on screen. The wallet page asks this so a
     * confirmation that was closed without the wallet being told does not block every later request (any thread).
     */
    public static boolean isTxConfirmShowing(final int reqId) {
        final InAppBrowserActivity a = sInstance != null ? sInstance.get() : null;
        return a != null && a.txConfirmOverlay != null && a.txConfirmReqId == reqId;
    }

    public static void dismissTxModal() { dismissTxModal(-1); }
    public static void dismissTxModal(final int reqId) {
        final InAppBrowserActivity a = sInstance != null ? sInstance.get() : null;
        if (a == null) return;
        // If reqId given, only dismiss the modal that belongs to that request.
        // Prevents race where permit sign dismiss removes the follow-up TX modal.
        a.runOnUiThread(() -> {
            if (reqId < 0 || reqId == a.txConfirmReqId) a.dismissNativeTxConfirm();
        });
    }

    /**
     * Injects a TX success toast into the active dApp WebView.
     * Called after eth_sendTransaction resolves with a txHash.
     * Shows for 8 seconds then auto-dismisses, with an explorer link tap.
     */
    public static void injectTxSuccess(final String txHash, final String explorerUrl) {
        InAppBrowserActivity a = sInstance != null ? sInstance.get() : null;
        if (a == null) return;
        a.runOnUiThread(() -> a.showTxSuccessToast(txHash, explorerUrl));
    }

    private void showTxSuccessToast(String txHash, String explorerUrl) {
        WebView wv = activeWebView();
        if (wv == null) return;
        String origin = originOf(wv.getUrl());
        if (origin == null) return;
        String safeHash = txHash == null ? "" : txHash;
        String shortHash = safeHash.length() > 14
            ? safeHash.substring(0, 8) + "..." + safeHash.substring(safeHash.length() - 6)
            : safeHash;
        String url = explorerUrl != null && isHttpUrl(explorerUrl) ? explorerUrl : "";

        StringBuilder sb = new StringBuilder();
        sb.append("(function(){");
        sb.append("if(String(window.location.origin)!==").append(jsStr(origin)).append(")return;");
        sb.append("var _SID='_one_tx_success_toast';");
        sb.append("var old=document.getElementById(_SID); if(old){clearTimeout(old._timer);old.remove();}");
        // Toast container
        sb.append("var t=document.createElement('div'); t.id=_SID;");
        sb.append("t.style.cssText='position:fixed;bottom:80px;left:50%;transform:translateX(-50%);z-index:2147483647;");
        sb.append("background:linear-gradient(135deg,#0d1117,#0f1923);border:1px solid rgba(16,185,129,0.4);");
        sb.append("border-radius:16px;padding:14px 18px;box-shadow:0 8px 32px rgba(0,0,0,0.6),0 0 0 1px rgba(16,185,129,0.15);");
        sb.append("display:flex;align-items:center;gap:12px;min-width:240px;max-width:340px;");
        sb.append("animation:_ntSuccIn .35s cubic-bezier(0.34,1.15,0.64,1);font-family:-apple-system,BlinkMacSystemFont,sans-serif;cursor:pointer;';");
        // Styles
        sb.append("var sty=document.createElement('style');");
        sb.append("sty.textContent='@keyframes _ntSuccIn{from{opacity:0;transform:translateX(-50%) translateY(20px)}to{opacity:1;transform:translateX(-50%) translateY(0)}}");
        sb.append("@keyframes _ntSuccOut{from{opacity:1;transform:translateX(-50%) translateY(0)}to{opacity:0;transform:translateX(-50%) translateY(20px)}}';");
        sb.append("document.head.appendChild(sty);");
        // Icon
        sb.append("var icon=document.createElement('div');");
        sb.append("icon.style.cssText='width:36px;height:36px;border-radius:50%;background:rgba(16,185,129,0.15);border:1.5px solid rgba(16,185,129,0.4);");
        sb.append("display:flex;align-items:center;justify-content:center;font-size:18px;flex-shrink:0;';");
        sb.append("icon.textContent='✅'; t.appendChild(icon);");
        // Text block
        sb.append("var txt=document.createElement('div'); txt.style.flex='1';");
        sb.append("var title=document.createElement('div');");
        sb.append("title.style.cssText='font-size:13px;font-weight:700;color:#10b981;margin-bottom:2px;';");
        sb.append("title.textContent='Transaction Submitted';");
        sb.append("var sub=document.createElement('div');");
        sb.append("sub.style.cssText='font-size:11px;color:#6b7280;font-family:monospace;';");
        sb.append("sub.textContent=").append(jsStr(shortHash)).append(";");
        sb.append("var link=document.createElement('div');");
        sb.append("link.style.cssText='font-size:11px;color:#6366f1;margin-top:3px;font-weight:600;';");
        sb.append("link.textContent='View on Explorer →';");
        sb.append("txt.appendChild(title); txt.appendChild(sub);");
        if (!url.isEmpty()) {
            sb.append("txt.appendChild(link);");
        }
        sb.append("t.appendChild(txt);");
        sb.append("document.body.appendChild(t);");
        // Tap to open explorer — use OneAndroid.openExternalUrl so it opens in the
        // system browser, not inside the dApp WebView (fixes jumper.xyz/%22https:... bug)
        if (!url.isEmpty()) {
            sb.append("t.onclick=function(){" +
                "try{" +
                    "if(typeof OneWeb3Bridge!=='undefined'&&OneWeb3Bridge.openInAppBrowser){" +
                        "OneWeb3Bridge.openInAppBrowser('" + bridgeToken(origin) + "'," + jsStr(url) + ");" +
                    "}else{" +
                        "window.open(" + jsStr(url) + ",'_blank','noopener,noreferrer');" +
                    "}" +
                "}catch(e){}" +
            "};");
        }
        // Auto-dismiss after 8s
        sb.append("t._timer=setTimeout(function(){");
        sb.append("t.style.animation='_ntSuccOut .3s ease forwards';");
        sb.append("setTimeout(function(){if(t.parentNode)t.remove();},300);");
        sb.append("},8000);");
        sb.append("})();");

        wv.post(() -> wv.evaluateJavascript(sb.toString(), null));
    }

    /**
     * Injects a "chain not configured" error toast into the active dApp WebView.
     * Called by the eth_sendTransaction chain-validation guard in oneHandleWeb3Request.
     * Shows for 6 seconds — prompts user to add the network in One Wallet.
     */
    public static void injectChainError(final String chainHex, final String chainIdDec) {
        InAppBrowserActivity a = sInstance != null ? sInstance.get() : null;
        if (a == null) return;
        WebView wv = a.activeWebView();
        if (wv == null) return;

        // Also show a native Android Toast (visible even if WebView is full-screen)
        a.runOnUiThread(() ->
            android.widget.Toast.makeText(
                a,
                "Chain " + chainHex + " not added in One Wallet — add it first",
                android.widget.Toast.LENGTH_LONG
            ).show()
        );

        StringBuilder sb = new StringBuilder();
        sb.append("(function(){");
        sb.append("var _EID='_one_chain_error_toast';");
        sb.append("var old=document.getElementById(_EID); if(old){clearTimeout(old._timer);old.remove();}");
        // Container
        sb.append("var t=document.createElement('div'); t.id=_EID;");
        sb.append("t.style.cssText='position:fixed;bottom:80px;left:50%;transform:translateX(-50%);z-index:2147483647;");
        sb.append("background:linear-gradient(135deg,#1a0a0a,#1f0f0f);border:1px solid rgba(239,68,68,0.45);");
        sb.append("border-radius:16px;padding:14px 18px;box-shadow:0 8px 32px rgba(0,0,0,0.65),0 0 0 1px rgba(239,68,68,0.18);");
        sb.append("display:flex;align-items:center;gap:12px;min-width:260px;max-width:340px;");
        sb.append("animation:_ntErrIn .35s cubic-bezier(0.34,1.15,0.64,1);font-family:-apple-system,BlinkMacSystemFont,sans-serif;';\n");
        // Keyframes
        sb.append("var sty=document.createElement('style');");
        sb.append("sty.textContent='@keyframes _ntErrIn{from{opacity:0;transform:translateX(-50%) translateY(20px)}to{opacity:1;transform:translateX(-50%) translateY(0)}}");
        sb.append("@keyframes _ntErrOut{from{opacity:1;transform:translateX(-50%) translateY(0)}to{opacity:0;transform:translateX(-50%) translateY(20px)}}';");
        sb.append("document.head.appendChild(sty);");
        // Icon
        sb.append("var icon=document.createElement('div');");
        sb.append("icon.style.cssText='width:38px;height:38px;border-radius:50%;background:rgba(239,68,68,0.12);border:1.5px solid rgba(239,68,68,0.4);");
        sb.append("display:flex;align-items:center;justify-content:center;font-size:20px;flex-shrink:0;';");
        sb.append("icon.textContent='⛓️'; t.appendChild(icon);");
        // Text block
        sb.append("var txt=document.createElement('div'); txt.style.flex='1';");
        sb.append("var title=document.createElement('div');");
        sb.append("title.style.cssText='font-size:13px;font-weight:700;color:#ef4444;margin-bottom:3px;';");
        sb.append("title.textContent='Network Not Added';");
        sb.append("var sub=document.createElement('div');");
        sb.append("sub.style.cssText='font-size:11px;color:#9ca3af;line-height:1.4;';");
        sb.append("sub.textContent='Chain ").append(chainHex).append(" (id:").append(chainIdDec).append(") is not configured in One Wallet. Add this network first.';");
        sb.append("txt.appendChild(title); txt.appendChild(sub); t.appendChild(txt);");
        sb.append("document.body.appendChild(t);");
        // Auto-dismiss 6s
        sb.append("t._timer=setTimeout(function(){");
        sb.append("t.style.animation='_ntErrOut .3s ease forwards';");
        sb.append("setTimeout(function(){if(t.parentNode)t.remove();},300);");
        sb.append("},6000);");
        sb.append("})();");

        wv.post(() -> wv.evaluateJavascript(sb.toString(), null));
    }

    // ── Wallet Drawer ────────────────────────────────────────────
    public static InAppBrowserActivity getInstance() { return sInstance != null ? sInstance.get() : null; }
    public String getSelectedChainId() { return selectedChainId != null ? selectedChainId : "0x1"; }

    /** Returns the persisted wallet address from SharedPreferences (called by OneAndroidBridge). */
    public String getPersistedWalletAddress() {
        String addr = selectedWalletAddress;
        if (addr == null || addr.isEmpty()) {
            addr = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                    .getString(KEY_SELECTED_WALLET, "");
        }
        return (addr != null && addr.matches("0x[0-9a-fA-F]{40}")) ? addr : "";
    }


    /** Called from MainActivity bridge when profile page tab button tapped */
    public void showTabSwitcherFromOutside() {
        boolean hasRealTabs = false;
        for (Tab t : tabs) {
            if (t.url != null && !t.url.isEmpty() && !t.url.equals("about:blank")) {
                hasRealTabs = true;
                break;
            }
        }
        if (hasRealTabs) {
            showTabSwitcher();
        } else {
            openNewTab("about:blank");
            openSearchOverlayFresh();
        }
    }
    /** The wallet button / menu row: lists the wallets of the family the browser is on (EVM unless Solana was picked). */
    public void openWalletDrawerInBrowser() { openWalletDrawer(solFamily); }

    /** A site asked for sol_connect with no Solana wallet chosen yet: the same drawer, listing Solana wallets. */
    public void openSolWalletDrawerInBrowser() { openWalletDrawer(true); }

    private void openWalletDrawer(final boolean svm) {
        walletDrawerSvm = svm;
        final String listFn = svm ? "getBrowserSolWalletDataJson" : "getBrowserWalletDataJson";
        WebView mv = MainActivity.getMainWebView();
        if (mv == null) { showNativeWalletDrawer("[]"); return; }
        mv.post(() -> mv.evaluateJavascript(
            "(function(){ try { return " + listFn + "(); } catch(e){ return '[]'; } })()",
            dataJson -> {
                String json = dataJson;
                if (json != null && json.startsWith("\"") && json.endsWith("\""))
                    json = json.substring(1, json.length()-1).replace("\\\"","\"").replace("\\\\","\\");
                final String finalJson = (json == null || json.equals("null") || json.isEmpty()) ? "[]" : json;
                runOnUiThread(() -> showNativeWalletDrawer(finalJson));
            }));
    }

    private void showNativeWalletDrawer(String groupsJson) {
        nativeWalletGroupsData = new org.json.JSONArray();
        try { nativeWalletGroupsData = new org.json.JSONArray(groupsJson); } catch (Exception ignored) {}
        // Update header
        int groupCount = nativeWalletGroupsData.length();
        tvNativeWalletGroupCount.setText(groupCount + (groupCount == 1 ? " GROUP" : " GROUPS"));
        final String drawerSel = drawerSelected();
        if (drawerSel != null && !drawerSel.isEmpty() && drawerSel.length() > 14) {
            String s = drawerSel;
            tvNativeWalletActive.setText("Connected \u00b7 " + s.substring(0,8) + "\u2026" + s.substring(s.length()-6));
            tvNativeWalletActive.setVisibility(View.VISIBLE);
        } else {
            tvNativeWalletActive.setVisibility(View.GONE);
        }
        nativeValueCache.clear();
        nativeValueViews.clear();
        nativeWalletGroupAdapter.notifyDataSetChanged();
        nativeWalletDrawerOverlay.setVisibility(View.VISIBLE);
        if (!walletDrawerSvm) startNativeValuePolling();   // the USD cells come from the EVM balance reader
        // Animate drawer in from right
        float drawerW = nativeWalletDrawer.getWidth() > 0 ? nativeWalletDrawer.getWidth() : (float) nativeWalletDrawerWidth();
        nativeWalletDrawer.setTranslationX(drawerW);
        nativeWalletDrawer.animate().translationX(0).setDuration(300)
            .setInterpolator(new android.view.animation.DecelerateInterpolator(2f)).start();
    }

    // ── USD values in the native drawer ──────────────────────────
    // The wallet page (WUV) reads the balances in the background; while the drawer is open the cells are refreshed
    // from getBrowserWalletValuesJson() until the page reports it is no longer busy (or after 90 s).

    /** Paints one value cell. Tag = { key, base colour }; the key lets a recycled cell ignore values of another row. */
    private void applyNativeValue(TextView tv, String text, String cls) {
        if (tv == null) return;
        Object[] tag = (Object[]) tv.getTag();
        int base = (tag != null && tag.length > 1 && tag[1] instanceof Integer) ? (Integer) tag[1] : WD_TEXT;
        if (text == null || text.isEmpty()) { tv.setVisibility(View.GONE); return; }
        tv.setVisibility(View.VISIBLE);
        tv.setText(text);
        boolean muted = cls != null && (cls.contains("wdu-zero") || cls.contains("wdu-wait"));
        tv.setTextColor(muted ? WD_TEXT2 : base);
        tv.setAlpha(cls != null && cls.contains("wdu-partial") ? 0.65f : 1f);
    }

    /** Creates a value cell (right side of a group card / wallet row) and registers it under {@code key}. */
    private TextView newNativeValueView(android.content.Context ctx, String key, int baseColor, float sp, boolean heavy,
                                        float maxWidthFrac, int marginStartDp) {
        TextView tv = new TextView(ctx);
        tv.setTag(new Object[]{key, baseColor});
        tv.setTextSize(sp);
        tv.setTypeface(android.graphics.Typeface.MONOSPACE, heavy ? android.graphics.Typeface.BOLD : android.graphics.Typeface.NORMAL);
        tv.setSingleLine(true);
        tv.setEllipsize(android.text.TextUtils.TruncateAt.END);
        tv.setGravity(android.view.Gravity.END | android.view.Gravity.CENTER_VERTICAL);
        tv.setMaxWidth(Math.round((nativeWalletDrawerWidth() - wdDp(32)) * maxWidthFrac));
        android.widget.LinearLayout.LayoutParams lp = new android.widget.LinearLayout.LayoutParams(
            android.widget.LinearLayout.LayoutParams.WRAP_CONTENT, android.widget.LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.setMarginStart(wdDp(marginStartDp));
        tv.setLayoutParams(lp);
        return tv;
    }

    /** Reads {text, cls} from a JSON array value, or the newer polled value for that key when there is one. */
    private void bindNativeValue(TextView tv, String key, org.json.JSONArray initial) {
        Object[] old = (Object[]) tv.getTag();
        if (old != null && old.length > 0 && old[0] instanceof String && !key.equals(old[0])
                && nativeValueViews.get(old[0]) == tv) nativeValueViews.remove(old[0]);
        Object[] cur = (Object[]) tv.getTag();
        int base = (cur != null && cur.length > 1 && cur[1] instanceof Integer) ? (Integer) cur[1] : WD_TEXT;
        tv.setTag(new Object[]{key, base});
        nativeValueViews.put(key, tv);
        String[] c = nativeValueCache.get(key);
        if (c != null) { applyNativeValue(tv, c[0], c[1]); return; }
        if (initial != null) applyNativeValue(tv, initial.optString(0, ""), initial.optString(1, ""));
        else tv.setVisibility(View.GONE);
    }

    private void startNativeValuePolling() {
        stopNativeValuePolling();
        nativeValueIdle = 0;
        nativeValuePollUntil = android.os.SystemClock.uptimeMillis() + 90_000L;
        final Runnable[] self = new Runnable[1];
        self[0] = () -> pollNativeWalletValues(self[0]);
        nativeValuePoll = self[0];
        nativeValueHandler.postDelayed(nativeValuePoll, 700);
    }

    private void stopNativeValuePolling() {
        if (nativeValuePoll != null) nativeValueHandler.removeCallbacks(nativeValuePoll);
        nativeValuePoll = null;
    }

    private void pollNativeWalletValues(final Runnable self) {
        if (self != nativeValuePoll || nativeWalletDrawerOverlay.getVisibility() != View.VISIBLE) return;
        WebView mv = MainActivity.getMainWebView();
        if (mv == null) { stopNativeValuePolling(); return; }
        mv.post(() -> mv.evaluateJavascript(
            "(function(){ try { return getBrowserWalletValuesJson(); } catch(e){ return null; } })()",
            res -> runOnUiThread(() -> {
                if (self != nativeValuePoll) return;
                boolean busy = false;
                try {
                    Object o = (res == null || res.equals("null")) ? null : new org.json.JSONTokener(res).nextValue();
                    if (o instanceof String) o = new org.json.JSONTokener((String) o).nextValue();
                    if (o instanceof org.json.JSONObject) {
                        org.json.JSONObject root = (org.json.JSONObject) o;
                        busy = root.optBoolean("busy", false);
                        org.json.JSONObject v = root.optJSONObject("v");
                        if (v != null) {
                            java.util.Iterator<String> it = v.keys();
                            while (it.hasNext()) {
                                String k = it.next();
                                org.json.JSONArray a = v.optJSONArray(k);
                                if (a == null) continue;
                                String text = a.optString(0, ""), cls = a.optString(1, "");
                                nativeValueCache.put(k, new String[]{text, cls});
                                TextView tv = nativeValueViews.get(k);
                                if (tv != null) {
                                    Object[] tag = (Object[]) tv.getTag();
                                    if (tag != null && tag.length > 0 && k.equals(tag[0])) applyNativeValue(tv, text, cls);
                                }
                            }
                        }
                    }
                } catch (Exception ignored) {}
                nativeValueIdle = busy ? 0 : nativeValueIdle + 1;
                if (nativeValueIdle >= 2 || android.os.SystemClock.uptimeMillis() > nativeValuePollUntil) {
                    stopNativeValuePolling();
                    return;
                }
                nativeValueHandler.postDelayed(self, 1200);
            })));
    }

    /** The wallet the open drawer marks as connected (Solana drawer: the Solana choice; otherwise the EVM one). */
    private String drawerSelected() { return walletDrawerSvm ? selectedSolAddress : selectedWalletAddress; }

    /** EVM addresses compare without case, Solana (base58) addresses exactly. */
    private boolean drawerIsSelected(String addr) {
        String cur = drawerSelected();
        if (cur == null || addr == null) return false;
        return walletDrawerSvm ? addr.equals(cur) : addr.equalsIgnoreCase(cur);
    }

    /** Tap on a row of the Solana drawer: choose that wallet (or, on the chosen one, clear the choice). */
    private void onSolWalletRowTap(final String addr, boolean wasSelected) {
        if (!isValidSolAddress(addr)) return;
        final WebView mv = MainActivity.getMainWebView();
        android.content.SharedPreferences.Editor ed = getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit();
        if (wasSelected) {
            selectedSolAddress = null;
            ed.remove(KEY_SELECTED_SOL_WALLET).apply();
            if (mv != null) mv.post(() -> mv.evaluateJavascript(
                "try{window.SOL&&SOL.browser&&SOL.browser.clear();}catch(_){}", null));
            updateSolAccountState("");
        } else {
            selectedSolAddress = addr;
            ed.putString(KEY_SELECTED_SOL_WALLET, addr).apply();
            // The wallet decides (and re-points the saved connections); pages hear about it only when it accepted the address.
            if (mv != null) mv.post(() -> mv.evaluateJavascript(
                "(function(){try{return !!(window.SOL&&SOL.browser&&SOL.browser.pick(" + jsStr(addr) + "));}catch(_){return false;}})()",
                res -> { if ("true".equals(res)) updateSolAccountState(addr); }));
        }
        hideNativeWalletDrawer();   // runs after the JS above, so a parked connect resumes before "drawer closed" is reported
        if (nativeWalletGroupAdapter != null) nativeWalletGroupAdapter.notifyDataSetChanged();
    }

    /** Tells every tab's Solana provider about the account ({@code ""} = disconnected). A page that is not connected ignores an address. */
    public static void updateSolAccountState(final String address) {
        final InAppBrowserActivity a = sInstance != null ? sInstance.get() : null;
        if (a == null) return;
        final String arg;
        if (address == null || address.isEmpty()) arg = "null";
        else if (isValidSolAddress(address)) arg = jsStr(address);
        else return;
        a.runOnUiThread(() -> {
            for (Tab t : a.tabs) {
                final WebView wv = t != null ? t.webView : null;
                if (wv == null) continue;
                wv.evaluateJavascript(
                    "try{window.solana&&window.solana._oneUpdate&&window.solana._oneUpdate(" + arg + ");}catch(_){}", null);
            }
        });
    }

    private void hideNativeWalletDrawer() {
        stopNativeValuePolling();
        if (walletDrawerSvm) {   // a sol_connect still waiting for a wallet is answered "rejected"
            final WebView mvc = MainActivity.getMainWebView();
            if (mvc != null) mvc.post(() -> mvc.evaluateJavascript(
                "try{window.SOL&&SOL.browser&&SOL.browser.drawerClosed();}catch(_){}", null));
        }
        float drawerW = nativeWalletDrawer.getWidth() > 0 ? nativeWalletDrawer.getWidth() : (float) nativeWalletDrawerWidth();
        nativeWalletDrawer.animate().translationX(drawerW).setDuration(250)
            .setInterpolator(new android.view.animation.AccelerateInterpolator())
            .withEndAction(() -> nativeWalletDrawerOverlay.setVisibility(View.GONE)).start();
    }


    // ══════════════════════════════════════════════════════════════
    // Wallet selection persistence across page navigations
    // ══════════════════════════════════════════════════════════════

    /**
     * Re-injects the currently selected wallet address into a WebView after page load.
     * This ensures wallet stays connected even when the user navigates to a new URL.
     */
    private void restoreSelectedWalletIntoPage(WebView wv) {
        if (wv == null || selectedWalletAddress == null || selectedWalletAddress.isEmpty()) return;
        // ── Sync selected wallet into main WebView (index.html) so _oneBrowserSelectedAddress
        // is always up-to-date for oneHandleWeb3Request signing. Without this, app backgrounding
        // or page reload clears the variable and causes "Wallet not found" on dApps like Jumper.
        WebView mv = MainActivity.getMainWebView();
        if (mv != null) {
            String safeA = selectedWalletAddress.replace("\\", "\\\\").replace("\"", "\\\"");
            String safeC = (selectedChainId != null ? selectedChainId : "0x1").replace("\\", "\\\\").replace("\"", "\\\"");
            mv.post(() -> mv.evaluateJavascript(
                "window.oneSetBrowserSelectedWallet && window.oneSetBrowserSelectedWallet(\"" + safeA + "\", \"" + safeC + "\");",
                null));
        }
        // Escape backslash first, then single-quote and double-quote
        String safeAddr  = selectedWalletAddress.replace("\\", "\\\\").replace("'", "\\'").replace("\"", "\\\"");
        String safeChain = (selectedChainId != null ? selectedChainId : "0x1").replace("\\", "\\\\").replace("'", "\\'").replace("\"", "\\\"");
        wv.evaluateJavascript(
            "(function(){" +
            "  var addr='" + safeAddr + "';" +
            "  var chain='" + safeChain + "';" +
            "  window._oneBwdSelected=addr;" +
            "  window._oneBrowserChainId=chain;" +
            // 1. Update ethereum provider state
            "  try{" +
            "    if(window.ethereum && typeof window.ethereum._updateState==='function'){" +
            "      window.ethereum._updateState([addr],chain);" +
            "    }" +
            "  }catch(_){}" +
            // 2. Re-announce EIP-6963 so wagmi/web3modal reconnects
            "  try{" +
            "    if(window.ethereum && typeof window.ethereum._oneAnnounce==='function'){" +
            "      window.ethereum._oneAnnounce();" +
            "      window.dispatchEvent(new Event('eip6963:requestProvider'));" +
            "    }" +
            "  }catch(_){}" +
            // 3. Force wagmi/RainbowKit reconnect: they watch 'accountsChanged' event
            "  try{" +
            "    if(window.ethereum && window.ethereum.emit){" +
            "      window.ethereum.emit('accountsChanged',[addr]);" +
            "      window.ethereum.emit('chainChanged',chain);" +
            "      window.ethereum.emit('connect',{chainId:chain});" +
            "    }" +
            "  }catch(_){}" +
            // 4. wagmi v2 stores connector in localStorage — patch selectedAddress so it reconnects
            "  try{" +
            "    var keys=Object.keys(localStorage);" +
            "    for(var i=0;i<keys.length;i++){" +
            "      var k=keys[i];" +
            // wagmi.store, wagmiStore, wc@2:client:...
            "      if(k.indexOf('wagmi')!==-1||k.indexOf('wc@')!==-1||k.indexOf('walletconnect')!==-1){" +
            "        try{" +
            "          var v=localStorage.getItem(k);" +
            "          if(v&&v.indexOf('disconnected')!==-1){" +
            "            var parsed=JSON.parse(v);" +
            // Remove disconnected state so wagmi auto-reconnects on next check
            "            if(parsed&&parsed.state){" +
            "              if(parsed.state.status==='disconnected') parsed.state.status='connected';" +
            "              if(parsed.state.connections&&Object.keys(parsed.state.connections).length===0) delete parsed.state.connections;" +
            "              localStorage.setItem(k,JSON.stringify(parsed));" +
            "            }" +
            "          }" +
            "        }catch(_){}" +
            "      }" +
            "    }" +
            "  }catch(_){}" +
            "})()", null);
    }

    private String lastWcUri = null;
    private long lastWcAt = 0;

    /** dApp asked to connect via WalletConnect: forward the link to the wallet UI (deduped, rate-limited). */
    private void openWalletConnectFromDapp(String uri) {
        long now = android.os.SystemClock.elapsedRealtime();
        if (uri.equals(lastWcUri) && now - lastWcAt < 5000) return; // same link fired twice
        if (now - lastWcAt < 1500) return;                          // a page must not spam the wallet
        lastWcUri = uri;
        lastWcAt = now;
        MainActivity.openWalletConnectUri(uri);
        returnToMain();
    }

    /** Return to MainActivity without destroying this activity — preserves tab WebViews */
    private void returnToMain() {
        Intent intent = new Intent(this, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        startActivity(intent);
    }


    // ── Lifecycle ────────────────────────────────────────────────
    @Override
    protected void onNewIntent(android.content.Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        sInstance = new WeakReference<>(this);
        // Handle URL open request (from MainActivity.openInAppBrowser)
        String newUrl = intent.getStringExtra(EXTRA_URL);
        if (newUrl != null && !newUrl.isEmpty() && !newUrl.equals("about:blank")) {
            intent.removeExtra(EXTRA_URL);
            openNewTab(newUrl);
        }
        // Handle tab switcher request
        if (intent.getBooleanExtra(EXTRA_SHOW_TABS, false)) {
            intent.removeExtra(EXTRA_SHOW_TABS);
            pendingShowTabs = true;
        }
    }

    // The wallet page behind the browser signs and sends the dApp's requests: it must keep running while we cover it.
    @Override protected void onStart() {
        super.onStart();
        setWalletPageAwake(true);
    }

    @Override protected void onStop() {
        setWalletPageAwake(false);
        super.onStop();
    }

    private static void setWalletPageAwake(boolean awake) {
        final WebView mv = MainActivity.getMainWebView();
        if (!(mv instanceof com.one.wallet.OneMainWebView)) return;
        ((com.one.wallet.OneMainWebView) mv).setKeepAwake(awake);
        // Back on the wallet: the page was never told it was hidden, so send the "you are back" event its refreshes use.
        if (!awake && mv.getWindowVisibility() == View.VISIBLE) {
            mv.evaluateJavascript("document.dispatchEvent(new Event('visibilitychange'));", null);
        }
    }

    @Override protected void onResume() {
        super.onResume();
        sInstance = new WeakReference<>(this);
        // Clean up pending requests whose WebView refs have been GC'd
        sPending.values().removeIf(p -> p.tab.get() == null);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && pendingShowTabs) {
            pendingShowTabs = false;
            showTabSwitcher();
        }
    }

    @Override protected void onPause() { super.onPause(); }

    @Override
    protected void onDestroy() {
        // A confirmation still open when the browser goes away is rejected (with everything waiting behind it), so the
        // dApp never waits for an answer nobody can give any more.
        if (txConfirmOverlay != null) rejectAllNativeTxConfirm(); else dismissNativeTxConfirm();
        saveTabs();
        uiHandler.removeCallbacksAndMessages(null);
        mPageSeq.clear();
        WebView _mvDestroy = MainActivity.getMainWebView();
        if (_mvDestroy != null) {
            _mvDestroy.post(() -> _mvDestroy.evaluateJavascript(
                "(function(){ if(window._w3mCurrentReq){try{window._oneFallbackOpenModal(window._w3mCurrentReq.reqId);}catch(_){}} })()", null));
        }
        for (Tab tab : tabs) {
            if (tab.webView != null) {
                tab.webView.stopLoading();
                if (tab.webView.getParent() != null)
                    webViewContainer.removeView(tab.webView);
                tab.webView.destroy();
                tab.webView = null;
            }
        }
        tabs.clear();
        // null AFTER WebViews destroyed so pending callbacks don't NPE. Only if it is still this instance: a finishing
        // activity can be destroyed after its replacement resumed, and clearing the new one made the wallet think
        // no browser was open (the confirmation then went to the wallet page behind the browser, invisible).
        if (sInstance != null && sInstance.get() == this) sInstance = null;
        super.onDestroy();
    }

    // ── Tab persistence ──────────────────────────────────────────
    private void saveTabs() {
        try {
            JSONArray arr = new JSONArray();
            JSONArray pins = new JSONArray(); // parallel to arr
            for (Tab tab : tabs) {
                String url = tab.webView != null ? tab.webView.getUrl() : tab.url;
                if (url == null || url.isEmpty()) url = tab.url;
                if (url == null || url.isEmpty() || url.equals("about:blank")) continue;
                arr.put(url);
                pins.put(tab.pinned);
            }
            getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit()
                .putString(TABS_KEY, arr.toString())
                .putString(PINNED_TABS_KEY, pins.toString())
                .putInt(ACTIVE_TAB_KEY, activeTab)
                .apply();
        } catch (Exception ignored) {}
    }

    /** Returns true if at least one tab was restored */
    private boolean restoreTabs() {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String json = prefs.getString(TABS_KEY, null);
            if (json == null) return false;
            JSONArray arr = new JSONArray(json);
            if (arr.length() == 0) return false;
            String pinsJson = prefs.getString(PINNED_TABS_KEY, null);
            JSONArray pins = pinsJson != null ? new JSONArray(pinsJson) : null;
            boolean pinsAligned = pins != null && pins.length() == arr.length();
            int savedActive = prefs.getInt(ACTIVE_TAB_KEY, 0);
            int target = Math.min(savedActive, arr.length() - 1);
            // Restore tabs without loading URLs — only load the active tab
            for (int i = 0; i < arr.length(); i++) {
                String url = arr.getString(i);
                if (url == null || url.isEmpty()) continue;
                Tab tab = new Tab();
                tab.url = url;
                tab.title = extractDomain(url);
                tab.pinned = pinsAligned && pins.optBoolean(i, false);
                tab.webView = createWebView();
                webViewContainer.addView(tab.webView);
                tab.webView.setVisibility(View.GONE);
                tabs.add(tab);
            }
            updateTabCount();
            // Use switchToTab so lazy-load triggers correctly for the active tab
            if (target >= 0 && target < tabs.size()) {
                tabs.get(target).loaded = false; // ensure lazy-load fires in switchToTab
                // Opened only to look at the tabs (Profile page tab button): do not load any page until one is opened.
                suppressLazyLoad = getIntent().getBooleanExtra(EXTRA_SHOW_TABS, false);
                try { switchToTab(target); } finally { suppressLazyLoad = false; }
            }
            return !tabs.isEmpty();
        } catch (Exception e) {
            return false;
        }
    }

    @Override
    public void onBackPressed() {
        if (txConfirmOverlay != null) { closeTxConfirmByUser(); return; }
        if (isBrowserMenuShowing()) { hideBrowserMenuSheet(); return; }
        if (findBar != null && findBar.getVisibility() == View.VISIBLE) { closeFindBar(); return; }
        if (nativeChainPickerOverlay != null && nativeChainPickerOverlay.getVisibility() == View.VISIBLE) { hideNativeChainPicker(); return; }
        if (nativeWalletDrawerOverlay != null && nativeWalletDrawerOverlay.getVisibility() == View.VISIBLE) { hideNativeWalletDrawer(); return; }
        if (historyOverlay.getVisibility() == View.VISIBLE) { hideHistoryPanel(); return; }
        if (tabSwitcherOverlay.getVisibility() == View.VISIBLE) { hideTabSwitcher(); ensureActiveTabLoaded(); return; }
        if (searchOverlay.getVisibility() == View.VISIBLE) { closeSearchOverlay(); return; }
        WebView wv = activeWebView();
        if (wv != null && wv.canGoBack()) wv.goBack();
        else if (closeTabBackToOpener()) { /* back to the page that opened this tab */ }
        else returnToMain(); // no more history → return to MainActivity without destroying
    }

    // ── Helpers ──────────────────────────────────────────────────
    private void updateNavButtons() {
        WebView wv = activeWebView();
        btnBack.setAlpha((wv != null && wv.canGoBack()) || activeTabHasOpener() ? 1.0f : 0.3f);
        if (btnForward != null) btnForward.setAlpha(wv != null && wv.canGoForward() ? 1.0f : 0.3f);
    }

    private void updateLock(String url) {
        ivLock.setVisibility((url != null && url.startsWith("https://")) ? View.VISIBLE : View.GONE);
    }

    private String extractDomain(String url) {
        if (url == null || url.equals("about:blank")) return "New Tab";
        try { Uri uri = Uri.parse(url); String host = uri.getHost(); return host != null ? host : url; }
        catch (Exception e) { return url; }
    }

    private void showKeyboard(View view) {
        InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
        if (imm != null) imm.showSoftInput(view, InputMethodManager.SHOW_IMPLICIT);
    }

    private void hideKeyboard() {
        InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
        if (imm == null) return;
        // Use etSearch window token as fallback — covers cases where focus
        // is already cleared (e.g. overlay set to GONE before dismiss call)
        android.view.View focused = getCurrentFocus();
        android.os.IBinder token = focused != null
            ? focused.getWindowToken()
            : (etSearch != null ? etSearch.getWindowToken() : null);
        if (token != null) imm.hideSoftInputFromWindow(token, 0);
        // Also force-clear focus from etSearch so keyboard doesn't linger
        if (etSearch != null) etSearch.clearFocus();
    }

    // ══════════════════════════════════════════════════════════════
    // Native Chain Picker Adapter
    // ══════════════════════════════════════════════════════════════
    private class NativeChainAdapter extends RecyclerView.Adapter<NativeChainAdapter.VH> {
        private java.util.List<java.util.Map<String,String>> data = new java.util.ArrayList<>();

        void setData(java.util.List<java.util.Map<String,String>> list) {
            data = list;
            notifyDataSetChanged();
        }

        class VH extends RecyclerView.ViewHolder {
            android.widget.ImageView ivLogo;
            TextView tvName, tvSub, tvCheck;
            android.view.View itemRoot;
            VH(android.view.View v) {
                super(v);
                ivLogo   = v.findViewById(android.R.id.icon);
                tvName   = v.findViewById(android.R.id.text1);
                tvSub    = v.findViewById(android.R.id.text2);
                tvCheck  = v.findViewById(android.R.id.button1);
                itemRoot = v;
            }
        }

        @Override
        public VH onCreateViewHolder(ViewGroup parent, int viewType) {
            // Build row programmatically
            android.widget.LinearLayout row = new android.widget.LinearLayout(parent.getContext());
            row.setOrientation(android.widget.LinearLayout.HORIZONTAL);
            row.setPadding(28, 22, 28, 22);
            row.setGravity(android.view.Gravity.CENTER_VERTICAL);
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.LOLLIPOP) {
                row.setBackground(new android.graphics.drawable.RippleDrawable(
                    android.content.res.ColorStateList.valueOf(0x336366F1), null, null));
            }
            row.setLayoutParams(new RecyclerView.LayoutParams(RecyclerView.LayoutParams.MATCH_PARENT, RecyclerView.LayoutParams.WRAP_CONTENT));

            // Logo container
            android.widget.FrameLayout logoFrame = new android.widget.FrameLayout(parent.getContext());
            int sz = dp(40);
            android.widget.LinearLayout.LayoutParams lfp = new android.widget.LinearLayout.LayoutParams(sz, sz);
            lfp.setMarginEnd(dp(12));
            logoFrame.setLayoutParams(lfp);
            android.widget.ImageView logo = new android.widget.ImageView(parent.getContext());
            logo.setId(android.R.id.icon);
            logo.setScaleType(android.widget.ImageView.ScaleType.CENTER_CROP);
            android.widget.FrameLayout.LayoutParams logolp = new android.widget.FrameLayout.LayoutParams(sz, sz);
            logoFrame.addView(logo, logolp);
            row.addView(logoFrame);

            // Text block
            android.widget.LinearLayout textBlock = new android.widget.LinearLayout(parent.getContext());
            textBlock.setOrientation(android.widget.LinearLayout.VERTICAL);
            android.widget.LinearLayout.LayoutParams tbp = new android.widget.LinearLayout.LayoutParams(0, android.widget.LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
            textBlock.setLayoutParams(tbp);
            TextView name = new TextView(parent.getContext());
            name.setId(android.R.id.text1);
            name.setTextColor(0xFFE5E7EB);
            name.setTextSize(13f);
            name.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
            name.setMaxLines(1);
            name.setEllipsize(android.text.TextUtils.TruncateAt.END);
            TextView sub = new TextView(parent.getContext());
            sub.setId(android.R.id.text2);
            sub.setTextColor(0xFF6B7280);
            sub.setTextSize(10f);
            sub.setTypeface(android.graphics.Typeface.MONOSPACE);
            textBlock.addView(name);
            textBlock.addView(sub);
            row.addView(textBlock);

            // Checkmark
            TextView check = new TextView(parent.getContext());
            check.setId(android.R.id.button1);
            check.setText("✓");
            check.setTextColor(0xFF6366F1);
            check.setTextSize(18f);
            check.setPadding(dp(8), 0, 0, 0);
            row.addView(check);

            return new VH(row);
        }

        @Override
        public void onBindViewHolder(VH holder, int pos) {
            java.util.Map<String,String> m = data.get(pos);
            String name = m.containsKey("name") ? m.get("name") : "";
            String cid  = m.containsKey("chainId") ? m.get("chainId") : "";
            String hex  = m.containsKey("hex") ? m.get("hex") : "";
            String logo = m.containsKey("logoURI") ? m.get("logoURI") : "";
            final String fam = m.containsKey("family") && m.get("family") != null ? m.get("family") : "";
            boolean sel = fam.isEmpty()
                ? ("1".equals(m.get("selected") != null ? m.get("selected") : "") || (!solFamily && hex.equalsIgnoreCase(selectedChainId)))
                : solFamily;

            holder.tvName.setText(name);
            holder.tvSub.setText(fam.isEmpty() ? "Chain ID " + cid : ("svm".equals(fam) ? "Solana" : fam));
            holder.tvCheck.setVisibility(sel ? View.VISIBLE : View.GONE);

            // Set background tint based on selection
            holder.itemRoot.setAlpha(1f);

            // Load logo with tag-check to prevent wrong logo on recycled rows
            if (!logo.isEmpty()) {
                final String logoUrl = logo;
                final android.widget.ImageView iv = holder.ivLogo;
                iv.setTag(logoUrl); // mark expected URL before async load
                iv.setImageDrawable(null);
                new Thread(() -> {
                    try {
                        java.net.HttpURLConnection conn2 = (java.net.HttpURLConnection) new java.net.URL(logoUrl).openConnection();
                        conn2.setConnectTimeout(4000);
                        conn2.setReadTimeout(4000);
                        conn2.connect();
                        android.graphics.Bitmap bmpLoaded = null;
                        try {
                            bmpLoaded = android.graphics.BitmapFactory.decodeStream(conn2.getInputStream());
                        } finally {
                            conn2.disconnect();
                        }
                        final android.graphics.Bitmap bmp = bmpLoaded;
                        if (bmp != null) runOnUiThread(() -> {
                            // Only apply if this ImageView still expects this URL
                            if (logoUrl.equals(iv.getTag())) {
                                iv.setImageBitmap(bmp);
                                iv.setClipToOutline(true);
                            }
                        });
                    } catch (Exception ignored) {}
                }).start();
            } else {
                holder.ivLogo.setImageDrawable(null);
            }

            holder.itemRoot.setOnClickListener(v -> {
                hideNativeChainPicker();
                // A family chain (Solana) switches the family only; the EVM chain below is left exactly as it was
                if (!fam.isEmpty()) { if ("svm".equals(fam)) setSolFamily(true, name, logo); return; }
                if (solFamily) setSolFamily(false, null, null);
                // Notify Java bridge
                String h = hex;
                String n = name;
                String l = logo;
                saveSelectedChain(h, n, l);
                updateChainButton();
                WebView dApp = activeWebView();
                if (dApp != null) {
                    String safeId = h.replace("\"","\\\"");
                    String accts  = selectedWalletAddress != null
                        ? "[\"" + selectedWalletAddress.replace("\"","\\\"") + "\"]" : "[]";
                    dApp.post(() -> {
                        dApp.evaluateJavascript("window._oneBrowserChainId = \"" + safeId + "\";", null);
                        dApp.evaluateJavascript("window.ethereum && window.ethereum._updateState(" + accts + ", \"" + safeId + "\");", null);
                    });
                }
                // Also notify main wallet WebView so oneBrowserChainId stays in sync
                WebView mv2 = MainActivity.getMainWebView();
                if (mv2 != null) {
                    String safeId2   = h.replace("\\","\\\\").replace("\"","\\\"");
                    String safeAddr2 = selectedWalletAddress != null
                        ? selectedWalletAddress.replace("\\","\\\\").replace("\"","\\\"") : "";
                    final boolean hasWallet2 = !safeAddr2.isEmpty();
                    final String _si2 = safeId2;
                    final String _sa2 = safeAddr2;
                    mv2.post(() -> mv2.evaluateJavascript(
                        "(function(){" +
                        // Only sync wallet if one is selected
                        (hasWallet2 ? "try{if(window.oneSetBrowserSelectedWallet)window.oneSetBrowserSelectedWallet(\"" + _sa2 + "\",\"" + _si2 + "\");}catch(_){}" : "") +
                        // Always fire web3UpdateAccount so dApp gets chainChanged
                        "try{OneAndroid.web3UpdateAccount(" + (hasWallet2 ? "JSON.stringify([\"" + _sa2 + "\"])" : "JSON.stringify([])") + ",\"" + _si2 + "\");}catch(_){}" +
                        "})()", null));
                }
            });
        }

        @Override public int getItemCount() { return data.size(); }

        private int dp(int dp) {
            return Math.round(dp * getResources().getDisplayMetrics().density);
        }
    }

    // ══════════════════════════════════════════════════════════════
    // Native Wallet Group Adapter  (UI mirrors the Home wallet drawer: wallet-drawer-ui.js / .wdu-*)
    // ══════════════════════════════════════════════════════════════

    /** Home drawer width: min(300dp, 85% of screen). */
    private int nativeWalletDrawerWidth() {
        float d = getResources().getDisplayMetrics().density;
        int screen = getResources().getDisplayMetrics().widthPixels;
        return Math.round(Math.min(300f * d, screen * 0.85f));
    }

    // Group colours = WG_COLORS in the Home UI: { tinted bg, border, accent }
    private static final int[][] WD_PALETTE = {
        { 0x2E6366F1, 0x596366F1, 0xFF818CF8 },
        { 0x2606B6D4, 0x5206B6D4, 0xFF22D3EE },
        { 0x2410B981, 0x4D10B981, 0xFF34D399 },
        { 0x21F59E0B, 0x4DF59E0B, 0xFFFBBF24 },
        { 0x21F43F5E, 0x4DF43F5E, 0xFFFB7185 },
        { 0x24A855F7, 0x4DA855F7, 0xFFC084FC },
    };
    private static final int WD_RAISED = 0xFF141423;
    private static final int WD_GLASS = 0x0AFFFFFF;
    private static final int WD_BORDER = 0x0FFFFFFF;
    private static final int WD_TEXT = 0xFFF1F1F8;
    private static final int WD_TEXT2 = 0xFF8B8BA7;
    private static final int WD_MUTED = 0xFF4A4A65;

    private int wdDp(float d) { return Math.round(d * getResources().getDisplayMetrics().density); }

    private android.graphics.drawable.GradientDrawable wdShape(int fill, int stroke, float strokeDp, float radiusDp, boolean oval) {
        android.graphics.drawable.GradientDrawable g = new android.graphics.drawable.GradientDrawable();
        g.setShape(oval ? android.graphics.drawable.GradientDrawable.OVAL : android.graphics.drawable.GradientDrawable.RECTANGLE);
        if (!oval) g.setCornerRadius(wdDp(radiusDp));
        g.setColor(fill);
        if (strokeDp > 0) g.setStroke(Math.max(1, wdDp(strokeDp)), stroke);
        return g;
    }

    private android.graphics.drawable.Drawable wdRipple(android.graphics.drawable.Drawable content, float radiusDp) {
        return new android.graphics.drawable.RippleDrawable(
            android.content.res.ColorStateList.valueOf(0x22FFFFFF), content,
            wdShape(0xFFFFFFFF, 0, 0, radiusDp, false));
    }

    private android.widget.ImageView wdIcon(android.content.Context ctx, int res, int sizeDp, int tint) {
        android.widget.ImageView iv = new android.widget.ImageView(ctx);
        iv.setImageResource(res);
        iv.setColorFilter(tint);
        iv.setLayoutParams(new android.widget.LinearLayout.LayoutParams(wdDp(sizeDp), wdDp(sizeDp)));
        return iv;
    }

    private class NativeWalletGroupAdapter extends RecyclerView.Adapter<NativeWalletGroupAdapter.VH> {
        // Track expanded state per group ID (string) — NOT position, which shifts on rebind
        private final java.util.Set<String> expandedGroupIds = new java.util.HashSet<>();

        class VH extends RecyclerView.ViewHolder {
            android.widget.LinearLayout header;
            android.widget.LinearLayout avatar;
            TextView tvGroupName, tvGroupCount, tvGroupValue;
            android.widget.FrameLayout chevronWrap;
            android.widget.ImageView chevron;
            android.widget.LinearLayout keysWrap;
            android.view.View keysLine;
            LockableScrollView scrollContainer;
            android.widget.LinearLayout walletContainer;
            VH(android.view.View v) {
                super(v);
                header          = v.findViewById(android.R.id.content);
                avatar          = v.findViewById(android.R.id.icon);
                tvGroupName     = v.findViewById(android.R.id.text1);
                tvGroupCount    = v.findViewById(android.R.id.text2);
                tvGroupValue    = v.findViewById(android.R.id.title);
                chevronWrap     = v.findViewById(android.R.id.icon2);
                chevron         = v.findViewById(android.R.id.icon1);
                keysWrap        = v.findViewById(android.R.id.custom);
                keysLine        = v.findViewById(android.R.id.hint);
                scrollContainer = (LockableScrollView) v.findViewWithTag("wallet_scroll");
                walletContainer = v.findViewById(android.R.id.list);
            }
        }

        @Override
        public VH onCreateViewHolder(ViewGroup parent, int viewType) {
            android.content.Context ctx = parent.getContext();
            android.widget.LinearLayout root = new android.widget.LinearLayout(ctx);
            root.setOrientation(android.widget.LinearLayout.VERTICAL);
            root.setPadding(0, 0, 0, wdDp(8));
            root.setLayoutParams(new RecyclerView.LayoutParams(RecyclerView.LayoutParams.MATCH_PARENT, RecyclerView.LayoutParams.WRAP_CONTENT));

            // Group header pill: round wallet avatar · name + sub · round chevron
            android.widget.LinearLayout header = new android.widget.LinearLayout(ctx);
            header.setId(android.R.id.content);
            header.setOrientation(android.widget.LinearLayout.HORIZONTAL);
            header.setGravity(android.view.Gravity.CENTER_VERTICAL);
            header.setPadding(wdDp(8), 0, wdDp(8), 0);
            header.setClickable(true);
            header.setFocusable(true);
            header.setLayoutParams(new android.widget.LinearLayout.LayoutParams(
                android.widget.LinearLayout.LayoutParams.MATCH_PARENT, wdDp(46)));

            android.widget.LinearLayout avatar = new android.widget.LinearLayout(ctx);
            avatar.setId(android.R.id.icon);
            avatar.setGravity(android.view.Gravity.CENTER);
            avatar.setBackground(wdShape(WD_RAISED, 0, 0, 0, true));
            android.widget.LinearLayout.LayoutParams avlp = new android.widget.LinearLayout.LayoutParams(wdDp(30), wdDp(30));
            avlp.setMarginEnd(wdDp(10));
            avatar.setLayoutParams(avlp);
            avatar.addView(wdIcon(ctx, R.drawable.ic_wd_wallet, 17, 0xFFFFFFFF));
            header.addView(avatar);

            android.widget.LinearLayout textCol = new android.widget.LinearLayout(ctx);
            textCol.setOrientation(android.widget.LinearLayout.VERTICAL);
            textCol.setLayoutParams(new android.widget.LinearLayout.LayoutParams(0, android.widget.LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
            TextView gName = new TextView(ctx);
            gName.setId(android.R.id.text1);
            gName.setTextColor(WD_TEXT);
            gName.setTextSize(13f);
            gName.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
            gName.setSingleLine(true);
            gName.setEllipsize(android.text.TextUtils.TruncateAt.END);
            TextView gCount = new TextView(ctx);
            gCount.setId(android.R.id.text2);
            gCount.setTextColor(WD_TEXT2);
            gCount.setTextSize(11f);
            gCount.setSingleLine(true);
            gCount.setEllipsize(android.text.TextUtils.TruncateAt.END);
            textCol.addView(gName);
            textCol.addView(gCount);
            header.addView(textCol);

            // USD value of the whole group (right side, before the arrow); key and colour are set when bound
            TextView gVal = newNativeValueView(ctx, "", WD_TEXT, 12f, true, 0.44f, 8);
            gVal.setId(android.R.id.title);
            gVal.setVisibility(android.view.View.GONE);
            header.addView(gVal);

            android.widget.FrameLayout chevWrap = new android.widget.FrameLayout(ctx);
            chevWrap.setId(android.R.id.icon2);
            chevWrap.setBackground(wdShape(WD_RAISED, 0, 0, 0, true));
            android.widget.LinearLayout.LayoutParams cwlp = new android.widget.LinearLayout.LayoutParams(wdDp(26), wdDp(26));
            cwlp.setMarginStart(wdDp(8));
            chevWrap.setLayoutParams(cwlp);
            android.widget.ImageView chev = new android.widget.ImageView(ctx);
            chev.setId(android.R.id.icon1);
            chev.setImageResource(R.drawable.ic_wd_chevron);
            chev.setColorFilter(WD_TEXT2);
            chev.setLayoutParams(new android.widget.FrameLayout.LayoutParams(wdDp(18), wdDp(18), android.view.Gravity.CENTER));
            chevWrap.addView(chev);
            header.addView(chevWrap);
            root.addView(header);

            // Wallet cards: pushed 20% in from the left, joined to the group by a thin line
            android.widget.LinearLayout keysWrap = new android.widget.LinearLayout(ctx);
            keysWrap.setId(android.R.id.custom);
            keysWrap.setOrientation(android.widget.LinearLayout.HORIZONTAL);
            keysWrap.setVisibility(android.view.View.GONE);
            android.widget.LinearLayout.LayoutParams kwlp = new android.widget.LinearLayout.LayoutParams(
                android.widget.LinearLayout.LayoutParams.MATCH_PARENT, android.widget.LinearLayout.LayoutParams.WRAP_CONTENT);
            int listW = nativeWalletDrawerWidth() - wdDp(32);
            kwlp.setMarginStart(Math.round(listW * 0.20f));
            kwlp.topMargin = wdDp(6);
            keysWrap.setLayoutParams(kwlp);

            android.view.View line = new android.view.View(ctx);
            line.setId(android.R.id.hint);
            line.setLayoutParams(new android.widget.LinearLayout.LayoutParams(Math.max(1, wdDp(1.5f)), android.widget.LinearLayout.LayoutParams.MATCH_PARENT));
            keysWrap.addView(line);

            // LockableScrollView locks parent scroll on touch; capped to 44% of screen height like the Home list
            LockableScrollView scrollView = new LockableScrollView(ctx);
            scrollView.setTag("wallet_scroll");
            scrollView.setFillViewport(true);
            scrollView.setVerticalScrollBarEnabled(false);
            scrollView.setOverScrollMode(android.view.View.OVER_SCROLL_NEVER);
            scrollView.setMaxHeightPx((int) (getResources().getDisplayMetrics().heightPixels * 0.44f));
            scrollView.setPadding(wdDp(10), 0, 0, 0);
            scrollView.setLayoutParams(new android.widget.LinearLayout.LayoutParams(
                0, android.widget.LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

            android.widget.LinearLayout walletBox = new android.widget.LinearLayout(ctx);
            walletBox.setId(android.R.id.list);
            walletBox.setOrientation(android.widget.LinearLayout.VERTICAL);
            walletBox.setLayoutParams(new android.widget.FrameLayout.LayoutParams(
                android.widget.FrameLayout.LayoutParams.MATCH_PARENT, android.widget.FrameLayout.LayoutParams.WRAP_CONTENT));
            scrollView.addView(walletBox);
            keysWrap.addView(scrollView);
            root.addView(keysWrap);

            return new VH(root);
        }

        @Override
        public void onBindViewHolder(VH holder, int pos) {
            int[] clr = WD_PALETTE[pos % WD_PALETTE.length];
            holder.walletContainer.removeAllViews();

            String groupId = "pos_" + pos; // fallback key
            try {
                org.json.JSONObject g = nativeWalletGroupsData.getJSONObject(pos);
                // Use stable group ID (from JS) if available, otherwise fall back to name or position
                String gId = g.optString("id", "");
                if (!gId.isEmpty()) groupId = "id_" + gId;
                else {
                    String gname2 = g.optString("name", "");
                    groupId = gname2.isEmpty() ? ("pos_" + pos) : ("name_" + gname2);
                }
            } catch (Exception ignored) {}

            final String stableGroupId = groupId;
            boolean expanded = expandedGroupIds.contains(stableGroupId);
            boolean hasSel = false;
            int wcount = 0;

            try {
                org.json.JSONObject g = nativeWalletGroupsData.getJSONObject(pos);
                String gname = g.optString("name", "Group " + (pos+1));
                org.json.JSONArray wallets = g.optJSONArray("wallets");
                wcount = wallets != null ? wallets.length() : 0;
                holder.tvGroupName.setText(gname);
                String rawGid = g.optString("id", "pos_" + pos);
                Object[] gv0 = (Object[]) holder.tvGroupValue.getTag();   // keep its key so a recycled cell can be unregistered
                holder.tvGroupValue.setTag(new Object[]{gv0 != null ? gv0[0] : "", clr[2]});
                bindNativeValue(holder.tvGroupValue, "g:" + rawGid, g.optJSONArray("value"));

                // Build wallet rows
                if (wallets != null) {
                    for (int i = 0; i < wallets.length(); i++) {
                        try {
                            org.json.JSONObject w = wallets.getJSONObject(i);
                            String addr  = w.optString("address", "");
                            String label = w.optString("label", "Wallet " + (i + 1));
                            if (drawerIsSelected(addr)) hasSel = true;
                            holder.walletContainer.addView(buildWalletRow(holder.walletContainer.getContext(), addr, label, clr,
                                "w:" + rawGid + ":" + addr.toLowerCase(), w.optJSONArray("value")));
                        } catch (Exception ignored) {}
                    }
                }
            } catch (Exception ignored) {}

            // Group header look (tinted pill; accent border + sub text when it holds the active wallet)
            holder.tvGroupCount.setText(wcount + (wcount == 1 ? " wallet" : " wallets") + (hasSel ? " \u00b7 active" : ""));
            holder.tvGroupCount.setTextColor(hasSel ? clr[2] : WD_TEXT2);
            holder.header.setBackground(wdRipple(wdShape(clr[0], hasSel ? clr[2] : clr[1], 1f, 14, false), 14));
            ((android.widget.ImageView) holder.avatar.getChildAt(0)).setColorFilter(clr[2]);

            // Apply expand/collapse state
            holder.keysLine.setBackgroundColor(clr[1]);
            holder.keysWrap.setVisibility(expanded ? android.view.View.VISIBLE : android.view.View.GONE);
            holder.chevron.setRotation(expanded ? 180f : 0f);

            // Toggle on header tap — use stable group ID so position shifts don't break state
            holder.header.setOnClickListener(v -> {
                if (expandedGroupIds.contains(stableGroupId)) {
                    expandedGroupIds.remove(stableGroupId);
                } else {
                    expandedGroupIds.add(stableGroupId);
                }
                int p = holder.getAdapterPosition();
                if (p != RecyclerView.NO_POSITION) notifyItemChanged(p);
            });
        }

        @Override public int getItemCount() {
            return nativeWalletGroupsData.length();
        }
    }

    // ── Builds a single wallet row view (used by NativeWalletGroupAdapter LinearLayout) ───────────────
    private android.view.View buildWalletRow(android.content.Context ctx, String addr, String label, int[] clr,
                                             String valueKey, org.json.JSONArray valueInit) {
        boolean isSel = drawerIsSelected(addr);
        android.widget.LinearLayout row = new android.widget.LinearLayout(ctx);
        row.setOrientation(android.widget.LinearLayout.HORIZONTAL);
        row.setGravity(android.view.Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(wdDp(40));
        row.setPadding(wdDp(10), wdDp(4), wdDp(8), wdDp(4));
        android.widget.LinearLayout.LayoutParams rlp = new android.widget.LinearLayout.LayoutParams(
            android.widget.LinearLayout.LayoutParams.MATCH_PARENT, android.widget.LinearLayout.LayoutParams.WRAP_CONTENT);
        rlp.bottomMargin = wdDp(4);
        row.setLayoutParams(rlp);
        row.setBackground(wdRipple(wdShape(isSel ? clr[0] : WD_GLASS, isSel ? clr[2] : WD_BORDER, 1f, 10, false), 10));

        // key icon
        android.widget.ImageView key = wdIcon(ctx, R.drawable.ic_wd_key, 15, isSel ? clr[2] : WD_MUTED);
        ((android.widget.LinearLayout.LayoutParams) key.getLayoutParams()).setMarginEnd(wdDp(8));
        row.addView(key);

        // Text block: title + mono address
        android.widget.LinearLayout tb = new android.widget.LinearLayout(ctx);
        tb.setOrientation(android.widget.LinearLayout.VERTICAL);
        tb.setLayoutParams(new android.widget.LinearLayout.LayoutParams(0, android.widget.LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        TextView tvLabel = new TextView(ctx);
        tvLabel.setText(label);
        tvLabel.setTextSize(12f);
        tvLabel.setTypeface(android.graphics.Typeface.create("sans-serif-medium", android.graphics.Typeface.NORMAL));
        tvLabel.setTextColor(WD_TEXT);
        tvLabel.setSingleLine(true);
        tvLabel.setEllipsize(android.text.TextUtils.TruncateAt.END);
        String shortAddr = addr.length() > 14 ? addr.substring(0,8) + "\u2026" + addr.substring(addr.length()-6) : addr;
        TextView tvAddr = new TextView(ctx);
        tvAddr.setText(shortAddr + (isSel ? " \u00b7 connected" : ""));
        tvAddr.setTextSize(10.5f);
        tvAddr.setTypeface(android.graphics.Typeface.MONOSPACE);
        tvAddr.setTextColor(WD_MUTED);
        tvAddr.setSingleLine(true);
        tvAddr.setEllipsize(android.text.TextUtils.TruncateAt.END);
        tb.addView(tvLabel);
        tb.addView(tvAddr);
        row.addView(tb);

        // USD value of this wallet (before the radio)
        TextView tvVal = newNativeValueView(ctx, "", WD_TEXT, 11f, true, 0.40f, 8);
        tvVal.setTag(new Object[]{"", WD_TEXT});
        bindNativeValue(tvVal, valueKey, valueInit);
        row.addView(tvVal);

        // radio (single select)
        android.widget.FrameLayout radio = new android.widget.FrameLayout(ctx);
        radio.setBackground(isSel ? wdShape(0x00000000, clr[2], 1.5f, 0, true) : wdShape(WD_RAISED, WD_BORDER, 1.5f, 0, true));
        android.widget.LinearLayout.LayoutParams rdlp = new android.widget.LinearLayout.LayoutParams(wdDp(18), wdDp(18));
        rdlp.setMarginStart(wdDp(8));
        radio.setLayoutParams(rdlp);
        if (isSel) {
            android.view.View dot = new android.view.View(ctx);
            dot.setBackground(wdShape(clr[2], 0, 0, 0, true));
            dot.setLayoutParams(new android.widget.FrameLayout.LayoutParams(wdDp(8), wdDp(8), android.view.Gravity.CENTER));
            radio.addView(dot);
        }
        row.addView(radio);

        // Hold the row for 1 second to copy its full address (the tap that ends the hold is ignored)
        final boolean[] holdDone = {false};
        final float[] holdDown = {0f, 0f};
        final android.os.Handler holdHandler = new android.os.Handler(android.os.Looper.getMainLooper());
        final Runnable holdRun = () -> {
            holdDone[0] = true;
            row.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS);
            copyWalletAddress(addr, label);
        };
        final int holdSlop = android.view.ViewConfiguration.get(ctx).getScaledTouchSlop();
        row.setOnTouchListener((v, ev) -> {
            switch (ev.getActionMasked()) {
                case android.view.MotionEvent.ACTION_DOWN:
                    holdDone[0] = false;
                    holdDown[0] = ev.getRawX();
                    holdDown[1] = ev.getRawY();
                    holdHandler.postDelayed(holdRun, 1000);
                    break;
                case android.view.MotionEvent.ACTION_MOVE:
                    if (Math.abs(ev.getRawX() - holdDown[0]) > holdSlop
                            || Math.abs(ev.getRawY() - holdDown[1]) > holdSlop) {
                        holdHandler.removeCallbacks(holdRun);
                    }
                    break;
                case android.view.MotionEvent.ACTION_UP:
                case android.view.MotionEvent.ACTION_CANCEL:
                    holdHandler.removeCallbacks(holdRun);
                    break;
                default:
                    break;
            }
            return false; // keep normal tap + ripple behaviour
        });

        row.setClickable(true);
        row.setFocusable(true);
        row.setOnClickListener(v -> {
            if (holdDone[0]) { holdDone[0] = false; return; } // finished a hold: address already copied
            boolean currentlySelected = drawerIsSelected(addr);
            if (walletDrawerSvm) { onSolWalletRowTap(addr, currentlySelected); return; }
            if (currentlySelected) {
                performWalletDeselect();
            } else {
                // Select this wallet
                saveSelectedWallet(addr);
                hideNativeWalletDrawer();
                WebView dApp = activeWebView();
                String chain = selectedChainId != null ? selectedChainId : "0x1";
                // FIX: escape both double-quote AND single-quote for JS string safety
                String safeAddrDQ  = addr.replace("\\","\\\\").replace("\"","\\\"");
                String safeAddrSQ  = addr.replace("\\","\\\\").replace("'","\\'");
                String safeChainDQ = chain.replace("\\","\\\\").replace("\"","\\\"");
                String safeChainSQ = chain.replace("\\","\\\\").replace("'","\\'");
                if (dApp != null) {
                    dApp.post(() -> {
                        // Use double-quoted strings so single-quotes in address (none expected, but safe)
                        dApp.evaluateJavascript(
                            "window._oneBwdSelected=\"" + safeAddrDQ + "\";", null);
                        dApp.evaluateJavascript(
                            "window.ethereum&&window.ethereum._updateState([\"" + safeAddrDQ + "\"],\"" + safeChainDQ + "\");", null);
                        // Resolve any dApp-side pending promises for eth_requestAccounts
                        dApp.evaluateJavascript(
                            "(function(){var p=window._oneW3Pending||{};Object.keys(p).forEach(function(id){if(!p[id]||p[id].method!=='eth_requestAccounts')return;try{p[id].resolve([\"" + safeAddrDQ + "\"]);}catch(_){}delete p[id];});})()", null);
                    });
                }
                WebView mv = MainActivity.getMainWebView();
                if (mv != null) {
                    final String _sa = safeAddrDQ;
                    final String _sc = safeChainDQ;
                    mv.post(() -> mv.evaluateJavascript(
                        "(function(){" +
                        // Resolve pending eth_requestAccounts so dApp wallet connect completes
                        "if(window._onePendingBrowserReqId){" +
                        "  try{OneAndroid.web3Resolve(window._onePendingBrowserReqId,JSON.stringify([\"" + _sa + "\"]));}catch(_){}" +
                        "  window._onePendingBrowserReqId=null;" +
                        "}" +
                        // Pass chainId so _oneBrowserChainId is correctly set
                        "window.oneSetBrowserSelectedWallet&&window.oneSetBrowserSelectedWallet(\"" + _sa + "\",\"" + _sc + "\");" +
                        // Update account state in dApp provider
                        "try{OneAndroid.web3UpdateAccount(JSON.stringify([\"" + _sa + "\"]),\"" + _sc + "\");}catch(_){}" +
                        "})()", null));
                }
                nativeWalletGroupAdapter.notifyDataSetChanged();
            }
        });
        return row;
    }

    /** Copies a wallet's full address to the clipboard (long-press on a wallet row). */
    private void copyWalletAddress(String addr, String label) {
        try {
            android.content.ClipboardManager cm =
                (android.content.ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            if (cm == null) return;
            cm.setPrimaryClip(android.content.ClipData.newPlainText("Wallet address", addr));
            Toast.makeText(this, (label == null || label.isEmpty() ? "Address" : label) + " copied", Toast.LENGTH_SHORT).show();
        } catch (Exception ignored) {}
    }

    /** Clears the selected wallet and notifies both WebViews. Called only when no web3 modal is pending. */
    private void performWalletDeselect() {
        selectedWalletAddress = null;
        android.content.SharedPreferences.Editor ed = getSharedPreferences(PREFS_NAME, android.content.Context.MODE_PRIVATE).edit();
        ed.remove(KEY_SELECTED_WALLET).apply();
        hideNativeWalletDrawer();
        WebView dApp = activeWebView();
        if (dApp != null) {
            dApp.post(() -> {
                dApp.evaluateJavascript("window._oneBwdSelected=null;", null);
                dApp.evaluateJavascript("window.ethereum&&window.ethereum._updateState([],null);", null);
            });
        }
        WebView mv = MainActivity.getMainWebView();
        if (mv != null) {
            mv.post(() -> mv.evaluateJavascript(
                "(function(){" +
                "window.oneSetBrowserSelectedWallet&&window.oneSetBrowserSelectedWallet(null,null);" +
                "try{OneAndroid.web3UpdateAccount(JSON.stringify([]),null);}catch(_){}" +
                "})()", null));
        }
        if (nativeWalletGroupAdapter != null) nativeWalletGroupAdapter.notifyDataSetChanged();
    }

    // ── LockableScrollView: consumes all touch so parent RV never steals scroll ──────────────────────
    private static class LockableScrollView extends android.widget.ScrollView {
        private float startY;

        private int maxHeightPx = 0;

        LockableScrollView(android.content.Context ctx) {
            super(ctx);
        }

        void setMaxHeightPx(int px) { maxHeightPx = px; }

        @Override
        protected void onMeasure(int widthSpec, int heightSpec) {
            if (maxHeightPx > 0) {
                heightSpec = android.view.View.MeasureSpec.makeMeasureSpec(maxHeightPx, android.view.View.MeasureSpec.AT_MOST);
            }
            super.onMeasure(widthSpec, heightSpec);
        }

        @Override
        public boolean onInterceptTouchEvent(android.view.MotionEvent ev) {
            if (ev.getActionMasked() == android.view.MotionEvent.ACTION_DOWN) {
                startY = ev.getY();
            }
            return super.onInterceptTouchEvent(ev);
        }

        @Override
        public boolean onTouchEvent(android.view.MotionEvent ev) {
            switch (ev.getActionMasked()) {
                case android.view.MotionEvent.ACTION_DOWN:
                    startY = ev.getY();
                    getParent().requestDisallowInterceptTouchEvent(true);
                    break;
                case android.view.MotionEvent.ACTION_MOVE:
                    float dy = Math.abs(ev.getY() - startY);
                    if (dy > 0) getParent().requestDisallowInterceptTouchEvent(true);
                    break;
                case android.view.MotionEvent.ACTION_UP:
                case android.view.MotionEvent.ACTION_CANCEL:
                    getParent().requestDisallowInterceptTouchEvent(false);
                    break;
            }
            return super.onTouchEvent(ev);
        }

        // Always consume touch so parent RV cannot steal it
        @Override
        public boolean dispatchTouchEvent(android.view.MotionEvent ev) {
            getParent().requestDisallowInterceptTouchEvent(true);
            return super.dispatchTouchEvent(ev);
        }
    }
}







