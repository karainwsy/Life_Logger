import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { importVoiceModel, voiceModelStatus } from '../electron/voice-model';

let root: string;
let dir: string;
let source: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'life-logger-model-'));
  dir = path.join(root, 'whisper-models'); source = path.join(root, 'local.BIN');
});
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(root, { recursive: true, force: true }); });
it('checks installed models without creating the directory, then atomically imports or replaces one', async () => {
  const modelPath = path.join(dir, 'ggml-base.bin');
  expect(await voiceModelStatus(dir)).toEqual({ ready: false, sizeBytes: 0, modelsDir: dir, modelPath });
  expect(await fs.readdir(root)).toEqual([]);
  await fs.mkdir(dir); await fs.writeFile(modelPath, '');
  expect((await voiceModelStatus(dir)).ready).toBe(false);
  const contents = Buffer.alloc(1024 ** 2 + 1, 13);
  await fs.writeFile(source, contents);
  expect(await importVoiceModel(source, dir)).toEqual({ ready: true, sizeBytes: contents.length, modelsDir: dir, modelPath });
  expect((await fs.readFile(modelPath)).equals(contents)).toBe(true);
  expect(await fs.readdir(dir)).toEqual(['ggml-base.bin']);
});
it('rejects invalid selections and preserves an installed model if replacement fails', async () => {
  await expect(importVoiceModel(source + '.txt', dir)).rejects.toThrow('.bin');
  await fs.writeFile(source, Buffer.alloc(1024 ** 2));
  await expect(importVoiceModel(source, dir)).rejects.toThrow('1 MB');
  await fs.mkdir(dir); const installed = path.join(dir, 'ggml-base.bin');
  await fs.writeFile(installed, 'existing model'); await fs.appendFile(source, 'x');
  vi.spyOn(fs, 'rename').mockRejectedValueOnce(new Error('busy'));
  await expect(importVoiceModel(source, dir)).rejects.toThrow('busy');
  expect(await fs.readFile(installed, 'utf8')).toBe('existing model');
  expect(await fs.readdir(dir)).toEqual(['ggml-base.bin']);
});
