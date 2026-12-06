import { verify } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { LICENSE_PUBLIC_KEY } from './license-public-key';

export function verifyLicenseKey(key: unknown, publicKey = LICENSE_PUBLIC_KEY): boolean {
  if (typeof key !== 'string' || key.length > 160) return false;
  const match = /^(LLPRO-[A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{86})$/.exec(key.trim());
  if (!match) return false;
  const signature = Buffer.from(match[2], 'base64url');
  return signature.toString('base64url') === match[2] && verify(null, Buffer.from(match[1]), publicKey, signature);
}

export function createLicenseStore(filename: string, publicKey = LICENSE_PUBLIC_KEY) {
  let pro = false;
  try { pro = verifyLicenseKey(readFileSync(filename, 'utf8'), publicKey); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  return {
    isPro: () => pro,
    requirePro() { if (!pro) throw new Error('此功能需要激活 Life Logger Pro'); },
    activate(key: string) {
      if (!verifyLicenseKey(key, publicKey)) throw new Error('激活码无效，请粘贴完整的 LLPRO 激活码。');
      writeFileSync(filename + '.tmp', key.trim(), { mode: 0o600 });
      renameSync(filename + '.tmp', filename);
      pro = true;
      return true;
    }
  };
}
