import unittest
from intelligence_demo import demo
class DemoTests(unittest.TestCase):
    def test_contract(self):
        d=demo()
        self.assertEqual(d,demo())
        self.assertFalse(d["bookingAuthority"])
        self.assertFalse(d["productionValidated"])
        self.assertTrue(all(not p["automatic"] for p in d["pricingExamples"]))
        self.assertTrue(d["anomalyExamples"][1]["requires_review"])
