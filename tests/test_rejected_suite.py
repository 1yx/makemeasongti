import sys
import unittest
from pathlib import Path

from shapely.geometry import Polygon, box
from bench.rejected_suite import CASES
from engine.admission import read, digest, donor_holds

sys.path.insert(0, str(Path("engine").resolve()))
from ownership import inspect


class RejectedSuite(unittest.TestCase):
    def test_flat_falling_shared_entry_is_terminal_only(self):
        bar = box(450, 10, 610, 40)
        pie = Polygon([(0, 0), (450, 10), (450, 40), (0, 80)])
        for through in (False, True):
            p = pie.union(box(450, 10, 710 if through else 610, 40))
            (a, b), _ = inspect(["平撇", "横"], [p, bar], apply=True)
            self.assertTrue(a.union(b).equals(p.union(bar)))
            self.assertTrue(a.equals(p if through else pie))
            self.assertTrue(b.equals(bar))

    def test_focus_slots(self):
        catalog = read(Path("data/catalog.json"))["characters"]
        self.assertEqual(len(CASES), 60)
        self.assertEqual(sum(map(len, CASES.values())), 88)
        for k, i in zip("齉鬓敬嘱窘壁", [31, 1, 10, 7, 6, 13]):
            self.assertNotIn(i, CASES[k])
            self.assertTrue(CASES[k])
        self.assertIn(8, CASES["翻"])
        self.assertIn(11, CASES["潘"])
        for k, slots in CASES.items():
            self.assertEqual(slots, sorted(set(slots)))
            self.assertTrue(all(1 <= i <= len(catalog[k]["sequence"]) for i in slots))

    def test_hun_rejection(self):
        record = read(Path("data/rejected/index.json"))["魂"]
        self.assertEqual(record["decision"], "needs_repair")
        self.assertEqual(CASES["魂"], [13])
        self.assertEqual(record["strokes"], CASES["魂"])
        source = Path("data/candidates") / record["source"] / "glyphs/魂.json"
        self.assertEqual(digest(source.read_bytes()), record["glyph_sha256"])
        self.assertIn("魂", donor_holds(include_pending=False))

    def test_flat_contact_both_sides(self):
        bar = box(0, 0, 300, 30)
        tip = Polygon([(130, 30), (170, 150), (230, 120), (160, 30), (129, 22)])
        stem = box(50, -130, 110, 9)
        names = ["撇", "横", "竖"]
        parts, log = inspect(names, [tip, bar, stem], apply=True)
        self.assertEqual(len([r for r in log if r["rule"] == "横画接触端去重"]), 2)
        for old, new in zip([tip, stem], [parts[0], parts[2]]):
            self.assertEqual(bar.intersection(new).area, 0)
            self.assertTrue(old.union(bar).equals(new.union(bar)))
        self.assertFalse(inspect(names, parts)[1])

    def test_keep_crossing(self):
        bar, stem = box(0, 0, 300, 30), box(110, -130, 170, 100)
        parts, _ = inspect(["横", "竖"], [bar, stem], apply=True)
        self.assertEqual(parts[0].intersection(parts[1]).area, 1800)

    def test_stroke_review_is_bound_to_current_outline(self):
        from tempfile import TemporaryDirectory
        from bench.dimension_review import StrokeReviews

        with TemporaryDirectory() as tmp:
            page = Path(tmp) / "report.html"
            dest = Path(tmp) / "reviews.json"
            page.write_text(
                '<script type="application/json" id="recutData">'
                '[{"k":"肆","b":{"checks":[{"name":"横","fingerprint":"current"}]}}]'
                '</script>'
            )
            store = StrokeReviews(page, dest)
            change = dict(key="肆-1", approved=True, fingerprint="current")
            store.sync(change)
            self.assertTrue(StrokeReviews(page, dest).sync()["肆-1"]["approved"])
            for invalid in [dict(key="肆-2"), dict(fingerprint="old"), dict(approved=1)]:
                with self.assertRaises(ValueError):
                    store.sync(change | invalid)
            self.assertEqual(store.sync(change | dict(approved=False)), {})
            self.assertEqual(read(dest), {})

    def test_same_outline_tolerates_only_serialization_noise(self):
        from bench.rejected_report import changed, same_outline
        p = 'M 0 0 L 100 0 L 100 100 L 0 100 Z'
        q = 'M 100 100 L 0 100 L 0 0 L 100 0.0000001 Z'
        spike = 'M 0 0 L 100 0 L 100 50 L 130 51 L 100 50.01 L 100 100 L 0 100 Z'
        self.assertTrue(same_outline(p, q))
        self.assertFalse(same_outline(p, spike))
        self.assertEqual(changed([p, p], [q, spike]), [2])

    def test_rejected_shapes_stay_blocked_even_if_classifier_passes(self):
        from bench.rejected_suite import REJECTED_OUTLINES, assertions
        for k, paths in REJECTED_OUTLINES.items():
            count = max(CASES[k])
            run = dict(paths=[paths.get(str(i), "") for i in range(1, count+1)],
                       checks=[{} for _ in range(count)])
            _, failures = assertions(k, run)
            self.assertEqual(len(failures), len(paths))

    def test_folded_crossing_requires_continuation_on_both_sides(self):
        from crossings import folded_crossing
        arm = Polygon([(0, 0), (250, 0), (250, 30), (160, 30), (130, 14),
                       (100, 30), (0, 30)])
        self.assertIsNone(folded_crossing(arm, box(100, 0, 160, 100)))
        stem = box(100, -100, 160, 100)
        fixed = folded_crossing(arm, stem)
        self.assertTrue(fixed.equals(box(0, 0, 250, 30)))
        self.assertTrue(fixed.union(stem).equals(arm.union(stem)))

    def test_duplicate_frame_cap_keeps_upright_intact(self):
        stem = Polygon([(0, 0), (0, 380), (20, 394), (65, 374), (60, 344), (60, 0)])
        fold = Polygon([(20, 394), (65, 374), (310, 374), (310, 0),
                        (250, 0), (250, 344), (60, 344)])
        (a, b), log = inspect(["竖", "横折"], [stem, fold], apply=True)
        self.assertTrue(a.equals(stem))
        self.assertTrue(a.union(b).equals(stem.union(fold)))
        self.assertEqual(a.intersection(b).area, 0)
        self.assertEqual(log[0]["rule"], "框部竖头去重")
