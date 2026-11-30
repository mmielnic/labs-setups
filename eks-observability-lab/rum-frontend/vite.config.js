import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    // Same-origin /api calls: the RUM SDK adds traceparent without any CORS setup.
    proxy: { '/api': 'http://localhost:3001' },
  },
  // Source maps let Coralogix RUM show real file/line numbers once uploaded (cx rum).
  build: { sourcemap: true },
});
