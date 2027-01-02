import { hash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { fetchModel, resolve } from 'chibi-runtime';

export async function cachedModel(name) {
  const { entry, file } = resolve(name);
  const xdg = process.env.XDG_CACHE_HOME;
  const root = xdg && isAbsolute(xdg) ? xdg : join(homedir(), '.cache');
  const path = join(root, 'yomiage', 'models', entry.name, file.file);

  try {
    const bytes = await readFile(path);
    if (bytes.length === file.size && hash('sha256', bytes) === file.sha256) return bytes;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const bytes = await fetchModel(name);
  const dir = dirname(path);
  await mkdir(dir, { recursive: true });

  // 書き込み途中のファイルが読まれないよう、同じ保存先内で書いてから置き換える。
  const tempDir = await mkdtemp(join(dir, '.tmp-'));
  try {
    const tempPath = join(tempDir, 'model');
    await writeFile(tempPath, bytes);
    await rename(tempPath, path);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
  return bytes;
}
