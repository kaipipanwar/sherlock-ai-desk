// Obsidian phone vault <-> the laptop's second brain (2026-11-22, Claude Code).
// The user keeps a separate Obsidian vault on the phone. He picks its folder once (Android's folder picker).
// Each time the app finds the laptop on the home Wi-Fi:
//   1. phone notes that changed go UP into the laptop vault, folder second-brain/Phone/ (never anywhere else);
//   2. the laptop's core notes and newest memory notes come DOWN into the phone vault, folder "From laptop/".
// Nothing is ever deleted. Each side only writes inside its own folder, so no note is overwritten by surprise.
package com.sherlockaidesk.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

final class VaultSync {
    private VaultSync() { }
    static final int REQ_PICK = 4711;
    static final String FROM_LAPTOP = "From laptop";
    private static final int MAX_NOTE = 300_000;
    private static volatile boolean running = false;

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("sherlock", Context.MODE_PRIVATE); }

    static void pick(Activity a) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        a.startActivityForResult(i, REQ_PICK);
    }

    // Called from MainActivity.onActivityResult with the folder the user picked.
    static String picked(Context c, Uri tree) {
        try {
            c.getContentResolver().takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            String name = displayName(c.getContentResolver(), DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree)));
            prefs(c).edit().putString("vault", tree.toString()).putString("vaultName", name == null ? "" : name).apply();
            return name == null ? "" : name;
        } catch (Exception e) { return null; }
    }

    static String info(Context c) {
        JSONObject o = new JSONObject();
        SharedPreferences p = prefs(c);
        try {
            o.put("set", p.getString("vault", null) != null);
            o.put("name", p.getString("vaultName", ""));
            o.put("last", p.getLong("vaultLast", 0));
            o.put("result", p.getString("vaultResult", ""));
            o.put("running", running);
        } catch (Exception ignored) { }
        return o.toString();
    }

    // Runs on a background thread. Returns a short sentence for the page.
    static String sync(Context c, String link) {
        SharedPreferences p = prefs(c);
        String treeS = p.getString("vault", null);
        if (treeS == null) return "Pick your Obsidian phone vault first.";
        if (link == null) return "Link the laptop first.";
        if (running) return "Already syncing.";
        running = true;
        try {
            Uri tree = Uri.parse(treeS);
            Uri l = Uri.parse(link);
            String base = l.getScheme() + "://" + l.getHost() + (l.getPort() > 0 ? ":" + l.getPort() : "");
            String key = l.getQueryParameter("k");
            if (key == null || key.isEmpty()) return "The laptop link has no key. Pair again.";
            ContentResolver cr = c.getContentResolver();
            String rootId = DocumentsContract.getTreeDocumentId(tree);

            // 0. (2026-11-22 v3) The report for laptop Sherlock's daily coaching: what phone Sherlock learned and did.
            //    It is a normal note in the phone vault, so step 1 carries it to second-brain/Phone/ like any note.
            writeReport(c, cr, tree, rootId);

            // 1. Up: changed phone notes (not the "From laptop" copies).
            int up = 0;
            Map<String, String[]> files = new HashMap<>();   // docId -> {relative path, lastModified}
            walk(cr, tree, rootId, "", 0, files);
            SharedPreferences.Editor ed = p.edit();
            for (Map.Entry<String, String[]> f : files.entrySet()) {
                long mod = Long.parseLong(f.getValue()[1]);
                String seenKey = "vs:" + f.getKey();
                if (mod <= p.getLong(seenKey, 0)) continue;
                String text = read(cr, DocumentsContract.buildDocumentUriUsingTree(tree, f.getKey()));
                if (text == null) continue;
                JSONObject body = new JSONObject().put("name", f.getValue()[0]).put("text", text);
                if (http(base + "/api/vault/push", key, body.toString()) != null) { ed.putLong(seenKey, mod); up++; }
            }
            ed.apply();

            // 2. Down: the laptop's core notes into "From laptop/".
            int down = 0;
            boolean coached = false;
            boolean coachDone = false;
            String got = http(base + "/api/vault/pull", key, null);
            if (got != null) {
                JSONArray notes = new JSONObject(got).optJSONArray("notes");
                if (notes != null && notes.length() > 0) {
                    String folderId = childId(cr, tree, rootId, FROM_LAPTOP);
                    Uri folder = folderId != null ? DocumentsContract.buildDocumentUriUsingTree(tree, folderId)
                            : DocumentsContract.createDocument(cr, DocumentsContract.buildDocumentUriUsingTree(tree, rootId), Document.MIME_TYPE_DIR, FROM_LAPTOP);
                    if (folder != null) {
                        String fid = DocumentsContract.getDocumentId(folder);
                        Map<String, String> have = children(cr, tree, fid);
                        for (int i = 0; i < notes.length(); i++) {
                            JSONObject n = notes.getJSONObject(i);
                            String name = n.optString("name", "").replaceAll("[\\\\/:*?\"<>|]", "-");
                            if (name.isEmpty()) continue;
                            if (!name.endsWith(".md")) name += ".md";
                            String id = have.get(name);
                            Uri doc = id != null ? DocumentsContract.buildDocumentUriUsingTree(tree, id)
                                    : DocumentsContract.createDocument(cr, folder, "text/markdown", name);
                            if (doc == null) continue;
                            try (OutputStream o = cr.openOutputStream(doc, "wt")) {
                                if (o != null) { o.write(n.optString("text", "").getBytes(StandardCharsets.UTF_8)); down++; }
                            }
                            // (2026-11-22 v3) Laptop Sherlock's daily advice for phone Sherlock: take it in.
                            // (2026-11-28) review fix 6: only the newest coach note is applied (notes arrive newest first).
                            if (name.contains("Phone Sherlock coach") && !coachDone) {
                                coachDone = true;
                                if (Learning.applyCoach(n.optString("text", ""))) coached = true;
                            }
                        }
                    }
                }
            }
            String r = "Synced: " + up + " phone note" + (up == 1 ? "" : "s") + " to the laptop, " + down + " laptop note" + (down == 1 ? "" : "s") + " to the phone."
                    + (coached ? " New advice from laptop Sherlock applied." : "");
            p.edit().putLong("vaultLast", System.currentTimeMillis()).putString("vaultResult", r).apply();
            return r;
        } catch (Exception e) {
            String r = "Sync failed: " + (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
            p.edit().putString("vaultResult", r).apply();
            return r;
        } finally { running = false; }
    }

    // ---- (2026-11-22 v3) the report for the laptop coach ----
    static final String REPORT = "Sherlock phone report.md";
    // Health, money and password words never leave the phone in the report (same rule as the page's PRIVATE list).
    private static final java.util.regex.Pattern PRIVATE = java.util.regex.Pattern.compile("(?i)\\b(password|passcode|pin code|otp|cvv|bank account|account number|ifsc|aadhaar|pan card|credit card|debit card|diagnos\\w*|symptom\\w*|blood (test|report|pressure|sugar)|prescription|medicine|medication|dosage|my (health|illness|disease|doctor said))\\b");

    private static void writeReport(Context c, ContentResolver cr, Uri tree, String rootId) {
        try {
            Learning.init(c);
            JSONArray chat = new JSONArray(), all;
            try { all = new JSONArray(prefs(c).getString("page-phone-chat", "[]")); } catch (Exception e) { all = new JSONArray(); }
            for (int i = Math.max(0, all.length() - 40); i < all.length(); i++) {
                JSONObject m = all.optJSONObject(i);
                if (m == null) continue;
                String t = m.optString("text", "");
                if (PRIVATE.matcher(t).find()) continue;
                chat.put(new JSONObject().put("who", m.optString("who")).put("text", t.length() > 400 ? t.substring(0, 400) : t).put("note", m.optString("extra", "")));
            }
            String md = "# Sherlock phone report\n\nWritten by the Sherlock phone app for [[Sherlock]] on the laptop, which studies it once a day and sends advice back "
                    + "(see the newest \"Phone Sherlock coach\" note). Private lines (health, money, passwords) are left out. Part of [[Phone vault]].\n\n"
                    + "```json\n" + Learning.report(chat.toString()) + "\n```\n";
            String id = childId(cr, tree, rootId, REPORT);
            Uri doc = id != null ? DocumentsContract.buildDocumentUriUsingTree(tree, id)
                    : DocumentsContract.createDocument(cr, DocumentsContract.buildDocumentUriUsingTree(tree, rootId), "text/markdown", REPORT);
            if (doc == null) return;
            try (OutputStream o = cr.openOutputStream(doc, "wt")) { if (o != null) o.write(md.getBytes(StandardCharsets.UTF_8)); }
        } catch (Exception ignored) { }
    }

    // ---- folders ----
    private static void walk(ContentResolver cr, Uri tree, String parentId, String prefix, int depth, Map<String, String[]> out) {
        if (depth > 4 || out.size() > 2000) return;
        Uri kids = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId);
        try (Cursor q = cr.query(kids, new String[]{Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_LAST_MODIFIED}, null, null, null)) {
            if (q == null) return;
            while (q.moveToNext()) {
                String id = q.getString(0), name = q.getString(1), mime = q.getString(2);
                if (name == null || name.startsWith(".")) continue;
                if (Document.MIME_TYPE_DIR.equals(mime)) {
                    if (depth == 0 && name.equals(FROM_LAPTOP)) continue;
                    walk(cr, tree, id, prefix + name + "/", depth + 1, out);
                } else if (name.toLowerCase().endsWith(".md")) {
                    out.put(id, new String[]{prefix + name, String.valueOf(q.getLong(3))});
                }
            }
        }
    }
    private static Map<String, String> children(ContentResolver cr, Uri tree, String parentId) {
        Map<String, String> m = new HashMap<>();
        try (Cursor q = cr.query(DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId), new String[]{Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME}, null, null, null)) {
            if (q != null) while (q.moveToNext()) m.put(q.getString(1), q.getString(0));
        }
        return m;
    }
    private static String childId(ContentResolver cr, Uri tree, String parentId, String name) { return children(cr, tree, parentId).get(name); }
    private static String displayName(ContentResolver cr, Uri doc) {
        try (Cursor q = cr.query(doc, new String[]{Document.COLUMN_DISPLAY_NAME}, null, null, null)) {
            return q != null && q.moveToFirst() ? q.getString(0) : null;
        } catch (Exception e) { return null; }
    }
    private static String read(ContentResolver cr, Uri doc) {
        try (InputStream in = cr.openInputStream(doc)) {
            if (in == null) return null;
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[8192]; int n;
            while ((n = in.read(buf)) > 0) { b.write(buf, 0, n); if (b.size() > MAX_NOTE) return null; }
            return b.toString("UTF-8");
        } catch (Exception e) { return null; }
    }

    // ---- the laptop's phone server (same key as the pairing link, sent as its cookie) ----
    private static String http(String url, String key, String json) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(4000); c.setReadTimeout(15000); c.setInstanceFollowRedirects(false);
            c.setRequestProperty("Cookie", "sherlock_k=" + key);
            if (json != null) {
                c.setRequestMethod("POST"); c.setDoOutput(true);
                c.setRequestProperty("x-sherlock", "1");
                c.setRequestProperty("content-type", "application/json; charset=utf-8");
                try (OutputStream o = c.getOutputStream()) { o.write(json.getBytes(StandardCharsets.UTF_8)); }
            }
            if (c.getResponseCode() != 200) return null;
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream b = new ByteArrayOutputStream();
                byte[] buf = new byte[8192]; int n;
                while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
                return b.toString("UTF-8");
            }
        } catch (Exception e) { return null; }
        finally { if (c != null) c.disconnect(); }
    }
}
