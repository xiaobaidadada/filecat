import * as path from 'node:path';
import { createRequire } from 'node:module';

const repo_dir = path.resolve(__dirname, '../../../..');
const site_dir = path.join(repo_dir, 'office-kit/xlsx/site');
const editor_dir = path.join(site_dir, 'src/lib/editor');
const require_site = createRequire(path.join(site_dir, 'package.json'));
const { svelte } = require_site('@sveltejs/vite-plugin-svelte');
const out_dir = path.join(repo_dir, 'src/web/project/component/file/component/office/xlsx-editor-dist');

const pkg_alias = {
  cell: 'src/cell/index.ts',
  chart: 'src/chart/index.ts',
  chartsheet: 'src/chartsheet/index.ts',
  drawing: 'src/drawing/index.ts',
  io: 'src/io/index.ts',
  node: 'src/node.ts',
  packaging: 'src/packaging/index.ts',
  schema: 'src/schema/index.ts',
  streaming: 'src/streaming/index.ts',
  styles: 'src/styles/index.ts',
  utils: 'src/utils/index.ts',
  workbook: 'src/workbook/index.ts',
  worksheet: 'src/worksheet/index.ts',
  xml: 'src/xml/index.ts',
  zip: 'src/zip/index.ts',
};

export default ({
  root: site_dir,
  plugins: [svelte({ configFile: false, preprocess: [] })],
  resolve: {
    alias: {
      '@xlsx': editor_dir,
      ...Object.fromEntries(
        Object.entries(pkg_alias).map(([k, v]) => [`@office-kit/xlsx/${k}`, path.join(repo_dir, 'office-kit/xlsx', v)])
      ),
    },
  },
  build: {
    outDir: out_dir,
    emptyOutDir: true,
    lib: {
      entry: path.resolve(__dirname, 'standalone.ts'),
      formats: ['es'],
      fileName: () => 'xlsx-editor.js',
      cssFileName: 'xlsx-site',
    },
    rollupOptions: { external: [] },
  },
});
