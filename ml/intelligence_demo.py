"""Reproducible advisory demonstration, not a facility assessment."""
import json
from forecast import generate
from monitor import monitor
from intelligence import price_advice, anomaly_signal
def demo():
    rows=generate()
    return {"source":"synthetic","productionValidated":False,"bookingAuthority":False,
            "monitoring":monitor(rows[:1680],rows[1680:]),
            "pricingExamples":[price_advice(10000,x,.9) for x in (.3,.65,.95)],
            "anomalyExamples":[{"observed":x,**anomaly_signal(x,20,60)} for x in (45,80)]}
if __name__=="__main__":
    print(json.dumps(demo(),allow_nan=False))
