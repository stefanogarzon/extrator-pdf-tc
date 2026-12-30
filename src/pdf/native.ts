import type { PDFPageProxy } from "pdfjs-dist";
import type { PageText, Word } from "../core/types";

interface TextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

/** Words of the text layer, in points from the top left corner. */
export async function readTextLayer(page: PDFPageProxy): Promise<PageText> {
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const words: Word[] = [];
  for (const raw of content.items) {
    if (!("str" in raw) || !raw.str.trim()) continue;
    const item = raw as TextItem;
    const [x, y] = viewport.convertToViewportPoint(item.transform[4]!, item.transform[5]!) as [number, number];
    const height = item.height || Math.hypot(item.transform[2]!, item.transform[3]!);
    // Items hold several words and only a total width, so each word gets its share of it.
    const step = item.width / item.str.length;
    for (const match of item.str.matchAll(/\S+/g)) {
      const x0 = x + match.index * step;
      const x1 = x0 + match[0].length * step;
      const last = words[words.length - 1];
      // Some producers split a word in several items.
      if (last && match.index === 0 && Math.abs(last.y1 - y) < 1 && x0 - last.x1 < height * 0.08 && x0 >= last.x0) {
        last.text += match[0];
        last.x1 = x1;
        continue;
      }
      words.push({
        text: match[0],
        x0,
        x1,
        y0: y - height,
        y1: y,
        page: page.pageNumber,
        source: "native",
        confidence: 100,
      });
    }
  }
  return { page: page.pageNumber, width: viewport.width, height: viewport.height, source: "native", words };
}

/** Largest share of the page covered by a single image: a scan is one image over the whole page. */
export async function largestImageShare(page: PDFPageProxy, ops: Record<string, number>): Promise<number> {
  const { width, height } = page.getViewport({ scale: 1 });
  const list = await page.getOperatorList();
  let matrix = [1, 0, 0, 1, 0, 0];
  const stack: number[][] = [];
  let largest = 0;
  const apply = (m: number[]) => {
    const [a, b, c, d, e, f] = matrix as [number, number, number, number, number, number];
    const [g, h, i, j, k, l] = m as [number, number, number, number, number, number];
    matrix = [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
  };
  list.fnArray.forEach((fn, index) => {
    const args = list.argsArray[index] as unknown[] | null;
    if (fn === ops.save) stack.push(matrix);
    else if (fn === ops.restore) matrix = stack.pop() ?? matrix;
    else if (fn === ops.transform) apply(args as number[]);
    else if (fn === ops.paintFormXObjectBegin) {
      stack.push(matrix);
      if (args?.[0]) apply(Array.from(args[0] as ArrayLike<number>));
    } else if (fn === ops.paintFormXObjectEnd) matrix = stack.pop() ?? matrix;
    else if (fn === ops.paintImageXObject || fn === ops.paintInlineImageXObject)
      largest = Math.max(largest, Math.abs(matrix[0]! * matrix[3]! - matrix[1]! * matrix[2]!) / (width * height));
  });
  return largest;
}

/** A text layer over a scanned page is somebody else's OCR and is not trusted. */
export const needsOcr = (text: PageText, imageShare: number) =>
  imageShare > 0.7 || (text.words.length < 5 && imageShare > 0.1);
