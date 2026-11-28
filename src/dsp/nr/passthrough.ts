import type { NoiseReducer, NoiseReducerFactory } from './NoiseReducer';

/** Sem redução de ruído: copia a entrada. */
export const passthroughFactory: NoiseReducerFactory = {
  id: 'none',
  name: 'Desligado',
  description: 'Sem redução de ruído.',
  create(): NoiseReducer {
    return {
      id: 'none',
      latencySamples: 0,
      setCenterFrequency() {},
      process(input, output) {
        if (input !== output) output.set(input);
      },
      reset() {},
    };
  },
};
