import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
type OtaFile = { name: string; url: string; size: number; sha256: string };
const { compareVersions, pickUpdate, downloadVerified, MANIFEST_URL } = require('../desktop/ota.cjs') as {
  compareVersions: (a: string, b: string) => number;
  pickUpdate: (m: unknown, current: string) => { version: string; notes: string; page: string; file: OtaFile } | null;
  downloadVerified: (f: (u: string) => Promise<Response>, file: OtaFile, dir: string) => Promise<string>;
  MANIFEST_URL: string;
};

const SHA = 'a'.repeat(64);
function manifest(over: Record<string, unknown> = {}, fileOver: Record<string, unknown> = {}) {
  return {
    schema: 1,
    source: 'https://www.pt2vhf.com',
    product: 'cw',
    status: 'available',
    version: '0.1.0-beta.2',
    notes: 'Correções.',
    page: 'https://www.pt2vhf.com/cw',
    files: [
      {
        category: 'windows-installer',
        kind: 'installer',
        platform: 'windows-x64',
        name: 'PT2VHF-CW-Setup-0.1.0-beta.2.exe',
        url: 'https://www.pt2vhf.com/downloads/cw-decoder/PT2VHF-CW-Setup-0.1.0-beta.2.exe',
        size: 121539548,
        sha256: SHA,
        ...fileOver,
      },
    ],
    ...over,
  };
}

describe('ota: compareVersions', () => {
  it('ordena semver com beta < rc < final', () => {
    const order = ['0.1.0-beta.1', '0.1.0-beta.2', '0.1.0-beta.10', '0.1.0-rc.1', '0.1.0', '0.1.1', '0.2.0', '1.0.0'];
    for (let i = 1; i < order.length; i++) {
      expect(compareVersions(order[i]!, order[i - 1]!), `${order[i]} > ${order[i - 1]}`).toBe(1);
      expect(compareVersions(order[i - 1]!, order[i]!)).toBe(-1);
    }
    expect(compareVersions('0.1.0-beta.1', '0.1.0-beta.1')).toBe(0);
  });
});

describe('ota: pickUpdate', () => {
  it('usa o manifesto do site para Windows', () => {
    expect(MANIFEST_URL).toBe('https://www.pt2vhf.com/update.php?product=cw&platform=windows-x64&kind=installer');
  });

  it('aceita manifesto válido com versão mais nova', () => {
    const u = pickUpdate(manifest(), '0.1.0-beta.1');
    expect(u?.version).toBe('0.1.0-beta.2');
    expect(u?.file.sha256).toBe(SHA);
    expect(u?.file.name).toBe('PT2VHF-CW-Setup-0.1.0-beta.2.exe');
  });

  it('ignora versão igual ou mais antiga', () => {
    expect(pickUpdate(manifest(), '0.1.0-beta.2')).toBeNull();
    expect(pickUpdate(manifest(), '0.1.0')).toBeNull();
  });

  it('rejeita schema, origem, produto, status ou versão inválidos', () => {
    for (const bad of [
      { schema: 2 },
      { source: 'https://evil.example' },
      { product: 'speed' },
      { status: 'withdrawn' },
      { version: '0.2' },
      { version: '0.2.0-alpha.1' },
      { files: [] },
      null,
    ]) {
      const m = bad === null ? null : manifest(bad);
      expect(pickUpdate(m, '0.1.0-beta.1'), JSON.stringify(bad)).toBeNull();
    }
  });

  it('rejeita arquivo com URL, nome, tamanho ou SHA-256 inválidos', () => {
    for (const bad of [
      { url: 'http://www.pt2vhf.com/downloads/cw-decoder/PT2VHF-CW-Setup-0.1.0-beta.2.exe' },
      { url: 'https://evil.example/downloads/cw-decoder/PT2VHF-CW-Setup-0.1.0-beta.2.exe' },
      { url: 'https://www.pt2vhf.com/downloads/qsl-analyzer/PT2VHF-CW-Setup-0.1.0-beta.2.exe' },
      { url: 'https://www.pt2vhf.com/downloads/cw-decoder/PT2VHF-CW-Setup-0.1.0-beta.2.exe?x=1' },
      { url: 'https://www.pt2vhf.com/downloads/cw-decoder/outro.exe' },
      { url: 'https://www.pt2vhf.com/download.php?product=cw&file=PT2VHF-CW-Setup-0.1.0-beta.2.exe' },
      { name: '..\\..\\evil.exe' },
      { name: 'PT2VHF-CW-Setup-0.1.0-beta.2.msi' },
      { size: 0 },
      { size: 600 * 1024 * 1024 },
      { sha256: 'xyz' },
      { platform: 'windows' },
      { kind: 'exe' },
      { platform: 'android' },
      { kind: 'apk' },
    ]) {
      expect(pickUpdate(manifest({}, bad), '0.1.0-beta.1'), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('ota: downloadVerified', () => {
  const fs = require('node:fs') as typeof import('node:fs');
  const os = require('node:os') as typeof import('node:os');
  const path = require('node:path') as typeof import('node:path');
  const crypto = require('node:crypto') as typeof import('node:crypto');
  const body = new Uint8Array(4096).map((_, i) => i % 251);
  const sha = crypto.createHash('sha256').update(body).digest('hex');
  const name = 'PT2VHF-CW-Setup-0.1.0-beta.2.exe';
  const file = { name, url: `https://www.pt2vhf.com/downloads/cw-decoder/${name}`, size: body.length, sha256: sha };
  const serve = (data: Uint8Array, status = 200) => async () => new Response(Buffer.from(data), { status });
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cw-ota-'));

  it('salva o instalador quando tamanho e SHA-256 conferem', async () => {
    const dir = tmp();
    const dest = await downloadVerified(serve(body), file, dir);
    expect(dest).toBe(path.join(dir, name));
    expect(fs.readFileSync(dest).equals(Buffer.from(body))).toBe(true);
  });

  it('apaga o arquivo e falha se o SHA-256, o tamanho ou o HTTP não conferem', async () => {
    const tampered = body.slice();
    tampered[10] = (tampered[10] ?? 0) ^ 1;
    for (const [fetchFn, f] of [
      [serve(tampered), file],
      [serve(body.slice(0, 100)), file],
      [serve(new Uint8Array(5000)), file],
      [serve(body, 404), file],
    ] as const) {
      const dir = tmp();
      await expect(downloadVerified(fetchFn, f, dir)).rejects.toThrow();
      expect(fs.existsSync(path.join(dir, name))).toBe(false);
    }
  });

  it('recusa URL fora do site antes de baixar', async () => {
    let called = false;
    const spy = async () => { called = true; return new Response(Buffer.from(body)); };
    await expect(downloadVerified(spy, { ...file, url: 'https://evil.example/x.exe' }, tmp())).rejects.toThrow();
    expect(called).toBe(false);
  });
});
