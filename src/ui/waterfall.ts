/** Waterfall em canvas: uma linha por quadro de espectro, clique para sintonizar. */
import { averageFrames, findPeak } from '../dsp/afc';
import { USEFUL_MAX_HZ, USEFUL_MIN_HZ } from '../dsp/cwDecoder';
import { buildPalette, clampTone, dbToLevel, hzToX, xToHz, type FreqView } from './waterfallMath';

const PALETTE = buildPalette();

export class Waterfall {
  minHz = 200;
  maxHz = 1400;
  /** piso em dB (abaixo disso fica preto) */
  level = -100;
  /** faixa em dB coberta pela paleta */
  contrast = 60;
  /** ajusta o nível sozinho a partir do piso de ruído (mediana do espectro) */
  autoLevel = true;
  onTune: (hz: number) => void = () => {};
  onAutoLevel: (level: number) => void = () => {};

  private readonly wctx: CanvasRenderingContext2D;
  private readonly octx: CanvasRenderingContext2D;
  private readonly sctx: CanvasRenderingContext2D;
  private recent: Float32Array[] = [];
  private smoothFloor = NaN;
  private binHz = 1;
  private tunedHz = 700;
  private toneHz = 700;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly overlay: HTMLCanvasElement,
    private readonly scale: HTMLCanvasElement,
  ) {
    this.wctx = canvas.getContext('2d', { willReadFrequently: false })!;
    this.octx = overlay.getContext('2d')!;
    this.sctx = scale.getContext('2d')!;
    new ResizeObserver(() => this.resize()).observe(canvas);
    overlay.addEventListener('click', (e) => this.handleClick(e.offsetX));
    this.resize();
  }

  private view(width: number): FreqView {
    return { minHz: this.minHz, maxHz: this.maxHz, width };
  }

  private resize(): void {
    const w = Math.max(1, Math.round(this.canvas.clientWidth));
    const h = Math.max(1, Math.round(this.canvas.clientHeight));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.overlay.width = w;
      this.overlay.height = h;
      this.wctx.fillStyle = '#000';
      this.wctx.fillRect(0, 0, w, h);
    }
    const dpr = window.devicePixelRatio || 1;
    this.scale.width = Math.round(this.scale.clientWidth * dpr);
    this.scale.height = Math.round(this.scale.clientHeight * dpr);
    this.drawScale();
    this.drawOverlay();
  }

  pushRow(db: Float32Array, binHz: number): void {
    this.binHz = binHz;
    this.recent.push(db);
    if (this.recent.length > 8) this.recent.shift();
    if (this.autoLevel) {
      const sorted = Array.from(db).sort((p, q) => p - q);
      const floor = (sorted[Math.floor(sorted.length / 2)] ?? -120) - 6;
      this.level = Number.isFinite(this.smoothFloor) ? this.smoothFloor + 0.05 * (floor - this.smoothFloor) : floor;
      this.smoothFloor = this.level;
      this.onAutoLevel(this.level);
    }
    const { width: w, height: h } = this.canvas;
    this.wctx.drawImage(this.canvas, 0, 0, w, h - 1, 0, 1, w, h - 1);
    const row = this.wctx.createImageData(w, 1);
    const px = new Uint32Array(row.data.buffer);
    const v = this.view(w);
    for (let x = 0; x < w; x++) {
      const pos = xToHz(x + 0.5, v) / binHz;
      const i = Math.floor(pos);
      const f = pos - i;
      const a = db[i] ?? -200;
      const b = db[i + 1] ?? a;
      px[x] = PALETTE[dbToLevel(a + (b - a) * f, this.level, this.contrast)] as number;
    }
    this.wctx.putImageData(row, 0, 0);
  }

  setMarkers(tunedHz: number, toneHz: number): void {
    if (Math.abs(tunedHz - this.tunedHz) < 0.2 && Math.abs(toneHz - this.toneHz) < 0.2) return;
    this.tunedHz = tunedHz;
    this.toneHz = toneHz;
    this.drawOverlay();
  }

  /** Clique: procura o pico (AFC grosso) a ±40 Hz do clique e sintoniza nele. */
  private handleClick(x: number): void {
    let hz = xToHz(x, this.view(this.overlay.width));
    const avg = averageFrames(this.recent);
    if (avg) {
      const peak = findPeak(avg, this.binHz, hz, 40);
      const sorted = Array.from(avg).sort((p, q) => p - q);
      const median = sorted[Math.floor(sorted.length / 2)] ?? -200;
      if (peak && peak.db > median + 10) hz = peak.frequencyHz;
    }
    this.onTune(clampTone(hz));
  }

  private drawOverlay(): void {
    const c = this.octx;
    const { width: w, height: h } = this.overlay;
    const v = this.view(w);
    c.clearRect(0, 0, w, h);
    // fora da faixa útil
    c.fillStyle = 'rgba(0,0,0,0.45)';
    c.fillRect(0, 0, hzToX(USEFUL_MIN_HZ, v), h);
    const xr = hzToX(USEFUL_MAX_HZ, v);
    c.fillRect(xr, 0, w - xr, h);
    // banda do detector (~200 Hz) em torno do tom
    const x0 = hzToX(this.toneHz - 100, v);
    const x1 = hzToX(this.toneHz + 100, v);
    c.fillStyle = 'rgba(255,176,32,0.10)';
    c.fillRect(x0, 0, x1 - x0, h);
    // sintonia do operador
    c.strokeStyle = 'rgba(255,255,255,0.7)';
    c.setLineDash([4, 4]);
    c.beginPath();
    const xt = Math.round(hzToX(this.tunedHz, v)) + 0.5;
    c.moveTo(xt, 0);
    c.lineTo(xt, h);
    c.stroke();
    // tom acompanhado pelo AFC
    c.setLineDash([]);
    c.strokeStyle = '#ffb020';
    c.lineWidth = 2;
    c.beginPath();
    const xa = hzToX(this.toneHz, v);
    c.moveTo(xa, 0);
    c.lineTo(xa, h);
    c.stroke();
    c.lineWidth = 1;
  }

  private drawScale(): void {
    const c = this.sctx;
    const { width: w, height: h } = this.scale;
    const dpr = window.devicePixelRatio || 1;
    const v = this.view(w);
    c.clearRect(0, 0, w, h);
    c.fillStyle = getComputedStyle(this.scale).color || '#9aa';
    c.strokeStyle = c.fillStyle;
    c.font = `${11 * dpr}px ui-monospace, monospace`;
    c.textAlign = 'center';
    c.textBaseline = 'top';
    for (let hz = Math.ceil(this.minHz / 100) * 100; hz <= this.maxHz; hz += 100) {
      const x = Math.round(hzToX(hz, v)) + 0.5;
      const major = hz % 500 === 0;
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, (major ? 8 : 4) * dpr);
      c.stroke();
      const label = String(hz);
      const half = (c.measureText(label).width / 2) | 0;
      if ((hz % 200 === 0 || major) && x - half >= 0 && x + half <= w) c.fillText(label, x, 9 * dpr);
    }
  }
}
