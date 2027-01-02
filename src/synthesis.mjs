import { load } from 'chibi-runtime/tts';

export async function synthesize(text) {
  const speaker = await load('chibi-tts');
  const { audio, sampleRate } = speaker.speak(text);
  return { audio, sampleRate };
}
