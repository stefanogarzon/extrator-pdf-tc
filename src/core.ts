/** No DOM needed: works in Node on reports that have a text layer. */
export { FIELDS, type FieldDef } from "./core/dictionary";
export { toCsv, toJson, toText, formatValue, type Reviewed } from "./core/export";
export { extractReport } from "./core/resolve";
export type { Box, Candidate, FieldResult, PageText, Source, Status, Unit, Word } from "./core/types";
export { largestImageShare, needsOcr, readTextLayer } from "./pdf/native";
