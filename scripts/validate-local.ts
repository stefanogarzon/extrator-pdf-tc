/**
 * Runs the built app on real reports kept outside the repo and compares with the answer key.
 * Prints field codes and values only: never file names or report text.
 *
 * ~/.local/share/extrator-pdf-tc/cases.json: [{ "id", "file", "expected"?: { field: value } }]
 * Usage: pnpm validate [--all]
 */
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { preview } from "vite";

interface Case {
  id: string;
  file: string;
  expected?: Record<string, unknown>;
}
const cases = JSON.parse(readFileSync(join(homedir(), ".local/share/extrator-pdf-tc/cases.json"), "utf8")) as Case[];
const server = await preview();
const browser = await chromium.launch();
let silent = 0;
const queue = [...cases];
const reports = new Map<string, string>();
/** Kinds of warning only. Their full text quotes the report, which must not be printed. */
const reasons = (warnings = ""): string => {
  const kinds = [
    ["value differs from the picture", /(^|\W)A imagem da página mostra/],
    ["label differs from the picture", /No lugar de/],
    ["the picture has another word", /Só a imagem da página mostra/],
    ["not compared", /Não comparado/],
  ] as const;
  const hits = kinds.filter(([, pattern]) => pattern.test(warnings)).map(([kind]) => kind);
  return warnings ? ` ! ${hits.join(", ") || "other warning"}` : "";
};

async function check({ id, file, expected }: Case): Promise<void> {
  const lines: string[] = [];
  const print = (line: string) => lines.push(line);
  const page = await browser.newPage();
  page.on("console", (m) => {
    if (m.type() === "error") print(`  console error: ${m.text().slice(0, 200)}`);
  });
  const outside: string[] = [];
  page.on("request", (r) => {
    if (!/^(http:\/\/127\.0\.0\.1:4319|blob:|data:)/.test(r.url())) outside.push(new URL(r.url()).host);
  });
  await page.goto("http://127.0.0.1:4319/");
  const start = performance.now();
  await page.setInputFiles("input[type=file]", {
    name: "report.pdf",
    mimeType: "application/pdf",
    buffer: readFileSync(file),
  });
  await page.locator("tr[data-field]").first().waitFor();
  const first = performance.now() - start;
  await page.locator("[role=status][data-done=true], [role=status][data-failed=true]").waitFor({ timeout: 45_000 });
  if (await page.locator("[data-failed=true]").count()) {
    reports.set(id, [...lines, `== ${id}: FAILED ${await page.locator("[role=status]").textContent()}`].join("\n"));
    silent++;
    return page.close();
  }
  const total = performance.now() - start;
  const rows = await page
    .locator("tr[data-field]")
    .evaluateAll((nodes) => nodes.map((n) => ({ ...(n as HTMLElement).dataset })));
  const count = { right: 0, flagged: 0, missed: 0, wrong: 0 };
  print(
    `\n== ${id}: first values ${(first / 1000).toFixed(1)} s, all ${(total / 1000).toFixed(1)} s, outside requests ${outside.length}`,
  );
  for (const r of rows) {
    const want = expected ? JSON.stringify(expected[r.field!]) : undefined;
    const got = r.value || undefined;
    let verdict = "";
    if (expected) {
      if (want === got) {
        verdict = "ok";
        if (got) count.right++;
      } else if (r.status === "missing") {
        verdict = "MISSED";
        count.missed++;
      } else if (r.status === "found") {
        verdict = "WRONG";
        count.wrong++;
        silent++;
      } else {
        verdict = "FLAGGED";
        count.flagged++;
      }
    }
    if (process.argv.includes("--all") || !expected || verdict !== "ok")
      print(
        `${verdict.padEnd(8)}${r.status!.padEnd(10)}${r.field!.padEnd(26)}${got ?? ""}${verdict && verdict !== "ok" ? ` expected ${want}` : ""}${r.others !== "[]" ? ` others ${r.others}` : ""}${reasons(r.warnings)}`,
      );
  }
  for (const field of Object.keys(expected ?? {}))
    if (!rows.some((r) => r.field === field)) {
      count.missed++;
      print(`MISSED  absent    ${field} expected ${JSON.stringify(expected![field])}`);
    }
  if (expected) print(JSON.stringify(count));
  await page.close();
  reports.set(id, lines.join("\n"));
}
// Three at a time keeps the run short without starving the OCR threads, so times stay meaningful.
await Promise.all(
  [1, 2, 3].map(async () => {
    for (let next = queue.shift(); next; next = queue.shift()) await check(next);
  }),
);
for (const { id } of cases) console.log(reports.get(id));
await browser.close();
await server.close();
console.log(`\nWrong values shown as certain: ${silent}`);
process.exit(silent ? 1 : 0);
