// Things Sherlock can do on the phone (2026-11-22, Claude Code).
// Sherlock (a free cloud AI, or the quick rules in phone.html) turns what the user says into one small task,
// for example {"do":"alarm","hour":7,"minute":0}. This file does it with Android's own tools.
// Safety: SMS, WhatsApp and email only OPEN a ready screen; the user presses Send himself.
// (2026-11-22 v2) Calls start at once when he says "call <name>" (he asked for it); PhoneAgent asks Yes/No before Send.
// No task deletes anything, pays anything or reads private data.
package com.sherlockaidesk.app;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.app.SearchManager;
import android.database.Cursor;
import android.provider.ContactsContract;
import android.view.KeyEvent;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.media.AudioManager;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Handler;
import android.provider.AlarmClock;
import android.provider.CalendarContract;
import android.provider.MediaStore;
import android.provider.Settings;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

final class PhoneActions {
    private PhoneActions() { }

    static String run(Activity a, Handler ui, JSONObject t) {
        String what = t.optString("do", "").trim().toLowerCase(Locale.ROOT);
        switch (what) {
            case "open_app": return openApp(a, ui, t.optString("name", ""));
            case "open_url": {
                String url = t.optString("url", "").trim();
                if (!url.matches("(?i)https?://\\S+")) url = "https://" + url.replaceFirst("^/+", "");
                return start(a, ui, view(url), "Opening " + Uri.parse(url).getHost() + ".");
            }
            case "web_search": {
                String q = t.optString("q", "");
                Intent i = new Intent(Intent.ACTION_WEB_SEARCH).putExtra(SearchManager.QUERY, q);
                String r = start(a, ui, i, "Searching for " + q + ".");
                return r.startsWith("ok") ? r : start(a, ui, view("https://www.google.com/search?q=" + Uri.encode(q)), "Searching for " + q + ".");
            }
            case "youtube": {
                String q = t.optString("q", "");
                return start(a, ui, view("https://www.youtube.com/results?search_query=" + Uri.encode(q)), "Looking on YouTube for " + q + ".");
            }
            case "play_music": {
                String q = t.optString("q", "");
                Intent i = new Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH).putExtra(SearchManager.QUERY, q).putExtra(MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/*");
                String r = start(a, ui, i, "Playing " + q + ".");
                return r.startsWith("ok") ? r : start(a, ui, view("https://music.youtube.com/search?q=" + Uri.encode(q)), "Opening YouTube Music for " + q + ".");
            }
            // (2026-11-22 v2) "call Mom": a contact name works too, and the call starts at once (the user asked for it).
            case "call": {
                String[] who = person(a, ui, t.optString("number", t.optString("name", t.optString("to", ""))));
                if (who[0] == null) return who[1];
                if (who[0].isEmpty()) return start(a, ui, new Intent(Intent.ACTION_DIAL), "The dialer is open. Type the number or pick a contact.");
                boolean canCall = a.checkSelfPermission(Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED;
                if (canCall) return start(a, ui, new Intent(Intent.ACTION_CALL, Uri.parse("tel:" + who[0])), "Calling " + who[1] + ".");
                return start(a, ui, new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + who[0])), "The number for " + who[1] + " is ready. Press call.");
            }
            case "sms": {
                String[] who = person(a, ui, t.optString("to", ""));
                if (who[0] == null) return who[1];
                Intent i = new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + who[0])).putExtra("sms_body", t.optString("text", ""));
                return start(a, ui, i, "The message to " + (who[0].isEmpty() ? "your contact" : who[1]) + " is ready. Press send.");
            }
            case "whatsapp": {
                String[] who = person(a, ui, t.optString("to", ""));
                if (who[0] == null) return who[1];
                String to = who[0].replace("+", "");
                if (to.length() == 10) to = "91" + to;   // an Indian mobile number without the country code
                String text = t.optString("text", "");
                if (!to.isEmpty()) return start(a, ui, view("https://wa.me/" + to + "?text=" + Uri.encode(text)), "WhatsApp is ready. Press send.");
                Intent i = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text).setPackage("com.whatsapp");
                return start(a, ui, i, "Pick the chat in WhatsApp, then press send.");
            }
            case "email": {
                Intent i = new Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:" + Uri.encode(t.optString("to", ""))))
                        .putExtra(Intent.EXTRA_SUBJECT, t.optString("subject", "")).putExtra(Intent.EXTRA_TEXT, t.optString("body", ""));
                return start(a, ui, i, "The email is ready. Press send.");
            }
            case "alarm": {
                int h = t.optInt("hour", -1), m = t.optInt("minute", 0);
                if (h < 0 || h > 23 || m < 0 || m > 59) return "error: Tell me the time for the alarm.";
                Intent i = new Intent(AlarmClock.ACTION_SET_ALARM).putExtra(AlarmClock.EXTRA_HOUR, h).putExtra(AlarmClock.EXTRA_MINUTES, m)
                        .putExtra(AlarmClock.EXTRA_SKIP_UI, true);
                String label = t.optString("label", "");
                if (!label.isEmpty()) i.putExtra(AlarmClock.EXTRA_MESSAGE, label);
                return start(a, ui, i, String.format(Locale.US, "Alarm set for %d:%02d %s.", h % 12 == 0 ? 12 : h % 12, m, h < 12 ? "a.m." : "p.m."));
            }
            case "timer": {
                int s = t.optInt("seconds", 0);
                if (s < 1 || s > 86400) return "error: Tell me how long the timer should be.";
                Intent i = new Intent(AlarmClock.ACTION_SET_TIMER).putExtra(AlarmClock.EXTRA_LENGTH, s).putExtra(AlarmClock.EXTRA_SKIP_UI, true);
                String label = t.optString("label", "");
                if (!label.isEmpty()) i.putExtra(AlarmClock.EXTRA_MESSAGE, label);
                return start(a, ui, i, "Timer started for " + (s >= 60 ? (s / 60) + " minutes" + (s % 60 > 0 ? " " + (s % 60) + " seconds" : "") : s + " seconds") + ".");
            }
            case "calendar": {
                Intent i = new Intent(Intent.ACTION_INSERT).setData(CalendarContract.Events.CONTENT_URI).putExtra(CalendarContract.Events.TITLE, t.optString("title", ""));
                try {
                    Date d = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm", Locale.US).parse(t.optString("start", ""));
                    if (d != null) {
                        long begin = d.getTime(), mins = Math.max(5, t.optInt("minutes", 30));
                        i.putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, begin).putExtra(CalendarContract.EXTRA_EVENT_END_TIME, begin + mins * 60_000L);
                    }
                } catch (Exception ignored) { }
                return start(a, ui, i, "The reminder is ready in your calendar. Press save.");
            }
            case "navigate": {
                String p = t.optString("place", "");
                String r = start(a, ui, new Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=" + Uri.encode(p))), "Starting directions to " + p + ".");
                return r.startsWith("ok") ? r : start(a, ui, view("geo:0,0?q=" + Uri.encode(p)), "Showing " + p + " on the map.");
            }
            case "map": {
                String p = t.optString("place", "");
                return start(a, ui, view("geo:0,0?q=" + Uri.encode(p)), "Showing " + p + " on the map.");
            }
            case "flashlight": return torch(a, t.optBoolean("on", true));
            case "volume": {
                AudioManager am = (AudioManager) a.getSystemService(Context.AUDIO_SERVICE);
                if (am == null) return "error: I cannot change the volume.";
                int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC), lvl = Math.max(0, Math.min(100, t.optInt("level", 50)));
                am.setStreamVolume(AudioManager.STREAM_MUSIC, Math.round(max * lvl / 100f), AudioManager.FLAG_SHOW_UI);
                return "ok: Volume is at " + lvl + " percent.";
            }
            case "settings": {
                String p = t.optString("page", "main").toLowerCase(Locale.ROOT);
                String act = p.contains("wifi") || p.contains("wi-fi") ? Settings.ACTION_WIFI_SETTINGS
                        : p.contains("bluetooth") ? Settings.ACTION_BLUETOOTH_SETTINGS
                        : p.contains("display") || p.contains("bright") ? Settings.ACTION_DISPLAY_SETTINGS
                        : p.contains("sound") ? Settings.ACTION_SOUND_SETTINGS
                        : p.contains("battery") ? Intent.ACTION_POWER_USAGE_SUMMARY
                        : p.contains("location") ? Settings.ACTION_LOCATION_SOURCE_SETTINGS
                        : p.contains("app") ? Settings.ACTION_APPLICATION_SETTINGS : Settings.ACTION_SETTINGS;
                return start(a, ui, new Intent(act), "Opening the " + (p.equals("main") ? "" : p + " ") + "settings.");
            }
            case "share": {
                Intent i = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, t.optString("text", ""));
                return start(a, ui, Intent.createChooser(i, "Share"), "Pick where to share it.");
            }
            case "copy": {
                ClipboardManager cm = (ClipboardManager) a.getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm == null) return "error: I cannot copy here.";
                final String text = t.optString("text", "");
                onUi(ui, () -> { cm.setPrimaryClip(ClipData.newPlainText("Sherlock", text)); return "ok"; });
                return "ok: Copied.";
            }
            case "camera": return start(a, ui, new Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA), "Opening the camera.");
            case "battery": {
                BatteryManager bm = (BatteryManager) a.getSystemService(Context.BATTERY_SERVICE);
                if (bm == null) return "error: I cannot read the battery.";
                int lvl = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
                return "ok: The battery is at " + lvl + " percent" + (bm.isCharging() ? " and charging." : ".");
            }
            // (2026-11-22) Hand a question to the user's own AI apps: Claude, ChatGPT or Gemini.
            case "ask_ai": return askAi(a, ui, t.optString("app", "claude"), t.optString("q", ""));
            // (2026-11-22) Write a note into the Obsidian phone vault (Obsidian's own obsidian:// link).
            case "obsidian": {
                String vault = a.getSharedPreferences("sherlock", Context.MODE_PRIVATE).getString("vaultName", "");
                String title = t.optString("title", "").replaceAll("[\\\\/:*?\"<>|#^\\[\\]]", " ").trim();
                if (title.isEmpty()) title = new SimpleDateFormat("yyyy-MM-dd HH-mm", Locale.US).format(new Date()) + " phone note";
                String u = "obsidian://new?" + (vault.isEmpty() ? "" : "vault=" + Uri.encode(vault) + "&") + "name=" + Uri.encode(title) + "&content=" + Uri.encode(t.optString("text", ""));
                String r = start(a, ui, view(u), "Saved in Obsidian as " + title + ".");
                return r.startsWith("ok") ? r : "error: Obsidian is not on this phone. Install it from the Play Store.";
            }
            // ---- (2026-11-22 v2) more things Sherlock can do ----
            case "media": {   // play, pause, next, previous, stop
                String k = t.optString("key", "play_pause").toLowerCase(Locale.ROOT);
                int code = k.startsWith("next") ? KeyEvent.KEYCODE_MEDIA_NEXT : k.startsWith("prev") || k.startsWith("back") ? KeyEvent.KEYCODE_MEDIA_PREVIOUS
                        : k.equals("pause") ? KeyEvent.KEYCODE_MEDIA_PAUSE : k.equals("play") || k.equals("resume") ? KeyEvent.KEYCODE_MEDIA_PLAY
                        : k.equals("stop") ? KeyEvent.KEYCODE_MEDIA_STOP : KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE;
                AudioManager am = (AudioManager) a.getSystemService(Context.AUDIO_SERVICE);
                if (am == null) return "error: I cannot control the music.";
                am.dispatchMediaKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, code));
                am.dispatchMediaKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, code));
                return "ok: " + (code == KeyEvent.KEYCODE_MEDIA_NEXT ? "Next song." : code == KeyEvent.KEYCODE_MEDIA_PREVIOUS ? "Previous song." : code == KeyEvent.KEYCODE_MEDIA_PAUSE || code == KeyEvent.KEYCODE_MEDIA_STOP ? "Paused." : "Done.");
            }
            case "ringer": {   // silent, vibrate, normal
                String m = t.optString("mode", "normal").toLowerCase(Locale.ROOT);
                AudioManager am = (AudioManager) a.getSystemService(Context.AUDIO_SERVICE);
                if (am == null) return "error: I cannot change the ringer.";
                int mode = m.startsWith("vib") ? AudioManager.RINGER_MODE_VIBRATE : m.startsWith("sil") || m.equals("mute") ? AudioManager.RINGER_MODE_SILENT : AudioManager.RINGER_MODE_NORMAL;
                try { am.setRingerMode(mode); return "ok: The phone is on " + (mode == AudioManager.RINGER_MODE_VIBRATE ? "vibrate." : mode == AudioManager.RINGER_MODE_SILENT ? "silent." : "ring."); }
                catch (SecurityException e) { return start(a, ui, new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS), "Allow Sherlock in Do Not Disturb access, then ask again."); }
            }
            case "dnd": {   // do not disturb on / off
                NotificationManager nm = (NotificationManager) a.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm == null || !nm.isNotificationPolicyAccessGranted())
                    return start(a, ui, new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS), "Allow Sherlock in Do Not Disturb access, then ask again.");
                boolean on = t.optBoolean("on", true);
                nm.setInterruptionFilter(on ? NotificationManager.INTERRUPTION_FILTER_PRIORITY : NotificationManager.INTERRUPTION_FILTER_ALL);
                return "ok: Do not disturb is " + (on ? "on." : "off.");
            }
            case "brightness": {   // level 0-100
                if (!Settings.System.canWrite(a))
                    return start(a, ui, new Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS, Uri.parse("package:" + a.getPackageName())), "Allow Sherlock to change system settings, then ask again.");
                int lvl = Math.max(0, Math.min(100, t.optInt("level", 50)));
                Settings.System.putInt(a.getContentResolver(), Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL);
                Settings.System.putInt(a.getContentResolver(), Settings.System.SCREEN_BRIGHTNESS, Math.max(1, Math.round(lvl * 2.55f)));
                return "ok: Brightness is at " + lvl + " percent.";
            }
            case "panel": {   // wifi, internet, bluetooth, volume, nfc: Android's small quick panels
                String p = t.optString("name", "internet").toLowerCase(Locale.ROOT);
                if (p.contains("blue")) return start(a, ui, new Intent(Settings.ACTION_BLUETOOTH_SETTINGS), "Here is Bluetooth.");
                String act = p.contains("wifi") || p.contains("wi-fi") ? Settings.Panel.ACTION_WIFI : p.contains("vol") ? Settings.Panel.ACTION_VOLUME
                        : p.contains("nfc") ? Settings.Panel.ACTION_NFC : Settings.Panel.ACTION_INTERNET_CONNECTIVITY;
                return start(a, ui, new Intent(act), "Here it is. Tap the switch.");
            }
            case "screen": {   // home, back, recents, notifications, quick_settings, lock, screenshot, power
                SherlockHands h = SherlockHands.me;
                if (h == null) { if (a instanceof MainActivity) ((MainActivity) a).openHandsSettings(); return "error: First turn on my screen helper: in Accessibility, tap Sherlock and turn it on."; }
                String k = t.optString("key", "home").toLowerCase(Locale.ROOT).replace(' ', '_');
                if (k.equals("screenshot")) { onUi(ui, () -> { a.moveTaskToBack(true); return "ok"; }); ui.postDelayed(() -> h.global("screenshot"), 900); return "ok: Taking a screenshot."; }
                return h.global(k) ? "ok: Done." : "error: I cannot do that on this phone.";
            }
            case "video": return start(a, ui, new Intent(MediaStore.INTENT_ACTION_VIDEO_CAMERA), "Opening the video camera.");
            case "contact": {   // show a contact
                String[] who = person(a, ui, t.optString("name", ""));
                if (who[0] == null) return who[1];
                return start(a, ui, new Intent(Intent.ACTION_VIEW, Uri.withAppendedPath(ContactsContract.Contacts.CONTENT_FILTER_URI, Uri.encode(t.optString("name", "")))), "Here is " + who[1] + ".");
            }
            case "phone_task": {   // anything else: do it step by step inside the apps
                if (!(a instanceof MainActivity)) return "error: I cannot do that here.";
                return PhoneAgent.start((MainActivity) a, t.optString("goal", ""));
            }
            case "stop_task": PhoneAgent.stopNow(); return "ok: Stopped.";
            default: return "error: I cannot do \"" + what + "\" on the phone yet.";
        }
    }

    // ---- a contact name or a number -> {number, name}. number "" = none given; number null = problem (name holds the message) ----
    static String[] person(Activity a, Handler ui, String said) {
        String s = said == null ? "" : said.trim();
        if (s.isEmpty()) return new String[]{"", ""};
        String d = digits(s);
        if (d.replace("+", "").length() >= 5 && d.length() * 2 >= s.replaceAll("\\s", "").length()) return new String[]{d, d};
        if (a.checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
            onUi(ui, () -> { a.requestPermissions(new String[]{Manifest.permission.READ_CONTACTS, Manifest.permission.CALL_PHONE}, 9); return "ok"; });
            return new String[]{null, "error: Please allow Sherlock to see your contacts, then say it again."};
        }
        try (Cursor c = a.getContentResolver().query(Uri.withAppendedPath(ContactsContract.CommonDataKinds.Phone.CONTENT_FILTER_URI, Uri.encode(s)),
                new String[]{ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER}, null, null,
                ContactsContract.CommonDataKinds.Phone.TIMES_CONTACTED + " DESC")) {
            if (c != null && c.moveToFirst()) return new String[]{digits(c.getString(1)), c.getString(0)};
        } catch (Exception ignored) { }
        return new String[]{null, "error: I could not find " + s + " in your contacts."};
    }

    // ---- open an app by its name ----
    private static String openApp(Activity a, Handler ui, String name) {
        String want = clean(name);
        if (want.isEmpty()) return "error: Which app should I open?";
        if (want.equals("camera")) return start(a, ui, new Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA), "Opening the camera.");
        if (want.equals("settings")) return start(a, ui, new Intent(Settings.ACTION_SETTINGS), "Opening settings.");
        PackageManager pm = a.getPackageManager();
        List<ResolveInfo> apps = pm.queryIntentActivities(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0);
        ResolveInfo best = null; int bestScore = 0; String bestLabel = "";
        for (ResolveInfo r : apps) {
            String label = String.valueOf(r.loadLabel(pm)), l = clean(label);
            if (l.isEmpty() || r.activityInfo.packageName.equals(a.getPackageName())) continue;
            int s = l.equals(want) ? 100 : l.startsWith(want) ? 80 : l.contains(want) ? 60 : want.contains(l) && l.length() > 2 ? 40 : 0;
            if (s > bestScore || (s == bestScore && s > 0 && l.length() < clean(bestLabel).length())) { best = r; bestScore = s; bestLabel = label; }
        }
        if (best == null) return "error: I could not find an app called " + name + " on this phone.";
        Intent i = pm.getLaunchIntentForPackage(best.activityInfo.packageName);
        if (i == null) return "error: " + bestLabel + " cannot be opened.";
        return start(a, ui, i, "Opening " + bestLabel + ".");
    }

    // ---- ask Claude, ChatGPT or Gemini in their own app ----
    // The question is shared into the app (and copied, so a long press + Paste works if the app ignores it).
    // If the app is missing, its website opens instead. The user presses Send himself.
    private static String askAi(Activity a, Handler ui, String app, String q) {
        String k = clean(app);
        String pkg, name, web;
        if (k.contains("gpt") || k.contains("openai")) { pkg = "com.openai.chatgpt"; name = "ChatGPT"; web = "https://chatgpt.com/?q=" + Uri.encode(q); }
        else if (k.contains("gemini") || k.contains("bard") || k.contains("google")) { pkg = "com.google.android.apps.bard"; name = "Gemini"; web = "https://gemini.google.com/app"; }
        else { pkg = "com.anthropic.claude"; name = "Claude"; web = "https://claude.ai/new?q=" + Uri.encode(q); }
        ClipboardManager cm = (ClipboardManager) a.getSystemService(Context.CLIPBOARD_SERVICE);
        if (cm != null && !q.isEmpty()) onUi(ui, () -> { cm.setPrimaryClip(ClipData.newPlainText("Sherlock", q)); return "ok"; });
        boolean installed;
        try { a.getPackageManager().getPackageInfo(pkg, 0); installed = true; } catch (PackageManager.NameNotFoundException e) { installed = false; }
        if (installed) {
            Intent i = q.isEmpty() ? a.getPackageManager().getLaunchIntentForPackage(pkg)
                    : new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, q).setPackage(pkg);
            if (i != null) {
                String r = start(a, ui, i, "Asking " + name + ". Press send in " + name + ".");
                if (r.startsWith("ok")) return r;
                Intent open = a.getPackageManager().getLaunchIntentForPackage(pkg);
                if (open != null) return start(a, ui, open, name + " is open. The question is copied: long press and Paste.");
            }
        }
        return start(a, ui, view(web), name + " app not found, so I opened its website.");
    }

    private static String torch(Activity a, boolean on) {
        try {
            CameraManager cm = (CameraManager) a.getSystemService(Context.CAMERA_SERVICE);
            for (String id : cm.getCameraIdList()) {
                Boolean flash = cm.getCameraCharacteristics(id).get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                if (Boolean.TRUE.equals(flash)) { cm.setTorchMode(id, on); return "ok: Flashlight " + (on ? "on." : "off."); }
            }
            return "error: This phone has no flashlight I can use.";
        } catch (Exception e) { return "error: The flashlight is busy (maybe the camera is open)."; }
    }

    // ---- helpers ----
    private static Intent view(String uri) { return new Intent(Intent.ACTION_VIEW, Uri.parse(uri)); }
    private static String digits(String s) { return s == null ? "" : s.replaceAll("[^0-9+]", ""); }
    private static String clean(String s) { return s == null ? "" : s.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]", ""); }

    // Starts another app on the main thread and waits a moment to hear if it worked.
    private static String start(Activity a, Handler ui, Intent i, String okWords) {
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        String r = onUi(ui, () -> { a.startActivity(i); return "ok"; });
        return "ok".equals(r) ? "ok: " + okWords : "error: No app on this phone can do that.";
    }

    interface Job { String run() throws Exception; }
    private static String onUi(Handler ui, Job job) {
        final String[] out = {"error"};
        final CountDownLatch done = new CountDownLatch(1);
        ui.post(() -> { try { out[0] = job.run(); } catch (Exception e) { out[0] = "error"; } finally { done.countDown(); } });
        try { done.await(3, TimeUnit.SECONDS); } catch (InterruptedException ignored) { }
        return out[0];
    }
}
