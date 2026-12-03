# In-app browser DevTools

`eruda.js` is Eruda v3.4.3 (https://github.com/liriliri/eruda, MIT license), a console / elements / network /
resources / sources panel for mobile WebViews. It is injected only into in-app browser tabs (never into the
wallet's own main WebView) when the user turns on "Developer tools" in the browser's 3-dot menu.

This folder is intentionally outside scripts/ styles/ vendor/ so tools/check_assets.py does not expect it in index.html.
