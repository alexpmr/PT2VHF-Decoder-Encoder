/**
 * Verificação de atualização (OTA) pelo site www.pt2vhf.com.
 * Consulta update.php, pergunta ao usuário, baixa pelo download.php conferindo
 * tamanho e SHA-256 e abre o instalador. Qualquer falha é silenciosa na checagem
 * automática: o app nunca deixa de funcionar por causa do site.
 */
'use strict';
const { app, dialog, net, shell } = require('electron');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { MANIFEST_URL, pickUpdate, downloadVerified } = require('./ota.cjs');

let busy = false;

/** O download.php conta como OTA os pedidos com agente "PT2VHF...". */
const agent = () => `PT2VHF-CW-Decoder/${app.getVersion()}`;

async function fetchManifest() {
  const res = await net.fetch(MANIFEST_URL, { cache: 'no-store', headers: { 'User-Agent': agent() }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** `manual` = pedido pelo usuário: informa também "sem atualização" e erros. */
async function checkForUpdates(win, manual = false) {
  if (busy) return;
  busy = true;
  let notify = manual;
  try {
    const update = pickUpdate(await fetchManifest(), app.getVersion());
    if (!update) {
      if (manual) await dialog.showMessageBox(win, { type: 'info', message: `Você já tem a versão mais recente (${app.getVersion()}).` });
      return;
    }
    const mb = (update.file.size / 1048576).toFixed(1);
    const { response } = await dialog.showMessageBox(win, {
      type: 'info',
      title: 'Atualização disponível',
      message: `PT2VHF CW ${update.version} disponível (você tem ${app.getVersion()}).`,
      detail: `${update.notes}\n\nDownload de ${mb} MB pelo site www.pt2vhf.com, com verificação SHA-256.`,
      buttons: ['Atualizar agora', 'Ver página', 'Depois'],
      defaultId: 0,
      cancelId: 2,
    });
    if (response === 1) shell.openExternal(update.page);
    if (response !== 0) return;
    notify = true;
    win.setProgressBar(2); // indeterminado
    const dir = path.join(app.getPath('temp'), 'pt2vhf-cw-update');
    const file = await downloadVerified((u) => net.fetch(u, { cache: 'no-store', headers: { 'User-Agent': agent() } }), update.file, dir);
    win.setProgressBar(-1);
    spawn(file, [], { detached: true, stdio: 'ignore' }).unref();
    app.quit();
  } catch (e) {
    win.setProgressBar(-1);
    if (notify) dialog.showMessageBox(win, { type: 'warning', message: 'Não foi possível verificar ou baixar a atualização.', detail: String(e && e.message ? e.message : e) });
    else console.warn('[ota]', e && e.message ? e.message : e);
  } finally {
    busy = false;
  }
}

module.exports = { checkForUpdates };
