import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from bench import dimension_review as api


class AtlasReview(unittest.TestCase):
    def test_edits_share_file_and_rejection_but_keep_strokes_independent(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(api, "ROOT", Path(tmp)):
            page = Path(tmp) / "dimensions.html"
            page.write_text(api.MARKER + json.dumps(dict(
                batch="batch", items={}, glyphs={}
            )) + "</script>")
            atlas = Path(tmp) / api.ATLAS / "atlas.js"
            atlas.parent.mkdir(parents=True)
            vec = ["齐横", "无", "有", "无", "无"]
            doc = dict(
                glyphs={"二": dict(src="quad", paths=[0, 1], pathsGroups=[0, 0])},
                paths=["a", "b"], groups=[["横", "", "", vec]],
            )
            atlas.write_text("const ATLAS=" + json.dumps(doc) + ";")
            dest = Path(tmp) / "review.json"
            review = api.Review(page, dest)
            version = review.atlas_review("二-1")["version"]

            def edit(**values):
                return review.atlas_review("二-1", dict(key="二-1", version=version, **values))

            edit(axis=4, value="有")
            edit(rejected=True)
            other = api.Review(page, dest).atlas_review("二-2")
            self.assertTrue(other["rejected"])
            self.assertEqual(other["features"], vec)
            edit(rejected=False)
            self.assertFalse(review.read()["rejected"])
            self.assertEqual(review.read()["strokes"]["二-1"]["features"][4], "有")
            before = dest.read_bytes()
            with self.assertRaises(ValueError):
                edit(axis=4, value="弧")
            with self.assertRaises(ValueError):
                review.atlas_review("二-1", dict(key="二-1", version="old", rejected=True))
            self.assertEqual(before, dest.read_bytes())

    def test_saved_labels_move_groups_and_restore_references(self):
        from bench.atlas_sync import AtlasSync
        from bench.stroke_summary import references
        from shutil import copyfile

        root = api.ROOT / api.ATLAS
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            for name in ("atlas.js", "summaries.js"):
                copyfile(root / name, out / name)
            sync = AtlasSync(out)
            data = json.loads((api.ROOT / "data/dimension-reviews/dim3.json").read_text())
            row = data["strokes"]["学-6"]
            glyph = sync.doc["glyphs"]["学"]
            for form in ("横弧撇", "横直撇"):
                row["features"][0] = form
                sync.publish(data)
                group = glyph["pathsGroups"][5]
                self.assertEqual(sync.groups[group][3], row["features"])
                self.assertEqual(sync.rows[str(group)]["features"], row["features"])
                refs = references(sync.doc)
                self.assertEqual(sync.rows[str(group)]["references"],
                                 refs["横撇", tuple(row["features"])])
                self.assertLessEqual(len(sync.rows[str(group)]["references"]), 5)
            self.assertNotIn(("横撇", ("横弧撇", "无", "无", "无", "有")), refs)
