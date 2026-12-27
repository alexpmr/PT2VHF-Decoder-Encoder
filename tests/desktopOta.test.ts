/**
 * Atualização automática (OTA) do app Windows, no padrão do PT2VHF SAT Tool.
 * Testes unitários das funções puras de desktop/ota.cjs e da presença das garantias no
 * atualizador externo. Sem rede: as respostas do site são simuladas.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
type OtaFile = { name: string; url: string; size: number; sha256: string };
type Update = { version: string; notes: string; page: string; file: OtaFile };
type FetchFn = (url: string, init?: Record<string, unknown>) => Promise<Response>;
const ota = require('../desktop/ota.cjs') as {
  MANIFEST_URL: string; USER_AGENT: string; TIMEOUT_MS: number; MAX_MANIFEST_BYTES: number; FILES: Record<string, string>;
  compareVersions(a: string, b: string): number;
  packageName(version: string): string;
  pickUpdate(m: unknown, current: string): Update | null;
  readManifest(fetchFn: FetchFn): Promise<unknown>;
  downloadVerified(fetchFn: FetchFn, file: OtaFile, dir: string, onProgress?: (p: number) => void): Promise<string>;
  helperArgs(o: { script: string; pid: number; pkg: string; destination: string; executable: string; version: string }): string[];
  helperSpawnOptions(out: number): { detached: boolean; windowsHide: boolean; stdio: unknown[] };
  writePending(dir: string, version: string, now: number): void;
  readOutcome(dir: string, current: string, now: number): { kind: 'ok' | 'error' | 'pending'; version: string; detail: string } | null;
  normalizeSettings(raw: unknown): { auto: boolean; intervalMin: number; failed: { version: string; at: number } | null; deferred: { version: string; until: number } | null };
  mayAutoInstall(settings: unknown, version: string, now: number): boolean;
  mayAsk(settings: unknown, version: string, now: number): boolean;
};

const SHA = 'a'.repeat(64);
const NAME = 'PT2VHF-CW-Setup-0.1.0-beta.7.exe';
function manifest(over: Record<string, unknown> = {}, fileOver: Record<string, unknown> = {}) {
  return {
    schema: 1, source: 'https://www.pt2vhf.com', product: 'cw', status: 'available', version: '0.1.0-beta.7',
    notes: 'Correções.', page: 'https://www.pt2vhf.com/cw',
    files: [{
      category: 'windows-installer', kind: 'installer', platform: 'windows-x64', name: NAME,
      url: `https://www.pt2vhf.com/downloads/cw-decoder/${NAME}`, size: 121539548, sha256: SHA, ...fileOver,
    }],
    ...over,
  };
}
const tmp = () => mkdtempSync(join(tmpdir(), 'cw-ota-'));

describe('ota: versões', () => {
  it('compara numericamente, com beta < rc < final', () => {
    const order = ['0.1.0-beta.1', '0.1.0-beta.2', '0.1.0-beta.10', '0.1.0-rc.1', '0.1.0', '0.1.1', '0.2.0', '1.0.0', '1.9.9', '1.10.0'];
    for (let i = 1; i < order.length; i++) {
      expect(ota.compareVersions(order[i]!, order[i - 1]!), `${order[i]} > ${order[i - 1]}`).toBe(1);
      expect(ota.compareVersions(order[i - 1]!, order[i]!)).toBe(-1);
    }
    expect(ota.compareVersions('1.10.0', '1.10.0')).toBe(0);
  });

  it('nome do pacote da edição instalada', () => {
    expect(ota.packageName('1.2.3')).toBe('PT2VHF-CW-Setup-1.2.3.exe');
    expect(ota.packageName('0.1.0-beta.7')).toBe(NAME);
  });
});

describe('ota: manifesto', () => {
  it('consulta o site com o produto cw e se identifica como atualizador PT2VHF', () => {
    expect(ota.MANIFEST_URL).toBe('https://www.pt2vhf.com/update.php?product=cw');
    expect(ota.USER_AGENT).toBe('PT2VHF-CW-updater');
    expect([ota.TIMEOUT_MS, ota.MAX_MANIFEST_BYTES]).toEqual([20000, 2 * 1024 * 1024]);
  });

  it('aceita manifesto válido com versão mais nova', () => {
    const u = ota.pickUpdate(manifest(), '0.1.0-beta.6');
    expect(u?.version).toBe('0.1.0-beta.7');
    expect(u?.file).toEqual({ name: NAME, url: `https://www.pt2vhf.com/downloads/cw-decoder/${NAME}`, size: 121539548, sha256: SHA });
  });

  it('versão igual ou menor, ou "unpublished": nada a fazer', () => {
    expect(ota.pickUpdate(manifest(), '0.1.0-beta.7')).toBeNull();
    expect(ota.pickUpdate(manifest(), '0.1.0')).toBeNull();
    expect(ota.pickUpdate(manifest({ status: 'unpublished', version: null, files: [] }), '0.1.0-beta.6')).toBeNull();
  });

  it('rejeita schema, origem, produto, status ou versão inválidos', () => {
    for (const bad of [
      { schema: 2 }, { source: 'https://evil.example' }, { source: 'https://www.pt2vhf.com.evil.example' }, { product: 'sat' },
      { status: 'withdrawn' }, { version: '0.2' }, { version: '0.2.0-alpha.1' }, { version: 7 }, { files: [] }, { files: 'x' }, null, 'texto', [],
    ]) {
      const m = bad === null || typeof bad !== 'object' || Array.isArray(bad) ? bad : manifest(bad);
      expect(ota.pickUpdate(m, '0.1.0-beta.6'), JSON.stringify(bad)).toBeNull();
    }
  });

  it('escolhe o arquivo pelo nome exato da edição e exige URL do site, tamanho e SHA-256', () => {
    for (const bad of [
      { url: `http://www.pt2vhf.com/downloads/cw-decoder/${NAME}` }, { url: `https://evil.example/downloads/cw-decoder/${NAME}` },
      { url: `https://www.pt2vhf.com/downloads/qsl-analyzer/${NAME}` }, { url: `https://www.pt2vhf.com/downloads/cw-decoder/${NAME}?x=1` },
      { url: `https://www.pt2vhf.com/downloads/cw-decoder/${NAME}#x` }, { url: `https://www.pt2vhf.com/downloads/cw-decoder/%50T2VHF-CW-Setup-0.1.0-beta.7.exe` },
      { url: `https://www.pt2vhf.com/download.php?product=cw&file=${NAME}` }, { url: `https://user@www.pt2vhf.com/downloads/cw-decoder/${NAME}` },
      { name: 'PT2VHF-CW-Setup-0.1.0-beta.6.exe' }, { name: 'PT2VHF-CW-Portable-0.1.0-beta.7.exe' }, { name: '..\\..\\evil.exe' },
      { size: 0 }, { size: -1 }, { size: 1.5 }, { size: '121539548' }, { size: 600 * 1024 * 1024 }, { size: undefined },
      { sha256: 'xyz' }, { sha256: 'A'.repeat(64) }, { sha256: undefined },
    ]) {
      expect(ota.pickUpdate(manifest({}, bad), '0.1.0-beta.6'), JSON.stringify(bad)).toBeNull();
    }
    // outro arquivo na lista (outra edição) não atrapalha
    const m = manifest();
    m.files.unshift({ ...m.files[0]!, name: 'PT2VHF-CW-Portable-0.1.0-beta.7.exe', url: 'https://www.pt2vhf.com/downloads/cw-decoder/PT2VHF-CW-Portable-0.1.0-beta.7.exe' });
    expect(ota.pickUpdate(m, '0.1.0-beta.6')?.file.name).toBe(NAME);
  });

  it('lê o manifesto sem seguir redirecionamento, com limite de 2 MB', async () => {
    const seen: { url?: string; init?: Record<string, unknown> } = {};
    const reply = (body: string, init: ResponseInit = {}, extra: Record<string, unknown> = {}): FetchFn => async (url, i) => {
      seen.url = url;
      seen.init = i;
      return Object.assign(new Response(body, init), extra);
    };
    expect(await ota.readManifest(reply(JSON.stringify(manifest())))).toEqual(manifest());
    expect(seen.url).toBe(ota.MANIFEST_URL);
    expect(seen.init!.redirect).toBe('error');
    expect((seen.init!.headers as Record<string, string>)['User-Agent']).toBe('PT2VHF-CW-updater');
    expect(seen.init!.signal).toBeInstanceOf(AbortSignal);
    await expect(ota.readManifest(reply('{}', { status: 404 }))).rejects.toThrow();
    await expect(ota.readManifest(reply('{}', {}, { redirected: true }))).rejects.toThrow();
    await expect(ota.readManifest(reply('{}', {}, { url: 'https://evil.example/update.php' }))).rejects.toThrow();
    await expect(ota.readManifest(reply('x'.repeat(ota.MAX_MANIFEST_BYTES + 1)))).rejects.toThrow();
    await expect(ota.readManifest(reply('{}', { headers: { 'content-length': String(ota.MAX_MANIFEST_BYTES + 1) } }))).rejects.toThrow();
    await expect(ota.readManifest(reply('não é json'))).rejects.toThrow();
  });
});

describe('ota: download conferido', () => {
  const body = new Uint8Array(4096).map((_, i) => i % 251);
  const sha = createHash('sha256').update(body).digest('hex');
  const file = { name: NAME, url: `https://www.pt2vhf.com/downloads/cw-decoder/${NAME}`, size: body.length, sha256: sha };
  const serve = (data: Uint8Array, init: ResponseInit = {}, extra: Record<string, unknown> = {}): FetchFn => async () => Object.assign(new Response(Buffer.from(data), init), extra);

  it('salva o instalador quando tamanho e SHA-256 conferem, e informa o progresso', async () => {
    const dir = tmp();
    const progress: number[] = [];
    const dest = await ota.downloadVerified(serve(body), file, dir, (p) => progress.push(p));
    expect(dest).toBe(join(dir, NAME));
    expect(readFileSync(dest).equals(Buffer.from(body))).toBe(true);
    expect(progress[progress.length - 1]).toBe(100);
  });

  it('apaga o arquivo e falha se o SHA-256, o tamanho, o Content-Length ou o HTTP não conferem', async () => {
    const tampered = body.slice();
    tampered[10] = (tampered[10] ?? 0) ^ 1;
    for (const fetchFn of [
      serve(tampered), serve(body.slice(0, 100)), serve(new Uint8Array(5000)), serve(body, { status: 404 }), serve(body, { status: 206 }),
      serve(body, { headers: { 'content-length': '4095' } }), serve(body, {}, { redirected: true }), serve(body, {}, { url: 'https://evil.example/x.exe' }),
    ]) {
      const dir = tmp();
      await expect(ota.downloadVerified(fetchFn, file, dir)).rejects.toThrow();
      expect(existsSync(join(dir, NAME))).toBe(false);
    }
  });

  it('recusa URL fora do site antes de baixar, e pede sem redirecionamento', async () => {
    let init: Record<string, unknown> | undefined;
    let called = 0;
    const spy: FetchFn = async (_u, i) => {
      called++;
      init = i;
      return new Response(Buffer.from(body));
    };
    await expect(ota.downloadVerified(spy, { ...file, url: 'https://evil.example/x.exe' }, tmp())).rejects.toThrow();
    expect(called).toBe(0);
    await ota.downloadVerified(spy, file, tmp());
    expect(init!.redirect).toBe('error');
    expect((init!.headers as Record<string, string>)['User-Agent']).toBe('PT2VHF-CW-updater');
  });
});

describe('ota: atualizador externo', () => {
  const PS1 = readFileSync(new URL('../desktop/apply-update.ps1', import.meta.url), 'utf8');

  it('linha de comando do atualizador', () => {
    const args = ota.helperArgs({ script: 'C:\\t\\apply-update.ps1', pid: 4321, pkg: 'C:\\t\\' + NAME, destination: 'C:\\Apps\\PT2VHF CW', executable: 'C:\\Apps\\PT2VHF CW\\PT2VHF CW.exe', version: '0.1.0-beta.7' });
    expect(args).toEqual([
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', 'C:\\t\\apply-update.ps1', '-WaitPid', '4321', '-Package', 'C:\\t\\' + NAME,
      '-Destination', 'C:\\Apps\\PT2VHF CW', '-Executable', 'C:\\Apps\\PT2VHF CW\\PT2VHF CW.exe', '-Mode', 'Setup', '-Version', '0.1.0-beta.7', '-Detach',
    ]);
  });

  it('abre com console oculto e saída em arquivo, nunca destacado (DETACHED_PROCESS)', () => {
    const o = ota.helperSpawnOptions(7);
    expect(o.detached).toBe(false); // no Windows, detached: true vira DETACHED_PROCESS: o PowerShell sairia antes da 1ª linha
    expect(o.windowsHide).toBe(true); // CREATE_NO_WINDOW
    expect(o.stdio).toEqual(['ignore', 7, 7]);
  });

  it('nomes próprios do app, nunca os do SAT Tool', () => {
    expect(ota.FILES).toEqual({
      pending: 'PT2VHF-CW-update-pending.json', result: 'PT2VHF-CW-update-result.txt', helperLog: 'PT2VHF-CW-update-helper.log', helperOut: 'PT2VHF-CW-update-helper.out',
    });
    for (const name of ['PT2VHF-CW-update-result.txt', 'PT2VHF-CW-update-helper.log', "'PT2VHF_CW_Updater'"]) expect(PS1.includes(name), name).toBe(true);
    expect(/Sat[-_]Tool/i.test(PS1 + readFileSync(new URL('../desktop/ota.cjs', import.meta.url), 'utf8'))).toBe(false);
  });

  it('garantias do atualizador: um por vez, exclui o próprio PID, não usa -Wait, reabre o programa', () => {
    expect(PS1).toContain('outro atualizador ja esta rodando');
    expect(PS1).toContain('if ([int]$c.ProcessId -eq $PID) { continue }');
    expect(/Start-Process[^\n]*-Wait\b/.test(PS1)).toBe(false);
    expect(PS1).toContain("'/S'");
    expect(PS1).toContain("'--force-run'");
    expect(PS1).toContain('/D=');
    expect(PS1).toContain('resultado: $status');
    expect(PS1).toContain('abrindo: $launch');
    // o Node encerra os filhos diretos junto com o app: o atualizador se relança como processo independente
    expect(PS1).toContain('[switch]$Detach');
    expect(PS1).toContain("Start-Process -FilePath 'powershell.exe' -ArgumentList $argLine -WindowStyle Hidden");
    // sem caracteres fora do ASCII: o PowerShell 5.1 lê o arquivo na página de código do sistema
    expect([...PS1].filter((c) => c.charCodeAt(0) > 126).length).toBe(0);
  });

  it('o atualizador vai dentro do pacote, fora do asar', () => {
    const builder = readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8');
    expect(builder).toContain('extraResources:');
    expect(builder).toContain('desktop/apply-update.ps1');
  });
});

describe('ota: pendência e resultado', () => {
  const NOW = 1_800_000_000_000;

  it('sem arquivos, nada a mostrar', () => {
    expect(ota.readOutcome(tmp(), '0.1.0-beta.6', NOW)).toBeNull();
  });

  it('resultado ok ou erro é lido uma vez e os arquivos são apagados', () => {
    for (const [text, kind] of [['ok\n0.1.0-beta.7\nAtualizado para a versao 0.1.0-beta.7.', 'ok'], [String.fromCharCode(0xfeff) + 'erro\r\n0.1.0-beta.7\r\nInstalador terminou com codigo 2', 'error']] as const) {
      const dir = tmp();
      ota.writePending(dir, '0.1.0-beta.7', NOW - 60000);
      writeFileSync(join(dir, ota.FILES.result!), text);
      const out = ota.readOutcome(dir, '0.1.0-beta.7', NOW);
      expect([out?.kind, out?.version]).toEqual([kind, '0.1.0-beta.7']);
      expect(out?.detail.length).toBeGreaterThan(10);
      expect(readdirSync(dir)).toEqual([]);
      expect(ota.readOutcome(dir, '0.1.0-beta.7', NOW)).toBeNull();
    }
  });

  it('sem resultado mas com pendência recente para outra versão: mostra o fim do log do atualizador', () => {
    const dir = tmp();
    ota.writePending(dir, '0.1.0-beta.7', NOW - 3600_000);
    writeFileSync(join(dir, ota.FILES.helperLog!), Array.from({ length: 20 }, (_, i) => `linha ${i + 1}`).join('\r\n'));
    const out = ota.readOutcome(dir, '0.1.0-beta.6', NOW);
    expect(out?.kind).toBe('pending');
    expect(out?.detail.split('\n')).toEqual(['linha 13', 'linha 14', 'linha 15', 'linha 16', 'linha 17', 'linha 18', 'linha 19', 'linha 20']);
    expect(existsSync(join(dir, ota.FILES.pending!))).toBe(false);
  });

  it('pendência antiga (mais de 2 dias) ou da versão já instalada é só apagada', () => {
    for (const [version, age] of [['0.1.0-beta.7', 3 * 86400_000], ['0.1.0-beta.6', 60000]] as const) {
      const dir = tmp();
      ota.writePending(dir, version, NOW - age);
      expect(ota.readOutcome(dir, '0.1.0-beta.6', NOW)).toBeNull();
      expect(existsSync(join(dir, ota.FILES.pending!))).toBe(false);
    }
  });
});

describe('ota: configurações e repetição', () => {
  const NOW = 1_800_000_000_000;
  const H = 3600_000;

  it('automática ligada por padrão, consulta a cada 15 min', () => {
    expect(ota.normalizeSettings(undefined)).toEqual({ auto: true, intervalMin: 15, failed: null, deferred: null });
    expect(ota.normalizeSettings({ auto: false, intervalMin: 60 })).toMatchObject({ auto: false, intervalMin: 60 });
    for (const bad of [{ intervalMin: 1 }, { intervalMin: -5 }, { intervalMin: 'x' }, { intervalMin: 99999 }, 'texto', null, []]) {
      expect(ota.normalizeSettings(bad).intervalMin, JSON.stringify(bad)).toBe(15);
    }
    expect(ota.normalizeSettings({ intervalMin: 0 }).intervalMin).toBe(0); // 0 = não consultar sozinho
  });

  it('depois de falhar, a mesma versão só é tentada sozinha de novo depois de 6 h', () => {
    const failed = { auto: true, failed: { version: '0.1.0-beta.7', at: NOW - 5 * H } };
    expect(ota.mayAutoInstall(failed, '0.1.0-beta.7', NOW)).toBe(false);
    expect(ota.mayAutoInstall(failed, '0.1.0-beta.7', NOW + 2 * H)).toBe(true);
    expect(ota.mayAutoInstall(failed, '0.1.0-beta.8', NOW)).toBe(true); // outra versão
    expect(ota.mayAutoInstall({ auto: false }, '0.1.0-beta.7', NOW)).toBe(false);
    expect(ota.mayAutoInstall({}, '0.1.0-beta.7', NOW)).toBe(true);
  });

  it('com a automática desligada, "Depois" adia a mesma versão por 24 h', () => {
    const deferred = { auto: false, deferred: { version: '0.1.0-beta.7', until: NOW + 24 * H } };
    expect(ota.mayAsk(deferred, '0.1.0-beta.7', NOW + 23 * H)).toBe(false);
    expect(ota.mayAsk(deferred, '0.1.0-beta.7', NOW + 25 * H)).toBe(true);
    expect(ota.mayAsk(deferred, '0.1.0-beta.8', NOW)).toBe(true);
    expect(ota.mayAsk({ auto: true }, '0.1.0-beta.7', NOW)).toBe(false); // automática ligada não pergunta
  });
});

describe('ota: ligação no app', () => {
  const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

  it('instância única, consulta 12 s depois de abrir e resultado da última atualização', () => {
    const main = read('desktop/main.cjs');
    const updater = read('desktop/updater.cjs');
    expect(main).toContain('app.requestSingleInstanceLock()');
    expect(main).toContain("app.on('second-instance'");
    expect(updater).toContain('FIRST_CHECK_MS = 12000');
    expect(updater).toContain('BUSY_RETRY_MS = 60000');
    expect(updater).toContain('FORCE_EXIT_MS = 8000');
    expect(updater).toContain('RESULT_DELAY_MS = 2500');
    expect(updater).toContain('PT2VHF_SELFTEST_OTA');
    expect(updater).toContain('if (!app.isPackaged)'); // build de desenvolvimento nunca se atualiza
    expect(read('desktop/preload.cjs')).toContain("exposeInMainWorld('pt2vhfUpdate'");
  });
});

describe('ota: botão de versão', () => {
  it('textos de cada situação', async () => {
    const { describeUpdate } = await import('../src/ui/updateButton');
    const base = { current: '0.1.0-beta.6', version: '0.1.0-beta.7', percent: 42 };
    expect(describeUpdate({ ...base, state: 'checking' })).toEqual({ text: 'Verificando…', kind: 'plain', clickable: false });
    expect(describeUpdate({ ...base, state: 'latest' })).toMatchObject({ text: 'v0.1.0-beta.6 · Última versão', kind: 'ok' });
    expect(describeUpdate({ ...base, state: 'available' })).toEqual({ text: 'Nova versão 0.1.0-beta.7 · instalar', kind: 'new', clickable: true });
    expect(describeUpdate({ ...base, state: 'downloading' })).toEqual({ text: 'Atualizando para 0.1.0-beta.7… 42%', kind: 'new', clickable: false });
    expect(describeUpdate({ ...base, state: 'failed' })).toEqual({ text: 'Atualização automática falhou · clique para tentar', kind: 'fail', clickable: true });
  });

  it('opção de atualizar sem perguntar ligada por padrão na tela', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(html).toContain('<input id="update-auto" type="checkbox" checked /> Atualizar automaticamente, sem perguntar (recomendado)');
    expect(html).toMatch(/<button id="btn-version"[^>]* hidden /);
  });
});
