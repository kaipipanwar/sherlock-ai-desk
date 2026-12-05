// Sherlock's hands on the phone (2026-11-22, Claude Code).
// An Android accessibility service: it can read what is on the screen, tap, type, scroll, and press
// Back / Home / Recents / Notifications / Lock / Screenshot. PhoneAgent uses it to do tasks step by step
// inside any app ("send hi to Ali on WhatsApp", "turn on Bluetooth" ...).
// The user turns it on once: Settings > Accessibility > Sherlock. He can turn it off there at any time.
// Safety: password fields are never read; PhoneAgent asks Yes/No (on the small card) before any Send / Pay / Delete tap.
package com.sherlockaidesk.app;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;

public class SherlockHands extends AccessibilityService {
    static volatile SherlockHands me;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final List<AccessibilityNodeInfo> seen = new ArrayList<>();
    private LinearLayout card;
    private TextView cardText;
    private Button yesB, noB, stopB;

    @Override protected void onServiceConnected() { me = this; }
    @Override public void onAccessibilityEvent(AccessibilityEvent e) { }
    @Override public void onInterrupt() { }
    @Override public boolean onUnbind(Intent i) { me = null; hideCard(); return super.onUnbind(i); }
    @Override public void onDestroy() { me = null; hideCard(); super.onDestroy(); }

    // ---------- read the screen ----------

    /** The screen now, as short JSON for the AI: {"app":"com.whatsapp","items":[{"id":1,"text":"Search","kind":"button"}, ...]} */
    synchronized String screen() {
        seen.clear();
        JSONObject o = new JSONObject();
        JSONArray items = new JSONArray();
        try {
            AccessibilityNodeInfo root = getRootInActiveWindow();
            o.put("app", root == null || root.getPackageName() == null ? "" : root.getPackageName().toString());
            if (root != null) walk(root, items, 0);
            o.put("items", items);
        } catch (Exception ignored) { }
        return o.toString();
    }

    private void walk(AccessibilityNodeInfo n, JSONArray out, int depth) throws Exception {
        if (n == null || out.length() >= 90 || depth > 45 || !n.isVisibleToUser()) return;
        boolean edit = n.isEditable();
        String label;
        if (n.isPassword()) label = "(password field)";          // never read what is typed in a password field
        else {
            CharSequence t = n.getText(), d = n.getContentDescription();
            label = t != null && t.toString().trim().length() > 0 ? t.toString() : d != null ? d.toString() : "";
            if (label.trim().isEmpty() && edit && Build.VERSION.SDK_INT >= 26 && n.getHintText() != null) label = n.getHintText().toString();
        }
        label = label.replace('\n', ' ').trim();
        if (!label.isEmpty() || edit) {
            seen.add(n);
            JSONObject it = new JSONObject();
            it.put("id", seen.size());
            it.put("text", label.length() > 70 ? label.substring(0, 70) + "…" : label);
            it.put("kind", edit ? "input" : clickable(n) != null ? "button" : "text");
            if (n.isChecked()) it.put("on", true);
            out.put(it);
        }
        for (int i = 0; i < n.getChildCount(); i++) walk(n.getChild(i), out, depth + 1);
    }

    synchronized String labelOf(int id) {
        if (id < 1 || id > seen.size()) return "";
        AccessibilityNodeInfo n = seen.get(id - 1);
        CharSequence t = n.getText(), d = n.getContentDescription();
        return t != null ? t.toString() : d != null ? d.toString() : "";
    }

    private static AccessibilityNodeInfo clickable(AccessibilityNodeInfo n) {
        for (int up = 0; n != null && up < 6; up++, n = n.getParent()) if (n.isClickable()) return n;
        return null;
    }

    // ---------- act ----------

    synchronized boolean tap(int id) {
        if (id < 1 || id > seen.size()) return false;
        AccessibilityNodeInfo n = seen.get(id - 1);
        AccessibilityNodeInfo c = clickable(n);
        if (c != null && c.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true;
        Rect r = new Rect();
        n.getBoundsInScreen(r);
        return r.width() > 0 && swipe(r.centerX(), r.centerY(), r.centerX(), r.centerY(), 60);
    }

    synchronized boolean type(int id, String text) {
        AccessibilityNodeInfo n = id >= 1 && id <= seen.size() ? seen.get(id - 1) : null;
        if (n == null || !n.isEditable()) {
            AccessibilityNodeInfo root = getRootInActiveWindow();
            n = root == null ? null : root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        }
        if (n == null) return false;
        n.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
        Bundle b = new Bundle();
        b.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
        return n.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, b);
    }

    boolean scroll(boolean down) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root != null) {
            ArrayDeque<AccessibilityNodeInfo> q = new ArrayDeque<>();
            q.add(root);
            while (!q.isEmpty()) {
                AccessibilityNodeInfo n = q.poll();
                if (n == null) continue;
                // The first list that really moves wins; if none moves, a finger swipe is tried below.
                if (n.isScrollable() && n.isVisibleToUser()
                        && n.performAction(down ? AccessibilityNodeInfo.ACTION_SCROLL_FORWARD : AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD)) return true;
                for (int i = 0; i < n.getChildCount(); i++) q.add(n.getChild(i));
            }
        }
        DisplayMetrics m = getResources().getDisplayMetrics();
        int x = m.widthPixels / 2, a = m.heightPixels * 7 / 10, b = m.heightPixels * 3 / 10;
        return down ? swipe(x, a, x, b, 350) : swipe(x, b, x, a, 350);
    }

    private boolean swipe(int x1, int y1, int x2, int y2, long ms) {
        Path p = new Path();
        p.moveTo(x1, y1);
        p.lineTo(x2, y2);
        return dispatchGesture(new GestureDescription.Builder().addStroke(new GestureDescription.StrokeDescription(p, 0, ms)).build(), null, null);
    }

    /** home, back, recents, notifications, quick_settings, lock, screenshot, power */
    boolean global(String what) {
        int g;
        switch (what) {
            case "home": g = GLOBAL_ACTION_HOME; break;
            case "back": g = GLOBAL_ACTION_BACK; break;
            case "recents": g = GLOBAL_ACTION_RECENTS; break;
            case "notifications": g = GLOBAL_ACTION_NOTIFICATIONS; break;
            case "quick_settings": g = GLOBAL_ACTION_QUICK_SETTINGS; break;
            case "power": g = GLOBAL_ACTION_POWER_DIALOG; break;
            case "lock": if (Build.VERSION.SDK_INT < 28) return false; g = GLOBAL_ACTION_LOCK_SCREEN; break;
            case "screenshot": if (Build.VERSION.SDK_INT < 28) return false; g = GLOBAL_ACTION_TAKE_SCREENSHOT; break;
            default: return false;
        }
        return performGlobalAction(g);
    }

    // ---------- the small card over other apps: what Sherlock is doing, Stop, and Yes/No questions ----------

    private int dp(float v) { return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()); }

    private Button cardButton(String s, boolean main) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(true);
        b.setTextSize(13);
        b.setTextColor(main ? 0xFF140800 : 0xFFFF7A2F);
        b.setBackgroundColor(main ? 0xFFFF7A2F : 0x33FF7A2F);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, dp(40), 1);
        lp.leftMargin = dp(6);
        b.setLayoutParams(lp);
        return b;
    }

    /** Shows the card. ask = true shows Yes / No, otherwise only Stop. */
    void card(String text, boolean ask, Runnable onYes, Runnable onNo, Runnable onStop) {
        ui.post(() -> {
            try {
                if (card == null) {
                    card = new LinearLayout(this);
                    card.setOrientation(LinearLayout.HORIZONTAL);
                    card.setGravity(Gravity.CENTER_VERTICAL);
                    card.setPadding(dp(12), dp(8), dp(8), dp(8));
                    card.setBackgroundColor(0xEE07080A);
                    cardText = new TextView(this);
                    cardText.setTextColor(0xFFEFEAE3);
                    cardText.setTextSize(13);
                    cardText.setMaxLines(3);
                    card.addView(cardText, new LinearLayout.LayoutParams(0, -2, 2.4f));
                    yesB = cardButton("Yes", true); noB = cardButton("No", false); stopB = cardButton("Stop", false);
                    card.addView(yesB); card.addView(noB); card.addView(stopB);
                    WindowManager.LayoutParams lp = new WindowManager.LayoutParams(-1, -2,
                            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
                            PixelFormat.TRANSLUCENT);
                    lp.gravity = Gravity.TOP;
                    lp.y = dp(28);
                    ((WindowManager) getSystemService(WINDOW_SERVICE)).addView(card, lp);
                }
                cardText.setText("SHERLOCK  ·  " + text);
                yesB.setVisibility(ask ? View.VISIBLE : View.GONE);
                noB.setVisibility(ask ? View.VISIBLE : View.GONE);
                stopB.setVisibility(ask ? View.GONE : View.VISIBLE);
                yesB.setOnClickListener(v -> { if (onYes != null) onYes.run(); });
                noB.setOnClickListener(v -> { if (onNo != null) onNo.run(); });
                stopB.setOnClickListener(v -> { if (onStop != null) onStop.run(); });
            } catch (Exception ignored) { }
        });
    }

    void hideCard() {
        ui.post(() -> {
            if (card == null) return;
            try { ((WindowManager) getSystemService(WINDOW_SERVICE)).removeView(card); } catch (Exception ignored) { }
            card = null;
        });
    }

    static int color(String hex) { return Color.parseColor(hex); }
}
