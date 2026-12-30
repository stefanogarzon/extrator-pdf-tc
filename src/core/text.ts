import { FUZZY_WORDS, EXACT_WORDS } from "./dictionary";

/** Lower case, no accents, plain digits for superscripts. Keeps one output char per input char. */
export function fold(text: string): string {
  let out = "";
  for (const char of text) {
    const base = char
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    out += char === "²" ? "2" : char === "º" || char === "˚" ? "°" : char === "×" ? "x" : (base[0] ?? " ");
  }
  return out;
}

export function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
    }
    previous = current;
  }
  return previous[b.length]!;
}

const known = new Set([...FUZZY_WORDS, ...EXACT_WORDS]);
const splittable = [...known].filter((word) => word.length >= 4 || word === "do" || word === "da");

function splitGlued(word: string): string[] | null {
  if (word.length < 8) return null;
  // Per position: how many pieces lead there and the last of them.
  const count: number[] = [0];
  const last: string[] = [""];
  for (let end = 1; end <= word.length; end++) {
    count[end] = Infinity;
    for (const piece of splittable) {
      const start = end - piece.length;
      if (start < 0 || !word.startsWith(piece, start) || count[start]! + 1 >= count[end]!) continue;
      count[end] = count[start]! + 1;
      last[end] = piece;
    }
  }
  if (count[word.length] === Infinity) return null;
  const pieces: string[] = [];
  for (let end = word.length; end > 0; end -= last[end]!.length) pieces.unshift(last[end]!);
  return pieces;
}

/** Longest word worth correcting: a few labels with their spaces lost. */
const LONGEST_LABEL = 60;
const CACHE_SIZE = 5_000;
const cache = new Map<string, string>();

/**
 * Replaces a misspelt anchor word by its dictionary form. Words that decide the meaning (sides,
 * min/max, short acronyms) are never corrected, and a tie between two dictionary words is left alone.
 */
export function canonicalWord(word: string): string {
  if (known.has(word) || word.length > LONGEST_LABEL) return word;
  const letters = word.replace(/0/g, "o").replace(/1/g, "l").replace(/5/g, "s");
  if (letters !== word && word.length >= 4 && FUZZY_WORDS.includes(letters)) return letters;
  if (word.length < 5) return word;
  const hit = cache.get(word);
  if (hit !== undefined) return hit;
  let result = word;
  const glued = splitGlued(word);
  if (glued) result = glued.join(" ");
  else {
    const limit = word.length >= 9 ? 2 : 1;
    let best = limit + 1;
    let match = "";
    let tie = false;
    for (const target of known) {
      if (target.length < 5) continue;
      const distance = editDistance(letters, target, limit);
      if (distance < best) [best, match, tie] = [distance, target, false];
      else if (distance === best) tie = true;
    }
    if (best <= limit && !tie && !EXACT_WORDS.includes(match)) result = match;
  }
  if (cache.size >= CACHE_SIZE) cache.clear();
  cache.set(word, result);
  return result;
}

/** Folds and canonicalises the letters of a text; anything with a value in it is left as read. */
export function canonical(text: string): string {
  return fold(text).replace(/[a-z0-9]+/g, (word) =>
    !/[a-z]/.test(word) || (/^\d|\d.*\d/.test(word) && !/^[a-z]{3,}/.test(word)) ? word : canonicalWord(word),
  );
}

/** Drops the given characters from the end. A regular expression would be quadratic here. */
export function trimEnd(text: string, characters: string): string {
  let end = text.length;
  while (end > 0 && characters.includes(text[end - 1]!)) end--;
  return text.slice(0, end);
}
