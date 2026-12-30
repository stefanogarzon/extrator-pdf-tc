import { EXACT_WORDS, FUZZY_WORDS } from "./dictionary";
import { canonical, editDistance } from "./text";
import type { Word } from "./types";

const known = new Set<string>([...EXACT_WORDS, ...FUZZY_WORDS]);
const tokens = (text: string): string[] => canonical(text).match(/[a-z]+|\d+/g) ?? [];

/** Two different dictionary words are never the same word, however close: "ascendente", "descendente". */
const sameWord = (a: string, b: string) =>
  a === b || (a.length >= 5 && !EXACT_WORDS.includes(a) && !known.has(b) && editDistance(a, b, 1) <= 1);

/** True when the picture shows every part of a label word. */
export function showsWord(word: string, seen: string): boolean {
  const read = tokens(seen);
  return tokens(word).every((token) => read.some((other) => sameWord(token, other)));
}

/** Words that would change the field if the text layer left them out. */
const TURNING =
  /^(direit[ao]|esquerd[ao]|right|left|min|max|minim[ao]|maxim[ao]|minimum|maximum|menor|maior|medio|mean|average|area|perimetro|perimeter|derivado|derived|altura|height|distancia)$/;

/** Deciding words in the picture between `from` and `to` that the text layer does not have there. */
export function unseenWords(shown: Word[], native: Word[], from: number, to: number, drift: number): string[] {
  return shown
    .filter((w) => w.confidence >= 60 && (w.x0 + w.x1) / 2 > from && (w.x0 + w.x1) / 2 < to)
    .filter((w) => {
      const near = native.filter((n) => n.x1 > w.x0 - drift && n.x0 < w.x1 + drift).map((n) => n.text);
      return tokens(w.text).some((t) => TURNING.test(t) && !tokens(near.join(" ")).includes(t));
    })
    .map((w) => w.text);
}
