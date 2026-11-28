import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { resolveInRoot, isAppUrl } = require('../desktop/paths.cjs') as {
  resolveInRoot: (root: string, p: string) => string | null;
  isAppUrl: (u: unknown) => boolean;
};

const root = path.resolve('dist-desktop');

describe('desktop: resolveInRoot', () => {
  it('serve arquivos dentro da pasta do app', () => {
    expect(resolveInRoot(root, '/index.html')).toBe(path.join(root, 'index.html'));
    expect(resolveInRoot(root, '/assets/app.js')).toBe(path.join(root, 'assets', 'app.js'));
    expect(resolveInRoot(root, '/')).toBe(path.join(root, 'index.html'));
  });

  it('bloqueia saída da pasta (path traversal)', () => {
    for (const p of ['/../package.json', '/..%2f..%2fwindows/win.ini', '/%2e%2e/%2e%2e/x', '/..\\..\\x', '/assets/../../x']) {
      expect(resolveInRoot(root, p), p).toBeNull();
    }
  });

  it('rejeita caminhos absolutos de outra unidade, NUL e escape inválido', () => {
    expect(resolveInRoot(root, '/C:/Windows/win.ini')).toBeNull();
    expect(resolveInRoot(root, '/index.html%00.png')).toBeNull();
    expect(resolveInRoot(root, '/%E0%A4%A')).toBeNull();
  });
});

describe('desktop: isAppUrl', () => {
  it('aceita só a origem do app', () => {
    expect(isAppUrl('app://local/index.html')).toBe(true);
    expect(isAppUrl('app://local')).toBe(true);
    expect(isAppUrl('app://local.evil.com/')).toBe(false);
    expect(isAppUrl('https://www.pt2vhf.com/cw')).toBe(false);
    expect(isAppUrl(undefined)).toBe(false);
  });
});
