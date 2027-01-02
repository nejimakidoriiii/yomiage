import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/yomiage.mjs', import.meta.url));
const timeout = 5_000;
const argumentText = 'こんにちは、今日はいい天気です。';
const pipeText = '明日は雨が降るでしょう。';
const fileText = '日本語の読み上げを確認します。';
const standardModel = 'chibi-tts';
const customModel = 'custom model fixture';
const standardVoices = ['standard-default', 'mio'];
const optionNamedVoices = ['--voice', '--model', '--list-voices'];
const customVoices = ['custom-default', 'myvoice', ...optionNamedVoices];
const controlVoiceModel = 'voice name with control characters';
const customPath = 'custom model.gguf';
const unknownVoice = 'unknown-voice';

function moduleUrl(source) {
  return `data:text/javascript,${encodeURIComponent(source)}`;
}

const tts = moduleUrl(`
  import assert from 'node:assert/strict';
  import { appendFileSync } from 'node:fs';
  const voicesByModel = new Map(${JSON.stringify([
    [standardModel, standardVoices],
    [customModel, customVoices],
    [controlVoiceModel, ['voice\u001b[2J\nname']],
  ])});
  function record(call) {
    appendFileSync('synthesis.jsonl', JSON.stringify(call) + '\\n');
  }
  export async function load(bytes, options) {
    assert.equal(options?.reader, 'reader');
    const model = new TextDecoder().decode(bytes);
    record({ model });
    if (process.env.YOMIAGE_TEST_SYNTHESIS_FAILURE === '1') {
      throw new Error('Model load failed');
    }
    const voices = voicesByModel.get(model);
    if (!voices) throw new Error('not a GGUF file');
    return {
      voices,
      speak(text, { voice = 0 } = {}) {
        const index = typeof voice === 'number' ? voice : voices.indexOf(voice);
        if (index < 0 || index >= voices.length) {
          throw new Error('no voice ' + voice + '; the voices are ' + voices.join(', '));
        }
        record({ text, voice: voices[index] });
        return {
          audio: Float32Array.of(0, 0.5, -0.5, 0),
          sampleRate: 16000,
          phonemes: [],
        };
      },
    };
  }
`);
const hook = new URL('./model-hook.mjs', import.meta.url).href;
const preload = moduleUrl(`
  import { register } from 'node:module';
  register(${JSON.stringify(hook)}, { data: ${JSON.stringify(tts)} });
`);

const player = `#!/usr/bin/env node
const { readFileSync, writeFileSync } = require('node:fs');
const { createConnection } = require('node:net');
const audio = readFileSync(0);
writeFileSync('playback.json', JSON.stringify({
  args: process.argv.slice(2),
  audio: [...audio],
}));
if (process.env.YOMIAGE_TEST_PLAYBACK_PORT) {
  createConnection(Number(process.env.YOMIAGE_TEST_PLAYBACK_PORT), '127.0.0.1').resume();
}
if (process.env.YOMIAGE_TEST_PLAYBACK_FAILURE === '1') {
  process.exitCode = 1;
}
`;

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'yomiage-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = {
    HOME: cwd,
    XDG_CACHE_HOME: cwd,
    XDG_CONFIG_HOME: cwd,
    XDG_DATA_HOME: cwd,
    PATH: [cwd, dirname(process.execPath)].join(delimiter),
  };
  writeFileSync(join(cwd, 'aplay'), player, { mode: 0o700 });
  return { cwd, env };
}

function run(f, args, options = { stdio: ['ignore', 'pipe', 'pipe'] }) {
  const result = spawnSync(process.execPath, ['--import', preload, cli, ...args], {
    ...f, ...options, encoding: 'utf8', timeout, killSignal: 'SIGKILL',
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null, result.stderr);
  return result;
}

function runRedirected(f, args, input) {
  const path = join(f.cwd, 'input.txt');
  writeFileSync(path, input);
  const fd = openSync(path, 'r');
  try {
    return run(f, args, { stdio: [fd, 'pipe', 'pipe'] });
  } finally {
    closeSync(fd);
  }
}

async function runList(t, f, args) {
  const child = spawn(process.execPath, ['--import', preload, cli, ...args, '--list-voices'], {
    ...f, stdio: ['pipe', 'pipe', 'pipe'], signal: t.signal, killSignal: 'SIGKILL',
  });
  t.after(() => {
    child.stdin.destroy();
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (data) => { stdout += data; });
  child.stderr.setEncoding('utf8').on('data', (data) => { stderr += data; });
  const [status, signal] = await once(child, 'close', { signal: t.signal });
  assert.equal(signal, null, stderr);
  return { status, stdout, stderr };
}

function synthesisCalls(f) {
  const path = join(f.cwd, 'synthesis.jsonl');
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').trimEnd().split('\n')
    .map((line) => JSON.parse(line));
}

function playbackData(f) {
  return JSON.parse(readFileSync(join(f.cwd, 'playback.json'), 'utf8'));
}

function assertReadAloud(f, result, text, { model = standardModel, voice = standardVoices[0] } = {}) {
  assert.equal(result.status, 0, result.stderr);
  const [load, ...calls] = synthesisCalls(f);
  assert.deepEqual(load, { model });
  assert.deepEqual(calls.map((call) => ({ text: call.text.trimEnd(), voice: call.voice })), [{ text, voice }]);
  const { args, audio } = playbackData(f);
  assert.match(args.join(' '), /(?:^| )(?:-r\s*|--rate[= ])16000(?: |$)/u);
  assert.ok(audio.some((byte) => byte !== 0), 'expected non-silent PCM on player stdin');
}

function assertRejected(f, result, reason, loads) {
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, reason);
  assert.deepEqual(synthesisCalls(f), loads.map((model) => ({ model })));
  assert.throws(() => playbackData(f), { code: 'ENOENT' });
}

test('reads the Japanese argument instead of competing stdin', (t) => {
  const f = fixture(t);
  const result = runRedirected(f, [argumentText], '引数があるときは読み上げない文章。');

  assertReadAloud(f, result, argumentText);
});

test('reads Japanese text piped to stdin', (t) => {
  const f = fixture(t);

  const result = run(f, [], { input: `${pipeText}\n` });

  assertReadAloud(f, result, pipeText);
});

test('reads stdin through EOF rather than reading only its first chunk', (t) => {
  const f = fixture(t);
  const text = `${pipeText.repeat(4_000)}最後まで読み上げます。`;

  const result = run(f, [], { input: text });

  assertReadAloud(f, result, text);
});

test('reads Japanese text redirected from a file', (t) => {
  const f = fixture(t);
  const result = runRedirected(f, [], `${fileText}\n`);

  assertReadAloud(f, result, fileText);
});

function writeCustomModel(f) {
  writeFileSync(join(f.cwd, customPath), customModel);
  return ['--model', customPath];
}

const modelCases = [
  { name: 'standard', model: standardModel, voices: standardVoices, args: () => [] },
  { name: 'local', model: customModel, voices: customVoices, args: writeCustomModel },
];

for (const { name, model, voices, args } of modelCases) {
  test(`lists ${name} model voices without waiting for stdin or playing audio`, { timeout }, async (t) => {
    const f = fixture(t);
    const result = await runList(t, f, args(f));

    assert.equal(result.status, 0, result.stderr);
    const words = result.stdout.match(/[\w-]+/gu) ?? [];
    for (const voice of voices) assert.ok(words.includes(voice), `missing voice ${voice}: ${result.stdout}`);
    const other = modelCases.find((candidate) => candidate.model !== model);
    for (const voice of other.voices) assert.ok(!words.includes(voice), `unexpected voice ${voice}: ${result.stdout}`);
    assert.deepEqual(synthesisCalls(f), [{ model }]);
    assert.throws(() => playbackData(f), { code: 'ENOENT' });
  });

  test(`rejects an unknown voice on the ${name} model without playing audio`, (t) => {
    const f = fixture(t);
    const result = run(f, [...args(f), '--voice', unknownVoice, argumentText]);

    const reason = /(?:no (?:such )?voice|unknown voice|not found|not registered|存在しない|見つから|未登録|不明)/iu;
    assertRejected(f, result, reason, [model]);
  });
}

test('lists a voice with terminal control characters as one escaped line', { timeout }, async (t) => {
  const f = fixture(t);
  writeFileSync(join(f.cwd, customPath), controlVoiceModel);
  const result = await runList(t, f, ['--model', customPath]);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'voice\\u{1b}[2J\\u{a}name\n');
});

test('reads an argument in the named standard model voice', (t) => {
  const f = fixture(t);
  const result = run(f, ['--voice', 'mio', argumentText]);

  assertReadAloud(f, result, argumentText, { voice: 'mio' });
});

test('reads an argument in the local model default voice', (t) => {
  const f = fixture(t);
  const result = run(f, [...writeCustomModel(f), argumentText]);

  assertReadAloud(f, result, argumentText, { model: customModel, voice: customVoices[0] });
});

test('reads an argument in the named local model voice', (t) => {
  const f = fixture(t);
  const result = runRedirected(f, [...writeCustomModel(f), '--voice', 'myvoice', argumentText], pipeText);

  assertReadAloud(f, result, argumentText, { model: customModel, voice: 'myvoice' });
});

for (const voice of optionNamedVoices) {
  test(`reads an argument in the local voice named ${voice}`, (t) => {
    const f = fixture(t);
    const result = run(f, [...writeCustomModel(f), `--voice=${voice}`, argumentText]);

    assertReadAloud(f, result, argumentText, { model: customModel, voice });
  });
}

for (const option of ['--voice', '--voice=']) {
  test(`rejects ${option} without a voice value before loading the model`, (t) => {
    const f = fixture(t);
    const result = run(f, [...writeCustomModel(f), option]);

    assertRejected(f, result, /--voice.*値/u, []);
  });
}

test('reads piped text in the named local model voice', (t) => {
  const f = fixture(t);
  const result = run(f, [...writeCustomModel(f), '--voice', 'myvoice'], { input: `${pipeText}\n` });

  assertReadAloud(f, result, pipeText, { model: customModel, voice: 'myvoice' });
});

test('reads redirected text in the named standard model voice', (t) => {
  const f = fixture(t);
  const result = runRedirected(f, ['--voice', 'mio'], `${fileText}\n`);

  assertReadAloud(f, result, fileText, { voice: 'mio' });
});

test('rejects a missing local model without playing audio', (t) => {
  const f = fixture(t);
  const result = run(f, ['--model', customPath, argumentText]);

  assertRejected(f, result, /(?:ENOENT|no such file|not found|does not exist|存在し|見つか)/iu, []);
});

test('rejects a local model with no read permissions without playing audio', {
  skip: process.getuid?.() === 0 && 'root can read mode-000 files',
}, (t) => {
  const f = fixture(t);
  const path = join(f.cwd, customPath);
  writeFileSync(path, customModel, { mode: 0o000 });
  assert.throws(() => readFileSync(path), { code: 'EACCES' });

  const result = run(f, ['--model', customPath, argumentText]);

  assertRejected(f, result, /(?:EACCES|EPERM|permission|権限|アクセス.*拒否)/iu, []);
});

test('rejects an invalid local model without playing audio', (t) => {
  const f = fixture(t);
  const invalidModel = 'not a model';
  writeFileSync(join(f.cwd, customPath), invalidModel);

  const result = run(f, ['--model', customPath, argumentText]);

  assertRejected(f, result, /(?:(?:not a|invalid|unsupported|malformed).*GGUF|GGUF.*(?:invalid|unsupported|format|形式)|(?:invalid|unsupported).*(?:model|format)|形式|無効)/iu, [invalidModel]);
});

test('waits for the player to finish after delivering PCM', { timeout }, async (t) => {
  const f = fixture(t);
  const server = createServer();
  t.after(() => server.close());
  const listening = once(server, 'listening', { signal: t.signal });
  server.listen(0, '127.0.0.1');
  await listening;
  const connected = once(server, 'connection', { signal: t.signal });
  const env = { ...f.env, YOMIAGE_TEST_PLAYBACK_PORT: String(server.address().port) };
  const child = spawn(process.execPath, ['--import', preload, cli, argumentText], {
    ...f, env, stdio: ['ignore', 'ignore', 'pipe'], signal: t.signal, killSignal: 'SIGKILL',
  });
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (data) => { stderr += data; });
  const closed = once(child, 'close', { signal: t.signal });

  const socket = await Promise.race([
    connected.then(([connection]) => connection),
    closed.then(([code, signal]) => {
      assert.fail(`CLI exited before playback completed (${code ?? signal}): ${stderr}`);
    }),
  ]);
  try {
    assert.equal(child.exitCode, null);
    assert.equal(child.signalCode, null);
    socket.end();
    assert.deepEqual(await closed, [0, null], stderr);
  } finally {
    socket.destroy();
  }
});

test('does not report success when the existing model cannot be loaded', (t) => {
  const f = fixture(t);
  f.env.YOMIAGE_TEST_SYNTHESIS_FAILURE = '1';

  const result = run(f, [argumentText]);

  assert.notEqual(result.status, 0);
  assert.deepEqual(synthesisCalls(f), [{ model: 'chibi-tts' }]);
  assert.throws(() => playbackData(f), { code: 'ENOENT' });
});

test('does not report success when playback fails after consuming PCM', (t) => {
  const f = fixture(t);
  f.env.YOMIAGE_TEST_PLAYBACK_FAILURE = '1';

  const result = run(f, [argumentText]);

  assert.notEqual(result.status, 0);
  assert.ok(playbackData(f).audio.length > 0);
});

test('does not report success when the player cannot start', (t) => {
  const f = fixture(t);
  rmSync(join(f.cwd, 'aplay'));
  f.env.PATH = f.cwd;

  const result = run(f, [argumentText]);

  assert.notEqual(result.status, 0);
  assert.ok(synthesisCalls(f).some((call) => call.text === argumentText));
});
