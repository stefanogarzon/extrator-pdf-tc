import { CONCEPTS, NOT_A_SIZE, OCR_LIMITS, QUALIFIERS, SIDE, type Concept, type Qualifier } from "./dictionary";
import { boxOf, textHeight, toCells, toRows } from "./layout";
import { findMeasures, type Measure } from "./measures";
import { Budget, usableWords } from "./limits";
import { canonical, fold, trimEnd } from "./text";
import { extractPhrases } from "./phrases";
import type { Candidate, PageText, Unit, Word } from "./types";

/** A label with the values that follow it on the same row. */
export interface Segment {
  words: Word[];
  text: string;
  /** Index in `words` of each character of `text`. */
  owner: number[];
  row: number;
  x0: number;
  concept: Concept | null;
  hasMeasure: boolean;
  side: "left" | "right" | null;
  /** The words that gave the concept and the side. */
  conceptWords: Word[];
  sideWords: Word[];
  ocr: boolean;
}

/** No label has more; "derived" repeated a thousand times would otherwise pile up. */
const MAX_QUALIFIERS = 8;

type Span = [start: number, end: number];

const wordsAt = (segment: Pick<Segment, "words" | "owner">, spans: Span[], shift = 0): Word[] =>
  [...new Set(spans.flatMap(([a, b]) => segment.owner.slice(a + shift, b + shift)))].map((i) => segment.words[i]!);

const spanOf = (text: string, pattern: RegExp | undefined): Span[] => {
  const match = pattern?.exec(text);
  return match ? [[match.index, match.index + match[0].length]] : [];
};
const conceptSpans = (text: string, concept: Concept | null): Span[] =>
  concept ? [...spanOf(text, concept.pattern), ...spanOf(text, concept.needs)] : [];
const sideSpans = (text: string): Span[] => [...spanOf(text, SIDE.right), ...spanOf(text, SIDE.left)];
/** "Diameter" is left out: it does not choose the field. */
const qualifierSpans = (text: string): Span[] =>
  QUALIFIERS.filter(([id]) => id !== "diameter").flatMap(([, pattern]) =>
    [...text.matchAll(pattern)].map((m): Span => [m.index, m.index + m[0].length]),
  );

const lastSentence = (text: string) => {
  const cut = [...text.matchAll(/[.;]\s+(?=\D)/g)].pop();
  return cut ? text.slice(cut.index + cut[0].length) : text;
};

export function findConcept(text: string): Concept | null {
  return CONCEPTS.find((c) => c.pattern.test(text) && (!c.needs || c.needs.test(text))) ?? null;
}

export function findQualifiers(text: string): Qualifier[] {
  return QUALIFIERS.flatMap(([id, pattern]) => [...text.matchAll(pattern)].map((m) => ({ id, at: m.index })))
    .sort((a, b) => a.at - b.at)
    .map((q) => q.id);
}

const sideOf = (text: string): "left" | "right" | null => {
  const right = SIDE.right.test(text);
  return right === SIDE.left.test(text) ? null : right ? "right" : "left";
};

function buildSegment(words: Word[], row: number): Segment {
  let text = "";
  const owner: number[] = [];
  words.forEach((word, index) => {
    const piece = (index ? " " : "") + canonical(word.text);
    text += piece;
    for (let i = 0; i < piece.length; i++) owner.push(index);
  });
  const ocr = words.some((w) => w.source === "ocr");
  const concept = findConcept(text);
  return {
    words,
    text,
    owner,
    row,
    ocr,
    concept,
    x0: words[0]!.x0,
    hasMeasure: findMeasures(text, ocr).some((m) => m.kind !== "bare"),
    side: sideOf(text),
    conceptWords: wordsAt({ words, owner }, conceptSpans(text, concept)),
    sideWords: wordsAt({ words, owner }, sideSpans(text)),
  };
}

const isLabel = (words: Word[]) => {
  const text = canonical(words.map((w) => w.text).join(" "));
  return findConcept(text) !== null || findQualifiers(text).length > 0 || /[a-z]{4,}/.test(text.replace(/\d\S*/g, ""));
};

/** Rows of a page cut in segments; wrapped prose is joined back into one segment. */
export function toSegments(page: PageText): Segment[] {
  const height = textHeight(page);
  const groups: { words: Word[]; row: number }[] = [];
  let previous: { words: Word[]; row: number }[] = [];
  const right = Math.max(0, ...page.words.map((w) => w.x1));
  toRows(page).forEach((row, index) => {
    const own: { words: Word[]; row: number }[] = [];
    for (const cell of toCells(row, height)) {
      if (own.length === 0 || isLabel(cell)) own.push({ words: [...cell], row: index });
      else own[own.length - 1]!.words.push(...cell);
    }
    const before = previous.length === 1 ? previous[0] : undefined;
    const first = own.length === 1 ? own[0] : undefined;
    const tail = before?.words[before.words.length - 1];
    const head = first?.words[0];
    if (
      before &&
      first &&
      tail &&
      head &&
      before.words.length >= 4 &&
      tail.x1 > right * 0.8 &&
      !/[.:;]$/.test(tail.text) &&
      /^[a-zà-ÿ(\d]/.test(head.text) &&
      head.y0 - tail.y1 < height * 1.5
    ) {
      before.words.push(...first.words);
      return;
    }
    groups.push(...own);
    previous = own;
  });
  return groups.map((group) => buildSegment(group.words, group.row));
}

/** Finds the heading a row such as "Max: 34.3 mm" belongs to: nearest column first, then nearest row. */
function findContext(
  segments: Segment[],
  index: number,
  qualifiers: Qualifier[],
  resolved: Map<number, Segment>,
): Segment | null {
  const own = segments[index]!;
  const sinusOnly = qualifiers.some((q) => q === "left" || q === "right" || q === "non");
  const tolerance = 6;
  let first = index;
  while (first > 0 && own.row - segments[first - 1]!.row <= 8) first--;
  const options = segments
    .slice(first, index)
    .filter(
      (s) =>
        s.concept &&
        s.x0 <= own.x0 + tolerance &&
        s.concept.shape === "diameters" &&
        (!sinusOnly || s.concept.id === "sinus"),
    );
  const headings = options.filter((s) => !s.hasMeasure);
  const sameRow = headings.filter((s) => s.row === own.row).pop();
  if (sameRow) return sameRow;
  // "Max:" right below "Min:" shares its heading, unless a new heading came in between.
  for (let i = index - 1; i >= 0 && own.row - segments[i]!.row <= 3 && !sinusOnly; i--) {
    const heading = resolved.get(i);
    if (!heading || Math.abs(segments[i]!.x0 - own.x0) > 4 || heading.concept?.id === "sinus") continue;
    const newer = headings.some((s) => s.row > segments[i]!.row && s.x0 >= heading.x0 - tolerance);
    if (!newer) return heading;
    break;
  }
  const pool = headings.length ? headings : options.filter((s) => own.row - s.row <= 1);
  if (!pool.length) return null;
  const column = Math.max(...pool.map((s) => s.x0));
  return pool.filter((s) => s.x0 >= column - tolerance).pop() ?? null;
}

/** Reads the side from a "Right | Left" header when the labels below do not name it. */
function assignSides(segments: Segment[]): void {
  let header: { side: "left" | "right"; x: number; word: Word }[] = [];
  const rows = new Map<number, Segment[]>();
  for (const s of segments) {
    const row = rows.get(s.row);
    if (row) row.push(s);
    else rows.set(s.row, [s]);
  }
  for (const row of rows.values()) {
    const words = row.flatMap((s) => s.words.map((w) => fold(w.text)));
    if (words.length === 2 && words.every((w) => /^(right|left|direit[ao]|esquerd[ao])$/.test(w))) {
      header = row
        .flatMap((s) => s.words)
        .map((w) => ({ side: sideOf(fold(w.text))!, x: w.x0, word: w }))
        .sort((a, b) => a.x - b.x);
      continue;
    }
    const sided = row.filter((s) => s.concept?.sided && !s.side);
    if (header.length !== 2) continue;
    if (sided.length === 2)
      sided.forEach((s, i) => {
        s.side = header[i]!.side;
        s.sideWords = [header[i]!.word];
      });
  }
}

const UNITS: Record<Measure["kind"], Unit> = { length: "mm", area: "mm²", bare: "" };

export function limitWarning(field: string, values: number[]): string[] {
  const rule = OCR_LIMITS.find(([pattern]) => pattern.test(field));
  if (!rule || values.every((v) => v >= rule[1] && v <= rule[2])) return [];
  const tenth = values.map((v) => (v > rule[2] ? v / 10 : v));
  const hint = tenth.every((v) => v >= rule[1] && v <= rule[2]);
  return [hint ? `Pode ser ${tenth.join(" x ").replace(/\./g, ",")}` : "Valor fora da faixa esperada"];
}

function fieldsFor(concept: Concept, side: Segment["side"], quals: Qualifier[], m: Measure): [string, number[]][] {
  if (concept.id === "other") return [];
  const last = quals[quals.length - 1];
  if (m.kind === "bare")
    return last === "eccentricity" && concept.id === "annulus" ? [["annulus.eccentricity", m.values]] : [];
  if (concept.shape === "length") return m.kind === "length" && m.values.length === 1 ? [[concept.id, m.values]] : [];
  const base = concept.sided ? `${concept.id}.${side ?? "?"}` : concept.id;
  if (m.kind === "area") return [[`${base}.area`, m.values]];
  if (concept.id === "sinus") {
    const cusp = quals.filter((q) => q === "left" || q === "right" || q === "non").pop();
    return [[cusp && m.values.length === 1 ? `sinus.${cusp}` : "sinus.diameters", m.values]];
  }
  if (m.values.length > 2) return [];
  if (m.values.length === 2)
    return [
      [`${base}.min`, [Math.min(...m.values)]],
      [`${base}.max`, [Math.max(...m.values)]],
    ];
  if (quals.includes("derived")) {
    const from = quals.filter((q) => q === "area" || q === "perimeter").pop();
    return from ? [[`${base}.${from}Derived`, m.values]] : [];
  }
  const kind = quals.filter((q) => ["min", "max", "mean", "area", "perimeter"].includes(q)).pop();
  return [[`${base}.${kind ?? "diameter"}`, m.values]];
}

function readSegment(
  segments: Segment[],
  index: number,
  resolved: Map<number, Segment>,
  add: (c: Candidate) => void,
): void {
  const segment = segments[index]!;
  const { text, ocr } = segment;
  let concept: Concept | null = null;
  let side = segment.side;
  let quals: Qualifier[] = [];
  let conceptWords: Word[] = [];
  let sideWords = segment.sideWords;
  let qualWords: Word[] = [];
  let pending = false;
  let cursor = 0;
  let labelStart = 0;
  for (const read of findMeasures(text, ocr)) {
    let m = read;
    // "40 mm above the annulus" and "@4mm" are part of a label, not a value.
    if (
      /^\s*(acima|abaixo|above|below)\b/.test(text.slice(m.end)) ||
      /@\s?$/.test(text.slice(Math.max(0, m.start - 2), m.start))
    )
      continue;
    const between = text.slice(cursor, m.start);
    const scope = lastSentence(text.slice(labelStart, m.start));
    const fresh = lastSentence(between);
    cursor = m.end;
    labelStart = m.end;
    const named = findConcept(scope);
    const found = findQualifiers(fresh);
    if (named) {
      [concept, quals, pending] = [named, [], true];
      side = sideOf(scope) ?? segment.side;
      const shift = m.start - scope.length;
      conceptWords = wordsAt(segment, conceptSpans(scope, named), shift);
      sideWords = sideOf(scope) ? wordsAt(segment, sideSpans(scope), shift) : segment.sideWords;
      qualWords = [];
    } else if (/[.;]\s+\D/.test(between)) concept = found.length ? concept : null;
    if (!concept && found.length) {
      const context = findContext(segments, index, found, resolved);
      if (context) {
        [concept, side] = [context.concept, context.side ?? sideOf(scope)];
        conceptWords = context.conceptWords;
        sideWords = context.side ? context.sideWords : wordsAt(segment, sideSpans(scope), m.start - scope.length);
        resolved.set(index, context);
      }
    }
    if (found.length) {
      const own = wordsAt(segment, qualifierSpans(fresh), m.start - fresh.length);
      qualWords = found.includes("derived")
        ? [...qualWords, ...own].slice(-MAX_QUALIFIERS)
        : own.slice(-MAX_QUALIFIERS);
      quals = found.includes("derived") ? [...quals, ...found].slice(-MAX_QUALIFIERS) : found;
      pending = true;
    }
    if (!concept || !pending) continue;
    if (NOT_A_SIZE.test(fresh.slice(fresh.lastIndexOf(":") + 1) || fresh) && !found.length) continue;
    // "area/perimeter: 454 mm/80 mm" with the square lost: the first value is still the area.
    const squareLost = m.kind === "length" && quals.join() === "area,perimeter";
    if (squareLost) m = { ...m, kind: "area" };
    const targets = fieldsFor(concept, side, quals, m);
    // "area/perimeter: 454 mm2/80 mm" leaves the perimeter waiting for the next value.
    pending = m.kind === "area" && quals.includes("perimeter");
    if (pending) quals = quals.filter((q) => q !== "area");

    const words = [...new Set(segment.owner.slice(m.start, m.end))].map((i) => segment.words[i]!);
    const warnings = m.repaired ? ["Dígito corrigido a partir do OCR"] : [];
    if (squareLost || (m.kind === "length" && quals[quals.length - 1] === "area" && !quals.includes("derived")))
      warnings.push("Área lida sem mm²");
    const label = [...new Set([...conceptWords, ...(concept.sided ? sideWords : []), ...qualWords])];
    for (const [field, values] of targets) {
      add({
        field,
        value: values,
        unit: field.endsWith(".area") ? "mm²" : UNITS[m.kind],
        raw: rawText(segment, m),
        source: ocr ? "ocr" : "native",
        confidence: Math.min(...words.map((w) => w.confidence)),
        box: boxOf(words),
        label,
        warnings: [
          ...warnings,
          ...(ocr ? limitWarning(field, values) : []),
          ...(field.includes("?") ? ["Lado não identificado"] : []),
        ],
      });
    }
  }
}

/** The value as printed. Canonical text only changes words, so numbers are recovered from the words. */
function rawText(segment: Segment, m: Measure): string {
  const words = [...new Set(segment.owner.slice(m.start, m.end))].map((i) => segment.words[i]!.text);
  const joined = words.join(" ");
  const start = joined.search(/\d/);
  return trimEnd(joined.slice(Math.max(0, start)), "|),;.").trim();
}

export function extractCandidates(pages: PageText[]): Candidate[] {
  const out: Candidate[] = [];
  const budget = new Budget();
  for (const read of pages) {
    budget.add(read);
    const page = { ...read, words: usableWords(read.words) };
    const segments = toSegments(page);
    assignSides(segments);
    const resolved = new Map<number, Segment>();
    segments.forEach((_, index) => readSegment(segments, index, resolved, (c) => out.push(c)));
    for (const c of extractPhrases(page, segments)) out.push(c);
  }
  return out;
}
