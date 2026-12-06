import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, randomUUID, sign, verify } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const privateFile = path.join(root, 'secrets/license-private.pem');
const publicFile = path.join(root, 'apps/desktop/electron/license-public-key.ts');
const publicSource = pem => 'export const LICENSE_PUBLIC_KEY = ' + JSON.stringify(pem) + ';\n';

function main() {
  const { values } = parseArgs({ options: { count: { type: 'string' }, 'dry-run': { type: 'boolean' }, init: { type: 'boolean' } } });
  const count = Number(values.count ?? 1);
  if (!Number.isSafeInteger(count) || count < 1 || count > 100000) throw new Error('--count 必须是 1 至 100000 的整数');
  if (values.init && (values.count || values['dry-run'])) throw new Error('--init 请单独使用');
  let privateKey;
  if (values['dry-run']) {
    privateKey = generateKeyPairSync('ed25519').privateKey;
  } else {
    if (!existsSync(privateFile)) {
      if (existsSync(publicFile)) throw new Error('已有发行公钥，请恢复原私钥备份，避免使已售激活码失效。');
      privateKey = generateKeyPairSync('ed25519').privateKey;
      mkdirSync(path.dirname(privateFile), { recursive: true, mode: 0o700 });
      writeFileSync(privateFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
    } else {
      privateKey = createPrivateKey(readFileSync(privateFile));
    }
    if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('私钥类型不正确');
    const source = publicSource(createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }));
    if (!existsSync(publicFile)) writeFileSync(publicFile, source, { flag: 'wx' });
    if (readFileSync(publicFile, 'utf8').replace(/\r\n/g, '\n') !== source) throw new Error('私钥与发行公钥不匹配，已停止发码');
    if (values.init) { console.log('发行密钥对已就绪。请单独备份 secrets/license-private.pem。'); return; }
  }
  const publicKey = createPublicKey(privateKey);
  const codes = [];
  for (let i = 0; i < count; i++) {
    const payload = 'LLPRO-' + randomBytes(16).toString('base64url');
    const signature = sign(null, Buffer.from(payload), privateKey);
    if (!verify(null, Buffer.from(payload), publicKey, signature)) throw new Error('签名自检失败');
    codes.push(payload + '.' + signature.toString('base64url'));
  }
  if (values['dry-run']) { console.log(`演练通过：用临时密钥签发并验证 ${count} 个码，未写入文件。`); return; }
  const dir = path.join(root, 'license-exports');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `LLPRO-${Date.now()}-${randomUUID()}.txt`);
  writeFileSync(file, codes.join('\r\n') + '\r\n', { flag: 'wx', mode: 0o600 });
  console.log(`已导出 ${count} 个激活码：${file}`);
}
try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
