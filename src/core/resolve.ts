import { CORE_FIELDS, FIELDS } from "./dictionary";
import { extractCandidates } from "./extract";
import type { Candidate, FieldResult, PageText } from "./types";

const key = (c: Candidate) => JSON.stringify(c.value);

/** One result per field. Different values for the same field are shown, never silently chosen. */
export function resolve(candidates: Candidate[]): FieldResult[] {
  const byField = new Map<string, Candidate[]>();
  for (const c of candidates) byField.set(c.field, [...(byField.get(c.field) ?? []), c]);
  return FIELDS.flatMap(({ id }): FieldResult[] => {
    const all = byField.get(id) ?? [];
    if (id.endsWith(".diameter")) {
      // A bare "CIA Ø" that repeats the average adds nothing.
      const mean = byField.get(id.replace(/diameter$/, "mean"));
      if (mean && all.every((c) => mean.some((m) => key(m) === key(c)))) return [];
    }
    if (!all.length) return CORE_FIELDS.has(id) ? [{ field: id, status: "missing", others: [] }] : [];
    const ranked = [...all].sort(
      (a, b) => a.warnings.length - b.warnings.length || Number(a.source === "ocr") - Number(b.source === "ocr"),
    );
    const best = ranked[0]!;
    const others = ranked.filter((c, i) => key(c) !== key(best) && ranked.findIndex((o) => key(o) === key(c)) === i);
    const status = others.length || best.warnings.length ? "ambiguous" : best.source === "ocr" ? "confirm" : "found";
    return [{ field: id, status, best, others }];
  });
}

export const extractReport = (pages: PageText[]): FieldResult[] => resolve(extractCandidates(pages));
