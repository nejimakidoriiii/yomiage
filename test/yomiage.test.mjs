import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

function moduleUrl(source) {
  return `data:text/javascript,${encodeURIComponent(source)}`;
}

const tts = moduleUrl(`
  import { appendFileSync } from 'node:fs';
  export async function load(model) {
    appendFileSync('synthesis.jsonl', JSON.stringify({ model }) + '\\n');
    if (process.env.YOMIAGE_TEST_SYNTHESIS_FAILURE === '1') {
      throw new Error('Model load failed');
    }
    return {
      speak(text) {
        appendFileSync('synthesis.jsonl', JSON.stringify({ text }) + '\\n');
        return {
          audio: Float32Array.of(0, 0.5, -0.5, 0),
          sampleRate: 16000,
          phonemes: [],
        };
      },
    };
  }
`);
const hook = moduleUrl(`
  export function resolve(specifier, context, nextResolve) {
    if (specifier === 'chibi-runtime/tts') {
      return { url: ${JSON.stringify(tts)}, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  }
`);
const preload = moduleUrl(`
  import { register } from 'node:module';
  register(${JSON.stringify(hook)});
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

function run(f, args, stdio) {
  const result = spawnSync(process.execPath, ['--import', preload, cli, ...args], {
    ...f, stdio, encoding: 'utf8', timeout, killSignal: 'SIGKILL',
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null, result.stderr);
  return result;
}

function runPipe(f, input) {
  const result = spawnSync('/bin/sh', [
    '-c', '/bin/cat | "$1" --import "$2" "$3"', 'pipe', process.execPath, preload, cli,
  ], { ...f, input, encoding: 'utf8', timeout, killSignal: 'SIGKILL' });
  assert.ifError(result.error);
  assert.equal(result.signal, null, result.stderr);
  return result;
}

function synthesisCalls(f) {
  return readFileSync(join(f.cwd, 'synthesis.jsonl'), 'utf8').trimEnd().split('\n')
    .map((line) => JSON.parse(line));
}

function playbackData(f) {
  return JSON.parse(readFileSync(join(f.cwd, 'playback.json'), 'utf8'));
}

function assertReadAloud(f, result, text) {
  assert.equal(result.status, 0, result.stderr);
  const [load, ...calls] = synthesisCalls(f);
  assert.deepEqual(load, { model: 'chibi-tts' });
  assert.deepEqual(calls.map((call) => call.text.trimEnd()), [text]);
  const { args, audio } = playbackData(f);
  assert.match(args.join(' '), /(?:^| )(?:-r\s*|--rate[= ])16000(?: |$)/u);
  assert.ok(audio.some((byte) => byte !== 0), 'expected non-silent PCM on player stdin');
}

test('reads the Japanese argument instead of competing stdin', (t) => {
  const f = fixture(t);
  const input = join(f.cwd, 'input.txt');
  writeFileSync(input, '引数があるときは読み上げない文章。');
  const fd = openSync(input, 'r');
  t.after(() => closeSync(fd));

  const result = run(f, [argumentText], [fd, 'pipe', 'pipe']);

  assertReadAloud(f, result, argumentText);
});

test('reads Japanese text piped to stdin', (t) => {
  const f = fixture(t);

  const result = runPipe(f, `${pipeText}\n`);

  assertReadAloud(f, result, pipeText);
});

test('reads stdin through EOF rather than reading only its first chunk', (t) => {
  const f = fixture(t);
  const text = `${pipeText.repeat(4_000)}最後まで読み上げます。`;

  const result = runPipe(f, text);

  assertReadAloud(f, result, text);
});

test('reads Japanese text redirected from a file', (t) => {
  const f = fixture(t);
  const input = join(f.cwd, 'input.txt');
  writeFileSync(input, `${fileText}\n`);
  const fd = openSync(input, 'r');
  t.after(() => closeSync(fd));

  const result = run(f, [], [fd, 'pipe', 'pipe']);

  assertReadAloud(f, result, fileText);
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

  const result = run(f, [argumentText], ['ignore', 'pipe', 'pipe']);

  assert.notEqual(result.status, 0);
  assert.deepEqual(synthesisCalls(f), [{ model: 'chibi-tts' }]);
  assert.throws(() => playbackData(f), { code: 'ENOENT' });
});

test('does not report success when playback fails after consuming PCM', (t) => {
  const f = fixture(t);
  f.env.YOMIAGE_TEST_PLAYBACK_FAILURE = '1';

  const result = run(f, [argumentText], ['ignore', 'pipe', 'pipe']);

  assert.notEqual(result.status, 0);
  assert.ok(playbackData(f).audio.length > 0);
});

test('does not report success when the player cannot start', (t) => {
  const f = fixture(t);
  rmSync(join(f.cwd, 'aplay'));
  f.env.PATH = f.cwd;

  const result = run(f, [argumentText], ['ignore', 'pipe', 'pipe']);

  assert.notEqual(result.status, 0);
  assert.ok(synthesisCalls(f).some((call) => call.text === argumentText));
});
