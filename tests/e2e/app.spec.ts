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

test("text that the page does not show is not stated as certain", async ({ page }) => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const sheet = doc.addPage([595, 842]);
  // White text under a visible number that is only a drawing.
  sheet.drawText("Altura do seio de Valsalva: 18,5 mm", { x: 60, y: 700, size: 11, font, color: rgb(1, 1, 1) });
  const png = await picture(page, [[[5, "Altura do seio de Valsalva: 24,1 mm"]]], {
    w: 260,
    h: 70,
    step: 10,
    size: 11,
  });
  sheet.drawImage(await doc.embedPng(png), { x: 55, y: 690, width: 260, height: 70, opacity: 0.99 });
  sheet.drawText("Altura da coronaria direita: 15,5 mm", { x: 60, y: 600, size: 11, font });
  const rows = await open(page, Buffer.from(await doc.save()));
  expect(rows.find((r) => r.field === "sinusHeight")).toMatchObject({ status: "ambiguous" });
  expect(rows.find((r) => r.field === "rcaHeight")).toMatchObject({ status: "found", value: [15.5] });
});

test("a scan cut in strips goes to OCR even with a text layer", async ({ page }) => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const sheet = doc.addPage([595, 842]);
  sheet.drawText("Anel sistole 99,9x88,8mm Escore de calcio de 7 Agatston", { x: 40, y: 700, size: 10, font });
  const top = await picture(page, scanned, { w: 595, h: 421, step: 24, size: 11 });
  const blank = await picture(page, [], { w: 595, h: 421, step: 24, size: 11 });
  sheet.drawImage(await doc.embedPng(top), { x: 0, y: 421, width: 595, height: 421 });
  sheet.drawImage(await doc.embedPng(blank), { x: 0, y: 0, width: 595, height: 421 });
  const rows = await open(page, Buffer.from(await doc.save()));
  expect(rows.filter((r) => r.status === "found")).toEqual([]);
  expect(asObject(rows)).toMatchObject({ "annulus.min": [21.4], "annulus.max": [26.8] });
});

test("a review mark does not pass to a reading that arrives later", async ({ page }) => {
  const png = await picture(page, [[[40, "Altura do seio de Valsalva: 21,5 mm"]]], {
    w: 595,
    h: 842,
    step: 24,
    size: 12,
  });
  const doc = await PDFDocument.load(await textPdf([[[[60, "Altura do seio de Valsalva: 18,5 mm"]]]]));
  doc.addPage([595, 842]).drawImage(await doc.embedPng(png), { x: 0, y: 0, width: 595, height: 842 });
  await page.setInputFiles("input[type=file]", {
    name: "r.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(await doc.save()),
  });
  const row = page.locator("tr[data-field='sinusHeight']");
  await row.getByRole("textbox").fill("18,6");
  await expect(row.getByText("Conferido")).toBeVisible();
  await expect(page.locator("[role=status][data-done=true]")).toBeAttached({ timeout: 30_000 });
  await expect(row.getByText("Ambíguo")).toBeVisible();
  await expect(row.getByRole("textbox")).toHaveValue("18,6");
});

test("a page declared far too large is still read", async ({ page }) => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([14000, 14000]).drawText("Altura do seio de Valsalva: 18,5 mm", { x: 600, y: 7000, size: 200, font });
  const rows = await open(page, Buffer.from(await doc.save()));
  expect(asObject(rows)).toEqual({ sinusHeight: [18.5] });
});

test("an oversized document is refused with a message", async ({ page }) => {
  const doc = await PDFDocument.create();
  for (let i = 0; i < 301; i++) doc.addPage([100, 100]);
  await page.setInputFiles("input[type=file]", {
    name: "x.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(await doc.save()),
  });
  await expect(page.getByRole("status")).toContainText("grande demais");
});

test("a warning that arrives later reopens the review", async ({ page }) => {
  const doc = await PDFDocument.load(await textPdf([protocol]));
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const sheet = doc.insertPage(0, [595, 842]);
  sheet.drawText("Altura do seio de Valsalva: 18,5 mm", { x: 60, y: 700, size: 11, font, color: rgb(1, 1, 1) });
  sheet.drawText("Laudo de exemplo com texto nativo nesta linha", { x: 60, y: 600, size: 11, font });
  const buffer = Buffer.from(await doc.save());
  await page.setInputFiles("input[type=file]", { name: "r.pdf", mimeType: "application/pdf", buffer });
  const row = page.locator("tr[data-field='sinusHeight']");
  await row.getByRole("textbox").fill("18,6");
  await expect(row.getByText("Conferido")).toBeVisible();
  await expect(page.locator("[role=status][data-done=true]")).toBeAttached({ timeout: 30_000 });
  await expect(row.getByText("Ambíguo")).toBeVisible();
});

test("a number further along the row does not confirm a value", async ({ page }) => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const sheet = doc.addPage([595, 842]);
  sheet.drawText("Altura do seio de Valsalva: 26,8 mm", { x: 60, y: 700, size: 11, font, color: rgb(1, 1, 1) });
  const drawn: Line[] = [
    [
      [5, "Altura do seio de Valsalva: 24,1 mm"],
      [235, "26,8 mm"],
    ],
  ];
  const png = await picture(page, drawn, { w: 320, h: 70, step: 10, size: 11 });
  sheet.drawImage(await doc.embedPng(png), { x: 55, y: 690, width: 320, height: 70 });
  sheet.drawText("Laudo de exemplo com texto nativo nesta linha", { x: 60, y: 600, size: 11, font });
  const rows = await open(page, Buffer.from(await doc.save()));
  expect(rows.find((r) => r.field === "sinusHeight")).toMatchObject({ status: "ambiguous" });
});

test("without the OCR files a text report still comes out, with nothing certain", async ({ page }) => {
  await page.route("**/vendor/tesseract/**", (route) => route.fulfill({ status: 404 }));
  await page.setInputFiles("input[type=file]", {
    name: "r.pdf",
    mimeType: "application/pdf",
    buffer: await textPdf([protocol]),
  });
  await expect(page.locator("[role=status][data-done=true]")).toBeAttached({ timeout: 35_000 });
  await expect(page.locator("tr[data-status=found]")).toHaveCount(0);
  await expect(page.locator("tr[data-field='annulus.area']")).toHaveAttribute("data-value", "[488]");
  errors = []; // the missing file is reported in the console, as it should
});

test("a right number under a label that the page does not show is not certain", async ({ page }) => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const sheet = doc.addPage([595, 842]);
  const write = (text: string, x: number, y: number, visible = true) =>
    sheet.drawText(text, { x, y, size: 11, font, color: visible ? rgb(0, 0, 0) : rgb(1, 1, 1) });
  const after = (text: string) => 60 + font.widthOfTextAtSize(text, 11);
  // The drawn side is the opposite of the one in the text layer; the number is the same.
  const start = "Altura da coronaria ";
  write(start, 60, 700);
  write("direita", after(start), 700, false);
  const png = await picture(page, [[[0, "esquerda"]]], { w: 48, h: 70, step: 10, size: 11 });
  sheet.drawImage(await doc.embedPng(png), { x: after(start), y: 690, width: 48, height: 70 });
  write(": 15,5 mm", after(start + "esquerda") + 2, 700);
  // The same words, shown as they are.
  write("Altura do seio de Valsalva: 18,5 mm", 60, 600);
  const rows = await open(page, Buffer.from(await doc.save()));
  expect(rows.find((r) => r.field === "rcaHeight")).toMatchObject({ status: "ambiguous", value: [15.5] });
  expect(rows.find((r) => r.field === "sinusHeight")).toMatchObject({ status: "found", value: [18.5] });
});

test("a word that only the page has makes the field doubtful", async ({ page }) => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const sheet = doc.addPage([595, 842]);
  const write = (text: string, x: number, y: number, visible = true) =>
    sheet.drawText(text, { x, y, size: 11, font, color: visible ? rgb(0, 0, 0) : rgb(1, 1, 1) });
  const patch = async (text: string, x: number, y: number, w: number) => {
    const png = await picture(page, [[[0, text]]], { w, h: 70, step: 10, size: 11 });
    sheet.drawImage(await doc.embedPng(png), { x, y: y - 10, width: w, height: 70 });
  };
  // The page says "Femoral superficial", which is another vessel; the text layer leaves the word out.
  write("Femoral direita", 60, 700);
  await patch("superficial", 141, 700, 56);
  write(": 6,5 mm", 198, 700);
  write("Altura do seio de Valsalva: 18,5 mm", 60, 500);
  const rows = await open(page, Buffer.from(await doc.save()));
  expect(rows.find((r) => r.field === "cfa.right.diameter")).toMatchObject({ status: "ambiguous" });
  expect(rows.find((r) => r.field === "sinusHeight")).toMatchObject({ status: "found" });
});
