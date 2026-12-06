const { spawn } = require('node:child_process');
const path = require('node:path');
require('esbuild').buildSync({
  entryPoints: [path.join(__dirname, 'clues-fixture.ts')], outfile: path.resolve(__dirname, '../../../.test-artifacts/clues-fixture.cjs'),
  bundle: true, platform: 'node', format: 'cjs', target: 'node22',
  tsconfig: path.resolve(__dirname, '../../../tsconfig.base.json'), external: ['better-sqlite3']
});
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
const crypto = require('node:crypto');
const issuer = crypto.generateKeyPairSync('ed25519');
const fs = require('node:fs');
const assert = require('node:assert/strict');
// Substitute an ephemeral issuer only in the isolated smoke copy of the built app.
// Production artifacts never contain an activation bypass or a valid test code.
const testPublicKey = issuer.publicKey.export({ type: 'spki', format: 'pem' }).split('\n')[1];
assert.ok(testPublicKey);
const publicSource = fs.readFileSync(path.join(__dirname, '../electron/license-public-key.ts'), 'utf8');
const releasePublicKey = JSON.parse(publicSource.slice(publicSource.indexOf('=') + 1).trim().replace(/;$/, '')).split('\n')[1];
const testRuntime = fs.mkdtempSync(path.resolve(__dirname, '../../../.test-artifacts/test-runtime-'));
for (const name of ['dist', 'dist-electron']) fs.cpSync(path.join(__dirname, '..', name), path.join(testRuntime, name), { recursive: true });
const testMain = path.join(testRuntime, 'dist-electron/main.cjs');
const bundle = fs.readFileSync(testMain, 'utf8');
assert.equal(bundle.split(releasePublicKey).length, 2);
fs.writeFileSync(testMain, bundle.replace(releasePublicKey, testPublicKey));
env.LL_SMOKE_MAIN = testMain;
const payload = 'LLPRO-' + crypto.randomBytes(16).toString('base64url');
env.LL_SMOKE_CODE = payload + '.' + crypto.sign(null, Buffer.from(payload), issuer.privateKey).toString('base64url');
const child = spawn(require('electron'), [path.join(__dirname, 'smoke-electron.cjs'), '--smoke-test'], { cwd: path.resolve(__dirname, '..'), env, stdio: 'inherit', windowsHide: true });
child.on('error', error => { console.error(error); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
