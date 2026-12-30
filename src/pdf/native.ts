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
