// Verify the published UI in a real browser without consulting the segmentation engine.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const [folder, port = "4419"] = process.argv.slice(2);
if (
  !folder ||
  folder === "--help" ||
  !/^\d+$/.test(port) ||
  +port < 1 ||
  +port > 65535
) {
  console.error("Usage: node tools/check_site.mjs SITE_DIRECTORY [PORT]");
  process.exit(folder === "--help" ? 0 : 2);
}

function inventory() {
  const source = JSON.parse(
    fs.readFileSync(path.join(folder, "site-manifest.json"), "utf8"),
  );
  const rows = new Map();
  for (const tier of [1, 2, 3]) {
    const lines = fs
      .readFileSync(path.join(folder, "gsc_tier_" + tier + ".txt"), "utf8")
      .trimEnd()
      .split("\n");
    for (const line of lines) {
      const { char, strokes } = JSON.parse(line);
      assert.equal(source.characters[char]?.tier, tier, char);
      assert(!rows.has(char), "Duplicate release member " + char);
      rows.set(char, strokes);
    }
  }
  assert.equal(source.release.accepted, rows.size);
  assert.equal(Object.keys(source.characters).length, rows.size);
  return {
    source,
    rows,
    forms: new Map(source.components.map((c) => [c.form, c])),
  };
}

// The six pixels outside each edge let us see ink lost to the viewport.
// Chromium's even-odd fill uses the same units as the 100 px site preview.
function installProbe() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 112;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  window.measureInk = (d) => {
    context.resetTransform();
    context.clearRect(0, 0, 112, 112);
    context.setTransform(
      100 / 1024,
      0,
      0,
      -100 / 1024,
      6,
      6 + (900 * 100) / 1024,
    );
    context.fill(new Path2D(d), "evenodd");
    const pixels = context.getImageData(0, 0, 112, 112).data;
    let visible = 0,
      cropped = 0;
    for (let p = 3; p < pixels.length; p += 4) {
      if (!pixels[p]) continue;
      const j = p >> 2,
        x = (j % 112) - 6,
        y = Math.floor(j / 112) - 6;
      if (x >= 100 || x < 0 || y >= 100 || y < 0) cropped += pixels[p];
      else visible += pixels[p];
    }
    return { visible: visible / 255, cropped: cropped / 255 };
  };
}

function readTiles(tiles) {
  return tiles.map((tile) => {
    const svg = tile.querySelector("svg");
    const { width, height } = svg.getBoundingClientRect();
    const pens = Array.from(svg.querySelectorAll("path"), (path) => {
      const d = path.getAttribute("d");
      return {
        index: Number(path.dataset.index) - 1,
        d,
        owned: path.classList.contains("owned"),
        ...window.measureInk(d),
      };
    });
    return { char: tile.dataset.char, width, height, pens };
  });
}

async function visit(page) {
  const { source, rows, forms } = inventory();
  const seen = new Set();
  const faults = [];
  const url = "http://127.0.0.1:" + port + "/radicals/";
  page.on("pageerror", (error) => faults.push(error.message));
  page.on("requestfailed", (request) => faults.push(request.url()));
  page.on("response", (response) => {
    if (!response.ok()) faults.push(response.url());
  });
  await page.goto(url);
  const wait = () =>
    page.waitForFunction(
      () =>
        document.querySelector("#grid")?.getAttribute("aria-busy") ===
          "false" && document.querySelector(".tile svg"),
    );
  await wait();
  await page.evaluate(installProbe);
  await page.click("#reset");
  let strokes = 0,
    highlighted = 0,
    pages = 0;
  function checkInk(char, index, { visible, cropped }) {
    const name = char + " #" + (index + 1);
    if (!visible) faults.push("Empty stroke " + name);
    if (cropped)
      faults.push("Viewport clipped " + name + " by " + cropped + " px²");
  }
  while (true) {
    await wait();
    assert.equal(await page.textContent("#notice"), "");
    const results = await page.$$eval(".tile", readTiles);
    for (const { char, width, height, pens } of results) {
      assert(!seen.has(char), "Repeated tile " + char);
      seen.add(char);
      const paths = rows.get(char),
        meta = source.characters[char];
      const ids = forms.get(meta.form)?.ids ?? [];
      assert.deepEqual(
        [width, height, pens.length],
        [100, 100, paths.length],
        char,
      );
      assert.equal(new Set(pens.map((p) => p.index)).size, paths.length, char);
      for (const pen of pens) {
        assert.equal(pen.d, paths[pen.index], char);
        assert.equal(pen.owned, ids.includes(meta.parts[pen.index]), char);
        checkInk(char, pen.index, pen);
        strokes++;
      }
      if (pens.some((p) => p.owned)) highlighted++;
    }
    pages++;
    if (pages % 20 === 0)
      console.error("Inspected", seen.size, "of", rows.size);
    if (await page.isDisabled("#next")) break;
    await page.click("#next");
  }
  assert.deepEqual(seen, new Set(rows.keys()));
  const samples = await page.evaluate(
    (items) => items.map((c) => c.strokes.map(window.measureInk)),
    source.components,
  );
  samples.forEach((pens, i) =>
    pens.forEach((ink, j) =>
      checkInk("form " + source.components[i].form, j, ink),
    ),
  );
  return {
    characters: seen.size,
    strokes,
    highlighted,
    samples: samples.length,
    pages,
    faults,
  };
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 950 },
  });
  const result = await visit(page);
  console.log(JSON.stringify(result));
  if (result.faults.length) process.exitCode = 1;
} finally {
  await browser.close();
}
