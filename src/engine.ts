import * as pdfjs from "pdfjs-dist";
import { asset } from "./assets";
import { ANGLE_LABEL, figureAngle, figureRegions, type AngleReading, type FigureRegion } from "./core/figures";
import { extractCandidates } from "./core/extract";
import { sameDigits } from "./core/reread";
import { resolve } from "./core/resolve";
import { fold } from "./core/text";
import type { Candidate, FieldResult, PageText } from "./core/types";
import { crop, CROP_MARGIN, OCR_SCALE, readIsolated, recognise, rereadDigits } from "./ocr";
import { largestImageShare, needsOcr, readTextLayer } from "./pdf/native";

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

async function checkDigits(canvas: HTMLCanvasElement, candidates: Candidate[]): Promise<void> {
  const seen = new Map<string, string>();
  for (const c of candidates) {
    if (typeof c.value === "string") continue;
    const id = JSON.stringify(c.box);
    if (!seen.has(id)) seen.set(id, await rereadDigits(crop(canvas, OCR_SCALE, c.box, 2, 2)));
    const second = seen.get(id)!;
    if (!sameDigits(c.raw, second)) c.warnings.push(second ? `Segunda leitura: ${second}` : "Segunda leitura vazia");
  }
}

async function readFigure(canvas: HTMLCanvasElement, region: FigureRegion): Promise<Candidate[]> {
  const margin = CROP_MARGIN / OCR_SCALE;
  const text = await recognise(crop(canvas, OCR_SCALE, region.box, 1, 0), region.box.page, {
    scale: OCR_SCALE,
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
    const values = await readIsolated((zoom) => crop(canvas, OCR_SCALE, box, zoom, 0, 0));
    readings.push({ name, values, confidence: word.confidence, box: { ...box, x0: word.x0 } });
  }
  return figureAngle(region, readings);
}

/** Native text answers at once; OCR pages and figures are added as they finish. */
export async function readReport(
  doc: pdfjs.PDFDocumentProxy,
  report: (progress: Progress) => void = () => undefined,
  cancelled: () => boolean = () => false,
): Promise<FieldResult[]> {
  const native: PageText[] = [];
  const scans: number[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const text = await readTextLayer(page);
    if (needsOcr(text, await largestImageShare(page, pdfjs.OPS))) scans.push(n);
    else native.push(text);
  }
  const candidates = extractCandidates(native);
  const regions = native.flatMap(figureRegions);
  const figurePages = [...new Set(regions.map((r) => r.box.page))];
  const total = scans.length + figurePages.length;
  let step = 0;
  const tell = (message: string, done = false) => report({ fields: resolve(candidates), message, done });
  tell(total ? "Texto lido. Iniciando OCR…" : "Pronto", total === 0);

  for (const n of scans) {
    if (cancelled()) return [];
    tell(`OCR: ${++step} de ${total}`);
    const canvas = await renderPage(doc, n, OCR_SCALE);
    const found = extractCandidates([await recognise(canvas, n, { scale: OCR_SCALE })]);
    await checkDigits(canvas, found);
    candidates.push(...found);
  }
  for (const n of figurePages) {
    if (cancelled()) return [];
    tell(`OCR: ${++step} de ${total}`);
    const canvas = await renderPage(doc, n, OCR_SCALE);
    for (const region of regions.filter((r) => r.box.page === n))
      candidates.push(...(await readFigure(canvas, region)));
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
