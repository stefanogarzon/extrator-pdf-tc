import { editDistance, fold } from "./text";

/** Digits of a value, without the units, so two readings can be compared. */
export const digitsOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[cm]m?\s?[2²](?!\d)/g, " ")
    .replace(/\D/g, "");

/** True when the second reading holds the same digits as the first. */
export const sameDigits = (first: string, second: string) => {
  const wanted = digitsOf(first);
  return wanted.length > 0 && digitsOf(second).includes(wanted);
};

const numbersOf = (text: string) =>
  (
    text
      .toLowerCase()
      .replace(/([cm]m)\s?[2²](?!\d)/g, "$1 ")
      .match(/\d+(?:[.,]\d+)?/g) ?? []
  ).map((n) => n.replace(",", "."));

/** True when `seen` holds every wanted number in the same order. Each number seen counts once. */
const inOrder = (wanted: string[], seen: string[]): boolean => {
  let at = 0;
  for (const number of wanted) {
    while (at < seen.length && seen[at] !== number) at++;
    if (at++ >= seen.length) return false;
  }
  return true;
};

const unitsOf = (text: string) => new Set(text.toLowerCase().match(/[cm]m/g));

/** True when a second reading holds every number of the first, whole, and in the same unit. */
export const sameNumbers = (first: string, second: string): boolean => {
  const wanted = numbersOf(first);
  const units = unitsOf(second);
  return wanted.length > 0 && inOrder(wanted, numbersOf(second)) && [...unitsOf(first)].every((u) => units.has(u));
};

/** Words one letter away from their opposite, or that carry the whole value. They must be read exactly. */
const DECISIVE =
  /^(lao|rao|oae|oad|cran\w*|caud\w*|com|sem|non|no|none|tri\w*|bi\w*|tres|dois|sistole|diastole|ausente|trace|mild|moderate|severe|(minim|discret|moderad|acentuad)[ao]s?|leves?|importantes?|graves?|sever[ao]s?)$/;

/**
 * True when a second reading of a text value agrees. Letters may differ a little, numbers may not.
 */
export function sameText(first: string, second: string): boolean {
  const [a, b] = [fold(first), fold(second)];
  // Whole numbers in the same order: "LAO 3 CRAN 7" is not "LAO 7 CRAN 3".
  if (!inOrder(a.match(/\d+/g) ?? [], b.match(/\d+/g) ?? [])) return false;
  const words = new Set(b.match(/[a-z]+/g));
  if (!(a.match(/[a-z]+/g) ?? []).every((word) => !DECISIVE.test(word) || words.has(word))) return false;
  const letters = (text: string) => text.replace(/[^a-z]/g, "").slice(0, 200);
  const [x, y] = [letters(a), letters(b)];
  const limit = Math.max(1, Math.floor(x.length * 0.3));
  return y.includes(x) || editDistance(x, y, limit) <= limit;
}
