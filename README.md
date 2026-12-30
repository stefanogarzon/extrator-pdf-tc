# extrator-pdf-tc

Reads aortic CT reports (PDF) in the browser and extracts the measurements used to plan a TAVI.
Everything runs on this computer: no server, no network request, nothing stored.

## Run

```sh
pnpm install
pnpm start        # builds and opens http://127.0.0.1:4319
```

## How it works

1. `src/pdf/native.ts`: words with coordinates from the text layer. A page that is one large image is a scan, and its
   text layer, if any, is ignored.
2. `src/ocr.ts`: Tesseract (WASM, fixed build and Portuguese model) for scans and for the angle figures of 3mensio.
3. `src/core/layout.ts`: rows and cells from the coordinates, corrected for the tilt of a scan.
4. `src/core/extract.ts`: binds each value to a structure by label, column and heading. `phrases.ts` handles the
   fields that are text, and `figures.ts` the angles.
5. `src/core/resolve.ts`: one result per field: `found`, `confirm` (read by OCR), `ambiguous` or `missing`.

To support new wording, edit `src/core/dictionary.ts` and add a report with that wording to `tests/fixtures/reports.ts`.

## Checks

```sh
pnpm lint && pnpm typecheck && pnpm test
pnpm validate     # real reports listed in ~/.local/share/extrator-pdf-tc/cases.json
```

`cases.json` is a list of `{ "id", "file", "expected": { "annulus.area": [450] } }`. The output has field codes and
values only. Fixtures in the repo are invented.

## Limits

- Calcium volume and other values that exist only inside 3mensio figures are not read, except the two implant angles.
- The rules were written from seven reports in four layouts. New layouts need a check against the PDF.
