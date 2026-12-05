import unittest
from serving import select_model, forecast_demo
from trained import benchmark
from forecast import generate

class ServingTests(unittest.TestCase):
    def test_fallback(self):
        m={"ridge":{"mae":10,"coverage":.9},"persistence":{"mae":8},"weekly_naive":{"mae":9}}
        self.assertEqual(select_model(m),"persistence")
        m["ridge"]["mae"]=5
        self.assertEqual(select_model(m),"ridge")
        m["ridge"]["coverage"]=.5
        self.assertEqual(select_model(m),"persistence")
    def test_demo(self):
        report=benchmark();rows=generate()
        p=forecast_demo(report,rows,"occupied",24,1700)
        self.assertFalse(p["booking_authority"])
        self.assertTrue(0<=p["lower"]<=p["prediction"]<=p["upper"]<=80)
        with self.assertRaises(ValueError): forecast_demo(report,rows,"occupied",2,1700)
        report["production_validated"]=True
        with self.assertRaises(ValueError): forecast_demo(report,rows,"occupied",24,1700)
