const esbuild = require('esbuild');
const path = require('node:path');
const options = {
  entryPoints: [
    ...['main.ts', 'preload.ts', 'background-worker.ts', 'screen-ocr.ps1', 'foreground-events.ps1'].map(name => path.resolve(__dirname, '../electron', name)),
    ...['icon', 'tray'].map(name => ({ in: path.resolve(__dirname, '../build', name + '.png'), out: name }))
  ],
  outbase: path.resolve(__dirname, '../electron'),
  loader: { '.ps1': 'copy', '.png': 'copy' },
  outdir: path.resolve(__dirname, '../dist-electron'),
  outExtension: { '.js': '.cjs' },
  bundle: true, platform: 'node', format: 'cjs', target: 'node22',
  tsconfig: path.resolve(__dirname, '../../../tsconfig.base.json'),
  external: ['electron', 'better-sqlite3', '@kutalia/whisper-node-addon'],
  sourcemap: true, logLevel: 'info'
};
(async () => {
  if (process.argv.includes('--watch')) { const context = await esbuild.context(options); await context.watch(); }
  else await esbuild.build(options);
})().catch(error => { console.error(error); process.exitCode = 1; });
