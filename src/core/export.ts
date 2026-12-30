import { FIELDS } from "./dictionary";
import type { FieldResult } from "./types";

export interface Reviewed extends FieldResult {
  /** Text typed or accepted by the reader. */
  final: string;
  reviewed: boolean;
}

const labels = new Map(FIELDS.map((f) => [f.id, f.label]));

export const formatValue = (r: FieldResult): string => {
  if (!r.best) return "";
  const { value } = r.best;
  return typeof value === "string"
    ? r.field.startsWith("angle.")
      ? value
      : r.best.raw
    : value.join(" x ").replace(/\./g, ",");
};

const cell = (text: string) => `"${(/^[=+\-@]/.test(text) ? "'" + text : text).replace(/"/g, '""')}"`;

/** Doubtful values leave marked, so a spreadsheet never mistakes them for reviewed data. */
export function toCsv(rows: Reviewed[]): string {
  const head = ["campo", "descricao", "valor", "unidade", "texto_original", "pagina", "origem", "situacao", "revisado"];
  const lines = rows.map((r) => [
    r.field,
    labels.get(r.field) ?? r.field,
    r.final,
    r.best?.unit ?? "",
    r.best?.raw ?? "",
    String(r.best?.box.page ?? ""),
    r.best?.source ?? "",
    r.status,
    r.reviewed ? "sim" : "nao",
  ]);
  return "\ufeff" + [head, ...lines].map((line) => line.map(cell).join(";")).join("\r\n") + "\r\n";
}

export const toJson = (rows: Reviewed[]): string =>
  JSON.stringify(
    rows.map((r) => ({
      field: r.field,
      value: r.final,
      unit: r.best?.unit ?? "",
      raw: r.best?.raw ?? null,
      page: r.best?.box.page ?? null,
      box: r.best?.box ?? null,
      source: r.best?.source ?? null,
      status: r.status,
      reviewed: r.reviewed,
      warnings: r.best?.warnings ?? [],
    })),
    null,
    2,
  );

export const toText = (rows: Reviewed[]): string =>
  rows
    .filter((r) => r.final)
    .map(
      (r) =>
        `${labels.get(r.field)}: ${r.final}${r.best?.unit ? " " + r.best.unit : ""}${r.reviewed || r.status === "found" ? "" : " (não conferido)"}`,
    )
    .join("\n");
