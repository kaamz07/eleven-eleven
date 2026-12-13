// Builds the library (one ESM file, one plain script file, type definitions)
// and the static demo site. Prints the gzipped size.
import { build, context } from 'esbuild';
import { gzipSync } from 'node:zlib';
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';

const serve = process.argv.includes('--serve');
const BUDGET = 30 * 1024;
rmSync('dist', { recursive: true, force: true });
rmSync('site', { recursive: true, force: true });

const lib = { entryPoints: ['src/index.ts'], bundle: true, minify: true, target: 'es2020', legalComments: 'none' };
await build({ ...lib, format: 'esm', outfile: 'dist/eleven-eleven.esm.js' });
await build({ ...lib, format: 'iife', globalName: 'ElevenEleven', outfile: 'dist/eleven-eleven.js' });
if (!serve) execSync('npx tsc -p tsconfig.types.json', { stdio: 'inherit' });

for (const f of ['eleven-eleven.esm.js', 'eleven-eleven.js']) {
  const raw = readFileSync(`dist/${f}`);
  const gz = gzipSync(raw, { level: 9 }).length;
  console.log(`${f.padEnd(22)} ${(raw.length / 1024).toFixed(1)} KB raw, ${(gz / 1024).toFixed(1)} KB gzipped (budget 30 KB)`);
  if (gz > BUDGET) { console.error('Over the 30 KB budget'); process.exit(1); }
}

// Static site: the demo page, the examples, and the built library.
mkdirSync('site', { recursive: true });
cpSync('demo', 'site', { recursive: true, filter: (p) => !p.endsWith('.ts') });
cpSync('dist', 'site/dist', { recursive: true });
const entries = ['demo/main.ts'];
if (existsSync('examples')) {
  cpSync('examples', 'site/examples', { recursive: true, filter: (p) => !p.endsWith('.ts') });
  for (const f of readdirSync('examples')) if (f.endsWith('.ts')) entries.push(`examples/${f}`);
}
const siteOpts = {
  entryPoints: entries.filter((e) => existsSync(e)), bundle: true, format: 'esm', target: 'es2020',
  outdir: 'site', outbase: '.', minify: !serve, sourcemap: serve,
  entryNames: '[dir]/[name]',
};
if (serve) {
  const ctx = await context(siteOpts);
  await ctx.watch();
  const s = await ctx.serve({ servedir: 'site', port: 5173 });
  console.log(`Demo on http://localhost:${s.port}/demo/`);
} else {
  await build(siteOpts);
  console.log('Site written to site/ (demo at site/demo/main.js, page at site/index.html)');
}
