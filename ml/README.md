# Synthetic forecasting baseline

Run `python ml/forecast.py` and `python -m unittest discover -s ml` from the repository root. No third-party packages required.

Hourly synthetic demand and occupancy are generated with a fixed seed. The first 60% of observations fit the hour-of-week model, the next 20% estimate absolute-error interval radii, and the last 20% evaluate all three baselines. Persistence and weekly naive use observations available before the forecast hour (rolling one-step evaluation). MAE, RMSE and empirical interval coverage are reported separately for both targets. Interval coverage is descriptive, not guaranteed under temporal dependence.

Synthetic results do not establish real-world performance. No predictions are exposed to drivers or used to authorize bookings. Real authorized observations, drift checks, feature availability validation and deployment gates remain necessary.

## No-show benchmark and release boundary
Run `python ml/no_show.py` for synthetic logistic regression versus a training base-rate baseline. Chronological partitions select a model using validation Brier score, then report held-out Brier score and log loss. Features are simulated lead time, duration and weekend flag; labels are generated, not observed. No individual risk score is served or used for denial, pricing or enforcement. Real authorized labels, calibration, subgroup evaluation and prospective validation are required before deployment. Monitoring and pricing examples are rule-based demonstrations, not trained production models.
