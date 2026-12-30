import { CORE_FIELDS, FIELDS } from "./dictionary";
import { extractCandidates } from "./extract";
import type { Candidate, FieldResult, PageText } from "./types";

const key = (c: Candidate) => JSON.stringify(c.value);

/** One result per field. Different values for the same field are shown, never silently chosen. */
export function resolve(candidates: Candidate[]): FieldResult[] {
  const byField = new Map<string, Candidate[]>();
  for (const c of candidates) {
    const list = byField.get(c.field);
    if (list) list.push(c);
    else byField.set(c.field, [c]);
  }
  return FIELDS.flatMap(({ id }): FieldResult[] => {
    const all = byField.get(id) ?? [];
    if (id.endsWith(".diameter")) {
      // A bare "CIA Ø" that repeats the average adds nothing.
      const mean = byField.get(id.replace(/diameter$/, "mean"));
      const means = new Set(mean?.map(key));
      if (mean && all.every((c) => means.has(key(c)))) return [];
    }
    if (!all.length) return CORE_FIELDS.has(id) ? [{ field: id, status: "missing", others: [] }] : [];
    const ranked = [...all].sort(
      (a, b) => a.warnings.length - b.warnings.length || Number(a.source === "ocr") - Number(b.source === "ocr"),
    );
    const best = ranked[0]!;
    const seen = new Set([key(best)]);
    const others = ranked.filter((c) => !seen.has(key(c)) && seen.add(key(c)));
    const status = others.length || best.warnings.length ? "ambiguous" : best.source === "ocr" ? "confirm" : "found";
    return [{ field: id, status, best, others }];
  });
}

export const extractReport = (pages: PageText[]): FieldResult[] => resolve(extractCandidates(pages));
