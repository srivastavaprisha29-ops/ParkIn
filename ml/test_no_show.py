import unittest
from no_show import generate,benchmark,sigmoid
class NoShowTests(unittest.TestCase):
    def test_reproducibility(self):
        self.assertEqual(generate(),generate())
        self.assertNotEqual(generate(1),generate(2))
    def test_report(self):
        d=benchmark()
        self.assertFalse(d["booking_authority"])
        self.assertFalse(d["production_validated"])
        self.assertIn(d["selected"],("logistic","base_rate"))
        self.assertEqual(sum(d["split"]),2400)
        for m in d["test"].values():
            self.assertTrue(0<=m["brier"]<=1)
            self.assertTrue(0<=m["mean_probability"]<=1)
    def test_probability(self):
        self.assertAlmostEqual(sigmoid(0),.5)
        self.assertGreater(sigmoid(2),sigmoid(-2))
