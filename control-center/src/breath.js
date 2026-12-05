/*
 * Sherlock breath clock: the ONE requestAnimationFrame loop of the app.
 * It writes --breath (0..1, a slow sine) on :root and calls every subscriber (the orb).
 * Rules (design brief "One Breath", section 7):
 *  - hidden or minimised window: the loop stops completely
 *  - window visible but not focused: 15 fps
 *  - on battery: at most 30 fps
 *  - prefers-reduced-motion: no loop at all, --breath stays at .5
 *  - idle 30 fps, hot (listening or speaking) 60 fps
 * Load sets the breathing rate: setPeriod(10) when calm, setPeriod(4) when an AI is working.
 */
const root = document.documentElement;
const reduceMQ = window.matchMedia('(prefers-reduced-motion: reduce)');
const subs = new Set();
let raf = 0;
let timer = 0;
let last = 0;
let phase = 0;
let period = 10;
let hot = false;
let onBattery = false;
let focused = document.hasFocus();
let resting = false; // the map is off screen: breathe slowly (2026-11-18)
let lastWritten = -1;
let lastWriteAt = 0;

const visible = () => !document.hidden;
const targetFps = () => {
  if (resting && !hot) return 8;
  if (!focused) return 15;
  const fps = hot ? 60 : 30;
  return onBattery ? Math.min(fps, 30) : fps;
};

function write(value, now) {
  const gap = period < 6 ? 45 : 80;
  if (now - lastWriteAt < gap || Math.abs(value - lastWritten) < 0.004) return;
  lastWriteAt = now;
  lastWritten = value;
  root.style.setProperty('--breath', value.toFixed(3));
}

function schedule(wait = 0) {
  clearTimeout(timer);
  timer = setTimeout(() => { timer = 0; if (!raf) raf = requestAnimationFrame(frame); }, Math.max(0, wait));
}

function frame(now) {
  raf = 0;
  if (!visible() || reduceMQ.matches) return;
  const gap = 1000 / targetFps();
  if (now - last < gap - 2) { schedule(gap - (now - last) - 4); return; } // sleep instead of waking every display frame
  const dt = Math.min((now - last) / 1000, 0.25);
  last = now;
  phase = (phase + dt / period) % 1;
  const breath = 0.5 - 0.5 * Math.cos(phase * Math.PI * 2); // sine in-out
  write(breath, now);
  subs.forEach((fn) => { try { fn({ now, dt, breath, phase }); } catch (error) { console.warn('breath subscriber', error); } });
  schedule(Math.max(0, gap - (performance.now() - now) - 4));
}

function sync() {
  if (reduceMQ.matches) {
    cancelAnimationFrame(raf); raf = 0; clearTimeout(timer); timer = 0;
    root.style.setProperty('--breath', '0.5');
    lastWritten = 0.5;
    return;
  }
  if (!visible()) { cancelAnimationFrame(raf); raf = 0; clearTimeout(timer); timer = 0; return; }
  if (!raf && !timer) { last = performance.now(); raf = requestAnimationFrame(frame); }
}

document.addEventListener('visibilitychange', sync);
window.addEventListener('focus', () => { focused = true; });
window.addEventListener('blur', () => { focused = false; });
reduceMQ.addEventListener?.('change', sync);
// Battery: only a hint, so a missing API is fine.
navigator.getBattery?.().then((battery) => {
  const update = () => { onBattery = !battery.charging; };
  update();
  battery.addEventListener('chargingchange', update);
}).catch(() => {});

export const clock = {
  reduced: () => reduceMQ.matches,
  /** Call fn({ now, dt, breath }) on every tick. Returns an unsubscribe function. */
  subscribe(fn) { subs.add(fn); sync(); return () => subs.delete(fn); },
  /** Seconds for one full breath. 10 calm, 4 busy. */
  setPeriod(seconds) { period = Math.max(2, Math.min(20, Number(seconds) || 10)); },
  /** True while listening or speaking: the loop may run at 60 fps. */
  setHot(value) { hot = !!value; },
  /** True while the map is off screen: the loop drops to 8 fps. */
  setResting(value) { resting = !!value; },
  start: sync,
};
