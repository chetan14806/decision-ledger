import { describe, expect, it } from 'vitest';
import { porterStem, stem } from '../../../src/core/text';

// Word -> stem pairs from Porter's 1980 paper and the published sample vocabulary of the
// reference implementation (original algorithm).
const VOCAB: [string, string][] = [
  // step 1a
  ['caresses', 'caress'],
  ['ponies', 'poni'],
  ['ties', 'ti'],
  ['caress', 'caress'],
  ['cats', 'cat'],
  // step 1b
  ['feed', 'feed'],
  ['agreed', 'agre'],
  ['plastered', 'plaster'],
  ['bled', 'bled'],
  ['motoring', 'motor'],
  ['sing', 'sing'],
  ['conflated', 'conflat'],
  ['troubled', 'troubl'],
  ['sized', 'size'],
  ['hopping', 'hop'],
  ['tanned', 'tan'],
  ['falling', 'fall'],
  ['hissing', 'hiss'],
  ['fizzed', 'fizz'],
  ['failing', 'fail'],
  ['filing', 'file'],
  // step 1c
  ['happy', 'happi'],
  ['sky', 'sky'],
  // step 2
  ['relational', 'relat'],
  ['conditional', 'condit'],
  ['rational', 'ration'],
  ['valenci', 'valenc'],
  ['hesitanci', 'hesit'],
  ['digitizer', 'digit'],
  ['conformabli', 'conform'],
  ['radicalli', 'radic'],
  ['differentli', 'differ'],
  ['vileli', 'vile'],
  ['analogousli', 'analog'],
  ['vietnamization', 'vietnam'],
  ['predication', 'predic'],
  ['operator', 'oper'],
  ['feudalism', 'feudal'],
  ['decisiveness', 'decis'],
  ['hopefulness', 'hope'],
  ['callousness', 'callous'],
  ['formaliti', 'formal'],
  ['sensitiviti', 'sensit'],
  ['sensibiliti', 'sensibl'],
  // step 3
  ['triplicate', 'triplic'],
  ['formative', 'form'],
  ['formalize', 'formal'],
  ['electriciti', 'electr'],
  ['electrical', 'electr'],
  ['hopeful', 'hope'],
  ['goodness', 'good'],
  // step 4
  ['revival', 'reviv'],
  ['allowance', 'allow'],
  ['inference', 'infer'],
  ['airliner', 'airlin'],
  ['gyroscopic', 'gyroscop'],
  ['adjustable', 'adjust'],
  ['defensible', 'defens'],
  ['irritant', 'irrit'],
  ['replacement', 'replac'],
  ['adjustment', 'adjust'],
  ['dependent', 'depend'],
  ['adoption', 'adopt'],
  ['homologou', 'homolog'],
  ['communism', 'commun'],
  ['activate', 'activ'],
  ['angulariti', 'angular'],
  ['homologous', 'homolog'],
  ['effective', 'effect'],
  ['bowdlerize', 'bowdler'],
  // step 5
  ['probate', 'probat'],
  ['rate', 'rate'],
  ['cease', 'ceas'],
  ['controll', 'control'],
  ['roll', 'roll'],
  // whole-word examples used in the paper and the reference vocabulary
  ['generalizations', 'gener'],
  ['oscillators', 'oscil'],
  ['connect', 'connect'],
  ['connected', 'connect'],
  ['connecting', 'connect'],
  ['connection', 'connect'],
  ['connections', 'connect'],
  ['consign', 'consign'],
  ['consigned', 'consign'],
  ['consigning', 'consign'],
  ['consignment', 'consign'],
  ['consist', 'consist'],
  ['consisted', 'consist'],
  ['consistency', 'consist'],
  ['consistent', 'consist'],
  ['consistently', 'consist'],
  ['consisting', 'consist'],
  ['consists', 'consist'],
  ['relate', 'relat'],
  ['relativity', 'rel'],
  ['running', 'run'],
  ['abilities', 'abil'],
  ['abatements', 'abat'],
  // words from this product's domain (design f3, H5)
  ['cache', 'cach'],
  ['caching', 'cach'],
  ['cached', 'cach'],
  ['policy', 'polici'],
  ['policies', 'polici'],
  ['authenticating', 'authent'],
  ['authentication', 'authent'],
];

describe('Porter stemmer', () => {
  it('has a vocabulary sample of at least 50 words', () => {
    expect(VOCAB.length).toBeGreaterThanOrEqual(50);
  });

  it.each(VOCAB)('%s -> %s', (word, expected) => {
    expect(porterStem(word)).toBe(expected);
  });

  it('is idempotent on its own domain examples', () => {
    for (const [, s] of VOCAB.slice(-7)) expect(porterStem(s)).toBe(s);
  });

  it('leaves words of 1-2 letters, digits and non a-z text alone', () => {
    for (const w of ['', 'a', 'is', 'oauth2', 's3', 'über', 'ab-cd', 'UPPER']) {
      expect(porterStem(w)).toBe(w);
    }
  });

  it('cached stem() returns the same answers, repeatedly', () => {
    for (let i = 0; i < 3; i++) for (const [w, s] of VOCAB) expect(stem(w)).toBe(s);
  });

  it('never throws on odd input', () => {
    for (const w of ['yyyy', 'eeee', 'ssss', 'ing', 'ed', 'eed', 'ies', 'sses', 'ational', 'ion', 'ou', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa']) {
      expect(typeof porterStem(w)).toBe('string');
    }
  });
});
