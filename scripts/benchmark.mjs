import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const url = new URL(process.argv[2] ?? 'http://127.0.0.1:4173/');
const runs = Number(process.argv[3] ?? 3);
if (!Number.isInteger(runs) || runs < 1) throw new Error('Run count must be a positive integer');
url.searchParams.set('skipmenu', '');
url.searchParams.set('debug', '');
if (!url.searchParams.has('legacy') && !url.searchParams.has('benchmark')) url.searchParams.set('benchmark', '');
const endFrame = url.searchParams.get('benchmark') === 'braga' ? 600 : 280;
const samples = endFrame - 100;

const profile = await mkdtemp(join(tmpdir(), 'jt-benchmark-'));
const chrome = spawn(process.env.CHROME_BIN ?? (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : 'google-chrome-stable'), [
  '--headless=new', '--remote-debugging-port=0', '--autoplay-policy=no-user-gesture-required',
  '--enable-unsafe-swiftshader', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });

let socket;
try {
  const exit = once(chrome, 'exit');
  const port = await Promise.race([
    exit.then(([code]) => { throw new Error(`Chrome exited before CDP was ready (${code})`); }),
    (async () => {
      for (let i = 0; i < 100; i++) {
        const file = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
        if (file) return Number(file.split('\n')[0]);
        await delay(100);
      }
      throw new Error('Chrome CDP port was not ready');
    })(),
  ]);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(targets.find((target) => target.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  let id = 0;
  const pending = new Map();
  const errors = [];
  socket.addEventListener('message', ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.method === 'Runtime.exceptionThrown') {
      errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push(msg.params.args.map((arg) => arg.value ?? arg.description ?? '').join(' '));
    }
    const handler = pending.get(msg.id);
    if (!handler) return;
    pending.delete(msg.id);
    if (msg.error) handler.reject(new Error(msg.error.message));
    else handler.resolve(msg.result);
  });
  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await cdp('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  };
  const percentile = (values, percent) => {
    const sorted = [...values].sort((a, b) => a - b);
    return Number(sorted[Math.ceil(sorted.length * percent) - 1]?.toFixed(2));
  };

  await cdp('Runtime.enable');
  await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 960, height: 540, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `{
    const raf = window.requestAnimationFrame.bind(window);
    let sequence = 0;
    let last;
    window.jtProbe = { frames: [], readyMs: null };
    window.requestAnimationFrame = (callback) => raf((now) => {
      const debug = document.querySelector('#debug')?.textContent;
      if (debug?.includes('state playing')) {
        window.jtProbe.readyMs ??= performance.now();
        const phase = sequence++;
        if (!window.jtBenchmark) for (const code of ['KeyW', 'KeyA', 'KeyD', 'KeyE']) {
          const down = (code === 'KeyW' && phase >= 85) || (code === 'KeyA' && phase >= 125 && phase < 142)
            || (code === 'KeyD' && phase >= 185 && phase < 202)
            || (code === 'KeyE' && phase >= 240 && phase < 270);
          window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
        }
        if (last !== undefined && phase >= 100 && phase < ${endFrame}) window.jtProbe.frames.push(now - last);
        last = now;
      }
      callback(now);
    });
  }` });

  for (let run = 1; run <= runs; run++) {
    errors.length = 0;
    await cdp('Page.navigate', { url: url.href });
    let result;
    for (let i = 0; i < (endFrame === 600 ? 240 : 120); i++) {
      await delay(500);
      if (errors.length) throw new Error(errors.join('\n'));
      result = await evaluate(`window.jtProbe && {
        ...window.jtProbe, debug: document.querySelector('#debug')?.textContent,
        game: window.jtBenchmark?.(),
        gpu: (() => {
          const gl = document.querySelector('#app canvas')?.getContext('webgl2');
          const info = gl?.getExtension('WEBGL_debug_renderer_info');
          return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null;
        })()
      }`);
      if (result?.frames?.length === samples) break;
    }
    if (result?.frames?.length !== samples) throw new Error(`Benchmark timed out: ${result?.debug ?? 'game failed to boot'}`);
    console.log(JSON.stringify({
      run, url: url.href, readyMs: Math.round(result.readyMs), viewport: '960x540@1',
      medianMs: percentile(result.frames, 0.5), p95Ms: percentile(result.frames, 0.95),
      debug: result.debug, game: result.game, gpu: result.gpu,
    }));
  }
} finally {
  socket?.close();
  if (chrome.pid && chrome.exitCode === null && chrome.signalCode === null) {
    const exit = once(chrome, 'exit');
    chrome.kill();
    await exit;
  }
  await rm(profile, { recursive: true, force: true });
}
