// Small invented drawings exercise IDS ownership separately from the production catalogue.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ordered, Ownership } from "../tools/site/ids.mjs";
import { assignments, RadicalForms } from "../tools/site/radicals.mjs";
import { buildManifest, releaseFingerprint } from "../tools/site/manifest.mjs";
import { groupForms } from "../tools/site/groups.mjs";

const basic = (...names) => ({
  glyph: {
    type: "basic_component",
    strokes: names.map((feature) => ({ feature })),
  },
});
const branch = (operator, ...operandList) => ({
  glyph: { type: "compound", operator, operandList },
});
const assignment = (char, code) =>
  "U+" +
  char.codePointAt(0).toString(16).toUpperCase().padStart(4, "0") +
  "\tkRSUnicode\t" +
  code;
const table = (rows) => rows.map(([c, v]) => assignment(c, v)).join("\n");
function strokes(char, count, tier = 1) {
  return {
    char,
    tier,
    strokes: Array.from(
      { length: count },
      (_, i) => "M 0 0 L " + (i + 2) + " 0 L 1 2 Z",
    ),
    medians: Array.from({ length: count }, () => [
      [0, 0],
      [1, 1],
    ]),
  };
}

test("first Unihan value, prime and negative residual are independent of order in the input", () => {
  const chars = new Set("王红");
  const rs = assignments(
    "#\tkRSUnicode\n" +
      table([
        ["红", "120'.3 120.4"],
        ["王", "96.-1"],
      ]),
    chars,
  );
  assert.equal(rs.keys.get("红"), "120-0");
  assert.equal(rs.restOf.get("王"), -1);
  assert.equal(rs.unifiedOf.get(96), "玉");
  assert.throws(() => assignments("", chars), /Missing/);
  assert.throws(() => assignments(table([["王", "0.0"]]), chars), /Invalid/);
  assert.throws(
    () =>
      assignments(
        table([
          ["王", "96.-1"],
          ["王", "96.-1"],
        ]),
        chars,
      ),
    /duplicate/,
  );
});

test("interleaving consumes each operand once and zero takes the remainder", () => {
  const parts = [
      [1, 4],
      [2, 3],
    ],
    plan = [
      { index: 0, strokes: 1 },
      { index: 1, strokes: 0 },
      { index: 0, strokes: 0 },
    ];
  assert.deepEqual(ordered(parts, plan, "X"), [1, 2, 3, 4]);
  assert.deepEqual(parts, [
    [1, 4],
    [2, 3],
  ]);
  assert.throws(() => ordered(parts, plan.slice(0, 2), "X"), /omits/);
  assert.throws(() => ordered(parts, [{ index: 1, strokes: 3 }], "X"), /count/);
  assert.throws(
    () => ordered(parts, [{ index: -1, strokes: 1 }], "X"),
    /index/,
  );
});

test("identity, derived and spliced components preserve leaf indices when opened", () => {
  const models = {
    A: basic("a", "b"),
    B: { glyph: { type: "identity", source: "A" } },
    C: {
      glyph: {
        type: "derived_component",
        source: "B",
        strokes: [{ feature: "reference", index: 1 }, { feature: "c" }],
      },
    },
    D: {
      glyph: { ...branch("⿰", "B", "C").glyph, type: "spliced_component" },
    },
    E: branch("⿱", "D", "A"),
  };
  const sequence = [
    ["a", "A", 0],
    ["b", "A", 1],
    ["b", "A", 1],
    ["c", "C", 1],
    ["a", "A", 0],
    ["b", "A", 1],
  ];
  const owner = new Ownership({ models, characters: { E: { sequence } } });
  assert.deepEqual(owner.parts("E"), [..."DDDDAA"]);
  assert.deepEqual(owner.parts("E", [[0, 1]]), [..."BBCCAA"]);
  sequence.pop();
  assert.throws(() => owner.parts("E"), /differs/);
  const cycle = new Ownership({
    models: { X: branch("⿰", "X", "X") },
    characters: { X: { sequence: [] } },
  });
  assert.throws(() => cycle.parts("X"), /Cyclic/);
  assert.throws(() => owner.leaf("Z"), /Missing/);
});

test("a split radical needs distinct branches, unique hits and matching constituent order", () => {
  const models = {
    行: branch("⿰", "彳", "亍"),
    A: branch("⿲", "彳", "木", "亍"),
    B: branch("⿰", "木", "亍"),
    C: branch("⿲", "亍", "木", "彳"),
    D: branch("⿲", "彳", "彳", "亍"),
    E: branch("⿱", "A", "木"),
    F: branch("⿰", "彳", "B"),
  };
  const forms = new RadicalForms(
    { models },
    { radicalOf: new Map(), unifiedOf: new Map([[144, "行"]]) },
  );
  assert.equal(forms.locateSplit("A", 144).pos, "⿲0");
  for (const c of "BCDE") assert.equal(forms.locateSplit(c, 144), null, c);
  assert.deepEqual(forms.locateSplit("F", 144).paths, [[0], [1, 1]]);
});

test("a shared side component cannot light half of a self radical or a neighbouring stroke", () => {
  const results = new Map([
    ["A", { id: "A", pos: "self" }],
    ["B", { id: "A", pos: "nested" }],
  ]);
  const { entries, dropped } = groupForms(
    "1",
    { single: true, label: "A", results },
    { A: ["P", "Q"], B: ["P", "A", "A"] },
  );
  assert.deepEqual(entries[0].ids, ["A"]);
  assert.deepEqual(
    entries[0].members.map((x) => x.numbers),
    [[1, 2]],
  );
  assert.deepEqual(dropped, [{ form: "1", char: "A" }]);
});

function toy() {
  const models = {
    木: basic("a"),
    林: branch("⿰", "木", "木"),
    A: basic("b"),
    B: branch("⿰", "木", "A"),
    C: branch("⿱", "林", "A"),
  };
  const release = [
    strokes("C", 3),
    strokes("B", 2, 3),
    strokes("木", 1),
    strokes("林", 2),
  ];
  const owner = new Ownership({ models, characters: {} });
  const characters = Object.fromEntries(
    release.map((g) => [
      g.char,
      { tier: g.tier, sequence: owner.leaf(g.char) },
    ]),
  );
  const unihan = table(
    release.map((g) => [g.char, g.char === "木" ? "75.0" : "75.1"]),
  );
  return {
    catalog: { models, characters },
    release,
    unihan,
    generatedAt: "2026-01-01T00:00:00.000Z",
  };
}

test("a preferred doubled component does not qualify as a single illustration", () => {
  const options = toy();
  const { manifest: m } = buildManifest({ ...options, preferred: ["林", "C"] });
  assert.equal(m.schema, 1);
  assert.equal(m.components[0].source, "木");
  assert.equal(m.characters.C.pos, "nested");
  assert.deepEqual(m.characters.C.parts, [..."木木A"]);
  assert.deepEqual(m.characters.B, {
    tier: 3,
    radical: "75",
    form: "75",
    pos: "⿰0",
    parts: ["木", "A"],
  });
  const preferred = buildManifest({ ...options, preferred: ["B"] }).manifest;
  assert.equal(preferred.components[0].source, "B");
  assert.deepEqual(preferred.characters, m.characters);
  assert.deepEqual(preferred.release, m.release);
  options.release.push(options.release[0]);
  assert.throws(() => buildManifest(options), /duplicated/);
  options.release.pop();
  options.release[0].medians.pop();
  assert.throws(() => buildManifest(options), /disagree/);
});

test("release hashing uses Unicode scalar order, JS numbers and exactly three glyph fields", () => {
  const a = strokes("龟", 1),
    b = strokes("𠀀", 1);
  b.medians[0][0][0] = -0;
  const sha = (s) => createHash("sha256").update(s).digest("hex");
  const expected = sha(
    [a, b]
      .map(
        ({ char, strokes, medians }) =>
          char + " " + sha(JSON.stringify({ char, strokes, medians })),
      )
      .join("\n"),
  );
  assert.equal(releaseFingerprint([b, a]), expected);
});

test("SVG releases retain the same fields and path commands in component samples", () => {
  const options = toy();
  const points = releaseFingerprint(options.release);
  for (const glyph of options.release) {
    glyph.centerline = glyph.medians.map(() => "M 1 2 Q 3 4 5 6 C 7 8 9 10 11 12");
    delete glyph.medians;
  }
  const { manifest } = buildManifest(options);
  assert.equal(manifest.schema, 2);
  assert.notEqual(manifest.release.release_sha256, points);
  for (const component of manifest.components) {
    assert.equal(component.centerline.length, component.strokes.length);
    assert.match(component.centerline[0], /^M .* Q .* C /);
    assert.ok(!("medians" in component));
  }
  options.release[0].medians = [];
  assert.throws(() => buildManifest(options), /disagree/);
});
