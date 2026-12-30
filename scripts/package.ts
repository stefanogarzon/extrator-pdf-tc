/** Builds the zip for another developer: tracked source, built library, static files and invented examples. */
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { cmList, expected, scanned } from "../tests/fixtures/reports";

const target = resolve(process.argv[2] ?? "extrator-pdf-tc.zip");
const work = mkdtempSync(join(tmpdir(), "extrator-"));
const out = join(work, "extrator-pdf-tc");
mkdirSync(join(out, "examples"), { recursive: true });

// Tracked files only, so nothing local can slip in. Agent settings of this repo stay here.
const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter(Boolean);
for (const file of tracked.filter((f) => !/^(CLAUDE\.md|\.claude\/|scripts\/validate-local\.ts)/.test(f)))
  cpSync(file, join(out, file));
for (const folder of ["lib", "public/vendor"]) cpSync(folder, join(out, folder), { recursive: true });

const text = await PDFDocument.create();
const font = await text.embedFont(StandardFonts.Helvetica);
const sheet = text.addPage([595, 842]);
cmList.forEach((line, i) => line.forEach(([x, t]) => sheet.drawText(t, { x, y: 790 - i * 16, size: 9, font })));
writeFileSync(join(out, "examples/text-report.pdf"), await text.save());

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 595, height: 842 }, deviceScaleFactor: 300 / 72 });
const spans = scanned.flatMap((line, i) =>
  line.map(
    ([x, t]) => `<span style="position:absolute;white-space:nowrap;left:${x}px;top:${50 + i * 24}px">${t}</span>`,
  ),
);
await page.setContent(
  `<body style="margin:0;font:11px Arial;transform:rotate(-1.1deg);transform-origin:0 0">${spans.join("")}</body>`,
);
const scan = await PDFDocument.create();
const image = await scan.embedPng(await page.screenshot());
scan.addPage([595, 842]).drawImage(image, { x: 0, y: 0, width: 595, height: 842 });
writeFileSync(join(out, "examples/scanned-report.pdf"), await scan.save());
await browser.close();
writeFileSync(
  join(out, "examples/expected.json"),
  JSON.stringify({ "text-report.pdf": expected.cmList, "scanned-report.pdf": expected.scanned }, null, 2) + "\n",
);

rmSync(target, { force: true });
execFileSync("zip", ["-qrX", target, "extrator-pdf-tc"], { cwd: work });
rmSync(work, { recursive: true });
console.log(target);
