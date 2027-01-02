const modelOption = '--model';
const voiceOption = '--voice';
const attachedVoiceOption = `${voiceOption}=`;
const listOption = '--list-voices';

export function parseCliArgs(args) {
  let modelPath;
  let voiceName;
  let showVoices = false;
  const positionals = [];

  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--') {
      positionals.push(...args.slice(index + 1));
      break;
    }
    if (arg === listOption) {
      showVoices = true;
    } else if (arg.startsWith(attachedVoiceOption)) {
      voiceName = arg.slice(attachedVoiceOption.length);
      if (!voiceName) throw new Error(`${voiceOption} に値を指定してください。`);
    } else if (arg === modelOption || arg === voiceOption) {
      const value = args[++index];
      if (!value || [modelOption, voiceOption, listOption, '--'].includes(value)) {
        throw new Error(`${arg} に値を指定してください。`);
      }
      if (arg === modelOption) modelPath = value;
      else voiceName = value;
    } else {
      positionals.push(arg);
    }
  }
  return { modelPath, voiceName, showVoices, positionals };
}
