// Window memory budget test (Claude Code, 2026-12-05). The real Sherlock screen (dist/index.html) with a fake back end,
// a terminal tab fed with Claude-Code-like output (about 8 MB a second), and window memory recorded every 2 s.
// It FAILS (exit code 1) when the window grows more than --grow MB (150) or passes --max MB (450). Run after a change
// to the window or the terminal, with Sherlock built first (npm run build):
//   npm run memory-test
//   node_modules/.bin/electron memory-test/main.cjs --feed=ipc|redraw|flood --secs=60 --resize=1 --hide=hide --plain=1 --label=name
// 2026-12-05 results: steady 125 MB, flooded 250 MB, hidden 88 MB, resized twice a second 255 MB. The 2 GB bursts
// seen in real use did not happen here, so main.cjs keeps a black box (captureBurst) to catch them.
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').split('=')[1] || d;
const SECS = Number(arg('secs', '120'));
const LABEL = arg('label', 'run');
const PLAIN = arg('plain', '0') === '1';
const PAGE = arg('page', 'terminal');
const DIST = arg('dist', path.join(__dirname, '..', 'dist', 'index.html'));
const GROW = Number(arg('grow', '150'));
const MAX = Number(arg('max', '450'));

app.whenReady().then(async () => {
  const win = new BrowserWindow({ x: 0, y: 0, width: 1600, height: 1000, show: false, title: 'Sherlock burst test',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: false, contextIsolation: true,
      additionalArguments: process.argv.filter((a) => a.startsWith('--feed=') || a.startsWith('--secs=')) } });
  win.webContents.on('console-message', (e) => { const m = e.message || ''; if (/FEED|rror/.test(m)) console.log('page:', m); });
  // ipc feed: the same shape as main.cjs (16 ms batches, 256 KB burst sends), from the main process.
  require('electron').ipcMain.on('feed-start', () => {
    const gen = require('./gen.cjs'); const t0 = Date.now(); let sent = 0;
    const tick = () => {
      if (Date.now() - t0 > SECS * 1000) { console.log(`IPC FEED DONE ${(sent / 1048576).toFixed(0)} MB`); return; }
      let chunk = ''; while (chunk.length < 256 * 1024) chunk += gen.screen();
      sent += chunk.length; if (!win.isDestroyed()) win.webContents.send('terminal:data', { id: 't1', data: chunk });
      setTimeout(tick, Number(arg('gap', '16')));
    };
    setTimeout(tick, 300);
  });
  await win.loadFile(DIST);
  win.showInactive();
  await new Promise((r) => setTimeout(r, 3000));
  if (PLAIN) await win.webContents.insertCSS('*,*::before,*::after{backdrop-filter:none!important;-webkit-backdrop-filter:none!important;animation:none!important;transition:none!important}');
  // Open a PowerShell tab through the command palette (Ctrl+Shift+P), like a user would.
  await win.webContents.executeJavaScript(`(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'P', ctrlKey: true, shiftKey: true, bubbles: true }));
    await new Promise(r => setTimeout(r, 300));
    const i = document.querySelector('#pal-input'); i.value = 'New PowerShell tab'; i.dispatchEvent(new Event('input'));
    await new Promise(r => setTimeout(r, 200));
    i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    return 'tab opened';
  })()`).then((r) => console.log(r)).catch((e) => console.log('open error', e.message));
  if (PAGE === 'hidden') { await new Promise((r) => setTimeout(r, 1500)); await win.webContents.executeJavaScript("document.querySelector('[data-page=\"overview\"], [data-nav=\"overview\"]')?.click(); 'other page'"); }

  const rows = []; const t0 = Date.now();
  const sample = () => {
    const m = {}; for (const p of app.getAppMetrics()) { const k = p.type === 'Tab' ? 'renderer' : p.type === 'GPU' ? 'gpu' : p.type === 'Browser' ? 'main' : 'other';
      m[k] = (m[k] || 0) + Math.round((p.memory.privateBytes || p.memory.workingSetSize) / 1024); }
    rows.push({ s: Math.round((Date.now() - t0) / 1000), ...m });
  };
  const timer = setInterval(sample, 2000); sample();
  const HIDE = arg('hide', '');   // hide | min: the window goes to the tray / taskbar while output flows
  if (HIDE) setTimeout(() => (HIDE === 'min' ? win.minimize() : win.hide()), 3000);
  let flip = false;   // --resize=1: the window changes width twice a second (rewraps the scrollback each time)
  const rs = arg('resize', '0') === '1' ? setInterval(() => { flip = !flip; win.setSize(flip ? 1200 : 1600, 1000); }, 500) : null;
  await new Promise((r) => setTimeout(r, (SECS + 8) * 1000));
  if (rs) clearInterval(rs);
  if (HIDE) { win.showInactive(); await new Promise((r) => setTimeout(r, 4000)); sample(); }
  clearInterval(timer); sample();
  const seen = await win.webContents.executeJavaScript("(document.querySelector('.xterm-rows')?.innerText || '').slice(-120)").catch(() => '');
  console.log('terminal shows:', JSON.stringify(seen.slice(-80)));
  const max = (k) => Math.max(...rows.map((r) => r[k] || 0));
  const out = { label: LABEL, plain: PLAIN, page: PAGE, startRenderer: rows[1]?.renderer, maxRenderer: max('renderer'), endRenderer: rows.at(-1).renderer, maxGpu: max('gpu'), rows };
  fs.writeFileSync(path.join(require('os').tmpdir(), `sherlock-memory-${LABEL}.json`), JSON.stringify(out));
  console.log(`RESULT ${LABEL}: renderer start ${out.startRenderer} MB, max ${out.maxRenderer} MB, end ${out.endRenderer} MB; gpu max ${out.maxGpu} MB`);
  const grew = out.maxRenderer - out.startRenderer;
  const ok = grew <= GROW && out.maxRenderer <= MAX;
  console.log(ok ? `PASS: grew ${grew} MB (limit ${GROW}), max ${out.maxRenderer} MB (limit ${MAX})` : `FAIL: grew ${grew} MB (limit ${GROW}), max ${out.maxRenderer} MB (limit ${MAX})`);
  app.exit(ok ? 0 : 1);
});
