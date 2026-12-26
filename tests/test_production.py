import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from generate import retry
from shapely.geometry import box

sys.path.insert(0, str(Path("engine").resolve()))
from shape_guard import encode, inspect_shapes, model


class Production(unittest.TestCase):
    def test_ignore_every_self_sample(self):
        p = box(0, 0, 300, 25)
        bank = model(
            {
                "横": [("三", i, *encode(p)) for i in range(1, 4)]
                + [("一", 1, *encode(box(0, 0, 200, 30)))],
                "点": [("三", 1, *encode(p))],
            }
        )
        a, b = inspect_shapes(["横", "点"], [p, p], bank, "三")
        self.assertEqual((a["samples"], a["donor"]), (1, "一"))
        self.assertNotIn("donor", b)
        self.assertEqual(inspect_shapes(["横"], [p], bank, "一")[0]["samples"], 3)

    def test_retry_keeps_policy(self):
        with tempfile.TemporaryDirectory() as path, patch("generate.generate") as gen:
            for holdout in ("", "写军", "写军冠"):
                retry("写军", Path(path), 1, excluded=holdout)
                self.assertEqual(gen.call_args.args[3], holdout)

    def test_filter_before_sampling_and_fallback(self):
        with tempfile.TemporaryDirectory() as path:
            subprocess.run(
                [
                    sys.executable,
                    "-c",
                    """
from transfer import *
key=(("竖","测试",0),)
sources[key]=[("甲",0)]
byname["竖"]=[("甲",0),("乙",0)]
candidates=[("乙",i) for i in range(300)]
sources[key]=candidates
first=choices(key,"甲",[0])
sources[key]=list(reversed(candidates))
assert first==choices(key,"甲",[0])
from unittest.mock import patch
with patch("transfer.indexed",return_value=sources[key]):
    mode=lookup.set("spatial")
    tracking=spatial_sample.set("track")
    assert choices(key,"甲",[0])==first and spatial_sample.get()=="sampled"
    spatial_sample.set("spread")
    sources[key].extend([("甲",i) for i in range(50)])
    spread=choices(key,"甲",[0])
    assert len(spread)==80 and all(c!="甲" for c,i in spread)
    spatial_sample.reset(tracking)
    lookup.reset(mode)
assert choices(key,"甲",[0])==first
sources[key].insert(0,("乙",301))
assert len(first)==100 and len(set(first)-set(choices(key,"甲",[0])))<=1
sources[key]=[("甲",0)]
assert not available(key,"甲",[0])
assert choices(key,"甲",[0])==[("乙",0)]
assert choices(key,"乙",[0])==[("甲",0)]
sources[key]=[("甲",i) for i in range(110)]+[("乙",0)]
assert choices(key,"甲",[0])==[("乙",0)]
assert all(c!="乙" for c,_ in choices(key,"乙",[0]))

# The only opposite-slot match must not prevent subdivision. If the
# same-slot donor exists, filter before we sample the large pool.
key=tuple(seq("乳")[:7])
names=tuple(t[0] for t in key)
lookup.set("order")
patterns[names]=[("浮",3)]
assert not available(key,"乳",range(7))
assert choices(key,"乳",range(7))==[]
patterns[names]=[("乳",0)]*110+[("俘",2)]
assert choices(key,"浮",range(3,10))==[("俘",2)]
assert list(eligible([("浮",3)],"乳",range(4)))==[("浮",3)]

# A shape conflict must be removed before availability and sampling, even
# when many candidates happen to share the stroke names.
import transfer
lines = [[[0,100],[100,100]], [[0,0],[100,0]]]
key = (("横","测试",0),("横","测试",1))
with patch.object(transfer, "median_boxes", side_effect=lambda c:
                  envelopes(lines if c=="good" else lines[::-1])):
    for target in ["target", "renamed"]:
        structures[target] = [dict(points=g) for g in lines]
        patterns["横","横"] = [("wrong",0)] * 110
        assert not available(key,target,[0,1])
        patterns["横","横"].append(("good",0))
        assert choices(key,target,[0,1]) == [("good",0)]
""",
                ],
                env=dict(
                    os.environ,
                    OUTPUT=path,
                    TARGETS="",
                    ACTIVE_TARGETS="写军浮乳",
                    PYTHONPATH="engine",
                    PROMOTED_POOL="",
                ),
                check=True,
            )
