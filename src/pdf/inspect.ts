import type { PDFPageProxy } from "pdfjs-dist";
import type { PageText, Word } from "../core/types";

export interface Inspection {
  /** Share of the page covered by all its images together. */
  imageShare: number;
  /** The page holds text that is not drawn, as OCR programs add over a scan. */
  hiddenText: boolean;
  /** Whether the middle of a word lies over an image. */
  overImage: (word: Word) => boolean;
}

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const GRID = 50;

const multiply = ([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix => [
  a * g + c * h,
  b * g + d * h,
  a * i + c * j,
  b * i + d * j,
  a * k + c * l + e,
  b * k + d * l + f,
];

/** Cells of the page under at least one image, so strips add up and overlaps count once. */
class Coverage {
  private readonly cells = new Uint8Array(GRID * GRID);
  private broken = false;

  constructor(private readonly view: number[]) {}

  /** Marks the unit square, where PDF draws every image, seen through the matrix. */
  add([a, b, c, d, e, f]: Matrix): void {
    const [left, bottom, right, top] = this.view as [number, number, number, number];
    const range = (from: number, to: number, start: number, size: number) => {
      const scale = GRID / size;
      // A cell counts when its centre is covered.
      return [
        Math.max(0, Math.ceil((from - start) * scale - 0.5)),
        Math.min(GRID - 1, Math.floor((to - start) * scale - 0.5)),
      ] as const;
    };
    const xs = [e, e + a, e + c, e + a + c];
    const ys = [f, f + b, f + d, f + b + d];
    if (![...xs, ...ys].every(Number.isFinite)) {
      this.broken = true;
      return;
    }
    const [x0, x1] = range(Math.min(...xs), Math.max(...xs), left, right - left);
    const [y0, y1] = range(Math.min(...ys), Math.max(...ys), bottom, top - bottom);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.cells[y * GRID + x] = 1;
  }

  has(x: number, y: number): boolean {
    const [left, bottom, right, top] = this.view as [number, number, number, number];
    const column = Math.floor(((x - left) / (right - left)) * GRID);
    const row = Math.floor(((y - bottom) / (top - bottom)) * GRID);
    const inside = column >= 0 && column < GRID && row >= 0 && row < GRID;
    return this.broken || (inside && this.cells[row * GRID + column] === 1);
  }

  /** Numbers that make no sense count as a full page: the text layer is then not trusted. */
  share(): number {
    if (this.broken) return 1;
    return this.cells.reduce((sum, cell) => sum + cell, 0) / this.cells.length;
  }
}

const showsGlyphs = (glyphs: unknown) =>
  Array.isArray(glyphs) &&
  glyphs.some((g) => typeof g === "object" && g !== null && /\S/.test((g as { unicode?: string }).unicode ?? ""));

const toMatrix = (value: unknown): Matrix =>
  value ? (Array.from(value as ArrayLike<number>).slice(0, 6) as Matrix) : IDENTITY;

/** Walks the drawing operators of a page. `ops` is the `OPS` table of pdf.js. */
export async function inspectPage(page: PDFPageProxy, ops: Record<string, number>): Promise<Inspection> {
  const list = await page.getOperatorList();
  const coverage = new Coverage(page.view);
  let state = { matrix: IDENTITY, mode: 0 };
  let hiddenText = false;
  const stack: (typeof state)[] = [];
  const push = () => stack.push({ ...state });
  const pop = () => (state = stack.pop() ?? state);
  const apply = (m: Matrix) => (state.matrix = multiply(state.matrix, m));
  const repeat = (scale: Matrix, positions: ArrayLike<number>) => {
    for (let i = 0; i + 1 < positions.length; i += 2)
      coverage.add(multiply(state.matrix, [scale[0], scale[1], scale[2], scale[3], positions[i]!, positions[i + 1]!]));
  };

  list.fnArray.forEach((fn, index) => {
    const args = (list.argsArray[index] ?? []) as unknown[];
    switch (fn) {
      case ops.save:
        push();
        break;
      case ops.restore:
      case ops.paintFormXObjectEnd:
      case ops.endAnnotation:
        pop();
        break;
      case ops.transform:
        apply(toMatrix(args));
        break;
      case ops.paintFormXObjectBegin:
        push();
        apply(toMatrix(args[0]));
        break;
      case ops.beginAnnotation:
        // An annotation is placed on the page itself, whatever was drawn before it.
        push();
        state = { matrix: multiply(toMatrix(args[2]), toMatrix(args[3])), mode: 0 };
        break;
      case ops.setTextRenderingMode:
        state.mode = Number(args[0]);
        break;
      case ops.showText:
        if ((state.mode === 3 || state.mode === 7) && showsGlyphs(args[0])) hiddenText = true;
        break;
      case ops.paintImageXObject:
      case ops.paintInlineImageXObject:
      case ops.paintImageMaskXObject:
      case ops.paintSolidColorImageMask:
        coverage.add(state.matrix);
        break;
      case ops.paintImageXObjectRepeat:
        repeat([Number(args[1]), 0, 0, Number(args[2]), 0, 0], args[3] as ArrayLike<number>);
        break;
      case ops.paintImageMaskXObjectRepeat:
        repeat(toMatrix([args[1], args[2], args[3], args[4], 0, 0]), args[5] as ArrayLike<number>);
        break;
      case ops.paintImageMaskXObjectGroup:
        for (const image of args[0] as { transform: number[] }[])
          coverage.add(multiply(state.matrix, toMatrix(image.transform)));
        break;
      case ops.paintInlineImageXObjectGroup:
        for (const image of args[1] as { transform: number[] }[])
          coverage.add(multiply(state.matrix, toMatrix(image.transform)));
        break;
    }
  });
  const viewport = page.getViewport({ scale: 1 });
  const overImage = (word: Word) => {
    const [x, y] = viewport.convertToPdfPoint((word.x0 + word.x1) / 2, (word.y0 + word.y1) / 2) as [number, number];
    return coverage.has(x, y);
  };
  return { imageShare: coverage.share(), hiddenText, overImage };
}

/**
 * A text layer over a scanned page is somebody else's OCR and is not trusted. A page full of figures is
 * no scan when its text lies beside them.
 */
export const needsOcr = (text: PageText, { imageShare, hiddenText, overImage }: Inspection): boolean =>
  hiddenText ||
  (text.words.length < 5 && imageShare > 0.1) ||
  (imageShare > 0.7 && text.words.filter(overImage).length * 2 >= text.words.length);
