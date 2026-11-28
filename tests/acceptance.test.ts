/**
 * Critérios de aceite do Marco 1 (SIMULAÇÃO — sinal sintético, sem hardware).
 * SNR medido na banda de referência de 2500 Hz. Jitter de "punho" de 5% do ponto.
 * Cada cenário roda com várias sementes de ruído; o CER é agregado (erros/total).
 */
import { describe, expect, it } from 'vitest';
import { characterErrorRate } from '../src/dsp/textMetrics';
import { tokenize } from '../src/dsp/morse';
import { CQ, QSO, simulate } from './helpers/sim';

interface Scenario {
  name: string;
  wpm: number;
  snrDb: number;
  driftHz?: number;
  maxCer: number;
}

const SCENARIOS: Scenario[] = [
  { name: '20 WPM, 10 dB', wpm: 20, snrDb: 10, maxCer: 0.02 },
  { name: '12 WPM, 10 dB', wpm: 12, snrDb: 10, maxCer: 0.05 },
  { name: '30 WPM, 10 dB', wpm: 30, snrDb: 10, maxCer: 0.05 },
  { name: '20 WPM, 10 dB, deriva +50 Hz', wpm: 20, snrDb: 10, driftHz: 50, maxCer: 0.02 },
  { name: '20 WPM, 10 dB, deriva -50 Hz', wpm: 20, snrDb: 10, driftHz: -50, maxCer: 0.02 },
];
const SEEDS = [1, 2, 3, 4, 5];
const MESSAGES = { CQ, QSO };

const rows: string[] = [];

describe('aceite (simulação)', () => {
  for (const sc of SCENARIOS) {
    for (const [msgName, msg] of Object.entries(MESSAGES)) {
      it(`${msgName} @ ${sc.name}: CER ≤ ${sc.maxCer * 100}%`, () => {
        let errors = 0;
        let total = 0;
        for (const seed of SEEDS) {
          const r = simulate(msg, { wpm: sc.wpm, snrDb: sc.snrDb, driftHz: sc.driftHz ?? 0, jitter: 0.05, seed });
          const n = tokenize(msg).length;
          errors += Math.round(characterErrorRate(msg, r.text) * n);
          total += n;
        }
        const cer = errors / total;
        rows.push(`| ${msgName} | ${sc.name} | ${SEEDS.length} | ${total} | ${errors} | ${(cer * 100).toFixed(2)}% | ≤ ${sc.maxCer * 100}% |`);
        expect(cer).toBeLessThanOrEqual(sc.maxCer);
      });
    }
  }

  it('margem: CER em SNR mais baixo (informativo, sem critério)', () => {
    for (const snrDb of [6, 3, 0, -3]) {
      let errors = 0;
      let total = 0;
      for (const seed of SEEDS) {
        const r = simulate(QSO, { wpm: 20, snrDb, jitter: 0.05, seed });
        const n = tokenize(QSO).length;
        errors += Math.round(characterErrorRate(QSO, r.text) * n);
        total += n;
      }
      rows.push(`| QSO | 20 WPM, ${snrDb} dB (informativo) | ${SEEDS.length} | ${total} | ${errors} | ${((errors / total) * 100).toFixed(2)}% | — |`);
    }
    // process.stdout direto: o Vitest esconde console.log de testes que passam.
    process.stdout.write(
      ['', '| Mensagem | Cenário | Sementes | Caracteres | Erros | CER | Critério |', '|---|---|---|---|---|---|---|', ...rows, ''].join('\n'),
    );
    expect(rows.length).toBeGreaterThan(0);
  });
});
