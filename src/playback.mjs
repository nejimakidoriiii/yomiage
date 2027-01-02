import { spawnSync } from 'node:child_process';

export function playAudio({ audio, sampleRate }) {
  const pcm = Buffer.alloc(audio.length * 2);
  for (let i = 0; i < audio.length; i++) {
    const sample = Math.max(-1, Math.min(1, audio[i]));
    pcm.writeInt16LE(Math.round(sample * (sample < 0 ? 32768 : 32767)), i * 2);
  }

  const { error, status, signal } = spawnSync('aplay', [
    '-q', '-t', 'raw', '-f', 'S16_LE', '-c', '1', '-r', String(sampleRate),
  ], { input: pcm, stdio: ['pipe', 'ignore', 'inherit'] });
  if (error) throw error;
  if (status !== 0) {
    throw new Error(signal ? `aplay: ${signal}` : `aplay: exit ${status}`);
  }
}
