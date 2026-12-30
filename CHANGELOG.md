# Changelog

## 0.3.1

- A label confirmed by a close look no longer hides another deciding word further along its row.

## 0.3.0

- The words that chose a field are compared with the picture of the page too, not only the value.
- `Candidate` has a new optional `label` with those words.

## 0.2.0

- Native values are compared with the picture of the page; a disagreement makes the field `ambiguous`.
- Scans made of strips, masks or repeated images, and pages with invisible text, go to OCR.
- Oversized PDFs are refused with `ReportTooLargeError`, and the slow paths over PDF text are now linear.
- A review mark no longer survives a change of the value it was given to.
- CSV cells are safe also in spreadsheets that use a comma or a tab as separator.
- Breaking: `largestImageShare` is replaced by `inspectPage`, whose result goes to `needsOcr`.

## 0.1.1

- Apache 2.0 license.

## 0.1.0

- First version.
