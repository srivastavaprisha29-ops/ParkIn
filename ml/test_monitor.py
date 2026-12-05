import unittest
from forecast import generate
from monitor import monitor,validate
class MonitorTests(unittest.TestCase):
    def test_shift(self):
        rows=generate()
        ref,recent=rows[:1680],rows[1680:]
        for r in recent:r["demand"]+=100
        self.assertTrue(monitor(ref,recent)["signals"]["demand"]["review_required"])
    def test_invalid(self):
        rows=generate()
        for key,value in [("occupied",81),("demand",float("nan")),("t",1000)]:
            bad=[dict(r) for r in rows[:168]]
            bad[1][key]=value
            with self.assertRaises(ValueError):validate(bad)
    def test_overlap(self):
        rows=generate()
        with self.assertRaises(ValueError):monitor(rows[:336],rows[168:504])
