import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOTS = ["src/app", "src/components"];
const DIACRITICS = /[ăâîșțĂÂÎȘȚşţŞŢ]/;
const hits = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      walk(full);
      continue;
    }
    if (!/\.(ts|tsx|js|jsx|json|css)$/.test(name)) continue;
    const text = readFileSync(full, "utf8");
    const lines = text.split(/\r?\n/);
    lines.forEach((line, index) => {
      if (DIACRITICS.test(line)) hits.push(`${full}:${index + 1}: ${line.trim()}`);
    });
  }
}

for (const root of ROOTS) walk(root);

if (hits.length) {
  console.error("Romanian diacritics found in UI sources:");
  for (const hit of hits) console.error(hit);
  process.exit(1);
}

console.log("English UI check passed: no Romanian diacritics in src/app or src/components.");
