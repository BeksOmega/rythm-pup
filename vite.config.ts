import { defineConfig } from 'vite';

function normalizeBasePath(rawBase?: string): string {
  if (!rawBase || rawBase.trim() === '') {
    return '/';
  }
  let base = rawBase.trim();
  if (!base.startsWith('/')) {
    base = `/${base}`;
  }
  if (!base.endsWith('/')) {
    base = `${base}/`;
  }
  return base;
}

export default defineConfig({
  base: normalizeBasePath(process.env.VITE_BASE_PATH),
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
