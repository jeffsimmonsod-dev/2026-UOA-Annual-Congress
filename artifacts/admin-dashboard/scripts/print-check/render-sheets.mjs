// Renders the real <BadgeSheets> component to static HTML pages with FAKE
// people and real server-style QR SVGs, one file per layout, so
// check-print.py can print them to PDF in headless Chrome and measure them.
// Usage: node render-sheets.mjs <outDir>
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dashboard = path.resolve(here, "../..");
const apiServer = path.resolve(dashboard, "../api-server");
const requireApi = createRequire(path.join(apiServer, "package.json"));
const { build } = requireApi("esbuild");
const QRCode = requireApi("qrcode");

const outDir = path.resolve(process.argv[2] ?? "/tmp/badge-print-check");
mkdirSync(outDir, { recursive: true });

const entry = path.join(outDir, "entry.tsx");
writeFileSync(entry, `
import { renderToStaticMarkup } from "react-dom/server";
import { BadgeSheets } from "@/components/conference/badge-sheets";
export function render(badges, layoutId) { return renderToStaticMarkup(<BadgeSheets badges={badges} layoutId={layoutId} />); }
`);
await build({
  entryPoints: [entry],
  outfile: path.join(outDir, "entry.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  jsx: "automatic",
  nodePaths: [path.join(dashboard, "node_modules")],
  alias: { "@": path.join(dashboard, "src") },
  // React's server renderer uses require() for Node built-ins.
  banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
  logLevel: "warning",
});
const { render } = await import(pathToFileURL(path.join(outDir, "entry.mjs")).href);

// Fake people only (never real registrants): long names, accents, missing fields.
const FAKE = [
  ["Alexandria", "Montgomery-Vasquez", "OD, FAAO", "Wasatch Family Eye Care & Optical", "Salt Lake City", "Speaker"],
  ["Bo", "Lee", "OD", "Clear View", "Provo", "Attendee"],
  ["José", "Núñez", null, "Óptica del Valle", "Ogden", "Exhibitor staff"],
  ["Mary Ann", "O'Brien", "DO", null, null, "Guest"],
  ["Christopherson", "Smith", "OD", "Eye Associates", "St. George", "Attendee"],
  ["Li", "Wu", null, "Sample Practice", "Logan", "Student"],
  ["Sam", "Taylor", "OD", "Mountain Vision", "Park City", "Staff"],
];
const CODE_CHARS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const fakeCode = (i) => Array.from({ length: 8 }, (_, j) => CODE_CHARS[(i * 7 + j * 11) % 31]).join("");
async function badges(n) {
  return Promise.all(Array.from({ length: n }, async (_, i) => {
    const [firstName, lastName, credentials, practice, city, attendeeType] = FAKE[i % FAKE.length];
    const code = fakeCode(i);
    return {
      id: i + 1, firstName, lastName, credentials, practice, city, attendeeType,
      code: `${code.slice(0, 4)}-${code.slice(4)}`,
      qrSvg: await QRCode.toString(`UOA1:1:${code}`, { type: "svg", errorCorrectionLevel: "M", margin: 0 }),
      printedAt: null,
    };
  }));
}

const counts = { "6up": 13, "8up": 9, "10up": 11 };
for (const [layoutId, n] of Object.entries(counts)) {
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${layoutId}</title></head><body style="margin:0">${render(await badges(n), layoutId)}</body></html>`;
  writeFileSync(path.join(outDir, `${layoutId}.html`), html);
  console.log(`${layoutId}: ${n} fake badges -> ${path.join(outDir, `${layoutId}.html`)}`);
}
