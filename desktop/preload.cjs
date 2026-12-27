/**
 * Preload do app desktop: expõe à página só a ponte do atualizador.
 * A página continua sem Node (sandbox e contextIsolation ligados): ela só consegue chamar estas
 * funções, e nenhuma aceita endereço, caminho ou comando.
 */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pt2vhfUpdate', {
  /** Situação atual e configurações: { state, settings }. */
  get: () => ipcRenderer.invoke('pt2vhf-update:get'),
  /** Avisa a cada mudança de situação do atualizador. */
  onState: (listener) => {
    ipcRenderer.on('pt2vhf-update:state', (_event, state) => listener(state));
  },
  /** Clique no botão de versão. */
  action: () => ipcRenderer.send('pt2vhf-update:action'),
  setSettings: (patch) => ipcRenderer.send('pt2vhf-update:settings', patch),
  /** Operação em andamento (decodificando, tocando): adia a instalação automática. */
  setBusy: (busy) => ipcRenderer.send('pt2vhf-update:busy', busy === true),
});
