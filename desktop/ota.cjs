/**
 * OTA do app desktop pelo site (padrão PT2VHF, schema 1).
 * Funções puras: validam o manifesto de update.php e decidem se há versão nova.
 */
'use strict';

const SITE = 'https://www.pt2vhf.com';
// Mesmos parâmetros do update.php oficial (windows-x64 / installer).
const MANIFEST_URL = `${SITE}/update.php?product=cw&platform=windows-x64&kind=installer`;
/** Pasta do produto no site; a URL é reescrita para o download.php, que conta o download. */
const FOLDER = '/downloads/cw-decoder/';
const MAX_SIZE = 500 * 1024 * 1024;
const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)(?:-(beta|rc)\.(\d+))?$/;
const NAME_RE = /^PT2VHF-CW-Setup-[0-9A-Za-z.-]+\.exe$/;

function parseVersion(v) {
  const m = typeof v === 'string' ? VERSION_RE.exec(v) : null;
  if (!m) return null;
  // Pré-release: beta = 0, rc = 1, final = 2.
  const stage = m[4] === 'beta' ? 0 : m[4] === 'rc' ? 1 : 2;
  return [Number(m[1]), Number(m[2]), Number(m[3]), stage, Number(m[5] || 0)];
}

function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) throw new Error(`versão inválida: ${!pa ? a : b}`);
  for (let i = 0; i < pa.length; i++) if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  return 0;
}

function validFile(f) {
  if (!f || f.platform !== 'windows-x64' || f.kind !== 'installer') return false;
  if (typeof f.name !== 'string' || !NAME_RE.test(f.name)) return false;
  if (!Number.isInteger(f.size) || f.size <= 0 || f.size > MAX_SIZE) return false;
  if (typeof f.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(f.sha256)) return false;
  let u;
  try {
    u = new URL(f.url);
  } catch {
    return false;
  }
  return u.origin === SITE && u.pathname === FOLDER + f.name && !u.search && !u.hash && !u.username;
}

/** Retorna { version, notes, page, file } se o manifesto for válido e mais novo que `current`; senão null. */
function pickUpdate(m, current) {
  if (!m || m.schema !== 1 || m.source !== SITE || m.product !== 'cw' || m.status !== 'available') return null;
  if (!parseVersion(m.version) || !Array.isArray(m.files)) return null;
  const file = m.files.find(validFile);
  if (!file || compareVersions(m.version, current) <= 0) return null;
  return {
    version: m.version,
    notes: typeof m.notes === 'string' ? m.notes.slice(0, 2000) : '',
    page: typeof m.page === 'string' && m.page.startsWith(`${SITE}/`) ? m.page : `${SITE}/cw`,
    file: { name: file.name, url: file.url, size: file.size, sha256: file.sha256 },
  };
}

/**
 * Baixa `file` para `dir` conferindo tamanho e SHA-256 durante o download.
 * Em qualquer falha apaga o arquivo parcial e lança erro. `fetchFn` é injetado (net.fetch no app).
 */
async function downloadVerified(fetchFn, file, dir) {
  const fs = require('node:fs');
  const path = require('node:path');
  const crypto = require('node:crypto');
  if (!validFile({ ...file, platform: 'windows-x64', kind: 'installer' })) throw new Error('arquivo de atualização inválido');
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, file.name);
  const res = await fetchFn(file.url);
  if (!res.ok || !res.body) throw new Error(`download falhou (HTTP ${res.status})`);
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(dest, 'w');
  let total = 0;
  try {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > file.size) throw new Error('arquivo maior que o anunciado');
      hash.update(value);
      fs.writeSync(fd, value);
    }
    if (total !== file.size) throw new Error('tamanho diferente do anunciado');
    if (hash.digest('hex') !== file.sha256) throw new Error('SHA-256 não confere');
  } catch (e) {
    fs.closeSync(fd);
    fs.rmSync(dest, { force: true });
    throw e;
  }
  fs.closeSync(fd);
  return dest;
}

module.exports = { MANIFEST_URL, compareVersions, pickUpdate, downloadVerified };
