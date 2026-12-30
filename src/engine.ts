import * as pdfjs from "pdfjs-dist";
import { asset } from "./assets";
import { ANGLE_LABEL, figureAngle, figureRegions, type AngleReading, type FigureRegion } from "./core/figures";
import { extractCandidates } from "./core/extract";
import { unseenWords, wordInstead } from "./core/labels";
import { boxOf } from "./core/layout";
import { Budget, LIMITS, ReportTooLargeError } from "./core/limits";
import { sameDigits, sameNumbers, sameText } from "./core/reread";
import { resolve } from "./core/resolve";
import { fold } from "./core/text";
import type { Box, Candidate, FieldResult, PageText, Word } from "./core/types";
import { crop, CROP_MARGIN, OCR_SCALE, readIsolated, recognise, rereadDigits } from "./ocr";
import { inspectPage, needsOcr } from "./pdf/inspect";
import { readTextLayer } from "./pdf/native";

export interface Progress {
  fields: FieldResult[];
  message: string;
  done: boolean;
}

export async function openPdf(data: ArrayBuffer): Promise<pdfjs.PDFDocumentProxy> {
  pdfjs.GlobalWorkerOptions.workerSrc = asset("pdfjs/pdf.worker.min.mjs");
  return pdfjs.getDocument({
    data,
    cMapUrl: asset("pdfjs/cmaps/"),
    standardFontDataUrl: asset("pdfjs/standard_fonts/"),
    wasmUrl: asset("pdfjs/wasm/"),
    iccUrl: asset("pdfjs/iccs/"),
  }).promise;
}

export async function renderPage(
  doc: pdfjs.PDFDocumentProxy,
  number: number,
  scale: number,
): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(number);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, viewport }).promise;
  return canvas;
}

interface Picture {
  canvas: HTMLCanvasElement;
  scale: number;
}

/** 300 dpi, or less when the page is declared so large that the picture would not fit in memory. */
async function renderForOcr(doc: pdfjs.PDFDocumentProxy, number: number): Promise<Picture> {
  const { width, height } = (await doc.getPage(number)).getViewport({ scale: 1 });
  const scale = Math.min(OCR_SCALE, 5_000 / Math.max(width, height));
  return { canvas: await renderPage(doc, number, scale), scale };
}

async function checkDigits(
  { canvas, scale }: Picture,
  candidates: Candidate[],
  /** Shared by all the pages of a document. */
  rereads: { left: number },
  cancelled: () => boolean,
): Promise<void> {
  const seen = new Map<string, string>();
  for (const c of candidates) {
    if (cancelled()) return;
    if (typeof c.value === "string") continue;
    const id = JSON.stringify(c.box);
    if (!seen.has(id)) {
      if (rereads.left <= 0) {
        c.warnings.push("Sem segunda leitura");
        continue;
      }
      rereads.left--;
      seen.set(id, await rereadDigits(crop(canvas, scale, c.box, 2, 2)));
    }
    const second = seen.get(id)!;
    if (!sameDigits(c.raw, second)) c.warnings.push(second ? `Segunda leitura: ${second}` : "Segunda leitura vazia");
  }
}

/** More than any report has. What exceeds it is left as doubtful instead of keeping the OCR busy for hours. */
const MAX_CHECKS = 400;
const MAX_FIGURES = 12;

/** The place of a word inside its line is an estimate; its picture may be this far to either side. */
const DRIFT = 14;

/** Words that the page shows in an area. */
async function readArea({ canvas, scale }: Picture, area: Box, zoom: number): Promise<Word[]> {
  const margin = CROP_MARGIN / (scale * zoom);
  const text = await recognise(crop(canvas, scale, area, zoom, 2), area.page, {
    scale: scale * zoom,
    offsetX: Math.max(0, area.x0 - 2) - margin,
    offsetY: Math.max(0, area.y0 - 2) - margin,
    block: true,
  });
  return text.words;
}

const textNear = (words: Word[], box: { x0: number; x1: number }) =>
  words
    .filter((w) => w.x1 > box.x0 - DRIFT && w.x0 < box.x1 + DRIFT)
    .map((w) => w.text)
    .join(" ");

const widen = (box: Box, side: number): Box => ({ ...box, x0: Math.max(0, box.x0 - side), x1: box.x1 + side });

/** Reads what the page shows at the place of a value. Numbers further away belong to other values. */
const readPlace = async (picture: Picture, box: Box, side: number, zoom: number) =>
  textNear(await readArea(picture, widen(box, side), zoom), box);

const NOT_COMPARED = "Não comparado com a imagem da página";

/**
 * Compares the words that chose each field with the picture, a row at a time. A right number under a
 * label that the page does not show is a wrong value. The picture must show every word of the label,
 * the nearest of two opposites must be the same, and no other deciding word may stand among them.
 */
async function checkLabels(
  doc: pdfjs.PDFDocumentProxy,
  pages: PageText[],
  candidates: Candidate[],
  cancelled: () => boolean,
): Promise<void> {
  let left = MAX_CHECKS;
  for (const page of pages) {
    const mine = candidates.filter((c) => c.box.page === page.page);
    if (!mine.length) continue;
    const picture = await renderForOcr(doc, page.page);
    const rows = new Map<string, { native: Word[]; shown: Word[] }>();
    const verdicts = new Map<string, string | null>();

    const compareRow = async (label: Word[], value: Box): Promise<string | null> => {
      const box = boxOf(label);
      const id = `${Math.round(box.y0)} ${Math.round(box.y1)}`;
      let row = rows.get(id);
      if (!row) {
        row = {
          native: page.words.filter((w) => w.y0 < box.y1 && w.y1 > box.y0),
          shown: await readArea(picture, { ...box, x0: 0, x1: page.width }, 1),
        };
        rows.set(id, row);
      }
      const { native, shown } = row;
      const beside = value.y0 < box.y1 && value.y1 > box.y0 && value.x1 > box.x1;
      const next = Math.min(page.width, ...native.filter((w) => w.x0 >= box.x1).map((w) => w.x0));
      const from = box.x0 - 60;
      const to = beside ? Math.max(box.x1, value.x0) : next;
      const key = `${id} ${from} ${to} ${label.map((w) => w.x0).join(" ")}`;
      const before = verdicts.get(key);
      if (before !== undefined) return before;
      left--;
      let verdict: string | null = null;
      for (const look of [
        () => shown,
        () => readArea(picture, widen(box, 60), 1),
        () => readArea(picture, widen(box, DRIFT), 2),
        () => readArea(picture, widen(box, 60), 1.5),
        () => readArea(picture, widen(box, 4), 1.5),
        () => readArea(picture, widen(box, 4), 0.7),
      ]) {
        const words = await look();
        const problem = label
          .map((w) => ({ w, instead: wordInstead(w, words, DRIFT) }))
          .find(({ instead }) => instead !== null);
        if (problem) {
          verdict ??= `No lugar de "${problem.w.text.slice(0, 30)}" a imagem da página mostra: ${problem.instead!.slice(0, 60)}`;
          continue;
        }
        const extra = unseenWords(words, native, from, to, DRIFT);
        verdict = extra.length ? `Só a imagem da página mostra: ${extra.join(" ").slice(0, 60)}` : null;
        break;
      }
      verdicts.set(key, verdict);
      return verdict;
    };

    for (const c of mine) {
      if (cancelled()) return;
      const label = c.label ?? [];
      // A text value such as "non-ECG" is its own label, and its letters were already compared.
      if (left <= 0 || (!label.length && typeof c.value !== "string")) {
        c.warnings.push(NOT_COMPARED);
        continue;
      }
      const lines = new Map<number, Word[]>();
      for (const word of label) {
        const y = Math.round(word.y1);
        lines.set(y, [...(lines.get(y) ?? []), word]);
      }
      for (const line of lines.values()) {
        const verdict = await compareRow(line, c.box);
        if (!verdict) continue;
        c.warnings.push(verdict);
        break;
      }
    }
  }
}

/**
 * Compares native values with what the page shows. The text layer can hold text that is covered, drawn
 * in white or mapped to other characters; then the picture disagrees and the value becomes ambiguous.
 * Returns false when the OCR engine does not work.
 */
async function checkNative(
  doc: pdfjs.PDFDocumentProxy,
  candidates: Candidate[],
  cancelled: () => boolean,
): Promise<boolean> {
  const boxes = new Map<string, Candidate[]>();
  for (const c of candidates) {
    const id = JSON.stringify([c.box, typeof c.value === "string"]);
    const same = boxes.get(id);
    if (same) same.push(c);
    else boxes.set(id, [c]);
  }
  const groups = [...boxes.values()].sort((a, b) => a[0]!.box.page - b[0]!.box.page);
  const doubt = (group: Candidate[], warning: string) => {
    for (const c of group) c.warnings.push(warning);
  };
  let shown: (Picture & { page: number }) | undefined;
  for (const [index, group] of groups.entries()) {
    if (cancelled()) return true;
    const { box, raw, value } = group[0]!;
    if (index >= MAX_CHECKS) {
      doubt(group, NOT_COMPARED);
      continue;
    }
    try {
      if (shown?.page !== box.page) shown = { page: box.page, ...(await renderForOcr(doc, box.page)) };
      const words = typeof value === "string";
      let agrees = false;
      let second = "";
      // Most values agree at the first look. The others get different views before being called doubtful.
      for (const [side, zoom] of [
        [DRIFT, 1],
        [DRIFT, 2],
        [80, 1],
        [80, 1.5],
        [5, 2],
        [5, 0.7],
      ] as const) {
        const reading = await readPlace(shown, box, side, zoom);
        second ||= reading;
        agrees = words ? sameText(raw, reading) : sameNumbers(raw, reading);
        if (agrees) break;
      }
      if (!agrees) doubt(group, `A imagem da página mostra: ${second.slice(0, 60) || "nada legível"}`);
    } catch {
      return false;
    }
  }
  return true;
}

async function readFigure({ canvas, scale }: Picture, region: FigureRegion): Promise<Candidate[]> {
  const margin = CROP_MARGIN / scale;
  const text = await recognise(crop(canvas, scale, region.box, 1, 0), region.box.page, {
    scale,
    offsetX: region.box.x0 - margin,
    offsetY: region.box.y0 - margin,
    sparse: true,
  });
  const readings: AngleReading[] = [];
  for (const word of text.words) {
    const name = ANGLE_LABEL.exec(fold(word.text))?.[1];
    if (!name) continue;
    // The number sits right of its label, on the same baseline.
    const box = {
      page: word.page,
      x0: word.x1 + 1,
      x1: Math.min(word.x1 + 34, region.box.x1),
      y0: word.y1 - 10,
      y1: word.y1 + 2,
    };
    const values = await readIsolated((zoom) => crop(canvas, scale, box, zoom, 0, 0));
    readings.push({ name, values, confidence: word.confidence, box: { ...box, x0: word.x0 } });
  }
  return figureAngle(region, readings);
}

/**
 * Native text answers at once. It is then compared with the page, and OCR pages and figures are added as
 * they finish, so a status can still change until `done`.
 */
export async function readReport(
  doc: pdfjs.PDFDocumentProxy,
  report: (progress: Progress) => void = () => undefined,
  cancelled: () => boolean = () => false,
): Promise<FieldResult[]> {
  if (doc.numPages > LIMITS.pages) throw new ReportTooLargeError();
  const budget = new Budget();
  const native: PageText[] = [];
  const scans: number[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const text = await readTextLayer(page);
    budget.add(text);
    if (needsOcr(text, await inspectPage(page, pdfjs.OPS))) scans.push(n);
    else native.push(text);
  }
  const candidates = extractCandidates(native);
  const regions = native.flatMap(figureRegions).slice(0, MAX_FIGURES);
  const figurePages = [...new Set(regions.map((r) => r.box.page))];
  const total = scans.length + figurePages.length;
  let step = 0;
  const tell = (message: string, done = false) => report({ fields: resolve(candidates), message, done });
  tell("Texto lido. Comparando com a imagem…");
  let ocrWorks = await checkNative(doc, candidates, cancelled);
  try {
    if (ocrWorks) await checkLabels(doc, native, candidates, cancelled);
  } catch {
    ocrWorks = false;
  }
  // Without OCR the text values are still useful, but none of them is certain.
  if (!ocrWorks) for (const c of candidates) if (!c.warnings.includes(NOT_COMPARED)) c.warnings.push(NOT_COMPARED);
  if (cancelled()) return [];

  const rereads = { left: MAX_CHECKS };
  for (const n of scans) {
    if (cancelled()) return [];
    tell(`OCR: ${++step} de ${total}`);
    const picture = await renderForOcr(doc, n);
    const text = await recognise(picture.canvas, n, { scale: picture.scale });
    budget.addText(text);
    const found = extractCandidates([text]);
    await checkDigits(picture, found, rereads, cancelled);
    candidates.push(...found);
  }
  for (const n of ocrWorks ? figurePages : []) {
    if (cancelled()) return [];
    tell(`OCR: ${++step} de ${total}`);
    const picture = await renderForOcr(doc, n);
    for (const region of regions.filter((r) => r.box.page === n)) {
      if (cancelled()) return [];
      candidates.push(...(await readFigure(picture, region)));
    }
  }
  const fields = resolve(candidates);
  report({ fields, message: "Pronto", done: true });
  return fields;
}

/** Opens, reads and closes a PDF. Fields read by OCR come as `confirm` or `ambiguous`: a person must check them. */
export async function extractFromPdf(
  data: ArrayBuffer,
  onProgress?: (progress: Progress) => void,
): Promise<FieldResult[]> {
  const doc = await openPdf(data);
  try {
    return await readReport(doc, onProgress);
  } finally {
    await doc.loadingTask.destroy();
  }
}
