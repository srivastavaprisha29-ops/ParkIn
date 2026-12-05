"""Offline monitoring of timestamped hourly observations; synthetic demo only."""
import math
import json
from statistics import mean
from forecast import generate

def validate(rows):
    if len(rows)<168: raise ValueError("At least one week required")
    for i,r in enumerate(rows):
        if type(r["t"]) is not int or (i and r["t"]!=rows[i-1]["t"]+1): raise ValueError("Missing or duplicate hour")
        if any(type(r[k]) not in (int,float) or not math.isfinite(r[k]) for k in ("capacity","occupied","demand")): raise ValueError("Invalid numeric observation")
        if r["capacity"]<=0 or not 0<=r["occupied"]<=r["capacity"] or r["demand"]<0: raise ValueError("Invalid observation bounds")
        if r.get("source")!="synthetic": raise ValueError("Synthetic demonstration only")

def monitor(reference,recent):
    validate(reference);validate(recent)
    if recent[0]["t"]<=reference[-1]["t"]: raise ValueError("Overlapping windows")
    result={}
    for target in ("occupied","demand"):
        # Compare normalized occupancy and raw demand within matching hours of week.
        def value(r): return r[target]/r["capacity"] if target=="occupied" else r[target]
        groups={}
        for r in reference: groups.setdefault(r["t"]%168,[]).append(value(r))
        errors=[value(r)-mean(groups[r["t"]%168]) for r in recent]
        ref_mean=mean(value(r) for r in reference)
        shift=mean(errors)
        scale=max(.01 if target=="occupied" else 1,abs(ref_mean))
        result[target]={"mean_shift":shift,"relative_shift":shift/scale,"review_required":abs(shift)/scale>.2}
    return {"source":"synthetic","production_validated":False,"booking_authority":False,"signals":result}

if __name__=="__main__":
    rows=generate()
    print(json.dumps(monitor(rows[:1680],rows[1680:]),indent=2,allow_nan=False))
