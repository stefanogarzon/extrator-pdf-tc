export interface Measure {
  start: number;
  end: number;
  /** In mm or mm². */
  values: number[];
  kind: "length" | "area" | "bare";
  repaired: boolean;
}

const NUMBER = String.raw`\d{1,4}(?:[.,]\d{1,2})?`;
const LENGTH = new RegExp(
  String.raw`(?<![\d.,])(${NUMBER}(?:\s?(?:mm|cm)?\s?x+\s?${NUMBER}){0,2})\s?(mm|cm)m*(\s?[?*]?\s?2(?!\d))?(?![a-z])(\s?/\s?m\s?2)?`,
  "g",
);
const BARE = new RegExp(String.raw`(?<![\d.,])\d+[.,]\d{1,2}(?![\d%.,])`, "g");

export const toNumber = (text: string) => Number(text.replace(",", "."));

/** OCR reads 5 as S and 0 as O inside a number. The repair is a suggestion, never a silent fix. */
function repairDigits(text: string): string {
  return text.replace(
    /(?<![a-z])[\dsolib|]+(?:[.,][\dsolib|]+)?(?:x[\dsolib|]+(?:[.,][\dsolib|]+)?)*(?=\s?[mc]m)/g,
    (token) =>
      /\d/.test(token) ? token.replace(/s/g, "5").replace(/o/g, "0").replace(/[li|]/g, "1").replace(/b/g, "8") : token,
  );
}

/** Finds measurements in folded text. `text` keeps its length, so positions remain valid. */
export function findMeasures(text: string, ocr: boolean): Measure[] {
  const fixed = ocr ? repairDigits(text) : text;
  const found: Measure[] = [];
  /** Stretches already used, in order. */
  const taken: [number, number][] = [];
  for (const match of fixed.matchAll(LENGTH)) {
    const start = match.index;
    const end = start + match[0].length;
    taken.push([start, end]);
    if (match[4]) continue; // divided by body surface: another quantity
    const square = Boolean(match[3]);
    const factor = match[2] === "cm" ? (square ? 100 : 10) : 1;
    const values = match[1]!
      .split(/x+/)
      .map((part) => Number((toNumber(part.replace(/[^\d.,]/g, "")) * factor).toFixed(2)));
    found.push({
      start,
      end,
      values,
      kind: square ? "area" : "length",
      repaired: fixed.slice(start, end) !== text.slice(start, end),
    });
  }
  let next = 0;
  for (const match of fixed.matchAll(BARE)) {
    const start = match.index;
    while (next < taken.length && taken[next]![1] <= start) next++;
    if (next < taken.length && start >= taken[next]![0]) continue;
    found.push({ start, end: start + match[0].length, values: [toNumber(match[0])], kind: "bare", repaired: false });
  }
  return found.sort((a, b) => a.start - b.start);
}
