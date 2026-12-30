/** Copies the OCR engine, its model and the pdf.js resources into public/, so nothing comes from a CDN. */
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const root = join(import.meta.dirname, "..");
const out = join(root, "public/vendor");
const require = createRequire(import.meta.url);
const tesseract = dirname(require.resolve("tesseract.js/package.json"));
const core = dirname(createRequire(join(tesseract, "package.json")).resolve("tesseract.js-core/package.json"));
const pdfjs = dirname(require.resolve("pdfjs-dist/package.json"));

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "tesseract"), { recursive: true });
cpSync(join(tesseract, "dist/worker.min.js"), join(out, "tesseract/worker.min.js"));
cpSync(join(tesseract, "dist/worker.min.js.LICENSE.txt"), join(out, "tesseract/worker.min.js.LICENSE.txt"));
cpSync(join(core, "tesseract-core-simd-lstm.wasm.js"), join(out, "tesseract/tesseract-core-simd-lstm.wasm.js"));
cpSync(
  join(root, "node_modules/@tesseract.js-data/por/4.0.0_best_int/por.traineddata.gz"),
  join(out, "tesseract/por.traineddata.gz"),
);
mkdirSync(join(out, "pdfjs"), { recursive: true });
cpSync(join(pdfjs, "build/pdf.worker.min.mjs"), join(out, "pdfjs/pdf.worker.min.mjs"));
for (const folder of ["cmaps", "standard_fonts", "wasm", "iccs"])
  cpSync(join(pdfjs, folder), join(out, "pdfjs", folder), { recursive: true });
