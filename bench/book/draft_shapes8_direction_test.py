"""Synthetic tests for the isolated sampling and evidence refresh utilities."""
import unittest
from draft_shapes8_direction import relative
from draft_shapes8_refresh import changed_pens


class Sampling(unittest.TestCase):
    def test_trim_repeated_points(self):
        plain=[[2,3],[6,3],[6,-1]]
        extra=[[2,3],[2,3],[3,3],[6,3],[6,3],[6,-1],[6,-1]]
        self.assertEqual(relative(extra),relative(plain))

    def test_move_with_zero_net_sign(self):
        paths=[[0,0],[6,0],[6,-6],[0,-6],[0,0]]
        a=relative(paths)
        self.assertEqual(a["overall"],[0,0])
        self.assertEqual(a["quarters"],[[6,0],[0,-6],[-6,0],[0,6]])

    def test_flip_inverts_quarters(self):
        inputs=[[7,-5],[8,4],[14,9],[12,1]]
        rev=relative(inputs[::-1])
        self.assertEqual(rev["quarters"],[[-x,-y]for x,y in relative(inputs)["quarters"][::-1]])

    def test_zero_length_fails(self):
        with self.assertRaises(AssertionError):relative([[5,5],[5,5]])


class ParentBinding(unittest.TestCase):
    def test_change_types_are_separate(self):
        a=dict(char="X",strokes=["L","M"],medians=[[[2,3],[3,4]],[[5,0],[5,6]]])
        b=dict(char="X",strokes=["C","M"],medians=[[[2,3],[3,4]],[[5,6],[5,0]]])
        self.assertEqual(changed_pens(a,b),dict(strokes=[1],medians=[2]))

    def test_different_length_fails(self):
        a=dict(char="X",strokes=["L","M"],medians=[[[2,3],[3,4]],[[5,0],[5,6]]])
        with self.assertRaises(ValueError):changed_pens(a,dict(a,medians=a["medians"][:1]))


if __name__=="__main__":
    unittest.main()
