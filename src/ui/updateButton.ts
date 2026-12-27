/**
 * Botão de versão e opções de atualização do app instalado (OTA no padrão do PT2VHF SAT Tool).
 * Só existe quando o processo principal expõe a ponte `pt2vhfUpdate` (desktop/preload.cjs); na
 * versão web o botão segue oculto. Clicar no botão é a autorização: baixa e instala.
 */
interface UpdateState {
  state: 'idle' | 'dev' | 'checking' | 'latest' | 'available' | 'downloading' | 'failed';
  current: string;
  version: string;
  percent: number;
}
interface UpdateBridge {
  get(): Promise<{ state: UpdateState; settings: { auto: boolean; intervalMin: number } } | null>;
  onState(listener: (state: UpdateState) => void): void;
  action(): void;
  setSettings(patch: { auto?: boolean; intervalMin?: number }): void;
  setBusy(busy: boolean): void;
}
declare global {
  interface Window {
    pt2vhfUpdate?: UpdateBridge;
  }
}

const BUSY_POLL_MS = 5000;

/** Texto e classe do botão para cada situação. */
export function describeUpdate(s: UpdateState): { text: string; kind: 'plain' | 'ok' | 'new' | 'fail'; clickable: boolean } {
  switch (s.state) {
    case 'checking':
      return { text: 'Verificando…', kind: 'plain', clickable: false };
    case 'latest':
      return { text: `v${s.current} · Última versão`, kind: 'ok', clickable: true };
    case 'available':
      return { text: `Nova versão ${s.version} · instalar`, kind: 'new', clickable: true };
    case 'downloading':
      return { text: `Atualizando para ${s.version}… ${s.percent}%`, kind: 'new', clickable: false };
    case 'failed':
      return { text: 'Atualização automática falhou · clique para tentar', kind: 'fail', clickable: true };
    case 'dev':
      return { text: `v${s.current} · desenvolvimento`, kind: 'plain', clickable: false };
    default:
      return { text: `v${s.current}`, kind: 'plain', clickable: true };
  }
}

/** `isBusy` diz se há operação em andamento (decodificando um sinal, diálogo aberto). */
export function initUpdateButton(isBusy: () => boolean): void {
  const bridge = window.pt2vhfUpdate;
  const button = document.getElementById('btn-version') as HTMLButtonElement | null;
  if (!bridge || !button) return;
  const panel = document.getElementById('update-settings');
  const auto = document.getElementById('update-auto') as HTMLInputElement | null;
  const interval = document.getElementById('update-interval') as HTMLSelectElement | null;

  const render = (s: UpdateState) => {
    const d = describeUpdate(s);
    button.textContent = d.text;
    button.dataset.kind = d.kind;
    button.disabled = !d.clickable;
    button.hidden = false;
  };

  button.addEventListener('click', () => bridge.action());
  bridge.onState(render);
  void bridge.get().then((initial) => {
    if (!initial) return;
    render(initial.state);
    if (panel && auto && interval) {
      auto.checked = initial.settings.auto;
      interval.value = String(initial.settings.intervalMin);
      auto.addEventListener('change', () => bridge.setSettings({ auto: auto.checked }));
      interval.addEventListener('change', () => bridge.setSettings({ intervalMin: Number(interval.value) }));
      panel.hidden = false;
    }
  });

  let last: boolean | null = null;
  setInterval(() => {
    const busy = isBusy();
    if (busy !== last) bridge.setBusy((last = busy));
  }, BUSY_POLL_MS);
}
