import { readFile } from 'node:fs/promises';
import { load } from 'chibi-runtime/tts';
import { load as loadReader } from 'chibi-runtime/yomi';
import { cachedModel } from './cache.mjs';

export class SynthesisSelectionError extends Error {}

async function loadSpeaker(modelPath) {
  const localModel = modelPath === undefined ? undefined : await readFile(modelPath).catch((cause) => {
    const reason = cause.code === 'ENOENT' ? 'モデルファイルが存在しません'
      : ['EACCES', 'EPERM'].includes(cause.code) ? 'モデルファイルを読み取る権限がありません'
      : 'モデルファイルを読み取れませんでした';
    const code = cause.code === undefined ? '' : ` (${cause.code})`;
    throw new SynthesisSelectionError(`${reason}${code}。`, { cause });
  });
  const [tts, yomi, dictionary] = await Promise.all([
    localModel ?? cachedModel('chibi-tts'),
    cachedModel('chibi-yomi'),
    cachedModel('chibi-yomi:words'),
  ]);
  // 検証済みのデータを直接渡し、同じファイルの再読み込みを避ける。
  const reader = await loadReader(yomi, { words: new TextDecoder().decode(dictionary) });
  try {
    return await load(tts, { reader });
  } catch (cause) {
    if (modelPath === undefined) throw cause;
    throw new SynthesisSelectionError(
      '指定したモデルを読み込めませんでした。chibi-runtime に対応する GGUF 形式か確認してください。',
      { cause },
    );
  }
}

export async function listVoices(modelPath) {
  const speaker = await loadSpeaker(modelPath);
  return speaker.voices;
}

export async function synthesize(text, { modelPath, voiceName }) {
  const speaker = await loadSpeaker(modelPath);
  if (voiceName !== undefined && !speaker.voices.includes(voiceName)) {
    throw new SynthesisSelectionError('選択したモデルに存在しない声が指定されました。--list-voices で確認してください。');
  }
  const voiceArgs = voiceName === undefined ? [] : [{ voice: voiceName }];
  const { audio, sampleRate } = speaker.speak(text, ...voiceArgs);
  return { audio, sampleRate };
}
