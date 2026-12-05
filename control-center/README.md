# Sherlock Control Center

Native Electron desktop dashboard for Sherlock. The UI build is in `dist`; run the desktop app with **Run Sherlock Control Center.bat** after Node.js and internet access are available for Electron's Windows runtime.

The app reads Sherlock health history, local CLI usage logs, Ollama models, and the OpenJarvis local API. Network discovery only runs after you click Scan. Model quota totals are not available from local logs, so the usage page reports observed tokens and points to provider account pages for official limits.

The live terminal sends only the text you type to the selected local CLI. Switching an active terminal asks before ending its process. Antigravity is shown as missing when its command is not installed; Hermes reports its dependency repair requirement without running a repair automatically.

To launch manually from this folder:

```powershell
npm install
npm run dev
```
