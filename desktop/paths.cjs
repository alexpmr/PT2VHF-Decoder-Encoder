'use strict';
/** Funções puras do app desktop (testadas em `tests/desktopPaths.test.ts`). */
const path = require('node:path');

const ORIGIN = 'app://local';

/** Resolve o caminho da URL dentro de `root`; devolve null se tentar sair da pasta. */
function resolveInRoot(root, urlPath) {
  let rel;
  try {
    rel = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  // Mesma regra em Windows e Linux: "\" vale como separador, e unidade ("C:") é proibida.
  rel = rel.replace(/\\/g, '/').replace(/^\/+/, '') || 'index.html';
  if (rel.includes('\0') || /^[a-zA-Z]:/.test(rel) || rel.split('/').includes('..')) return null;
  const base = path.resolve(root);
  const full = path.resolve(base, rel);
  return full.startsWith(base + path.sep) ? full : null;
}

/** A URL pertence ao próprio app? */
function isAppUrl(url) {
  return typeof url === 'string' && (url === ORIGIN || url.startsWith(ORIGIN + '/'));
}

module.exports = { ORIGIN, resolveInRoot, isAppUrl };
