import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ForegroundWindowInfo } from '@life-logger/domain';

const run = promisify(execFile);
let command: string | undefined;

export function watchForeground(onChange: () => void) {
  const script = readFileSync(path.join(__dirname, 'foreground-events.ps1'), 'utf8');
  const helper = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore']
  });
  const lines = createInterface({ input: helper.stdout });
  lines.on('line', line => { if (line === 'change') onChange(); });
  // Normal foreground sampling remains available if native subscriptions fail.
  helper.on('error', () => lines.close());
  return () => { lines.close(); helper.stdin.end(); helper.kill(); };
}

export function mayReadScreen(w: ForegroundWindowInfo) {
  if (!w.windowId || !/^\d+$/.test(w.windowId) || !w.processId || w.processId === process.pid) return false;
  if (/^(keepass(xc)?|1password|bitwarden|credentialuibroker|consent|logonui)(\.exe)?$/i.test(w.processName)) return false;
  return !/inprivate|incognito|private browsing|无痕|隐私浏览|密码|password|验证码|verification code/i.test(w.windowTitle);
}

export type ScreenBaseline = { fingerprint: string; lineHashes: Set<string> };
type ScreenRead = { kind: 'unavailable' } | { kind: 'unchanged' } | { kind: 'read'; baseline: ScreenBaseline; excerpt: string };

export function extractScreenChanges(raw: string, fingerprint: string, previous?: ScreenBaseline) {
  const lines = raw.split(/\r?\n/).map(line => line.trim()).filter(line =>
    line.length > 2 && !/密码|口令|验证码|password|passcode|verification code|api[\s_-]*key|access[\s_-]*token|bearer\s|sk-[a-z0-9_-]{8,}|private key/i.test(line)
  ).map(line => line.replace(/https?:\/\/\S+/gi, '[网址]').replace(/\s+/g, ' '));
  const lineHashes = new Set<string>();
  const added: string[] = [];
  for (const line of lines) {
    const hash = createHash('sha256').update(line).digest('base64');
    if (!lineHashes.has(hash) && !previous?.lineHashes.has(hash)) added.push(line);
    lineHashes.add(hash);
  }
  return { kind: 'read' as const, baseline: { fingerprint, lineHashes }, excerpt: added.join(' ').slice(0, 400) };
}

export async function readScreen(w: ForegroundWindowInfo, signal: AbortSignal, previous?: ScreenBaseline): Promise<ScreenRead> {
  if (process.platform !== 'win32' || !mayReadScreen(w)) return { kind: 'unavailable' };
  if (!command) {
    const script = readFileSync(path.join(__dirname, 'screen-ocr.ps1'), 'utf8');
    const invoke = [
      '[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false',
      "try { $result = Read-JournalWindow (ConvertFrom-Json $env:LIFE_LOGGER_OCR_TARGET) $env:LIFE_LOGGER_GRID; if ($result) { [Console]::Write((ConvertTo-Json $result -Compress)) } }",
      "catch { if ($_.Exception.Message -eq 'NO_OCR_LANGUAGE') { exit 3 }; exit 2 }"
    ].join('\n');
    command = Buffer.from(script + '\n' + invoke, 'utf16le').toString('base64');
  }
  try {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', command], {
      windowsHide: true, encoding: 'utf8', timeout: 16_000, signal, maxBuffer: 128 * 1024,
      env: { ...process.env, LIFE_LOGGER_OCR_TARGET: JSON.stringify(w), LIFE_LOGGER_GRID: previous?.fingerprint ?? '' }
    });
    if (!stdout.trim()) return { kind: 'unavailable' };
    const result = JSON.parse(stdout.trim());
    if (result.unchanged === true) return { kind: 'unchanged' };
    return extractScreenChanges(result.text, result.fingerprint, previous);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code?.toString() === '3') throw new Error('请在 Windows 语言设置中安装当前语言的光学字符识别组件');
    throw new Error('屏幕文字识别失败，可检查 Windows OCR 语言组件；将继续记录窗口并稍后重试');
  }
}
