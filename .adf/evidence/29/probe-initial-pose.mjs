import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const PAGE = 'C:/Users/AllenY/Desktop/WorkSpace/Git/AdsPlcSimulator/projects/Polar2Chamber/simulation/index.html';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9341; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const proc = spawn(EDGE, ['--headless=new','--disable-gpu',`--remote-debugging-port=${PORT}`,`--user-data-dir=${mkdtempSync(join(tmpdir(),'e29-'))}`,'about:blank'],{stdio:'ignore'});
let t; for (let i=0;i<50&&!t;i++){try{t=await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();}catch{await sleep(200);}}
const ws = new WebSocket(t.find(x=>x.type==='page').webSocketDebuggerUrl); await new Promise(r=>ws.addEventListener('open',r));
let id=0; const p=new Map(); ws.addEventListener('message',e=>{const m=JSON.parse(e.data); if(p.has(m.id)){p.get(m.id)(m);p.delete(m.id);}});
const send=(method,params={})=>new Promise(r=>{const n=++id;p.set(n,r);ws.send(JSON.stringify({id:n,method,params}));});
const ev=async(x)=>(await send('Runtime.evaluate',{expression:x,returnByValue:true})).result?.result?.value;
await send('Page.enable'); await send('Page.navigate',{url:pathToFileURL(PAGE).href}); await sleep(2500);
console.log('webview', await ev('typeof window.chrome?.webview'));
console.log('ids differ after reset+draw:', await ev(`(() => { const ids=[...document.querySelectorAll('svg g[id]')].map(g=>g.id); const before=Object.fromEntries(ids.map(i=>[i,document.getElementById(i).innerHTML])); onMessage({type:'project',running:false}); return ids.filter(i=>document.getElementById(i).innerHTML!==before[i]); })()`));
proc.kill(); process.exit(0);
