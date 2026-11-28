/**
 * Interface de plugin de redução de ruído (NR).
 *
 * Um plugin recebe blocos de áudio (qualquer tamanho, normalmente 128 amostras
 * no AudioWorklet) e devolve blocos do mesmo tamanho. Deve ser puro TS, sem
 * APIs de navegador, para rodar no AudioWorklet e nos testes em Node.
 *
 * Futuros plugins (ex.: "PT2VHF SDR Tool", algoritmos da comunidade como
 * filtros adaptativos LMS, redes neurais leves) só precisam implementar esta
 * interface e se registrar em `registry.ts`.
 */

export interface NoiseReducerConfig {
  sampleRate: number;
  /** frequência do tom CW (Hz); acompanha o AFC */
  centerHz: number;
}

export interface NoiseReducer {
  readonly id: string;
  /** atraso introduzido pelo plugin, em amostras */
  readonly latencySamples: number;
  /** recentraliza o filtro (chamado quando a sintonia/AFC muda) */
  setCenterFrequency(hz: number): void;
  /** processa `input` em `output` (mesmo tamanho; podem ser o mesmo array) */
  process(input: Float32Array, output: Float32Array): void;
  reset(): void;
}

export interface NoiseReducerFactory {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  create(config: NoiseReducerConfig): NoiseReducer;
}
