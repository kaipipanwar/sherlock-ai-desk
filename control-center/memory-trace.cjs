// Window memory, part by part (Claude Code, 2026-12-05). Reads a Chromium memory-infra trace (JSON) and says how big
// each part of each process was in its last memory dump: blink_gc (page elements), v8 (JavaScript), partition_alloc
// (layout and style), cc (drawing layers), gpu, skia, malloc... The biggest part of the window process names the cause
// of a memory burst. Used by main.cjs when the window passes 1 GB; also by hand:
//   node control-center/memory-trace.cjs <file.trace>
'use strict';
const fs = require('node:fs');

// "0x1a2b" or a number -> MB
const mb = (v) => Math.round((typeof v === 'string' ? parseInt(v, 16) : Number(v) || 0) / 1048576);

function summarize(file) {
  const trace = JSON.parse(fs.readFileSync(file, 'utf8'));
  const events = Array.isArray(trace) ? trace : trace.traceEvents || [];
  const names = {};                       // pid -> "Renderer", "GPU Process", "Browser"
  for (const e of events) if (e.ph === 'M' && e.name === 'process_name') names[e.pid] = e.args?.name || '';
  const last = {};                        // pid -> allocators of its newest dump
  for (const e of events) {
    const alloc = e.ph === 'v' && e.args?.dumps?.allocators;
    if (alloc && (!last[e.pid] || e.ts >= last[e.pid].ts)) last[e.pid] = { ts: e.ts, alloc };
  }
  const out = [];
  for (const [pid, { alloc }] of Object.entries(last)) {
    const parts = {};
    for (const [name, a] of Object.entries(alloc)) {
      if (name.includes('/')) continue;   // top level only: "blink_gc", not "blink_gc/main/heap"
      const size = mb(a.attrs?.size?.value ?? a.attrs?.effective_size?.value);
      if (size > 0) parts[name] = size;
    }
    const top = Object.entries(parts).sort((x, y) => y[1] - x[1]).slice(0, 8);
    out.push({ pid: Number(pid), process: names[pid] || '?', top: Object.fromEntries(top) });
  }
  return out;
}

module.exports = { summarize };
if (require.main === module) {
  for (const p of summarize(process.argv[2])) console.log(`${p.process} (${p.pid}): ${Object.entries(p.top).map(([k, v]) => `${k} ${v} MB`).join(', ')}`);
}
