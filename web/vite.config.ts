import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Change REPO to your GitHub repository name.
// Use '/' instead if the repo is named <username>.github.io or you use a custom domain.
const REPO = 'Hydropower_WaterHammer_Simulation';

export default defineConfig({
  base: `/${REPO}/`,
  plugins: [react()],
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
  },
});