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
const updater = require('./updater.cjs');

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
    webPreferences: {
      contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
      preload: path.join(__dirname, 'preload.cjs'), // só a ponte do atualizador
    },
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
          { label: 'Verificar atualizações…', click: () => updater.checkNow() },
          { label: 'Página do projeto (www.pt2vhf.com/cw)', click: () => openExternalHttps('https://www.pt2vhf.com/cw') },
        ],
      },
    ]),
  );

  // OTA: consulta 12 s depois de abrir e a cada 15 min; resultado da última atualização em 2,5 s.
  win.webContents.once('did-finish-load', () => updater.start(win));
  return win;
}

// Instância única por usuário: abrir de novo traz a janela aberta para a frente e sai.
// O instalador e o atualizador contam com isso para não haver duas cópias segurando os arquivos.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
app.on('second-instance', () => {
  const [win] = BrowserWindow.getAllWindows();
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

app.whenReady().then(() => {
  if (!gotLock) return;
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

  updater.registerIpc(isAppUrl);
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
