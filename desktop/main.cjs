/**
 * PT2VHF CW — app desktop (Electron) para Windows.
 *
 * Empacota o mesmo app web (build em `dist-desktop/`) e o serve pelo esquema
 * seguro `app://local/`, necessário para AudioWorklet e getUserMedia.
 * Segurança: sem Node no renderer, sandbox ligado, só a permissão de áudio é
 * concedida, e a navegação para fora do app abre no navegador padrão (só https).
 */
'use strict';
const { app, BrowserWindow, Menu, protocol, session, shell, net } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { ORIGIN, resolveInRoot, isAppUrl } = require('./paths.cjs');
const { checkForUpdates } = require('./updater.cjs');

const ROOT = path.join(__dirname, '..', 'dist-desktop');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

function openExternalHttps(url) {
  if (url.startsWith('https://')) shell.openExternal(url);
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0b1320',
    title: 'PT2VHF Morse Decode & Sender',
    icon: path.join(ROOT, 'icon-512.png'),
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalHttps(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (isAppUrl(url)) return;
    e.preventDefault();
    openExternalHttps(url);
  });

  win.loadURL(`${ORIGIN}/index.html`);

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'fileMenu', label: 'Arquivo' },
      { role: 'editMenu', label: 'Editar' },
      { role: 'viewMenu', label: 'Exibir' },
      { role: 'windowMenu', label: 'Janela' },
      {
        label: 'Ajuda',
        submenu: [
          { label: 'Verificar atualizações…', click: () => checkForUpdates(win, true) },
          { label: 'Página do projeto (www.pt2vhf.com/cw)', click: () => openExternalHttps('https://www.pt2vhf.com/cw') },
        ],
      },
    ]),
  );

  // OTA: checagem automática só no app instalado, alguns segundos depois de abrir.
  if (app.isPackaged) win.webContents.once('did-finish-load', () => setTimeout(() => checkForUpdates(win), 8000));
}

app.whenReady().then(() => {
  protocol.handle('app', (req) => {
    const { host, pathname } = new URL(req.url);
    const file = host === 'local' ? resolveInRoot(ROOT, pathname) : null;
    if (!file) return new Response('Não encontrado', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });

  // Só o próprio app pode pedir áudio (microfone/placa de som). Todo o resto é negado.
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const origin = details.requestingUrl || wc.getURL();
    const audioOnly = !details.mediaTypes || details.mediaTypes.every((t) => t === 'audio');
    callback(permission === 'media' && audioOnly && isAppUrl(origin));
  });
  ses.setPermissionCheckHandler((_wc, permission, origin) => permission === 'media' && isAppUrl(origin));

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
