/* Teste ACÚSTICO REAL do decoder: alto-falante → ar → microfone → app desktop (Electron).
 *
 * Uso: npm run build:desktop && node scripts/e2e-acoustic.cjs <arquivo.wav> <pasta-de-saída> [segundos-de-silêncio-antes]
 *
 * Toca o WAV (CW) pelo alto-falante padrão do Windows e, para cada microfone do computador,
 * abre a entrada no app de verdade (mesmo código, mesmo pedido de microfone) e anota o texto
 * decodificado e os medidores. Em paralelo grava o áudio bruto que o microfone entregou
 * (<pasta>/mic-<n>.wav) para análise. Antes de tocar, fica alguns segundos só com o ruído da
 * sala, para ver se o decoder inventa texto.
 *
 * É teste com hardware real (este computador), não simulação. FAZ BARULHO. Não entra no CI.
 * Sem dependências: usa o WebSocket do próprio Node.
 */
'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const [wav, outDir, quietArg] = process.argv.slice(2);
const QUIET = Number.parseInt(quietArg || '8', 10);
const PORT = 9225;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
process.on('beforeExit', () => console.error('[depuração] laço de eventos vazio: alguma espera nunca terminou'));
process.on('exit', (code) => console.error('[depuração] saída ' + code));

async function connect() {
  let target;
  for (let i = 0; i < 100 && !target; i++) {
    try {
      target = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === 'page' && t.url.startsWith('app://'));
    } catch { /* subindo */ }
    if (!target) await sleep(200);
  }
  assert.ok(target, 'janela do app não apareceu');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const pending = new Map();
  let id = 0;
  ws.onclose = async (ev) => {
    console.error('[depuração] conexão de depuração fechou: código ' + ev.code + ' motivo ' + ev.reason);
    try { console.error('[depuração] alvos agora: ' + JSON.stringify((await (await fetch('http://127.0.0.1:' + PORT + '/json')).json()).map((t) => t.type + ' ' + t.url))); } catch (e) { console.error('[depuração] app não responde: ' + e.message); } for (const w of pending.values()) w.reject(new Error('a janela do app fechou')); pending.clear(); };
  ws.onmessage = (event) => {
    const m = JSON.parse(event.data);
    const w = pending.get(m.id);
    if (w) { pending.delete(m.id); m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result); }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => { pending.set(++id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error('na página: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  };
  return { evaluate };
}

function wavSeconds(file) {
  const b = fs.readFileSync(file);
  return (b.length - 44) / b.readUInt32LE(28);
}

function play(file) {
  const ps = `(New-Object System.Media.SoundPlayer '${file.replace(/'/g, "''")}').PlaySync()`;
  return new Promise((resolve) => spawn('powershell.exe', ['-NoProfile', '-Command', ps], { stdio: 'ignore' }).on('exit', resolve));
}

function writeWav(file, pcm16, rate) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + pcm16.length, 4); header.write('WAVEfmt ', 8); header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(pcm16.length, 40);
  fs.writeFileSync(file, Buffer.concat([header, pcm16]));
}

(async () => {
  assert.ok(wav && outDir && fs.existsSync(wav), 'uso: node scripts/e2e-acoustic.cjs <arquivo.wav> <pasta-de-saída>');
  assert.ok(fs.existsSync(path.join(ROOT, 'dist-desktop', 'index.html')), 'rode antes: npm run build:desktop');
  fs.mkdirSync(outDir, { recursive: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pt2vhf-acoustic-'));
  const child = spawn(require('electron'), ['.', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--autoplay-policy=no-user-gesture-required', '--enable-logging=stderr'], { cwd: ROOT, stdio: ['ignore', 'ignore', fs.openSync(path.join(outDir, 'app.log'), 'w')] });
  child.on('exit', (code, signal) => console.error('[app] encerrou: código ' + code + ', sinal ' + signal));
  const report = { wav: path.basename(wav), segundosDeCw: wavSeconds(wav), silencioAntes: QUIET, microfones: [] };
  try {
    const page = await connect();
    await sleep(1500);
    // Pede o microfone uma vez para os nomes dos dispositivos aparecerem.
    const devices = await page.evaluate(`
      const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach((t) => t.stop());
      return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications').map((d) => ({ id: d.deviceId, label: d.label }));`);
    assert.ok(devices.length > 0, 'nenhum microfone encontrado');
    let index = 0;
    for (const device of devices) {
      index++;
      console.error('microfone ' + index + ': ' + device.label);
      // Gravação do áudio bruto, com o MESMO pedido de microfone que o app faz.
      const settings = await page.evaluate(`
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: ${JSON.stringify(device.id)} }, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
        const ctx = new AudioContext();
        const node = ctx.createScriptProcessor(4096, 1, 1);
        const mute = ctx.createGain(); mute.gain.value = 0;
        window.__rec = { chunks: [], ctx, stream, rate: ctx.sampleRate };
        node.onaudioprocess = (e) => window.__rec.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
        ctx.createMediaStreamSource(stream).connect(node); node.connect(mute); mute.connect(ctx.destination);
        return { ...stream.getAudioTracks()[0].getSettings(), contextRate: ctx.sampleRate };`);
      // O app de verdade: escolhe o dispositivo e clica em "Iniciar áudio".
      await page.evaluate(`
        const sel = document.getElementById('device');
        if (![...sel.options].some((o) => o.value === ${JSON.stringify(device.id)})) { const o = document.createElement('option'); o.value = ${JSON.stringify(device.id)}; sel.appendChild(o); }
        sel.value = ${JSON.stringify(device.id)}; sel.dispatchEvent(new Event('change'));
        document.getElementById('btn-clear').click();
        document.getElementById('btn-mic').click();`);
      await sleep(QUIET * 1000);
      console.error('  ruído da sala registrado; tocando o CW…');
      const quiet = await page.evaluate("return { texto: document.getElementById('decoded').textContent, status: document.getElementById('input-status').textContent };");
      const meters = [];
      const playing = play(path.resolve(wav));
      let done = false;
      playing.then(() => { done = true; });
      while (!done) {
        console.error('  medidores…');
        meters.push(await page.evaluate("return [...document.querySelectorAll('.meters .v')].map((e) => e.textContent).join(' | ');"));
        await sleep(1000);
      }
      await sleep(2500);
      const result = await page.evaluate(`
        const out = { texto: document.getElementById('decoded').textContent, status: document.getElementById('input-status').textContent };
        document.getElementById('btn-stop').click();
        const r = window.__rec; r.stream.getTracks().forEach((t) => t.stop()); await r.ctx.close();
        const n = r.chunks.reduce((a, c) => a + c.length, 0);
        const pcm = new Int16Array(n); let k = 0, peak = 0, sum = 0;
        for (const c of r.chunks) for (const v of c) { peak = Math.max(peak, Math.abs(v)); sum += v * v; pcm[k++] = Math.max(-32768, Math.min(32767, Math.round(v * 32767))); }
        const bytes = new Uint8Array(pcm.buffer); let bin = '';
        for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
        out.rate = r.rate; out.pico = peak; out.rms = Math.sqrt(sum / Math.max(1, n)); out.pcm = btoa(bin);
        return out;`);
      const file = path.join(outDir, `mic-${index}.wav`);
      writeWav(file, Buffer.from(result.pcm, 'base64'), result.rate);
      const all = result.texto;
      report.microfones.push({
        n: index, nome: device.label, arquivo: file,
        configuracaoEntregue: { taxa: settings.sampleRate, canais: settings.channelCount, cancelamentoDeEco: settings.echoCancellation, supressaoDeRuido: settings.noiseSuppression, agc: settings.autoGainControl, taxaDoContexto: settings.contextRate },
        avisoDoApp: quiet.status,
        textoSoComRuidoDaSala: quiet.texto,
        textoDepoisDoCw: all.slice(quiet.texto.length),
        pico: Number(result.pico.toFixed(4)), rms: Number(result.rms.toFixed(5)),
        medidores: meters.filter((_, i) => i % 4 === 0),
      });
      await sleep(1500);
    }
  } finally {
    child.kill();
    await sleep(800);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
  fs.writeFileSync(path.join(outDir, 'relatorio.json'), JSON.stringify(report, null, 1));
  console.log(JSON.stringify(report, null, 1));
})().catch((error) => {
  console.error('TESTE ACÚSTICO FALHOU:', error.message);
  process.exit(1);
});
