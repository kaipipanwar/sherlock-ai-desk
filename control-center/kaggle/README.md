# Sherlock Kaggle runner (step 1)

Sends small, private jobs to Kaggle and brings the results back. It works with plain `node`, with or without Sherlock.

## Use it
    node cli.cjs add my-backtest   # put a job in the queue
    node cli.cjs tick                   # one scheduler step: check, import, push
    node cli.cjs status                 # list jobs
    node cli.cjs ledger                 # GPU hours used this week (cap 26 h, resets Saturday 00:00 UTC)
    node cli.cjs upload <folder> <slug> # upload a private dataset through the privacy gate
    node test-privacy.cjs               # tests for the privacy gate

Inside Sherlock, `main.cjs` calls `start()` and runs `tick` every 10 minutes (switch: `KAGGLE_ENABLED`).

## Files
- `kaggle-runner.cjs`: queue (`queue.json`), ledger (`ledger.json`), scheduler, push, importer. Log: `runner.log`.
- `privacy-gate.cjs`: the only upload path. Allowlist (`share-manifest.json`, `shareable: true`), path blocks, secret and health-word scan. Datasets are always private.
- `kcli.cjs`: runs the Kaggle CLI safely (no shell, timeouts, secrets removed from logs).
- `templates/<type>/`: the notebook code plus `template.json`.
- `runs/<id>/push` and `runs/<id>/output`: what was sent and what came back.

## Rules
- Kernels and datasets are always private.
- One GPU job at a time; a GPU job starts only if the week has room (estimated hours x 1.25).
- A job is given up after `maxMinutes + 30`. One retry at most.
- A result is accepted only if `manifest.json` lists each output file with a matching sha256. Downloaded files are never run.
- The token in `%USERPROFILE%\.kaggle` is never read by this code.

## Kaggle Spy (2026-11-30; replaced the video maker)
An uncensored chat model on Kaggle's 2x T4, for the user's own use (adults only; offered only when they switch uncensored models on). Code: `spy.cjs` (laptop side), `templates/spy-llm/serve.py` (Kaggle side).
- `node cli.cjs spy start [--fast] [--wait] | status | ask "..." | stop` (add `--dry` to `start` for a free CPU test of the pipes).
- Kaggle side: downloads the GGUF from Hugging Face (8 parallel ranges, ~1 min for 20 GB), takes the newest ready-made llama.cpp CUDA build
  (builds it there if the image is too old), starts `llama-server` on both GPUs (MTP fast-draft, falls back without it), and opens a
  Cloudflare quick tunnel. A small proxy checks the session key on every request. Chat text is never printed or saved.
- Stops itself after 7 idle minutes or 90 minutes (max 8 GPU hours a week; the notebook is deleted after); `stop` ends it at once (`/sherlock/stop`, or deletes the kernel if not ready yet).
- Models: Best = `0bserverx/Qwen3.8-27B-Heretic-Abliterated-Uncensored-GGUF` `RVN-Q5_K_M-multilingual-mtp.gguf`;
  Fast = `llmfan46/Qwen3.6-35B-A3B-uncensored-heretic-Native-MTP-Preserved-GGUF` Q4_K_M.
- The session key and tunnel address stay in `runs/<id>/session.local.json` and are wiped when the session ends.
- The old video code (Wan 2.2) is in `retired-video/`.
