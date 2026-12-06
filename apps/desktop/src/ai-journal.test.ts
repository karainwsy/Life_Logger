import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DailyReviewGroup } from '@life-logger/domain';
import { createAiJournal, journalEvidence } from '../electron/ai-journal';

const vault = {
  available: () => true,
  encryptString: (s: string) => Buffer.from(s),
  decryptString: (b: Buffer) => b.toString()
};
const config = { baseUrl: 'https://example.invalid/v1', model: 'fixture', nightly: true, apiKey: 'fixture-only' };
const send = (url: string, init: RequestInit) => fetch(url, init);
let folder: string;
let file: string;
let ai: ReturnType<typeof createAiJournal>;
beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'life-logger-ai-'));
  file = path.join(folder, 'ai.json'); ai = createAiJournal(file, vault, send);
});
afterEach(() => {
  vi.unstubAllGlobals();
  fs.rmSync(file, { force: true }); fs.rmdirSync(folder);
});
const group: DailyReviewGroup = { key: 'private-id', kind: 'browser', title: 'SQLite docs https://private.invalid/path',
  source: 'Chrome', url: 'https://private.invalid/path', firstAt: '2026-09-05T01:00:00Z', lastAt: '2026-09-05T01:10:00Z',
  count: 1, activeSeconds: 0, label: '', notes: ['private note'] };
const review = { date: '2026-09-05', clueCount: 1, windowCount: 0, visitCount: 1, activeSeconds: 0, groups: [group] };

it('binds saved credentials to their endpoint and forgets them on removal', async () => {
  expect(ai.settings().hasKey).toBe(false); expect(ai.nightly(review, new AbortController().signal)).toBeNull();
  expect(ai.save(config)).toEqual({ baseUrl: config.baseUrl, model: 'fixture', nightly: true, hasKey: true, includeScreenText: false });
  expect(() => ai.save({ ...config, baseUrl: 'https://other.invalid/v1', apiKey: '' })).toThrow('重新输入');
  expect(() => ai.save({ ...config, baseUrl: 'http://outside.invalid/' })).toThrow('HTTPS');
  const restarted = createAiJournal(file, vault, send);
  expect(restarted.settings().hasKey).toBe(true);
  const req = vi.fn(); vi.stubGlobal('fetch', req);
  const tampered = JSON.parse(fs.readFileSync(file, 'utf8')); tampered.baseUrl = 'https://other.invalid/v1';
  fs.writeFileSync(file, JSON.stringify(tampered));
  await expect(restarted.test()).rejects.toThrow('重新输入'); expect(req).not.toHaveBeenCalled();
  expect(restarted.removeKey().nightly).toBe(false); expect(fs.existsSync(file)).toBe(false);
});
it('keeps a restored nightly request offline during startup and cancels it when settings change', async () => {
  ai.save(config);
  const fetcher = vi.fn().mockImplementation(() => Promise.resolve(Response.json({ choices: [{ message: { content: '延后生成' } }] })));
  vi.stubGlobal('fetch', fetcher);
  const controller = new AbortController();
  const pending = ai.nightly(review, controller.signal, 60_000);
  expect(fetcher).not.toHaveBeenCalled();
  ai.save(config);
  await expect(pending).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
  const due = ai.nightly(review, controller.signal, 1);
  expect(fetcher).not.toHaveBeenCalled();
  await expect(due).resolves.toContain('延后生成');
  expect(fetcher).toHaveBeenCalledOnce();
});
it('refuses to store a key when secure storage is unavailable', () => {
  const locked = createAiJournal(file, { ...vault, available: () => false }, send);
  expect(() => locked.save(config)).toThrow('安全存储不可用'); expect(fs.existsSync(file)).toBe(false);
});
it('bounds evidence across the whole selection without notes, URL fields, keys or inferred browsing time', () => {
  const groups = Array.from({ length: 120 }, (_, i) => ({ ...group, label: String(i) }));
  const evidence = journalEvidence({ ...review, groups });
  expect(evidence.groups).toHaveLength(60); expect(evidence.total).toBe(120);
  expect(evidence.groups.at(-1)?.label).toBe('119');
  expect(JSON.stringify(evidence)).not.toMatch(/private|sampledSeconds/);
  expect(() => journalEvidence({ ...review, groups: [] })).toThrow('没有');
});
it('uses the configured service and accepts only a complete text response', async () => {
  ai.save(config);
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '当日记录' }, finish_reason: 'stop' }] }))
    .mockResolvedValueOnce(new Response('fixture-only', { status: 401 }))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '未完成' }, finish_reason: 'length' }] }));
  vi.stubGlobal('fetch', fetcher);
  expect(await ai.preview(review)).toContain('当日记录');
  const [url, request] = fetcher.mock.calls[0];
  expect(url).toBe(config.baseUrl + '/chat/completions'); expect(request.redirect).toBe('error');
  expect(request.headers.Authorization).toBe('Bearer fixture-only'); expect(request.body).not.toMatch(/private|fixture-only/);
  await expect(ai.preview(review)).rejects.toThrow('HTTP 401，请检查密钥权限');
  await expect(ai.preview(review)).rejects.toThrow('完整的日志正文');
});
it('only includes recognized text after explicit opt-in', () => {
  const day = { ...review, groups: [{ ...group, screenTexts: ['OCR 测试文字'] }] };
  expect(JSON.stringify(journalEvidence(day))).not.toContain('OCR 测试文字');
  expect(journalEvidence(day, true).groups[0].screenText).toEqual(['OCR 测试文字']);
});
it('reports the Chromium network failure without exposing arbitrary provider or proxy text', async () => {
  ai.save(config);
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('net::ERR_PROXY_CONNECTION_FAILED private-proxy-info')));
  await expect(ai.test()).rejects.toThrow(/^未能通过系统网络连接 AI 服务（ERR_PROXY_CONNECTION_FAILED），请检查系统代理和服务地址$/);
});
