import { describe, expect, it } from "vitest";
import { toCsv, toText, type Reviewed } from "../../src/core/export";
import { agreement, figureAngle } from "../../src/core/figures";
import { findMeasures } from "../../src/core/measures";
import { sameDigits } from "../../src/core/reread";
import { canonicalWord, fold } from "../../src/core/text";

const measure = (text: string, ocr = false) => findMeasures(fold(text), ocr).map((m) => [m.kind, ...m.values]);

describe("measures", () => {
  it("normalises units and decimal marks", () => {
    expect(measure("2,6 x 2,2 cm")).toEqual([["length", 26, 22]]);
    expect(measure("4,6 cm²")).toEqual([["area", 460]]);
    expect(measure("454mm2/80mm")).toEqual([
      ["area", 454],
      ["length", 80],
    ]);
    expect(measure("44.1 mm")).toEqual([["length", 44.1]]);
  });
  it("ignores values indexed to body surface", () => expect(measure("0,6 cm²/m²")).toEqual([]));
  it("accepts repeated letters from OCR", () =>
    expect(measure("21,7xx21,5mmmm", true)).toEqual([["length", 21.7, 21.5]]));
});

describe("fuzzy words", () => {
  it("corrects anchors", () => {
    expect(canonicalWord("perimetr0")).toBe("perimetro");
    expect(canonicalWord("sinotubuiar")).toBe("sinotubular");
  });
  it("never corrects towards a side, nor between two equally close words", () => {
    expect(canonicalWord("direlta")).toBe("direlta");
    expect(canonicalWord("escendente")).toBe("escendente");
    expect(canonicalWord("descendente")).toBe("descendente");
  });
});

describe("second reading", () => {
  it("compares digits, not units", () => {
    expect(sameDigits("454mm2", "454mm²")).toBe(true);
    expect(sameDigits("23,7x22,2mm", "23,7x222mm")).toBe(true);
    expect(sameDigits("465mm2", "485mm2")).toBe(false);
    expect(sameDigits("16,6mm", "")).toBe(false);
  });
  it("needs unanimous angle readings", () => {
    expect(agreement(["9", "9", "9"])).toBe(true);
    expect(agreement(["2", "2", "2", "8"])).toBe(false);
    expect(agreement(["9", "9"])).toBe(false);
  });
  it("gives no angle when only one half was read", () => {
    const box = { page: 1, x0: 0, y0: 0, x1: 1, y1: 1 };
    expect(
      figureAngle({ field: "angle.overlap", box }, [{ name: "rao", values: ["9", "9", "9"], confidence: 90, box }]),
    ).toEqual([]);
  });
});

describe("export", () => {
  const row: Reviewed = { field: "rcaHeight", status: "confirm", others: [], final: "=1+1", reviewed: false };
  it("neutralises spreadsheet formulas and marks unreviewed values", () => {
    expect(toCsv([row])).toContain(`"'=1+1"`);
    expect(toText([row])).toContain("(não conferido)");
  });
});
