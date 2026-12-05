// Kaggle Spy on the phone, with or without the laptop (2026-11-30, Claude Code).
// The phone talks to Kaggle's web API itself: it pushes a private GPU notebook (assets/spy-serve.py, the same code
// the laptop uses), follows its live log for the tunnel address, chats with the model, and stops it.
//
// Safety:
// - The Kaggle token is encrypted with a key that lives in the phone's Android Keystore (never plain text on disk).
// - Each session has a fresh random key; the model answers nobody without it. The key is wiped when the session ends.
// - Off after 7 quiet minutes, at most 90 minutes per session, at most 8 GPU hours a week (counted on this phone).
// - The finished private notebook is deleted from Kaggle. Chat text is never stored, here or on Kaggle.
package com.sherlockaidesk.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class KaggleSpy {
    interface Listener { void changed(String statusJson); }

    static final int IDLE_MIN = 7, MAX_MIN = 90;
    static final double WEEK_CAP_H = 8;
    private static final String API = "https://api.kaggle.com/v1/";
    private static final String[][] MODELS = {
        // mode, repo, file, label
        {"best", "0bserverx/Qwen3.8-27B-Heretic-Abliterated-Uncensored-GGUF", "RVN-Q5_K_M-multilingual-mtp.gguf", "Qwen 3.8 27B RVN Heretic"},
        {"fast", "llmfan46/Qwen3.6-35B-A3B-uncensored-heretic-Native-MTP-Preserved-GGUF", "Qwen3.6-35B-A3B-uncensored-heretic-Native-MTP-Preserved-Q4_K_M.gguf", "Qwen 3.6 35B-A3B Heretic"},
    };
    private static final String SYSTEM = "You are Kaggle Spy, an uncensored assistant for the user. They often listen to your answer as audio: answer in plain, simple English in a few short sentences unless they ask for detail. No markdown. Say so when you are not sure of a fact.";

    private final Context ctx;
    private final Listener listener;
    // Live session (also kept in prefs, the key encrypted, so a restarted app can carry on).
    private volatile String stage = "off", text = "Off", url = "", key = "", slug = "", mode = "best", error = "";
    private volatile double pct = -1;
    private volatile long startedAt = 0;
    private volatile int gen = 0;   // bumps on every start/stop, so old threads stop

    KaggleSpy(Context ctx, Listener listener) {
        this.ctx = ctx.getApplicationContext();
        this.listener = listener;
        restore();
    }

    private SharedPreferences prefs() { return ctx.getSharedPreferences("kaggle-spy", Context.MODE_PRIVATE); }

    // ---------- the Kaggle token, encrypted with the Android Keystore ----------
    private static final String KS_ALIAS = "sherlock-kaggle-spy";
    private SecretKey ksKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore"); ks.load(null);
        if (ks.containsAlias(KS_ALIAS)) return ((KeyStore.SecretKeyEntry) ks.getEntry(KS_ALIAS, null)).getSecretKey();
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(KS_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return g.generateKey();
    }
    private String seal(String plain) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.ENCRYPT_MODE, ksKey());
        byte[] ct = c.doFinal(plain.getBytes(StandardCharsets.UTF_8));
        return Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(ct, Base64.NO_WRAP);
    }
    private String open(String sealed) {
        try {
            if (sealed == null || !sealed.contains(":")) return "";
            String[] p = sealed.split(":", 2);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, ksKey(), new GCMParameterSpec(128, Base64.decode(p[0], Base64.NO_WRAP)));
            return new String(c.doFinal(Base64.decode(p[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception e) { return ""; }
    }
    /** Saves the Kaggle user name and API token (from kaggle.com > Settings > API). Empty token = forget it. */
    String setToken(String user, String token) {
        user = user == null ? "" : user.trim(); token = token == null ? "" : token.trim();
        if (token.isEmpty()) { prefs().edit().remove("tok").remove("user").apply(); return "ok"; }
        if (!user.matches("[A-Za-z0-9_-]{2,40}")) return "That Kaggle user name does not look right.";
        if (token.length() < 20 || token.length() > 400 || token.contains(" ")) return "That token does not look right.";
        try { prefs().edit().putString("tok", seal(token)).putString("user", user).apply(); return "ok"; }
        catch (Exception e) { return "Could not lock the token on this phone: " + e.getMessage(); }
    }
    String user() { return prefs().getString("user", ""); }
    boolean hasToken() { return !open(prefs().getString("tok", null)).isEmpty(); }

    // ---------- Kaggle web API ----------
    private HttpURLConnection kaggle(String method, String pathOrUrl) throws Exception {
        String tok = open(prefs().getString("tok", null));
        if (tok.isEmpty()) throw new Exception("No Kaggle token on this phone yet.");
        HttpURLConnection c = (HttpURLConnection) new URL(pathOrUrl.startsWith("http") ? pathOrUrl : API + pathOrUrl).openConnection();
        c.setRequestMethod(method);
        c.setConnectTimeout(20000); c.setReadTimeout(60000);
        // New tokens (KGAT_...) use Bearer; the old 32-letter key uses Basic user:key.
        if (tok.startsWith("KGAT_")) c.setRequestProperty("Authorization", "Bearer " + tok);
        else c.setRequestProperty("Authorization", "Basic " + Base64.encodeToString((user() + ":" + tok).getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP));
        c.setRequestProperty("User-Agent", "sherlock-phone");
        return c;
    }
    private JSONObject kaggleCall(String service, JSONObject body) throws Exception {
        HttpURLConnection c = kaggle("POST", "kernels.KernelsApiService/" + service);
        c.setDoOutput(true); c.setRequestProperty("Content-Type", "application/json");
        try (OutputStream o = c.getOutputStream()) { o.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
        int code = c.getResponseCode();
        String r = read(code < 400 ? c.getInputStream() : c.getErrorStream());
        c.disconnect();
        if (code == 401 || code == 403) throw new Exception("Kaggle refused the token. Make a new one on kaggle.com > Settings > API.");
        if (code >= 400) throw new Exception("Kaggle said " + code + ": " + r.substring(0, Math.min(160, r.length())));
        return r.isEmpty() ? new JSONObject() : new JSONObject(r);
    }
    private static String read(InputStream in) throws Exception {
        if (in == null) return "";
        ByteArrayOutputStream b = new ByteArrayOutputStream(); byte[] buf = new byte[8192]; int n;
        while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
        in.close();
        return b.toString("UTF-8");
    }

    // ---------- status ----------
    String status() {
        try {
            JSONObject s = new JSONObject();
            boolean on = !"off".equals(stage) && !"ended".equals(stage) && !"error".equals(stage);
            s.put("on", on); s.put("ready", "ready".equals(stage) && !url.isEmpty()); s.put("stage", stage); s.put("text", text);
            if (pct >= 0) s.put("pct", pct);
            s.put("mode", mode); s.put("model", model(mode)[3]); s.put("error", error);
            s.put("minutes", startedAt > 0 && on ? (System.currentTimeMillis() - startedAt) / 60000 : 0);
            s.put("idleLimit", IDLE_MIN); s.put("hasToken", hasToken()); s.put("user", user());
            s.put("weekHours", Math.round(weekHours() * 10) / 10.0); s.put("weekCap", WEEK_CAP_H);
            return s.toString();
        } catch (Exception e) { return "{}"; }
    }
    private void set(String st, String t) { stage = st; text = t; save(); listener.changed(status()); }
    private static String[] model(String m) { for (String[] x : MODELS) if (x[0].equals(m)) return x; return MODELS[0]; }

    private void save() {
        SharedPreferences.Editor e = prefs().edit().putString("stage", stage).putString("text", text).putString("url", url)
                .putString("slug", slug).putString("mode", mode).putLong("startedAt", startedAt).putString("error", error);
        try { e.putString("skey", key.isEmpty() ? "" : seal(key)); } catch (Exception ignored) { e.putString("skey", ""); }
        e.apply();
    }
    private void restore() {
        SharedPreferences p = prefs();
        stage = p.getString("stage", "off"); text = p.getString("text", "Off"); url = p.getString("url", "");
        slug = p.getString("slug", ""); mode = p.getString("mode", "best"); startedAt = p.getLong("startedAt", 0);
        error = p.getString("error", ""); key = open(p.getString("skey", ""));
        boolean on = !"off".equals(stage) && !"ended".equals(stage) && !"error".equals(stage);
        if (on && (slug.isEmpty() || System.currentTimeMillis() - startedAt > (MAX_MIN + 10) * 60000L)) { stage = "ended"; text = "Ended"; url = ""; key = ""; save(); }
        else if (on) follow(gen);   // the app was closed while a session ran: pick it up again
    }

    // GPU hours this week (since Saturday 00:00 UTC, like Kaggle's quota), counted on this phone.
    private long weekStart() {
        Calendar c = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
        c.set(Calendar.HOUR_OF_DAY, 0); c.set(Calendar.MINUTE, 0); c.set(Calendar.SECOND, 0); c.set(Calendar.MILLISECOND, 0);
        while (c.get(Calendar.DAY_OF_WEEK) != Calendar.SATURDAY) c.add(Calendar.DAY_OF_MONTH, -1);
        return c.getTimeInMillis();
    }
    double weekHours() {
        long ws = weekStart();
        double h = prefs().getLong("weekStart", 0) == ws ? prefs().getFloat("weekHours", 0) : 0;
        boolean on = !"off".equals(stage) && !"ended".equals(stage) && !"error".equals(stage);
        if (on && startedAt > 0) h += (System.currentTimeMillis() - Math.max(startedAt, ws)) / 3600000.0;
        return h;
    }
    private void addWeek(long from, long to) {
        long ws = weekStart();
        float h = prefs().getLong("weekStart", 0) == ws ? prefs().getFloat("weekHours", 0) : 0;
        h += Math.max(0, to - Math.max(from, ws)) / 3600000f;
        prefs().edit().putLong("weekStart", ws).putFloat("weekHours", h).apply();
    }

    // ---------- start ----------
    String start(String m) {
        boolean on = !"off".equals(stage) && !"ended".equals(stage) && !"error".equals(stage);
        if (on) return "Kaggle Spy is already on.";
        if (!hasToken()) return "Add your Kaggle token first.";
        if (weekHours() + 0.5 > WEEK_CAP_H) return String.format(Locale.US, "Kaggle Spy used %.1f of its %.0f GPU hours this week. It opens again on Saturday.", weekHours(), WEEK_CAP_H);
        final int my = ++gen;
        mode = "fast".equals(m) ? "fast" : "best"; error = ""; url = ""; pct = -1;
        byte[] r = new byte[16]; new SecureRandom().nextBytes(r);
        StringBuilder hex = new StringBuilder(); for (byte b : r) hex.append(String.format("%02x", b));
        key = hex.toString();
        slug = "sherlock-spy-phone-" + new SimpleDateFormat("yyMMddHHmmss", Locale.US).format(new Date());
        startedAt = System.currentTimeMillis();
        set("queued", "Asking Kaggle for two GPUs");
        new Thread(() -> {
            try {
                String code = read(ctx.getAssets().open("spy-serve.py"));
                String[] md = model(mode);
                JSONObject p = new JSONObject().put("k", key).put("repo", md[1]).put("file", md[2]).put("ctx", 32768)
                        .put("idle_min", IDLE_MIN).put("max_min", MAX_MIN).put("mtp", true).put("dry", false);
                if (!code.contains("__SHERLOCK_PARAMS_B64__")) throw new Exception("the notebook code is missing in the app");
                code = code.replace("__SHERLOCK_PARAMS_B64__", Base64.encodeToString(p.toString().getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP));
                JSONObject body = new JSONObject()
                        .put("slug", user() + "/" + slug).put("newTitle", slug.replace('-', ' ')).put("text", code)
                        .put("language", "python").put("kernelType", "script").put("isPrivate", true)
                        .put("enableGpu", true).put("enableInternet", true).put("machineShape", "NvidiaTeslaT4")
                        .put("sessionTimeoutSeconds", (MAX_MIN + 5) * 60)
                        .put("datasetDataSources", new JSONArray()).put("kernelDataSources", new JSONArray())
                        .put("competitionDataSources", new JSONArray()).put("modelDataSources", new JSONArray()).put("categoryIds", new JSONArray());
                JSONObject res = kaggleCall("SaveKernel", body);
                if (res.optString("error", "").length() > 0) throw new Exception(res.optString("error"));
                if (my != gen) return;
                set("queued", "Waiting for Kaggle to give two GPUs");
                follow(my);
            } catch (Exception e) {
                if (my != gen) return;
                error = msg(e); url = ""; key = ""; set("error", "Could not start: " + error);
            }
        }).start();
        return "ok";
    }
    private static String msg(Exception e) { String s = e.getMessage(); return s == null ? e.getClass().getSimpleName() : s; }

    // ---------- follow: status poll + live log (tunnel address, progress, ready) ----------
    private static final Pattern EV = Pattern.compile("SHERLOCK (\\{.*\\})");
    private void follow(final int my) {
        new Thread(() -> {
            String owner = user();
            while (my == gen && !"ended".equals(stage) && !"error".equals(stage) && !"off".equals(stage)) {
                try {
                    String st = kaggleCall("GetKernelSessionStatus", new JSONObject().put("userName", owner).put("kernelSlug", slug)).optString("status", "").toUpperCase(Locale.US);
                    if (st.contains("COMPLETE") || st.contains("ERROR") || st.contains("CANCEL")) { finish(my, st.contains("ERROR") ? "Kaggle stopped it with an error" : "Ended"); return; }
                    if (st.contains("RUNNING")) {
                        if ("queued".equals(stage)) set("starting", "Kaggle is starting the machine");
                        readLog(my, owner);   // returns when the stream ends
                    }
                    if (System.currentTimeMillis() - startedAt > (MAX_MIN + 10) * 60000L) { finish(my, "Ended: time limit"); return; }
                    Thread.sleep(15000);
                } catch (InterruptedException ie) { return; }
                catch (Exception e) {
                    if (my != gen) return;
                    if (msg(e).contains("refused the token")) { error = msg(e); finish(my, error); return; }
                    try { Thread.sleep(20000); } catch (InterruptedException ie) { return; }
                }
            }
        }).start();
    }
    private void readLog(int my, String owner) throws Exception {
        HttpURLConnection c = kaggle("GET", API + "kernels/logs/stream/" + owner + "/" + slug);
        c.setRequestProperty("Accept", "text/event-stream, */*");
        c.setReadTimeout(120000);
        if (c.getResponseCode() >= 400) { c.disconnect(); return; }
        try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while (my == gen && (line = r.readLine()) != null) {
                String data = line;
                if (line.startsWith("data:")) { try { data = new JSONObject(line.substring(5).trim()).optString("data", ""); } catch (Exception ignored) { } }
                Matcher m = EV.matcher(data);
                while (m.find()) { try { onEvent(new JSONObject(m.group(1))); } catch (Exception ignored) { } }
            }
        } catch (java.net.SocketTimeoutException ignored) {
            // quiet for 2 minutes: fine, the loop reconnects
        } finally { c.disconnect(); }
    }
    private void onEvent(JSONObject ev) {
        String k = ev.optString("kind");
        switch (k) {
            case "gpus": set("starting", ev.optJSONArray("gpus") != null && ev.optJSONArray("gpus").length() > 0 ? "Got the GPUs" : "Started"); break;
            case "download": pct = ev.optDouble("pct", 0); set("download", String.format(Locale.US, "Downloading the model: %d%% of %.1f GB", Math.round(pct), ev.optDouble("of_gb", 0))); break;
            case "downloaded": pct = 100; set("download", "Model downloaded"); break;
            case "building": case "engine_retry": set("starting", "Building the engine on Kaggle (about 15 minutes)"); break;
            case "loading": pct = -1; set("loading", "Loading the model onto both GPUs"); break;
            case "tunnel": url = ev.optString("url", ""); save(); break;
            case "tunnel_lost": url = ""; set("starting", "Connection lost, reconnecting"); break;
            case "ready": if (ev.optString("url", "").length() > 0) url = ev.optString("url"); pct = -1; set("ready", "Ready. Ask anything."); break;
            case "error": error = ev.optString("message", "Error"); set("loading".equals(stage) ? "loading" : stage, error); break;
            case "done": finish(gen, "Ended: " + ev.optString("reason", "done")); break;
            default: break;
        }
    }

    // ---------- stop ----------
    String stop() {
        final String u = url, kk = key, s = slug, owner = user();
        final int my = gen;
        new Thread(() -> {
            boolean ok = false;
            if (!u.isEmpty() && !kk.isEmpty()) {
                try {
                    HttpURLConnection c = (HttpURLConnection) new URL(u + "/sherlock/stop").openConnection();
                    c.setRequestMethod("POST"); c.setConnectTimeout(15000); c.setReadTimeout(15000);
                    c.setRequestProperty("X-Sherlock-Key", kk); c.setDoOutput(true);
                    try (OutputStream o = c.getOutputStream()) { o.write(new byte[0]); }
                    ok = c.getResponseCode() == 200; c.disconnect();
                } catch (Exception ignored) { }
            }
            if (!ok && !s.isEmpty()) deleteKernel(owner, s);   // not ready yet, or unreachable: deleting ends the run
            else if (!s.isEmpty()) { try { Thread.sleep(60000); } catch (InterruptedException ignored) { } deleteKernel(owner, s); }
        }).start();
        finish(my, "Stopped");
        return "ok";
    }
    private void deleteKernel(String owner, String s) {
        try { kaggleCall("DeleteKernel", new JSONObject().put("userName", owner).put("kernelSlug", s)); } catch (Exception ignored) { }
    }
    private void finish(int my, String why) {
        if (my != gen) return;
        boolean wasOn = !"off".equals(stage) && !"ended".equals(stage) && !"error".equals(stage);
        gen++;
        if (wasOn && startedAt > 0) addWeek(startedAt, System.currentTimeMillis());
        final String s = slug, owner = user();
        url = ""; key = ""; pct = -1;
        set(error.isEmpty() || !why.equals(error) ? "ended" : "error", why);
        // Leave nothing on Kaggle: the finished notebook (its code held the session key) is deleted.
        if (!s.isEmpty() && !why.equals("Stopped")) new Thread(() -> deleteKernel(owner, s)).start();
    }

    // ---------- chat (no streaming: the phone shows and speaks the whole answer) ----------
    /** Returns {ok?"1":"0", text}. Never stores the words. */
    String[] chat(String messagesJson) {
        if (!"ready".equals(stage) || url.isEmpty() || key.isEmpty()) return new String[]{"0", "Kaggle Spy is not ready yet."};
        HttpURLConnection c = null;
        try {
            JSONArray in = new JSONArray(messagesJson), msgs = new JSONArray();
            msgs.put(new JSONObject().put("role", "system").put("content", SYSTEM));
            for (int i = Math.max(0, in.length() - 16); i < in.length(); i++) {
                JSONObject m = in.getJSONObject(i);
                String role = "assistant".equals(m.optString("role")) ? "assistant" : "user";
                String t = m.optString("content", ""); if (t.length() > 6000) t = t.substring(0, 6000);
                msgs.put(new JSONObject().put("role", role).put("content", t));
            }
            JSONObject body = new JSONObject().put("messages", msgs).put("stream", false).put("temperature", 0.7).put("top_p", 0.9).put("max_tokens", 1500)
                    .put("chat_template_kwargs", new JSONObject().put("enable_thinking", false));
            c = (HttpURLConnection) new URL(url + "/v1/chat/completions").openConnection();
            c.setRequestMethod("POST"); c.setConnectTimeout(20000); c.setReadTimeout(300000); c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json"); c.setRequestProperty("X-Sherlock-Key", key);
            try (OutputStream o = c.getOutputStream()) { o.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
            int code = c.getResponseCode();
            String r = read(code < 400 ? c.getInputStream() : c.getErrorStream());
            if (code == 401) return new String[]{"0", "Kaggle Spy refused the key. Stop it and connect again."};
            if (code >= 400) return new String[]{"0", "Kaggle Spy answered " + code + ". It may be stopping."};
            String t = new JSONObject(r).getJSONArray("choices").getJSONObject(0).getJSONObject("message").optString("content", "").trim();
            return new String[]{"1", t.isEmpty() ? "(no answer)" : t};
        } catch (Exception e) {
            return new String[]{"0", "Could not reach Kaggle Spy: " + msg(e)};
        } finally { if (c != null) c.disconnect(); }
    }
}
