// Takes pictures of the running game in a headless browser with a throwaway profile.
// node tools/shot.mjs steps.json out-folder [port, default 8080]
// SHOT_SIDE=1, 2... runs several at once, each with its own browser.
//  — steps: {go}|{wait}|{js}|{shot}|{size:[w,h,mobile]}
import { signIn } from "./account.mjs"; import { spawn } from "node:child_process"; import { tmpdir } from "node:os"; import { readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
const S = process.argv[3] ?? ".", at = process.argv[4] ?? "8080", steps = JSON.parse(readFileSync(process.argv[2], "utf8"));
const exe = ["C:/Program Files/imput/Helium/Application/chrome.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe"].find(existsSync), side = Number(process.env.SHOT_SIDE ?? 0), port = 9377 + side, prof = `${tmpdir()}/tesserae-shot${side || ""}`;
const p = spawn(exe, ["--headless=new", "--autoplay-policy=no-user-gesture-required", "--mute-audio", `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, "--window-size=1440,860", "--mute-audio", "--no-first-run", "--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-gpu", "about:blank"], { stdio: "ignore" });
const nap = (t) => new Promise((r) => setTimeout(r, t)); let tab;
for (let i = 0; i < 50 && !tab; i++) { await nap(200); try { tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"); } catch {} }
const ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r)); let n = 0; const wait = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { wait.get(d.id)?.(d); wait.delete(d.id); } else if (d.method === "Runtime.exceptionThrown") console.log("EXC", d.params.exceptionDetails.exception?.description?.slice(0, 500)); else if (d.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(d.params.type)) console.log("CON", d.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 1200)); };
const call = (method, params = {}) => new Promise((r) => { const id = ++n; wait.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
await call("Runtime.enable"); await call("Page.enable"); const size = (w, h, mobile = false) => call("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile }); await size(1440, 860);
const token = await signIn(`http://127.0.0.1:${at}`);
await call("Page.addScriptToEvaluateOnNewDocument", { source: `if(location.port==="${at}"){localStorage.setItem("tesserae.token", ${JSON.stringify(token)}); window.last=async()=>{const e=document.querySelector("input[type=range]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,e.max);e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));await new Promise(r=>setTimeout(r,5000));}; window.nap=t=>new Promise(r=>setTimeout(r,t));}` });
for (const s of steps) {
  if (s.size) await size(...s.size);
  if (s.go) await call("Page.navigate", { url: s.go });
  if (s.js) { const r = await call("Runtime.evaluate", { expression: `(async()=>{${s.js}})()`, awaitPromise: true, returnByValue: true }); console.log("JS", JSON.stringify(r.result.result?.value ?? r.result.exceptionDetails?.exception?.description ?? null)); }
  if (s.wait) await nap(s.wait * 1000);
  if (s.shot) { const r = await call("Page.captureScreenshot", { format: "jpeg", quality: 88 }); writeFileSync(`${S}/${s.shot}.jpg`, Buffer.from(r.result.data, "base64")); }
}
await call("Browser.close"); await nap(300); p.kill(); process.exit(0);
