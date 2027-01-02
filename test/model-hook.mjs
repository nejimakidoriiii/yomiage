const inputs = `data:text/javascript,${encodeURIComponent(`
  import assert from 'node:assert/strict';
  export function cachedModel(name) {
    return new TextEncoder().encode(name);
  }
  export function load(model, { words }) {
    assert.equal(new TextDecoder().decode(model), 'chibi-yomi');
    assert.equal(words, 'chibi-yomi:words');
    return 'reader';
  }
`)}`;

let tts;
export function initialize(url) {
  tts = url;
}

export function resolve(specifier, context, nextResolve) {
  if (specifier === 'chibi-runtime/tts') return { url: tts, shortCircuit: true };
  if (specifier === 'chibi-runtime/yomi' || specifier === './cache.mjs') {
    return { url: inputs, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
