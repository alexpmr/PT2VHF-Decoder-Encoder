import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { QsoRepository } from '../src/log/qsoRepository';
import { validateQso, type Qso } from '../src/log/qso';

const base: Qso = {
  datetimeUtc: '2026-11-28T14:05:09Z',
  frequencyHz: 7_025_000,
  call: 'PY9ZZZ',
  rstSent: '599',
  rstRcvd: '599',
  mode: 'CW',
};

let n = 0;
const openRepo = () => QsoRepository.open(`test-log-${n++}`);

describe('validateQso', () => {
  it('normaliza o indicativo e aceita um QSO válido', () => {
    expect(validateQso({ ...base, call: ' py9zzz ' }).call).toBe('PY9ZZZ');
  });

  it('rejeita indicativo, data, frequência e RST inválidos', () => {
    expect(() => validateQso({ ...base, call: 'X' })).toThrow(/indicativo/i);
    expect(() => validateQso({ ...base, datetimeUtc: 'ontem' })).toThrow(/data/i);
    expect(() => validateQso({ ...base, frequencyHz: -1 })).toThrow(/frequência/i);
    expect(() => validateQso({ ...base, rstSent: '9999' })).toThrow(/RST/);
  });
});

describe('QsoRepository (IndexedDB)', () => {
  it('adiciona e lista em ordem decrescente de data', async () => {
    const repo = await openRepo();
    await repo.add({ ...base, call: 'PP5AA', datetimeUtc: '2026-01-01T00:00:00Z' });
    await repo.add({ ...base, call: 'PP5BB', datetimeUtc: '2026-06-01T00:00:00Z' });
    const all = await repo.list();
    expect(all.map((q) => q.call)).toEqual(['PP5BB', 'PP5AA']);
    expect(typeof all[0]?.id).toBe('number');
    repo.close();
  });

  it('atualiza e remove', async () => {
    const repo = await openRepo();
    const id = await repo.add(base);
    await repo.update({ ...base, id, name: 'Zé' });
    expect((await repo.get(id))?.name).toBe('Zé');
    await repo.remove(id);
    expect(await repo.get(id)).toBeUndefined();
    repo.close();
  });

  it('valida antes de gravar', async () => {
    const repo = await openRepo();
    await expect(repo.add({ ...base, call: '' })).rejects.toThrow();
    expect(await repo.list()).toEqual([]);
    repo.close();
  });

  it('limpa tudo', async () => {
    const repo = await openRepo();
    await repo.add(base);
    await repo.clear();
    expect(await repo.list()).toEqual([]);
    repo.close();
  });
});
