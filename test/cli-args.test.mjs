import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCliArgs } from '../src/cli-args.mjs';

test('separates model, voice and listing options from text', () => {
  assert.deepEqual(parseCliArgs(['今日の', '--model', 'my model.gguf', '--voice', 'mio', '天気。', '--list-voices']), {
    modelPath: 'my model.gguf',
    voiceName: 'mio',
    showVoices: true,
    positionals: ['今日の', '天気。'],
  });
});

test('keeps defaults absent and preserves literal text after the option delimiter', () => {
  assert.deepEqual(parseCliArgs(['-記号', '--', '--voice', '--voice=--model', '本文']), {
    modelPath: undefined,
    voiceName: undefined,
    showVoices: false,
    positionals: ['-記号', '--voice', '--voice=--model', '本文'],
  });
});

test('rejects missing model and voice values without consuming another option', () => {
  assert.throws(() => parseCliArgs(['--model', '--list-voices']), /--model/u);
  assert.throws(() => parseCliArgs(['--voice']), /--voice/u);
  assert.throws(() => parseCliArgs(['--voice=']), /--voice/u);
});

test('takes an attached voice value without interpreting it as an option', () => {
  assert.deepEqual(parseCliArgs(['--model', 'custom.gguf', '--voice=--list-voices', '本文']), {
    modelPath: 'custom.gguf',
    voiceName: '--list-voices',
    showVoices: false,
    positionals: ['本文'],
  });
});
