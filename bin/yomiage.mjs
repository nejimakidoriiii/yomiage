#!/usr/bin/env node
import { argv, stdin } from 'node:process';
import { text } from 'node:stream/consumers';
import { playAudio } from '../src/playback.mjs';
import { synthesize } from '../src/synthesis.mjs';

const args = argv.slice(2);
let failure = '入力を読み取れませんでした。';
try {
  const input = (args.length > 0 ? args.join(' ') : await text(stdin)).trim();
  if (!input) {
    failure = '読み上げる文章を引数または標準入力で指定してください。';
    throw new Error(failure);
  }
  failure = '音声を合成できませんでした。既存モデルと辞書の準備を確認してください。';
  const audio = await synthesize(input);
  failure = '音声を再生できませんでした。aplay と既定の音声出力デバイスを確認してください。';
  playAudio(audio);
} catch {
  console.error(`yomiage: ${failure}`);
  process.exitCode = 1;
}
