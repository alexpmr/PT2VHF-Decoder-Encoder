/* O app desktop de verdade (Electron) com um WAV no lugar do microfone. Roda no CI (Windows).
 *
 * Uso: npm run build:desktop && node scripts/e2e-app.cjs [pasta-de-saída]
 *
 * O Chromium entrega o arquivo como se fosse o microfone (--use-file-for-fake-audio-capture),
 * então o caminho inteiro é o real: getUserMedia → AudioWorklet → decoder → tela. Dois casos:
 *   1. CW a 20 WPM em 650 Hz com ruído (app sintonizado em 700 Hz): o texto tem de aparecer;
 *   2. só ruído que sobe e desce, com estalos: nenhum texto pode aparecer.
 * É áudio SINTÉTICO, sem alto-falante nem microfone: não substitui teste com rádio.
 * Sem dependências: usa o WebSocket do próprio Node.
 */
'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const OUT = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'pt2vhf-e2e-app-'));
const FS = 48000;
const TEXT = 'CQ CQ DE PT2VHF PT2VHF K';
const MORSE = { C: '-.-.', Q: '--.-', D: '-..', E: '.', P: '.--.', T: '-', 2: '..---', V: '...-', H: '....', F: '..-.', K: '-.-' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Gerador pseudoaleatório determinístico (mulberry32) e ruído gaussiano. */
function noiseSource(seed) {
  let a = seed >>> 0;
  const uniform = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => Math.sqrt(-2 * Math.log(uniform() + 1e-12)) * Math.cos(2 * Math.PI * uniform());
}

/** CW com rampas de 5 ms, repetido `times` vezes, mais ruído branco. */
function cwSamples(text, wpm, hz, times, noiseRms) {
  const dot = 1.2 / wpm;
  const keys = []; // [início, fim] em segundos
  let t = 1.5;
  for (let r = 0; r < times; r++) {
    for (const word of text.split(' ')) {
      for (const char of word) {
        for (const element of MORSE[char]) {
          const length = element === '-' ? 3 * dot : dot;
          keys.push([t, t + length]);
          t += length + dot;
        }
        t += 2 * dot;
      }
      t += 4 * dot;
    }
    t += 1.5;
  }
  const x = new Float32Array(Math.round((t + 1) * FS));
  const ramp = 0.005 * FS;
  for (const [a, b] of keys) {
    for (let i = Math.round(a * FS); i < Math.round(b * FS) + ramp; i++) {
      const g = Math.min(1, (i - a * FS) / ramp, (b * FS + ramp - i) / ramp);
      x[i] += 0.4 * Math.max(0, g) * Math.sin((2 * Math.PI * hz * i) / FS);
    }
  }
  const g = noiseSource(7);
  for (let i = 0; i < x.length; i++) x[i] += noiseRms * g();
  return x;
}

/** Ruído que sobe e desce (±10 dB) com estalos de 20 a 200 ms: o tipo que virava texto. */
function noiseSamples(seconds) {
  const g = noiseSource(11);
  const x = new Float32Array(seconds * FS);
  let burstUntil = 0;
  let burstGain = 0;
  let next = FS;
  for (let i = 0; i < x.length; i++) {
    if (i >= next) {
      burstUntil = i + Math.round(FS * (0.02 + 0.18 * Math.abs(g()) / 3));
      burstGain = 0.5;
      next = i + Math.round(FS * (0.4 + Math.abs(g())));
    }
    const swell = 10 ** (0.5 * Math.sin((2 * Math.PI * 0.23 * i) / FS));
    x[i] = (0.03 * swell + (i < burstUntil ? burstGain : 0)) * g();
  }
  return x;
}

function writeWav(file, samples) {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), i * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVEfmt ', 8); header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(FS, 24); header.writeUInt32LE(FS * 2, 28);
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([header, data]));
}

async function withApp(wav, port, run) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pt2vhf-e2e-profile-'));
  const child = spawn(require('electron'), [
    '.', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${wav}`, '--autoplay-policy=no-user-gesture-required', '--mute-audio',
  ], { cwd: ROOT, stdio: 'ignore' });
  try {
    let target;
    for (let i = 0; i < 150 && !target; i++) {
      try {
        target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page' && t.url.startsWith('app://'));
      } catch { /* subindo */ }
      if (!target) await sleep(200);
    }
    assert.ok(target, 'a janela do app não apareceu');
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    const pending = new Map();
    let id = 0;
    ws.onclose = () => {
      for (const w of pending.values()) w.reject(new Error('a janela do app fechou'));
      pending.clear();
    };
    ws.onmessage = (event) => {
      const m = JSON.parse(event.data);
      const w = pending.get(m.id);
      if (!w) return;
      pending.delete(m.id);
      if (m.error) w.reject(new Error(m.error.message));
      else w.resolve(m.result);
    };
    const evaluate = async (expression) => {
      const r = await new Promise((resolve, reject) => {
        pending.set(++id, { resolve, reject });
        ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true, userGesture: true } }));
      });
      if (r.exceptionDetails) throw new Error('na página: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      return r.result.value;
    };
    return await run(evaluate);
  } finally {
    child.kill();
    await sleep(1000);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
}

const SNAPSHOT = "return { texto: document.getElementById('decoded').textContent, status: document.getElementById('input-status').textContent, medidores: [...document.querySelectorAll('.meters .v')].map((e) => e.textContent).join(' | ') };";

(async () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'dist-desktop', 'index.html')), 'rode antes: npm run build:desktop');
  fs.mkdirSync(OUT, { recursive: true });
  const cwWav = path.join(OUT, 'cw-650hz-20wpm.wav');
  const noiseWav = path.join(OUT, 'ruido.wav');
  writeWav(cwWav, cwSamples(TEXT, 20, 650, 2, 0.02));
  writeWav(noiseWav, noiseSamples(40));
  const report = {};

  // 1) CW 50 Hz fora da sintonia do app: precisa achar o tom e decodificar.
  report.cw = await withApp(cwWav, 9231, async (evaluate) => {
    await sleep(1500);
    await evaluate("document.getElementById('btn-mic').click();");
    let last;
    for (const end = Date.now() + 90000; Date.now() < end; await sleep(1000)) {
      last = await evaluate(SNAPSHOT);
      if (last.texto.includes(TEXT)) break;
    }
    return last;
  });
  console.log('CW:', JSON.stringify(report.cw));

  // 2) Só ruído por 30 s: nada pode aparecer.
  report.ruido = await withApp(noiseWav, 9232, async (evaluate) => {
    await sleep(1500);
    await evaluate("document.getElementById('btn-mic').click();");
    await sleep(30000);
    return evaluate(SNAPSHOT);
  });
  console.log('Ruído:', JSON.stringify(report.ruido));

  fs.writeFileSync(path.join(OUT, 'e2e-app.json'), JSON.stringify(report, null, 1));
  assert.match(report.cw.status, /Recebendo áudio ao vivo/, 'o app abriu a entrada de áudio');
  assert.ok(report.cw.texto.includes(TEXT), `o CW foi decodificado (veio: "${report.cw.texto.slice(0, 120)}")`);
  assert.match(report.ruido.status, /Recebendo áudio ao vivo/, 'o app abriu a entrada de áudio (ruído)');
  assert.ok(report.ruido.texto.replace(/\s/g, '').length <= 1, `ruído não vira texto (veio: "${report.ruido.texto.slice(0, 120)}")`);
  console.log('E2E APP OK');
})().catch((error) => {
  console.error('E2E APP FALHOU:', error.message);
  process.exit(1);
});
