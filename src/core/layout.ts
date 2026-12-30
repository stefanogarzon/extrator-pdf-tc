import type { Box, PageText, Word } from "./types";

export interface Row {
  page: number;
  words: Word[];
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

export function textHeight(page: PageText): number {
  return median(page.words.filter((w) => w.text.length > 1).map((w) => w.y1 - w.y0)) || 10;
}

/**
 * Groups words in rows by walking each row left to right and comparing with its last word, so a
 * slightly tilted scan still gives straight rows.
 */
export function toRows(page: PageText): Row[] {
  const height = textHeight(page);
  const rows: Word[][] = [];
  const slope = page.slope ?? 0;
  const middle = (w: Word) => (w.y0 + w.y1) / 2 - slope * ((w.x0 + w.x1) / 2);
  for (const word of [...page.words].sort((a, b) => a.x0 - b.x0 || a.y0 - b.y0)) {
    let best: Word[] | undefined;
    let gap = height * 0.5;
    for (const row of rows) {
      const last = row[row.length - 1]!;
      const distance = Math.abs(middle(last) - middle(word));
      if (distance < gap && word.x0 > last.x1 - height * 0.6) [best, gap] = [row, distance];
    }
    if (best) best.push(word);
    else rows.push([word]);
  }
  return rows
    .map((words) => ({ page: page.page, words }))
    .sort((a, b) => median(a.words.map(middle)) - median(b.words.map(middle)));
}

/** Splits a row where the blank is too wide to be a space. */
export function toCells(row: Row, height: number): Word[][] {
  const cells: Word[][] = [];
  for (const word of row.words) {
    const cell = cells[cells.length - 1];
    const last = cell?.[cell.length - 1];
    if (cell && last && word.x0 - last.x1 < height * 1.1) cell.push(word);
    else cells.push([word]);
  }
  return cells;
}

export function boxOf(words: Word[]): Box {
  return {
    page: words[0]!.page,
    x0: Math.min(...words.map((w) => w.x0)),
    y0: Math.min(...words.map((w) => w.y0)),
    x1: Math.max(...words.map((w) => w.x1)),
    y1: Math.max(...words.map((w) => w.y1)),
  };
}
