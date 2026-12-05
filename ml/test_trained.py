import unittest
from forecast import generate
from trained import features, benchmark, predict, fit

class TrainedTests(unittest.TestCase):
    def test_future_target_not_used(self):
        rows=generate();before=features(rows,200,24,"occupied")
        for row in rows[201:]: row["occupied"]=99999
        self.assertEqual(before,features(rows,200,24,"occupied"))
    def test_fit(self):
        weights=fit([[1,0],[1,1],[1,2]],[2,5,8],0)
        self.assertAlmostEqual(predict(weights,[1,3]),11)
        self.assertEqual(predict(weights,[1,3],5),5)
    def test_report(self):
        report=benchmark()
        self.assertEqual(len(report["models"]),6)
        self.assertFalse(report["production_validated"])
        for m in report["models"]:
            self.assertEqual(len(m["weights"]),9)
            for metric in m["metrics"].values():
                self.assertGreaterEqual(metric["mae"],0)
                self.assertTrue(0<=metric["coverage"]<=1)
