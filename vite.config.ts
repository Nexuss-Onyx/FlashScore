import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'cricify-ssrf-browser-shim',
        enforce: 'pre',
        resolveId(source: string, importer?: string) {
          if (
            source === './ssrf.ts' &&
            importer &&
            importer.replace(/\\/g, '/').includes('/src/lib/cricify/')
          ) {
            return path.resolve(__dirname, 'src/lib/cricify/ssrf.browser.ts');
          }
          return null;
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
      {
        name: 'precompress-dist-gzip',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(__dirname, 'dist');
          const walk = (dir: string) => {
            if (!fs.existsSync(dir)) return;
            for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
              const full = path.join(dir, entry.name);
              if (entry.isDirectory()) {
                walk(full);
              } else if (/\.(js|mjs|css|html|svg)$/i.test(entry.name)) {
                const raw = fs.readFileSync(full);
                if (raw.byteLength < 1024) continue;
                const gz = zlib.gzipSync(raw, {level: 9});
                if (gz.byteLength < raw.byteLength) {
                  fs.writeFileSync(`${full}.gz`, gz);
                }
              }
            }
          };
          walk(distDir);
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      // Chrome 67+ supports BigInt (needed by @noble/ciphers/hashes) while transpiling
      // newer ES2021+ syntax so older Android WebViews parse cleanly.
      target: ['es2020', 'chrome67'],
      cssTarget: 'chrome67',
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
