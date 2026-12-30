import { CONCEPTS, EXACT_WORDS, FUZZY_WORDS, NOT_A_SIZE, QUALIFIERS, SIDE } from "./dictionary";
import { canonical, editDistance } from "./text";
import type { Word } from "./types";

const known = new Set<string>([...EXACT_WORDS, ...FUZZY_WORDS]);
const tokens = (text: string): string[] => canonical(text).match(/[a-z]+|\d+/g) ?? [];

/** Two different dictionary words are never the same word, however close: "ascendente", "descendente". */
const sameWord = (a: string, b: string) =>
  a === b || (a.length >= 5 && !EXACT_WORDS.includes(a) && !known.has(b) && editDistance(a, b, 1) <= 1);

const showsWord = (word: string, seen: string): boolean => {
  const read = tokens(seen);
  return tokens(word).every((token) => read.some((other) => sameWord(token, other)));
};

/** Words that exclude each other. When two are close together, only the nearest one counts. */
const RIVALS =
  /^(direit[ao]|esquerd[ao]|right|left|non|nao|min|max|minim[ao]|maxim[ao]|minimum|maximum|menor|maior|medio|mean|average|avg|area|perimetro|perimeter|comum|externa|interna|common|external|internal|ascendente|descendente|ascending|descending|lca|rca|cd|tce|cia|eia|cfa)$/;

/** Any word of the dictionary that can change the field a value goes to. */
const decides = (token: string): boolean =>
  /[a-z]{2}/.test(token) &&
  (EXACT_WORDS.includes(token) ||
    SIDE.right.test(token) ||
    SIDE.left.test(token) ||
    NOT_A_SIZE.test(token) ||
    QUALIFIERS.some(([id, pattern]) => id !== "diameter" && token.search(pattern) >= 0) ||
    CONCEPTS.some((c) => c.pattern.test(token) || c.needs?.test(token)));

const centre = (w: Word) => (w.x0 + w.x1) / 2;
const near = (words: Word[], w: Word, drift: number) => words.filter((o) => o.x1 > w.x0 - drift && o.x0 < w.x1 + drift);
const joined = (words: Word[]) => words.map((w) => w.text).join(" ");

/** What the picture shows in place of a label word, or null when it shows the same word. */
export function wordInstead(word: Word, shown: Word[], drift: number): string | null {
  const around = near(shown, word, drift);
  const text = joined(around);
  if (!showsWord(word.text, text)) return text || "nada legível";
  const rivals = tokens(word.text).filter((t) => RIVALS.test(t));
  if (!rivals.length) return null;
  const [closest] = around
    .filter((w) => tokens(w.text).some((t) => RIVALS.test(t)))
    .sort((a, b) => Math.abs(centre(a) - centre(word)) - Math.abs(centre(b) - centre(word)));
  return closest && showsWord(rivals.join(" "), closest.text) ? null : text;
}

/** Deciding words in the picture between `from` and `to` that the text layer does not have there. */
export function unseenWords(shown: Word[], native: Word[], from: number, to: number, drift: number): string[] {
  return shown
    .filter((w) => w.confidence >= 30 && centre(w) > from && centre(w) < to)
    .filter((w) => {
      const turning = tokens(w.text).filter(decides);
      if (!turning.length) return false;
      const there = tokens(joined(near(native, w, drift)));
      return turning.some((t) => !there.some((other) => sameWord(other, t)));
    })
    .map((w) => w.text);
}
