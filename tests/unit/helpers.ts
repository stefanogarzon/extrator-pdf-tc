import { resolve } from "../../src/core/resolve";
import { extractCandidates } from "../../src/core/extract";
import type { FieldResult, PageText, Source, Word } from "../../src/core/types";
import type { Line } from "../fixtures/reports";

const CHAR = 5;
const HEIGHT = 10;

export function toPage(lines: Line[], source: Source = "native", slope = 0): PageText {
  const words: Word[] = lines.flatMap((line, row) =>
    line.flatMap(([x, text]) =>
      [...text.matchAll(/\S+/g)].map((m) => {
        const x0 = x + m.index * CHAR;
        const y1 = 40 + row * 15 + slope * x0;
        return {
          text: m[0],
          x0,
          x1: x0 + m[0].length * CHAR,
          y0: y1 - HEIGHT,
          y1,
          page: 1,
          source,
          confidence: source === "ocr" ? 90 : 100,
        };
      }),
    ),
  );
  return { page: 1, width: 595, height: 842, source, words, slope };
}

export const read = (lines: Line[], source?: Source, slope?: number): FieldResult[] =>
  resolve(extractCandidates([toPage(lines, source, slope)]));

export const values = (results: FieldResult[]) =>
  Object.fromEntries(results.filter((r) => r.best).map((r) => [r.field, r.best!.value]));
