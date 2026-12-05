// The big Sherlock widget on the phone's home screen (2026-11-22, Claude Code).
// Shows the Sherlock circle and what the user should see at a glance: time, date, battery, phone temperature,
// heat level, RAM, storage, the laptop, Sherlock's last answer and what Sherlock has learned.
// Tap the circle: Sherlock opens and listens at once (the same as "Talk to Sherlock"). Tap the rest: Sherlock opens.
// Fresh numbers: every ~15 minutes (an inexact alarm that never wakes the phone), and whenever Sherlock opens or closes.
// Temperature: Android lets apps read the BATTERY temperature and the phone's heat level, not the CPU itself (that needs root).
package com.sherlockaidesk.app;

import android.app.ActivityManager;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Environment;
import android.os.PowerManager;
import android.os.StatFs;
import android.os.SystemClock;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Locale;

public class SherlockWidget extends AppWidgetProvider {
    static final String TICK = "com.sherlockaidesk.app.WIDGET_TICK";

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) { draw(c, m, ids); }

    @Override
    public void onReceive(Context c, Intent i) {
        super.onReceive(c, i);
        if (TICK.equals(i.getAction())) refresh(c);
    }

    @Override public void onEnabled(Context c) { tick(c, true); }
    @Override public void onDisabled(Context c) { tick(c, false); }

    // Every ~15 minutes, only while the phone is awake anyway (ELAPSED_REALTIME, not _WAKEUP): no battery cost.
    private static void tick(Context c, boolean on) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        PendingIntent pi = PendingIntent.getBroadcast(c, 7, new Intent(c, SherlockWidget.class).setAction(TICK), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        if (am == null) return;
        if (on) am.setInexactRepeating(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + AlarmManager.INTERVAL_FIFTEEN_MINUTES, AlarmManager.INTERVAL_FIFTEEN_MINUTES, pi);
        else am.cancel(pi);
    }

    /** Redraws every Sherlock widget on the home screen (called by the app when it opens or closes). */
    static void refresh(Context c) {
        try {
            AppWidgetManager m = AppWidgetManager.getInstance(c);
            int[] ids = m.getAppWidgetIds(new ComponentName(c, SherlockWidget.class));
            if (ids.length > 0) draw(c, m, ids);
        } catch (Exception ignored) { }
    }

    // Widgets on the home screen. After remove(), Android may still list the old widget's number for a while,
    // so the numbers removed by the app are remembered and not counted (a newly added widget gets a new number).
    static int count(Context c) {
        try {
            String gone = c.getSharedPreferences("sherlock", Context.MODE_PRIVATE).getString("widgetGone", ",");
            int n = 0;
            for (int id : AppWidgetManager.getInstance(c).getAppWidgetIds(new ComponentName(c, SherlockWidget.class))) if (!gone.contains("," + id + ",")) n++;
            return n;
        } catch (Exception e) { return 0; }
    }

    /** (2026-11-22 v3) Removes the widget from the home screen. Android has no "remove widget" call for apps, so the
     *  widget is switched off for a moment (the home screen then drops it) and switched on again, so it can be added later. */
    static void remove(Context c) {
        android.content.pm.PackageManager pm = c.getPackageManager();
        ComponentName me = new ComponentName(c, SherlockWidget.class);
        StringBuilder gone = new StringBuilder(c.getSharedPreferences("sherlock", Context.MODE_PRIVATE).getString("widgetGone", ","));
        for (int id : AppWidgetManager.getInstance(c).getAppWidgetIds(me)) gone.append(id).append(',');
        c.getSharedPreferences("sherlock", Context.MODE_PRIVATE).edit().putString("widgetGone", gone.toString()).apply();
        pm.setComponentEnabledSetting(me, android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_DISABLED, android.content.pm.PackageManager.DONT_KILL_APP);
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() ->
                pm.setComponentEnabledSetting(me, android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_DEFAULT, android.content.pm.PackageManager.DONT_KILL_APP), 2500);
    }

    /** Asks the home screen to add the widget (Android shows its own "Add" box). */
    static boolean pin(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        return m.isRequestPinAppWidgetSupported() && m.requestPinAppWidget(new ComponentName(c, SherlockWidget.class), null, null);
    }

    private static void draw(Context c, AppWidgetManager m, int[] ids) {
        Context ctx = c.getApplicationContext();
        Learning.init(ctx);
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_sherlock);
        v.setImageViewBitmap(R.id.w_circle, circle(420));

        // Battery and temperature (the battery sensor is the phone temperature apps may read)
        Intent b = ctx.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        int lvl = -1; float temp = -1; boolean charging = false;
        if (b != null) {
            int l = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1), s = b.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
            lvl = l < 0 ? -1 : Math.round(100f * l / Math.max(1, s));
            temp = b.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, -10) / 10f;
            charging = b.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0;
        }
        v.setTextViewText(R.id.w_battery, (lvl < 0 ? "--" : lvl + "%") + (charging ? " ⚡" : ""));
        v.setProgressBar(R.id.w_battery_bar, 100, Math.max(0, lvl), false);
        String heat = heat(ctx);
        v.setTextViewText(R.id.w_temp, (temp < 0 ? "--" : String.format(Locale.US, "%.1f°C", temp)) + "  ·  " + heat);
        v.setTextColor(R.id.w_temp, temp >= 42 || heat.equals("HOT") || heat.equals("SEVERE") || heat.equals("CRITICAL") ? 0xFFFF5148 : temp >= 38 ? 0xFFFF7A2F : 0xFF7BD88F);

        // RAM
        ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
        ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
        if (am != null) am.getMemoryInfo(mi);
        long used = mi.totalMem - mi.availMem;
        v.setTextViewText(R.id.w_ram, gb(used) + " / " + gb(mi.totalMem) + " GB");
        v.setProgressBar(R.id.w_ram_bar, 100, mi.totalMem > 0 ? (int) (100 * used / mi.totalMem) : 0, false);

        // Storage
        StatFs fs = new StatFs(Environment.getDataDirectory().getPath());
        long total = fs.getTotalBytes(), free = fs.getAvailableBytes();
        v.setTextViewText(R.id.w_storage, gb(total - free) + " / " + gb(total) + " GB");
        v.setProgressBar(R.id.w_storage_bar, 100, total > 0 ? (int) (100 * (total - free) / total) : 0, false);

        // The laptop, Sherlock's last answer, and what he learned
        android.content.SharedPreferences p = ctx.getSharedPreferences("sherlock", Context.MODE_PRIVATE);
        boolean lapUp = p.getBoolean("laptopUp", false);
        v.setTextViewText(R.id.w_laptop, p.getString("link", null) == null ? "LAPTOP  ·  NOT LINKED" : lapUp ? "LAPTOP  ·  ON" : "LAPTOP  ·  OFF");
        v.setTextColor(R.id.w_laptop, lapUp ? 0xFF7BD88F : 0xFF7F848B);
        int[] n = Learning.counts();
        v.setTextViewText(R.id.w_learned, "LEARNED  ·  " + n[0] + " SKILLS  ·  " + n[1] + " FACTS");
        v.setTextViewText(R.id.w_said, lastSaid(p));

        // Taps: the circle listens, the rest opens Sherlock
        Intent listen = new Intent(MainActivity.LISTEN).setClass(ctx, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        v.setOnClickPendingIntent(R.id.w_circle, PendingIntent.getActivity(ctx, 1, listen, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        Intent open = new Intent(ctx, MainActivity.class).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        v.setOnClickPendingIntent(R.id.w_root, PendingIntent.getActivity(ctx, 2, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        m.updateAppWidget(ids, v);
    }

    private static String heat(Context c) {
        if (Build.VERSION.SDK_INT < 29) return "OK";
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        switch (pm == null ? 0 : pm.getCurrentThermalStatus()) {
            case PowerManager.THERMAL_STATUS_NONE: return "COOL";
            case PowerManager.THERMAL_STATUS_LIGHT: return "WARM";
            case PowerManager.THERMAL_STATUS_MODERATE: return "HOT";
            case PowerManager.THERMAL_STATUS_SEVERE: return "SEVERE";
            default: return "CRITICAL";
        }
    }

    private static String gb(long bytes) { return String.format(Locale.US, "%.1f", bytes / 1073741824.0); }

    private static String lastSaid(android.content.SharedPreferences p) {
        try {
            JSONArray h = new JSONArray(p.getString("page-phone-chat", "[]"));
            for (int i = h.length() - 1; i >= 0; i--) {
                JSONObject o = h.getJSONObject(i);
                if ("sherlock".equals(o.optString("who"))) { String t = o.optString("text").replaceAll("\\s+", " ").trim(); return "SHERLOCK  ›  " + (t.length() > 120 ? t.substring(0, 120) + "…" : t); }
            }
        } catch (Exception ignored) { }
        return "Tap the circle to talk to Sherlock";
    }

    // ---------- the Sherlock circle, drawn like the one in the app: glow, tick ring, orange arcs, bright core ----------
    static Bitmap circle(int s) {
        Bitmap bm = Bitmap.createBitmap(s, s, Bitmap.Config.ARGB_8888);
        Canvas cv = new Canvas(bm);
        float c = s / 2f;
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        // soft glow behind everything
        p.setShader(new RadialGradient(c, c, c, new int[]{0x66FF7A2F, 0x22FF7A2F, 0x00000000}, new float[]{0f, .45f, 1f}, Shader.TileMode.CLAMP));
        cv.drawCircle(c, c, c, p);
        p.setShader(null);
        p.setStyle(Paint.Style.STROKE);
        // outer tick ring
        p.setColor(0x88FF9A5C);
        p.setStrokeWidth(s * .006f);
        for (int i = 0; i < 120; i++) {
            double a = Math.PI * 2 * i / 120;
            float r1 = c * .93f, r2 = c * (i % 10 == 0 ? .86f : .89f);
            cv.drawLine(c + (float) Math.cos(a) * r1, c + (float) Math.sin(a) * r1, c + (float) Math.cos(a) * r2, c + (float) Math.sin(a) * r2, p);
        }
        // two orange arcs, like the app's rim
        p.setStrokeCap(Paint.Cap.ROUND);
        p.setColor(0xFFFF7A2F);
        p.setStrokeWidth(s * .022f);
        RectF r = new RectF(c - c * .80f, c - c * .80f, c + c * .80f, c + c * .80f);
        cv.drawArc(r, 200, 110, false, p);
        cv.drawArc(r, 20, 110, false, p);
        p.setColor(0xAAFFB27A);
        p.setStrokeWidth(s * .008f);
        RectF r2 = new RectF(c - c * .72f, c - c * .72f, c + c * .72f, c + c * .72f);
        cv.drawArc(r2, 320, 70, false, p);
        cv.drawArc(r2, 140, 70, false, p);
        // faint dotted rings
        p.setColor(0x44FF7A2F);
        p.setStrokeWidth(s * .004f);
        p.setPathEffect(new android.graphics.DashPathEffect(new float[]{s * .01f, s * .02f}, 0));
        cv.drawCircle(c, c, c * .60f, p);
        cv.drawCircle(c, c, c * .45f, p);
        p.setPathEffect(null);
        // the core ring and the bright core
        p.setColor(0xFFFF9A5C);
        p.setStrokeWidth(s * .01f);
        cv.drawCircle(c, c, c * .30f, p);
        p.setStyle(Paint.Style.FILL);
        p.setShader(new RadialGradient(c, c, c * .26f, new int[]{0xFFFFFFFF, 0xFFFFC79E, 0xFFFF7A2F, 0x00FF7A2F}, new float[]{0f, .25f, .6f, 1f}, Shader.TileMode.CLAMP));
        cv.drawCircle(c, c, c * .26f, p);
        return bm;
    }
}
