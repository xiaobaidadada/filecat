import * as path from 'node:path';
import { createRequire } from 'node:module';

const repo_dir = path.resolve(__dirname, '../../../..');
const site_dir = path.join(repo_dir, 'office-kit/docx/site');
const docx_dir = path.join(repo_dir, 'office-kit/docx');
const require_site = createRequire(path.join(site_dir, 'package.json'));
const { svelte } = require_site('@sveltejs/vite-plugin-svelte');
const out_dir = path.join(repo_dir, 'src/web/project/component/file/component/office/docx-editor-dist');

export default ({
  root: site_dir,
  plugins: [svelte({ configFile: false, preprocess: [] })],
  resolve: {
    alias: {
      $lib: path.join(site_dir, 'src/lib'),
      '@office-kit/docx': path.join(docx_dir, 'dist/index.mjs'),
      '@office-kit/docx-editor': path.join(docx_dir, 'packages/editor/dist/index.mjs'),
      '@office-kit/docx-preview': path.join(docx_dir, 'packages/preview/dist/index.mjs'),
      '$app/paths': path.join(__dirname, 'standalone-app-paths.ts'),
      '$app/state': path.join(__dirname, 'standalone-app-state.ts'),
    },
  },
  build: {
    outDir: out_dir,
    emptyOutDir: true,
    lib: {
      entry: path.resolve(__dirname, 'standalone.ts'),
      formats: ['es'],
      fileName: () => 'docx-editor.js',
      cssFileName: 'word-kit-site',
    },
    rollupOptions: { external: [] },
  },
});
