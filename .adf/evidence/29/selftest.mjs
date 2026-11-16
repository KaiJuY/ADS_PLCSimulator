// Page self-test for the Polar2 Simulation embed mode (#29), proposal section 6.
// Loads projects/Polar2Chamber/simulation/index.html in headless Edge (file: and a local http server on 127.0.0.1),
// drives it through CDP, and checks DOM, state, network activity and posted host messages.
// Never opens a socket to the Host or to any AMS port.
// Usage (repo root): node .adf/evidence/29/selftest.mjs
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SIM_DIR = resolve(HERE, '../../../projects/Polar2Chamber/simulation');
const PAGE = join(SIM_DIR, 'index.html');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9339;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SOURCES = ['build.mjs', 'runtime.js', 'parts.mjs', 'kit'];

const requestedPaths = [];
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  requestedPaths.push(path);
  if (path !== '/index.html') { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(readFileSync(PAGE));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const HTTP = `http://127.0.0.1:${server.address().port}/index.html`;
const FILE = pathToFileURL(PAGE).href;

const profile = mkdtempSync(join(tmpdir(), 'edge29-'));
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

// Opens a new tab, arms the listeners, then navigates. options: { inject, viewport, transparentBackground }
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

const SNAPSHOT = '(() => Object.fromEntries([...document.querySelectorAll("svg g[id]")].map((g) => [g.id, g.innerHTML])))()';
const snapshotOf = async (p) => JSON.stringify(await p.ev(SNAPSHOT));
const diffIds = (a, b) => { const x = JSON.parse(a), y = JSON.parse(b); return Object.keys(x).filter((k) => x[k] !== y[k]).join(","); };
const FAKE_WEBVIEW = `window.__posted = [];
const __snap = () => Object.fromEntries([...document.querySelectorAll("svg g[id]")].map((g) => [g.id, g.innerHTML]));
window.chrome = window.chrome || {};
window.chrome.webview = { postMessage(m) { window.__posted.push({ m, drawn: typeof drawn === "undefined" ? -1 : drawn.size, dom: __snap() }); } };`;
const HIDDEN = `Object.defineProperty(Document.prototype, "visibilityState", { get() { return "hidden"; }, configurable: true });`;
const styleOf = (selector, prop) => `getComputedStyle(document.querySelector(${JSON.stringify(selector)})).getPropertyValue(${JSON.stringify(prop)})`;
const cssOf = (selector, prop) => `getComputedStyle(document.querySelector(${JSON.stringify(selector)}))[${JSON.stringify(prop)}]`;
const THREE = [
  { target: 'Arm1.Rotate', action: 'Noz1Center', durationMs: 0 },
  { target: 'Cup1.Master', action: 'Top', durationMs: 0 },
  { target: 'Damper', action: 'SEX', durationMs: 0 },
];
const UNKNOWN = { target: 'Nope', action: 'X' };
const networkActivity = (p) => {
  const external = p.requests.filter((url) => url !== p.url && !url.endsWith('/favicon.ico') && !url.endsWith('/index.html') && !url.endsWith('index.html') && !url.includes('index.html?')).length;
  return { external, sockets: p.sockets.length };
};

try {
  // load-time snapshot: build-time DOM, before any command
  const base = await load(FILE);
  const loadSnapshot = await snapshotOf(base);
  const loadHint = await base.ev('document.querySelector("[data-corner=hint]").textContent');
  const ids = Object.keys(JSON.parse(loadSnapshot));
  note(`load-time snapshot has ${ids.length} groups`);
  await close(base);

  // AC1 embed, no network
  requestedPaths.length = 0;
  const embedHttp = await load(`${HTTP}?embed=1`);
  embedHttp.url = `${HTTP}?embed=1`;
  await sleep(1500);
  const serverOther = requestedPaths.filter((path) => path !== '/index.html' && path !== '/favicon.ico');
  const favicons = requestedPaths.filter((path) => path === '/favicon.ico').length;
  const activity = networkActivity(embedHttp);
  check('1 http ?embed=1: no network activity from the page', activity.external === 0 && activity.sockets === 0 && serverOther.length === 0,
    `requests=${activity.external} sockets=${activity.sockets} serverOther=${JSON.stringify(serverOther)}`);
  note(`favicon requests seen by server: ${favicons} (browser-made, not counted)`);
  await close(embedHttp);

  requestedPaths.length = 0;
  const control = await load(`${HTTP}?embed=0`);
  for (let i = 0; i < 20 && control.sockets.length === 0; i++) await sleep(100);
  const controlSockets = control.sockets.slice();
  check('1 positive control http ?embed=0: at least 1 WebSocket, every URL ends with /live', controlSockets.length >= 1 && controlSockets.every((url) => url.endsWith('/live')), JSON.stringify(controlSockets));
  await close(control);

  const embedFile = await load(`${FILE}?embed=1`);
  await sleep(600);
  const fileOthers = embedFile.requests.filter((url) => !url.startsWith(`${FILE}`));
  check('1 file: ?embed=1: no WebSocket, only the document is requested', embedFile.sockets.length === 0 && fileOthers.length === 0, `sockets=${embedFile.sockets.length} others=${JSON.stringify(fileOthers)}`);
  await embedFile.ev(`polar2Sim.apply(${JSON.stringify(UNKNOWN)})`);
  const errorText = await embedFile.ev('document.getElementById("errors").textContent');
  const hidden = await embedFile.ev(`[".iso-plate-corners", ".iso-legend", "#errors", "#Labels"].map((s) => getComputedStyle(document.querySelector(s)).display)`);
  const plate = await embedFile.ev(`[${cssOf('.iso-plate', 'paddingTop')}, ${cssOf('.iso-plate', 'paddingLeft')}, ${cssOf('.iso-plate', 'boxShadow')}]`);
  check('1 embed: errors text set, chrome hidden, plate padding 0 and no shadow',
    errorText !== '' && hidden.every((d) => d === 'none') && plate[0] === '0px' && plate[1] === '0px' && plate[2] === 'none', `${errorText} | ${JSON.stringify(hidden)} | ${JSON.stringify(plate)}`);
  await close(embedFile);

  for (const query of ['?embed=0', '?embed=']) {
    const p = await load(`${FILE}${query}`);
    await p.ev(`polar2Sim.apply(${JSON.stringify(UNKNOWN)})`);
    const shown = await p.ev(`[".iso-plate-corners", "#errors"].map((s) => getComputedStyle(document.querySelector(s)).display)`);
    check(`1 ${query} is not embed: errors and corners visible`, shown.every((d) => d !== 'none'), JSON.stringify(shown));
    await close(p);
  }

  // AC2 theme and bg
  const light = await load(`${FILE}?embed=1&theme=light`);
  const lightTheme = await light.ev(`[document.body.dataset.theme, ${styleOf('.iso-plate', '--anatomy-card')}.trim().toLowerCase()]`);
  check('2 ?embed=1&theme=light', lightTheme[0] === 'light' && lightTheme[1] === '#fbfbfa', JSON.stringify(lightTheme));
  await close(light);

  const dark = await load(`${FILE}?theme=dark`);
  const darkTheme = await dark.ev(`${styleOf('.iso-plate', '--anatomy-card')}.trim().toLowerCase()`);
  check('2 ?theme=dark (non-embed)', darkTheme === '#131313', darkTheme);
  await close(dark);

  for (const query of ['?theme=blue', '']) {
    const p = await load(`${FILE}${query}`);
    const theme = await p.ev('document.body.dataset.theme');
    check(`2 ${query || '(no params)'} keeps build theme`, theme === 'dark', theme);
    await close(p);
  }

  for (const query of ['?embed=1&bg=transparent', '?bg=transparent']) {
    const p = await load(`${FILE}${query}`);
    const info = await p.ev(`[${cssOf('body', 'backgroundColor')}, ${cssOf('.iso-plate', 'backgroundColor')}, ${cssOf('html', 'colorScheme')}]`);
    check(`2 ${query}: body and plate transparent, color-scheme normal`, info[0] === 'rgba(0, 0, 0, 0)' && info[1] === 'rgba(0, 0, 0, 0)' && info[2] === 'normal', JSON.stringify(info));
    await close(p);
  }
  const opaque = await load(`${FILE}?embed=1`);
  const opaqueBg = await opaque.ev(cssOf('body', 'backgroundColor'));
  check('2 no bg param: body background is not transparent', opaqueBg !== 'rgba(0, 0, 0, 0)', opaqueBg);
  await close(opaque);

  const alphaAt = async (p) => {
    const shot = await p.send('Page.captureScreenshot', { format: 'png' });
    return p.ev(`new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
        const g = c.getContext("2d"); g.drawImage(img, 0, 0);
        resolve({ w: img.width, h: img.height, a: [[10, 150], [1190, 150], [10, 10], [1190, 290]].map(([x, y]) => g.getImageData(x, y, 1, 1).data[3]) });
      };
      img.src = "data:image/png;base64,${shot.result.data}";
    })`, true);
  };
  const transparentPage = await load(`${FILE}?embed=1&bg=transparent`, { viewport: [1200, 300], transparentBackground: true });
  const transparentShot = await alphaAt(transparentPage);
  check('2 transparent bg screenshot: corner alpha is 0', transparentShot.w === 1200 && transparentShot.a.every((a) => a === 0), JSON.stringify(transparentShot));
  await close(transparentPage);
  const solidPage = await load(`${FILE}?embed=1`, { viewport: [1200, 300], transparentBackground: true });
  const solidShot = await alphaAt(solidPage);
  check('2 no bg screenshot with transparent override: corner alpha is 255', solidShot.a.every((a) => a === 255), JSON.stringify(solidShot));
  await close(solidPage);

  const fit = async (viewport) => {
    const p = await load(`${FILE}?embed=1`, { viewport });
    const r = await p.ev(`(() => {
      const svg = document.querySelector("svg.iso-svg");
      const m = svg.getScreenCTM();
      const pts = [[0, 0], [760, 0], [0, 560], [760, 560]].map(([x, y]) => { const q = svg.createSVGPoint(); q.x = x; q.y = y; const t = q.matrixTransform(m); return [t.x, t.y]; });
      const d = document.documentElement;
      return { pts, w: innerWidth, h: innerHeight, sw: d.scrollWidth, cw: d.clientWidth, sh: d.scrollHeight, ch: d.clientHeight, bsw: document.body.scrollWidth, bsh: document.body.scrollHeight };
    })()`);
    await close(p);
    return r;
  };
  const tol = 1;
  const inside = (r) => r.pts.every(([x, y]) => x >= -tol && y >= -tol && x <= r.w + tol && y <= r.h + tol);
  const noScroll = (r) => r.sw <= r.cw && r.sh <= r.ch && r.bsw <= r.cw && r.bsh <= r.ch;
  const wide = await fit([1200, 300]);
  const wideTouch = Math.abs(wide.pts[0][1]) <= tol && Math.abs(wide.pts[3][1] - wide.h) <= tol;
  check('2 embed 1200x300: figure inside viewport, top and bottom touch, no scroll', inside(wide) && wideTouch && noScroll(wide), JSON.stringify(wide));
  const tall = await fit([300, 1200]);
  const tallTouch = Math.abs(tall.pts[0][0]) <= tol && Math.abs(tall.pts[3][0] - tall.w) <= tol;
  check('2 embed 300x1200: figure inside viewport, left and right touch, no scroll', inside(tall) && tallTouch && noScroll(tall), JSON.stringify(tall));

  const html = readFileSync(PAGE, 'utf8').replace(/\r\n/g, '\n');
  const bodyOpen = html.indexOf('<body class="iso" data-theme="dark">');
  const bootAt = html.indexOf('<script>(() => {', bodyOpen);
  const mainAt = html.indexOf('<main', bodyOpen);
  check('2 string check: boot script right after body open tag and before <main',
    bodyOpen > 0 && bootAt === bodyOpen + '<body class="iso" data-theme="dark">'.length && bootAt < mainAt, `${bodyOpen} ${bootAt} ${mainAt}`);

  // AC3 polar2Sim
  const embedApply = await load(`${FILE}?embed=1`);
  const rotateBefore = await embedApply.ev('valueAt(state.rotate[0], performance.now())');
  await embedApply.ev(`polar2Sim.apply({ target: "arm1.rotate", action: "noz1center", durationMs: 0 })`);
  await sleep(200);
  const rotate = await embedApply.ev('[valueAt(state.rotate[0], performance.now()), ARM_ROTATE_DEG.Noz1Center, document.getElementById("Arm1").innerHTML]');
  const baseArm1 = JSON.parse(loadSnapshot).Arm1;
  check('3 embed: apply sets Arm1 rotate to Noz1Center and redraws #Arm1', rotateBefore !== rotate[1] && rotate[0] === rotate[1] && rotate[2] !== baseArm1, `${rotateBefore} -> ${rotate[0]} vs ${rotate[1]}`);
  await close(embedApply);

  // one visible tab at a time: a background tab reports visibilityState hidden and does not draw
  const afterCommands = async (script) => {
    const p = await load(FILE);
    await p.ev(script);
    await sleep(300);
    const snapshot = await snapshotOf(p);
    await close(p);
    return snapshot;
  };
  const snapA = await afterCommands(THREE.map((command) => `polar2Sim.apply(${JSON.stringify(command)})`).join(";"));
  const snapB = await afterCommands(THREE.map((command) => `onMessage(${JSON.stringify({ type: "sim", command })})`).join(";"));
  check("3 non-embed: polar2Sim.apply equals onMessage sim (3 commands), and differs from load snapshot", snapA === snapB && snapA !== loadSnapshot, `A/B differ: ${diffIds(snapA, snapB)}; A/load differ: ${diffIds(snapA, loadSnapshot)}`);

  const sa = await afterCommands(`polar2Sim.applyState(${JSON.stringify(THREE)})`);
  const sb = await afterCommands(`onMessage(${JSON.stringify({ type: "simState", commands: THREE })})`);
  check("3 applyState equals onMessage simState", sa === sb && sa !== loadSnapshot, `A/B differ: ${diffIds(sa, sb)}; A/load differ: ${diffIds(sa, loadSnapshot)}`);

  const badState = await load(FILE);
  let threw = false;
  try { await badState.ev('polar2Sim.applyState("x")'); } catch { threw = true; }
  check('3 applyState("x") does not throw and changes nothing', !threw && await snapshotOf(badState) === loadSnapshot);
  await close(badState);

  const resetPage = await load(FILE);
  await resetPage.ev(`onMessage(${JSON.stringify({ type: 'project', name: 'ResetT', running: true })})`);
  const hintBefore = await resetPage.ev('document.querySelector("[data-corner=hint]").textContent');
  for (const command of [
    { target: 'Holder.Gripper', action: 'Close', durationMs: 0 },
    { target: 'Arm2.Nozzle1', action: 'On', value: 20, durationMs: 0 },
    { target: 'Arm1.Rotate', action: 'Noz1Center', value: 0, durationMs: 0 },
    ...THREE,
  ]) await resetPage.ev(`polar2Sim.apply(${JSON.stringify(command)})`);
  const labelsBefore = await resetPage.ev('Object.keys(state.labels).length');
  await resetPage.ev('polar2Sim.reset()');
  const labelsAfter = await resetPage.ev('Object.keys(state.labels).length');
  const labelsHidden = await resetPage.ev(`[...document.querySelectorAll("#Labels text")].every((t) => getComputedStyle(t).display === "none")`);
  const hintAfter = await resetPage.ev('document.querySelector("[data-corner=hint]").textContent');
  check('3 reset: DOM equals load snapshot (Labels group compared by visibility, its hidden text nodes keep stale text), labels cleared, status text unchanged',
    !diffIds(await snapshotOf(resetPage), loadSnapshot).split(",").some((id) => id !== "" && id !== "Labels") && labelsHidden && labelsBefore > 0 && labelsAfter === 0 && hintBefore === hintAfter && hintAfter === 'ResetT', `differs: ${diffIds(await snapshotOf(resetPage), loadSnapshot)}; labels ${labelsBefore}->${labelsAfter}, hint ${hintBefore}->${hintAfter}`);
  await close(resetPage);

  const jog = await load(FILE);
  await jog.ev(`onMessage(${JSON.stringify({ type: 'project', name: 'T', running: true })})`);
  await jog.ev('window.localStorage.clear()');
  await jog.ev(`onMessage(${JSON.stringify({ type: 'sim', command: { target: 'Arm1.Rotate', action: 'JogPositive' } })})`);
  await sleep(200);
  await jog.ev(`onMessage(${JSON.stringify({ type: 'sim', command: { target: 'Arm1.Rotate', action: 'Hold' } })})`);
  const stopBefore = await jog.ev('window.localStorage.getItem("polar2-sim:T:Arm1.Rotate")');
  await jog.ev('polar2Sim.reset()');
  const stopAfter = await jog.ev('window.localStorage.getItem("polar2-sim:T:Arm1.Rotate")');
  const project = await jog.ev('projectName');
  check('3 reset keeps the jog stop point in localStorage and projectName', stopBefore !== null && stopAfter === stopBefore && project === 'T', `${stopBefore} -> ${stopAfter}, project ${project}`);
  await jog.ev('window.localStorage.clear()');
  await close(jog);

  for (const [label, url] of [['embed', `${FILE}?embed=1`], ['non-embed', FILE]]) {
    const p = await load(url);
    const api = await p.ev(`(() => { try { window.polar2Sim = 1; } catch {} return [typeof polar2Sim.apply, typeof polar2Sim.applyState, typeof polar2Sim.reset, Object.isFrozen(polar2Sim), typeof polar2Sim, polar2Sim.version]; })()`);
    check(`3 ${label}: polar2Sim API is functions, frozen, not replaceable`,
      api[0] === 'function' && api[1] === 'function' && api[2] === 'function' && api[3] === true && api[4] === 'object', JSON.stringify(api));
    await close(p);
  }

  // AC4 events
  const visible = await load(`${FILE}?embed=1`, { inject: FAKE_WEBVIEW });
  const visibleMeta = await visible.ev('document.querySelector("meta[name=sim-version]").content');
  const visiblePosted = await visible.ev('window.__posted');
  const ready = visiblePosted.filter((x) => x.m.type === 'ready');
  check('4 visible page: exactly 1 ready with the meta version, DOM equals load snapshot, drawn > 0',
    visiblePosted.length === 1 && ready.length === 1 && ready[0].m.version === visibleMeta && JSON.stringify(ready[0].dom) === loadSnapshot && ready[0].drawn > 0,
    `posted=${visiblePosted.length} drawn=${ready[0]?.drawn}`);
  await visible.ev(`window.__posted.length = 0`);
  await visible.ev(`polar2Sim.apply(${JSON.stringify({ target: 'Nope', action: 'X' })})`);
  await visible.ev(`polar2Sim.apply(${JSON.stringify({ target: 'Arm1.Rotate', action: 'Fly' })})`);
  await visible.ev('polar2Sim.apply(null)');
  const unknowns = (await visible.ev('window.__posted')).map((x) => x.m);
  const expectedUnknown = [['Nope', 'X'], ['Arm1.Rotate', 'Fly'], ['', '']];
  check('4 apply of unknown commands posts unknownCommand in order',
    unknowns.length === 3 && unknowns.every((m, i) => m.type === 'unknownCommand' && m.target === expectedUnknown[i][0] && m.action === expectedUnknown[i][1]), JSON.stringify(unknowns));
  await visible.ev(`window.__posted.length = 0`);
  await visible.ev(`polar2Sim.applyState(${JSON.stringify([{ target: 'A', action: 'B' }, { target: 'Damper', action: 'SEX' }, { target: 'C', action: 'D' }, null, 5])})`);
  const replayed = (await visible.ev('window.__posted')).map((x) => x.m);
  const expectedReplay = [['A', 'B'], ['C', 'D'], ['', ''], ['', '']];
  check('4 applyState posts one unknownCommand per unknown entry (4)',
    replayed.length === 4 && replayed.every((m, i) => m.type === 'unknownCommand' && m.target === expectedReplay[i][0] && m.action === expectedReplay[i][1]), JSON.stringify(replayed));
  await close(visible);

  const hiddenPage = await load(`${FILE}?embed=1`, { inject: `${HIDDEN}\n${FAKE_WEBVIEW}` });
  const hiddenPosted = await hiddenPage.ev('window.__posted');
  const hiddenReady = hiddenPosted.filter((x) => x.m.type === 'ready');
  check('4 hidden page: exactly 1 ready, drawn is 0, DOM equals load snapshot',
    hiddenPosted.length === 1 && hiddenReady.length === 1 && hiddenReady[0].drawn === 0 && JSON.stringify(hiddenReady[0].dom) === loadSnapshot, `posted=${hiddenPosted.length} drawn=${hiddenReady[0]?.drawn}`);
  await close(hiddenPage);

  const plain = await load(`${FILE}?embed=1`);
  await plain.ev(`polar2Sim.apply(${JSON.stringify(UNKNOWN)})`);
  await plain.ev(`polar2Sim.apply(${JSON.stringify({ target: 'Arm1.Rotate', action: 'Fly' })})`);
  await plain.ev('polar2Sim.apply(null)');
  await plain.ev(`polar2Sim.applyState(${JSON.stringify([{ target: 'A', action: 'B' }, null, 5])})`);
  await plain.ev('polar2Sim.applyState("x")');
  await plain.ev('polar2Sim.reset()');
  check('4 no webview: all commands run with no page exception and no evaluate error', plain.exceptions.length === 0 && plain.evalErrors.length === 0, plain.exceptions.join(' | '));
  await close(plain);

  // AC5 version
  const gitOut = (...args) => execFileSync('git', args, { cwd: SIM_DIR, encoding: 'utf8' }).trim();
  const commit = gitOut('log', '-1', '--abbrev=7', '--format=%h', '--', ...SOURCES);
  const dirty = gitOut('status', '--porcelain', '--', ...SOURCES) !== '';
  const expectedVersion = dirty ? `${commit}-dirty` : commit;
  const vp = await load(FILE);
  const versions = await vp.ev('[document.querySelector("meta[name=sim-version]").content, SIM_VERSION, polar2Sim.version]');
  check('5 meta, SIM_VERSION and polar2Sim.version equal git log of the sources', versions.every((v) => v === expectedVersion), `${JSON.stringify(versions)} expected ${expectedVersion}`);
  note(`SIM_VERSION in index.html: ${versions[1]}`);
  await close(vp);

  const tempDir = mkdtempSync(join(tmpdir(), 'sim29-'));
  const build = (out, env) => spawnSync(process.execPath, [join(SIM_DIR, 'build.mjs'), `--out=${out}`], { env, encoding: 'utf8' });
  const metaOf = (file) => /<meta name="sim-version" content="([^"]*)">/.exec(readFileSync(file, 'utf8'))?.[1];
  const nodeDir = dirname(process.execPath);
  const noGitEnv = { PATH: nodeDir, Path: nodeDir, SystemRoot: process.env.SystemRoot, SYSTEMROOT: process.env.SystemRoot };
  const noGitOut = join(tempDir, 'nogit.html');
  const noGit = build(noGitOut, noGitEnv);
  check('5 build without git on PATH gives version unknown', noGit.status === 0 && metaOf(noGitOut) === 'unknown', `${noGit.stderr} ${noGit.stdout}`);

  const out1 = join(tempDir, 'one.html');
  const out2 = join(tempDir, 'two.html');
  build(out1, process.env);
  build(out2, process.env);
  const one = readFileSync(out1);
  const same = one.equals(readFileSync(out2));
  const lf = (buffer) => buffer.toString('utf8').replace(/\r\n/g, '\n');
  const matchesRepo = lf(one) === lf(readFileSync(PAGE));
  check('5 two builds are byte-identical', same);
  if (dirty) note('sources are not committed: repo index.html comparison skipped');
  else check('5 clean sources: build equals the committed index.html', matchesRepo);
  rmSync(tempDir, { recursive: true, force: true });

  // AC6 non-embed unchanged
  requestedPaths.length = 0;
  const plainHttp = await load(HTTP);
  await sleep(250);
  const shownChrome = await plainHttp.ev(`[".iso-plate-corners", ".iso-legend"].map((s) => getComputedStyle(document.querySelector(s)).display)`);
  await plainHttp.ev(`onMessage(${JSON.stringify({ type: 'sim', command: { target: 'Arm1.Rotate', action: 'Noz1Center', value: 0, durationMs: 0 } })})`);
  const labelShown = await plainHttp.ev(`[...document.querySelectorAll("#Labels text")].some((t) => getComputedStyle(t).display !== "none")`);
  check('6 http no params: /live WebSocket, corners and legend visible, label shown after a command with a value',
    plainHttp.sockets.length >= 1 && plainHttp.sockets[0].endsWith('/live') && shownChrome.every((d) => d !== 'none') && labelShown === true, `${JSON.stringify(plainHttp.sockets)} ${JSON.stringify(shownChrome)} label=${labelShown}`);
  await close(plainHttp);

  check('6 file no params: hint corner shows the static-preview text', loadHint === '靜態預覽（未連線）', loadHint);
  const strictAt = /<script>"use strict";/.test(html);
  check('6 generated script starts with "use strict";', strictAt);
} catch (error) {
  check("selftest aborted", false, String(error?.stack ?? error));
} finally {
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed, ${failed} failed`);
  try { browser.close(); } catch {}
  proc.kill();
  server.close();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
  process.exitCode = failed ? 1 : 0;
}
process.exit(process.exitCode);
