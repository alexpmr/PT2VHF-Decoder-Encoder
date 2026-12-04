/**
 * Relatório de acurácia (SIMULAÇÃO, informativo: não reprova nada).
 * `npm run bench` → bench/out/acuracia.md e a tabela no console.
 * No CI a tabela vai para o resumo do workflow (GITHUB_STEP_SUMMARY).
 */
import { execSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { CwPipeline } from '../src/audio/pipeline';
import { synthesizeCw } from '../src/dsp/cwSynth';
import { tokenize } from '../src/dsp/morse';
import { characterErrorRate } from '../src/dsp/textMetrics';
import { NOISES } from './noise';
import { referenceOf, SCENARIOS } from './scenarios';

const SEEDS = (process.env.BENCH_SEEDS ?? '1,2,3').split(',').map(Number);
const FS = 16000;

function decode(x: Float32Array, fs: number, appHz: number): string {
  const p = new CwPipeline({ sampleRate: fs, toneHz: appHz });
  const mon = new Float32Array(128);
  let text = '';
  for (let i = 0; i < x.length; i += 128) for (const ev of p.process(x.subarray(i, i + 128), mon)) if (ev.type === 'text') text += ev.text;
  return text + p.flush();
}

function band(cer: number): string {
  if (cer <= 0.02) return 'ótimo';
  if (cer <= 0.05) return 'bom';
  if (cer <= 0.15) return 'regular';
  return 'ruim';
}

it('relatório de acurácia', () => {
  const rows: string[] = [];
  const t0 = Date.now();
  for (const sc of SCENARIOS) {
    const fs = sc.fs ?? FS;
    let errors = 0;
    let total = 0;
    for (const seed of SEEDS) {
      const ref = referenceOf(sc, seed);
      const n = tokenize(ref).length;
      errors += Math.round(characterErrorRate(ref, decode(sc.make(seed, fs), fs, sc.appHz ?? 700)) * n);
      total += n;
    }
    const cer = errors / total;
    // Acima de 100%: o decoder inventou mais caracteres do que foram transmitidos.
    const shown = cer > 1 ? '> 100%' : `${(cer * 100).toFixed(1)}%`;
    rows.push(`| ${sc.group} | ${sc.name} | ${shown} | ${band(cer)} | ${errors}/${total} |`);
  }

  // Primeira palavra: a 1ª palavra sai certa quando uma estação começa a transmitir?
  const FIRST_SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  for (const [label, leadMs, toneHz] of [
    ['app rodando, estação na sintonia', 3000, 700],
    ['app rodando, estação 100 Hz fora da sintonia', 3000, 600],
    ['sinal começa 0,3 s depois de ligar o áudio', 300, 700],
  ] as const) {
    let ok = 0;
    for (const seed of FIRST_SEEDS) {
      const x = synthesizeCw('PT2VHF DE PY9ZZZ K', { sampleRate: FS, frequencyHz: toneHz, wpm: 20, snrDb: 10, jitter: 0.05, seed, leadInMs: leadMs }).samples;
      if (decode(x, FS, 700).trim().split(/\s+/)[0] === 'PT2VHF') ok++;
    }
    rows.push(`| Início | 1ª palavra certa: ${label} (20 WPM, 10 dB) | ${ok}/${FIRST_SEEDS.length} | ${ok >= 9 ? 'bom' : ok >= 6 ? 'regular' : 'ruim'} | — |`);
  }

  // Ruído SEM sinal: quantos caracteres o decoder inventa por minuto (o certo é zero).
  const NOISE_SEC = 60;
  const NOISE_FS = 48000; // a taxa real do app
  for (const noise of NOISES) {
    let chars = 0;
    let sample = '';
    for (const seed of [1, 2]) {
      const text = decode(noise.make(seed, NOISE_FS, NOISE_SEC), NOISE_FS, 700);
      chars += text.replace(/\s/g, '').length;
      if (seed === 1) sample = text.trim().slice(0, 24);
    }
    const perMinute = chars / ((2 * NOISE_SEC) / 60);
    const grade = perMinute <= 1 ? 'ótimo' : perMinute <= 3 ? 'bom' : perMinute <= 10 ? 'regular' : 'ruim';
    rows.push(`| Ruído sem sinal | ${noise.name} | ${perMinute.toFixed(1)} car/min | ${grade} | ${sample ? '`' + sample.replace(/\|/g, '/') + '`' : '—'} |`);
  }

  let commit = process.env.GITHUB_SHA?.slice(0, 7) ?? '';
  try {
    commit ||= execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    commit ||= '?';
  }
  const md = [
    '# Relatório de acurácia do decoder (simulação)',
    '',
    `Commit \`${commit}\` · ${new Date().toISOString().slice(0, 10)} · ${SEEDS.length} sementes por cenário · ${FS / 1000} kHz (salvo indicação) · pipeline completa (sintonia automática, AFC e noise blanker ligados) · ${((Date.now() - t0) / 1000).toFixed(0)} s`,
    '',
    'CER = erros de caractere / caracteres transmitidos. Faixas: ótimo ≤ 2%, bom ≤ 5%, regular ≤ 15%, ruim > 15%.',
    'Sinais sintéticos: não substituem gravações reais.',
    '',
    '| Grupo | Cenário | CER | Faixa | Erros |',
    '|---|---|---|---|---|',
    ...rows,
    '',
  ].join('\n');
  mkdirSync('bench/out', { recursive: true });
  writeFileSync('bench/out/acuracia.md', md);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  process.stdout.write(`\n${md}\n`);
  expect(rows.length).toBe(SCENARIOS.length + 3 + NOISES.length);
}, 1_800_000);
