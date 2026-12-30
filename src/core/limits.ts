import type { PageText, Word } from "./types";

/** Far above any real report. They keep a crafted or mistaken file from blocking the thread. */
export const LIMITS = {
  pages: 300,
  wordsPerPage: 5_000,
  charsPerPage: 50_000,
  words: 60_000,
  chars: 500_000,
  /** Longer than any label, even with its spaces lost. Such a word is ignored. */
  wordLength: 200,
};

export class ReportTooLargeError extends Error {
  override name = "ReportTooLargeError";
  constructor() {
    super("O PDF é grande demais para ser um laudo");
  }
}

/** Counts pages as they are read and throws as soon as the document passes a limit. */
export class Budget {
  private pages = 0;
  private words = 0;
  private chars = 0;

  add(page: PageText): void {
    this.pages += 1;
    this.addText(page);
  }

  /** Text found later by OCR on a page that was already counted. */
  addText(page: PageText): void {
    let chars = 0;
    for (const word of page.words) chars += word.text.length;
    this.words += page.words.length;
    this.chars += chars;
    if (
      page.words.length > LIMITS.wordsPerPage ||
      chars > LIMITS.charsPerPage ||
      this.pages > LIMITS.pages ||
      this.words > LIMITS.words ||
      this.chars > LIMITS.chars
    )
      throw new ReportTooLargeError();
  }
}

export const usableWords = (words: Word[]): Word[] => words.filter((w) => w.text.length <= LIMITS.wordLength);
