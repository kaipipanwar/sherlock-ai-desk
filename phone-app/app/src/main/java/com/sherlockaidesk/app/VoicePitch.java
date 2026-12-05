// How deep a voice sounds (2026-11-22, Claude Code).
// Reads a WAV file written by Android's text to speech and returns the middle pitch in Hz.
// Men speak at about 85-160 Hz, women at about 165-260 Hz. MainActivity uses this to find a male voice.
// Method: autocorrelation. In each short slice of voiced sound, find how many samples later the wave repeats.
package com.sherlockaidesk.app;

import java.io.File;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

final class VoicePitch {
    private VoicePitch() { }

    static double medianHz(File f) throws Exception {
        byte[] b = Files.readAllBytes(f.toPath());
        if (b.length < 44 || b[0] != 'R' || b[1] != 'I' || b[2] != 'F' || b[3] != 'F') return -1;
        int sr = 0, ch = 1, bits = 16, data = -1, len = 0;
        for (int p = 12; p + 8 <= b.length; ) {
            String id = new String(b, p, 4, "US-ASCII");
            int size = le32(b, p + 4);
            if (id.equals("fmt ")) { ch = le16(b, p + 10); sr = le32(b, p + 12); bits = le16(b, p + 22); }
            else if (id.equals("data")) { data = p + 8; len = Math.min(size < 0 ? Integer.MAX_VALUE : size, b.length - data); break; }
            p += 8 + size + (size & 1);
        }
        if (data < 0 || sr < 8000 || bits != 16 || ch < 1) return -1;
        int n = len / (2 * ch);
        float[] x = new float[n];
        for (int i = 0; i < n; i++) { int p = data + i * 2 * ch; x[i] = (short) ((b[p + 1] << 8) | (b[p] & 0xff)) / 32768f; }

        int frame = sr / 25, hop = frame / 2, minLag = sr / 400, maxLag = sr / 60;
        List<Double> f0 = new ArrayList<>();
        double[] r = new double[maxLag + 1];
        for (int s = 0; s + frame + maxLag < n; s += hop) {
            double e = 0;
            for (int i = 0; i < frame; i++) e += x[s + i] * x[s + i];
            if (e / frame < 4e-4) continue;   // too quiet: a pause, not a voice
            double best = 0;
            for (int lag = minLag; lag <= maxLag; lag++) {
                double c = 0, e2 = 0;
                for (int i = 0; i < frame; i++) { c += x[s + i] * x[s + i + lag]; e2 += x[s + i + lag] * x[s + i + lag]; }
                r[lag] = c / Math.sqrt(e * e2 + 1e-12);
                if (r[lag] > best) best = r[lag];
            }
            if (best < 0.6) continue;         // not a clear voiced sound
            // The first peak close to the best one is the real period (later peaks are 2x, 3x of it).
            for (int lag = minLag + 1; lag < maxLag; lag++) {
                if (r[lag] >= 0.88 * best && r[lag] >= r[lag - 1] && r[lag] >= r[lag + 1]) { f0.add((double) sr / lag); break; }
            }
        }
        if (f0.size() < 5) return -1;
        Collections.sort(f0);
        return f0.get(f0.size() / 2);
    }

    private static int le16(byte[] b, int p) { return (b[p] & 0xff) | ((b[p + 1] & 0xff) << 8); }
    private static int le32(byte[] b, int p) { return le16(b, p) | (le16(b, p + 2) << 16); }
}
