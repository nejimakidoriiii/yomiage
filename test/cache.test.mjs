import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { resolve } from 'chibi-runtime';
import { cachedModel } from '../src/cache.mjs';

test('reuses verified files offline and replaces only damaged files', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'yomiage-cache-'));
  const previous = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = previous;
    await rm(root, { recursive: true, force: true });
  });

  const names = ['chibi-tts', 'chibi-yomi', 'chibi-yomi:words'];
  const data = Buffer.from('test');
  for (const name of names) {
    const { file } = resolve(name);
    const original = { ...file };
    t.after(() => Object.assign(file, original));
    file.size = data.length;
    file.sha256 = hash('sha256', data);
  }
  const fetch = t.mock.method(globalThis, 'fetch', () => new Response(data));
  const loadAll = () => Promise.all(names.map(cachedModel));
  await loadAll();
  assert.equal(fetch.mock.callCount(), 3);
  fetch.mock.mockImplementation(() => assert.fail('unexpected download'));
  assert.deepEqual(await loadAll(), [data, data, data]);

  const path = join(root, 'yomiage/models/chibi-yomi/words.tsv');
  await writeFile(path, 'oops');
  fetch.mock.mockImplementation(() => new Response('fake'));
  await assert.rejects(cachedModel('chibi-yomi:words'), /SHA-256/);
  assert.equal(await readFile(path, 'utf8'), 'oops');

  fetch.mock.mockImplementation(() => new Response(data));
  await loadAll();
  assert.equal(fetch.mock.callCount(), 5);
  assert.deepEqual(await readFile(path), data);
});
