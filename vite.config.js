import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

export default defineConfig({
  build: { rollupOptions: { input: 'viewer.html' } },
  plugins: [{
    name: 'viewer-entry',
    transformIndexHtml(html) {
      return html.replace('./dist/viewer.html', './viewer.html');
    },
    generateBundle() {
      const entry = readFileSync('index.html', 'utf8');
      this.emitFile({
        type: 'asset',
        fileName: 'index.html',
        source: entry.replace('./dist/viewer.html', './viewer.html'),
      });
    },
  }],
});
