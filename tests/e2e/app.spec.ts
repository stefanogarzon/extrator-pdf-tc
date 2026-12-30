import { expect, test, type Page } from "@playwright/test";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { expected, protocol, scanned, software, type Line } from "../fixtures/reports";

/** Draws text in Chromium and returns a PNG, so the PDF holds pixels and no text. */
const picture = (
  page: Page,
  lines: Line[],
  options: { w: number; h: number; step: number; size: number; dark?: boolean; tilt?: number },
) =>
  page.evaluate(
    ({ lines, options: o }) => {
      const scale = 3;
      const canvas = document.createElement("canvas");
      canvas.width = o.w * scale;
      canvas.height = o.h * scale;
      const c = canvas.getContext("2d")!;
      c.fillStyle = o.dark ? "black" : "white";
      c.fillRect(0, 0, canvas.width, canvas.height);
      c.scale(scale, scale);
      c.rotate(o.tilt ?? 0);
      c.fillStyle = o.dark ? "white" : "#222";
      c.font = `${o.size}px Arial`;
      lines.forEach((line, i) => line.forEach(([x, text]) => c.fillText(text, x, (o.dark ? 280 : 60) + i * o.step)));
      return canvas.toDataURL("image/png").split(",")[1]!;
    },
    { lines, options },
  );

async function textPdf(pages: Line[][], figure?: { png: string; x: number; y: number; w: number; h: number }) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const sheet = doc.addPage([595, 842]);
    lines.forEach((line, i) =>
      line.forEach(([x, text]) => sheet.drawText(text, { x, y: 790 - i * 16, size: 9, font })),
    );
    if (figure && lines === pages[pages.length - 1])
      sheet.drawImage(await doc.embedPng(figure.png), { x: figure.x, y: figure.y, width: figure.w, height: figure.h });
  }
  return Buffer.from(await doc.save());
}

async function open(page: Page, buffer: Buffer) {
  await page.setInputFiles("input[type=file]", { name: "report.pdf", mimeType: "application/pdf", buffer });
  await expect(page.locator("[role=status][data-done=true]")).toBeAttached({ timeout: 30_000 });
  return page.locator("tr[data-field]:not([data-value=''])").evaluateAll((rows) =>
    rows.map((r) => {
      const { field, value, status, warnings } = (r as HTMLElement).dataset;
      return { field: field!, value: JSON.parse(value!) as unknown, status: status!, warnings: warnings! };
    }),
  );
}
const asObject = (rows: { field: string; value: unknown }[]) => Object.fromEntries(rows.map((r) => [r.field, r.value]));

let outside: string[];
let errors: string[];
test.beforeEach(async ({ page, baseURL }) => {
  outside = [];
  errors = [];
  page.on("request", (r) => {
    if (!r.url().startsWith(baseURL!) && !/^(blob|data):/.test(r.url())) outside.push(r.url());
  });
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.goto("/");
});
test.afterEach(() => {
  expect(outside).toEqual([]);
  expect(errors).toEqual([]);
});

test("native text: right values, highlighted on the page", async ({ page }) => {
  const rows = await open(page, await textPdf([protocol]));
  expect(asObject(rows)).toEqual(expected.protocol);
  expect(rows.every((r) => r.status === "found")).toBe(true);
  await page.getByRole("button", { name: "Anel: área", exact: true }).click();
  await expect(page.locator(".mark")).toBeVisible();
});

test("scan with somebody else's bad text layer: OCR replaces it and asks for confirmation", async ({ page }) => {
  const png = await picture(page, scanned, { w: 595, h: 842, step: 24, size: 11, tilt: -0.02 });
  const doc = await PDFDocument.create();
  const sheet = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  sheet.drawText("Anel sistole 99,9x88,8mm Escore de calcio de 7 Agatston", {
    x: 40,
    y: 700,
    size: 10,
    font,
    color: rgb(1, 1, 1),
  });
  sheet.drawImage(await doc.embedPng(png), { x: 0, y: 0, width: 595, height: 842 });
  const rows = await open(page, Buffer.from(await doc.save()));
  // OCR may doubt itself, but it must not state anything else as certain.
  expect(rows.filter((r) => r.status === "found")).toEqual([]);
  const wrong = rows.filter(
    (r) =>
      r.status === "confirm" &&
      JSON.stringify(r.value) !== JSON.stringify((expected.scanned as Record<string, unknown>)[r.field]),
  );
  expect(wrong).toEqual([]);
  expect(asObject(rows)).toMatchObject({
    "annulus.min": [21.4],
    "annulus.max": [26.8],
    "annulus.area": [447],
    agatston: [2210],
  });

  const area = page.locator("tr[data-field='annulus.area']");
  await area.getByRole("button", { name: "Está certo" }).click();
  await expect(area.getByText("Conferido")).toBeVisible();
});

test("software report: table from text, angle from the figure", async ({ page }) => {
  const png = await picture(
    page,
    [
      [
        [13, "RAO:"],
        [42, "16°"],
        [212, "Caudal:"],
        [252, "24°"],
      ],
    ],
    { w: 280, h: 300, step: 10, size: 8, dark: true },
  );
  const captions: Line[] = [
    [
      [123, "Deployment Angle"],
      [394, "R-L Cusp Overlap View"],
    ],
  ];
  const rows = await open(page, await textPdf([software, captions], { png, x: 305, y: 480, w: 280, h: 300 }));
  const { "angle.overlap": overlap, ...table } = asObject(rows);
  expect(table).toEqual(expected.software);
  expect(overlap).toBe("RAO 16 CAUD 24");
  expect(rows.find((r) => r.field === "angle.overlap")!.status).not.toBe("found");
});

test("a file that is not a PDF gives a message", async ({ page }) => {
  await page.setInputFiles("input[type=file]", {
    name: "x.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("nope"),
  });
  await expect(page.getByRole("status")).toContainText("Não foi possível ler o PDF");
});
