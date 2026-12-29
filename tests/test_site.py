"""Release membership and integrity checks use invented one-stroke drawings."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from songti.files import encode, snapshot, write
from tools import export_site as site


class WebsiteExport(unittest.TestCase):
    def setUp(self):
        self.inventory = {k: {"official": "1" if k != "乙" else None} for k in "一乙丁"}
        self.characters = {
            k: {"tier": t, "code": "1", "sequence": [["横", k, 0]]}
            for k, t in zip("一乙丁", [1, 0, 3], strict=True)
        }
        self.published = {
            k: {"reference": "GF0023" if k != "乙" else "order.tsv", "seq": "1", "status": "passed"}
            for k in self.inventory
        }
        self.document = {
            "schema": 1,
            "release": {"accepted": 2},
            "characters": {
                k: {"tier": t, "radical": "1", "form": "1", "pos": "self", "parts": ["一"]}
                for k, t in (("一", 1), ("丁", 3))
            },
            "components": [
                dict(
                    form="1",
                    id="一",
                    ids=["一"],
                    source="一",
                    radical="1",
                    stroke_numbers=[1],
                    strokes=["p"],
                    medians=[[]],
                    stroke_features=["横"],
                )
            ],
        }

    def test_partition(self):
        self.assertEqual(
            site.partition(self.inventory, self.characters, self.published), {"一": 1, "丁": 3}
        )
        with self.assertRaisesRegex(ValueError, "inventory"):
            site.partition(self.inventory, self.characters, dict(reversed(self.published.items())))
        self.characters["一"]["code"] = "2"
        with self.assertRaisesRegex(ValueError, "mismatch"):
            site.partition(self.inventory, self.characters, self.published)

    def test_missing_or_unconfirmed(self):
        self.published["一"]["status"] = "pending"
        with self.assertRaisesRegex(ValueError, "mismatch"):
            site.partition(self.inventory, self.characters, self.published)
        self.inventory["一"]["official"] = None
        with self.assertRaisesRegex(ValueError, "Missing"):
            site.partition(self.inventory, self.characters, self.published)

    def test_split_preserves_bytes_and_checks_order(self):
        lines = [encode({"char": k}) + b"\n" for k in self.inventory]
        with TemporaryDirectory() as folder:
            dest = Path(folder)

            def split(rows):
                site.split_drawings(b"".join(rows), self.inventory, {"一": 1, "丁": 3}, dest)

            split(lines)
            for level, content in enumerate([lines[0], b"", lines[-1]], 1):
                self.assertEqual((dest / f"gsc_tier_{level}.txt").read_bytes(), content)
            with self.assertRaisesRegex(ValueError, "Unexpected"):
                split(lines[::-1])
            with self.assertRaises(ValueError):
                split(lines[:-1])

    def test_svg_component_uses_only_open_path_data(self):
        self.document["schema"] = 2
        sample = self.document["components"][0]
        sample["centerline"] = ["M 10 4 Q 21 8 40 17"]
        sample.pop("medians")
        levels = {"一": 1, "丁": 3}
        result = site.describe(self.document, levels, self.inventory)
        self.assertEqual(result["samples"], 1)
        sample["medians"] = [[]]
        with self.assertRaisesRegex(ValueError, "sample"):
            site.describe(self.document, levels, self.inventory)

    def test_checks_schema_and_one_based_indices(self):
        def stats():
            return site.describe(self.document, {"一": 1, "丁": 3}, self.inventory)

        self.assertEqual(stats()["highlighted"], 2)
        self.document["components"][0]["stroke_numbers"] = [0]
        with self.assertRaisesRegex(ValueError, "sample"):
            stats()
        self.document["characters"]["一"]["ids"] = "一"
        with self.assertRaisesRegex(ValueError, "membership"):
            stats()

    def test_compare_regenerates_even_when_local_hashes_are_consistent(self):
        with TemporaryDirectory() as folder:
            output = Path(folder) / "site"
            args = [Path(folder) / name for name in ("volume", "library", "radicals")]

            def render(volume, library, unihan, preferred, out, stamp):
                write(out / "site-manifest.json", {"generated_at": stamp, "schema": 1})
                snapshot(out)
                return {"ok": True}

            with patch.object(site, "render", render):
                site.run(*args, output)
                self.assertTrue(site.run(*args, output, compare=True)["ok"])
                with self.assertRaises(FileExistsError):
                    site.run(*args, output)
                write(output / "site-manifest.json", {"generated_at": "changed", "schema": 2})
                snapshot(output)
                with self.assertRaisesRegex(ValueError, "differs"):
                    site.run(*args, output, compare=True)
