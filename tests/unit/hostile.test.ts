import type { PDFPageProxy } from "pdfjs-dist";
import { describe, expect, it } from "vitest";
import { toCsv, type Reviewed } from "../../src/core/export";
import { extractCandidates } from "../../src/core/extract";
import { Budget, LIMITS, ReportTooLargeError } from "../../src/core/limits";
import { judgeRow, unseenWords, wordInstead } from "../../src/core/labels";
import { findMeasures } from "../../src/core/measures";
import { sameNumbers, sameText } from "../../src/core/reread";
import { extractReport, resolve } from "../../src/core/resolve";
import { canonical, canonicalWord, trimEnd } from "../../src/core/text";
import type { Candidate, PageText } from "../../src/core/types";
import { inspectPage, needsOcr } from "../../src/pdf/inspect";
import { access, cmList, protocol, software } from "../fixtures/reports";
import { toPage } from "./helpers";

/** Each of these took minutes, or all the memory, before the fix. The bound is loose on purpose. */
const quick = (work: () => unknown) => {
  const start = performance.now();
  work();
  expect(performance.now() - start).toBeLessThan(2_000);
};

const candidate = (field: string, value: number): Candidate => ({
  field,
  value: [value],
  unit: "mm",
  raw: String(value),
  source: "native",
  confidence: 100,
  box: { page: 1, x0: 0, y0: 0, x1: 1, y1: 1 },
  warnings: [],
});

describe("crafted text does not block the thread", () => {
  it("long words", () => {
    quick(() => canonical("1".repeat(300_000)));
    quick(() => canonicalWord("anel".repeat(33_000)));
    quick(() => trimEnd(";".repeat(300_000) + "x", ";"));
    quick(() => extractCandidates([toPage([[[50, `Anel: 21,4 mm${";".repeat(40_000)}x`]]])]));
  });
  it("many numbers in one text", () => quick(() => findMeasures("1,5 ".repeat(100_000), false)));
  it("many candidates for one field", () => {
    const many = Array.from({ length: 60_000 }, (_, i) => i);
    quick(() => resolve(many.map((i) => candidate("annulus.area", i))));
    quick(() =>
      resolve([
        ...many.map((i) => candidate("cia.left.diameter", i)),
        ...many.map((i) => candidate("cia.left.mean", 60_000 - i)),
      ]),
    );
  });
  it("a page at the limit of words, all in different rows or all in one", () => {
    const page = (word: (i: number) => [number, number]): PageText => ({
      ...toPage([]),
      words: Array.from({ length: LIMITS.wordsPerPage }, (_, i) => {
        const [x0, y0] = word(i);
        return {
          text: i % 2 ? "Max:" : "9,5mm",
          x0,
          x1: x0 + 20,
          y0,
          y1: y0 + 10,
          page: 1,
          source: "native",
          confidence: 100,
        };
      }),
    });
    quick(() => extractCandidates([page((i) => [10, i * 12])]));
    quick(() => extractCandidates([page((i) => [i * 40, 10])]));
  });
  it("counts the text that OCR finds, without counting its page twice", () => {
    const budget = new Budget();
    for (let i = 0; i < LIMITS.pages; i++) budget.add(toPage([]));
    const page = toPage([[[10, "a ".repeat(LIMITS.wordsPerPage)]]]);
    budget.addText(page);
    expect(() => Array.from({ length: 20 }, () => budget.addText(page))).toThrow(ReportTooLargeError);
  });
  it("refuses a document over the limits", () => {
    const page = toPage([[[10, "a ".repeat(LIMITS.wordsPerPage + 1)]]]);
    expect(() => extractReport([page])).toThrow(ReportTooLargeError);
    expect(() => extractReport(Array.from({ length: LIMITS.pages + 1 }, () => toPage([])))).toThrow(
      ReportTooLargeError,
    );
  });
});

describe("scan detection", () => {
  const ops = Object.fromEntries(
    [
      "save",
      "restore",
      "transform",
      "paintFormXObjectBegin",
      "paintFormXObjectEnd",
      "beginAnnotation",
      "endAnnotation",
      "setTextRenderingMode",
      "showText",
      "paintImageXObject",
      "paintInlineImageXObject",
      "paintImageMaskXObject",
      "paintSolidColorImageMask",
      "paintImageXObjectRepeat",
      "paintImageMaskXObjectRepeat",
      "paintImageMaskXObjectGroup",
      "paintInlineImageXObjectGroup",
    ].map((name, i) => [name, i + 1]),
  );
  const inspect = (steps: [string, unknown?][]) =>
    inspectPage(
      {
        view: [0, 0, 600, 800],
        getViewport: () => ({ convertToPdfPoint: (x: number, y: number) => [x, 800 - y] }),
        getOperatorList: () =>
          Promise.resolve({
            fnArray: steps.map(([name]) => ops[name]),
            argsArray: steps.map(([, args]) => args ?? null),
          }),
      } as unknown as PDFPageProxy,
      ops,
    );
  const image = (name: string, matrix: number[], args?: unknown): [string, unknown?][] => [
    ["save"],
    ["transform", matrix],
    [name, args],
    ["restore"],
  ];
  const text = toPage([[[10, "um dois tres quatro cinco seis"]]]);
  const strips = [0, 200, 400, 600];

  it.each([
    ["one image", image("paintImageXObject", [600, 0, 0, 800, 0, 0])],
    ["a mask", image("paintImageMaskXObject", [600, 0, 0, 800, 0, 0])],
    ["strips", strips.flatMap((y) => image("paintImageXObject", [600, 0, 0, 200, 0, y]))],
    ["repeated strips", [["paintImageXObjectRepeat", ["img", 600, 200, strips.flatMap((y) => [0, y])]]]],
    ["repeated masks", [["paintImageMaskXObjectRepeat", ["img", 600, 0, 0, 200, strips.flatMap((y) => [0, y])]]]],
    [
      "a group of masks",
      [["paintImageMaskXObjectGroup", [strips.map((y) => ({ transform: [600, 0, 0, 200, 0, y] }))]]],
    ],
    [
      "an annotation",
      [
        ["transform", [0.01, 0, 0, 0.01, 0, 0]],
        ["beginAnnotation", ["id", [0, 0, 600, 800], [600, 0, 0, 800, 0, 0], [1, 0, 0, 1, 0, 0]]],
        ["paintImageXObject"],
        ["endAnnotation"],
      ],
    ],
    [
      "a broken matrix",
      image("paintImageXObject", [1e200, 1e200, 1e200, 1e200, 0, 0]).concat(
        image("paintImageXObject", [Infinity, 0, 0, 1, 0, 0]),
      ),
    ],
  ] as [string, [string, unknown?][]][])("%s over the page is a scan", async (_, steps) => {
    expect(needsOcr(text, await inspect(steps))).toBe(true);
  });
  it("invisible text is not trusted, invisible blanks are harmless", async () => {
    const hidden = (unicode: string) =>
      inspect([
        ["setTextRenderingMode", [3]],
        ["showText", [[{ unicode }]]],
      ]);
    expect(needsOcr(text, await hidden("a"))).toBe(true);
    expect(needsOcr(text, await hidden(" "))).toBe(false);
  });
  it("a page full of figures with captions beside them is no scan", async () => {
    const found = await inspect(
      [0, 400].flatMap((y) => [0, 300].flatMap((x) => image("paintImageXObject", [300, 0, 0, 355, x, y]))),
    );
    expect(found.imageShare).toBeGreaterThan(0.7);
    expect(needsOcr(text, found)).toBe(false);
  });
  it("logos and overlapping images do not make a scan", async () => {
    const logo = image("paintImageXObject", [300, 0, 0, 400, 0, 0]);
    const found = await inspect([...logo, ...logo, ...logo, ...logo]);
    expect(found.imageShare).toBeCloseTo(0.25);
    expect(needsOcr(text, found)).toBe(false);
  });
});

describe("second reading of native values", () => {
  it("needs every number whole", () => {
    expect(sameNumbers("29,5 x 23 mm", "tros: 29,5x23 mm (di")).toBe(true);
    expect(sameNumbers("7 mm", "27 mm")).toBe(false);
    expect(sameNumbers("515 mm²", "Area: 815 mm2")).toBe(false);
  });
  it("forgives letters, not numbers", () => {
    expect(sameText("com calcificações", "com calcificagoes")).toBe(true);
    expect(sameText("LAO 7º CRAN 3º", "tion): LAO 7° CRAN 3°")).toBe(true);
    expect(sameText("LAO 7º CRAN 3º", "LAO 1º CRAN 3º")).toBe(false);
    expect(sameText("Severe", "Mild")).toBe(false);
  });
  it.each([
    ["LAO 7º CRAN 3º", "RAO 7º CRAN 3º"],
    ["LAO 7º CRAN 3º", "LAO 7º CAUD 3º"],
    ["LAO 7º CRAN 3º", "LAO 3º CRAN 7º"],
    ["LAO 1 CRAN 2", "LAO 10 CRAN 20"],
    ["com calcificações", "sem calcificações"],
    ["tricúspide", "bicúspide"],
    ["sístole", "diástole"],
    ["Tricuspid", "Bicuspid"],
  ])("does not take %s for %s", (first, second) => expect(sameText(first, second)).toBe(false));
  it("counts each number seen once, in order", () => {
    expect(sameNumbers("23 x 23 mm", "23 x 29 mm")).toBe(false);
    expect(sameNumbers("23 x 29 mm", "29 x 23 mm")).toBe(false);
    expect(sameNumbers("23 x 23 mm", "Anel: 23 x 23 mm")).toBe(true);
  });
  it("compares the unit", () => {
    expect(sameNumbers("4,6 cm", "4,6 mm")).toBe(false);
    expect(sameNumbers("4,6 cm", "4,6")).toBe(false);
    expect(sameNumbers("4120", "valvar: 4120")).toBe(true);
  });
  it("compares the decimal mark", () => {
    expect(sameNumbers("1,4 cm", "14 cm")).toBe(false);
    expect(sameNumbers("14 mm", "1.4 mm")).toBe(false);
    expect(sameNumbers("1,4 cm", "1.4 cm")).toBe(true);
  });
});

it("a result already given does not change when a warning arrives", () => {
  const late = { ...candidate("sinusHeight", 18.5), warnings: ["first"] };
  const given = resolve([late]).find((f) => f.field === "sinusHeight")!;
  late.warnings.push("late");
  expect(given.best?.warnings).toEqual(["first"]);
});

it("CSV leaves no formula after any separator", () => {
  const row: Reviewed = {
    field: "rcaHeight",
    status: "found",
    others: [],
    final: '21,=1+1;+2\t@x"-3\n＝4',
    reviewed: false,
  };
  const cell = toCsv([row]).split("\r\n")[1]!.split('";"')[2]!;
  expect(cell).toBe(`21,'=1+1;'+2\t'@x""'-3\n'＝4`);
});

describe("label words", () => {
  it("every native value knows the words that chose its field", () => {
    for (const lines of [protocol, cmList, software, access])
      for (const c of extractCandidates([toPage(lines)])) expect(c.label?.length, c.field).toBeGreaterThan(0);
  });
  it.each([
    [protocol, "rcaHeight", /direita/],
    [protocol, "annulus.areaDerived", /derivado/],
    [software, "sinus.left", /Left.*|Sinus/],
    [software, "stj.max", /Max/],
    [access, "cia.right.min", /Right/],
    [access, "cia.left.calcification", /Left/],
  ])("keeps the side, the heading and the kind (%#)", (lines, field, word) => {
    const found = extractCandidates([toPage(lines)]).filter((c) => c.field === field);
    expect(found.length).toBeGreaterThan(0);
    for (const c of found) expect(c.label!.map((w) => w.text).join(" ")).toMatch(word);
  });
  const line = (...cells: [number, string][]) => toPage([cells]).words;
  const instead = (native: string, shown: string) => wordInstead(line([10, native])[0]!, line([10, shown]), 14);
  it("forgives a letter, not another word", () => {
    expect(instead("aórtico", "aortlco")).toBeNull();
    expect(instead("direita", "esquerda")).toBe("esquerda");
    expect(instead("ascendente", "descendente")).not.toBeNull();
    expect(instead("LCA", "RCA")).not.toBeNull();
    expect(instead("Min:", "Max:")).not.toBeNull();
  });
  it("of two opposites close together, the nearest counts", () => {
    const [max] = line([10, "Max"], [30, "Min"]);
    expect(wordInstead(max!, line([10, "Min"], [30, "Max"]), 14)).not.toBeNull();
    expect(wordInstead(max!, line([12, "Max"], [32, "Min"]), 14)).toBeNull();
  });
  it.each(["Altura", "superficial", "descendente", "perímetro", "avg", "non", "Left", "arco", "stent"])(
    "sees that only the picture has %s",
    (word) => {
      const shown = line([10, word], [120, "seio"]);
      expect(unseenWords(shown, line([120, "seio"]), 0, 300, 14)).toEqual([word]);
      expect(unseenWords(shown, shown, 0, 300, 14)).toEqual([]);
    },
  );
  it("a close look that confirms the label does not hide a word further along the row", async () => {
    const native = line([10, "Femoral"], [60, "direita"]);
    const row = { label: native, native, from: 0, to: 400, drift: 14 };
    const close = [() => Promise.resolve(native)];
    const far = line([200, "superficial"]);
    const none = () => Promise.resolve([]);
    // The row was misread, so the label is only confirmed by the close look.
    expect(await judgeRow(row, far, { whole: none, close })).toMatch(/superficial/);
    expect(await judgeRow(row, [], { whole: () => Promise.resolve(far), close })).toMatch(/superficial/);
    expect(await judgeRow(row, [], { whole: none, close })).toBeNull();
    expect(await judgeRow(row, [], { whole: none, close: [none] })).toMatch(/No lugar de/);
  });
  it("a label glued to its value is still a label", () => {
    const [phase] = extractCandidates([toPage([[[10, "Fase:75%"]]])]);
    expect(phase).toMatchObject({ field: "phase", value: [75] });
    expect(phase!.label).toHaveLength(1);
  });
  it("the noun of a calcification grade is part of the label", () => {
    const found = extractCandidates([toPage([[[10, "Valva aórtica com calcificações importantes."]]])]);
    const label = found.find((c) => c.field === "valveCalcification")!.label!.map((w) => w.text);
    expect(label).toContain("calcificações");
  });
  it("a repeated word does not pile up", () => {
    const page = toPage([[[10, "Anel area " + "derived 10mm ".repeat(2_000)]]]);
    quick(() => {
      for (const c of extractCandidates([page])) expect(c.label!.length).toBeLessThan(20);
    });
  });
});
