import { describe, expect, it } from "vitest";
import { access, cmList, expected, protocol, scanned, software } from "../fixtures/reports";
import { read, values } from "./helpers";

describe("whole reports", () => {
  it.each([
    ["cmList", cmList],
    ["protocol", protocol],
    ["software", software],
    ["access", access],
  ] as const)("%s: every value, and nothing else", (name, lines) => {
    const results = read([...lines]);
    expect(values(results)).toEqual(expected[name]);
    expect(results.filter((r) => r.status === "ambiguous")).toEqual([]);
  });

  it("scanned: tilted rows still pair label and value, and all ask for confirmation", () => {
    const results = read(scanned, "ocr", -0.028);
    expect(values(results)).toEqual(expected.scanned);
    expect(new Set(results.filter((r) => r.best).map((r) => r.status))).toEqual(new Set(["confirm"]));
  });
});

describe("binding", () => {
  const one = (text: string) => values(read([[[50, text]]]));

  it("reads prose with several structures in one sentence", () => {
    expect(one("Anel valvar de 27 x 23 mm, área de 470 mm² e perímetro de 78 mm; VSVE de 28 x 22 mm.")).toEqual({
      "annulus.min": [23],
      "annulus.max": [27],
      "annulus.area": [470],
      "annulus.perimeter": [78],
      "lvot.min": [22],
      "lvot.max": [28],
    });
  });
  it("does not take a calcification or a nodule for the size of the structure", () => {
    expect(one("Anel valvar com calcificação de 5 mm.")).toEqual({});
  });
  it("leaves an empty label empty instead of taking the next row", () => {
    expect(
      values(
        read([
          [[50, "Membranous Septum Length"]],
          [
            [50, "LVOT Ø:"],
            [150, "24.1 mm"],
          ],
        ]),
      ),
    ).toEqual({ "lvot.diameter": [24.1] });
  });
  it("shows both values when the report brings two for one field", () => {
    const [result] = read([
      [[50, "Altura do seio de Valsalva: 18 mm"]],
      [[50, "Altura do seio de Valsalva: 21 mm"]],
    ]).filter((r) => r.best);
    expect(result).toMatchObject({ status: "ambiguous", best: { value: [18] }, others: [{ value: [21] }] });
  });
  it("does not guess the side of an artery", () => {
    expect(one("Artéria ilíaca externa: 7 mm")).toEqual({});
  });
});

describe("OCR readings", () => {
  const ocr = (text: string) => read([[[50, text]]], "ocr").find((r) => r.best)!;
  it("suggests the lost comma without applying it", () => {
    expect(ocr("Altura do seio de Valsalva: 195 mm")).toMatchObject({
      status: "ambiguous",
      best: { value: [195], warnings: ["Pode ser 19,5"] },
    });
  });
  it("keeps the area an area when OCR spoils the unit", () => {
    const both = (text: string) => read([[[50, text]]], "ocr").filter((r) => r.best);
    expect(both("Área/perímetro do anel 447mMm?2/76mm")).toMatchObject([
      { field: "annulus.area", best: { value: [447] } },
      { field: "annulus.perimeter", best: { value: [76] } },
    ]);
    expect(both("Área/perímetro do anel 447mm/76mm")).toMatchObject([
      { field: "annulus.area", status: "ambiguous", best: { value: [447], warnings: ["Área lida sem mm²"] } },
      { field: "annulus.perimeter", status: "confirm", best: { value: [76] } },
    ]);
  });
  it("marks a repaired digit", () => {
    expect(ocr("Junção sinotubular: 29,Sx28mm")).toMatchObject({ status: "ambiguous", field: "stj.min" });
  });
  it("accepts glued and misspelt labels", () => {
    expect(ocr("Raizaortasístole 32,1x30,8mm")).toMatchObject({ field: "sinus.diameters" });
    expect(ocr("Perimetr0 do ane1: 78 mm")).toMatchObject({ field: "annulus.perimeter" });
  });
});
