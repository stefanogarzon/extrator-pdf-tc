# Third-party components

Redistributed in `public/vendor/`:

| Component | Version | License | Text |
|---|---|---|---|
| pdf.js (`pdfjs-dist`): worker, character maps, fonts, WASM decoders, color profiles | 6.5.438 | Apache-2.0; bundled parts have their own | `LICENSE`; `LICENSE*` files inside `public/vendor/pdfjs/` |
| tesseract.js: worker | 7.0.0 | Apache-2.0; bundles MIT and BSD-3-Clause code | `LICENSE`; `public/vendor/tesseract/worker.min.js.LICENSE.txt` |
| tesseract.js-core: Tesseract compiled to WASM | 7.0.0 | Apache-2.0 | `LICENSE` |
| Leptonica, inside tesseract.js-core | | BSD-2-Clause | `licenses/leptonica.txt` |
| Portuguese model (`@tesseract.js-data/por`, from the Tesseract project) | 1.0.0 | Package MIT; Tesseract models Apache-2.0 | `LICENSE` |

The other dependencies in `package.json` are installed from npm and are not redistributed here.
