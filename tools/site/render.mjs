// Node computes the JavaScript-specific release fingerprint and SVG rounding.
import fs from "node:fs";
import path from "node:path";
import { buildManifest } from "./manifest.mjs";

const folder = process.argv[2];
const options = JSON.parse(fs.readFileSync(0, "utf8"));
const release = [];
for (const tier of [1, 2, 3]) {
  const file = path.join(folder, "gsc_tier_" + tier + ".txt");
  for (const line of fs.readFileSync(file, "utf8").trimEnd().split("\n")) {
    release.push({ ...JSON.parse(line), tier });
  }
}
const { manifest, missing, dropped } = buildManifest({ ...options, release });
fs.writeFileSync(
  path.join(folder, "site-manifest.json"),
  JSON.stringify(manifest) + "\n",
  { flag: "wx" },
);
process.stdout.write(JSON.stringify({ missing, dropped }));
