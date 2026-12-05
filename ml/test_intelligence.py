import unittest
from intelligence import price_advice,anomaly_signal
class IntelligenceTests(unittest.TestCase):
    def test_price(self):
        self.assertEqual(price_advice(10000,1,.5)["suggested_paise"],10000)
        self.assertEqual(price_advice(10000,1,1)["suggested_paise"],11000)
        self.assertEqual(price_advice(10000,0,1)["suggested_paise"],9000)
        self.assertFalse(price_advice(10000,1,1)["automatic"])
    def test_anomaly(self):
        self.assertTrue(anomaly_signal(90,20,80)["requires_review"])
        self.assertFalse(anomaly_signal(80,20,80)["outside_interval"])
        self.assertFalse(anomaly_signal(90,20,80)["fraud_determined"])
        with self.assertRaises(ValueError):anomaly_signal(1,3,2)
