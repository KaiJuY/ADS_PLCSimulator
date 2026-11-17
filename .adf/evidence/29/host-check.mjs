// Stage I driver for #29: drives the real Host's /simulation page in headless Edge.
// Usage: start the Host (web http://localhost:5230), then: node .adf/evidence/29/host-check.mjs [baseUrl]
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = (process.argv[2] ?? 'http://localhost:5230').replace(/\/$/, '');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9343;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(join(tmpdir(), 'edge29i-'));
const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--window-size=1200,800', 'about:blank'], { stdio: 'ignore' });

let version;
for (let i = 0; i < 50 && !version; i++) { try { version = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); } catch { await sleep(200); } }
const connect = async (url) => {
  const ws = new WebSocket(url);
  await new Promise((r) => ws.addEventListener('open', r));
  return ws;
};
const browser = await connect(version.webSocketDebuggerUrl);
const browserPending = new Map();
let browserId = 0;
browser.addEventListener('message', (e) => { const m = JSON.parse(e.data); browserPending.get(m.id)?.(m); browserPending.delete(m.id); });
const browserSend = (method, params = {}) => new Promise((r) => { const n = ++browserId; browserPending.set(n, r); browser.send(JSON.stringify({ id: n, method, params })); });

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const note = (text) => console.log(`NOTE  ${text}`);
const pages = [];

async function load(url, options = {}) {
  const created = await browserSend('Target.createTarget', { url: 'about:blank' });
  const targetId = created.result.targetId;
  const ws = await connect(`ws://127.0.0.1:${PORT}/devtools/page/${targetId}`);
  const pending = new Map();
  let id = 0;
  const p = { targetId, ws, exceptions: [], requests: [], sockets: [], evalErrors: [] };
  ws.addEventListener('message', (e) => {
    const msg = JSON.parse(e.data);
    if (pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); return; }
    if (msg.method === 'Runtime.exceptionThrown') p.exceptions.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    if (msg.method === 'Network.requestWillBeSent') p.requests.push(msg.params.request.url);
    if (msg.method === 'Network.webSocketCreated') p.sockets.push(msg.params.url);
  });
  p.send = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  p.ev = async (expression, awaitPromise = false) => {
    const reply = await p.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
    if (reply.result?.exceptionDetails) {
      const text = reply.result.exceptionDetails.exception?.description ?? reply.result.exceptionDetails.text;
      p.evalErrors.push(text);
      throw new Error(`evaluate failed: ${expression}\n${text}`);
    }
    return reply.result?.result?.value;
  };
  await p.send('Network.enable');
  await p.send('Page.enable');
  await p.send('Runtime.enable');
  if (options.viewport) await p.send('Emulation.setDeviceMetricsOverride', { width: options.viewport[0], height: options.viewport[1], deviceScaleFactor: 1, mobile: false });
  if (options.transparentBackground) await p.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  if (options.inject) await p.send('Page.addScriptToEvaluateOnNewDocument', { source: options.inject });
  await p.send('Page.navigate', { url });
  for (let i = 0; i < 50; i++) {
    if (await p.ev('document.readyState').catch(() => '') === 'complete') break;
    await sleep(100);
  }
  await sleep(150);
  pages.push(p);
  return p;
}
const close = async (p) => {
  p.ws.close();
  await browserSend('Target.closeTarget', { targetId: p.targetId });
};

const FAKE_WEBVIEW = `window.__posted = []; window.chrome = window.chrome || {}; window.chrome.webview = { postMessage(m) { window.__posted.push(m); } };`;
const hint = (p) => p.ev(`document.querySelector("[data-corner='hint']").textContent`);
const waitFor = async (fn, ms = 6000) => { for (let i = 0; i < ms / 100; i++) { const v = await fn(); if (v) return v; await sleep(100); } return null; };

const html = await (await fetch(`${BASE}/simulation/`)).text();
const meta = /<meta name="sim-version" content="([^"]*)">/.exec(html)?.[1];
check('I1 Host serves the rebuilt page with sim-version', !!meta && meta !== 'unknown' && !meta.endsWith('-dirty'), meta);

const plain = await load(`${BASE}/simulation/`);
const status = await waitFor(async () => { const t = await hint(plain); return t !== '連線中…' && !t.startsWith('離線') ? t : null; });
check('I2 non-embed: connects to /live and shows the project status from the Host', plain.sockets.some((u) => u.endsWith('/live')) && !!status,
  `${JSON.stringify(plain.sockets)} status=${status}`);
const chrome = await plain.ev(`[".iso-plate-corners", ".iso-legend"].map((s) => getComputedStyle(document.querySelector(s)).display)`);
check('I3 non-embed: corners and legend visible', chrome.every((d) => d !== 'none'), JSON.stringify(chrome));
await close(plain);

const embed = await load(`${BASE}/simulation/?embed=1&theme=dark&bg=transparent`, { inject: FAKE_WEBVIEW, transparentBackground: true });
await sleep(1500);
const extra = embed.requests.filter((u) => !u.startsWith(`${BASE}/simulation/`) && !u.endsWith('/favicon.ico'));
const docs = embed.requests.filter((u) => u.startsWith(`${BASE}/simulation/`));
check('I4 embed via Host: no WebSocket, no request besides the page', embed.sockets.length === 0 && extra.length === 0 && docs.length === 1,
  `sockets=${embed.sockets.length} docs=${docs.length} extra=${JSON.stringify(extra)}`);
const ready = await embed.ev('window.__posted.filter((m) => m.type === "ready")');
check('I5 embed via Host: one ready with the page version', ready.length === 1 && ready[0].version === meta, JSON.stringify(ready));
const before = await embed.ev('document.getElementById("Arm1").innerHTML');
await embed.ev(`polar2Sim.applyState([{ target: "Arm1.Rotate", action: "Noz1Center" }, { target: "Shutter", action: "Open" }])`);
await embed.ev(`polar2Sim.apply({ target: "Nope", action: "X" })`);
const after = await embed.ev('document.getElementById("Arm1").innerHTML');
const unknown = await embed.ev('window.__posted.filter((m) => m.type === "unknownCommand")');
check('I6 embed via Host: applyState moves Arm1, unknown command reported', before !== after && unknown.length === 1 && unknown[0].target === 'Nope', JSON.stringify(unknown));
await embed.ev('polar2Sim.reset()');
const reset = await embed.ev('document.getElementById("Arm1").innerHTML');
check('I7 embed via Host: reset returns Arm1 to the initial pose', reset === before);
const looks = await embed.ev(`[getComputedStyle(document.body).backgroundColor, getComputedStyle(document.querySelector(".iso-plate-corners")).display, document.body.dataset.theme]`);
check('I8 embed via Host: transparent body, chrome hidden, dark theme', looks[0] === 'rgba(0, 0, 0, 0)' && looks[1] === 'none' && looks[2] === 'dark', JSON.stringify(looks));
check('I9 no page exceptions', [embed, ...pages].every((p) => p.exceptions.length === 0 && p.evalErrors.length === 0));
await close(embed);

browser.close();
proc.kill();
await sleep(500);
try { rmSync(profile, { recursive: true, force: true }); } catch { /* Edge may still hold the profile */ }
const failed = results.filter((r) => !r.ok).length;
console.log(`
${results.length - failed}/${results.length} checks passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
