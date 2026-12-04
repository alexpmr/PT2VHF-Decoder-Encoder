/// <reference types="vitest/config" />
// Relatório de acurácia (`npm run bench`): separado de `npm test`, que continua rápido.
import { defineConfig } from 'vite';

export default defineConfig({
  test: {
    include: ['bench/**/*.test.ts'],
    environment: 'node',
  },
});
