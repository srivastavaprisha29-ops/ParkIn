"""Advisory synthetic policy prototypes; no price or booking mutations."""
import math
def price_advice(base_paise,occupancy_ratio,confidence):
    if type(base_paise) is not int or not 0<=base_paise<=1000000:raise ValueError("Invalid base price")
    if not all(math.isfinite(v) and 0<=v<=1 for v in (occupancy_ratio,confidence)):raise ValueError("Invalid input")
    adjustment=0 if confidence<.8 else max(-.1,min(.1,(occupancy_ratio-.65)*.4))
    return {"suggested_paise":round(base_paise*(1+adjustment)),"base_paise":base_paise,"source":"synthetic_policy","automatic":False}
def anomaly_signal(observed,lower,upper):
    if not all(math.isfinite(v) for v in (observed,lower,upper)) or not 0<=lower<=upper or observed<0:raise ValueError("Invalid interval")
    return {"outside_interval":not lower<=observed<=upper,"requires_review":not lower<=observed<=upper,"fraud_determined":False}
