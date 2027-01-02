#!/usr/bin/env node
import { argv, stdin, stdout } from 'node:process';
import { text } from 'node:stream/consumers';
import { parseCliArgs } from '../src/cli-args.mjs';
import { playAudio } from '../src/playback.mjs';
import { listVoices, synthesize, SynthesisSelectionError } from '../src/synthesis.mjs';

let failure;
try {
  const { modelPath, voiceName, showVoices, positionals } = parseCliArgs(argv.slice(2));
  if (showVoices) {
    failure = '声の一覧を取得できませんでした。既存モデルと辞書の準備を確認してください。';
    const voices = await listVoices(modelPath);
    for (const name of voices) {
      stdout.write(`${name.replace(/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/gu, (character) =>
        `\\u{${character.codePointAt(0).toString(16)}}`)}\n`);
    }
  } else {
    failure = '入力を読み取れませんでした。';
    const input = (positionals.length > 0 ? positionals.join(' ') : await text(stdin)).trim();
    if (!input) {
      failure = '読み上げる文章を引数または標準入力で指定してください。';
      throw new Error(failure);
    }
    failure = '音声を合成できませんでした。既存モデルと辞書の準備を確認してください。';
    const audio = await synthesize(input, { modelPath, voiceName });
    failure = '音声を再生できませんでした。aplay と既定の音声出力デバイスを確認してください。';
    playAudio(audio);
  }
} catch (error) {
  const message = error instanceof SynthesisSelectionError ? error.message : failure ?? error.message;
  console.error(`yomiage: ${message}`);
  process.exitCode = 1;
}
