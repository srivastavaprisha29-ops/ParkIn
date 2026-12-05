import unittest
from forecast import generate, benchmark

class ForecastTests(unittest.TestCase):
    def test_reproducible(self):
        self.assertEqual(benchmark(),benchmark())
        self.assertNotEqual(generate(1),generate(2))
    def test_bounds(self):
        rows=generate()
        self.assertEqual(len(rows),84*24)
        self.assertTrue(all(0<=r["occupied"]<=r["capacity"] and r["demand"]>=0 and r["source"]=="synthetic" for r in rows))
    def test_metrics(self):
        report=benchmark()
        self.assertFalse(report["production_validated"])
        for result in report["results"]:
            self.assertEqual(sum(result[k] for k in ("train_rows","calibration_rows","test_rows")),84*24)
            for m in result["models"].values():
                self.assertGreaterEqual(m["mae"],0)
                self.assertTrue(0<=m["empirical_coverage"]<=1)
    def test_invalid(self):
        with self.assertRaises(ValueError):
            generate(days=1)
if __name__=="__main__":
    unittest.main()
