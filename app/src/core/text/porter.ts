// Porter stemmer (M.F. Porter, 1980), ported from the reference ANSI C implementation.
// Original algorithm, not "Porter2". Like the reference C code (and its published
// vocabulary files) it uses "bli" -> "ble" and "logi" -> "log" in step 2.
// Pure and deterministic; no dependencies.

const VOWELS = 'aeiou';

/** Stems one lowercase ASCII word. Anything else (digits, non a-z) is returned unchanged. */
export function porterStem(word: string): string {
  if (word.length <= 2 || !/^[a-z]+$/.test(word)) return word;
  return stemUncached(word);
}

const CACHE_LIMIT = 50_000;
const cache = new Map<string, string>();

/** Memoised `porterStem` (the corpus repeats the same words a lot). */
export function stem(word: string): string {
  const hit = cache.get(word);
  if (hit !== undefined) return hit;
  const out = porterStem(word);
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(word, out);
  return out;
}

function stemUncached(input: string): string {
  // `w` is the word being stemmed; `j` is the end index of the stem found by ends().
  let w = input;
  let j = 0;

  // True when w[i] is a consonant. 'y' is a consonant at the start or after a vowel.
  const cons = (i: number): boolean => {
    const c = w.charAt(i);
    if (VOWELS.includes(c)) return false;
    if (c === 'y') return i === 0 ? true : !cons(i - 1);
    return true;
  };

  // m(): the number of VC sequences in w[0..j], i.e. [C](VC){m}[V].
  const m = (): number => {
    let n = 0;
    let i = 0;
    for (;;) {
      if (i > j) return n;
      if (!cons(i)) break;
      i++;
    }
    i++;
    for (;;) {
      for (;;) {
        if (i > j) return n;
        if (cons(i)) break;
        i++;
      }
      i++;
      n++;
      for (;;) {
        if (i > j) return n;
        if (!cons(i)) break;
        i++;
      }
      i++;
    }
  };

  const vowelInStem = (): boolean => {
    for (let i = 0; i <= j; i++) if (!cons(i)) return true;
    return false;
  };

  const doubleC = (i: number): boolean => i >= 1 && w.charAt(i) === w.charAt(i - 1) && cons(i);

  // consonant-vowel-consonant at i, where the last consonant is not w, x or y.
  const cvc = (i: number): boolean => {
    if (i < 2 || !cons(i) || cons(i - 1) || !cons(i - 2)) return false;
    const c = w.charAt(i);
    return c !== 'w' && c !== 'x' && c !== 'y';
  };

  const ends = (s: string): boolean => {
    if (s.length > w.length || !w.endsWith(s)) return false;
    j = w.length - s.length - 1;
    return true;
  };

  const setTo = (s: string): void => {
    w = w.slice(0, j + 1) + s;
  };

  const r = (s: string): void => {
    if (m() > 0) setTo(s);
  };

  // Step 1a/1b: plurals and -ed / -ing.
  if (w.endsWith('s')) {
    if (ends('sses')) w = w.slice(0, -2);
    else if (ends('ies')) setTo('i');
    else if (w.charAt(w.length - 2) !== 's') w = w.slice(0, -1);
  }
  if (ends('eed')) {
    if (m() > 0) w = w.slice(0, -1);
  } else if ((ends('ed') || ends('ing')) && vowelInStem()) {
    w = w.slice(0, j + 1);
    if (ends('at')) setTo('ate');
    else if (ends('bl')) setTo('ble');
    else if (ends('iz')) setTo('ize');
    else if (doubleC(w.length - 1)) {
      const c = w.charAt(w.length - 1);
      if (c !== 'l' && c !== 's' && c !== 'z') w = w.slice(0, -1);
    } else {
      j = w.length - 1;
      if (m() === 1 && cvc(w.length - 1)) setTo('e');
    }
  }

  // Step 1c: terminal y -> i when there is another vowel in the stem.
  if (ends('y') && vowelInStem()) w = w.slice(0, -1) + 'i';

  // Step 2: double and triple suffixes, mapped to single ones (when m > 0).
  switch (w.charAt(w.length - 2)) {
    case 'a':
      if (ends('ational')) r('ate');
      else if (ends('tional')) r('tion');
      break;
    case 'c':
      if (ends('enci')) r('ence');
      else if (ends('anci')) r('ance');
      break;
    case 'e':
      if (ends('izer')) r('ize');
      break;
    case 'l':
      if (ends('bli')) r('ble');
      else if (ends('alli')) r('al');
      else if (ends('entli')) r('ent');
      else if (ends('eli')) r('e');
      else if (ends('ousli')) r('ous');
      break;
    case 'o':
      if (ends('ization')) r('ize');
      else if (ends('ation')) r('ate');
      else if (ends('ator')) r('ate');
      break;
    case 's':
      if (ends('alism')) r('al');
      else if (ends('iveness')) r('ive');
      else if (ends('fulness')) r('ful');
      else if (ends('ousness')) r('ous');
      break;
    case 't':
      if (ends('aliti')) r('al');
      else if (ends('iviti')) r('ive');
      else if (ends('biliti')) r('ble');
      break;
    case 'g':
      if (ends('logi')) r('log');
      break;
    default:
  }

  // Step 3: -ic-, -full, -ness etc.
  switch (w.charAt(w.length - 1)) {
    case 'e':
      if (ends('icate')) r('ic');
      else if (ends('ative')) r('');
      else if (ends('alize')) r('al');
      break;
    case 'i':
      if (ends('iciti')) r('ic');
      break;
    case 'l':
      if (ends('ical')) r('ic');
      else if (ends('ful')) r('');
      break;
    case 's':
      if (ends('ness')) r('');
      break;
    default:
  }

  // Step 4: drop -ant, -ence etc. when m > 1.
  let drop = false;
  switch (w.charAt(w.length - 2)) {
    case 'a':
      drop = ends('al');
      break;
    case 'c':
      drop = ends('ance') || ends('ence');
      break;
    case 'e':
      drop = ends('er');
      break;
    case 'i':
      drop = ends('ic');
      break;
    case 'l':
      drop = ends('able') || ends('ible');
      break;
    case 'n':
      drop = ends('ant') || ends('ement') || ends('ment') || ends('ent');
      break;
    case 'o':
      drop = (ends('ion') && (w.charAt(j) === 's' || w.charAt(j) === 't')) || ends('ou');
      break;
    case 's':
      drop = ends('ism');
      break;
    case 't':
      drop = ends('ate') || ends('iti');
      break;
    case 'u':
      drop = ends('ous');
      break;
    case 'v':
      drop = ends('ive');
      break;
    case 'z':
      drop = ends('ize');
      break;
    default:
  }
  if (drop && m() > 1) w = w.slice(0, j + 1);

  // Step 5: tidy a final -e, and -ll.
  j = w.length - 1;
  if (w.endsWith('e')) {
    j = w.length - 1;
    const a = m();
    if (a > 1 || (a === 1 && !cvc(w.length - 2))) w = w.slice(0, -1);
  }
  j = w.length - 1;
  if (w.endsWith('l') && doubleC(w.length - 1) && m() > 1) w = w.slice(0, -1);

  return w;
}
