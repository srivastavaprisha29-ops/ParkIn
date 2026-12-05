"""Synthetic-only multi-horizon ridge regression, no external dependencies."""
import json
import math
from statistics import mean
from forecast import generate

def features(rows, origin, horizon, target):
    future=rows[origin+horizon]
    return [1.0, math.sin(2*math.pi*future["hour"]/24),math.cos(2*math.pi*future["hour"]/24),
            float(future["weekday"]>=5), rows[origin][target]/100,
            rows[origin-23][target]/100,rows[origin-167][target]/100,
            mean(r[target] for r in rows[origin-23:origin+1])/100,
            mean(r[target] for r in rows[origin-5:origin+1])/100]

def fit(xs, ys, penalty=.1):
    n=len(xs[0])
    a=[[sum(x[i]*x[j] for x in xs)+(penalty if i==j and i else 0) for j in range(n)]+[sum(x[i]*y for x,y in zip(xs,ys))] for i in range(n)]
    for i in range(n):
        pivot=max(range(i,n),key=lambda j:abs(a[j][i]))
        a[i],a[pivot]=a[pivot],a[i]
        if abs(a[i][i])<1e-12: raise ValueError("singular model")
        scale=a[i][i];a[i]=[v/scale for v in a[i]]
        for j in range(n):
            if j!=i:
                scale=a[j][i];a[j]=[v-scale*w for v,w in zip(a[j],a[i])]
    return [row[-1] for row in a]

def predict(weights,x,capacity=None):
    value=max(0,sum(w*v for w,v in zip(weights,x)))
    return min(capacity,value) if capacity is not None else value

def evaluate(rows,target,horizon):
    n=len(rows);train=int(n*.6);cal=int(n*.8)
    origins=range(167,train-horizon)
    weights=fit([features(rows,i,horizon,target) for i in origins],[rows[i+horizon][target] for i in origins])
    def predictions(i):
        cap=rows[i]["capacity"] if target=="occupied" else None
        return {"ridge":predict(weights,features(rows,i,horizon,target),cap),
                "persistence":rows[i][target],"weekly_naive":rows[i+horizon-168][target]}
    def errors(start,end,model):
        return [abs(rows[i+horizon][target]-predictions(i)[model]) for i in range(start-horizon,end-horizon)]
    metrics={};calibration_metrics={}
    for model in ("ridge","persistence","weekly_naive"):
        residuals=sorted(errors(train,cal,model))
        radius=residuals[min(len(residuals)-1,math.ceil(.9*(len(residuals)+1))-1)]
        calibration_metrics[model]={"mae":mean(residuals),"coverage":mean(e<=radius for e in residuals),"interval_radius":radius}
        test=errors(cal,n,model)
        metrics[model]={"mae":mean(test),"rmse":math.sqrt(mean(e*e for e in test)),"interval_radius":radius,"coverage":mean(e<=radius for e in test)}
    return {"target":target,"horizon":horizon,"weights":weights,"metrics":metrics,"calibration_metrics":calibration_metrics,"train_targets_end_exclusive":train,"calibration_targets_end_exclusive":cal}

def benchmark(seed=42):
    rows=generate(seed)
    return {"schema_version":1,"source":"synthetic","production_validated":False,"seed":seed,"feature_version":"lag-calendar-v1","models":[evaluate(rows,t,h) for t in ("occupied","demand") for h in (1,6,24)]}

if __name__=="__main__":
    print(json.dumps(benchmark(),indent=2,allow_nan=False))
