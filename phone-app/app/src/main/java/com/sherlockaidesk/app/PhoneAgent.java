// Sherlock does a task inside any app, step by step (2026-11-22, Claude Code).
// Each step: read the screen (SherlockHands), ask a free cloud AI for ONE next step, do it, look again.
// Used when no ready-made action fits, e.g. "send hi to Ali on WhatsApp" or "turn on Bluetooth".
// Safety:
//  - never works inside banking / payment apps (it stops and says so);
//  - before tapping Send, Pay, Buy, Delete, Call, Post ... it asks Yes / No on the small card and waits;
//  - at most 15 steps; the Stop button on the card ends it at once.
// Note: the screen text goes to the free cloud AIs (as the questions do). Password fields are never read.
package com.sherlockaidesk.app;

import android.os.Handler;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

final class PhoneAgent {
    private PhoneAgent() { }

    static volatile boolean running = false, stop = false;
    private static volatile int answer = 0;   // 0 waiting, 1 yes, -1 no

    private static final Pattern RISKY = Pattern.compile("(?i)\\b(send|pay|payment|buy|purchase|order|place order|checkout|delete|remove|uninstall|erase|reset|transfer|confirm|post|publish|call|book|subscribe|sign out|log ?out)\\b");
    private static final String[] MONEY_APPS = {"bank", "upi", "paytm", "phonepe", "nbu.paisa", "bhim", "wallet", "sbi", "hdfc", "icici", "axis", "kotak", "zerodha", "groww", "angelone", "upstox", "mobikwik", "cred"};

    private static final String RULES =
        "You control the user's Android phone to reach a goal. Each turn you get the goal, the steps done so far, "
        + "and the screen now: a list of items with id, text and kind (button, input or text).\n"
        + "Reply with ONE JSON object only, nothing else. One of:\n"
        + "{\"step\":\"open_app\",\"name\":\"WhatsApp\"}\n"
        + "{\"step\":\"tap\",\"id\":12}\n"
        + "{\"step\":\"type\",\"id\":7,\"text\":\"hello\"}   (writes into an input box)\n"
        + "{\"step\":\"scroll\",\"dir\":\"down\"}   (or \"up\")\n"
        + "{\"step\":\"back\"}  {\"step\":\"home\"}  {\"step\":\"notifications\"}  {\"step\":\"quick_settings\"}\n"
        + "{\"step\":\"wait\"}\n"
        + "{\"step\":\"done\",\"say\":\"one short plain sentence about what you did\"}\n"
        + "{\"step\":\"fail\",\"say\":\"one short plain sentence: why not\"}\n"
        + "Rules: one step at a time. Use only ids from the CURRENT screen. If the goal is reached, reply done. "
        + "To send a message: open the chat, type into the message box, then tap the send button. "
        + "After you typed the message, do NOT type it again: the next step is to tap the button called Send. "
        + "Do not explain or think out loud: your whole reply is the one JSON object. "
        + "In WhatsApp, \"myself\" or \"me\" means the chat marked (You) / Message yourself. To find a chat, tap the search button and type the name. "
        + "Never pay, buy or delete anything unless the goal clearly says so. "
        + "Do not repeat the same step more than twice; try another way, or fail.";

    /** Starts the task in the background. Returns at once with what to tell the user. */
    static String start(MainActivity a, String goal) {
        if (goal == null || goal.trim().isEmpty()) return "error: What should I do?";
        if (running) return "error: I am still doing the last task. Say stop to end it.";
        SherlockHands h = SherlockHands.me;
        if (h == null) { a.openHandsSettings(); return "error: First turn on my screen helper: in Accessibility, tap Sherlock and turn it on. I opened that page for you."; }
        running = true; stop = false;
        Learning.init(a);
        new Thread(() -> {
            String said;
            List<String> done = new ArrayList<>();
            boolean[] ok = {false};
            try { said = loop(a, goal.trim(), done, ok); } catch (Exception e) { said = "I stopped because something went wrong."; }
            // (2026-11-22 v2) Learn from it: a recipe when it worked, a lesson when it did not.
            Learning.logTask(goal.trim(), ok[0], done, said);   // for the laptop coach
            if (ok[0]) Learning.saveSkill(goal.trim(), done);
            else {
                StringBuilder s = new StringBuilder(said);
                if (!done.isEmpty()) s.append(" Steps were: ").append(String.join(" -> ", done.subList(Math.max(0, done.size() - 5), done.size())));
                Learning.saveMistake(goal.trim(), s.toString());
            }
            running = false;
            SherlockHands hh = SherlockHands.me;
            if (hh != null) hh.hideCard();
            a.agentDone(goal.trim(), said);
        }).start();
        return "ok: Working on it.";
    }

    static void stopNow() { stop = true; answer = -1; }

    private static String loop(MainActivity a, String goal, List<String> done, boolean[] ok) throws Exception {
        Handler ui = new Handler(Looper.getMainLooper());
        String learned = Learning.hint(goal) + Learning.agentTips();   // a recipe that worked before, mistakes to avoid, the laptop coach's advice
        Thread.sleep(900);   // let Sherlock finish saying "Working on it" before leaving the app
        for (int step = 1; step <= 15; step++) {
            if (stop) return "Stopped.";
            SherlockHands h = SherlockHands.me;
            if (h == null) return "The screen helper was turned off, so I stopped.";
            h.card("Step " + step + ": " + goal, false, null, null, PhoneAgent::stopNow);
            String screen = h.screen();
            String app = new JSONObject(screen).optString("app", "").toLowerCase(Locale.ROOT);
            for (String m : MONEY_APPS) if (app.contains(m)) return "This is a banking or payment app, so I stop here. Please do this part yourself.";

            StringBuilder u = new StringBuilder("Goal: ").append(goal).append(learned).append("\nSteps done so far:");
            if (done.isEmpty()) u.append(" none");
            for (String d : done) u.append("\n- ").append(d);
            // The free AIs like to repeat a step that does nothing. Say so plainly.
            int n = done.size();
            if (n >= 2 && done.get(n - 1).equals(done.get(n - 2)))
                u.append("\nWARNING: your last two steps were the same (").append(done.get(n - 1))
                 .append("). Do NOT repeat it. Look at the screen items below and pick a different step, for example tap the item that matches the goal.");
            if (n >= 4 && done.get(n - 1).equals(done.get(n - 2)) && done.get(n - 2).equals(done.get(n - 3)) && done.get(n - 3).equals(done.get(n - 4)))
                return "I got stuck repeating the same step, so I stopped. Please try saying it another way.";
            u.append("\nScreen now: ").append(screen.length() > 9000 ? screen.substring(0, 9000) : screen);
            JSONArray msgs = new JSONArray()
                    .put(new JSONObject().put("role", "system").put("content", RULES))
                    .put(new JSONObject().put("role", "user").put("content", u.toString()));
            String[] r = FreeAi.ask(msgs.toString());
            if (stop) return "Stopped.";
            if (r[0] == null) return "No free AI answered, so I stopped. Check the internet.";
            android.util.Log.i("Sherlock", "agent step " + step + " app=" + app + " ai(" + r[1] + "): " + (r[0].length() > 300 ? r[0].substring(0, 300) : r[0]));
            JSONObject s = firstJson(r[0]);
            if (s == null) { done.add("(the AI gave no step)"); continue; }
            String kind = s.optString("step", "").toLowerCase(Locale.ROOT);
            String did;
            switch (kind) {
                case "done": ok[0] = true; return s.optString("say", "Done.");
                case "fail": return s.optString("say", "I could not do that.");
                case "open_app": {
                    String res = PhoneActions.run(a, ui, new JSONObject().put("do", "open_app").put("name", s.optString("name", "")));
                    did = "open_app " + s.optString("name", "") + (res.startsWith("ok") ? "" : " (failed: " + res + ")");
                    break;
                }
                case "tap": {
                    int id = s.optInt("id", -1);
                    String label = h.labelOf(id);
                    if (RISKY.matcher(label).find() && !confirm(a, h, "Shall I press \"" + label + "\"?")) return stop ? "Stopped." : "OK, I did not press " + label + ".";
                    did = "tap " + id + " \"" + label + "\"" + (h.tap(id) ? "" : " (did not work)");
                    break;
                }
                case "type": {
                    String text = s.optString("text", "");
                    String again = "type \"" + text + "\"";
                    if (!done.isEmpty() && done.get(done.size() - 1).startsWith(again)) {
                        done.add(again + " was already done: the text is in the box. Now tap the Send button.");
                        continue;
                    }
                    did = "type \"" + text + "\" into " + s.optInt("id", -1) + (h.type(s.optInt("id", -1), text) ? "" : " (did not work)");
                    break;
                }
                case "scroll": did = "scroll " + s.optString("dir", "down") + (h.scroll(!"up".equals(s.optString("dir", "down"))) ? "" : " (did not work)"); break;
                case "back": case "home": case "notifications": case "quick_settings": did = kind + (h.global(kind) ? "" : " (did not work)"); break;
                case "wait": did = "wait"; Thread.sleep(1500); break;
                default: did = "(unknown step: " + kind + ")";
            }
            done.add(did);
            android.util.Log.i("Sherlock", "agent did: " + did);
            Thread.sleep(1700);   // let the app react before looking again
        }
        return "I tried 15 steps and did not finish. Please check the screen.";
    }

    // Asks on the card and out loud, then waits up to 60 seconds for Yes or No.
    private static boolean confirm(MainActivity a, SherlockHands h, String q) throws InterruptedException {
        answer = 0;
        h.card(q, true, () -> { answer = 1; android.util.Log.i("Sherlock", "agent confirm: Yes tapped"); }, () -> { answer = -1; android.util.Log.i("Sherlock", "agent confirm: No tapped"); }, null);
        android.util.Log.i("Sherlock", "agent confirm asked: " + q);
        a.sayOut(q);
        for (int i = 0; i < 600 && answer == 0 && !stop; i++) Thread.sleep(100);
        android.util.Log.i("Sherlock", "agent confirm result: " + (answer == 1 && !stop ? "yes" : answer == 0 ? "no answer (timeout)" : "no"));
        return answer == 1 && !stop;
    }

    // The free AIs sometimes think out loud before (or instead of) the JSON. Take the LAST {"step": ...} object
    // in the answer, found by counting braces (and skipping braces inside quoted text).
    static JSONObject firstJson(String text) {
        java.util.regex.Matcher m = Pattern.compile("\\{\\s*\"step\"").matcher(text);
        int start = -1;
        while (m.find()) start = m.start();
        if (start < 0) return null;
        int depth = 0;
        boolean inStr = false, esc = false;
        for (int i = start; i < text.length(); i++) {
            char c = text.charAt(i);
            if (inStr) { if (esc) esc = false; else if (c == '\\') esc = true; else if (c == '"') inStr = false; continue; }
            if (c == '"') inStr = true;
            else if (c == '{') depth++;
            else if (c == '}' && --depth == 0) {
                try { return new JSONObject(text.substring(start, i + 1)); } catch (Exception e) { return null; }
            }
        }
        return null;
    }
}
