// One-time setup of the Sherlock cloud inbox. Run it in your own PowerShell window:
//   node D:\the user\Sherlock\control-center\cloud-inbox\setup.cjs
// It asks for your Telegram bot token (hidden), puts the Worker on Cloudflare, stores the
// secrets there, connects Telegram to it, and hands Sherlock its inbox key (Sherlock locks it with
// Windows encryption on its next start). No secret is printed or written into the project.
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const WRANGLER = 'wrangler@4.162.0';
const here = __dirname;

function run(args, { input, capture } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('npx', ['--yes', WRANGLER, ...args], { cwd: here, shell: true, stdio: [input == null ? 'inherit' : 'pipe', capture ? 'pipe' : 'inherit', 'inherit'] });
    let out = '';
    if (capture) child.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
    if (input != null) { child.stdin.write(input); child.stdin.end(); }
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`wrangler ${args[0]} stopped with code ${code}`))));
  });
}

// Read a line without showing what is typed.
function askHidden(question) {
  return new Promise((resolve) => {
    process.stdout.write(question);
    const stdin = process.stdin;
    stdin.setRawMode?.(true); stdin.resume(); stdin.setEncoding('utf8');
    let value = '';
    const onData = (ch) => {
      if (ch === '\r' || ch === '\n') { stdin.setRawMode?.(false); stdin.pause(); stdin.off('data', onData); process.stdout.write('\n'); resolve(value.trim()); }
      else if (ch === '\u0003') process.exit(1);
      else if (ch === '\b' || ch === '\u007f') value = value.slice(0, -1);
      else value += ch;
    };
    stdin.on('data', onData);
  });
}

(async () => {
  console.log('\nSHERLOCK cloud inbox setup\n');
  console.log('Step 1/5: Cloudflare sign-in (a browser may open).');
  try { await run(['whoami'], { capture: true }).then((out) => { if (/not authenticated|You are not/i.test(out)) throw new Error('login'); }); }
  catch { await run(['login']); }

  console.log('\nStep 2/5: Your Telegram bot token from @BotFather (it stays hidden).');
  const token = await askHidden('Bot token: ');
  if (!/^\d{5,15}:[A-Za-z0-9_-]{30,60}$/.test(token)) throw new Error('That does not look like a bot token. Copy it again from @BotFather.');
  const me = await fetch(`https://api.telegram.org/bot${token}/getMe`).then((r) => r.json()).catch(() => null);
  if (!me?.ok) throw new Error('Telegram did not accept this token.');
  console.log(`Bot found: @${me.result.username}`);

  const webhookSecret = crypto.randomBytes(24).toString('hex');
  const pairCode = String(crypto.randomInt(100000, 999999));
  const sherlockKey = crypto.randomBytes(32).toString('base64url');

  console.log('\nStep 3/5: Putting the inbox on Cloudflare.');
  const out = await run(['deploy'], { capture: true });
  const url = (out.match(/https:\/\/[a-z0-9.-]+\.workers\.dev/i) || [])[0];
  if (!url) throw new Error('Could not find the Worker address in the deploy output.');

  console.log('\nStep 4/5: Saving the secrets on Cloudflare.');
  for (const [name, value] of [['BOT_TOKEN', token], ['WEBHOOK_SECRET', webhookSecret], ['PAIR_CODE', pairCode], ['SHERLOCK_KEY', sherlockKey]]) {
    await run(['secret', 'put', name], { input: value });
  }

  console.log('\nStep 5/5: Connecting Telegram to the inbox.');
  const hook = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: `${url}/telegram`, secret_token: webhookSecret, allowed_updates: ['message', 'edited_message'] }),
  }).then((r) => r.json()).catch(() => null);
  if (!hook?.ok) throw new Error('Telegram did not accept the inbox address.');

  // Sherlock reads this file once, locks the key with Windows encryption, and deletes the file.
  const appData = path.join(process.env.APPDATA || '', 'sherlock-control-center');
  fs.mkdirSync(appData, { recursive: true });
  fs.writeFileSync(path.join(appData, 'inbox-setup.json'), JSON.stringify({ url, key: sherlockKey }), { mode: 0o600 });

  console.log(`\nDone. Last step, on your phone:\n  1. Open Telegram and find @${me.result.username}\n  2. Send this message:  /pair ${pairCode}\n  3. The bot answers "Paired with Sherlock".\nThen restart Sherlock once.\n`);
})().catch((error) => { console.error(`\nSetup stopped: ${error.message}\n`); process.exit(1); });
