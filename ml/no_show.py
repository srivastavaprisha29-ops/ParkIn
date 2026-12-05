"""Synthetic-only booking no-show classification benchmark."""
import random
import math
import json
from statistics import mean

def sigmoid(x):
    return 1/(1+math.exp(-max(-40,min(40,x))))

def generate(seed=42,n=2400):
    rng=random.Random(seed)
    rows=[]
    for i in range(n):
        lead=rng.randrange(1,169)
        duration=rng.randrange(1,5)
        weekend=int((i//24)%7>=5)
        x=[1,lead/168,duration/4,weekend]
        p=sigmoid(-2.8+1.8*x[1]+.5*x[2]+.4*weekend)
        rows.append((x,int(rng.random()<p)))
    return rows

def fit(rows):
    w=[0.0]*4
    for _ in range(400):
        g=[0.0]*4
        for x,y in rows:
            e=sigmoid(sum(a*b for a,b in zip(w,x)))-y
            for j in range(4):g[j]+=e*x[j]
        w=[v-.5*(g[j]/len(rows)+(.001*v if j else 0)) for j,v in enumerate(w)]
    return w

def metrics(ys,ps):
    return {"brier":mean((y-p)**2 for y,p in zip(ys,ps)),
            "log_loss":-mean(y*math.log(max(p,1e-12))+(1-y)*math.log(max(1-p,1e-12)) for y,p in zip(ys,ps)),
            "mean_probability":mean(ps),"observed_rate":mean(ys)}

def benchmark(seed=42):
    rows=generate(seed);train=rows[:1440];cal=rows[1440:1920];test=rows[1920:]
    w=fit(train);base=mean(y for x,y in train)
    def evaluate(part):
        ys=[y for x,y in part]
        return {"logistic":metrics(ys,[sigmoid(sum(a*b for a,b in zip(w,x))) for x,y in part]),"base_rate":metrics(ys,[base]*len(part))}
    validation=evaluate(cal)
    selected="logistic" if validation["logistic"]["brier"]<.95*validation["base_rate"]["brier"] else "base_rate"
    return {"source":"synthetic","production_validated":False,"booking_authority":False,"schema_version":1,"weights":w,"base_rate":base,"selected":selected,"calibration":validation,"test":evaluate(test),"split":[1440,480,480]}
if __name__=="__main__":
    print(json.dumps(benchmark(),indent=2,allow_nan=False))
