import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { MODEL_FILE_NAME } from '@life-logger/ai';
import type { VoiceModelStatus } from '@life-logger/domain';

export async function voiceModelStatus(modelsDir: string): Promise<VoiceModelStatus> {
  const modelPath = path.join(modelsDir, MODEL_FILE_NAME);
  const file = await fs.stat(modelPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  const sizeBytes = file?.isFile() ? file.size : 0;
  return { ready: sizeBytes > 0, modelPath, modelsDir, sizeBytes };
}

export async function importVoiceModel(source: string, modelsDir: string) {
  if (path.extname(source).toLowerCase() !== '.bin') throw new Error('请选择 .bin 格式的 Whisper 模型文件');
  const file = await fs.stat(source);
  if (!file.isFile() || file.size <= 1024 ** 2 || file.size > 2 * 1024 ** 3) {
    throw new Error('模型文件须大于 1 MB 且不超过 2 GB');
  }
  await fs.mkdir(modelsDir, { recursive: true });
  const temporary = path.join(modelsDir, randomUUID() + '.tmp');
  try {
    await fs.copyFile(source, temporary, fs.constants.COPYFILE_EXCL);
    if ((await fs.stat(temporary)).size !== file.size) throw new Error('模型文件大小已变化，请重新导入');
    await fs.rename(temporary, path.join(modelsDir, MODEL_FILE_NAME));
  } finally { await fs.rm(temporary, { force: true }); }
  return voiceModelStatus(modelsDir);
}
