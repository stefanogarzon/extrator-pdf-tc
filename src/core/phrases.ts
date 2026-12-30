import { EXACT_WORDS, FUZZY_WORDS } from "./dictionary";
import { boxOf } from "./layout";
import { limitWarning, type Segment } from "./extract";
import { canonical, fold, trimEnd } from "./text";
import type { Candidate, PageText, Unit, Word } from "./types";

const GRADE =
  "(?:ausente|sem|minimas?|discretas?|leves?|moderadas?|importantes?|acentuadas?|graves?|severas?|none|no|trace|mild|moderate|severe)";
const GRADES = `${GRADE}(?:\\s*(?:a|/|to)\\s*${GRADE})?`;
const VALVE = "(?:valva aortica|valvar aortico|aortic valve)";

interface Rule {
  field: string;
  pattern: RegExp;
  unit?: Unit;
}

/** Patterns run on the folded text of the whole page; group 1 is the value. */
const RULES: Rule[] = [
  { field: "phase", pattern: /\b(non[- ]ecg|sem (?:sincronizacao|gating)\w*)/g },
  { field: "phase", unit: "%", pattern: /\b(?:fase|phase)\b[^.\d]{0,25}(\d{1,3}(?:[.,]\d)?) ?%/g },
  { field: "phase", unit: "%", pattern: /\b(\d{1,3}(?:[.,]\d)?) ?% (?:phase|do (?:ciclo|intervalo))/g },
  { field: "phase", pattern: /\b(?:anel|raiz)[^.:\d]{0,20}\b(sistole|diastole)\b/g },
  {
    field: "agatston",
    unit: "AU",
    pattern: /\b(?:escore de calcio|calcium score|agatston score)[^\d]{0,60}?(\d[\d.,]*\d|\d)/g,
  },
  { field: "morphology", pattern: /\b(tricuspid|bicuspid(?: type \w+)?) aortic valve/g },
  {
    field: "morphology",
    pattern:
      /\bvalva aortica,? (?:\w+ ){0,2}?(tricuspide|bicuspide(?: tipo \w+)?|com tres folhetos|com dois folhetos|trivalvular|bivalvular)/g,
  },
  { field: "valveCalcification", pattern: new RegExp(`\\baortic valve calcification: (${GRADES})\\b`, "g") },
  { field: "valveCalcification", pattern: new RegExp(`\\b(${GRADES}) aortic valve calcification`, "g") },
  {
    field: "valveCalcification",
    pattern: new RegExp(
      `\\b(${GRADES}) calcificac(?:ao|oes) (?:d[aoe] |n[ao] )?(?:anel |folhetos |cuspides )?(?:d[ao] )?${VALVE}`,
      "g",
    ),
  },
  {
    field: "valveCalcification",
    pattern: /\bvalva aortica[^.]{0,40}\b(com calcificacoes|sem calcificacoes)(?= ?[.;])/g,
  },
  {
    field: "valveCalcification",
    pattern: new RegExp(`\\bvalva aortica[^.]{0,80}?calcificac(?:ao|oes) (${GRADES})\\b`, "g"),
  },
];

/** Words of a phrase that choose the field; the rest is filling. */
const ANCHORS = new Set([...FUZZY_WORDS, ...EXACT_WORDS, "fase", "phase", "calcium", "score", "ciclo", "intervalo"]);
const isAnchor = (word: Word) => (canonical(word.text).match(/[a-z]+/g) ?? []).some((t) => ANCHORS.has(t));

const toAgatston = (raw: string) =>
  Number(/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(raw) ? raw.replace(/\./g, "").replace(",", ".") : raw.replace(",", "."));

function join(words: Word[]): { text: string; owner: number[] } {
  let text = "";
  const owner: number[] = [];
  words.forEach((word, i) => {
    const piece = (i ? " " : "") + fold(word.text);
    text += piece;
    for (let k = 0; k < piece.length; k++) owner.push(i);
  });
  return { text, owner };
}

const inside = (w: Word, box: Candidate["box"]) => w.y0 >= box.y0 && w.y1 <= box.y1 && w.x0 >= box.x0 && w.x1 <= box.x1;

export function extractPhrases(page: PageText, segments: Segment[]): Candidate[] {
  const words = segments.flatMap((s) => s.words);
  if (!words.length) return [];
  const { text, owner } = join(words);
  const make = (field: string, value: Candidate["value"], unit: Unit, start: number, end: number): Candidate => {
    const used = [...new Set(owner.slice(start, end))].map((i) => words[i]!);
    return {
      field,
      value,
      unit,
      source: page.source,
      box: boxOf(used),
      raw: trimEnd(used.map((w) => w.text).join(" "), ",;."),
      confidence: Math.min(...used.map((w) => w.confidence)),
      warnings: [],
    };
  };
  const labelIn = (start: number, end: number, value: Candidate) =>
    [...new Set(owner.slice(start, end))].map((i) => words[i]!).filter((w) => isAnchor(w) && !inside(w, value.box));
  const out: Candidate[] = [];
  const phaseSeen: Candidate[] = [];
  for (const { field, pattern, unit } of RULES) {
    for (const match of text.matchAll(pattern)) {
      const start = match.index + match[0].indexOf(match[1]!);
      const end = start + match[1]!.length;
      const value =
        unit === "AU" ? [toAgatston(match[1]!)] : unit === "%" ? [Number(match[1]!.replace(",", "."))] : match[1]!;
      const candidate = make(field, value, unit ?? "", start, end);
      candidate.label = labelIn(match.index, match.index + match[0].length, candidate);
      if (field === "phase") phaseSeen.push(candidate);
      else out.push(candidate);
    }
  }
  // A percentage is more specific than "systole"; a non-gated study has neither.
  const exact = phaseSeen.filter(
    (c) => c.unit === "%" || String(c.value).startsWith("non") || String(c.value).startsWith("sem"),
  );
  out.push(...(exact.length ? exact : phaseSeen));

  for (const [index, s] of segments.entries()) {
    if (!s.concept?.sided || !s.side) continue;
    const grade = new RegExp(`calcification:? (${GRADES})\\b`).exec(s.text);
    const next = grade ? null : /calcification:?$/.test(s.text) ? segments[index + 1] : null;
    const hit =
      grade?.[1] ?? (next && next.row === s.row ? new RegExp(`^(${GRADES})$`).exec(next.text)?.[1] : undefined);
    if (!hit) continue;
    const from = grade ? s : next!;
    const at = from.text.lastIndexOf(hit);
    const used = [...new Set(from.owner.slice(at, at + hit.length))].map((i) => from.words[i]!);
    const named = s.words.filter((w) => canonical(w.text).includes("calcification"));
    out.push({
      field: `${s.concept.id}.${s.side}.calcification`,
      value: hit,
      unit: "",
      raw: used.map((w) => w.text).join(" "),
      source: page.source,
      confidence: Math.min(...used.map((w) => w.confidence)),
      box: boxOf(used),
      label: [...new Set([...s.conceptWords, ...s.sideWords, ...named])],
      warnings: [],
    });
  }

  out.push(...extractAngles(text, make, (start, end) => [...new Set(owner.slice(start, end))].map((i) => words[i]!)));
  return out;
}

const ANGLE = /\b(lao|rao|oae|oad)\W{0,3}(\d{1,3})\W{1,6}(cran\w*|caud\w*)\W{0,3}(\d{1,3})/g;

/** "LAO 5 CRAN 4", whatever the language or punctuation of the report. */
export function angleText(lateral: string, first: string, tilt: string, second: string): string {
  const side = lateral === "lao" || lateral === "oae" ? "LAO" : "RAO";
  return `${side} ${Number(first)} ${tilt.startsWith("cran") ? "CRAN" : "CAUD"} ${Number(second)}`;
}

function extractAngles(
  text: string,
  make: (field: string, value: string, unit: Unit, start: number, end: number) => Candidate,
  wordsIn: (start: number, end: number) => Word[],
): Candidate[] {
  return [...text.matchAll(ANGLE)].flatMap((match) => {
    const before = text.slice(Math.max(0, match.index - 70), match.index);
    const named = [
      ...before.matchAll(
        /\b(cit|classical|deployment|3-cusp|tres cuspides|coplanar|cop|overlap\w*|sobreposicao|aortography)\b/g,
      ),
    ].pop();
    const label = named?.[1];
    if (!named || !label || label === "aortography") return [];
    const field = /^(cop$|overlap|sobrep)/.test(label) ? "angle.overlap" : "angle.coplanar";
    const value = angleText(match[1]!, match[2]!, match[3]!, match[4]!);
    const candidate = make(field, value, "°", match.index, match.index + match[0].length);
    const at = match.index - before.length + named.index;
    candidate.label = wordsIn(at, at + label.length);
    candidate.warnings.push(...limitWarning(field, [Number(match[2]), Number(match[4])]));
    return [candidate];
  });
}
