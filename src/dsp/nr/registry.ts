import { bandpassSpectralFactory } from './bandpassSpectral';
import type { NoiseReducer, NoiseReducerConfig, NoiseReducerFactory } from './NoiseReducer';
import { passthroughFactory } from './passthrough';

const factories = new Map<string, NoiseReducerFactory>();

/** Registra um plugin de NR. Ids repetidos são rejeitados. */
export function registerNoiseReducer(factory: NoiseReducerFactory): void {
  if (factories.has(factory.id)) throw new Error(`Plugin de NR já registrado: ${factory.id}`);
  factories.set(factory.id, factory);
}

export function listNoiseReducers(): { id: string; name: string; description: string }[] {
  return [...factories.values()].map(({ id, name, description }) => ({ id, name, description }));
}

export function createNoiseReducer(id: string, config: NoiseReducerConfig): NoiseReducer {
  const f = factories.get(id);
  if (!f) throw new Error(`Plugin de NR desconhecido: ${id}`);
  return f.create(config);
}

registerNoiseReducer(passthroughFactory);
registerNoiseReducer(bandpassSpectralFactory);
