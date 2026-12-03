import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { openskyProxy } from './server/openskyProxy.ts';

export default defineConfig(({ mode }) => {
  // '' prefix → also load non-VITE_ vars (the OAuth secret), which stay server-side.
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env } as Record<string, string>;
  return {
    plugins: [react(), openskyProxy(env)],
    build: {
      target: 'es2022',
      // The 3D view (MapLibre + deck.gl, ~500 KB gzipped) is one lazy chunk, loaded only
      // when 3D is switched on; the 2D app stays small.
      chunkSizeWarningLimit: 2000,
      rollupOptions: {
        output: {
          // Leaflet changes rarely; keep it in its own long-cacheable chunk.
          manualChunks: (id) => (id.includes('node_modules/leaflet') ? 'leaflet' : undefined),
        },
      },
    },
  };
});
