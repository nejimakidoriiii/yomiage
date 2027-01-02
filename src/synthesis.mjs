import { load } from 'chibi-runtime/tts';
import { load as loadReader } from 'chibi-runtime/yomi';
import { cachedModel } from './cache.mjs';

export async function synthesize(text) {
  const [tts, yomi, dictionary] = await Promise.all([
    cachedModel('chibi-tts'),
    cachedModel('chibi-yomi'),
    cachedModel('chibi-yomi:words'),
  ]);
  // 検証済みのデータを直接渡し、同じファイルの再読み込みを避ける。
  const reader = await loadReader(yomi, { words: new TextDecoder().decode(dictionary) });
  const speaker = await load(tts, { reader });
  const { audio, sampleRate } = speaker.speak(text);
  return { audio, sampleRate };
}
