import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import pi_review
import recursive


class PiReview(unittest.TestCase):
    def test_ti_hint_follows_endpoints_not_internal_turn(self):
        names = ["平点", "平点", "提"]
        points = [[64, 199], [182, 12], [352, 672]]
        hint = lambda path: pi_review.ti_hint("汉", names, [[], [], path])
        self.assertIn("净方向为右上", hint(points))
        self.assertIn("净方向为左下", hint(points[::-1]))
        self.assertNotIn("反向", hint(points))
        self.assertNotIn("wrong", hint(points))
        self.assertIn("颠倒", hint(points[::-1]))
        self.assertEqual(hint([]), "")
        self.assertEqual(
            pi_review.ti_hint("水", ["竖钩", "横撇", "撇"], [[], [], points]), ""
        )

    def test_ti_kind_and_foreign_endpoints(self):
        names = ["提", "横", "横", "提"]
        line = [[10, 10], [90, 30]]
        paths = ["M 0 0 L 100 0 L 100 40 L 0 40 Z"] * 4
        kinds = [
            dict(stroke=1, kind="常规提"),
            dict(stroke=2, kind="类似提"),
            dict(stroke=4, kind="竖身提"),
        ]
        hint = pi_review.ti_hint("测", names, [line] * 4, kinds, paths)
        for expected in ["第1笔提（常规提）", "第2笔横（类似提）", "第4笔提（竖身提）"]:
            self.assertIn(expected, hint)
        self.assertNotIn("第3笔", hint)
        self.assertNotIn("越界", hint)
        for j in (0, 1, 3):
            lines = [line] * 4
            lines[j] = [[10, 10], [400, 300]]
            self.assertIn(
                "红点在本笔轮廓外", pi_review.ti_hint("测", names, lines, kinds, paths)
            )
            lines[j] = line[::-1]
            self.assertIn(
                "方向颠倒", pi_review.ti_hint("测", names, lines, kinds, paths)
            )

    def test_read_evidence(self):
        start = dict(
            type="tool_execution_start",
            toolName="read",
            toolCallId="a",
            args={"path": "手.png"},
        )
        end = dict(
            type="tool_execution_end",
            toolName="read",
            toolCallId="a",
            isError=False,
            result={"content": [{"type": "image", "data": "abc"}]},
        )
        final = dict(
            type="message_end",
            message={
                "role": "assistant",
                "stopReason": "stop",
                "content": [{"type": "text", "text": "{}"}],
            },
        )

        def check(events, chars="手"):
            return pi_review.read_response(
                [json.dumps(x) for x in events], Path("."), chars
            )

        self.assertTrue(check([start, end, final])[1]["手"]["image_received"])
        for events in [
            [final],
            [start, final],
            [start, end],
            [start, {**end, "isError": True}, final],
            [
                start,
                {**end, "result": {"content": [{"type": "text", "text": "ok"}]}},
                final,
            ],
        ]:
            with self.assertRaises(ValueError):
                check(events)
        with self.assertRaises(ValueError):
            check([start, end, final], "手月")
        with self.assertRaises(ValueError):
            check([start, end, final], "月")

    def test_reference_read_required(self):
        names = pi_review.image_names("手甲", {"手": {}})
        self.assertEqual(names, ["手", "手-楷", "甲"])
        events = []
        for k in names:
            events.extend(
                [
                    dict(
                        type="tool_execution_start",
                        toolName="read",
                        toolCallId=k,
                        args={"path": k + ".png"},
                    ),
                    dict(
                        type="tool_execution_end",
                        toolName="read",
                        toolCallId=k,
                        isError=False,
                        result={"content": [{"type": "image", "data": "abc"}]},
                    ),
                ]
            )
        events.append(
            dict(
                type="message_end",
                message={
                    "role": "assistant",
                    "stopReason": "stop",
                    "content": [{"type": "text", "text": "{}"}],
                },
            )
        )
        lines = list(map(json.dumps, events))
        self.assertEqual(
            set(pi_review.read_response(lines, Path("."), names)[1]), set(names)
        )
        with self.assertRaises(ValueError):
            pi_review.read_response(lines[:2] + lines[4:], Path("."), names)

    def test_model_saw_no_image(self):
        with self.assertRaises(ValueError):
            pi_review.validate(
                dict(
                    verdicts=["unsure"],
                    issues={"1": "图片内容未能显示，未看到图，无法判定"},
                ),
                1,
            )
        self.assertFalse(pi_review.missing_image({"1": "接缝在放大窗仍看不清"}))

    def test_incomplete(self):
        for invalid in [
            None,
            {},
            dict(verdicts=["ok"], issues={}),
            dict(verdicts=["wrong", "ok"], issues={}),
            dict(verdicts=["ok", "ok"], issues={"1": "wrong"}),
        ]:
            with self.assertRaises(ValueError):
                pi_review.validate(invalid, 2)
        with patch.object(pi_review, "review", return_value={}):
            with self.assertRaises(RuntimeError):
                recursive.screen(None, {"手": {}}, "parts", "model", 1)

    def test_screen_modes(self):
        hand = pi_review.validate(
            dict(
                verdicts=["wrong", "ok", "ok", "unsure"],
                issues={"1": "多出竖段", "4": "起点不明"},
            ),
            4,
        )
        moon = pi_review.validate(dict(verdicts=["ok"] * 4, issues={}), 4)
        with patch.object(pi_review, "review", return_value={"手": hand, "月": moon}):
            self.assertEqual(
                list(recursive.screen(None, {"手": {}, "月": {}}, "whole", "model", 1)),
                ["月"],
            )
            admitted = recursive.screen(None, {"手": {}, "月": {}}, "parts", "model", 1)
            self.assertNotIn("手", admitted)
            self.assertEqual(admitted["月"]["allowed_slots"], [1, 2, 3, 4])


if __name__ == "__main__":
    unittest.main()
