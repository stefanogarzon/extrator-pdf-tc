import { limitWarning } from "./extract";
import { toRows } from "./layout";
import { angleText } from "./phrases";
import { fold } from "./text";
import type { Box, Candidate, PageText } from "./types";

export interface FigureRegion {
  field: string;
  box: Box;
}

const CAPTIONS: [string, RegExp][] = [
  ["angle.coplanar", /\b(deployment angle|3-cusp view)\b/],
  ["angle.overlap", /\bcusp overlap view\b/],
];

/** 3mensio prints two columns of figures, each under its caption. */
export function figureRegions(page: PageText): FigureRegion[] {
  if (page.source === "ocr") return [];
  const rows = toRows(page);
  const half = page.width / 2;
  return rows.flatMap((row) =>
    [0, 1].flatMap((column) => {
      const words = row.words.filter((w) => Number((w.x0 + w.x1) / 2 > half) === column);
      const caption = fold(words.map((w) => w.text).join(" "));
      const match = CAPTIONS.find(([, pattern]) => pattern.test(caption));
      if (!match) return [];
      const top = Math.max(...words.map((w) => w.y1)) + 2;
      const next = rows
        .flatMap((r) => r.words)
        .filter((w) => w.y0 > top + 100)
        .map((w) => w.y0);
      return [
        {
          field: match[0],
          box: {
            page: page.page,
            x0: column * half,
            x1: (column + 1) * half,
            y0: top,
            y1: Math.min(top + 310, page.height, ...next),
          },
        },
      ];
    }),
  );
}

/** One "LAO: 9°" label of a figure, with its number read at different sizes. */
export interface AngleReading {
  name: string;
  values: string[];
  confidence: number;
  box: Box;
}

/** A majority is not enough: a soft 8 was read as 2 three times out of four. */
export const agreement = (values: string[]) => values.length >= 3 && new Set(values).size === 1;

export const ANGLE_LABEL = /^(lao|rao|cranial|caudal)\b/;

/** Joins the two angles burnt into a figure. Both are needed; half an angle is worth nothing. */
export function figureAngle(region: FigureRegion, readings: AngleReading[]): Candidate[] {
  const usable = readings.filter((r) => r.values.length > 0);
  const lateral = usable.filter((r) => /^[lr]ao/.test(r.name));
  const tilt = usable.filter((r) => /^c/.test(r.name));
  return lateral.flatMap((a) =>
    tilt.map((b): Candidate => {
      const value = angleText(a.name, a.values[0]!, b.name, b.values[0]!);
      const warnings = [a, b].flatMap((r) => [
        ...(agreement(r.values) ? [] : [`Leituras de ${r.name.toUpperCase()}: ${r.values.join(", ")}`]),
        ...limitWarning(region.field, [Number(r.values[0])]),
      ]);
      return {
        field: region.field,
        value,
        unit: "°",
        raw: value,
        source: "ocr",
        warnings,
        confidence: Math.min(a.confidence, b.confidence),
        box: {
          page: a.box.page,
          x0: Math.min(a.box.x0, b.box.x0),
          y0: Math.min(a.box.y0, b.box.y0),
          x1: Math.max(a.box.x1, b.box.x1),
          y1: Math.max(a.box.y1, b.box.y1),
        },
      };
    }),
  );
}
