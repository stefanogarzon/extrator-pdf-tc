# extrator-pdf-tc

TypeScript library that reads aortic CT reports (PDF, Portuguese or 3mensio in English) and returns the measurements
used to plan a TAVI. It runs in the browser: rules plus local OCR, no server, no AI model, no external request.

**This file is written for a coding agent (Claude Code) that will connect the library to an existing TypeScript
system.** Read it whole before editing. Sections 1 to 4 are all you need to integrate.

## 1. What is in the folder

| Path | Use |
|---|---|
| `lib/` | Built ES modules and types. Import from here through the package name. |
| `public/vendor/` | Static files needed at run time: OCR engine, Portuguese model, pdf.js worker (12 MB). |
| `examples/` | Two invented reports and the values that must come out of them. |
| `src/` | Source. `src/core/dictionary.ts` holds the wording of the reports. |
| `src/app/` | Demo screen in React. Not part of the library; useful as a model for the review screen. |

`lib/`, `public/vendor/` and `examples/` are built files. They come in the zip, not in the git repository. In a clone,
run `pnpm install && pnpm build:lib` first. To get the zip with the examples: `pnpm exec playwright install chromium`,
then `pnpm run package`.

## 2. Integrate

First find out in the host system: package manager, bundler, folder of static files, where the PDF comes from, and
whether that code runs in the browser. Then:

1. Copy this folder into the host repo (for example `packages/extrator-pdf-tc`) and add it as a dependency:
   `npm install ./packages/extrator-pdf-tc` or `pnpm add ./packages/extrator-pdf-tc`. Nothing needs to be built.
2. Copy `public/vendor` to the static folder of the host, so that it is served as `/vendor/`.
3. Call it from **browser code**:

```ts
import { configure, extractFromPdf, type FieldResult } from "extrator-pdf-tc";

configure({ assetsUrl: "/vendor/" }); // once, at start-up

export async function readTaviReport(file: File): Promise<FieldResult[]> {
  return extractFromPdf(await file.arrayBuffer(), ({ message }) => console.log(message));
}
```

Next.js or any server rendering: load it only on the client, with `await import("extrator-pdf-tc")` inside an event
handler or effect of a client component.

## 3. The result

One `FieldResult` per field (types in `lib/core/types.d.ts`):

```json
{
  "field": "annulus.area",
  "status": "found",
  "best": {
    "field": "annulus.area", "value": [450], "unit": "mm²", "raw": "4,5 cm²", "source": "native", "confidence": 100,
    "box": { "page": 1, "x0": 157.6, "y0": 87.7, "x1": 189.2, "y1": 96.7 }, "warnings": []
  },
  "others": []
}
```

| `status` | Meaning | What the host must do |
|---|---|---|
| `found` | Read from the text of the PDF and equal to what the page shows | May fill the form |
| `confirm` | Read by OCR | Show it beside the PDF and ask a person to confirm |
| `ambiguous` | Doubtful, or the report has two different values (`others`) | Do not fill in silently; show `best.warnings` and `others` |
| `missing` | Not in the report, or not recognised. No `best` | Leave empty. Never write 0 |

- `value` is `number[]` in `unit`, or a `string` for text fields and angles (`"RAO 12 CAUD 21"`). cm and cm² arrive
  converted to mm and mm²; `raw` keeps what was printed.
- `sinus.diameters` has two or three numbers. Other numeric fields have one.
- Core fields are always listed, even when missing. The others appear only when the report brings them.
- `box` is in PDF points from the top left corner of the page, for highlighting.

Rules that must survive the integration, because the values support a clinical decision:

- Store `status` (and whether a person reviewed it) next to every value. Do not drop it when mapping to the host model.
- Do not turn `confirm` or `ambiguous` into final data without a person looking at the PDF.
- Do not calculate missing values from others, and do not "fix" a report whose numbers disagree. The library only
  reports what is written.
- Reports are patient data: do not log their text, send them to another service or commit them to the repo.

## 4. Check that it works

In the running host, extract both files of `examples/` and compare with `examples/expected.json`, which maps each file
to `{ field: value }`:

- `text-report.pdf`: every value equal, all with status `found`.
- `scanned-report.pdf`: exercises the OCR and `vendor/`. No status may be `found`, and every value with status
  `confirm` must be equal. Some fields may come `ambiguous` or be absent: OCR drops digits, and the library
  prefers to leave a field out. Getting `annulus.min` 21.4 and `annulus.max` 26.8 shows that the OCR is working.

The network tab must show no request outside the host's own address.

| Symptom | Cause |
|---|---|
| 404 or "Setting up fake worker failed" | `vendor/` is not served at `assetsUrl` |
| Every value of a text report is `ambiguous` ("Não comparado com a imagem"), scans fail | `vendor/tesseract/` missing, or CSP blocks it |
| "API version does not match the Worker version" | The host has another `pdfjs-dist`; keep 6.5.438 for this package |
| `document is not defined` | It is running on the server; see the note on Next.js |
| `ArrayBuffer` is detached | pdf.js takes over the buffer; pass `buffer.slice(0)` to keep yours |
| TypeScript does not find the exported types | Use `"moduleResolution": "bundler"` |

Content Security Policy, if the host has one: `script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'`.
The library sets the global `workerSrc` of pdf.js, which matters if the host already uses pdf.js.

## 5. Other functions

- `openPdf(data)` and `readReport(doc, onProgress, isCancelled)`: the two halves of `extractFromPdf`, to keep the
  document open for display. `onProgress` gives the native text first and the OCR as it finishes. Use the values
  only when `done` is true: until then a status can still change.
- `closeOcr()`: frees the OCR engine.
- `FIELDS`: every field with its label and group in Portuguese. `toCsv`, `toJson`, `toText`: exports.
- `extrator-pdf-tc/core`: the same rules without the DOM, for Node. It reads only PDFs with a text layer: build each
  page with `readTextLayer(page)`, skip scans with `needsOcr(text, await inspectPage(page, OPS))`, and pass the
  pages to `extractReport(pages)`.

## 6. Limits

- The rules were written from seven reports in four layouts, and checked only against those. Check new layouts against
  the PDF before trusting them.
- Inside 3mensio figures only the two implant angles are read. Calcium volume is not.
- In the browser, each native value is compared with the picture of the page before `done`. Text that is hidden, covered
  or mapped to other characters makes the field `ambiguous`. The words that chose the field
  (structure, side, minimum or maximum, column header) are compared too, with the reason in `warnings`. `core` in Node has no picture: there `found` means only
  that the text layer holds the value, although `needsOcr` rejects scans and pages with invisible text.
- A PDF far larger than a report (300 pages, 5,000 words on a page) is refused with `ReportTooLargeError`. These limits
  cover the rules of this library, not pdf.js itself: in a shared server, still set a time and memory limit.
- OCR takes a few seconds per scan. A text report shows its values in a fraction of a second
  and takes 2 to 6 seconds more to compare values and labels with the page.

## 7. Change the rules

New wording goes in `src/core/dictionary.ts`, with an invented report that uses it in `tests/fixtures/reports.ts`.
Sides, minimum/maximum and short acronyms must stay out of the fuzzy list.

```sh
pnpm install
pnpm start                                   # demo screen at http://127.0.0.1:4319
pnpm lint && pnpm typecheck && pnpm test     # needs: pnpm exec playwright install chromium
pnpm build:lib                               # rebuilds lib/ and public/vendor/
```

How a value is read: `pdf/native.ts` or `ocr.ts` gives words with coordinates; `core/layout.ts` makes rows and cells;
`core/extract.ts` binds each value to a structure by label, column and heading; `core/phrases.ts` reads text fields;
`core/figures.ts` the angles; `core/resolve.ts` gives one result per field.

## 8. License

Apache License 2.0 (`LICENSE`, `NOTICE`). Components in `public/vendor/` keep their own licenses, listed in
`THIRD_PARTY.md`. Keep these files and the `LICENSE*` files of `vendor/` when you redistribute.

The software is provided "as is", without warranty. It is not a certified medical device.

## 9. Fields

| `field` | Group | Label |
|---|---|---|
| `phase` | Exame | Fase do ciclo |
| `morphology` | Valva | Morfologia da valva |
| `valveCalcification` | Valva | Calcificação valvar |
| `agatston` | Valva | Escore de cálcio |
| `annulus.min` | Anel | Anel: diâmetro mínimo |
| `annulus.max` | Anel | Anel: diâmetro máximo |
| `annulus.mean` | Anel | Anel: diâmetro médio |
| `annulus.diameter` | Anel | Anel: diâmetro (sem especificar) |
| `annulus.area` | Anel | Anel: área |
| `annulus.perimeter` | Anel | Anel: perímetro |
| `annulus.areaDerived` | Anel | Anel: diâmetro derivado da área |
| `annulus.perimeterDerived` | Anel | Anel: diâmetro derivado do perímetro |
| `annulus.eccentricity` | Anel | Anel: excentricidade |
| `lvot.min` | VSVE | VSVE: diâmetro mínimo |
| `lvot.max` | VSVE | VSVE: diâmetro máximo |
| `lvot.mean` | VSVE | VSVE: diâmetro médio |
| `lvot.diameter` | VSVE | VSVE: diâmetro (sem especificar) |
| `lvot.area` | VSVE | VSVE: área |
| `lvot.perimeter` | VSVE | VSVE: perímetro |
| `sinus.left` | Raiz | Seio esquerdo |
| `sinus.right` | Raiz | Seio direito |
| `sinus.non` | Raiz | Seio não coronariano |
| `sinus.diameters` | Raiz | Seios de Valsalva: diâmetros |
| `sinusHeight` | Raiz | Altura do seio de Valsalva |
| `stj.min` | Raiz | Junção sinotubular: diâmetro mínimo |
| `stj.max` | Raiz | Junção sinotubular: diâmetro máximo |
| `stj.mean` | Raiz | Junção sinotubular: diâmetro médio |
| `stj.diameter` | Raiz | Junção sinotubular: diâmetro (sem especificar) |
| `lcaHeight` | Raiz | Altura do tronco da coronária esquerda |
| `rcaHeight` | Raiz | Altura da coronária direita |
| `ascending.min` | Raiz | Aorta ascendente: diâmetro mínimo |
| `ascending.max` | Raiz | Aorta ascendente: diâmetro máximo |
| `ascending.mean` | Raiz | Aorta ascendente: diâmetro médio |
| `ascending.diameter` | Raiz | Aorta ascendente: diâmetro (sem especificar) |
| `ascending40.min` | Raiz | Aorta ascendente 40 mm acima do anel: diâmetro mínimo |
| `ascending40.max` | Raiz | Aorta ascendente 40 mm acima do anel: diâmetro máximo |
| `ascending40.mean` | Raiz | Aorta ascendente 40 mm acima do anel: diâmetro médio |
| `ascending40.diameter` | Raiz | Aorta ascendente 40 mm acima do anel: diâmetro (sem especificar) |
| `cia.right.min` | Acesso direito | Ilíaca comum direita: diâmetro mínimo |
| `cia.right.max` | Acesso direito | Ilíaca comum direita: diâmetro máximo |
| `cia.right.mean` | Acesso direito | Ilíaca comum direita: diâmetro médio |
| `cia.right.diameter` | Acesso direito | Ilíaca comum direita: diâmetro (sem especificar) |
| `cia.right.calcification` | Acesso direito | Ilíaca comum direita: calcificação |
| `eia.right.min` | Acesso direito | Ilíaca externa direita: diâmetro mínimo |
| `eia.right.max` | Acesso direito | Ilíaca externa direita: diâmetro máximo |
| `eia.right.mean` | Acesso direito | Ilíaca externa direita: diâmetro médio |
| `eia.right.diameter` | Acesso direito | Ilíaca externa direita: diâmetro (sem especificar) |
| `eia.right.calcification` | Acesso direito | Ilíaca externa direita: calcificação |
| `cfa.right.min` | Acesso direito | Femoral direita: diâmetro mínimo |
| `cfa.right.max` | Acesso direito | Femoral direita: diâmetro máximo |
| `cfa.right.mean` | Acesso direito | Femoral direita: diâmetro médio |
| `cfa.right.diameter` | Acesso direito | Femoral direita: diâmetro (sem especificar) |
| `cfa.right.calcification` | Acesso direito | Femoral direita: calcificação |
| `cia.left.min` | Acesso esquerdo | Ilíaca comum esquerda: diâmetro mínimo |
| `cia.left.max` | Acesso esquerdo | Ilíaca comum esquerda: diâmetro máximo |
| `cia.left.mean` | Acesso esquerdo | Ilíaca comum esquerda: diâmetro médio |
| `cia.left.diameter` | Acesso esquerdo | Ilíaca comum esquerda: diâmetro (sem especificar) |
| `cia.left.calcification` | Acesso esquerdo | Ilíaca comum esquerda: calcificação |
| `eia.left.min` | Acesso esquerdo | Ilíaca externa esquerda: diâmetro mínimo |
| `eia.left.max` | Acesso esquerdo | Ilíaca externa esquerda: diâmetro máximo |
| `eia.left.mean` | Acesso esquerdo | Ilíaca externa esquerda: diâmetro médio |
| `eia.left.diameter` | Acesso esquerdo | Ilíaca externa esquerda: diâmetro (sem especificar) |
| `eia.left.calcification` | Acesso esquerdo | Ilíaca externa esquerda: calcificação |
| `cfa.left.min` | Acesso esquerdo | Femoral esquerda: diâmetro mínimo |
| `cfa.left.max` | Acesso esquerdo | Femoral esquerda: diâmetro máximo |
| `cfa.left.mean` | Acesso esquerdo | Femoral esquerda: diâmetro médio |
| `cfa.left.diameter` | Acesso esquerdo | Femoral esquerda: diâmetro (sem especificar) |
| `cfa.left.calcification` | Acesso esquerdo | Femoral esquerda: calcificação |
| `angle.coplanar` | Implante | Ângulo de implante (3 cúspides) |
| `angle.overlap` | Implante | Ângulo de sobreposição de cúspides |
| `membranousSeptum` | Implante | Septo membranoso |
