# Synthetic forecasting baseline

Run `python ml/forecast.py` and `python -m unittest discover -s ml` from the repository root. No third-party packages required.

Hourly synthetic demand and occupancy are generated with a fixed seed. The first 60% of observations fit the hour-of-week model, the next 20% estimate absolute-error interval radii, and the last 20% evaluate all three baselines. Persistence and weekly naive use observations available before the forecast hour (rolling one-step evaluation). MAE, RMSE and empirical interval coverage are reported separately for both targets. Interval coverage is descriptive, not guaranteed under temporal dependence.

Synthetic results do not establish real-world performance. No predictions are exposed to drivers or used to authorize bookings. Real authorized observations, drift checks, feature availability validation and deployment gates remain necessary.
