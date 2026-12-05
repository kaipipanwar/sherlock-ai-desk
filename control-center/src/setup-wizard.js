// Sherlock AI Desk (Claude Code, 2026-12-05): the first-run setup wizard.
// Eight short steps: you, folders, this PC, tools (programs to download, with their sign-up pages), free AI keys,
// phone, Telegram, done.
// Every answer is saved as soon as you press Next, so closing the wizard loses nothing.
// Keys go straight to secrets.json (locked by Windows); they never stay on screen.
import './setup-wizard.css';

const esc = (v = '') => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STEPS = ['You', 'Folders', 'This PC', 'Tools', 'Free AI', 'Phone', 'Telegram', 'Done'];
const at = (name) => STEPS.indexOf(name);   // steps by name, so a new step never shifts the others

// deps from renderer.js: keyInfo (KEY_INFO), spotKeys, toast, runInShell(command), afterKeys()
export async function openSetupWizard(deps) {
  if (document.querySelector('.wiz-scrim')) return;
  const sb = window.sherlock;
  if (!sb.setupInfo || !sb.pickFolder) { deps.toast('Close Sherlock from the tray and open it again once, then run the setup.', 'warn'); return; }
  const [prof, info] = await Promise.all([sb.profileGet(), sb.setupInfo()]);
  const st = { step: 0, prof: { ...prof }, info, hw: null, tools: null, keys: {}, phone: null };
  const back = document.activeElement;

  const scrim = document.createElement('div');
  scrim.className = 'wiz-scrim';
  scrim.innerHTML = `<div class="wiz" role="dialog" aria-modal="true" aria-labelledby="wiz-title">
    <ol class="wiz-steps">${STEPS.map((s, i) => `<li data-i="${i}">${esc(s)}</li>`).join('')}</ol>
    <div class="wiz-body" id="wiz-body"></div>
    <div class="wiz-foot">
      <button type="button" class="wiz-btn ghost" id="wiz-later">Finish later</button>
      <span class="wiz-gap"></span>
      <button type="button" class="wiz-btn ghost" id="wiz-back">Back</button>
      <button type="button" class="wiz-btn" id="wiz-next">Next</button>
    </div></div>`;
  document.body.append(scrim);
  const $ = (s) => scrim.querySelector(s);
  const body = $('#wiz-body');
  const close = () => { scrim.remove(); back?.focus?.(); };

  const field = (id, label, value, hint = '', extra = '') => `<label class="wiz-field"><span>${esc(label)}</span>
    <input id="${id}" type="text" value="${esc(value)}" autocomplete="off" spellcheck="false" ${extra}>${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
  const folder = (id, label, value, hint) => `<label class="wiz-field"><span>${esc(label)}</span>
    <span class="wiz-row"><input id="${id}" type="text" value="${esc(value)}" spellcheck="false"><button type="button" class="wiz-btn ghost" data-pick="${id}">Choose…</button></span>
    <small>${esc(hint)}</small></label>`;

  const views = [
    // 0. You
    () => `<h2 id="wiz-title">Welcome to Sherlock</h2>
      <p>A few questions, about five minutes. You can change every answer later.</p>
      ${field('wiz-name', 'What should Sherlock call you?', st.prof.name, 'Your first name is enough.', 'maxlength="60"')}
      <label class="wiz-check"><input id="wiz-l2" type="checkbox" ${st.prof.secondLanguage ? 'checked' : ''}> English is my second language (Sherlock will use plainer words)</label>
      ${field('wiz-private', 'Private words (optional)', st.prof.privateWords.join(', '), 'Your surname, town, a health word… A message with one of these words stays on this PC and never goes to a cloud AI. Your name is always private.')}`,
    // 1. Folders
    () => `<h2 id="wiz-title">Where Sherlock keeps things</h2>
      <p>Sherlock needs a work folder, and a notes folder that every AI shares as its memory (it opens in Obsidian).</p>
      ${folder('wiz-home', 'Work folder', st.prof.homeDir || st.info.homeDir, 'Tools, voice and AI instructions live here.')}
      ${folder('wiz-vault', 'Notes folder (the second brain)', st.prof.vaultDir || st.info.vaultDir, 'Plain Markdown notes. Put it somewhere you back up.')}
      <p class="wiz-note">A new folder is used after Sherlock restarts.</p>`,
    // 2. This PC
    () => {
      if (!st.hw) return `<h2 id="wiz-title">What can this PC run?</h2><p class="wiz-wait">Checking the graphics card, memory and disk…</p>`;
      if (st.hw.error) return `<h2 id="wiz-title">What can this PC run?</h2><p class="wiz-bad">${esc(st.hw.error)}</p><p>You can still use the free cloud AIs on the next step.</p>`;
      const { hw, advice } = st.hw;
      const card = hw.gpu ? `${esc(hw.gpu.name)} (${hw.gpu.vramGB} GB)` : 'none found';
      return `<h2 id="wiz-title">What can this PC run?</h2>
        <dl class="wiz-facts"><dt>Graphics card</dt><dd>${card}</dd><dt>Memory</dt><dd>${hw.ramGB} GB</dd><dt>Free disk</dt><dd>${hw.diskFreeGB} GB</dd></dl>
        <p class="wiz-advice">${esc(advice.summary)}</p>
        ${st.hw.level ? `<p class="wiz-note">Sherlock will run at the <b>${esc(st.hw.level.label)}</b> level on this PC${st.hw.level.effects === 'off' ? ' (no glass blur or animations, to stay light)' : st.hw.level.effects === 'light' ? ' (no glass blur, to stay light)' : ''}. Change it any time: Ctrl+K, "Look and memory".</p>` : ''}
        ${advice.sizeB && !advice.diskOk ? `<p class="wiz-bad">The disk is nearly full: a ${advice.sizeB}B model needs about ${advice.needGB + 5} GB free.</p>` : ''}
        ${advice.uncensored ? `<label class="wiz-check"><input id="wiz-unc" type="checkbox" ${st.prof.allowUncensored ? 'checked' : ''}> Allow uncensored models. ${esc(advice.uncensored.note)} They answer anything, so they are only for you, an adult.</label>` : ''}
        <p class="wiz-note">${esc(advice.kaggle.note)}${advice.kaggle.worth ? ' <a href="https://www.kaggle.com/account/login" target="_blank" rel="noopener">Make a Kaggle account</a>' : ''}</p>`;
    },
    // 3. Tools: what is on this PC, and where to get the rest (download + make an account)
    () => {
      const head = `<h2 id="wiz-title">Programs Sherlock works with</h2>
        <p>Sherlock checked this PC. Get what is missing: <b>Download</b> opens the official page in your browser, <b>Make an account</b> opens its sign-up page. Install it, then press <b>Check again</b>.</p>`;
      if (!st.tools) return `${head}<p class="wiz-wait">Looking for programs…</p>`;
      if (st.tools.error) return `${head}<p class="wiz-bad">${esc(st.tools.error)}</p>`;
      const has = (id) => st.tools.some((t) => t.id === id && t.found);
      const row = (t) => `<li><span class="wiz-dot ${t.found ? 'on' : ''}" aria-label="${t.found ? 'installed' : 'not installed'}"></span>
        <b>${esc(t.name)}</b><span>${esc(t.why)}</span>
        <span class="wiz-acts">${t.found ? '<em>Installed</em>'
          : `${t.install && (!t.needs || has(t.needs)) ? `<button type="button" class="wiz-btn ghost" data-install="${esc(t.id)}">Install</button>` : ''}<a href="${esc(t.download)}" target="_blank" rel="noopener">Download</a>`}
          ${t.account ? `<a href="${esc(t.account)}" target="_blank" rel="noopener">${t.found ? 'Sign in' : 'Make an account'}</a>` : ''}</span></li>`;
      const group = (title, need) => `<h3 class="wiz-sub">${title}</h3><ul class="wiz-keys wiz-tools">${st.tools.filter((t) => t.need === need).map(row).join('')}</ul>`;
      const ais = st.tools.filter((t) => t.need === 'ai');
      return `${head}${group('To get going', 'start')}${group('Makes Sherlock better', 'helpful')}${group('AI terminals (one is enough to start)', 'ai')}
        ${ais.some((t) => t.found) ? '' : '<p class="wiz-note">No AI terminal yet. Gemini CLI is free with a Google account: install Node.js first, then press its Install button.</p>'}
        <p class="wiz-note">After an AI terminal is installed, open it once from Sherlock (Ctrl+K, its name) and sign in. You can skip this step and come back.</p>
        <button type="button" class="wiz-btn ghost" id="wiz-recheck">Check again</button>`;
    },
    // 4. Free AI keys
    () => `<h2 id="wiz-title">Free cloud AIs (Free Brains)</h2>
      <p>Each site gives a free key. One is enough to start; more keys = more free work a day. Open a site, sign in, make a key, copy it, paste it below.</p>
      <ul class="wiz-keys">${deps.keyInfo.map((k) => `<li><span class="wiz-dot ${st.keys[k.name] ? 'on' : ''}" aria-label="${st.keys[k.name] ? 'saved' : 'not saved'}"></span>
        <b>${esc(k.label.replace(/ key$/, ''))}</b><span>${esc(k.hint)}</span><a href="${esc(k.url)}" target="_blank" rel="noopener">Get key</a></li>`).join('')}</ul>
      <label class="wiz-field"><span>Paste one or more keys</span><textarea id="wiz-keytext" rows="2" spellcheck="false" autocomplete="off" placeholder="gsk_…  nvapi-…  AIza…"></textarea></label>
      <span class="wiz-row"><button type="button" class="wiz-btn" id="wiz-savekeys">Test and save</button><span id="wiz-keyout" class="wiz-out" role="status"></span></span>`,
    // 5. Phone
    () => {
      const p = st.phone;
      const links = p ? [...(p.home || []), ...(p.away || [])] : [];
      return `<h2 id="wiz-title">Sherlock on your phone</h2>
        <p>Talk to Sherlock and watch your terminals from your phone. The phone must be on the same Wi-Fi as this PC (or on Tailscale when away).</p>
        ${!p ? '<p class="wiz-wait">Looking for this PC on the network…</p>'
          : links.length ? `<p>On the phone, open this link in the browser (it holds a private pairing key, so do not share it):</p><ul class="wiz-links">${links.map((l) => `<li><code>${esc(l)}</code></li>`).join('')}</ul>
            <span class="wiz-row"><button type="button" class="wiz-btn ghost" id="wiz-phonesend">Open it on my phone (USB cable)</button><span id="wiz-phoneout" class="wiz-out" role="status"></span></span>`
          : '<p class="wiz-bad">This PC is not on a private network now. Connect to your home Wi-Fi and open this step again.</p>'}
        <p class="wiz-note">You can skip this. The link is always on the This PC page.</p>`;
    },
    // 6. Telegram
    () => `<h2 id="wiz-title">Your own Telegram bot (optional)</h2>
      <p>Send reels, videos and notes to Sherlock from anywhere. Each person makes their own free bot, so your messages stay yours.</p>
      <ol class="wiz-list"><li>In Telegram, open <a href="https://t.me/BotFather" target="_blank" rel="noopener">BotFather</a>, send <code>/newbot</code>, give it a name.</li>
        <li>BotFather gives you a token. Keep it secret.</li>
        <li>Make a free Cloudflare account (the bot's inbox lives there).</li>
        <li>Press the button. A terminal asks for the token (hidden) and does the rest.</li></ol>
      <button type="button" class="wiz-btn ghost" id="wiz-tg">Start Telegram setup</button>`,
    // 7. Done
    () => `<h2 id="wiz-title">All set${st.prof.name ? `, ${esc(st.prof.name)}` : ''}</h2>
      <p>Sherlock is ready. Press <kbd>Ctrl</kbd>+<kbd>K</kbd> any time to find a page or an action, and "Run the setup wizard" to come back here.</p>
      ${Object.values(st.keys).some(Boolean) ? '' : '<p class="wiz-bad">No free AI key yet. Sherlock can still use the AIs on this PC, but add a key soon (step "Free AI").</p>'}`,
  ];

  // Read the inputs of the step being left and save them.
  async function saveStep() {
    const v = (id) => $(id)?.value.trim() ?? '';
    const patch = {};
    if (st.step === 0) {
      Object.assign(patch, { name: v('#wiz-name'), secondLanguage: !!$('#wiz-l2')?.checked,
        privateWords: v('#wiz-private').split(/[,;]+/).map((w) => w.trim()).filter(Boolean) });
    } else if (st.step === 1) {
      for (const [id, key, def] of [['#wiz-home', 'homeDir', st.info.homeDir], ['#wiz-vault', 'vaultDir', st.info.vaultDir]]) {
        const d = v(id);
        if (d && !/^[a-zA-Z]:\\|^\\\\/.test(d)) throw new Error('A folder must be a full path, like D:\\Sherlock.');
        if (d !== def || st.prof[key]) patch[key] = d;   // keep '' (the default) unless it was changed
      }
    } else if (st.step === at('This PC') && $('#wiz-unc')) patch.allowUncensored = $('#wiz-unc').checked;
    if (Object.keys(patch).length) st.prof = await sb.profileSave(patch);
  }

  async function loadStep() {
    if (st.step === at('This PC') && !st.hw) st.hw = await sb.hardwareCheck().catch((e) => ({ error: `The check did not work: ${e.message}` }));
    if (st.step === at('Tools') && !st.tools) st.tools = await (sb.setupTools?.() ?? Promise.reject(new Error('Restart Sherlock once to use this step.'))).catch((e) => ({ error: e.message }));
    if (st.step === at('Free AI') || st.step === at('Done')) st.keys = await sb.secretsStatus().catch(() => ({}));
    if (st.step === at('Phone') && !st.phone) st.phone = await sb.mobileInfo().catch(() => ({ home: [], away: [] }));
  }

  function draw() {
    body.innerHTML = views[st.step]();
    scrim.querySelectorAll('.wiz-steps li').forEach((li, i) => { li.classList.toggle('done', i < st.step); li.toggleAttribute('aria-current', i === st.step); });
    $('#wiz-back').hidden = st.step === 0;
    $('#wiz-later').hidden = st.step === STEPS.length - 1;
    $('#wiz-next').textContent = st.step === STEPS.length - 1 ? 'Start using Sherlock' : [at('Tools'), at('Phone'), at('Telegram')].includes(st.step) ? 'Next (or skip)' : 'Next';
    body.querySelector('input, textarea, button')?.focus();
  }

  async function go(to) {
    try { await saveStep(); } catch (e) { deps.toast(e.message, 'error'); return; }
    st.step = to; draw();
    await loadStep(); if (st.step === to) draw();
  }

  async function saveKeys() {
    const area = $('#wiz-keytext'), out = $('#wiz-keyout');
    const { found, unknown } = deps.spotKeys(area.value);
    area.value = '';   // keys leave the screen at once
    const names = Object.keys(found);
    if (!names.length) { out.textContent = unknown ? 'This key is not from one of these five sites. Add it later on the This PC page.' : 'No key found. Paste the key itself (one long word).'; return; }
    out.textContent = 'Testing…';
    const lines = [];
    const label = (n) => deps.keyInfo.find((k) => k.name === n)?.label.replace(/ key$/, "") || n;
    for (const n of names) {
      try { await sb.secretsSet(n, found[n]); lines.push(`✓ ${label(n)} saved`); } catch (e) { lines.push(`✗ ${label(n)}: ${e.message || 'not saved'}`); }
    }
    st.keys = await sb.secretsStatus().catch(() => st.keys);
    await deps.afterKeys?.();
    draw();
    $('#wiz-keyout').textContent = lines.join('  ');
  }

  body.addEventListener('click', async (e) => {
    const pick = e.target.closest('[data-pick]');
    if (pick) { const input = $(`#${pick.dataset.pick}`); const d = await sb.pickFolder(input.value); if (d) input.value = d; return; }
    if (e.target.id === 'wiz-savekeys') { void saveKeys(); return; }
    if (e.target.id === 'wiz-phonesend') {
      const out = $('#wiz-phoneout'); out.textContent = 'Sending…';
      const r = await sb.mobileOpenOnPhone().catch((err) => ({ ok: false, error: err.message }));
      out.textContent = r.ok ? 'Opened on the phone.' : (r.error || 'The phone did not answer. Use the link instead.');
      return;
    }
    if (e.target.id === 'wiz-tg') { close(); deps.runInShell(`node "${st.info.telegramScript}"`); }
    if (e.target.id === 'wiz-recheck') { st.tools = null; draw(); await loadStep(); draw(); return; }
    // Install an AI terminal with its official command, in a PowerShell tab the user can watch. The wizard stays
    // open behind it ('Finish later' keeps every answer); the user comes back with Ctrl+K, "setup".
    const inst = e.target.closest('[data-install]');
    if (inst) {
      const t = st.tools.find((x) => x.id === inst.dataset.install);
      if (!t?.install) return;
      try { await saveStep(); } catch {}
      close();
      deps.toast(`Installing ${t.name}. When it finishes, type ${t.after} in the terminal to sign in. Ctrl+K, "setup" brings you back.`, 'ok');
      deps.runInShell(t.install);
    }
  });
  $('#wiz-back').addEventListener('click', () => void go(st.step - 1));
  $('#wiz-later').addEventListener('click', async () => { try { await saveStep(); } catch {} close(); deps.toast('Setup saved. Finish it any time: Ctrl+K, "setup".', 'ok'); });
  $('#wiz-next').addEventListener('click', async () => {
    if (st.step < STEPS.length - 1) { void go(st.step + 1); return; }
    st.prof = await sb.profileSave({ setupDone: true });
    close(); deps.toast('Setup finished. Welcome!', 'ok');
  });
  scrim.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); $('#wiz-later').click(); } });
  draw();
}
