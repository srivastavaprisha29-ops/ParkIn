"""Offline synthetic forecast serving contract. Never authorizes reservations."""
import json
import math
from trained import benchmark, features, predict
from forecast import generate

def select_model(metrics):
    # Calibration and test metrics are distinct; selection must use calibration only.
    candidates=[m for m in ("persistence","weekly_naive") if math.isfinite(metrics[m]["mae"])]
    baseline=min(candidates,key=lambda m:metrics[m]["mae"])
    ridge=metrics["ridge"]
    return "ridge" if ridge["mae"] < .95*metrics[baseline]["mae"] and ridge["coverage"]>=.85 else baseline

def forecast_demo(report, rows, target, horizon, origin):
    if report.get("source")!="synthetic" or report.get("schema_version")!=1 or report.get("feature_version")!="lag-calendar-v1" or report.get("production_validated") is not False:
        raise ValueError("Unsupported model provenance")
    if target not in ("occupied","demand") or horizon not in (1,6,24) or not 167<=origin<len(rows)-horizon:
        raise ValueError("Invalid forecast request")
    if any(r.get("source")!="synthetic" for r in rows):
        raise ValueError("Only synthetic observations supported")
    model=next(m for m in report["models"] if m["target"]==target and m["horizon"]==horizon)
    chosen=select_model(model["calibration_metrics"])
    cap=rows[origin]["capacity"] if target=="occupied" else None
    if chosen=="ridge":
        value=predict(model["weights"],features(rows,origin,horizon,target),cap)
    elif chosen=="persistence":
        value=rows[origin][target]
    else:
        value=rows[origin+horizon-168][target]
    radius=model["calibration_metrics"][chosen]["interval_radius"]
    return dict(source="synthetic",production_validated=False,booking_authority=False,model=chosen,target=target,horizon_hours=horizon,origin=origin,prediction=value,lower=max(0,value-radius),upper=min(cap,value+radius) if cap is not None else value+radius)

if __name__=="__main__":
    report=benchmark()
    rows=generate()
    print(json.dumps([forecast_demo(report,rows,t,h,1700) for t in ("occupied","demand") for h in (1,6,24)],indent=2,allow_nan=False))
