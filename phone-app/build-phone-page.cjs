// Joins phone.src.html with the brain circle snippet and the tactical style, and writes the page the Android app
// carries inside it. Run: node build-phone-page.cjs   (then build the APK)
// (2026-11-22) The tactical style (tactical-phone.snippet.css) goes into BOTH phone pages, so they look the same.
const fs = require('fs');
const path = require('path');

const here = __dirname;
const src = fs.readFileSync(path.join(here, 'phone.src.html'), 'utf8');
const snippet = fs.readFileSync(path.join(here, 'brain-circle.snippet.html'), 'utf8').replace(/^<!--[\s\S]*?-->\s*/, '');
const tactical = `<style>\n${fs.readFileSync(path.join(here, 'tactical-phone.snippet.css'), 'utf8').trim()}\n</style>`;
if (!src.includes('<!--BRAIN-->')) throw new Error('phone.src.html has no <!--BRAIN--> marker');
if (!src.includes('<!--TACTICAL-->')) throw new Error('phone.src.html has no <!--TACTICAL--> marker');
const out = path.join(here, 'app', 'src', 'main', 'assets', 'phone.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, src.replace('<!--BRAIN-->', () => snippet).replace('<!--TACTICAL-->', () => tactical));
console.log('Wrote', out);

// Keep the laptop-served phone page (control-center/public/mobile.html) on the same circle and the same look.
const mobile = path.join(here, '..', 'control-center', 'public', 'mobile.html');
let m = fs.readFileSync(mobile, 'utf8');
const re = /(<!--BRAIN-START[^>]*-->\r?\n)[\s\S]*?(<!--BRAIN-END-->)/;
if (!re.test(m)) throw new Error('mobile.html has no BRAIN-START/BRAIN-END markers');
m = m.replace(re, (_, a, b) => a + snippet.trim() + '\n' + b);
const reT = /(<!--TACTICAL-START-->\r?\n)[\s\S]*?(<!--TACTICAL-END-->)/;
if (!reT.test(m)) m = m.replace('<!--BRAIN-END-->', '<!--BRAIN-END-->\n<!--TACTICAL-START-->\n<!--TACTICAL-END-->');
m = m.replace(reT, (_, a, b) => a + tactical + '\n' + b);
fs.writeFileSync(mobile, m);
console.log('Updated', mobile);

// (2026-11-30) Kaggle Spy from the phone: the app carries the same notebook code the laptop pushes to Kaggle.
const spySrc = path.join(here, '..', 'control-center', 'kaggle', 'templates', 'spy-llm', 'serve.py');
fs.copyFileSync(spySrc, path.join(here, 'app', 'src', 'main', 'assets', 'spy-serve.py'));
console.log('Copied Kaggle Spy notebook code into the app');
