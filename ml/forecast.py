"""Synthetic-only, hourly parking forecasting benchmark. Python standard library."""
import argparse
import json
import math
import random
from collections import defaultdict
from statistics import mean

def generate(seed=42, days=84, capacity=80):
    if days < 28 or capacity < 1:
        raise ValueError("Require at least 28 days and positive capacity")
    rng = random.Random(seed)
    rows = []
    for t in range(days * 24):
        hour, weekday = t % 24, (t // 24) % 7
        peak = math.exp(-((hour-10)/3)**2) + .65*math.exp(-((hour-17)/3)**2)
        demand = max(0, round(5 + 36*peak*(1 if weekday < 5 else .6) + rng.gauss(0,4)))
        occupied = min(capacity, max(0, round(capacity*(.12+.55*peak*(1 if weekday<5 else .7))+rng.gauss(0,5))))
        rows.append(dict(t=t, hour=hour, weekday=weekday, capacity=capacity, occupied=occupied, demand=demand, source="synthetic"))
    return rows

def evaluate(rows, target):
    n = len(rows)
    train_end, calibration_end = int(n*.6), int(n*.8)
    groups = defaultdict(list)
    for row in rows[:train_end]:
        groups[(row["weekday"],row["hour"])].append(row[target])
    overall = mean(r[target] for r in rows[:train_end])
    def predict(i, model):
        row = rows[i]
        if model == "persistence":
            return rows[i-1][target]
        if model == "weekly_naive":
            return rows[i-168][target]
        values = groups.get((row["weekday"],row["hour"]))
        return mean(values) if values else overall
    results = {}
    for model in ("persistence","weekly_naive","hour_of_week"):
        errors = sorted(abs(rows[i][target]-predict(i,model)) for i in range(train_end,calibration_end))
        radius = errors[min(len(errors)-1,math.ceil((len(errors)+1)*.9)-1)]
        actual = [rows[i][target] for i in range(calibration_end,n)]
        predicted = [predict(i,model) for i in range(calibration_end,n)]
        residuals = [abs(a-b) for a,b in zip(actual,predicted)]
        results[model] = dict(mae=mean(residuals),rmse=math.sqrt(mean(e*e for e in residuals)),interval_radius=radius,empirical_coverage=mean(e<=radius for e in residuals))
    return dict(target=target, train_rows=train_end,calibration_rows=calibration_end-train_end,test_rows=n-calibration_end,models=results)

def benchmark(seed=42,days=84):
    rows=generate(seed,days)
    return dict(source="synthetic",seed=seed,days=days,horizon_hours=1,production_validated=False,results=[evaluate(rows,t) for t in ("occupied","demand")])

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--seed",type=int,default=42)
    p.add_argument("--days",type=int,default=84)
    args=p.parse_args()
    print(json.dumps(benchmark(args.seed,args.days),indent=2,allow_nan=False))
