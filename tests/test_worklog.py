import json
import os
import unittest
from concurrent.futures import Future
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from songti.dashboard import stage
from songti.files import read, write
from songti.worklog import dispatch


class ActiveJobs(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.work = Path(temp.name)
        self.active = self.work / "active.json"
        self.log = self.work / "timings.jsonl"
        write(self.work / "progress.json", dict(task="infer", done=0, total=3))

    def test_no_queue_is_shown_as_running_and_timings_are_separate(self):
        submitted = []

        def submit(c):
            submitted.append(c)
            job = Future()
            job.set_result((c, dict(search="wide") if c != "乙" else dict(error="empty")))
            return job

        stream = dispatch("甲乙丙", 2, submit, self.work)
        next(stream)
        self.assertEqual(submitted, ["甲", "乙"])
        current = stage(self.work, "infer", 3)["assigned"]
        self.assertEqual({r["char"] for r in current}, {"甲", "乙"})
        self.assertFalse(stage(self.work, "inspect", 3)["assigned"])
        list(stream)
        self.assertFalse(stage(self.work, "infer", 3)["assigned"])
        list(dispatch("乙", 1, submit, self.work))
        rows = [json.loads(s) for s in self.log.read_text().splitlines()]
        self.assertEqual(len(rows), 4)
        self.assertEqual(sum(r["missing"] for r in rows), 2)
        self.assertTrue(all(r["seconds"] >= 0 for r in rows))

    def test_live_count_while_nothing_completes(self):
        job = Future()
        snapshots = []
        idle = []

        def poll(futures, **kwargs):
            snapshots.append(read(self.active)["active"][0]["seconds"])
            if len(snapshots) == 1:
                return set(), {job}
            job.set_result(("甲", dict(search="deep")))
            return {job}, set()

        with (
            patch("songti.worklog.wait", side_effect=poll),
            patch("songti.worklog.monotonic", side_effect=[0.0, 0.1, 5.0, 5.1]),
        ):
            result = list(
                dispatch(
                    "甲", 1, lambda _: job, self.work, on_idle=lambda: idle.append(len(snapshots))
                )
            )
            self.assertEqual(len(result), 1)
        self.assertEqual(idle, [1])
        self.assertEqual(snapshots, [0.1, 5.0])

    def test_interrupt_drops_stale_jobs_and_does_not_write_a_completion(self):
        other = Future()
        broken = Future()
        broken.set_exception(RuntimeError("broken"))

        def submit(c):
            return broken if c == "甲" else other

        with self.assertRaisesRegex(RuntimeError, "broken"):
            list(dispatch("甲乙丙", 2, submit, self.work))
        self.assertTrue(other.cancelled())
        self.assertFalse(read(self.active)["active"])
        self.assertEqual(self.log.read_bytes(), b"")
        write(self.active, dict(active=[dict(char="甲", seconds=1)]))
        os.utime(self.active, (1, 1))
        self.assertFalse(stage(self.work, "infer", 3)["assigned"])

    def test_mislabelled_future_cannot_claim_progress(self):
        f = Future()
        f.set_result(("乙", {}))
        with self.assertRaisesRegex(RuntimeError, "Worker returned"):
            list(dispatch("甲", 1, lambda _: f, self.work))
        self.assertEqual(self.log.read_bytes(), b"")

    def test_completed_run_ignores_old_active_file(self):
        write(self.work / "progress.json", dict(task="infer", done=3, total=3))
        write(self.active, dict(active=[dict(char="甲", seconds=1)]))
        write(self.work / "summary.json", dict(total=3, missing={}))
        self.assertFalse(stage(self.work, "infer", 3)["assigned"])
