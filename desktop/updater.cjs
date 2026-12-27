/**
 * Atualização automática (OTA) pelo site www.pt2vhf.com, no padrão do PT2VHF SAT Tool.
 *
 * - consulta 12 s depois de abrir e depois a cada 15 min (configurável);
 * - botão de versão na tela: "Verificando…", "Última versão", "Nova versão X · instalar",
 *   "Atualizando para X… NN%", "Atualização automática falhou · clique para tentar";
 * - automática ligada por padrão; operação em andamento adia (nova tentativa a cada 60 s);
 * - falha não repete em laço: a mesma versão só é tentada sozinha de novo depois de 6 h;
 * - download conferido (tamanho e SHA-256) e aplicado pelo atualizador externo apply-update.ps1.
 *
 * Qualquer falha daqui é só registrada: o app nunca deixa de funcionar por causa do site.
 */
'use strict';
const { app, dialog, ipcMain, net, shell } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const ota = require('./ota.cjs');

const FIRST_CHECK_MS = 12000;
const BUSY_RETRY_MS = 60000;
const FORCE_EXIT_MS = 8000;
const RESULT_DELAY_MS = 2500;
const DETACH_TIMEOUT_MS = 30000;
const DEFER_MS = 24 * 3600 * 1000;
const PAGE = `${ota.SITE}/cw`;

let win = null;
let state = { state: 'idle', current: '', version: '', percent: 0 };
let update = null; // atualização encontrada na última consulta
let working = false; // consulta ou instalação em andamento
let rendererBusy = false;
let timer = null;
let settings = ota.normalizeSettings(null);

const settingsFile = () => path.join(app.getPath('userData'), 'update-settings.json');
const fetchFn = (url, init) => net.fetch(url, init);
const log = (text) => console.warn('[ota]', text);

function loadSettings() {
  try {
    settings = ota.normalizeSettings(JSON.parse(fs.readFileSync(settingsFile(), 'utf8')));
  } catch {
    settings = ota.normalizeSettings(null);
  }
}

function saveSettings(patch) {
  settings = ota.normalizeSettings({ ...settings, ...patch });
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 1));
  } catch (e) {
    log(`configurações não gravadas (${e.code || e.name})`);
  }
}

function setState(patch) {
  state = { ...state, ...patch, current: app.getVersion() };
  if (win && !win.isDestroyed()) win.webContents.send('pt2vhf-update:state', state);
}

function schedule(ms) {
  clearTimeout(timer);
  if (ms > 0) timer = setTimeout(() => void check(false), ms);
}

const nextInterval = () => settings.intervalMin * 60000;

/** Operação que não pode ser interrompida: decodificando um sinal, tocando o sidetone ou diálogo aberto. */
const operationBusy = () => rendererBusy;

/** Consulta o site. `manual` = pedido pelo usuário (menu ou botão): informa também erros. */
async function check(manual) {
  if (!app.isPackaged) return setState({ state: 'dev' }); // build de desenvolvimento nunca se atualiza
  if (working) return;
  working = true;
  setState({ state: 'checking' });
  try {
    update = ota.pickUpdate(await ota.readManifest(fetchFn), app.getVersion());
  } catch (e) {
    working = false;
    update = null;
    log(`consulta falhou (${e.message})`);
    setState({ state: 'latest' });
    if (manual) dialog.showMessageBox(win, { type: 'warning', message: 'Não foi possível consultar o site.', detail: String(e.message) });
    return schedule(nextInterval());
  }
  working = false;
  schedule(nextInterval());
  if (!update) return setState({ state: 'latest', version: '' });
  setState({ state: 'available', version: update.version });
  if (process.platform !== 'win32') return; // Linux/macOS: o botão só abre a página de download
  const now = Date.now();
  if (ota.mayAutoInstall(settings, update.version, now)) return void autoInstall();
  if (ota.mayAsk(settings, update.version, now)) {
    const { response } = await dialog.showMessageBox(win, {
      type: 'info', title: 'Atualização disponível', buttons: ['Atualizar agora', 'Depois'], defaultId: 0, cancelId: 1,
      message: `PT2VHF CW ${update.version} disponível (você tem ${app.getVersion()}).`, detail: update.notes,
    });
    if (response === 0) return void install();
    saveSettings({ deferred: { version: update.version, until: Date.now() + DEFER_MS } });
  }
}

/** Instala sozinho, a menos que haja operação em andamento: aí adia e tenta de novo em 60 s. */
function autoInstall() {
  if (!update || working) return;
  if (operationBusy()) {
    clearTimeout(timer);
    timer = setTimeout(autoInstall, BUSY_RETRY_MS);
    return;
  }
  void install();
}

/** Baixa, confere e aplica. Clicar no botão de versão é a autorização: não há outra confirmação. */
async function install() {
  if (!update || working) return;
  if (process.platform !== 'win32') return void shell.openExternal(PAGE);
  working = true;
  const target = update;
  setState({ state: 'downloading', version: target.version, percent: 0 });
  try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'PT2VHF-CW-update-'));
    let shown = -1;
    const pkg = await ota.downloadVerified(fetchFn, target.file, dir, (percent) => {
      if (percent !== shown) setState({ percent: (shown = percent) });
    });
    applyUpdate(pkg, target.version);
  } catch (e) {
    working = false;
    log(`atualização falhou (${e.message})`);
    saveSettings({ failed: { version: target.version, at: Date.now() } });
    setState({ state: 'failed', version: target.version });
    schedule(nextInterval());
  }
}

/**
 * Abre o atualizador externo e encerra o app. O atualizador espera este processo (e os filhos dele)
 * sair, roda o instalador em silêncio e reabre o programa.
 */
function applyUpdate(pkg, version) {
  const tmp = os.tmpdir();
  const dir = path.dirname(pkg);
  const script = path.join(dir, 'apply-update.ps1');
  fs.copyFileSync(path.join(process.resourcesPath, 'apply-update.ps1'), script);
  for (const name of [ota.FILES.result, ota.FILES.helperOut]) fs.rmSync(path.join(tmp, name), { force: true });
  const out = fs.openSync(path.join(tmp, ota.FILES.helperOut), 'w');
  const args = ota.helperArgs({ script, pid: process.pid, pkg, destination: path.dirname(process.execPath), executable: process.execPath, version });
  const child = spawn('powershell.exe', args, ota.helperSpawnOptions(out));
  fs.closeSync(out);
  ota.writePending(tmp, version, Date.now());
  // O processo aberto aqui só relança o atualizador como processo independente (o Node encerraria um
  // filho direto junto com o app). O app só fecha depois que essa etapa termina.
  let quitting = false;
  const quit = () => {
    if (quitting) return;
    quitting = true;
    // Fecha a janela (solta o áudio), sai do laço de eventos e força a saída em 8 s se algo travar.
    setTimeout(() => app.exit(0), FORCE_EXIT_MS);
    for (const w of require('electron').BrowserWindow.getAllWindows()) w.destroy();
    app.quit();
  };
  child.on('exit', quit);
  child.on('error', (e) => {
    log(`atualizador não abriu (${e.message})`);
    working = false;
    setState({ state: 'failed', version });
  });
  setTimeout(quit, DETACH_TIMEOUT_MS);
}

/** Na abertura seguinte: mostra o resultado da última atualização. */
function showLastResult() {
  let outcome = null;
  try {
    outcome = ota.readOutcome(os.tmpdir(), app.getVersion(), Date.now());
  } catch {
    outcome = null;
  }
  if (!outcome || !win || win.isDestroyed()) return;
  if (outcome.kind === 'ok') {
    saveSettings({ failed: null, deferred: null });
    return void dialog.showMessageBox(win, { type: 'info', message: 'Atualização concluída', detail: `PT2VHF CW ${app.getVersion()} instalado.` });
  }
  if (outcome.version) saveSettings({ failed: { version: outcome.version, at: Date.now() } });
  const message = outcome.kind === 'error' ? 'A atualização não foi instalada' : 'A atualização não terminou';
  const detail = `${outcome.detail}\n\nVocê pode baixar a versão nova em ${PAGE}`;
  dialog.showMessageBox(win, { type: 'warning', message, detail, buttons: ['OK', 'Abrir a página'], cancelId: 0 }).then(({ response }) => {
    if (response === 1) shell.openExternal(PAGE);
  });
}

/**
 * Autoteste do CI: com PT2VHF_SELFTEST_OTA (caminho de um instalador), o próprio app instalado aplica
 * esse instalador pelo caminho do OTA. As variáveis são removidas antes, para o programa reaberto não
 * repetir, e a consulta automática é desligada nas configurações (o CI não pode baixar do site).
 */
function selfTest() {
  const pkg = process.env.PT2VHF_SELFTEST_OTA;
  if (!pkg || !app.isPackaged) return false;
  const version = process.env.PT2VHF_SELFTEST_OTA_VERSION || app.getVersion();
  const delay = Number(process.env.PT2VHF_SELFTEST_OTA_DELAY_MS) || 5000;
  for (const name of ['PT2VHF_SELFTEST_OTA', 'PT2VHF_SELFTEST_OTA_VERSION', 'PT2VHF_SELFTEST_OTA_DELAY_MS']) delete process.env[name];
  saveSettings({ intervalMin: 0 });
  setTimeout(() => {
    try {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'PT2VHF-CW-update-'));
      const copy = path.join(dir, path.basename(pkg));
      fs.copyFileSync(pkg, copy);
      applyUpdate(copy, version);
    } catch (e) {
      log(`autoteste falhou (${e.message})`);
    }
  }, delay);
  return true;
}

function start(window) {
  win = window;
  loadSettings();
  setState({ state: app.isPackaged ? 'idle' : 'dev' });
  setTimeout(showLastResult, RESULT_DELAY_MS);
  if (selfTest()) return;
  if (app.isPackaged && settings.intervalMin > 0) schedule(FIRST_CHECK_MS);
}

function registerIpc(isAppUrl) {
  const fromApp = (event) => Boolean(event && event.senderFrame && isAppUrl(event.senderFrame.url));
  ipcMain.handle('pt2vhf-update:get', (event) => (fromApp(event) ? { state, settings: { auto: settings.auto, intervalMin: settings.intervalMin } } : null));
  ipcMain.on('pt2vhf-update:busy', (event, busy) => {
    if (fromApp(event)) rendererBusy = busy === true;
  });
  ipcMain.on('pt2vhf-update:settings', (event, patch) => {
    if (!fromApp(event) || !patch || typeof patch !== 'object') return;
    const next = {};
    if (typeof patch.auto === 'boolean') next.auto = patch.auto;
    if (ota.INTERVALS_MIN.includes(patch.intervalMin)) next.intervalMin = patch.intervalMin;
    saveSettings(next);
    if (app.isPackaged) schedule(settings.intervalMin > 0 ? nextInterval() : 0);
  });
  // Clique no botão de versão: instala se há versão nova (ou a última tentativa falhou); senão consulta de novo.
  ipcMain.on('pt2vhf-update:action', (event) => {
    if (!fromApp(event)) return;
    if (update && (state.state === 'available' || state.state === 'failed')) void install();
    else void check(true);
  });
}

module.exports = { start, registerIpc, checkNow: () => check(true) };
