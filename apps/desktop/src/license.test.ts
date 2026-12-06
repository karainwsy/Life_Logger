import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { createLicenseStore, verifyLicenseKey } from '../electron/license';

const pair = generateKeyPairSync('ed25519');
const issuer = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const payload = 'LLPRO-' + randomBytes(16).toString('base64url');
const key = payload + '.' + sign(null, Buffer.from(payload), pair.privateKey).toString('base64url');
it('accepts a complete offline signature from its issuer only', () => {
  expect(verifyLicenseKey(' ' + key + '\r\n', issuer)).toBe(true);
  expect(verifyLicenseKey(key)).toBe(false);
});
it('rejects an empty, altered, or noncanonical code', () => {
  for (const bad of ['', null, true, 'LLPRO-', key.slice(0, -1), key + '=',
    key.slice(0, 6) + (key[6] === 'A' ? 'B' : 'A') + key.slice(7),
    payload + '.' + (key[29] === 'A' ? 'B' : 'A') + key.slice(30)]) {
    expect(verifyLicenseKey(bad, issuer)).toBe(false);
  }
});
it('persists a verified code, revalidates on restart and rejects an edited state', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'life-logger-license-'));
  const file = path.join(dir, 'license.txt');
  try {
    const store = createLicenseStore(file, issuer);
    expect(() => store.requirePro()).toThrow();
    store.activate(key);
    expect(() => store.activate('invalid')).toThrow();
    expect(readFileSync(file, 'utf8')).toBe(key);
    expect(createLicenseStore(file, issuer).isPro()).toBe(true);
    writeFileSync(file, '{"pro":true}');
    expect(createLicenseStore(file, issuer).isPro()).toBe(false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
it('exports distinct pasteable codes, keeps dry runs isolated and never replaces a published issuer', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'life-logger-issuer-'));
  const cli = path.join(dir, 'scripts/generate-license-keys.mjs');
  const publicFile = path.join(dir, 'apps/desktop/electron/license-public-key.ts');
  const exports = path.join(dir, 'license-exports');
  const run = (...args: string[]) => execFileSync(process.execPath, [cli, ...args], { stdio: 'pipe' });
  try {
    mkdirSync(path.dirname(cli)); mkdirSync(path.dirname(publicFile), { recursive: true });
    copyFileSync(new URL('../../../scripts/generate-license-keys.mjs', import.meta.url), cli);
    run('--count', '5', '--dry-run');
    expect(existsSync(publicFile) || existsSync(exports) || existsSync(path.join(dir, 'secrets'))).toBe(false);
    run('--count', '5');
    const source = readFileSync(publicFile, 'utf8');
    const pub = JSON.parse(source.slice(source.indexOf('=') + 1).trim().replace(/;$/, ''));
    const codes = readFileSync(path.join(exports, readdirSync(exports)[0]), 'utf8').trim().split(/\r?\n/);
    expect(new Set(codes).size).toBe(5); expect(codes.every(code => verifyLicenseKey(code, pub))).toBe(true);
    unlinkSync(path.join(dir, 'secrets/license-private.pem'));
    expect(() => run('--count', '1')).toThrow();
    expect(readFileSync(publicFile, 'utf8')).toBe(source);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
