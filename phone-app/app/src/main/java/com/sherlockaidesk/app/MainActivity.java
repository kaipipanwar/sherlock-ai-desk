// Sherlock on the phone - the Android app (2026-11-18).
// It opens Sherlock's phone page from the laptop (control-center/mobile-server.cjs, port 4791)
// and gives that page real ears and a voice through Android's own speech tools
// (window.SherlockNative). Native speech works on plain http, so the microphone works at home.
// Only home-network or Tailscale addresses are ever opened.
package com.sherlockaidesk.app;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ComponentName;
import android.content.pm.ResolveInfo;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends Activity {
    private static final int BG = 0xFF05070D, ORANGE = 0xFFFF8A3D, TEXT = 0xFFCCEEEE;
    private static final int MIC_REQUEST = 7;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private FrameLayout root;
    private WebView web;
    private View overlay;          // setup or error screen on top of the web page
    private String link;           // full pairing link, e.g. http://192.168.1.5:4791/?k=KEY
    private Uri origin;

    private SpeechRecognizer rec;
    private String waitingLang;    // a listen() that waits for the microphone permission
    private TextToSpeech tts;
    private int ttsState = 0;      // 0 starting, 1 ready, -1 not available
    private final ArrayList<String[]> ttsQueue = new ArrayList<>();
    private String ttsLang = null;  // the language the voice is set up for
    // 2026-11-18: the Google app's recognizer hears much better than the small default one on this phone.
    private boolean useGoogleApp = true;
    private long lastLevel = 0;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        setContentView(root);
        Learning.init(this);
        FreeAi.init(this);
        startVoice();

        String fromIntent = pairingLinkFrom(getIntent());
        link = prefs().getString("link", null);
        wantListen = isListen(getIntent());
        // 2026-11-22 v2: the app ALWAYS starts in phone mode (the user asked). It only checks quietly if the laptop
        // is on (a green dot on the laptop icon); it switches to the laptop only when he taps the laptop icon.
        // (2026-11-28) review fix 1: a link that differs from the saved one is only used after the user says yes.
        if (fromIntent != null && fromIntent.equals(link)) { saveAway(getIntent()); openSherlock(); }
        else {
            openPhone(""); findLaptop(false);
            if (fromIntent != null) confirmPair(fromIntent, getIntent());
        }
    }

    // (2026-11-28) review fix 1: ask before pairing with a new laptop (host only, never the key)
    private void confirmPair(final String l, final Intent intent) {
        String host = Uri.parse(l).getHost();
        new android.app.AlertDialog.Builder(this)
                .setMessage("Pair with the laptop at " + host + "?")
                .setPositiveButton("Pair", (d, w) -> { save(l); saveAway(intent); openSherlock(); })
                .setNegativeButton("Cancel", null)
                .show();
    }

    // ---------- (2026-11-22 v2) long press on the app icon -> "Talk to Sherlock" -> opens listening ----------
    static final String LISTEN = "com.sherlockaidesk.app.LISTEN";
    private boolean wantListen = false;
    private static boolean isListen(Intent i) { return i != null && LISTEN.equals(i.getAction()); }

    private void listenNow() {
        wantListen = true;
        if (!phoneMode) { openPhone(""); return; }   // the page loads, then onPageFinished starts listening
        ui.postDelayed(this::pageListen, 350);
    }

    private void pageListen() {
        if (!wantListen) return;
        wantListen = false;
        tellPage("window.__sherlockListenNow&&window.__sherlockListenNow()");
    }

    // (2026-11-22) The Obsidian phone vault folder the user picked in Android's folder picker.
    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req != VaultSync.REQ_PICK) return;
        String name = res == RESULT_OK && data != null && data.getData() != null ? VaultSync.picked(this, data.getData()) : null;
        tellPage("window.__sherlockVault&&window.__sherlockVault(" + JSONObject.quote(name == null ? "No folder picked." : "Phone vault: " + name + ".") + ")");
        if (name != null) syncVault();
    }

    private void syncVault() { syncVault(false); }

    private void syncVault(boolean tell) {
        if (link == null || VaultSync.prefs(this).getString("vault", null) == null) {
            // (2026-11-28) review fix 4: "Sync now" must not leave the page on "Syncing..."
            if (tell) tellPage("window.__sherlockVault&&window.__sherlockVault(" + JSONObject.quote(link == null ? "Pair with the laptop first." : "Pick the phone vault folder first.") + ")");
            return;
        }
        final String l = link;
        new Thread(() -> {
            String r = VaultSync.sync(getApplicationContext(), l);
            tellPage("window.__sherlockVault&&window.__sherlockVault(" + JSONObject.quote(r) + ")");
        }).start();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (isListen(intent)) { listenNow(); return; }
        String l = pairingLinkFrom(intent);
        if (l == null) return;
        // (2026-11-28) review fix 1: same link opens; a different one needs a yes
        if (l.equals(link)) { saveAway(intent); openSherlock(); }
        else confirmPair(l, intent);
    }

    @Override
    public void onBackPressed() {
        if (overlay != null && web != null) { hideOverlay(); return; }
        // (2026-11-28) review fix 3: never goBack across modes; laptop mode goes back to phone mode
        if (web != null && !phoneMode) { openPhone(""); findLaptop(false); return; }
        super.onBackPressed();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (rec != null || sessionOn) { cancelSession(); hear("end", null, false, null); }   // never listen in the background
        SherlockWidget.refresh(this);   // (2026-11-22 v2) the home-screen widget shows the newest numbers and answer
    }

    @Override
    protected void onResume() {
        super.onResume();
        SherlockWidget.refresh(this);
    }

    @Override
    protected void onDestroy() {
        cancelListening();
        if (tts != null) tts.shutdown();
        if (web != null) web.destroy();
        super.onDestroy();
    }

    // ---------- pairing link ----------

    private SharedPreferences prefs() { return getSharedPreferences("sherlock", MODE_PRIVATE); }

    private void save(String l) {
        link = l;
        prefs().edit().putString("link", l).apply();
    }

    // (2026-11-28) find the laptop again if its address changes: the optional second (away) link
    private void saveAway(Intent intent) {
        String a = null;
        if (intent != null && intent.getData() != null && "sherlock".equals(intent.getData().getScheme()))
            a = cleanLink(intent.getData().getQueryParameter("away"));
        if (a != null) prefs().edit().putString("linkAway", a).apply();
        else prefs().edit().remove("linkAway").apply();
    }

    // (2026-11-28) find the laptop again if its address changes: does this link's /ping answer at all?
    private static boolean pingLink(String l, int timeoutMs) {
        try {
            Uri u = Uri.parse(l);
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(u.getScheme() + "://" + u.getHost() + (u.getPort() > 0 ? ":" + u.getPort() : "") + "/ping").openConnection();
            c.setConnectTimeout(timeoutMs); c.setReadTimeout(timeoutMs); c.setInstanceFollowRedirects(false);
            boolean ok = c.getResponseCode() > 0;
            c.disconnect();
            return ok;
        } catch (Exception e) { return false; }
    }

    // (2026-11-28) Only a device that answers like Sherlock's laptop server counts, so the key is never sent
    // to some other device on the Wi-Fi. Without a key, the server answers "...pairing link from Sherlock...".
    private static boolean isSherlock(String url, int timeoutMs) {
        try {
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
            c.setConnectTimeout(timeoutMs); c.setReadTimeout(1500); c.setInstanceFollowRedirects(false);
            c.getResponseCode();
            java.io.InputStream in = c.getErrorStream() != null ? c.getErrorStream() : c.getInputStream();
            byte[] buf = new byte[600]; int got = 0, r;
            while (in != null && got < buf.length && (r = in.read(buf, got, buf.length - got)) > 0) got += r;
            c.disconnect();
            return new String(buf, 0, got, "UTF-8").contains("pairing link from Sherlock");
        } catch (Exception e) { return false; }
    }

    // (2026-11-28) find the laptop again if its address changes: scan the same /24 for a home address; null if none
    private static String scanHome(String l) {
        try {
            Uri u = Uri.parse(l);
            String host = u.getHost();
            Matcher m = Pattern.compile("^(\\d+)\\.(\\d+)\\.(\\d+)\\.(\\d+)$").matcher(host == null ? "" : host);
            if (!m.matches()) return null;
            int a = Integer.parseInt(m.group(1)), b = Integer.parseInt(m.group(2));
            boolean home = a == 10 || (a == 192 && b == 168) || (a == 172 && b >= 16 && b <= 31);
            if (!home) return null;
            final String prefix = m.group(1) + "." + m.group(2) + "." + m.group(3) + ".";
            final String old = m.group(4);
            final int port = u.getPort() > 0 ? u.getPort() : 80;
            java.util.concurrent.ExecutorService pool = java.util.concurrent.Executors.newFixedThreadPool(32);
            java.util.concurrent.ExecutorCompletionService<String> cs = new java.util.concurrent.ExecutorCompletionService<>(pool);
            int n = 0;
            for (int i = 1; i <= 254; i++) {
                final String ip = prefix + i;
                if (String.valueOf(i).equals(old)) continue;
                n++;
                cs.submit(() -> isSherlock("http://" + ip + ":" + port + "/ping", 400) ? ip : null);
            }
            String found = null;
            long end = System.currentTimeMillis() + 8000;
            for (int i = 0; i < n && found == null; i++) {
                long left = end - System.currentTimeMillis();
                if (left <= 0) break;
                java.util.concurrent.Future<String> f = cs.poll(left, java.util.concurrent.TimeUnit.MILLISECONDS);
                if (f == null) break;
                try { found = f.get(); } catch (Exception ignored) { }
            }
            pool.shutdownNow();
            if (found == null) return null;
            return u.toString().replace("//" + host, "//" + found);
        } catch (Exception e) { return null; }
    }

    private static String pairingLinkFrom(Intent intent) {
        if (intent == null || intent.getData() == null) return null;
        Uri d = intent.getData();
        if (!"sherlock".equals(d.getScheme())) return null;
        return cleanLink(d.getQueryParameter("link"));
    }

    // Finds the Sherlock link in pasted text and checks it: http(s), a home or Tailscale address, a key.
    static String cleanLink(String raw) {
        if (raw == null) return null;
        Matcher m = Pattern.compile("https?://[^\\s\"'<>]+").matcher(raw.trim());
        if (!m.find()) return null;
        Uri u = Uri.parse(m.group());
        String host = u.getHost();
        String key = u.getQueryParameter("k");
        if (host == null || !homeOrTailscale(host)) return null;
        if (key == null || !key.matches("[A-Za-z0-9_-]{32,}")) return null;
        return u.toString();
    }

    static boolean homeOrTailscale(String host) {
        if (host.toLowerCase(Locale.ROOT).endsWith(".ts.net")) return true;
        Matcher m = Pattern.compile("^(\\d+)\\.(\\d+)\\.(\\d+)\\.(\\d+)$").matcher(host);
        if (!m.matches()) return false;
        int a = Integer.parseInt(m.group(1)), b = Integer.parseInt(m.group(2));
        return a == 10 || (a == 192 && b == 168) || (a == 172 && b >= 16 && b <= 31) || (a == 100 && b >= 64 && b <= 127);
    }

    private boolean sameOrigin(Uri u) {
        return origin != null && u != null
                && String.valueOf(origin.getScheme()).equals(u.getScheme())
                && String.valueOf(origin.getHost()).equals(u.getHost())
                && origin.getPort() == u.getPort();
    }

    // ---------- the web page ----------

    // (2026-11-30) Kaggle Spy straight from the phone (works with the laptop off). See KaggleSpy.java.
    private KaggleSpy spy;
    private KaggleSpy spy() {
        if (spy == null) spy = new KaggleSpy(this, (json) -> tellPage("window.__spyStatus&&window.__spyStatus(" + json + ")"));
        return spy;
    }
    private String openHash = "";   // (2026-11-30) "#spy" opens the laptop page on its Kaggle Spy screen

    private void openSherlock() {
        origin = Uri.parse(link);
        phoneMode = false;
        ensureWeb();
        hideOverlay();
        web.loadUrl(link + openHash);   // the link carries the key; the laptop turns it into a cookie
        openHash = "";
    }

    // ---------- phone mode: the page inside the app (assets/phone.html) ----------

    private boolean phoneMode = false;
    private String why = "";        // "", "checking" (looking for the laptop) or "laptop-off"
    private volatile int laptopTry = 0;

    private void openPhone(String reason) {
        why = reason == null ? "" : reason;
        ensureWeb();
        hideOverlay();
        if (phoneMode) { tellPage("window.__sherlockWhere&&window.__sherlockWhere()"); return; }
        phoneMode = true;
        web.loadUrl("file:///android_asset/phone.html");
    }

    private volatile boolean laptopUp = false;
    private boolean httpError = false;   // (2026-11-28) review fix 2: this page load got 401/403

    // Is the laptop's phone server answering? Any HTTP answer counts (even "no key"); silence for 2.5 s means it is off.
    // go = true: switch to the laptop when it answers (the user tapped the laptop icon). go = false: only note it (green dot).
    private void findLaptop(boolean go) {
        if (link == null) { openPhone(""); return; }
        final int me = ++laptopTry;
        final String l = link;
        new Thread(() -> {
            boolean up = pingLink(l, 2500);
            // (2026-11-28) find the laptop again if its address changes
            String useLink = null;      // set for this session only (away link)
            String newHome = null;      // new home address, saved
            if (!up) {
                String away = prefs().getString("linkAway", null);
                if (away != null && !away.equals(l) && pingLink(away, 2500)) { up = true; useLink = away; }
                if (!up) { newHome = scanHome(l); if (newHome != null) up = true; }
            }
            final boolean found = up;
            final String sessionLink = useLink, homeLink = newHome;
            ui.post(() -> {
                if (me != laptopTry) return;
                if (found && homeLink != null) save(homeLink);          // (2026-11-28) find the laptop again if its address changes
                else if (found && sessionLink != null) link = sessionLink;   // (2026-11-28) away link, this session only
                laptopUp = found;
                prefs().edit().putBoolean("laptopUp", found).apply();   // for the widget
                SherlockWidget.refresh(MainActivity.this);
                if (found && go) { openSherlock(); syncVault(); }
                else if (found) { why = ""; tellPage("window.__sherlockWhere&&window.__sherlockWhere()"); syncVault(); }
                else openPhone("laptop-off");
            });
        }).start();
    }

    private void tellPage(String js) { ui.post(() -> { if (web != null) web.evaluateJavascript(js, null); }); }

    private void ensureWeb() {
        if (web == null) {
            web = new WebView(this);
            web.setBackgroundColor(BG);
            WebSettings s = web.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setMediaPlaybackRequiresUserGesture(false);
            s.setAllowFileAccess(false);
            s.setAllowContentAccess(false);
            CookieManager.getInstance().setAcceptCookie(true);
            web.addJavascriptInterface(new Bridge(), "SherlockNative");
            web.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                    if (sameOrigin(r.getUrl())) return false;
                    // Any other link opens outside the app, never inside it.
                    String sc = r.getUrl().getScheme();
                    if ("http".equals(sc) || "https".equals(sc)) {
                        try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (Exception ignored) { }
                    }
                    return true;
                }

                @Override
                public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) { httpError = false; }   // (2026-11-28) review fix 2

                // (2026-11-28) review fix 2: a new key on the laptop makes the saved link answer 401/403
                @Override
                public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse resp) {
                    int sc = resp == null ? 0 : resp.getStatusCode();
                    if (r.isForMainFrame() && !phoneMode && sameOrigin(r.getUrl()) && (sc == 401 || sc == 403)) {
                        httpError = true;
                        laptopUp = false;
                        prefs().edit().putBoolean("laptopUp", false).apply();
                        showSetup("The laptop has a new key. Pair again: on the laptop, Network page > Phone > Open on my phone (USB), or paste the new link.");
                    }
                }

                @Override
                public void onPageFinished(WebView v, String url) {
                    CookieManager.getInstance().flush();
                    if (!phoneMode && !httpError && url != null && sameOrigin(Uri.parse(url))) { laptopUp = true; prefs().edit().putBoolean("laptopUp", true).apply(); }   // (2026-11-28) keep the laptop dot true after pairing / switching back
                    if (wantListen && phoneMode) ui.postDelayed(MainActivity.this::pageListen, 300);
                }

                @Override
                public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                    // The laptop went away: carry on in phone mode instead of showing an error.
                    if (r.isForMainFrame() && !phoneMode) { laptopUp = false; prefs().edit().putBoolean("laptopUp", false).apply(); openPhone("laptop-off"); }   // (2026-11-28) keep the laptop dot true after pairing / switching back
                }
            });
            web.setWebChromeClient(new WebChromeClient() {
                @Override
                public void onPermissionRequest(PermissionRequest req) { req.deny(); }   // the app's own ears are used instead
            });
            root.addView(web, 0, new FrameLayout.LayoutParams(-1, -1));
        }
    }

    // ---------- setup and error screens ----------

    private int dp(float v) { return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()); }

    private TextView text(String s, float size, int color) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(size);
        t.setTextColor(color);
        t.setLineSpacing(0, 1.2f);
        t.setPadding(0, dp(6), 0, dp(6));
        return t;
    }

    private Button button(String s, boolean main, View.OnClickListener click) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextSize(17);
        b.setTextColor(main ? Color.BLACK : ORANGE);
        b.setBackgroundColor(main ? ORANGE : 0xFF1A1F2B);
        b.setOnClickListener(click);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, dp(52));
        lp.topMargin = dp(12);
        b.setLayoutParams(lp);
        return b;
    }

    private LinearLayout panel() {
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(dp(24), dp(48), dp(24), dp(24));
        col.setGravity(Gravity.CENTER_HORIZONTAL);
        TextView title = text("Sherlock", 34, ORANGE);
        title.setGravity(Gravity.CENTER);
        col.addView(title, new LinearLayout.LayoutParams(-1, -2));
        return col;
    }

    private void putOverlay(LinearLayout col) {
        hideOverlay();
        ScrollView sv = new ScrollView(this);
        sv.setBackgroundColor(BG);
        sv.setFillViewport(true);
        sv.addView(col);
        overlay = sv;
        root.addView(sv, new FrameLayout.LayoutParams(-1, -1));
    }

    private void hideOverlay() {
        if (overlay != null) { root.removeView(overlay); overlay = null; }
    }

    private void showSetup(String problem) {
        LinearLayout col = panel();
        col.addView(text("Connect to your laptop", 20, TEXT));
        col.addView(text("Easiest: plug the phone into the laptop with USB and press \"Open on my phone (USB)\" in Sherlock (This PC page).\n\n"
                + "Or copy the home link from that page, then press Paste below.", 15, 0xFF9AB0B8));
        final EditText in = new EditText(this);
        in.setHint("http://192.168.…:4791/?k=…");
        in.setHintTextColor(0xFF55606A);
        in.setTextColor(TEXT);
        in.setSingleLine(true);
        in.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        col.addView(in, new LinearLayout.LayoutParams(-1, -2));
        final TextView err = text(problem == null ? "" : problem, 15, 0xFFFF7A6A);
        col.addView(err);
        col.addView(button("Paste", false, v -> {
            ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            ClipData c = cm == null ? null : cm.getPrimaryClip();
            if (c != null && c.getItemCount() > 0) in.setText(String.valueOf(c.getItemAt(0).coerceToText(this)));
        }));
        col.addView(button("Connect", true, v -> {
            String l = cleanLink(String.valueOf(in.getText()));
            if (l == null) { err.setText("That is not a Sherlock home link. It looks like http://192.168.x.x:4791/?k=…"); return; }
            save(l);
            openSherlock();
        }));
        col.addView(button("Use the phone only", false, v -> openPhone(link == null ? "" : "laptop-off")));
        putOverlay(col);
    }

    private void showError() {
        LinearLayout col = panel();
        col.addView(text("Cannot reach Sherlock on the laptop.", 20, TEXT));
        col.addView(text("Check: the laptop is on, Sherlock is open, and the phone is on the home Wi-Fi (or Tailscale).", 15, 0xFF9AB0B8));
        col.addView(button("Try again", true, v -> openSherlock()));
        col.addView(button("Change laptop link", false, v -> showSetup(null)));
        putOverlay(col);
    }

    // ---------- ears: Android speech recognition ----------

    private void hear(String type, String said, boolean fin, String error) {
        final String js = "window.__sherlockHear&&window.__sherlockHear(" + JSONObject.quote(type) + "," + JSONObject.quote(said == null ? "" : said)
                + "," + fin + "," + JSONObject.quote(error == null ? "" : error) + ")";
        ui.post(() -> { if (web != null) web.evaluateJavascript(js, null); });
    }

    // (2026-11-22 v2) asked: "it should wait until I finish talking".
    // One listening SESSION keeps going through pauses: when Android thinks he has finished a sentence,
    // the app listens again for a moment. Only when he says nothing more does the session end and Sherlock answer.
    // Tapping the circle (or the mic) while listening ends it at once.
    private final StringBuilder sessionText = new StringBuilder();
    private boolean sessionOn = false, sessionStop = false, roundHeard = false;
    private String sessionLang;
    private static final long MORE_WAIT = 1800;   // how long to wait for more words after a pause
    private final Runnable quietEnd = this::finishSession;

    private void startListening(String lang) {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            waitingLang = lang == null ? "" : lang;
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MIC_REQUEST);
            return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            hear("error", null, false, "service-not-allowed");
            hear("end", null, false, null);
            return;
        }
        if (tts != null) tts.stop();
        cancelSession();
        sessionText.setLength(0);
        sessionOn = true; sessionStop = false; sessionLang = lang;
        listenOnce(false);
    }

    private String joined(String more) {
        String a = sessionText.toString().trim();
        return more == null || more.isEmpty() ? a : a.isEmpty() ? more : a + " " + more;
    }

    // The end of the session: hand everything he said to the page as one final result.
    private void finishSession() {
        ui.removeCallbacks(quietEnd);
        if (!sessionOn) return;
        sessionOn = false;
        cancelListening();
        String all = sessionText.toString().trim();
        if (!all.isEmpty()) hear("result", all, true, null);
        hear("end", null, false, null);
    }

    private void cancelSession() {
        sessionOn = false;
        ui.removeCallbacks(quietEnd);
        cancelListening();
    }

    // He tapped "done": use what was heard so far.
    private void userStop() {
        if (!sessionOn) return;
        sessionStop = true;
        SpeechRecognizer r = rec;
        if (r != null && roundHeard) r.stopListening(); else finishSession();
    }

    private void listenOnce(final boolean more) {
        final ComponentName google = useGoogleApp ? googleRecognizer() : null;
        final SpeechRecognizer me = google != null ? SpeechRecognizer.createSpeechRecognizer(this, google) : SpeechRecognizer.createSpeechRecognizer(this);
        rec = me;
        roundHeard = false;
        if (more) ui.postDelayed(quietEnd, 3500);   // the recognizer did not even start: finish
        me.setRecognitionListener(new RecognitionListener() {
            boolean ended = false, ready = false, retried = false;
            // (2026-11-28) The last words Android showed while he spoke. Google sometimes ends with an EMPTY
            // final result ("no speech") although it heard him; then these words are used instead of being lost.
            String lastPartial = "";
            private void keepPartial() {
                String p = lastPartial.trim();
                lastPartial = "";
                if (p.isEmpty()) return;
                if (sessionText.length() > 0) sessionText.append(' ');
                sessionText.append(p);
            }
            private void close() {
                if (ended) return;
                ended = true;
                if (rec == me) rec = null;
                ui.post(me::destroy);
            }
            private String best(Bundle b) {
                ArrayList<String> r = b == null ? null : b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                return r == null || r.isEmpty() ? "" : r.get(0);
            }
            @Override public void onPartialResults(Bundle b) {
                if (rec != me) return;
                String s = best(b);
                if (!s.isEmpty()) { roundHeard = true; lastPartial = s; ui.removeCallbacks(quietEnd); hear("result", joined(s), false, null); }
            }
            @Override public void onResults(Bundle b) {
                if (rec != me) return;
                String s = best(b).trim();
                if (!s.isEmpty()) { lastPartial = ""; if (sessionText.length() > 0) sessionText.append(' '); sessionText.append(s); hear("result", joined(null), false, null); }
                else keepPartial();
                close();
                if (!sessionOn) return;
                if (sessionStop || sessionText.length() == 0) { finishSession(); return; }
                ui.postDelayed(() -> { if (sessionOn) listenOnce(true); }, 120);   // listen for more
            }
            @Override public void onError(int code) {
                if (rec != me) return;
                // The Google app's recognizer failed before it was ready: use the phone's default one from now on.
                if (google != null && !ready && code != SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS && code != SpeechRecognizer.ERROR_NO_MATCH && code != SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                    useGoogleApp = false; close(); ui.postDelayed(() -> { if (sessionOn) listenOnce(more); }, 150); return;
                }
                // Words were already heard in this round: keep them, then listen for more as after a normal result.
                if (!lastPartial.trim().isEmpty() && code != SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                    keepPartial(); hear("result", joined(null), false, null); close();
                    if (!sessionOn) return;
                    if (sessionStop) { finishSession(); return; }
                    ui.postDelayed(() -> { if (sessionOn) listenOnce(true); }, 120);
                    return;
                }
                // Busy: the last recognizer was still closing. Try once more a moment later.
                if (code == SpeechRecognizer.ERROR_RECOGNIZER_BUSY && !retried) { retried = true; close(); ui.postDelayed(() -> { if (sessionOn) listenOnce(more); }, 400); return; }
                if (code == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) hear("error", null, false, "busy");
                else if (code == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) hear("error", null, false, "not-allowed");
                else if (code != SpeechRecognizer.ERROR_NO_MATCH && code != SpeechRecognizer.ERROR_SPEECH_TIMEOUT && code != SpeechRecognizer.ERROR_CLIENT)
                    hear("error", null, false, code == SpeechRecognizer.ERROR_NETWORK || code == SpeechRecognizer.ERROR_NETWORK_TIMEOUT ? "network" : "audio-capture");
                close();
                finishSession();   // no more words (or a real problem): answer with what was heard
            }
            @Override public void onReadyForSpeech(Bundle b) {
                ready = true;
                if (more && rec == me) { ui.removeCallbacks(quietEnd); ui.postDelayed(quietEnd, MORE_WAIT); }
            }
            @Override public void onBeginningOfSpeech() { if (rec == me) { roundHeard = true; ui.removeCallbacks(quietEnd); } }
            @Override public void onRmsChanged(float v) {
                long now = System.currentTimeMillis();
                if (rec != me || now - lastLevel < 70) return;
                lastLevel = now;
                final String js = "window.__sherlockLevel&&window.__sherlockLevel(" + (Math.round(v * 10) / 10f) + ")";
                ui.post(() -> { if (web != null) web.evaluateJavascript(js, null); });
            }
            @Override public void onBufferReceived(byte[] b) { }
            @Override public void onEndOfSpeech() { }
            @Override public void onEvent(int t, Bundle b) { }
        });
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        i.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getPackageName());
        i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        // Let the user pause to think: wait longer before deciding he has finished speaking.
        i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2500L);
        i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 2000L);
        if (sessionLang != null && !sessionLang.isEmpty()) i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, sessionLang);
        me.startListening(i);
    }

    // The Google app's speech service, if this phone has it.
    private ComponentName googleRecognizer() {
        try {
            List<ResolveInfo> list = getPackageManager().queryIntentServices(new Intent("android.speech.RecognitionService"), 0);
            for (ResolveInfo r : list) {
                if (r.serviceInfo != null && "com.google.android.googlequicksearchbox".equals(r.serviceInfo.packageName))
                    return new ComponentName(r.serviceInfo.packageName, r.serviceInfo.name);
            }
        } catch (Exception ignored) { }
        return null;
    }

    // Stops quietly: the page already knows (it asked), so no "end" is sent.
    private void cancelListening() {
        SpeechRecognizer r = rec;
        rec = null;
        if (r != null) { try { r.cancel(); r.destroy(); } catch (Exception ignored) { } }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        if (code != MIC_REQUEST) return;
        String lang = waitingLang;
        waitingLang = null;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) startListening(lang);
        else { hear("error", null, false, "not-allowed"); hear("end", null, false, null); }
    }

    // ---------- voice: Android text to speech ----------

    private void startVoice() {
        tts = new TextToSpeech(this, status -> ui.post(() -> {
            ttsState = status == TextToSpeech.SUCCESS ? 1 : -1;
            for (String[] q : ttsQueue) say(q[0], q[1], q[2]);
            ttsQueue.clear();
            if (ttsState == 1) findMaleVoice();
        }));
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String id) { }
            @Override public void onDone(String id) { if (!probeDone(id)) spoke(id); }
            @Override public void onError(String id) { if (!probeDone(id)) spoke(id); }
        });
    }

    // ---------- (2026-11-22 v2) a male voice ----------
    // Android does not say which voices are male. So, once, the app writes a short sample of every installed
    // English voice to a file, measures how deep it is (VoicePitch), and keeps the deepest one.
    // Indian English is preferred when it has a male voice. The choice is saved, so this runs only once.
    private volatile String maleVoice = null;
    private volatile float voicePitch = 1f;
    private final java.util.concurrent.ConcurrentHashMap<String, java.util.concurrent.CountDownLatch> probes = new java.util.concurrent.ConcurrentHashMap<>();

    private boolean probeDone(String id) {
        if (id == null || !id.startsWith("probe")) return false;
        java.util.concurrent.CountDownLatch l = probes.get(id);
        if (l != null) l.countDown();
        return true;
    }

    private void findMaleVoice() {
        new Thread(() -> {
            try {
                List<Voice> en = new ArrayList<>();
                for (Voice v : tts.getVoices()) {
                    if (v.getLocale() == null || !"en".equals(v.getLocale().getLanguage()) || v.isNetworkConnectionRequired()) continue;
                    if (v.getFeatures() != null && v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
                    en.add(v);
                }
                List<String> names = new ArrayList<>();
                for (Voice v : en) names.add(v.getName());
                java.util.Collections.sort(names);
                String key = "v3:" + names.hashCode();   // v3 (2026-11-22): measure again and keep the whole table
                SharedPreferences p = prefs();
                if (key.equals(p.getString("maleVoiceKey", "")) && p.getString("maleVoice", null) != null) {
                    maleVoice = p.getString("maleVoice", null);
                    voicePitch = p.getFloat("voicePitch", 1f);
                    ui.post(() -> ttsLang = null);
                    return;
                }
                // Indian English first, then US and British, then the rest; at most 16 tries.
                en.sort((x, y) -> rank(x) - rank(y));
                java.io.File f = new java.io.File(getCacheDir(), "voice-probe.wav");
                String bestIn = null, bestAny = null;
                double inHz = 1e9, anyHz = 1e9;
                org.json.JSONArray table = new org.json.JSONArray();
                for (int i = 0; i < en.size() && i < 16; i++) {
                    Voice v = en.get(i);
                    double hz = probe(v, f);
                    android.util.Log.i("Sherlock", "voice " + v.getName() + " " + Math.round(hz) + " Hz");
                    if (hz <= 0) continue;
                    table.put(new JSONObject().put("name", v.getName()).put("hz", Math.round(hz)).put("country", v.getLocale().getCountry()));
                    if ("IN".equals(v.getLocale().getCountry()) && hz < inHz) { inHz = hz; bestIn = v.getName(); }
                    if (hz < anyHz) { anyHz = hz; bestAny = v.getName(); }
                }
                f.delete();
                if (bestAny == null) return;
                String pick = bestIn != null && inHz < 165 ? bestIn : bestAny;
                double pickHz = pick.equals(bestIn) ? inHz : anyHz;
                // (2026-11-22 v3) asked: "the voice is still not that manly". Lower pitch: 0.85 for a male voice,
                // 0.75 when the phone has no real male voice. He can change it in Tools > Sherlock voice.
                float pitch = p.contains("voicePitchUser") ? p.getFloat("voicePitchUser", 0.85f) : pickHz < 165 ? 0.85f : 0.75f;
                android.util.Log.i("Sherlock", "male voice: " + pick + " (" + Math.round(pickHz) + " Hz, pitch " + pitch + ")");
                p.edit().putString("maleVoice", pick).putString("maleVoiceKey", key).putFloat("voicePitch", pitch).putString("voiceTable", table.toString()).apply();
                maleVoice = pick;
                voicePitch = pitch;
                ui.post(() -> ttsLang = null);   // the next sentence uses the new voice
            } catch (Exception e) { android.util.Log.w("Sherlock", "voice probe failed", e); }
        }).start();
    }

    private static int rank(Voice v) {
        String c = v.getLocale().getCountry();
        return "IN".equals(c) ? 0 : "US".equals(c) ? 1 : "GB".equals(c) ? 2 : 3;
    }

    // Writes one sentence in this voice to a file and returns how deep it sounds (Hz; men are about 85-160).
    private double probe(Voice v, java.io.File f) {
        String id = "probe" + System.nanoTime();
        java.util.concurrent.CountDownLatch done = new java.util.concurrent.CountDownLatch(1);
        probes.put(id, done);
        try {
            f.delete();
            tts.setVoice(v);
            if (tts.synthesizeToFile("Hello, this is Sherlock. How can I help you today?", null, f, id) != TextToSpeech.SUCCESS) return -1;
            if (!done.await(10, java.util.concurrent.TimeUnit.SECONDS)) return -1;
            return VoicePitch.medianHz(f);
        } catch (Exception e) { return -1; }
        finally { probes.remove(id); }
    }

    private void spoke(String id) {
        final String js = "window.__sherlockSpoke&&window.__sherlockSpoke(" + JSONObject.quote(id) + ")";
        ui.post(() -> { if (web != null) web.evaluateJavascript(js, null); });
    }

    private void say(String id, String words, String lang) {
        if (ttsState == 0) { ttsQueue.add(new String[]{id, words, lang}); return; }
        if (ttsState < 0) { spoke(id); return; }
        String want = lang == null ? "" : lang;
        if (!want.equals(ttsLang)) { setUpVoice(want); ttsLang = want; }
        if (tts.speak(words, TextToSpeech.QUEUE_ADD, null, id) != TextToSpeech.SUCCESS) spoke(id);
    }

    // Picks the clearest installed voice for the language. If the phone has no voice for it
    // (for example en-IN not downloaded), it falls back to US English, so Sherlock always speaks.
    private void setUpVoice(String lang) {
        Locale loc = lang.isEmpty() ? Locale.getDefault() : Locale.forLanguageTag(lang);
        int r;
        try { r = tts.setLanguage(loc); } catch (Exception e) { r = TextToSpeech.LANG_NOT_SUPPORTED; }
        if (r < 0) { loc = Locale.US; try { tts.setLanguage(loc); } catch (Exception ignored) { } }
        // (2026-11-22 v2) The male voice found by findMaleVoice, for English.
        String male = maleVoice;
        if (male != null && "en".equals(loc.getLanguage())) {
            try {
                for (Voice v : tts.getVoices()) if (male.equals(v.getName())) { tts.setVoice(v); tts.setPitch(voicePitch); tts.setSpeechRate(0.95f); return; }   // a little slower sounds calmer and deeper
            } catch (Exception ignored) { }
        }
        tts.setPitch(1f);
        try {
            Voice best = null;
            int bestScore = Integer.MIN_VALUE;
            for (Voice v : tts.getVoices()) {
                if (v.getLocale() == null || !v.getLocale().getLanguage().equals(loc.getLanguage())) continue;
                if (v.getFeatures() != null && v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
                if (v.isNetworkConnectionRequired()) continue;   // offline voices start at once
                int sc = v.getQuality() - v.getLatency() + (v.getLocale().getCountry().equals(loc.getCountry()) ? 1000 : 0);
                if (sc > bestScore) { best = v; bestScore = sc; }
            }
            if (best != null) tts.setVoice(best);
        } catch (Exception ignored) { }
        tts.setSpeechRate(1.05f);
    }

    // ---------- what the page can call (window.SherlockNative) ----------

    private class Bridge {
        @JavascriptInterface public String version() { return "1"; }
        @JavascriptInterface public void listen(String lang) { ui.post(() -> startListening(lang)); }
        @JavascriptInterface public void stopListening() { ui.post(MainActivity.this::userStop); }
        @JavascriptInterface public void cancelListening() { ui.post(MainActivity.this::cancelSession); }
        @JavascriptInterface public void speak(String id, String words, String lang) { ui.post(() -> say(id, words, lang)); }
        @JavascriptInterface public void stopSpeaking() { ui.post(() -> { ttsQueue.clear(); if (tts != null) tts.stop(); }); }
        @JavascriptInterface public void awake(boolean on) {
            ui.post(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }
        @JavascriptInterface public void changeLaptop() { ui.post(() -> showSetup(null)); }

        // ---- phone mode (2026-11-22) ----
        @JavascriptInterface public String info() {
            JSONObject o = new JSONObject();
            try {
                o.put("hasLaptop", link != null); o.put("why", why); o.put("battery", batteryLevel()); o.put("version", "3");
                o.put("laptopUp", laptopUp); o.put("hands", SherlockHands.me != null); o.put("busy", PhoneAgent.running);
            } catch (Exception ignored) { }
            return o.toString();
        }
        // (2026-11-30) Kaggle Spy: go to the laptop page and open its Spy screen.
        // (2026-11-30) Kaggle Spy in phone mode: talks to Kaggle itself, no laptop needed.
        @JavascriptInterface public String spyStatus() { return spy().status(); }
        @JavascriptInterface public String spyStart(String mode) { return spy().start(mode); }
        @JavascriptInterface public String spyStop() { return spy().stop(); }
        @JavascriptInterface public String spySetToken(String user, String token) { return spy().setToken(user, token); }
        @JavascriptInterface public void spyAsk(String id, String messagesJson) {
            if (id == null || !id.matches("[a-z0-9]{1,12}") || messagesJson == null || messagesJson.length() > 120000) return;
            new Thread(() -> {
                String[] r = spy().chat(messagesJson);
                tellPage("window.__spyReply&&window.__spyReply(" + JSONObject.quote(id) + "," + "1".equals(r[0]) + "," + JSONObject.quote(r[1]) + ")");
            }).start();
        }
        @JavascriptInterface public void tryLaptopSpy() { ui.post(() -> { openHash = "#spy"; why = "checking"; tellPage("window.__sherlockWhere&&window.__sherlockWhere()"); findLaptop(true); }); }
        @JavascriptInterface public void tryLaptop() { ui.post(() -> { why = "checking"; tellPage("window.__sherlockWhere&&window.__sherlockWhere()"); findLaptop(true); }); }
        // (2026-11-22 v2) the screen helper (SherlockHands) and step-by-step tasks (PhoneAgent)
        @JavascriptInterface public void openHands() { openHandsSettings(); }
        @JavascriptInterface public void agentStop() { PhoneAgent.stopNow(); }
        // (2026-11-22 v2) self-learning (Learning.java) and the home-screen widget
        @JavascriptInterface public String learned() { return Learning.memory(); }
        @JavascriptInterface public void learnFact(String fact) { Learning.addFact(fact); ui.post(() -> SherlockWidget.refresh(MainActivity.this)); }
        @JavascriptInterface public void learnMistake(String what, String note) { Learning.saveMistake(what, note); }
        @JavascriptInterface public void forgetLearned() { Learning.forget(); ui.post(() -> SherlockWidget.refresh(MainActivity.this)); }
        @JavascriptInterface public boolean addWidget() { try { return SherlockWidget.pin(MainActivity.this); } catch (Exception e) { return false; } }
        // (2026-11-22 v3) The widget button switches to "Remove widget" when the widget is on the home screen.
        @JavascriptInterface public int widgetCount() { return SherlockWidget.count(MainActivity.this); }
        @JavascriptInterface public void removeWidget() { ui.post(() -> SherlockWidget.remove(MainActivity.this)); }
        // (2026-11-22 v3) Sherlock voice: try the next male voice, or make it deeper / lighter. Each change speaks a sample.
        @JavascriptInterface public String voiceInfo() {
            try { return new JSONObject().put("name", maleVoice == null ? "" : maleVoice).put("pitch", voicePitch).put("table", new org.json.JSONArray(prefs().getString("voiceTable", "[]"))).toString(); }
            catch (Exception e) { return "{}"; }
        }
        @JavascriptInterface public void voiceNext() { ui.post(() -> nextVoice()); }
        @JavascriptInterface public void voiceDeeper(float step) { ui.post(() -> {
            voicePitch = Math.max(0.55f, Math.min(1.2f, voicePitch - step));
            prefs().edit().putFloat("voicePitch", voicePitch).putFloat("voicePitchUser", voicePitch).apply();
            ttsLang = null; sample();
        }); }
        @JavascriptInterface public void phoneMode() { ui.post(() -> { openPhone(""); findLaptop(false); }); }   // (2026-11-28) keep the laptop dot true after pairing / switching back
        // Small notes for the phone page (its chat), kept in the app's private storage.
        @JavascriptInterface public void save(String key, String value) {
            if (key == null || !key.matches("[a-z0-9-]{1,40}") || value == null || value.length() > 200_000) return;
            prefs().edit().putString("page-" + key, value).apply();
        }
        @JavascriptInterface public String load(String key) {
            if (key == null || !key.matches("[a-z0-9-]{1,40}")) return null;
            return prefs().getString("page-" + key, null);
        }
        // Ask the free cloud AIs. The page gives only the messages; the addresses are fixed here.
        @JavascriptInterface public void ask(String id, String messagesJson) {
            if (id == null || !id.matches("[a-z0-9]{1,12}")) return;
            new Thread(() -> {
                String[] r = FreeAi.ask(messagesJson);
                tellPage("window.__sherlockAnswer&&window.__sherlockAnswer(" + JSONObject.quote(id) + "," + (r[0] != null) + ","
                        + JSONObject.quote(r[0] != null ? r[0] : r[2]) + "," + JSONObject.quote(r[1] == null ? "" : r[1]) + ")");
            }).start();
        }
        // (2026-12-02) On-phone AI (llama.cpp / Ollama in Termux on 127.0.0.1). Private words go ONLY here, never to the cloud.
        @JavascriptInterface public void askPrivate(String id, String messagesJson) {
            if (id == null || !id.matches("[a-z0-9]{1,12}")) return;
            new Thread(() -> {
                String[] r = FreeAi.askPrivate(messagesJson);
                tellPage("window.__sherlockAnswer&&window.__sherlockAnswer(" + JSONObject.quote(id) + "," + (r[0] != null) + ","
                        + JSONObject.quote(r[0] != null ? r[0] : r[2]) + "," + JSONObject.quote(r[1] == null ? "" : r[1]) + ")");
            }).start();
        }
        // (2026-12-02) Off Grid: the on-phone AI app (ai.offgridmobile). It has no server, so the question is handed to it.
        @JavascriptInterface public boolean offGridInstalled() {
            try { getPackageManager().getPackageInfo("ai.offgridmobile", 0); return true; } catch (Exception e) { return false; }
        }
        @JavascriptInterface public boolean askOffGrid(String text) {
            if (text == null || text.trim().isEmpty() || text.length() > 20_000 || !offGridInstalled()) return false;
            try {
                Intent i = new Intent(Intent.ACTION_PROCESS_TEXT);
                i.setType("text/plain");
                i.putExtra(Intent.EXTRA_PROCESS_TEXT, text);
                i.putExtra(Intent.EXTRA_PROCESS_TEXT_READONLY, true);
                i.setComponent(new ComponentName("ai.offgridmobile", "ai.offgridmobile.clipboard.ProcessTextActivity"));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
                return true;
            } catch (Exception e) {
                try {
                    ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                    cm.setPrimaryClip(ClipData.newPlainText("Sherlock question", text));
                    Intent l = getPackageManager().getLaunchIntentForPackage("ai.offgridmobile");
                    if (l == null) return false;
                    l.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(l);
                    return true;
                } catch (Exception e2) { return false; }
            }
        }
        @JavascriptInterface public void phoneAiCheck() {
            new Thread(() -> tellPage("window.__phoneAi&&window.__phoneAi(" + FreeAi.phoneStatus() + ")")).start();
        }
        // Do something on the phone. Returns "ok: <what was done>" or "error: <why not>".
        // Obsidian phone vault (2026-11-22)
        @JavascriptInterface public void vaultPick() { ui.post(() -> VaultSync.pick(MainActivity.this)); }
        @JavascriptInterface public void vaultSync() { ui.post(() -> syncVault(true)); }   // (2026-11-28) review fix 4
        @JavascriptInterface public String vaultInfo() { return VaultSync.info(MainActivity.this); }
        @JavascriptInterface public String act(String json) {
            try { return PhoneActions.run(MainActivity.this, ui, new JSONObject(json)); }
            catch (Exception e) { return "error: I did not understand that task."; }
        }
    }

    // ---------- (2026-11-22 v3) choosing the voice ----------
    // Steps through the male voices (deeper than 170 Hz, deepest first) measured by findMaleVoice.
    private void nextVoice() {
        try {
            org.json.JSONArray t = new org.json.JSONArray(prefs().getString("voiceTable", "[]"));
            List<JSONObject> men = new ArrayList<>();
            for (int i = 0; i < t.length(); i++) if (t.getJSONObject(i).optInt("hz", 999) < 170) men.add(t.getJSONObject(i));
            if (men.isEmpty()) for (int i = 0; i < t.length(); i++) men.add(t.getJSONObject(i));
            if (men.isEmpty()) return;
            men.sort((a, b) -> a.optInt("hz") - b.optInt("hz"));
            int at = -1;
            for (int i = 0; i < men.size(); i++) if (men.get(i).optString("name").equals(maleVoice)) at = i;
            maleVoice = men.get((at + 1) % men.size()).optString("name");
            prefs().edit().putString("maleVoice", maleVoice).apply();
            ttsLang = null;
            sample();
        } catch (Exception ignored) { }
    }

    private void sample() { say("sample" + System.nanoTime(), "Hello. This is Sherlock. How can I help you today?", "en-IN"); }

    // ---------- (2026-11-22 v2) for PhoneAgent and the screen helper ----------
    void openHandsSettings() {
        ui.post(() -> { try { startActivity(new Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) { } });
    }

    /** Speaks a sentence even while another app is in front (used during a task). */
    void sayOut(String words) { ui.post(() -> say("agent" + System.nanoTime(), words, "en-IN")); }

    /** A step-by-step task ended: say how it went and put it in the chat. */
    void agentDone(String goal, String said) {
        sayOut(said);
        tellPage("window.__sherlockAgent&&window.__sherlockAgent(" + JSONObject.quote(said) + "," + JSONObject.quote(goal) + ")");
    }

    int batteryLevel() {
        try {
            android.os.BatteryManager bm = (android.os.BatteryManager) getSystemService(BATTERY_SERVICE);
            return bm == null ? 0 : bm.getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY);
        } catch (Exception e) { return 0; }
    }
}
