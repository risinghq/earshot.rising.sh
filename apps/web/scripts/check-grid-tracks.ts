// A bare `1fr` column is `minmax(auto, 1fr)`: it never shrinks below its
// content, so one long name or title widens the column and the page with it.
// `minmax(0, 1fr)` lets the column shrink and the text wrap. This check fails
// on any bare `fr` column under client/styles, after proving on its fixtures
// that it still finds one.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const columns =
  /^[ \t]*(grid-template-columns|grid-auto-columns|--[\w-]*col[\w-]*)\s*:([^;]+);/gm;
const bareFr = /(?<!minmax\([^()]*)\b\d*\.?\d+fr\b/;

type Column = { line: number; text: string; bare: boolean };

function columnDeclarations(css: string): Column[] {
  return [...css.matchAll(columns)].map((m) => ({
    line: css.slice(0, m.index).split("\n").length,
    text: m[0].trim(),
    bare: bareFr.test(m[2]),
  }));
}

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".css"))
    .map((f) => join(dir, f));
}

const root = join(import.meta.dirname, "..");
const fixtures = join(import.meta.dirname, "fixtures", "grid-tracks");
const bad = columnDeclarations(readFileSync(join(fixtures, "bad.css"), "utf8"));
const good = columnDeclarations(
  readFileSync(join(fixtures, "good.css"), "utf8"),
);
const missed = bad.filter((c) => !c.bare);
const wrong = good.filter((c) => c.bare);
if (bad.length === 0 || missed.length > 0 || wrong.length > 0) {
  for (const c of missed)
    console.error(`bad.css:${c.line} not caught: ${c.text}`);
  for (const c of wrong) console.error(`good.css:${c.line} flagged: ${c.text}`);
  console.error("check-grid-tracks: the fixtures no longer prove the check");
  process.exit(1);
}

const found = cssFiles(join(root, "client", "styles")).flatMap((file) =>
  columnDeclarations(readFileSync(file, "utf8"))
    .filter((c) => c.bare)
    .map((c) => `${relative(root, file)}:${c.line}: ${c.text}`),
);
if (found.length > 0) {
  console.error(found.join("\n"));
  console.error(
    "Write minmax(0, 1fr), not 1fr: a bare fr column grows with its text.",
  );
  process.exit(1);
}
