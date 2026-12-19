// Draws the docs' diagrams: each docs/diagrams/<name>.mmd (Mermaid) becomes
// docs/assets/diagrams/<name>.svg and <name>-dark.svg, drawn with pele (https://pele.run) in the
// site's colours. A page shows both, one per theme:
//
//   <Frame>
//     <img className="diagram block dark:hidden" src="/assets/diagrams/<name>.svg" alt="…" />
//     <img className="diagram hidden dark:block" src="/assets/diagrams/<name>-dark.svg" alt="…" />
//   </Frame>
//
// `node scripts/diagrams.mjs` writes them; `--check` (in `pnpm lint`) fails when one is missing
// or out of date, so a diagram never drifts from its source.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { render } from "pele";

const check = process.argv.includes("--check");
const root = new URL("..", import.meta.url).pathname;
const sources = join(root, "docs", "diagrams");
const out = join(root, "docs", "assets", "diagrams");

/**
 * The site's colours, as pele's variables: Mintlify's neutral greys for text, lines and boxes,
 * the primary (docs.json: #3d3df5, #7b7bff in dark) for borders and accents. The background is
 * transparent, so a diagram sits on its frame in either theme.
 */
const THEMES = {
  "": {
    "--pele-bg": "transparent",
    "--pele-fg": "#1f2030",
    "--pele-muted": "#5f6275",
    "--pele-line": "#8b8fa3",
    "--pele-surface": "#ffffff",
    "--pele-surface-alt": "#f4f5fa",
    "--pele-border": "#c3c3f7",
    "--pele-accent": "#3d3df5",
    "--pele-radius": "8px",
  },
  "-dark": {
    "--pele-bg": "transparent",
    "--pele-fg": "#e4e4e7",
    "--pele-muted": "#a1a1aa",
    "--pele-line": "#71717a",
    "--pele-surface": "#24252b",
    "--pele-surface-alt": "#1e1f24",
    "--pele-border": "#45458a",
    "--pele-accent": "#7b7bff",
    "--pele-radius": "8px",
  },
};

const FONT = "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";

/** The diagram with the theme's variables set on its root, so it is right inside an <img>. */
function themed(svg, vars) {
  const set = Object.entries(vars)
    .map(([name, value]) => `${name}:${value}`)
    .join(";");
  if (!svg.includes(' style="')) throw new Error("pele's SVG has no style on its root");
  return `${svg.replace(' style="', ` style="${set};`)}\n`;
}

mkdirSync(out, { recursive: true });
const wanted = new Set();
const stale = [];
for (const file of readdirSync(sources).filter((f) => f.endsWith(".mmd"))) {
  const name = file.slice(0, -4);
  const { svg } = render(readFileSync(join(sources, file), "utf8"), {
    fontFamily: FONT,
    idPrefix: name,
    padding: 16,
  });
  for (const [suffix, vars] of Object.entries(THEMES)) {
    const target = `${name}${suffix}.svg`;
    wanted.add(target);
    const text = themed(svg, vars);
    const path = join(out, target);
    if (check) {
      if (!existsSync(path) || readFileSync(path, "utf8") !== text) stale.push(target);
    } else writeFileSync(path, text);
  }
}
for (const file of readdirSync(out)) {
  if (wanted.has(file)) continue;
  if (check) stale.push(`${file} (no source)`);
  else rmSync(join(out, file));
}
if (stale.length > 0) {
  console.error(`Diagrams out of date: ${stale.join(", ")}. Run \`node scripts/diagrams.mjs\`.`);
  process.exit(1);
}
console.log(`Diagrams: ${wanted.size} files ${check ? "up to date" : "written"}.`);
