/** Interface do PT2VHF Morse Decode & Sender (vanilla TS). */
import './style.css';
import { registerSW } from 'virtual:pwa-register';
import { AudioEngine } from './audio/engine';
import type { StatusEvent } from './audio/messages';
import { synthesizeCw } from './dsp/cwSynth';
import { listNoiseReducers } from './dsp/nr/registry';
import { encodeWav } from './dsp/wav';
import { exportAdif, parseAdifFile } from './log/adif';
import { nowUtc, type Qso } from './log/qso';
import { QsoRepository } from './log/qsoRepository';
import { initUpdateButton } from './ui/updateButton';
import { clampTone } from './ui/waterfallMath';
import { Waterfall } from './ui/waterfall';

const $ = <T extends HTMLElement>(id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Elemento #${id} não encontrado`);
  return el as T;
};

const fmt = (n: number, digits = 1) => n.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits });

// --- Áudio, waterfall e decoder -------------------------------------------------
const engine = new AudioEngine();
const waterfall = new Waterfall($('wf'), $('wf-overlay'), $('wf-scale'));
const toneInput = $<HTMLInputElement>('tone');
const decoded = $<HTMLPreElement>('decoded');
const inputStatus = $<HTMLParagraphElement>('input-status');
const deviceSel = $<HTMLSelectElement>('device');
const btnMic = $<HTMLButtonElement>('btn-mic');
const btnStop = $<HTMLButtonElement>('btn-stop');
const fileInput = $<HTMLInputElement>('file');
const monitor = $<HTMLInputElement>('monitor');
const nrSel = $<HTMLSelectElement>('nr');

for (const nr of listNoiseReducers()) {
  nrSel.add(new Option(nr.name, nr.id));
  nrSel.options[nrSel.options.length - 1]!.title = nr.description;
}

function tune(hz: number): void {
  const t = clampTone(hz);
  toneInput.value = String(Math.round(t));
  engine.send({ type: 'tune', hz: t });
  waterfall.setMarkers(t, t);
}

waterfall.onTune = tune;
toneInput.addEventListener('change', () => tune(Number(toneInput.value) || 700));
const wfLevel = $<HTMLInputElement>('wf-level');
const wfAuto = $<HTMLInputElement>('wf-auto');
waterfall.contrast = Number($<HTMLInputElement>('wf-contrast').value);
wfLevel.addEventListener('input', () => (waterfall.level = Number(wfLevel.value)));
wfAuto.addEventListener('change', () => {
  waterfall.autoLevel = wfAuto.checked;
  wfLevel.disabled = wfAuto.checked;
  if (!wfAuto.checked) waterfall.level = Number(wfLevel.value);
});
waterfall.onAutoLevel = (lvl) => (wfLevel.value = String(Math.round(lvl)));
$<HTMLInputElement>('wf-contrast').addEventListener('input', (e) => (waterfall.contrast = Number((e.target as HTMLInputElement).value)));
$<HTMLInputElement>('afc').addEventListener('change', (e) => engine.send({ type: 'afc', enabled: (e.target as HTMLInputElement).checked }));
$<HTMLInputElement>('autotune').addEventListener('change', (e) => engine.send({ type: 'autotune', enabled: (e.target as HTMLInputElement).checked }));
nrSel.addEventListener('change', () => engine.send({ type: 'nr', id: nrSel.value }));
monitor.addEventListener('change', () => engine.setMonitor(monitor.checked));
$('btn-clear').addEventListener('click', () => {
  decoded.textContent = '';
  engine.send({ type: 'reset' });
});

const MAX_TEXT = 20000;
function appendText(t: string): void {
  const nearBottom = decoded.scrollHeight - decoded.scrollTop - decoded.clientHeight < 30;
  let s = (decoded.textContent ?? '') + t;
  if (s.length > MAX_TEXT) s = s.slice(s.length - MAX_TEXT);
  decoded.textContent = s;
  if (nearBottom) decoded.scrollTop = decoded.scrollHeight;
}

/** Último instante com sinal CW presente (ms): enquanto decodifica, a atualização automática espera. */
let lastSignalAt = 0;

function showStatus(s: StatusEvent): void {
  if (s.signal) lastSignalAt = Date.now();
  $('m-tone').textContent = `${fmt(s.toneHz, 0)} Hz`;
  $('m-afc').textContent = `${s.afcOffsetHz >= 0 ? '+' : ''}${fmt(s.afcOffsetHz)} Hz`;
  const farnsworth = s.effectiveWpm < s.wpm * 0.9;
  $('m-wpm').textContent = s.signal ? (farnsworth ? `${fmt(s.wpm, 0)}/${fmt(s.effectiveWpm, 0)}` : fmt(s.wpm, 0)) : '—';
  $('m-wpm').title = farnsworth ? 'caracteres / efetiva (Farnsworth)' : '';
  $('m-snr').textContent = s.signal ? `${fmt(s.snrDb, 0)} dB` : '—';
  $('m-key').classList.toggle('on', s.keyDown);
  waterfall.setMarkers(s.tunedHz, s.toneHz);
  // A sintonia automática pode mudar a frequência: mantém o campo em dia (sem atrapalhar quem está digitando).
  if (document.activeElement !== toneInput) toneInput.value = String(Math.round(s.tunedHz));
}

engine.onEvent = (e) => {
  if (e.type === 'spectrum') waterfall.pushRow(e.db, e.binHz);
  else if (e.type === 'text') appendText(e.text);
  else if (e.type === 'status') showStatus(e);
  else if (e.type === 'error') setInputStatus(e.message, true);
};
engine.onEnded = () => {
  setInputStatus('Fim do arquivo.');
  setRunning(false);
};

function setInputStatus(msg: string, error = false): void {
  inputStatus.textContent = msg;
  inputStatus.classList.toggle('error', error);
}

function setRunning(on: boolean): void {
  btnStop.disabled = !on;
}

async function refreshDevices(): Promise<void> {
  const current = deviceSel.value;
  const inputs = await AudioEngine.listInputs();
  deviceSel.length = 1;
  inputs.forEach((d, i) => deviceSel.add(new Option(d.label || `Entrada ${i + 1}`, d.deviceId)));
  deviceSel.value = inputs.some((d) => d.deviceId === current) ? current : '';
}

function currentTone(): number {
  return clampTone(Number(toneInput.value) || 700);
}

async function applySettings(): Promise<void> {
  engine.setMonitor(monitor.checked);
  engine.send({ type: 'tune', hz: currentTone() });
  engine.send({ type: 'afc', enabled: $<HTMLInputElement>('afc').checked });
  engine.send({ type: 'autotune', enabled: $<HTMLInputElement>('autotune').checked });
  engine.send({ type: 'nr', id: nrSel.value });
}

btnMic.addEventListener('click', async () => {
  try {
    const voiceFilters = await engine.startMic(deviceSel.value || undefined, currentTone());
    await applySettings();
    await refreshDevices();
    if (voiceFilters.length) {
      // Esses filtros são feitos para voz e apagam ou picotam o tom de CW.
      setInputStatus(`Atenção: ${voiceFilters.join(', ')} continuam ligados nesta entrada e podem apagar o CW. Desligue as melhorias de áudio do microfone no Windows (Configurações › Sistema › Som › microfone › Melhorias de áudio) ou use a entrada de linha da placa de som.`, true);
    } else {
      setInputStatus(`Recebendo áudio ao vivo a ${engine.sampleRate} Hz.`);
    }
    setRunning(true);
  } catch (err) {
    setInputStatus(`Não foi possível abrir a entrada de áudio: ${(err as Error).message}`, true);
  }
});

fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  try {
    const dur = await engine.startFile(file, currentTone());
    await applySettings();
    setInputStatus(`Tocando "${file.name}" (${fmt(dur)} s) pelo decoder.`);
    setRunning(true);
  } catch (err) {
    setInputStatus(`Não foi possível ler o arquivo: ${(err as Error).message}`, true);
  } finally {
    fileInput.value = '';
  }
});

btnStop.addEventListener('click', () => {
  engine.stopInput();
  setInputStatus('Parado.');
  setRunning(false);
});

navigator.mediaDevices?.addEventListener?.('devicechange', () => void refreshDevices());
void refreshDevices();

// --- Sender (sidetone local) ------------------------------------------------------
function senderSettings() {
  const fw = Number($<HTMLInputElement>('send-fw').value);
  const wpm = Math.min(50, Math.max(5, Number($<HTMLInputElement>('send-wpm').value) || 20));
  return {
    text: $<HTMLInputElement>('send-text').value,
    wpm,
    farnsworthWpm: fw > 0 && fw < wpm ? fw : undefined,
    frequencyHz: clampTone(Number($<HTMLInputElement>('send-tone').value) || 700),
  };
}

$('btn-play').addEventListener('click', async () => {
  try {
    await engine.playSidetone(senderSettings());
  } catch (err) {
    alert(`Não foi possível gerar o sidetone: ${(err as Error).message}`);
  }
});

$('btn-wav').addEventListener('click', () => {
  try {
    const opts = senderSettings();
    const snrText = $<HTMLInputElement>('send-snr').value.trim();
    const sampleRate = 8000;
    const sig = synthesizeCw(opts.text, {
      ...opts,
      sampleRate,
      snrDb: snrText === '' ? undefined : Number(snrText),
      seed: Date.now() % 100000,
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([encodeWav(sig.samples, sampleRate)], { type: 'audio/wav' }));
    a.download = `cw-${opts.wpm}wpm-${opts.frequencyHz}hz${snrText ? `-${snrText}db` : ''}.wav`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } catch (err) {
    alert((err as Error).message);
  }
});
$('btn-play-stop').addEventListener('click', () => engine.stopSidetone());

// --- Log ------------------------------------------------------------------------
const form = $<HTMLFormElement>('log-form');
const logMsg = $<HTMLParagraphElement>('log-msg');
const logBody = $<HTMLTableSectionElement>('log-body');
let repo: QsoRepository | null = null;

function setLogMsg(msg: string, error = false): void {
  logMsg.textContent = msg;
  logMsg.classList.toggle('error', error);
}

function cell(text: string): HTMLTableCellElement {
  const td = document.createElement('td');
  td.textContent = text;
  return td;
}

async function renderLog(): Promise<void> {
  if (!repo) return;
  const all = await repo.list();
  logBody.replaceChildren(
    ...all.map((q) => {
      const tr = document.createElement('tr');
      tr.append(
        cell(q.datetimeUtc.replace('T', ' ').replace('Z', '')),
        cell(fmt(q.frequencyHz / 1000, 1)),
        cell(q.call),
        cell(q.rstSent),
        cell(q.rstRcvd),
        cell(q.name ?? ''),
        cell(q.qth ?? ''),
        cell(q.notes ?? ''),
      );
      const td = document.createElement('td');
      const del = document.createElement('button');
      del.textContent = 'Apagar';
      del.addEventListener('click', async () => {
        if (q.id !== undefined && confirm(`Apagar o QSO com ${q.call}?`)) {
          await repo?.remove(q.id);
          await renderLog();
        }
      });
      td.append(del);
      tr.append(td);
      return tr;
    }),
  );
}

const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
const resetTime = () => (field('datetime').value = nowUtc());
resetTime();

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!repo) return setLogMsg('Log indisponível neste navegador.', true);
  const q: Qso = {
    datetimeUtc: field('datetime').value.trim() || nowUtc(),
    frequencyHz: Number(field('freq').value) * 1000,
    call: field('call').value,
    rstSent: field('rstSent').value,
    rstRcvd: field('rstRcvd').value,
    name: field('name').value,
    qth: field('qth').value,
    notes: field('notes').value,
    mode: 'CW',
  };
  try {
    await repo.add(q);
    setLogMsg(`QSO com ${q.call.toUpperCase()} salvo.`);
    for (const n of ['call', 'name', 'qth', 'notes']) field(n).value = '';
    resetTime();
    await renderLog();
  } catch (err) {
    setLogMsg((err as Error).message, true);
  }
});

$('btn-to-log').addEventListener('click', () => {
  const sel = window.getSelection()?.toString().trim().toUpperCase();
  if (sel) {
    field('call').value = sel.split(/\s+/)[0] ?? '';
    resetTime();
    field('call').focus();
  }
});

$('btn-export').addEventListener('click', async () => {
  if (!repo) return;
  const all = await repo.list();
  const blob = new Blob([exportAdif([...all].reverse())], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `pt2vhf-log-${nowUtc().slice(0, 10).replace(/-/g, '')}.adi`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  setLogMsg(`${all.length} QSO(s) exportado(s).`);
});

$<HTMLInputElement>('import').addEventListener('change', async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || !repo) return;
  const { qsos, skippedNonCw } = parseAdifFile(new Uint8Array(await file.arrayBuffer()));
  let ok = 0;
  let fail = 0;
  for (const q of qsos) {
    try {
      await repo.add(q);
      ok++;
    } catch {
      fail++;
    }
  }
  setLogMsg(`Importados ${ok} QSO(s)${fail ? `, ${fail} rejeitado(s) por dados inválidos` : ''}${skippedNonCw ? `, ${skippedNonCw} ignorado(s) por não serem CW` : ''}.`, fail > 0);
  await renderLog();
});

QsoRepository.open()
  .then(async (r) => {
    repo = r;
    await renderLog();
  })
  .catch((err) => setLogMsg(`IndexedDB indisponível: ${(err as Error).message}`, true));

// --- PWA --------------------------------------------------------------------------
const updateSW = registerSW({
  onNeedRefresh() {
    $('update').hidden = false;
  },
});
$('btn-update').addEventListener('click', () => void updateSW(true));

// Atualização automática do app instalado (na versão web o botão não aparece: vale o aviso acima).
initUpdateButton(() => Date.now() - lastSignalAt < 30000 || document.querySelector('dialog[open]') !== null);
