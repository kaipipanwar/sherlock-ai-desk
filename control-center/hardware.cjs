// Sherlock AI Desk (Claude Code, 2026-12-05): what can this PC run?
// detect() reads the graphics card, its memory (VRAM), RAM and free disk. recommend() turns that into
// the biggest local model size that fits, and says when Kaggle's free GPUs are worth it.
// Rule of thumb for 4-bit (Q4_K_M) models: about 0.6 GB per billion parameters + about 1.5 GB for the context.
// Only numbers leave this file; nothing is sent anywhere.
'use strict';
const os = require('node:os');
const fs = require('node:fs');
const { execFile } = require('node:child_process');

const GB = 1024 ** 3;
const run = (file, args, timeout = 8000) => new Promise((resolve) => {
  execFile(file, args, { timeout, windowsHide: true }, (err, stdout) => resolve(err ? '' : String(stdout || '')));
});

// NVIDIA first (exact numbers), then the Windows registry (real VRAM for AMD / Intel too; WMI caps it at 4 GB).
async function gpus() {
  const nv = await run('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits']);
  const list = nv.split(/\r?\n/).map((l) => l.split(',').map((x) => x.trim())).filter((p) => p[0] && Number(p[1]) > 0)
    .map(([name, mib]) => ({ name, vendor: 'nvidia', vramGB: round(Number(mib) / 1024) }));
  if (list.length) return list;
  const ps = "Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -ErrorAction SilentlyContinue | "
    + "ForEach-Object { '{0}|{1}' -f $_.DriverDesc, $_.'HardwareInformation.qwMemorySize' }";
  const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
  return out.split(/\r?\n/).map((l) => l.split('|')).filter((p) => p[0] && p[0].trim())
    .map(([name, bytes]) => ({ name: name.trim(), vendor: vendorOf(name), vramGB: round(Number(bytes) / GB || 0) }))
    .filter((g) => !/basic display|remote|virtual|parsec|meta/i.test(g.name));
}
const vendorOf = (n) => (/nvidia|geforce|rtx|gtx/i.test(n) ? 'nvidia' : /amd|radeon/i.test(n) ? 'amd' : /intel|arc|iris|uhd/i.test(n) ? 'intel' : 'other');
const round = (n) => Math.round(n * 10) / 10;

async function detect(dir = os.homedir()) {
  let diskFreeGB = 0;
  try { const s = fs.statfsSync(dir); diskFreeGB = round((s.bavail * s.bsize) / GB); } catch {}
  const cards = await gpus().catch(() => []);
  const best = cards.slice().sort((a, b) => b.vramGB - a.vramGB)[0] || null;
  return {
    cpu: (os.cpus()[0]?.model || '').trim(), cores: os.cpus().length,
    ramGB: round(os.totalmem() / GB), diskFreeGB, gpus: cards, gpu: best,
  };
}

// Model sizes Sherlock talks about (billions of parameters). Needs: GB of VRAM (or RAM on CPU) at 4 bits.
const SIZES = [32, 27, 14, 9, 8, 4, 2, 1];
const need = (b) => round(b * 0.6 + 1.5);

// Pure: hardware numbers in, advice out. Tested in hardware.test.cjs.
function recommend(hw) {
  const ram = Number(hw?.ramGB) || 0;
  const vram = Number(hw?.gpu?.vramGB) || 0;
  const vendor = hw?.gpu?.vendor || '';
  // A real graphics card: NVIDIA, or AMD / Intel with 6 GB or more (smaller ones are usually shared memory).
  const onGpu = vram >= 4 && (vendor === 'nvidia' || vram >= 6);
  // On a card: the card's memory decides (with under 8 GB RAM, loading needs RAM too).
  // On the processor: the model lives in RAM, Windows keeps 6 GB, and above ~8B it gets too slow to use.
  const budget = onGpu ? (ram >= 8 ? vram : Math.min(vram, ram - 2)) : Math.min(ram - 6, 6.5);
  const size = SIZES.find((b) => need(b) <= budget) || 0;
  const diskOk = (Number(hw?.diskFreeGB) || 0) >= need(size) + 5;
  const level = !size ? 'cloud' : !onGpu ? 'cpu' : size >= 27 ? 'big' : size >= 14 ? 'strong' : size >= 8 ? 'good' : 'small';
  const say = {
    cloud: 'This PC is too small for a local model. Use Free Brains (free cloud AIs) for everything.',
    cpu: `No usable graphics card, so a local model runs on the processor: slow. A ${size}B model is the most that fits; keep it for private questions and use Free Brains for the rest.`,
    small: `A small ${size}B local model fits on the graphics card. Good for private and simple questions; Free Brains for harder work.`,
    good: `A ${size}B local model fits on the graphics card. Good for private questions, everyday work and as a helper for the AI terminals.`,
    strong: `A ${size}B local model fits on the graphics card. Strong enough for most work on this PC alone.`,
    big: `A ${size}B local model fits on the graphics card. That is a big, smart model; it can do hard work without the cloud.`,
  }[level];
  return {
    level, sizeB: size, onGpu, needGB: size ? need(size) : 0, diskOk, summary: say,
    // Uncensored ("abliterated") copies are the same size as the normal model; only offered when the user says yes.
    uncensored: size ? { sizeB: size, note: `An uncensored ${size}B model fits too (same size). Off unless you switch it on.` } : null,
    // Kaggle: free GPUs in the cloud for a bigger model, when this PC cannot run 27B itself.
    kaggle: size < 27
      ? { worth: true, note: 'For bigger models than this PC can hold, Sherlock can use Kaggle\'s free GPUs (free account, phone check, weekly hour limit). Never for private words.' }
      : { worth: false, note: 'This PC already runs big models; Kaggle is not needed.' },
  };
}

// ── Hardware levels (2026-12-05, advice from GPT-6-Astra and Fable) ──
// Sherlock must give value while staying light on every PC. On an unknown PC it starts at the lowest level that fits
// and lets the user move up; it never starts high and falls back. Pure: tested in hardware.test.cjs.
//   budgetMB    what Sherlock's own window and helpers may use when idle (local models and AI terminals not counted)
//   effects     full = glass, blur and animations; light = no blur; off = no blur, no animations, no transitions
//   freeAfterMin  a window hidden in the tray this long is closed to free its memory (terminals keep running)
//   voiceIdleMin  the local voice stops after this many quiet minutes
//   localAgents   a local model is offered for the coding terminals (Claude Code / Codex need a 32K+ context)
const TIERS = {
  lite: { label: 'Lite', budgetMB: 450, effects: 'off', freeAfterMin: 2, voiceIdleMin: 2, localAgents: false },
  standard: { label: 'Standard', budgetMB: 600, effects: 'light', freeAfterMin: 5, voiceIdleMin: 4, localAgents: false },
  plus: { label: 'Plus', budgetMB: 850, effects: 'full', freeAfterMin: 10, voiceIdleMin: 4, localAgents: true },
  workstation: { label: 'Workstation', budgetMB: 1000, effects: 'full', freeAfterMin: 15, voiceIdleMin: 4, localAgents: true },
};
function tier(hw) {
  const ram = Number(hw?.ramGB) || 0;
  const r = recommend(hw);
  const vram = r.onGpu ? Number(hw?.gpu?.vramGB) || 0 : 0;
  const id = ram >= 30 && vram >= 12 ? 'workstation' : vram >= 6 && ram >= 12 ? 'plus' : ram >= 12 ? 'standard' : 'lite';
  return { id, ...TIERS[id] };
}

module.exports = { detect, recommend, need, tier, TIERS };
