export type Source = "native" | "ocr";

/** One word with its box in PDF points, origin at the top left of the page. */
export interface Word {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  page: number;
  source: Source;
  /** 0-100; native text is always 100. */
  confidence: number;
}

export interface Box {
  page: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface PageText {
  page: number;
  width: number;
  height: number;
  source: Source;
  words: Word[];
  /** Tilt of a scanned page: vertical points per horizontal point. */
  slope?: number;
}

export type Unit = "mm" | "mm²" | "%" | "°" | "AU" | "";

export interface Candidate {
  field: string;
  /** Numbers normalised to `unit`, or a text value for categorical fields. */
  value: number[] | string;
  unit: Unit;
  /** The value exactly as it is written in the report. */
  raw: string;
  source: Source;
  confidence: number;
  box: Box;
  /** The words that chose the field: structure, side, minimum or maximum. */
  label?: Word[];
  /** Reasons to distrust the reading. Any entry makes the field ambiguous. */
  warnings: string[];
}

/** found: native text. confirm: read by OCR. ambiguous: doubtful or conflicting. */
export type Status = "found" | "confirm" | "ambiguous" | "missing";

export interface FieldResult {
  field: string;
  status: Status;
  best?: Candidate;
  others: Candidate[];
}
