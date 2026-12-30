import { createWorker, PSM, type Worker } from "tesseract.js";
import { asset } from "./assets";
import type { Box, PageText, Word } from "./core/types";

export const OCR_SCALE = 300 / 72;

let worker: Promise<Worker> | undefined;

const START_TIMEOUT = 30_000;

/** One fixed engine build and one fixed model, both served by the app itself. */
function getWorker(): Promise<Worker> {
  if (worker) return worker;
  const started = createWorker("por", 1, {
    workerPath: asset("tesseract/worker.min.js"),
    corePath: asset("tesseract/tesseract-core-simd-lstm.wasm.js"),
    langPath: asset("tesseract"),
    workerBlobURL: false,
    cacheMethod: "none",
  });
  // A missing file can leave the engine silent for ever instead of failing.
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("O OCR não iniciou")), START_TIMEOUT);
  });
  const attempt = Promise.race([started, late]).finally(() => clearTimeout(timer));
  worker = attempt;
  // The next file tries again.
  attempt.catch(() => {
    if (worker === attempt) worker = undefined;
  });
  return attempt;
}

/** Frees the OCR engine. The next scan starts it again. */
export async function closeOcr(): Promise<void> {
  const running = worker;
  worker = undefined;
  await (await running)?.terminate();
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

export async function recognise(
  canvas: HTMLCanvasElement,
  page: number,
  options: { scale: number; offsetX?: number; offsetY?: number; sparse?: boolean; block?: boolean },
): Promise<PageText> {
  const engine = await getWorker();
  await engine.setParameters({
    tessedit_pageseg_mode: options.sparse ? PSM.SPARSE_TEXT : options.block ? PSM.SINGLE_BLOCK : PSM.SINGLE_COLUMN,
    tessedit_char_whitelist: "",
    user_defined_dpi: String(Math.min(2400, Math.max(70, Math.round(options.scale * 72)))),
  });
  const { data } = await engine.recognize(canvas, {}, { blocks: true, text: false });
  const found = (data.blocks ?? []).flatMap((b) =>
    b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words.map((w) => ({ ...w, line: l.baseline })))),
  );
  const { scale, offsetX = 0, offsetY = 0 } = options;
  const height = median(found.filter((w) => w.text.length > 2).map((w) => w.bbox.y1 - w.bbox.y0)) / scale;
  const words: Word[] = found
    .filter((w) => /[\p{L}\d]/u.test(w.text))
    .map((w) => {
      // Glyph boxes differ in height ("ee" vs "Aj"); the baseline does not.
      const { x0, y0, x1, y1 } = w.line;
      const slope = x1 > x0 ? (y1 - y0) / (x1 - x0) : 0;
      const base = (y0 + slope * ((w.bbox.x0 + w.bbox.x1) / 2 - x0)) / scale + offsetY;
      return {
        text: w.text.replace(/^[|[\]_—]+|[|[\]_—]+$/g, ""),
        page,
        source: "ocr" as const,
        confidence: Math.round(w.confidence),
        x0: w.bbox.x0 / scale + offsetX,
        x1: w.bbox.x1 / scale + offsetX,
        y0: base - height,
        y1: base,
      };
    })
    .filter((w) => w.text);
  const slopes = (data.blocks ?? [])
    .flatMap((b) => b.paragraphs.flatMap((p) => p.lines))
    .filter((l) => l.words.length >= 3)
    .map((l) => (l.baseline.y1 - l.baseline.y0) / Math.max(1, l.baseline.x1 - l.baseline.x0));
  return {
    page,
    width: canvas.width / scale,
    height: canvas.height / scale,
    source: "ocr",
    words,
    slope: median(slopes),
  };
}

export const CROP_MARGIN = 12;

/** Cuts a box out of a rendered page, enlarged and with a white margin. */
export function crop(
  canvas: HTMLCanvasElement,
  scale: number,
  box: Box,
  zoom: number,
  pad: number,
  margin = CROP_MARGIN,
): HTMLCanvasElement {
  const x = Math.max(0, (box.x0 - pad) * scale);
  const y = Math.max(0, (box.y0 - pad) * scale);
  const w = Math.min(canvas.width - x, (box.x1 - box.x0 + 2 * pad) * scale);
  const h = Math.min(canvas.height - y, (box.y1 - box.y0 + 2 * pad) * scale);
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(w * zoom)) + 2 * margin;
  out.height = Math.max(1, Math.round(h * zoom)) + 2 * margin;
  const context = out.getContext("2d")!;
  context.fillStyle = "white";
  context.fillRect(0, 0, out.width, out.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(canvas, x, y, w, h, margin, margin, w * zoom, h * zoom);
  return out;
}

/** Second, independent look at one value. */
export async function rereadDigits(canvas: HTMLCanvasElement): Promise<string> {
  const engine = await getWorker();
  await engine.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE, tessedit_char_whitelist: "0123456789,./xmc²" });
  const { data } = await engine.recognize(canvas);
  return data.text.trim();
}

/**
 * Light digits on a dark figure become black on white. Small marks are dropped, because the degree
 * sign would be read as a zero, and so is anything that touches the top edge (the image above).
 */
export function isolateDigits(
  source: HTMLCanvasElement,
  threshold: number,
): { canvas: HTMLCanvasElement; count: number } {
  const { width, height } = source;
  const context = source.getContext("2d")!;
  const image = context.getImageData(0, 0, width, height);
  const ink = new Uint8Array(width * height);
  const light = new Uint8Array(width * height);
  for (let i = 0; i < ink.length; i++) {
    const [r, g, b] = [image.data[i * 4]!, image.data[i * 4 + 1]!, image.data[i * 4 + 2]!];
    light[i] = 0.3 * r + 0.6 * g + 0.1 * b;
    ink[i] = light[i]! > threshold ? 1 : 0;
  }
  const marks: { pixels: number[]; top: number; bottom: number; wide: number }[] = [];
  for (let start = 0; start < ink.length; start++) {
    if (ink[start] !== 1) continue;
    const pixels = [start];
    ink[start] = 2;
    let top = height;
    let bottom = 0;
    let left = width;
    let right = 0;
    for (let at = 0; at < pixels.length; at++) {
      const p = pixels[at]!;
      const x = p % width;
      const y = (p - x) / width;
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      left = Math.min(left, x);
      right = Math.max(right, x);
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const q = (y + dy) * width + x + dx;
        if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height || ink[q] !== 1) continue;
        ink[q] = 2;
        pixels.push(q);
      }
    }
    marks.push({ pixels, top, bottom, wide: right - left });
  }
  const inside = marks.filter((m) => m.top > 0);
  const tallest = Math.max(0, ...inside.map((m) => m.bottom - m.top));
  image.data.fill(255);
  const digits = inside.filter((m) => m.bottom - m.top > tallest * 0.7);
  for (const mark of digits) for (const p of mark.pixels) image.data.fill(255 - light[p]!, p * 4, p * 4 + 3); // keeps the soft edge
  const margin = 20;
  const out = document.createElement("canvas");
  out.width = width + 2 * margin;
  out.height = height + 2 * margin;
  const target = out.getContext("2d")!;
  target.fillStyle = "white";
  target.fillRect(0, 0, out.width, out.height);
  target.putImageData(image, margin, margin);
  // Two digits that touch make one mark, wider than any single digit.
  return { canvas: out, count: digits.reduce((n, m) => n + (m.wide > (m.bottom - m.top) * 0.85 ? 2 : 1), 0) };
}

/** Reads an isolated number at several sizes and thresholds, most frequent reading first. A reading with the wrong number of digits is discarded. */
export async function readIsolated(source: (zoom: number) => HTMLCanvasElement): Promise<string[]> {
  const engine = await getWorker();
  const readings: string[] = [];
  for (const [zoom, threshold] of [
    [2, 60],
    [1.4, 60],
    [3, 60],
    [2, 95],
    [3, 95],
  ] as const) {
    const { canvas, count } = isolateDigits(source(zoom), threshold);
    if (count < 1 || count > 3) continue;
    // One mode at times returns nothing for a perfectly sharp digit; the next one then reads it.
    for (const mode of count === 1
      ? [PSM.SINGLE_CHAR, PSM.SINGLE_LINE, PSM.RAW_LINE]
      : [PSM.SINGLE_WORD, PSM.SINGLE_LINE, PSM.RAW_LINE]) {
      await engine.setParameters({ tessedit_pageseg_mode: mode, tessedit_char_whitelist: "0123456789" });
      const text = (await engine.recognize(canvas)).data.text.trim();
      if (!/^\d+$/.test(text) || text.length !== count) continue;
      readings.push(text);
      break;
    }
  }
  const votes = (text: string) => readings.filter((r) => r === text).length;
  return readings.sort((a, b) => votes(b) - votes(a));
}
