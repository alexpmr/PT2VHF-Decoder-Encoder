/**
 * OTA do app desktop pelo site, no padrão do PT2VHF SAT Tool (schema 1).
 * Funções puras e testáveis: manifesto, download conferido, linha de comando do atualizador
 * externo, pendência/resultado e regras de repetição. Quem fala com o Electron é updater.cjs.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const nodeCrypto = require('node:crypto');

const PRODUCT = 'cw';
const SITE = 'https://www.pt2vhf.com';
const MANIFEST_URL = `${SITE}/update.php?product=${PRODUCT}`;
/** Pasta do produto no site; o site reescreve para o download.php, que conta o download. */
const FOLDER = '/downloads/cw-decoder/';
/** O site usa o prefixo "PT2VHF" para contar o download como OTA. */
const USER_AGENT = 'PT2VHF-CW-updater';
const TIMEOUT_MS = 20000;
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
const MAX_SIZE = 500 * 1024 * 1024;
const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)(?:-(beta|rc)\.(\d+))?$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const FILES = Object.freeze({
  pending: 'PT2VHF-CW-update-pending.json',
  result: 'PT2VHF-CW-update-result.txt',
  helperLog: 'PT2VHF-CW-update-helper.log',
  helperOut: 'PT2VHF-CW-update-helper.out',
});
const RETRY_AFTER_FAILURE_MS = 6 * 3600 * 1000;
const PENDING_MAX_AGE_MS = 2 * 86400 * 1000;
const INTERVALS_MIN = [0, 15, 30, 60, 360]; // 0 = não consultar sozinho

function parseVersion(v) {
  const m = typeof v === 'string' ? VERSION_RE.exec(v) : null;
  if (!m) return null;
  // Pré-release: beta = 0, rc = 1, final = 2.
  const stage = m[4] === 'beta' ? 0 : m[4] === 'rc' ? 1 : 2;
  return [Number(m[1]), Number(m[2]), Number(m[3]), stage, Number(m[5] || 0)];
}

/** Comparação numérica (1.10.0 > 1.9.9), com beta < rc < final. */
function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) throw new Error(`versão inválida: ${!pa ? a : b}`);
  for (let i = 0; i < pa.length; i++) if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  return 0;
}

/** Nome exato do pacote da edição instalada (este app só tem o instalador). */
function packageName(version) {
  return `PT2VHF-CW-Setup-${version}.exe`;
}

function validFile(f, version) {
  if (!f || typeof f !== 'object' || f.name !== packageName(version)) return false;
  if (!Number.isInteger(f.size) || f.size <= 0 || f.size > MAX_SIZE) return false;
  if (typeof f.sha256 !== 'string' || !SHA_RE.test(f.sha256)) return false;
  // Comparação exata: sem query, fragmento, "%" nem outro servidor.
  return f.url === `${SITE}${FOLDER}${f.name}`;
}

/** Devolve { version, notes, page, file } se o manifesto for válido e mais novo que `current`; senão null. */
function pickUpdate(m, current) {
  if (!m || typeof m !== 'object' || m.schema !== 1 || m.source !== SITE || m.product !== PRODUCT || m.status !== 'available') return null;
  if (!parseVersion(m.version) || !Array.isArray(m.files)) return null;
  const file = m.files.find((f) => validFile(f, m.version));
  if (!file || compareVersions(m.version, current) <= 0) return null;
  return {
    version: m.version,
    notes: typeof m.notes === 'string' ? m.notes.slice(0, 2000) : '',
    page: m.page === `${SITE}/cw` ? m.page : `${SITE}/cw`,
    file: { name: file.name, url: file.url, size: file.size, sha256: file.sha256 },
  };
}

const requestInit = () => ({
  redirect: 'error', cache: 'no-store', credentials: 'omit', headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS),
});

/** Resposta veio do endereço pedido, sem redirecionamento, com HTTP 200? */
function checkResponse(res, url) {
  if (!res || res.redirected || (res.url && res.url !== url)) throw new Error('redirecionamento recusado');
  if (res.status !== 200 || !res.body) throw new Error(`HTTP ${res ? res.status : '?'}`);
}

/** Lê o manifesto do site: sem redirecionamento, até 2 MB, tempo limite de 20 s. */
async function readManifest(fetchFn) {
  const res = await fetchFn(MANIFEST_URL, requestInit());
  checkResponse(res, MANIFEST_URL);
  const declared = res.headers.get('content-length');
  if (declared !== null && !(Number(declared) <= MAX_MANIFEST_BYTES)) throw new Error('manifesto grande demais');
  const chunks = [];
  let total = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_MANIFEST_BYTES) {
      await reader.cancel();
      throw new Error('manifesto grande demais');
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/**
 * Baixa `file` para `dir` (uma pasta nova) conferindo Content-Length, tamanho e SHA-256 durante o
 * download. Em qualquer divergência apaga o arquivo e lança erro. `fetchFn` é injetado (net.fetch no app).
 */
async function downloadVerified(fetchFn, file, dir, onProgress = () => {}) {
  const version = file && typeof file.name === 'string' ? file.name.slice('PT2VHF-CW-Setup-'.length, -'.exe'.length) : '';
  if (!validFile(file, version)) throw new Error('arquivo de atualização inválido');
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, file.name);
  const res = await fetchFn(file.url, { ...requestInit(), signal: undefined });
  checkResponse(res, file.url);
  const declared = res.headers.get('content-length');
  if (declared !== null && Number(declared) !== file.size) throw new Error('Content-Length diferente do anunciado');
  const hash = nodeCrypto.createHash('sha256');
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
      onProgress(Math.floor((100 * total) / file.size));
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

/**
 * Argumentos do powershell.exe para o atualizador externo (apply-update.ps1). `-Detach`: o Node encerra
 * junto com o app os processos que ele abre diretamente, entao esta primeira chamada so relanca o
 * atualizador como processo independente e sai.
 */
function helperArgs({ script, pid, pkg, destination, executable, version }) {
  return [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-WaitPid', String(pid), '-Package', pkg,
    '-Destination', destination, '-Executable', executable, '-Mode', 'Setup', '-Version', version, '-Detach',
  ];
}

/**
 * Opções do spawn do atualizador: console oculto (windowsHide = CREATE_NO_WINDOW), entrada nula e
 * saída em arquivo. NUNCA `detached: true`: no Windows ele vira DETACHED_PROCESS, e o PowerShell sem
 * console sai antes da primeira linha ("baixou, fechou e não instalou").
 */
function helperSpawnOptions(outFd) {
  return { detached: false, windowsHide: true, stdio: ['ignore', outFd, outFd] };
}

function writePending(dir, version, now) {
  fs.writeFileSync(path.join(dir, FILES.pending), JSON.stringify({ version, at: now }));
}

/** Remove o BOM que o PowerShell 5.1 grava no começo dos arquivos UTF-8. */
const stripBom = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
const readText = (file) => {
  try {
    return stripBom(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

/**
 * Resultado da última atualização, lido uma vez (os arquivos são apagados):
 * - { kind: 'ok' | 'error' } quando o atualizador gravou o resultado;
 * - { kind: 'pending' } quando não há resultado mas há pendência de menos de 2 dias para uma versão
 *   diferente da instalada: `detail` traz as últimas 8 linhas do log do atualizador.
 */
function readOutcome(dir, current, now) {
  const pendingFile = path.join(dir, FILES.pending);
  const resultFile = path.join(dir, FILES.result);
  const result = readText(resultFile);
  let pending = null;
  try {
    pending = JSON.parse(readText(pendingFile) || 'null');
  } catch {
    pending = null;
  }
  fs.rmSync(pendingFile, { force: true });
  fs.rmSync(resultFile, { force: true });
  if (result !== null) {
    const [status = '', version = '', ...rest] = result.split(/\r?\n/);
    const detail = rest.join(' ').trim().slice(0, 1000);
    if (status.trim() === 'ok') return { kind: 'ok', version: version.trim(), detail };
    return { kind: 'error', version: version.trim(), detail: detail || 'O atualizador terminou com erro.' };
  }
  if (!pending || typeof pending.version !== 'string' || typeof pending.at !== 'number') return null;
  if (pending.version === current || now - pending.at > PENDING_MAX_AGE_MS || now < pending.at) return null;
  const log = readText(path.join(dir, FILES.helperLog)) || '';
  const tail = log.split(/\r?\n/).filter((line) => line.trim() !== '').slice(-8).join('\n');
  return { kind: 'pending', version: pending.version, detail: tail || 'O atualizador não deixou registro.' };
}

/** Configurações do atualizador com valores padrão: automática ligada, consulta a cada 15 min. */
function normalizeSettings(raw) {
  const s = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const mark = (v, key) => (v && typeof v === 'object' && typeof v.version === 'string' && typeof v[key] === 'number' ? { version: v.version, [key]: v[key] } : null);
  return {
    auto: s.auto !== false,
    intervalMin: INTERVALS_MIN.includes(s.intervalMin) ? s.intervalMin : 15,
    failed: mark(s.failed, 'at'),
    deferred: mark(s.deferred, 'until'),
  };
}

/** Pode instalar sozinho agora? Depois de uma falha, a mesma versão espera 6 h. */
function mayAutoInstall(settings, version, now) {
  const s = normalizeSettings(settings);
  if (!s.auto) return false;
  return !(s.failed && s.failed.version === version && now - s.failed.at < RETRY_AFTER_FAILURE_MS);
}

/** Com a automática desligada: pode perguntar agora? "Depois" adia a mesma versão por 24 h. */
function mayAsk(settings, version, now) {
  const s = normalizeSettings(settings);
  if (s.auto) return false;
  return !(s.deferred && s.deferred.version === version && now < s.deferred.until);
}

module.exports = {
  PRODUCT, SITE, MANIFEST_URL, USER_AGENT, TIMEOUT_MS, MAX_MANIFEST_BYTES, FILES, INTERVALS_MIN,
  compareVersions, packageName, pickUpdate, readManifest, downloadVerified, helperArgs, helperSpawnOptions,
  writePending, readOutcome, normalizeSettings, mayAutoInstall, mayAsk,
};
