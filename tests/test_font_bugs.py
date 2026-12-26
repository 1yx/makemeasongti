import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from bench.font_bugs import REGISTRY, FontBugs, inspection_path
from bench.horizontal_ab import Native, compare
from bench.horizontal_edges import inspect_edges

# Recut, including the independent lower-rail kink and the source notch.
STROKE = (
    "M 294.912 267.264 L 588.8 267.264 L 657.6208776 267.264 "
    "L 657.408 266.24 L 659.456 267.264 L 841.728 267.264 "
    "L 889.856 327.68 Q 889.856 327.68 905.216 315.392 "
    "Q 920.576 303.104 942.08 286.208 Q 963.584 269.312 979.968 252.928 "
    "Q 976.896 236.544 952.32 236.544 L 673.792 236.544 L 650.24 235.52 "
    "L 648.2580645 236.544 L 581.632 236.544 L 303.104 236.544 L 294.912 267.264 Z"
)


class FontBugStudy(unittest.TestCase):
    def setUp(self):
        self.source = json.loads(Path("data/font-inputs/4faf.json").read_text())
        self.registry = FontBugs()

    def test_mask_only_the_confirmed_span(self):
        data = inspect_edges(STROKE, 0.03, self.source, self.registry)
        self.assertEqual([x["id"] for x in data["fontBugs"]], ["F001"])
        self.assertIn([657.408, 266.24], data["rawRails"]["0"])
        self.assertNotIn([657.408, 266.24], data["parts"][0])
        self.assertIn([650.24, 235.52], [p for part in data["parts"] for p in part])
        native = Native(self.source["path"], self.source["font_sha256"], self.registry)
        r = compare(dict(data, ink=[STROKE], path=STROKE), native, 1)
        self.assertEqual((r["rawCount"], len(r["edges"])), (9, 6))
        self.assertAlmostEqual(max(max(g[2]) for g in r["gaps"]), 29.813, places=3)

    def test_renaming_does_not_change_matching(self):
        source = dict(self.source, char="甲")
        doc = json.loads(REGISTRY.read_text())
        doc["issues"][0].update(char="乙", stroke=4)
        with TemporaryDirectory() as directory:
            file = Path(directory) / "bugs.json"
            file.write_text(json.dumps(doc))
            self.assertTrue(FontBugs(file).match(source, STROKE))

    def test_stale_or_other_geometry_is_not_masked(self):
        for source, stroke in [
            (dict(self.source, font_sha256="other"), STROKE),
            (
                dict(self.source, path=self.source["path"].replace("266.24", "265.24")),
                STROKE,
            ),
            (self.source, STROKE.replace("266.24", "265.24")),
            (self.source, STROKE.replace("L 657.408 266.24 ", "")),
            (self.source, STROKE.replace("588.8 267.264", "588.8 265.264")),
            (None, STROKE),
        ]:
            hits = self.registry.match(source, stroke)
            self.assertFalse(hits)
            self.assertEqual(inspection_path(stroke, hits), stroke)

    def test_added_defect_on_same_rail_survives(self):
        extra = "L 799 267.264 L 800 260 L 801 267.264 L 841.728"
        path = STROKE.replace("L 841.728", extra)
        hits = self.registry.match(self.source, path)
        self.assertTrue(hits)
        self.assertIn("800.0 260.0", inspection_path(path, hits))
