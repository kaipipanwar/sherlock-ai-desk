'use strict';
// Use without Sherlock:  node cli.cjs add my-backtest | tick | status | ledger | upload <folder> <slug>
// Kaggle Spy (any AI harness can use this; 2026-11-29, replaces the old video maker):
//   node cli.cjs spy start [--fast] [--wait]   start the uncensored model on Kaggle's GPUs (5-15 min until ready)
//   node cli.cjs spy status                    is it on, starting or ready?
//   node cli.cjs spy ask "question"            one question, the answer is printed (needs a ready session)
//   node cli.cjs spy stop                      stop it now (it also stops by itself after 20 idle minutes)
const runner = require('./kaggle-runner.cjs');

const flag = (args, name) => args.includes(name);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const argv = process.argv.slice(2);
  const [cmd, a, b] = argv;
  if (cmd === 'add' && a) console.log(await runner.addJob(a));
  else if (cmd === 'tick') console.log(JSON.stringify(await runner.tick(), null, 2));
  else if (cmd === 'status') console.table(runner.status());
  else if (cmd === 'ledger') console.log(JSON.stringify(runner.ledgerSummary(), null, 2));
  else if (cmd === 'upload' && a && b) console.log(await require('./privacy-gate.cjs').uploadDataset(a, b));
  else if (cmd === 'spy') {
    const spy = require('./spy.cjs');
    const show = (s) => console.log(`${s.on ? 'ON' : 'OFF'} - ${s.text}${s.ready ? ' (ready)' : ''} - ${s.model}${s.on ? `, ${s.minutes} min` : ''}`);
    if (a === 'start') {
      let s = await spy.start({ mode: flag(argv, '--fast') ? 'fast' : 'best', dry: flag(argv, '--dry'), by: process.env.SHERLOCK_AGENT || 'a harness' });
      show(s);
      if (!flag(argv, '--wait')) { spy.stopLoop(); return; }
      let last = '';
      for (let i = 0; i < 120; i++) {
        await sleep(15000); s = spy.status();
        if (s.text !== last) { show(s); last = s.text; }
        if (s.ready || !s.on) break;
      }
      spy.stopLoop(); return;
    }
    if (a === 'stop') { show(await spy.stop()); spy.stopLoop(); return; }
    if (a === 'ask' && b) {
      // A CLI process has no live log yet: follow it until the session reports ready (a few seconds).
      spy.kick();
      for (let i = 0; i < 20 && !spy.status().ready && spy.status().on; i++) await sleep(3000);
      const reply = await spy.chat({ messages: [{ role: 'user', content: b }], onDelta: (d) => process.stdout.write(d) });
      process.stdout.write(reply ? '\n' : '(no answer)\n'); spy.stopLoop(); return;
    }
    spy.kick(); await sleep(4000); show(spy.status()); spy.stopLoop(); return;
  }
  else console.log('usage: node cli.cjs add <type> | tick | status | ledger | upload <folder> <slug> | spy start [--fast] [--wait] | spy status | spy ask "<question>" | spy stop');
})().catch((e) => { console.error('error:', e.message); process.exit(1); });
