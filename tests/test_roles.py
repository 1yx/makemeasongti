import unittest

from songti.cut.roles import align_roles


def bar(level, left=10, length=65, group="body"):
    return dict(feature="横", path=[group], points=[[left, level], [left + length, level]])


def dots(level, group):
    return dict(feature="点", path=[group], points=[[40, level], [44, level - 5]])


def project(items, order):
    return [[[10 * x, 10 * y] for x, y in items[i]["points"]] for i in order]


class RoleAlignment(unittest.TestCase):
    def test_parallel_swap_carries_its_track(self):
        atoms = [bar(70), bar(48)]
        tracks = project(atoms, [1, 0])
        strokes = ["lower", "upper"]
        self.assertEqual(align_roles(atoms, {}, strokes, tracks), [[1, 2]])
        self.assertEqual(tracks, project(atoms, [0, 1]))
        self.assertEqual(strokes, ["upper", "lower"])
        self.assertEqual(align_roles(atoms, {}, strokes, tracks), [])

    def test_unrelated_mark_does_not_affect_the_choice(self):
        atoms = [dots(85, "edge"), bar(75), bar(42)]
        tracks = project(atoms, [0, 2, 1])
        strokes = ["point", "lower", "upper"]
        self.assertEqual(align_roles(atoms, {}, strokes, tracks), [[2, 3]])
        self.assertEqual(tracks, project(atoms, [0, 1, 2]))

    def test_nonoverlapping_bars_and_ambiguous_runs_stay_put(self):
        for atoms, order in [
            ([bar(72, 10, 20), bar(51, 60, 20)], [1, 0]),
            ([bar(72), bar(51, group="other")], [1, 0]),
            ([bar(84), bar(57), bar(29)], [2, 1, 0]),
        ]:
            self.assertEqual(align_roles(atoms, {}, list(order), project(atoms, order)), [])

    def test_sibling_bands_require_anchors_on_both_sides(self):
        atoms = [bar(83, group="a"), dots(73, "a"), bar(31, group="b"), dots(40, "b")]
        order = [0, 3, 2, 1]
        for layout in [{}, {"operator": "⿰"}, {"operator": "⿱", "order": [{}]}]:
            self.assertEqual(align_roles(atoms, layout, list(order), project(atoms, order)), [])
        tracks = project(atoms, order)

        def rect(y):
            return f"M 90 {y} L 140 {y} L 140 {y + 30} L 90 {y + 30} Z"

        ink = [rect(n) for n in (830, 400, 310, 730)]
        joined = [*ink[:3], rect(335)]
        layout = {"operator": "⿱"}
        self.assertEqual(align_roles(atoms, layout, joined, tracks), [])
        before = ink[:]
        self.assertEqual(align_roles(atoms, layout, ink, tracks), [[2, 4]])
        self.assertEqual(ink, [before[i] for i in order])
        self.assertEqual(tracks, project(atoms, range(4)))

    def test_label_changes_do_not_change_geometry(self):
        for role in ("part", "新标识"):
            atoms = [dots(65, role), dots(40, role)]
            self.assertEqual(
                align_roles(atoms, {}, ["low", "high"], project(atoms, [1, 0])), [[1, 2]]
            )
