import unittest
from pathlib import Path

from engine.outlines import parse
from engine.template_priority import SOURCES, choose_component, contains_bridge, source


class TemplatePriority(unittest.TestCase):
    def setUp(self):
        self.font = dict(char="甲", font="Test", hash="current")
        seam = [[10, 0], [10, 20]]
        self.record = dict(self.font, bridges=[seam], preserve_bridges=[seam[::-1]])
        self.strokes = [
            parse("M0 0 L10 0 L10 20 L0 20 Z"),
            parse("M10 0 L20 0 L20 20 L10 20 Z"),
            parse("M30 0 L40 0 L40 20 L30 20 Z"),
        ]

    def test_seam_belongs_to_two_strokes_in_selected_span(self):
        self.assertTrue(contains_bridge(self.record, self.font, self.strokes[:2]))
        self.assertFalse(contains_bridge(self.record, self.font, self.strokes[1:]))
        self.assertFalse(contains_bridge(self.record, self.font, self.strokes[:1]))
        for overrides in [
            dict(hash="stale"),
            dict(char="乙"),
            dict(preserve_bridges=[]),
            dict(automatic_bridges=self.record["preserve_bridges"]),
        ]:
            self.assertFalse(
                contains_bridge(self.record | overrides, self.font, self.strokes)
            )

    def test_other_versions_cannot_inherit_bridge_status(self):
        for kind, want in [
            ("human", "人工确认"),
            ("quad", "四象限"),
            ("recursive-quad", "递归四象限"),
        ]:
            self.assertEqual(
                source(
                    Path("data"),
                    "甲",
                    Path("data/confirmed/甲.json"),
                    kind,
                    self.strokes,
                ),
                want,
            )

    def test_priority_only_inside_safe_near_matches(self):
        rows = [
            (0.10, "甲", 0),
            (0.11, "乙", 0),
            (0.12, "丙", 1),
            (0.13, "丁", 0),
            (0.14, "戊", 0),
        ]
        labels = dict(zip("甲乙丙丁戊", reversed(SOURCES)))
        members = {r[1:] for r in rows}

        def choose():
            return choose_component(
                rows, members, 2, lambda c, i, n: c == "丁", lambda c, i, n: labels[c]
            )

        # The highest priority is too far away, the second has an ownership risk.
        self.assertEqual(choose(), rows[2])
        members.remove(("丙", 1))
        self.assertEqual(choose(), rows[1])
        labels["甲"] = labels["乙"]
        self.assertEqual(choose(), rows[0])
        members.clear()
        self.assertIsNone(choose())

    def test_explicit_automatic_confirmation_is_version_bound(self):
        import json
        from tempfile import TemporaryDirectory
        with TemporaryDirectory() as tmp:
            data = Path(tmp)
            (data / "reviews").mkdir()
            path = data / "reviewed/甲.json"
            proof = dict(glyph_sha256="v1", revision="r1")
            r = dict(proof, decision="automatic_pass", confirmed=True)
            for extra, expected in [
                ({}, "历史自动"),
                (dict(human_confirmation=proof), "人工确认"),
                (dict(human_confirmation=proof, revision="r2"), "历史自动"),
                (dict(human_confirmation=proof, glyph_sha256="v2"), "历史自动"),
                (dict(human_confirmation=proof, confirmed=False), "历史自动"),
            ]:
                (data / "reviews/7532.json").write_text(json.dumps(r | extra))
                self.assertEqual(source(data, "甲", path, "human", self.strokes), expected)
