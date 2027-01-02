import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { register, syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { playAudio } from '../src/playback.mjs';

test('synthesizes the requested sentence with the existing model', async () => {
  const model = 'data:text/javascript,' + encodeURIComponent(`
    import assert from 'node:assert/strict';
    export async function load(model) {
      assert.equal(model, 'chibi-tts');
      return {
        speak(text) {
          assert.equal(text, '読み上げます。');
          return { audio: Float32Array.of(0.25, -0.25), sampleRate: 24000, phonemes: [] };
        },
      };
    }
  `);
  register('data:text/javascript,' + encodeURIComponent(`
    export function resolve(specifier, context, nextResolve) {
      if (specifier === 'chibi-runtime/tts') {
        return { url: ${JSON.stringify(model)}, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    }
  `));
  const { synthesize } = await import('../src/synthesis.mjs');

  assert.deepEqual(await synthesize('読み上げます。'), {
    audio: Float32Array.of(0.25, -0.25),
    sampleRate: 24000,
  });
});

test('feeds clipped little-endian signed 16-bit mono PCM at the supplied rate', (t) => {
  const spawnSync = t.mock.method(childProcess, 'spawnSync', () => ({ status: 0, signal: null }));
  syncBuiltinESMExports();
  t.after(() => {
    spawnSync.mock.restore();
    syncBuiltinESMExports();
  });

  playAudio({ audio: Float32Array.of(-2, -0.5, 0, 0.5, 2), sampleRate: 24000 });

  assert.equal(spawnSync.mock.callCount(), 1);
  const [command, args, options] = spawnSync.mock.calls[0].arguments;
  assert.equal(command, 'aplay');
  assert.deepEqual(args, ['-q', '-t', 'raw', '-f', 'S16_LE', '-c', '1', '-r', '24000']);
  assert.deepEqual(options.input, Buffer.from([0, 128, 0, 192, 0, 0, 0, 64, 255, 127]));
});
