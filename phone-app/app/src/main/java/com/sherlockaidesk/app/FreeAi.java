// Free cloud AIs that need NO key (2026-11-22, Claude Code).
// The same keyless AIs Sherlock uses on the laptop (control-center/main.cjs, "Keyless free AIs" note).
// No key, no secret: nothing private lives in the app. They are anonymous, so the phone page never sends
// health or money words to them (see PRIVATE in phone.src.html).
// It tries them one by one until one gives a real answer. One that just failed or said "too many" rests for a minute.
package com.sherlockaidesk.app;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

final class FreeAi {
    private FreeAi() { }

    // name, address, model. Big (550B) and fast ones first.
    private static final String[][] AIS = {
        {"Kilo", "https://ai-gateway.kilo.ai/api/v1/chat/completions", "nvidia/nemotron-3.5-lightning:free"},
        {"Blockrun", "https://blockrun.ai/api/v1/chat/completions", "nvidia/nemotron-3-ultra-550b"},
        {"LLM7", "https://api.llm7.io/v1/chat/completions", "default"},
        {"Pollinations", "https://text.pollinations.ai/openai", "openai-fast"},
        {"Vireonix", "https://vireonix.ai/v1/chat/completions", "auto"},
        {"free.ai", "https://api.free.ai/v1/chat/completions", "qwen7b"},
        {"APIsFreeLLM", "https://api.apisfreellm.com/v1/chat/completions", "free-ai"},
    };
    private static final long[] restUntil = new long[AIS.length];
    private static volatile int lastGood = 0;

    /** Returns {answer, who, problem}. answer is null when no AI answered. */
    static String[] ask(String messagesJson) {
        JSONArray messages;
        try {
            messages = new JSONArray(messagesJson);
            if (messages.length() == 0 || messages.length() > 40 || messagesJson.length() > 40_000) return new String[]{null, null, "That message is too long for the free AIs."};
        } catch (Exception e) { return new String[]{null, null, "The message was not readable."}; }

        // (2026-12-02) No internet: the AI on this phone (if it runs) answers first.
        if (!online()) {
            String[] p = askOnPhone(messages);
            if (p[0] != null) return p;
        }
        String[] cloud = askCloud(messages);
        if (cloud[0] != null) return cloud;
        // Cloud failed (maybe the signal dropped): the on-phone AI is the last try.
        String[] p2 = askOnPhone(messages);
        return p2[0] != null ? p2 : cloud;
    }

    private static String[] askCloud(JSONArray messages) {
        // (2026-11-22 v2) The order is learned: the AI with the best record (answers, failures, speed) goes first.
        String[] names = new String[AIS.length];
        for (int k = 0; k < AIS.length; k++) names[k] = AIS[k][0];
        for (int i : Learning.aiOrder(names)) {
            if (System.currentTimeMillis() < restUntil[i]) continue;
            long t0 = System.currentTimeMillis();
            String a = call(AIS[i], messages, i);
            boolean ok = a != null && !a.isEmpty();
            Learning.aiResult(AIS[i][0], ok, System.currentTimeMillis() - t0);
            if (ok) { lastGood = i; return new String[]{a, AIS[i][0], null}; }
        }
        return new String[]{null, null, "No free AI answered. Check the internet and try again in a minute."};
    }

    // ---------- (2026-12-02) On-phone AI: a model that runs ON this phone (Termux), offline and private ----------
    // Only 127.0.0.1 (this phone itself) is ever contacted. Nothing leaves the phone.
    private static android.content.Context appCtx;
    static void init(android.content.Context c) { if (appCtx == null && c != null) appCtx = c.getApplicationContext(); }

    private static boolean online() {
        try {
            if (appCtx == null) return true;
            android.net.ConnectivityManager cm = (android.net.ConnectivityManager) appCtx.getSystemService(android.content.Context.CONNECTIVITY_SERVICE);
            android.net.NetworkInfo ni = cm == null ? null : cm.getActiveNetworkInfo();
            return ni != null && ni.isConnected();
        } catch (Exception e) { return true; }   // cannot tell: assume online, keep today's behaviour
    }

    // kind: "openai" = /v1/chat/completions on that port, "ollama" = Ollama's /api/chat
    private static final String[][] PHONE_PROBES = {
        {"8080", "/v1/models", "openai"},
        {"11434", "/api/tags", "ollama"},
        {"8000", "/v1/models", "openai"},
        {"1234", "/v1/models", "openai"},
    };
    private static volatile String phonePort = null, phoneKind = null, phoneModel = null;
    private static volatile long phoneCheckedAt = 0;

    /** Looks for the on-phone AI (cached 60 s). Call from a background thread only. Returns the model id or null. */
    static synchronized String phoneModel() {
        long now = System.currentTimeMillis();
        if (now - phoneCheckedAt < 60_000) return phoneModel;
        phoneCheckedAt = now;
        phonePort = phoneKind = phoneModel = null;
        for (String[] p : PHONE_PROBES) {
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL("http://127.0.0.1:" + p[0] + p[1]).openConnection();
                c.setConnectTimeout(300);
                c.setReadTimeout(300);
                if (c.getResponseCode() != 200) continue;
                JSONObject j = new JSONObject(read(c.getInputStream()));
                JSONArray list = p[2].equals("ollama") ? j.optJSONArray("models") : j.optJSONArray("data");
                if (list == null || list.length() == 0) continue;
                JSONObject first = list.getJSONObject(0);
                String id = p[2].equals("ollama") ? first.optString("name", "") : first.optString("id", "");
                if (id.isEmpty()) continue;
                phonePort = p[0]; phoneKind = p[2]; phoneModel = id;
                break;
            } catch (Exception ignored) {
            } finally {
                if (c != null) c.disconnect();
            }
        }
        return phoneModel;
    }

    /** JSON for the page: {"on":true,"model":"..."} or {"on":false}. Network on a background thread only. */
    static String phoneStatus() {
        String m = phoneModel();
        try { return new JSONObject().put("on", m != null).put("model", m == null ? "" : m).toString(); }
        catch (Exception e) { return "{\"on\":false}"; }
    }

    /** Private words go here and nowhere else. Returns {answer, who, problem}. */
    static String[] askPrivate(String messagesJson) {
        JSONArray messages;
        try {
            messages = new JSONArray(messagesJson);
            if (messages.length() == 0 || messages.length() > 40 || messagesJson.length() > 40_000) return new String[]{null, null, "That message is too long."};
        } catch (Exception e) { return new String[]{null, null, "The message was not readable."}; }
        String[] r = askOnPhone(messages);
        if (r[0] == null && r[2] == null) r[2] = "The on-phone AI is off.";
        return r;
    }

    private static String[] askOnPhone(JSONArray messages) {
        String model = phoneModel();
        if (model == null) return new String[]{null, null, "The on-phone AI is off."};
        HttpURLConnection c = null;
        try {
            JSONObject body = new JSONObject();
            body.put("model", model);
            body.put("messages", messages);
            body.put("stream", false);
            String path;
            if ("ollama".equals(phoneKind)) {
                path = "/api/chat";
                body.put("options", new JSONObject().put("temperature", 0.4).put("num_predict", 600));
            } else {
                path = "/v1/chat/completions";
                body.put("max_tokens", 600);
                body.put("temperature", 0.4);
            }
            byte[] out = body.toString().getBytes(StandardCharsets.UTF_8);
            c = (HttpURLConnection) new URL("http://127.0.0.1:" + phonePort + path).openConnection();
            c.setConnectTimeout(1000);
            c.setReadTimeout(120_000);   // a phone is slow
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            try (OutputStream os = c.getOutputStream()) { os.write(out); }
            if (c.getResponseCode() != 200) { phoneCheckedAt = 0; return new String[]{null, null, "The on-phone AI gave an error."}; }
            JSONObject j = new JSONObject(read(c.getInputStream()));
            String a = "ollama".equals(phoneKind)
                    ? j.getJSONObject("message").optString("content", "")
                    : j.getJSONArray("choices").getJSONObject(0).getJSONObject("message").optString("content", "");
            a = a.replaceAll("(?s)<think>.*?</think>", "").trim();
            if (a.isEmpty()) return new String[]{null, null, "The on-phone AI gave an empty answer."};
            return new String[]{a, "On-phone AI", null};
        } catch (Exception e) {
            phoneCheckedAt = 0;   // look again next time
            return new String[]{null, null, "The on-phone AI did not answer."};
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private static String call(String[] ai, JSONArray messages, int i) {
        HttpURLConnection c = null;
        try {
            JSONObject body = new JSONObject();
            body.put("model", ai[2]);
            body.put("messages", messages);
            body.put("max_tokens", 1500);   // Kilo's model thinks first; a small limit leaves an empty answer
            body.put("temperature", 0.4);
            byte[] out = body.toString().getBytes(StandardCharsets.UTF_8);
            c = (HttpURLConnection) new URL(ai[1]).openConnection();
            c.setConnectTimeout(6000);
            c.setReadTimeout(30000);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("User-Agent", "Sherlock-phone/1.2");
            try (OutputStream os = c.getOutputStream()) { os.write(out); }
            int code = c.getResponseCode();
            if (code == 429 || code >= 500) { restUntil[i] = System.currentTimeMillis() + 60_000; return null; }
            if (code != 200) { restUntil[i] = System.currentTimeMillis() + 5 * 60_000; return null; }
            String text = read(c.getInputStream());
            JSONObject msg = new JSONObject(text).getJSONArray("choices").getJSONObject(0).getJSONObject("message");
            String a = msg.optString("content", "");
            a = a.replaceAll("(?s)<think>.*?</think>", "").trim();
            return a;
        } catch (Exception e) {
            restUntil[i] = System.currentTimeMillis() + 60_000;
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private static String read(InputStream in) throws Exception {
        try (InputStream is = in; ByteArrayOutputStream b = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n, total = 0;
            while ((n = is.read(buf)) > 0) { b.write(buf, 0, n); total += n; if (total > 2_000_000) break; }
            return b.toString("UTF-8");
        }
    }
}
