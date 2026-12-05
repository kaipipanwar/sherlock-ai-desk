// Phone Sherlock learns and gets smarter over time (2026-11-22, Claude Code).
// Everything stays in the app's private storage on the phone. Four kinds of learning:
//  1. Skills   - when a step-by-step task works, its steps are kept as a recipe. A similar task later
//                gets the recipe as a hint, so Sherlock needs fewer steps and makes fewer mistakes.
//  2. Mistakes - when a task fails, is stopped, or the user says "no, that's wrong", a short lesson is kept
//                and shown to the AI next time, so it does not do the same wrong thing again.
//  3. Facts    - things the user tells Sherlock about himself (names, preferences, corrections).
//                They go into every question to the AI.
//  4. Best AI  - each free AI gets a score (answers that worked, failures, speed). The best one is asked first,
//                with a little exploring so a newly good AI can climb (like Thompson sampling on the laptop).
package com.sherlockaidesk.app;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Random;
import java.util.Set;

final class Learning {
    private Learning() { }

    private static Context app;
    private static final Random rnd = new Random();
    static void init(Context c) { if (app == null && c != null) app = c.getApplicationContext(); }
    private static SharedPreferences p() { return app.getSharedPreferences("learn", Context.MODE_PRIVATE); }
    private static JSONArray list(String k) { try { return new JSONArray(p().getString(k, "[]")); } catch (Exception e) { return new JSONArray(); } }
    private static void put(String k, JSONArray a) { p().edit().putString(k, a.toString()).apply(); }

    // ---------- words, to find "similar" tasks ----------
    private static final Set<String> SMALL = new HashSet<>(Arrays.asList("a", "an", "the", "to", "on", "in", "of", "and", "my", "me", "please", "for", "it", "is", "with", "at", "can", "you"));
    private static Set<String> words(String s) {
        Set<String> w = new HashSet<>();
        for (String x : s.toLowerCase(Locale.ROOT).split("[^a-z0-9]+")) if (x.length() > 1 && !SMALL.contains(x)) w.add(x);
        return w;
    }
    private static double alike(String a, String b) {
        Set<String> x = words(a), y = words(b);
        if (x.isEmpty() || y.isEmpty()) return 0;
        Set<String> both = new HashSet<>(x); both.retainAll(y);
        Set<String> any = new HashSet<>(x); any.addAll(y);
        return (double) both.size() / any.size();
    }

    // ---------- 1. skills ----------
    /** A task worked: keep its steps (without the screen ids, which change) as a recipe. */
    static synchronized void saveSkill(String goal, List<String> done) {
        if (app == null) return;
        List<String> steps = new ArrayList<>();
        for (String d : done) {
            if (d.contains("did not work") || d.contains("failed") || d.startsWith("(") || d.contains("already done")) continue;
            steps.add(d.replaceFirst("^(tap|type \"[^\"]*\" into) \\d+", "$1").replaceAll(" into$", ""));
        }
        if (steps.isEmpty()) return;
        try {
            JSONArray all = list("skills"), out = new JSONArray();
            int uses = 1;
            for (int i = 0; i < all.length(); i++) {
                JSONObject s = all.getJSONObject(i);
                // The same task (also when the AI words it a little differently, e.g. "navigate" for "go to"): replace it.
                if (alike(s.optString("goal"), goal) >= 0.65) { uses += s.optInt("uses", 1); continue; }
                out.put(s);
            }
            out.put(new JSONObject().put("goal", goal).put("steps", new JSONArray(steps)).put("uses", uses).put("t", System.currentTimeMillis()));
            while (out.length() > 60) out.remove(0);
            put("skills", out);
        } catch (Exception ignored) { }
    }

    /** A task failed or was stopped: keep one short lesson. */
    static synchronized void saveMistake(String goal, String note) {
        if (app == null || note == null || note.trim().isEmpty()) return;
        try {
            JSONArray all = list("mistakes");
            all.put(new JSONObject().put("goal", goal == null ? "" : goal).put("note", note.length() > 300 ? note.substring(0, 300) : note).put("t", System.currentTimeMillis()));
            while (all.length() > 60) all.remove(0);
            put("mistakes", all);
        } catch (Exception ignored) { }
    }

    /** What the agent should know before it starts this goal: a recipe that worked, and mistakes to avoid. */
    static synchronized String hint(String goal) {
        if (app == null) return "";
        StringBuilder h = new StringBuilder();
        try {
            JSONArray sk = list("skills");
            JSONObject best = null; double bestA = 0.5;
            for (int i = 0; i < sk.length(); i++) { double a = alike(sk.getJSONObject(i).optString("goal"), goal); if (a >= bestA) { bestA = a; best = sk.getJSONObject(i); } }
            if (best != null) {
                h.append("\nA similar task worked before (\"").append(best.optString("goal")).append("\") with these steps: ");
                JSONArray st = best.getJSONArray("steps");
                for (int i = 0; i < st.length(); i++) h.append(i == 0 ? "" : " -> ").append(st.getString(i));
                h.append(". Follow the same way, but use the ids from the CURRENT screen.");
            }
            JSONArray mk = list("mistakes");
            int n = 0;
            for (int i = mk.length() - 1; i >= 0 && n < 3; i--) {
                JSONObject m = mk.getJSONObject(i);
                if (alike(m.optString("goal"), goal) >= 0.4) { h.append("\nLast time this went wrong: ").append(m.optString("note")); n++; }
            }
        } catch (Exception ignored) { }
        return h.toString();
    }

    // ---------- 3. facts and chat mistakes (from the phone page) ----------
    static synchronized void addFact(String fact) {
        if (app == null || fact == null) return;
        String f = fact.trim().replaceAll("\\s+", " ");
        if (f.length() < 3 || f.length() > 200) return;
        try {
            JSONArray all = list("facts"), out = new JSONArray();
            for (int i = 0; i < all.length(); i++) if (alike(all.getString(i), f) < 0.7) out.put(all.getString(i));   // a newer fact replaces an old one like it
            out.put(f);
            while (out.length() > 50) out.remove(0);
            put("facts", out);
        } catch (Exception ignored) { }
    }

    static synchronized void forget() { if (app != null) p().edit().remove("facts").remove("skills").remove("mistakes").remove("tasks").remove("coach").apply(); }

    // ---------- (2026-11-22 v3) the laptop coach ----------
    // Every task is logged (goal, worked or not, steps, what Sherlock said). The phone sends a report to the laptop
    // (through the Obsidian phone vault sync). Laptop Sherlock studies it once a day with a big AI model and sends
    // back advice: rules for chat, rules for tasks, better recipes and facts. applyCoach() takes that advice in.
    static synchronized void logTask(String goal, boolean ok, List<String> steps, String said) {
        if (app == null) return;
        try {
            JSONArray all = list("tasks");
            all.put(new JSONObject().put("goal", goal).put("ok", ok).put("steps", new JSONArray(steps)).put("said", said).put("t", System.currentTimeMillis()));
            while (all.length() > 40) all.remove(0);
            put("tasks", all);
        } catch (Exception ignored) { }
    }

    /** Everything the laptop coach needs, as JSON. chat = the recent phone chat (private lines already removed by the page). */
    static synchronized String report(String chat) {
        try {
            JSONObject o = new JSONObject();
            o.put("made", new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US).format(new java.util.Date()));
            o.put("facts", list("facts")).put("skills", list("skills")).put("mistakes", list("mistakes")).put("tasks", list("tasks"));
            o.put("ais", aiTable()).put("coach_used", p().getString("coachDate", ""));
            try { o.put("chat", new JSONArray(chat == null ? "[]" : chat)); } catch (Exception e) { o.put("chat", new JSONArray()); }
            return o.toString(1);
        } catch (Exception e) { return "{}"; }
    }

    /** Takes in the laptop coach's advice (the ```json block of its note). Returns true when something new was applied. */
    static synchronized boolean applyCoach(String note) {
        if (app == null || note == null) return false;
        int a = note.indexOf("```json"), b = a < 0 ? -1 : note.indexOf("```", a + 7);
        if (a < 0 || b < 0) return false;
        try {
            JSONObject c = new JSONObject(note.substring(a + 7, b).trim());
            String date = c.optString("date", "");
            if (date.isEmpty() || date.equals(p().getString("coachDate", ""))) return false;   // already applied
            JSONObject keep = new JSONObject();
            keep.put("tips", cap(c.optJSONArray("tips"), 12, 220)).put("agent_tips", cap(c.optJSONArray("agent_tips"), 12, 220)).put("date", date);
            p().edit().putString("coach", keep.toString()).putString("coachDate", date).apply();
            JSONArray facts = c.optJSONArray("facts");
            if (facts != null) for (int i = 0; i < Math.min(10, facts.length()); i++) addFact(facts.optString(i));
            JSONArray drop = c.optJSONArray("drop_facts");
            if (drop != null && drop.length() > 0) {
                JSONArray all = list("facts"), out = new JSONArray();
                for (int i = 0; i < all.length(); i++) {
                    boolean bad = false;
                    for (int j = 0; j < drop.length(); j++) if (alike(all.getString(i), drop.optString(j)) >= 0.8) bad = true;
                    if (!bad) out.put(all.getString(i));
                }
                put("facts", out);
            }
            JSONArray fix = c.optJSONArray("skills");
            if (fix != null) for (int i = 0; i < Math.min(10, fix.length()); i++) {
                JSONObject s = fix.optJSONObject(i);
                if (s == null || s.optJSONArray("steps") == null) continue;
                List<String> st = new ArrayList<>();
                for (int k = 0; k < s.getJSONArray("steps").length(); k++) st.add(s.getJSONArray("steps").optString(k));
                saveSkill(s.optString("goal"), st);
            }
            return true;
        } catch (Exception e) { return false; }
    }

    private static JSONArray cap(JSONArray in, int n, int len) {
        JSONArray out = new JSONArray();
        if (in != null) for (int i = 0; i < in.length() && out.length() < n; i++) { String s = in.optString(i).trim(); if (!s.isEmpty()) out.put(s.length() > len ? s.substring(0, len) : s); }
        return out;
    }

    /** The coach's rules for the step-by-step agent (PhoneAgent). */
    static synchronized String agentTips() {
        if (app == null) return "";
        try {
            JSONArray t = new JSONObject(p().getString("coach", "{}")).optJSONArray("agent_tips");
            if (t == null || t.length() == 0) return "";
            StringBuilder s = new StringBuilder("\nAdvice from laptop Sherlock (follow it):");
            for (int i = 0; i < t.length(); i++) s.append("\n- ").append(t.optString(i));
            return s.toString();
        } catch (Exception e) { return ""; }
    }

    /** For the page: facts, recent mistakes and counts. */
    static synchronized String memory() {
        if (app == null) return "{}";
        try {
            JSONArray mk = list("mistakes"), recent = new JSONArray();
            for (int i = Math.max(0, mk.length() - 8); i < mk.length(); i++) {
                JSONObject m = mk.getJSONObject(i);
                recent.put((m.optString("goal").isEmpty() ? "" : "\"" + m.optString("goal") + "\": ") + m.optString("note"));
            }
            JSONObject coach; try { coach = new JSONObject(p().getString("coach", "{}")); } catch (Exception e) { coach = new JSONObject(); }
            return new JSONObject().put("facts", list("facts")).put("mistakes", recent)
                    .put("skills", list("skills").length()).put("mistakeCount", mk.length()).put("ais", aiTable())
                    .put("coachTips", coach.optJSONArray("tips") == null ? new JSONArray() : coach.optJSONArray("tips")).put("coachDate", coach.optString("date", "")).toString();
        } catch (Exception e) { return "{}"; }
    }

    static synchronized int[] counts() {
        if (app == null) return new int[]{0, 0, 0};
        return new int[]{list("skills").length(), list("facts").length(), list("mistakes").length()};
    }

    // ---------- 4. which free AI to ask first ----------
    static synchronized void aiResult(String name, boolean ok, long ms) {
        if (app == null) return;
        try {
            JSONObject all = new JSONObject(p().getString("ais", "{}"));
            JSONObject a = all.optJSONObject(name);
            if (a == null) a = new JSONObject();
            a.put("ok", a.optInt("ok") + (ok ? 1 : 0)).put("fail", a.optInt("fail") + (ok ? 0 : 1));
            if (ok) a.put("ms", a.has("ms") ? Math.round(a.optLong("ms") * 0.8 + ms * 0.2) : ms);   // a moving average of the speed
            all.put(name, a);
            p().edit().putString("ais", all.toString()).apply();
        } catch (Exception ignored) { }
    }

    /** The order to try the AIs in: a random draw from each AI's success rate (so good ones usually win,
     *  but others still get a chance), minus a small penalty for slow answers. */
    static synchronized int[] aiOrder(String[] names) {
        double[] score = new double[names.length];
        JSONObject all;
        try { all = new JSONObject(app == null ? "{}" : p().getString("ais", "{}")); } catch (Exception e) { all = new JSONObject(); }
        for (int i = 0; i < names.length; i++) {
            JSONObject a = all.optJSONObject(names[i]);
            int ok = a == null ? 0 : a.optInt("ok"), fail = a == null ? 0 : a.optInt("fail");
            long ms = a == null ? 8000 : a.optLong("ms", 8000);
            score[i] = beta(ok + 1, fail + 1) - Math.min(0.25, ms / 80000.0) - i * 0.001;   // the old order breaks ties
        }
        Integer[] idx = new Integer[names.length];
        for (int i = 0; i < idx.length; i++) idx[i] = i;
        Arrays.sort(idx, (x, y) -> Double.compare(score[y], score[x]));
        int[] out = new int[idx.length];
        for (int i = 0; i < idx.length; i++) out[i] = idx[i];
        return out;
    }

    private static JSONObject aiTable() {
        try { return new JSONObject(p().getString("ais", "{}")); } catch (Exception e) { return new JSONObject(); }
    }

    // A random number from a Beta(a, b) distribution, made from two Gamma draws (a, b are whole numbers here).
    private static double beta(int a, int b) { double x = gamma(Math.min(a, 200)), y = gamma(Math.min(b, 200)); return x / (x + y); }
    private static double gamma(int k) { double s = 0; for (int i = 0; i < k; i++) s -= Math.log(1 - rnd.nextDouble()); return s; }
}
